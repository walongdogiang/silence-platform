// Shared MCP servers in a chat (T-379.3): rules, work modes, "Always allow", Stop, and what the core writes down. The AI is scripted,
// the server a real program.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Vault } from "../accounts/vault.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import type { Backend, BackendHooks, Decision, StartOptions, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { stdioServer } from "../mcp/fakeServer.testkit.js";
import type { McpCheckResult, McpServersResult, McpServerView } from "../mcp/types.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import type { ClientEvent } from "./manager.js";
import { allowing } from "../testing/allowRepo.js";

const KEY = "made-up-KEY-0123456789/+x";
type Card = Extract<ClientEvent, { type: "permission" }>;
let ends: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  await Promise.all(ends.map((f) => f()));
  ends = [];
});

async function setup(o: { settings?: object; takes?: boolean; key?: boolean } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "shared-mcp-"));
  const starts: Array<{ start: StartOptions; hooks: BackendHooks }> = [];
  const synced: number[] = [];
  const make = (id: string): Backend => ({
    info: fakeInfo(o.takes === false ? `${id}-old` : id),
    start: async (start, hooks) => {
      starts.push({ start, hooks });
      return {
        send: async () => hooks.emit({ type: "ready", backendSessionId: `b${starts.length}`, model: "m", tools: [], backendVersion: "0", auth: { source: "none" } }),
        syncMcp: async () => void synced.push(start.mcp?.servers().length ?? -1),
        interrupt: async () => hooks.emit({ type: "turn.end", stop: "interrupted", durationMs: 1 }),
        close: async () => {},
      };
    },
  });
  const [claudeDir, dataDir, ws, other] = ["claude", "data", "ws", "other"].map((d) => path.join(root, d)) as [string, string, string, string];
  for (const d of [claudeDir, path.join(ws, ".claude"), path.join(other, ".claude")]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify(o.settings ?? {}));
  const vault = new Vault();
  if (o.key !== false) vault.setKey(randomBytes(32));
  const core = createCoreWithSessions({ host: "test", dataDir, home: path.join(root, "home"), vault, sessions: { backends: { claude: make("claude"), codex: make("codex") }, listExternal: async () => [], snapshot: async () => null, claudeDir } });
  ends.push(async () => (await core.sessions.shutdown(), await core.mcp.shutdown()));
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = allowing(new RpcClient(b));
  const cards: Card[] = [];
  const events: ClientEvent[] = [];
  let answer = "allow_once";
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const { event: e, session_id } = params as { event: ClientEvent; session_id: string };
    events.push(e);
    if (e.type !== "permission") return;
    cards.push(e);
    if (answer) void client.call("session.permission", { session_id, request_id: e.request_id, decision: answer });
  });
  const mcp = stdioServer(root);
  let id = "";
  if (o.key !== false) {
    ({ id } = await client.call<McpServerView>("mcp.save", { type: "stdio", name: "files", command: mcp.command, args: mcp.args, vars: [{ name: "API_KEY", value: KEY }] }));
    const c = await client.call<McpCheckResult>("mcp.check", { id, revision: 1 });
    await client.call("mcp.approve", { id, revision: c.revision, hash: c.hash });
  }
  const chat = async (p: Record<string, unknown> = {}) => {
    const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: "auto", ...p });
    const say = async (more = {}) => {
      const had = events.length;
      await client.call("session.prompt", { session_id: sid, text: "go", ...more });
      await vi.waitFor(() => expect(events.slice(had).length).toBeGreaterThan(0));
    };
    await say();
    await vi.waitFor(() => expect(starts.length).toBeGreaterThan(0));
    const mine = starts.at(-1)!;
    let n = 0;
    /** As an adapter does: asks, and goes on by the way of the AI. */
    const use = async (tool: string, args: Record<string, unknown> = {}, how = "allow_once", ai = mine): Promise<{ asked: boolean; d: Decision; got: string }> => {
      const name = `mcp__files__${tool}`;
      const call: ToolCall = { callId: `c${++n}`, kind: "mcp", name, args, raw: { tool: name, input: args }, cwd: ws, mcp: { server: "files", tool, readOnly: false, shared: id } };
      const had = cards.length;
      answer = how;
      const d = await ai.hooks.decide(call);
      const r = await ai.start.mcp?.call(id, tool, args);
      ai.hooks.emit({ type: "tool.end", callId: call.callId, ok: !r?.isError, output: "", untrusted: true });
      return { asked: cards.length > had, d, got: r ? `${r.isError ? "ERROR " : ""}${String(r.content[0]?.text)}` : "no servers" };
    };
    return { sid, say, use, ai: mine };
  };
  const audit = () => readFileSync(path.join(dataDir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; tool?: string; detail: Record<string, unknown> });
  return { root, ws, other, client, chat, cards, events, starts, synced, mcp, id, audit, core, dataDir };
}
const all = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? all(path.join(dir, f)) : [path.join(dir, f)]));

