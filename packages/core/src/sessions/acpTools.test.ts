// An AI the user added, with the tools of the core and the shared MCP servers (T-367.9, T-379.6), all the way through the core: real
// adapters, bridges and MCP server, AIs played by hand. `foo` calls without asking (as Codex does over ACP), `bar` takes the work.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Vault } from "../accounts/vault.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { type FakeAi, fakeAcp, givenTo, NO, startBridge } from "../backends/acp/acp.testkit.js";
import type { Backend, StartOptions } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { stdioServer, TOOLS } from "../mcp/fakeServer.testkit.js";
import type { McpCheckResult, McpServerView } from "../mcp/types.js";
import { fakeInfo } from "../testing/fakeInfo.js";
import type { ClientEvent } from "./manager.js";
import { allowing, allowRepo } from "../testing/allowRepo.js";

vi.setConfig({ testTimeout: 40_000 });
/** The core writes some things behind the turn, and other chats share this machine. */
const until = (f: () => unknown) => vi.waitFor(f, 15_000);
const KEY = "made-up-KEY-0123456789/+x";
type Card = Extract<ClientEvent, { type: "permission" }>;
let ends: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of ends.splice(0).reverse()) await f();
});
const all = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? all(path.join(dir, f)) : [path.join(dir, f)]));

async function setup(o: { settings?: object; mcp?: true; git?: true; tools?: unknown[] } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "acp-tools-"));
  const [claudeDir, dataDir, ws, srv] = ["claude", "data", "ws", "srv"].map((d) => path.join(root, d)) as [string, string, string, string];
  for (const d of [claudeDir, ws, srv]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify(o.settings ?? {}));
  if (o.git) {
    writeFileSync(path.join(ws, "a.ts"), "export const a = 1;\n");
    for (const a of [["init", "-q"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]]) execFileSync("git", a, { cwd: ws });
  }
  const foo = fakeAcp();
  const bar = fakeAcp({ ai: { id: "acp-bar", name: "Bar" } });
  const claudes: StartOptions[] = [];
  const claude: Backend = { info: fakeInfo("claude"), start: async (start, hooks) => (claudes.push(start), { send: async () => hooks.emit({ type: "ready", backendSessionId: "b", model: "m", tools: [], backendVersion: "0", auth: { source: "none" } }), interrupt: async () => {}, close: async () => {} }) };
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  const core = createCoreWithSessions({ host: "test", dataDir, home: path.join(root, "home"), vault, sessions: { backends: { claude, "acp-foo": foo.backend, "acp-bar": bar.backend }, listExternal: async () => [], ...(o.git ? {} : { snapshot: async () => null }), claudeDir } });
  ends.push(async () => (await core.sessions.shutdown(), await core.mcp.shutdown()));
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = allowing(new RpcClient(b));
  const events: ClientEvent[] = [];
  const cards: Card[] = [];
  const how = { answer: "allow_once" };
  client.onNotification((m, p) => {
    if (m !== "session.event") return;
    const { event: e, session_id } = p as { event: ClientEvent; session_id: string };
    events.push(e);
    if (e.type !== "permission") return;
    cards.push(e);
    void client.call("session.permission", { session_id, request_id: e.request_id, decision: how.answer });
  });
  await allowRepo(client, ws, "acp-bar");
  const mcp = stdioServer(srv, o.tools);
  let id = "";
  if (o.mcp) {
    ({ id } = await client.call<McpServerView>("mcp.save", { type: "stdio", name: "files", command: mcp.command, args: mcp.args, vars: [{ name: "API_KEY", value: KEY }] }));
    const c = await client.call<McpCheckResult>("mcp.check", { id, revision: 1 });
    await client.call("mcp.approve", { id, revision: c.revision, hash: c.hash });
  }
  const chat = async (p: Record<string, unknown> = {}) => {
    const { session_id: sid } = await client.call<{ session_id: string }>("session.create", { workspace: ws, backend: "acp-foo", permission: "auto", ...p });
    const say = async (more: Record<string, unknown> = {}) => {
      const n = foo.made.reduce((k, f) => k + f.prompts().length, 0);
      await client.call("session.prompt", { session_id: sid, text: "go", ...more });
      await until(() => expect(foo.made.reduce((k, f) => k + f.prompts().length, 0)).toBeGreaterThan(n));
      return foo.last();
    };
    const ai = await say();
    return { sid, say, ai };
  };
  /** A call of `ai` to its server number `at`, with no word before it. */
  const use = async (ai: FakeAi, at: number, tool: string, args: Record<string, unknown> = {}) => {
    const s = givenTo(ai)[at]!;
    const bridge = startBridge(s);
    const callId = `t${randomBytes(3).toString("hex")}`;
    ai.update({ sessionUpdate: "tool_call", toolCallId: callId, kind: "execute", status: "in_progress", rawInput: { server: s.name, tool, arguments: args } });
    try {
      const got = await bridge.call(tool, args);
      ai.update({ sessionUpdate: "tool_call_update", toolCallId: callId, status: "completed" });
      return got;
    } finally {
      bridge.stop();
    }
  };
  const audit = (kind: string) => readFileSync(path.join(dataDir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; tool?: string; detail: Record<string, unknown> }).filter((e) => e.kind === kind);
  const records = (sid: string) => all(dataDir).filter((f) => f.includes(sid)).map((f) => readFileSync(f, "utf8")).join("");
  return { root, ws, dataDir, client, foo, bar, claudes, events, cards, how, mcp, id, chat, use, audit, records };
}
/** Waits for the AI that gets the work, lets it answer, and gives what it was sent. */
async function answers(t: Awaited<ReturnType<typeof setup>>, kit: Awaited<ReturnType<typeof setup>>["bar"], text: string): Promise<{ ai: FakeAi; prompt: string }> {
  await until(() => expect(kit.made.at(-1)?.prompts()).toHaveLength(1));
  const ai = kit.last();
  ai.say(text);
  ai.end("end_turn");
  return { ai, prompt: ai.prompts()[0]! };
}

