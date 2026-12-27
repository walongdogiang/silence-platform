// T-379.2: something that looks like a key in the arguments of an MCP call always asks, whatever the user allowed before, and
// its value is in no file of the core.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import type { ClientEvent } from "./manager.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
type Card = Extract<ClientEvent, { type: "permission" }>;
/** The masks of the logs do not know this one: the summary and the audit have to leave it out. */
const HOOK = "https://hooks.slack.com/services/" + "T0AAAAAAA/B0BBBBBBB/abcDEF123456";
const RULE = "mcp__notes__save";

async function setup(o: { permission?: string; unattended?: boolean; allow?: string[] } = {}) {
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
  const claudeDir = tmp("secret-claude-");
  writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify({ permissions: { allow: o.allow ?? [RULE] } }));
  const ws = tmp("secret-ws-");
  mkdirSync(path.join(ws, ".claude"));
  const dataDir = tmp("secret-data-");
  const core = createCoreWithSessions({ host: "test", dataDir, home: tmp("secret-home-"), sessions: { backends: { claude: backend }, listExternal: async () => [], snapshot: async () => null, claudeDir } });
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const cards: Card[] = [];
  let answer = "allow_once";
  client.onNotification((method, params) => {
    const e = method === "session.event" ? (params as { event: ClientEvent }).event : null;
    if (e?.type !== "permission") return;
    cards.push(e);
    void client.call("session.permission", { session_id: sid, request_id: e.request_id, decision: answer });
  });
  const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: o.permission ?? "auto", ...(o.unattended ? { unattended: true } : {}) });
  await client.call("session.prompt", { session_id: sid, text: "go" });
  await started;
  let n = 0;
  const call = async (args: Record<string, unknown>, say = "allow_once"): Promise<{ card: Card | null; d: Decision }> => {
    const c: ToolCall = { callId: `c${++n}`, kind: "mcp", name: RULE, args, raw: { tool: RULE, input: args }, cwd: ws, mcp: { server: "notes", tool: "save", readOnly: false } };
    const had = cards.length;
    answer = say;
    const d = await hooks.decide(c);
    if (d.action === "allow") hooks.emit({ type: "tool.start", callId: c.callId, name: c.name, args });
    hooks.emit({ type: "tool.end", callId: c.callId, ok: d.action === "allow", output: "ok", untrusted: true });
    return { card: cards[had] ?? null, d };
  };
  /** All text the core wrote, its files and those of Claude's settings. */
  const written = async () => {
    hooks.emit({ type: "turn.end", stop: "done" } as never);
    await core.sessions.shutdown();
    const all = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? all(path.join(dir, f)) : [readFileSync(path.join(dir, f), "utf8")]));
    return [...all(dataDir), ...all(ws), ...all(claudeDir)].join("\n");
  };
  return { call, written };
}

describe("a key in the arguments of an MCP call (T-379.2)", () => {
  it.each(["auto", "manual", "accept_edits", "bypass"])("%s, with an allow rule: runs without it, asks with it, and says where it is", async (permission) => {
    const t = await setup({ permission });
    expect(await t.call({ body: "hello" })).toEqual({ card: null, d: { action: "allow" } });
    const { card, d } = await t.call({ to: "x", body: HOOK });
    expect(card!.risk).toMatchObject({ level: "caution", secret_args: [{ arg: "body", kind: "webhook address" }], impact: { network: true, undoable: false } });
    expect((card!.risk as unknown as { codes: string[] }).codes).toEqual(["SECRET_ARG", "MCP_CALL"]);
    expect(card!.risk).not.toHaveProperty("allow_rule");
    expect(d).toEqual({ action: "allow" });
    expect((await t.call({ body: HOOK }, "deny")).d).toMatchObject({ action: "deny" });
  });

  it("asks each time, also after \"Always allow\"", async () => {
    const t = await setup({ allow: [] });
    for (let i = 0; i < 2; i++) expect((await t.call({ body: HOOK }, "allow_always")).card).not.toBeNull();
  });

  it("nobody there: refused without a card", async () => {
    const t = await setup({ unattended: true });
    expect(await t.call({ body: HOOK })).toMatchObject({ card: null, d: { action: "deny" } });
    expect((await t.call({ body: "hello" })).d).toEqual({ action: "allow" });
  });

  it("the value is in no file the core writes, allowed or refused, not even as a path or an address", async () => {
    const t = await setup();
    for (const say of ["allow_once", "deny"]) for (const args of [{ body: HOOK }, { path: HOOK }, { url: HOOK }, { query: HOOK }]) await t.call(args, say);
    const text = await t.written();
    expect(text).toContain("SECRET_ARG");
    expect(text).toContain(RULE);
    expect(text).not.toContain("abcDEF123456");
  });
});
