// T-274: the user changes a file (Open in VS Code) while its card waits, then clicks Allow. The agent's
// change was built on the old version, so nothing is written: the call is refused, the agent is told to
// read the file again, and the client is told why. A file that did not change runs as before.
// What each CLI does without this: `changedWhileAsking.live.test.ts`.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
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

/** A chat in Manual on a CLI that, once allowed, writes `new\n` over the call's file whatever is there. */
async function setup() {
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
  const dataDir = tmp("changed-data-");
  const ws = tmp("changed-ws-");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("changed-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir: tmp("changed-claude-") } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let wake: () => void = () => {};
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    events.push((params as { event: ClientEvent }).event);
    wake();
  });
  const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: "manual" });
  await client.call("session.prompt", { session_id: sid, text: "go" });
  await started;

  type Card = Extract<ClientEvent, { type: "permission" }>;
  let shown = 0;
  const card = async (): Promise<Card> => {
    for (;;) {
      const cards = events.filter((e): e is Card => e.type === "permission");
      if (cards.length > shown) return cards[shown++]!;
      await new Promise<void>((r) => (wake = r));
    }
  };
  /** Ask for `call`, do `meanwhile` while its card waits, answer, and act as the CLI would. */
  const ask = async (call: ToolCall, meanwhile: () => void, decision = "allow_once"): Promise<{ d: Decision; card: Card }> => {
    const asked = hooks.decide(call);
    const c = await card();
    meanwhile();
    await client.call("session.permission", { session_id: sid, request_id: c.request_id, decision });
    const d = await asked;
    if (d.action === "allow") writeFileSync(path.resolve(ws, String(call.args.path)), "new\n");
    return { d, card: c };
  };
  const at = (f: string) => path.join(ws, f);
  const read = (f: string) => (existsSync(at(f)) ? readFileSync(at(f), "utf8") : null);
  const blocked = () => events.filter((e) => e.type === "file_blocked");
  return { core, client, sid, events, ask, at, read, blocked, hooks, card, ws, dataDir };
}

let n = 0;
const call = (kind: "write" | "edit", tool: string, args: Record<string, unknown>, extra: Partial<ToolCall> = {}): ToolCall => ({ callId: `c${++n}`, kind, name: kind, args, raw: { tool, input: args }, cwd: "", ...extra });
const write = (file: string) => call("write", "Write", { path: file, content: "new\n" });
const edit = (file: string) => call("edit", "Edit", { path: file, old: "one", new: "ONE" });
/** As the Codex and agy adapters send it: the core cannot work out the new text, so the card has no preview. */
const blind = (file: string, extra: Record<string, unknown> = {}, more: Partial<ToolCall> = {}) => call("edit", "fileChange", { path: file, diff: "@@", ...extra }, more);

const refused = (path: string) => ({ action: "deny", retry: true, reason: expect.stringMatching(new RegExp(`${path.replace(/[.\\]/g, "\\$&")}.*Read it again`, "s")) });