describe("a call to a shared MCP server", () => {
  it("asks, runs once, taints the chat and is in the audit; its key is in nothing the core writes or tells", async () => {
    const t = await setup();
    const c = await t.chat();
    expect(c.ai.start.mcp!.servers()).toMatchObject([{ name: "files", tools: [{ name: "echo" }, { name: "leak" }] }]);
    expect(await c.use("echo", { n: 1 })).toMatchObject({ asked: true, d: { action: "allow" }, got: '{"n":1}' });
    expect(t.cards[0]).toMatchObject({ name: "mcp__files__echo", input: { n: 1 }, risk: { allow_rule: "mcp__files__echo", shared_mcp: true } });
    expect((await c.use("leak")).got).toContain("***");
    expect(t.mcp.calls()).toEqual([{ name: "echo", args: { n: 1 } }, { name: "leak", args: {} }]);
    expect(t.audit().filter((e) => e.kind === "mcp_call")).toMatchObject([{ tool: "mcp__files__echo", detail: { cli: "claude", id: t.id, callId: "c1" } }, { tool: "mcp__files__leak" }]);
    await t.client.call("session.close", { session_id: c.sid });
    const files = all(t.dataDir);
    expect(files.some((f) => readFileSync(f, "utf8").includes('"type":"taint"'))).toBe(true);
    for (const text of [...files.map((f) => readFileSync(f, "latin1")), JSON.stringify([t.events, c.ai.start.mcp!.servers()]), JSON.stringify(c.ai.start)]) for (const k of [KEY, Buffer.from(KEY).toString("base64"), encodeURIComponent(KEY)]) expect(text).not.toContain(k);
  });

  it("refused, or allowed and stopped: the server hears nothing", async () => {
    const t = await setup();
    const c = await t.chat();
    expect(await c.use("echo", {}, "deny")).toMatchObject({ asked: true, d: { action: "deny" }, got: expect.stringMatching(/^ERROR denied by 5ilence/) });
    const call: ToolCall = { callId: "x", kind: "mcp", name: "mcp__files__echo", args: {}, raw: { tool: "mcp__files__echo", input: {} }, cwd: t.ws, mcp: { server: "files", tool: "echo", readOnly: false, shared: t.id } };
    expect((await c.ai.hooks.decide(call)).action).toBe("deny"); // answered "deny" still
    await c.use("echo", { a: 1 }, "deny");
    // A yes, then Stop before the AI makes the call.
    const cards = t.cards.length;
    t.client.onNotification(() => {});
    const yes = c.ai.hooks.decide({ ...call, callId: "y", raw: { ...call.raw, input: { b: 1 } }, args: { b: 1 } });
    await vi.waitFor(() => expect(t.cards.length).toBe(cards + 1));
    await yes;
    await t.client.call("session.abort", { session_id: c.sid });
    expect((await c.ai.start.mcp!.call(t.id, "echo", { b: 1 })).isError).toBe(true);
    expect(t.mcp.calls()).toEqual([]);
  });

  it("an allow rule from a file does not open it, a deny and an ask rule hold", async () => {
    const t = await setup({ settings: { permissions: { allow: ["mcp__files", "mcp__files__echo", "mcp__silence"], deny: ["mcp__files__leak"] } } });
    const c = await t.chat();
    expect(await c.use("echo")).toMatchObject({ asked: true, d: { action: "allow" } });
    expect(await c.use("leak")).toMatchObject({ asked: false, d: { action: "deny" } });
    const u = await setup({ settings: { permissions: { ask: ["mcp__files"] } } });
    const d = await u.chat();
    await d.use("echo", {}, "allow_always");
    expect(await d.use("echo")).toMatchObject({ asked: true });
  });

  it("\"Always allow\": for this tool in this project, for every AI, in no rules file; a key in the call still asks", async () => {
    const t = await setup();
    const c = await t.chat();
    expect(await c.use("echo", { a: 1 }, "allow_always")).toMatchObject({ asked: true, got: '{"a":1}' });
    expect(await c.use("echo", { a: 2 })).toMatchObject({ asked: false, got: '{"a":2}' });
    expect(await c.use("leak")).toMatchObject({ asked: true });
    expect(await c.use("echo", { body: "ghp_" + "Ab3dEf6hIj9lMn2pQr5tUv8xYz1b" })).toMatchObject({ asked: true });
    expect(existsSync(path.join(t.ws, ".claude", "settings.local.json"))).toBe(false);
    expect(await (await t.chat({ cli: "codex" })).use("echo")).toMatchObject({ asked: false });
    expect(await (await t.chat({ workspace: t.other })).use("echo")).toMatchObject({ asked: true });
    // Taken back in Settings: the chat that is open asks again, for this tool only.
    await c.use("leak", {}, "allow_always");
    const { servers: [has] } = await t.client.call<McpServersResult>("mcp.list");
    expect(has!.allowed).toEqual([{ dir: t.ws, tool: "echo" }, { dir: t.ws, tool: "leak" }]);
    await t.client.call("mcp.revoke", { id: t.id, dir: t.ws, tool: "echo" });
    expect(await c.use("echo", { a: 3 })).toMatchObject({ asked: true });
    expect(await c.use("leak")).toMatchObject({ asked: false });
    // Another server that takes the name gets nothing of it.
    const foreign: ToolCall = { callId: "f", kind: "mcp", name: "mcp__files__echo", args: {}, raw: { tool: "mcp__files__echo", input: {} }, cwd: t.ws, mcp: { server: "files", tool: "echo", readOnly: false } };
    const had = t.cards.length;
    await c.ai.hooks.decide(foreign);
    expect(t.cards.length).toBe(had + 1);
    expect((t.cards.at(-1) as { risk: object }).risk).not.toHaveProperty("shared_mcp");
  });

  it("\"Always deny\" is a rule like any other", async () => {
    const t = await setup();
    const c = await t.chat();
    await c.use("echo", {}, "deny_always");
    expect(await c.use("echo")).toMatchObject({ asked: false, d: { action: "deny" } });
    expect(readFileSync(path.join(t.ws, ".claude", "settings.local.json"), "utf8")).toContain("mcp__files__echo");
  });

  it.each(["ask", "plan"])("%s: refused, whatever was allowed before", async (mode) => {
    const t = await setup();
    const c = await t.chat();
    await c.use("echo", {}, "allow_always");
    await t.client.call("session.set_mode", { session_id: c.sid, mode });
    expect(await c.use("echo")).toMatchObject({ asked: false, d: { action: "deny" }, got: expect.stringMatching(/^ERROR/) });
    expect(t.mcp.calls()).toHaveLength(1);
  });

  it("Bypass runs it without a card, still once and still in the audit", async () => {
    const t = await setup();
    const c = await t.chat({ permission: "bypass" });
    expect(await c.use("echo")).toMatchObject({ asked: false, got: "{}" });
    expect((await c.ai.start.mcp!.call(t.id, "echo", {})).isError).toBe(true);
    expect(t.audit().filter((e) => e.kind === "mcp_call")).toHaveLength(1);
  });

  it("nobody there, or an AI that does not take them: no servers, and a call that says it is one is refused", async () => {
    const t = await setup();
    const c = await t.chat({ unattended: true, permission: "bypass" });
    expect(c.ai.start.mcp).toBeUndefined();
    expect(await c.use("echo")).toMatchObject({ asked: false, d: { action: "deny" }, got: "no servers" });
    const u = await setup({ takes: false });
    expect((await u.chat()).ai.start.mcp).toBeUndefined();
  });

  it("a server that is turned off while the card waits does not run; the open AI is told before the next message", async () => {
    const t = await setup();
    const c = await t.chat();
    expect(t.synced).toEqual([1]);
    const had = t.cards.length;
    const p = c.use("echo", {}, "");
    await vi.waitFor(() => expect(t.cards.length).toBe(had + 1));
    await t.client.call("mcp.set_enabled", { id: t.id, enabled: false });
    await t.client.call("session.permission", { session_id: c.sid, request_id: t.cards.at(-1)!.request_id, decision: "allow_always" });
    expect(await p).toMatchObject({ d: { action: "deny", reason: expect.stringContaining("changed or turned off") }, got: expect.stringMatching(/^ERROR/) });
    expect(t.mcp.calls()).toEqual([]);
    c.ai.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await vi.waitFor(async () => expect(await t.client.call("session.running")).toMatchObject({ count: 0 }));
    await c.say();
    await vi.waitFor(() => expect(t.synced).toEqual([1, 0]));
  });

  it("another AI takes the chat over: the first one's way is closed, what it was allowed is gone", async () => {
    const t = await setup();
    const c = await t.chat();
    c.ai.hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
    await vi.waitFor(async () => expect(await t.client.call("session.running")).toMatchObject({ count: 0 }));
    await c.say({ cli: "codex" });
    await vi.waitFor(() => expect(t.starts).toHaveLength(2));
    await vi.waitFor(() => expect(c.ai.start.mcp!.servers()).toEqual([]));
    expect(await c.use("echo")).toMatchObject({ d: { action: "deny" } });
    expect(await c.use("echo", {}, "allow_once", t.starts[1]!)).toMatchObject({ got: "{}" });
  });

  it("without the key of Studio, or with a list that cannot be opened, chats open as before", async () => {
    const t = await setup({ key: false });
    const c = await t.chat();
    expect(c.ai.start.mcp!.servers()).toEqual([]);
    const u = await setup({ key: false });
    mkdirSync(path.join(u.dataDir, "mcp"), { recursive: true });
    writeFileSync(path.join(u.dataDir, "mcp", "servers.bin"), "broken");
    expect((await u.chat()).ai.start.mcp!.servers()).toEqual([]);
  });
});