describe("handing work over", () => {
  it("an added AI gives a review to another one and gets its answer; the other has no tools of the core", async () => {
    const t = await setup({ mcp: true });
    const c = await t.chat();
    expect(c.ai.prompts()[0]).toContain("`delegate` tool");
    const got = t.use(c.ai, 0, "delegate", { goal: "Look for bugs", cli: "acp-bar" });
    const { ai, prompt } = await answers(t, t.bar, "a.ts:1 is wrong");
    expect(await got).toMatch(/^\[Answer of acp-bar[^]*a\.ts:1 is wrong/);
    expect(prompt).toMatch(/^You are a reviewer started by 5ilence[^]*## Task\nLook for bugs/);
    expect(givenTo(ai)).toEqual([]);
    await until(() => expect(t.audit("dispatch_end")).toMatchObject([{ detail: { ok: true } }]));
    expect([t.cards, t.audit("unasked_call")]).toEqual([[], []]);
    await until(() => expect(t.records(c.sid)).toContain('"type":"taint"'));
    await until(() => expect(ai.stopped).toBe(1));
  });

  it("Manual asks once; refused, nobody gets the work and the AI goes on", async () => {
    const t = await setup();
    const c = await t.chat({ permission: "manual" });
    t.how.answer = "deny";
    expect(await t.use(c.ai, 0, "delegate", { goal: "x", cli: "acp-bar" })).toMatch(/^ERROR denied by 5ilence/);
    expect(t.cards).toMatchObject([{ name: "mcp__silence__delegate", input: { goal: "x", cli: "acp-bar" } }]);
    expect(t.bar.made).toEqual([]);
    c.ai.say("then without");
    c.ai.end("end_turn");
    await until(() => expect(t.events.find((e) => e.type === "done")).toMatchObject({ stop: "completed" }));
  });

  it("another AI gives work to an added one, which may read and nothing else", async () => {
    const t = await setup();
    const { session_id } = await t.client.call<{ session_id: string }>("session.create", { workspace: t.ws, backend: "claude", permission: "auto" });
    await t.client.call("session.prompt", { session_id, text: "go" });
    await until(() => expect(t.claudes).toHaveLength(1));
    const tool = t.claudes[0]!.coreTools!.find((x) => x.name === "delegate")!;
    expect(tool.params.cli!.enum).toEqual(["claude", "acp-foo", "acp-bar"]);
    const got = tool.run({ goal: "review", cli: "acp-bar" });
    await until(() => expect(t.bar.made.at(-1)?.prompts()).toHaveLength(1));
    expect(await t.bar.last().ask({ toolCallId: "w", kind: "execute", rawInput: { command: "npm install x" } })).toEqual(NO);
    await answers(t, t.bar, "fine");
    expect((await got).text).toContain("fine");
    expect(t.cards).toEqual([]);
  });

  it("reviews what another AI wrote, when the user picked it for that", async () => {
    const t = await setup({ git: true });
    const c = await t.chat({ permission: "bypass", worktree: "off" });
    c.ai.end("end_turn");
    await until(() => expect(t.events.some((e) => e.type === "done")).toBe(true));
    const ai = await c.say({ auto_review: "every", reviewers: [{ cli: "acp-bar", model: "small" }] });
    const edit = { toolCallId: "e1", kind: "edit", content: [{ type: "diff", path: path.join(t.ws, "a.ts"), oldText: "export const a = 1;\n", newText: "export const a = 2;\n" }] };
    await ai.ask(edit);
    writeFileSync(path.join(t.ws, "a.ts"), "export const a = 2;\n");
    ai.update({ sessionUpdate: "tool_call_update", ...edit, status: "completed" });
    ai.end("end_turn");
    await until(() => expect(t.bar.made.at(-1)?.prompts()).toHaveLength(1));
    expect(t.bar.last().config.model).toBe("small");
    expect((await answers(t, t.bar, '```json\n{"findings":[]}\n```')).prompt).toContain("export const a = 2;");
    await until(() => expect(t.events.filter((e) => e.type === "review").at(-1)).toMatchObject({ phase: "done", reviewers: [{ cli: "acp-bar", phase: "done" }] }));
  });
});

describe("a shared MCP server", () => {
  it("asks once, runs once, taints the chat; its key is in no file, event, prompt or start of the AI", async () => {
    const t = await setup({ mcp: true });
    const c = await t.chat();
    expect(await t.use(c.ai, 1, "echo", { n: 1 })).toBe('{"n":1}');
    expect(await t.use(c.ai, 1, "leak")).toContain("***");
    expect(t.cards).toMatchObject([{ name: "mcp__files__echo", input: { n: 1 }, risk: { shared_mcp: true } }, { name: "mcp__files__leak" }]);
    expect(t.mcp.calls()).toEqual([{ name: "echo", args: { n: 1 } }, { name: "leak", args: {} }]);
    expect(t.audit("mcp_call")).toMatchObject([{ tool: "mcp__files__echo", detail: { cli: "acp-foo", id: t.id } }, { tool: "mcp__files__leak" }]);
    await until(() => expect(t.records(c.sid)).toContain('"type":"taint"'));
    await t.client.call("session.close", { session_id: c.sid });
    // All the AI got from the core: what it is started with, its servers with their variables, and its messages.
    for (const text of [...all(t.dataDir).map((f) => readFileSync(f, "latin1")), JSON.stringify([t.events, c.ai.sent("session/new"), c.ai.sent("session/prompt"), t.foo.backend.ai])]) for (const k of [KEY, Buffer.from(KEY).toString("base64"), encodeURIComponent(KEY)]) expect(text).not.toContain(k);
  });

  it("rules, work modes and \"Always allow\" hold as for any AI; a rule for the core's own tools opens none", async () => {
    const t = await setup({ mcp: true, settings: { permissions: { allow: ["mcp__silence", "mcp__files__echo"], deny: ["mcp__files__leak"] } } });
    const c = await t.chat();
    expect(await t.use(c.ai, 1, "leak")).toMatch(/^ERROR denied by 5ilence: denied by the user's rule/);
    expect(t.cards).toEqual([]);
    t.how.answer = "deny";
    expect(await t.use(c.ai, 1, "echo")).toMatch(/^ERROR denied/);
    t.how.answer = "allow_always";
    expect(await t.use(c.ai, 1, "echo")).toBe("{}");
    expect(await t.use(c.ai, 1, "echo", { again: 1 })).toBe('{"again":1}');
    expect(t.cards).toHaveLength(2);
    for (const mode of ["ask", "plan"]) {
      await t.client.call("session.set_mode", { session_id: c.sid, mode });
      expect(await t.use(c.ai, 1, "echo", { mode })).toMatch(/^ERROR denied/);
    }
    expect(t.mcp.calls()).toHaveLength(2);
    expect(t.cards).toHaveLength(2);
  });

  it("nobody there: the AI does not get them", async () => {
    const t = await setup({ mcp: true });
    await allowRepo(t.client, t.ws, "acp-foo");
    const c = await t.chat({ unattended: true, permission: "bypass" });
    expect(givenTo(c.ai)).toHaveLength(1);
  });

  it("Stop takes back a call that runs", async () => {
    const t = await setup({ mcp: true, tools: [...TOOLS, { name: "slow", inputSchema: { type: "object" } }] });
    const c = await t.chat();
    const got = t.use(c.ai, 1, "slow");
    await until(() => expect(t.mcp.calls()).toEqual([{ name: "slow", args: {} }]));
    await t.client.call("session.abort", { session_id: c.sid });
    await until(() => expect(t.mcp.cancelled()).toBe(true));
    expect(await got).toMatch(/^ERROR/);
    expect(t.mcp.calls()).toHaveLength(1);
  });

  it("turned off while the chat is open: refused at once, and the next message starts the AI again with the whole chat", async () => {
    const t = await setup({ mcp: true });
    const c = await t.chat();
    await t.client.call("mcp.set_enabled", { id: t.id, enabled: false });
    expect(await t.use(c.ai, 1, "echo")).toMatch(/^ERROR .*changed or turned off/);
    c.ai.say("it is gone");
    c.ai.end("end_turn");
    await until(async () => expect(await t.client.call("session.running")).toMatchObject({ count: 0 }));
    const next = await c.say({ text: "and now" });
    expect([t.foo.made.length, c.ai.stopped, givenTo(next).length]).toEqual([2, 1, 1]);
    expect(next.prompts()[0]).toContain("it is gone");
    expect(t.mcp.calls()).toEqual([]);
  });
});