describe("a file that changes while its card waits (T-274)", () => {
  const USER = "one\nuser line\n";

  it.each([
    ["whole file", write],
    ["edit of a part the user did not touch", edit],
    ["no preview (Codex, agy)", blind],
  ])("%s: Allow writes nothing, the user's version stays, the agent and the chat hear why", async (_name, make) => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\ntwo\n");
    const { d } = await t.ask(make("a.txt"), () => writeFileSync(t.at("a.txt"), USER));
    expect(d).toMatchObject(refused("a.txt"));
    expect(t.read("a.txt")).toBe(USER);
    expect(t.blocked()).toEqual([{ type: "file_blocked", path: t.at("a.txt"), reason: expect.any(String), by: "changed" }]);
    expect(t.events.some((e) => e.type === "diff")).toBe(false);
  });

  it("the same content saved again, or nothing done: Allow runs as before", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    expect((await t.ask(write("a.txt"), () => writeFileSync(t.at("a.txt"), "one\n"))).d).toEqual({ action: "allow" });
    expect(t.read("a.txt")).toBe("new\n");
    expect((await t.ask(write("b.txt"), () => {})).d).toEqual({ action: "allow" });
    expect(t.blocked()).toEqual([]);
  });

  it("same size and same time, other content: still seen", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    const { mtime, atime } = statSync(t.at("a.txt"));
    const { d } = await t.ask(write("a.txt"), () => {
      writeFileSync(t.at("a.txt"), "two\n");
      utimesSync(t.at("a.txt"), atime, mtime);
    });
    expect(d).toMatchObject({ action: "deny" });
  });

  it("deleted while waiting: not written back", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    const { d } = await t.ask(write("a.txt"), () => rmSync(t.at("a.txt")));
    expect(d).toMatchObject(refused("a.txt"));
    expect(t.read("a.txt")).toBeNull();
  });

  it("created while waiting, folder included: not overwritten", async () => {
    const t = await setup();
    const { d } = await t.ask(write("sub/new.txt"), () => {
      mkdirSync(t.at("sub"));
      writeFileSync(t.at("sub/new.txt"), USER);
    });
    expect(d).toMatchObject(refused("sub/new.txt"));
    expect(t.read("sub/new.txt")).toBe(USER);
  });

  it("a file over 512 KB (no preview)", async () => {
    const t = await setup();
    const big = "x".repeat(600 * 1024);
    writeFileSync(t.at("big.txt"), big);
    const { d, card } = await t.ask(write("big.txt"), () => writeFileSync(t.at("big.txt"), `${big.slice(1)}y`));
    expect(card.preview).toBeUndefined();
    expect(d).toMatchObject({ action: "deny", retry: true });
  });

  it("a move: a file that appears at the destination counts, and is the one named", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    const { d } = await t.ask(blind("a.txt", { moveTo: "b.txt" }), () => writeFileSync(t.at("b.txt"), USER));
    expect(d).toMatchObject(refused("b.txt"));
    expect(t.blocked()).toMatchObject([{ path: t.at("b.txt"), by: "changed" }]);
  });

  it("one Codex patch over two files: the first one changes while the card of the second waits", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    writeFileSync(t.at("b.txt"), "one\n");
    const group = { alsoWrites: [t.at("a.txt"), t.at("b.txt")] };
    expect((await t.ask(blind("a.txt", {}, group), () => {})).d).toEqual({ action: "allow" });
    const { d } = await t.ask(blind("b.txt", {}, group), () => writeFileSync(t.at("a.txt"), USER));
    expect(d).toMatchObject(refused("a.txt"));
    expect(t.blocked()).toMatchObject([{ path: t.at("a.txt"), by: "changed" }]);
  });

  it('"Always allow" on such a card saves the rule, but this call is still refused; the next one runs without a card', async () => {
    const t = await setup();
    mkdirSync(t.at("src"));
    writeFileSync(t.at("src/a.txt"), "one\n");
    const { d, card } = await t.ask(write("src/a.txt"), () => writeFileSync(t.at("src/a.txt"), USER), "allow_always");
    expect(d).toMatchObject({ action: "deny", retry: true });
    expect(t.read("src/a.txt")).toBe(USER);
    const saved = JSON.parse(readFileSync(t.at(".claude/settings.local.json"), "utf8")) as { permissions: { allow: string[] } };
    expect(saved.permissions.allow).toEqual([(card.risk as { allow_rule?: string }).allow_rule]);
    await expect(t.hooks.decide(write("src/a.txt"))).resolves.toEqual({ action: "allow" });
  });

  it("Deny stays a plain refusal, whatever happened to the file", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    const { d } = await t.ask(write("a.txt"), () => writeFileSync(t.at("a.txt"), USER), "deny");
    expect(d).toEqual({ action: "deny", reason: expect.stringContaining("declined") });
    expect(t.blocked()).toMatchObject([{ by: "user" }]);
  });

  it("the audit says the user allowed it and why it did not run", async () => {
    const t = await setup();
    writeFileSync(t.at("a.txt"), "one\n");
    await t.ask(write("a.txt"), () => writeFileSync(t.at("a.txt"), USER));
    await t.core.sessions.settle();
    const rows = readFileSync(path.join(t.dataDir, "audit.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string; detail?: Record<string, unknown> });
    expect(rows.filter((r) => r.kind === "decision").map((r) => r.detail)).toEqual([expect.objectContaining({ action: "deny", by: "policy", file_changed: "changed", answer: "allow_once" })]);
  });
});
