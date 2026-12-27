// T-297: a card that a rule asks for names that rule, and does not offer "Always allow": the rule is matched before any
// allow rule, so it would ask again. What runs, asks or is refused stays as it was.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import type { ClientEvent } from "./manager.js";
import { fakeInfo } from "../testing/fakeInfo.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
type Lists = { allow?: string[]; ask?: string[]; deny?: string[] };
type Card = Extract<ClientEvent, { type: "permission" }>;

/** A chat whose rules are `repo` (`.claude/settings.json`), `local` (`.claude/settings.local.json`) and `user` (`~/.claude/settings.json`). */
async function setup(o: { repo?: Lists; local?: Lists; user?: Lists; permission?: string }) {
  let hooks!: BackendHooks;
  let sent!: () => void;
  const started = new Promise<void>((r) => (sent = r));
  const backend: Backend = {
    info: fakeInfo("claude"),
    start: async (_o, h) => {
      hooks = h;
      return {
        send: async () => {
          h.emit({ type: "ready", backendSessionId: "b", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } });
          sent();
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
  };
  const ws = tmp("ask-rule-ws-");
  const claudeDir = tmp("ask-rule-claude-");
  const local = path.join(ws, ".claude", "settings.local.json");
  mkdirSync(path.dirname(local));
  const save = (file: string, rules?: Lists) => rules && writeFileSync(file, JSON.stringify({ permissions: rules }));
  save(path.join(ws, ".claude", "settings.json"), o.repo);
  save(local, o.local);
  save(path.join(claudeDir, "settings.json"), o.user);
  const dataDir = tmp("ask-rule-data-");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("ask-rule-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const cards: Card[] = [];
  let wake: () => void = () => {};
  client.onNotification((method, params) => {
    const e = method === "session.event" ? (params as { event: ClientEvent }).event : null;
    if (e?.type !== "permission") return;
    cards.push(e);
    wake();
  });
  const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: o.permission ?? "auto" });
  await client.call("session.prompt", { session_id: sid, text: "go" });
  await started;

  /** The card for `call` (null: decided without one) and the decision after `answer`. */
  const ask = async (call: ToolCall, answer = "allow_once"): Promise<{ card: Card | null; d: Decision }> => {
    const seen = cards.length;
    const decided = hooks.decide(call);
    await Promise.race([decided, new Promise<void>((r) => (wake = r))]);
    const card = cards[seen] ?? null;
    if (card) await client.call("session.permission", { session_id: sid, request_id: card.request_id, decision: answer });
    return { card, d: await decided };
  };
  const localRules = () => (existsSync(local) ? (JSON.parse(readFileSync(local, "utf8")) as { permissions: Lists }).permissions : null);
  const audit = () => readFileSync(path.join(dataDir, "audit.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
  return { ask, localRules, audit };
}

let n = 0;
const bash = (command: string): ToolCall => ({ callId: `c${++n}`, kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: "" });
const edit = (file: string): ToolCall => ({ callId: `c${++n}`, kind: "write", name: "write", args: { path: file, content: "x\n" }, raw: { tool: "Write", input: { file_path: file, content: "x\n" } }, cwd: "" });
const risk = (c: Card | null) => c!.risk as Record<string, unknown>;

describe("the card names the rule that asks (T-297)", () => {
  it("ask rule: named with its file, no Always allow; Allow once runs, Deny refuses", async () => {
    const t = await setup({ user: { ask: ["Bash(npm test:*)"] } });
    const { card, d } = await t.ask(bash("npm test"));
    expect(risk(card).rule).toEqual({ text: "Bash(npm test:*)", behavior: "ask", source: "claude-user" });
    expect(risk(card)).not.toHaveProperty("allow_rule");
    expect(risk(card).deny_rule).toBe("Bash(npm test:*)");
    expect(d).toEqual({ action: "allow" });
    expect((await t.ask(bash("npm test"), "deny")).d).toMatchObject({ action: "deny" });
  });

  it("deny rule, file not sure: named as a deny rule; the same rule with the file named refuses without a card", async () => {
    const t = await setup({ repo: { deny: ["Read(.env)"] } });
    const { card, d } = await t.ask(bash("cat *"));
    expect(risk(card).rule).toEqual({ text: "Read(.env)", behavior: "deny", source: "repo", unsure: true });
    // The command alone is "safe": the card does not say so, the audit keeps it.
    expect(risk(card)).toMatchObject({ level: "caution", tier: "auto" });
    expect(t.audit().filter((r) => r.kind === "decision").map((r) => (r.detail as { level: string }).level)).toEqual(["safe"]);
    expect(risk(card)).not.toHaveProperty("allow_rule");
    expect(d).toEqual({ action: "allow" });
    expect(await t.ask(bash("cat .env"))).toMatchObject({ card: null, d: { action: "deny" } });
  });

  it("Bypass: a deny rule that is not sure still asks, and is named", async () => {
    const t = await setup({ user: { deny: ["Read(.env)"] }, permission: "bypass" });
    expect(risk((await t.ask(bash("cat $f"))).card).rule).toMatchObject({ text: "Read(.env)", behavior: "deny", unsure: true });
  });

  it("a deny rule that is not sure is named before an ask rule that is", async () => {
    const t = await setup({ repo: { deny: ["Read(.env)"] }, user: { ask: ["Bash(cat:*)"] } });
    expect(risk((await t.ask(bash("cat $f"))).card).rule).toMatchObject({ text: "Read(.env)", behavior: "deny" });
    expect(risk((await t.ask(bash("cat a.txt"))).card)).toMatchObject({ level: "safe", rule: { text: "Bash(cat:*)", behavior: "ask" } });
  });

  it("ask rule, file not sure: named as an ask rule", async () => {
    const t = await setup({ local: { ask: ["Read(.env)"] } });
    expect(risk((await t.ask(bash("cat $f"))).card).rule).toEqual({ text: "Read(.env)", behavior: "ask", source: "claude-local", unsure: true });
  });

  it("a file card names the rule too, and keeps its preview", async () => {
    const t = await setup({ repo: { ask: ["Edit(src/**)"] } });
    const { card } = await t.ask(edit("src/a.ts"));
    expect(risk(card).rule).toEqual({ text: "Edit(src/**)", behavior: "ask", source: "repo" });
    expect(risk(card)).not.toHaveProperty("allow_rule");
    expect(card!.preview).toMatchObject({ after: "x\n" });
  });

  it.each(["auto", "bypass"])("red command that also matches a rule (%s): still red, and the rule is named", async (permission) => {
    const t = await setup({ user: { ask: ["Bash(git push:*)"] }, permission });
    const r = risk((await t.ask(bash("git push origin main"))).card);
    expect(r).toMatchObject({ level: "danger", rule: { text: "Bash(git push:*)", behavior: "ask" } });
    expect((r.codes as string[])[0]).toBe("GIT_PUSH_DEFAULT");
    expect(r).not.toHaveProperty("allow_rule");
  });

  it("no rule, or only an allow rule: the card is as before", async () => {
    const t = await setup({ user: { allow: ["Bash(git push:*)"], ask: ["Bash(npm test:*)"] } });
    const r = risk((await t.ask(bash("npm install left-pad"))).card);
    expect(r).not.toHaveProperty("rule");
    expect(r.allow_rule).toBe("Bash(npm install:*)");
    const red = risk((await t.ask(bash("git push origin main"))).card);
    expect(red).not.toHaveProperty("rule");
    expect(red.level).toBe("danger");
  });

  it("allow_always sent anyway runs this once and saves nothing", async () => {
    const t = await setup({ local: { ask: ["Bash(npm test:*)"] } });
    expect((await t.ask(bash("npm test"), "allow_always")).d).toEqual({ action: "allow" });
    expect(t.localRules()).toEqual({ ask: ["Bash(npm test:*)"] });
    expect((await t.ask(bash("npm test"))).card).not.toBeNull();
  });
});
