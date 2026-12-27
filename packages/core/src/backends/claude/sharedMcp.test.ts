// Shared MCP servers for Claude (T-379.3): what it is given, whose call is whose, and a list that changes while the chat is open.
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import type { Decision, SharedMcp, SharedMcpServer, ToolCall } from "../types.js";
import { ClaudeBackend } from "./index.js";

const SCHEMA = { type: "object", properties: { a: { $ref: "#/$defs/x" } }, $defs: { x: { type: "integer", minimum: 2 } }, additionalProperties: false };
const server = (name: string, id = name, hash = "1", tools = ["echo"]): SharedMcpServer => ({ id, name, hash, tools: tools.map((t) => ({ name: t, description: `about ${t}`, inputSchema: SCHEMA })) });

const STATUS = [["files", "sdk", "connected"], ["silence", "sdk", "connected"], ["files", "user", "connected"], ["gone", "sdk", "connected"], ["db", "project", "needs-auth"]].map(([name, source, status]) => ({ name, source, status }));

type Msg = { id?: unknown; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: unknown };
/** Claude's end of the way into a server. */
async function talk(instance: unknown, o: { dead?: boolean } = {}) {
  const got: Msg[] = [];
  const t = { onmessage: undefined as ((m: Msg) => void) | undefined, onclose: undefined as (() => void) | undefined, send: async (m: Msg) => (o.dead ? Promise.reject(new Error("Transport is closed")) : void got.push(m)) };
  await (instance as { connect(t: unknown): Promise<void> }).connect(t);
  let n = 0;
  const ask = async (method: string, params: Record<string, unknown> = {}) => {
    const id = ++n;
    t.onmessage!({ id, method, params });
    await vi.waitFor(() => expect(got.some((m) => m.id === id)).toBe(true));
    return got.find((m) => m.id === id)!;
  };
  return { ask, got, t, tell: (method: string, params = {}) => t.onmessage!({ method, params }) };
}

async function open(servers: SharedMcpServer[], call: SharedMcp["call"] = async (id, tool, args) => ({ content: [{ type: "text", text: `${id} ${tool} ${JSON.stringify(args)}` }] })) {
  const now = { servers };
  const seen: ToolCall[] = [];
  let options!: Options;
  const sets: Array<NonNullable<Options["mcpServers"]>> = [];
  const set = vi.fn(async (s: NonNullable<Options["mcpServers"]>) => (sets.push(s), { added: [], removed: [], errors: {} as Record<string, string> }));
  const queryFn = ((p: { options: Options }) => ((options = p.options), Object.assign((async function* () { await new Promise(() => {}); })(), { setMcpServers: set, mcpServerStatus: async () => STATUS, close: () => {}, interrupt: async () => {} }) as unknown as Query)) as never;
  const h = await new ClaudeBackend({ queryFn, env: {} }).start(
    { sessionId: "c", cwd: "D:/ws", mode: "agent", mcp: { servers: () => now.servers, call }, coreTools: [{ name: "delegate", description: "d", params: {}, run: async () => ({ text: "" }) }] },
    { decide: async (c): Promise<Decision> => (seen.push(c), { action: "allow" }), emit: () => {} },
  );
  let n = 0;
  const hook = async (tool_name: string, from?: { name: string; source: string }) => {
    const r = (await options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: "PreToolUse", tool_name, tool_input: {}, tool_use_id: `t${++n}`, session_id: "s", transcript_path: "", cwd: "", ...(from ? { mcp_server: from } : {}) } as never, `t${n}`, { signal: new AbortController().signal })) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
    return r.hookSpecificOutput.permissionDecision === "deny" ? r.hookSpecificOutput.permissionDecisionReason : (seen.at(-1)!.mcp?.shared ?? "allowed");
  };
  const instance = (name: string, of = options.mcpServers!) => (of[name] as unknown as { instance: unknown }).instance;
  return { h, now, options, sets, set, hook, instance };
}

describe("Claude and the shared MCP servers", () => {
  it("gives each under its own name with the server's own schema, and answers with the server's own result", async () => {
    const c = await open([server("files", "id-1"), server("web")]);
    expect(Object.keys(c.options.mcpServers!)).toEqual(["files", "web", "silence"]);
    const t = await talk(c.instance("files"));
    expect((await t.ask("initialize", { protocolVersion: "2025-11-25" })).result).toMatchObject({ protocolVersion: "2025-11-25", capabilities: { tools: {} } });
    expect((await t.ask("tools/list")).result).toEqual({ tools: [{ name: "echo", description: "about echo", inputSchema: SCHEMA }] });
    expect((await t.ask("tools/call", { name: "echo", arguments: { a: 2 } })).result).toEqual({ content: [{ type: "text", text: 'id-1 echo {"a":2}' }] });
    expect((await t.ask("resources/list")).error).toBeDefined();
  });

  it("only a call from inside the core is one of a shared server; another server with that name is refused", async () => {
    const c = await open([server("my-files", "id-1")]);
    expect(await c.hook("mcp__my-files__echo", { name: "my-files", source: "sdk" })).toBe("id-1");
    for (const [tool, from] of [
      ["mcp__my-files__echo", { name: "my-files", source: "project" }],
      ["mcp__my-files__other", { name: "my-files", source: "user" }],
      ["mcp__my-files__echo", undefined],
      ["mcp__my_files__echo", { name: "my_files", source: "user" }],
      ["mcp__My-Files__echo", { name: "My-Files", source: "user" }],
      ["mcp__my-files__x__echo", { name: "my-files__x", source: "user" }],
      ["mcp__my-files__x__echo", { name: "my-files__x", source: "sdk" }],
    ] as const) expect(await c.hook(tool, from), `${tool} ${from?.source}`).toMatch(/has the name of one the user shares|not available now/);
    expect(await c.hook("mcp__files__echo", { name: "files", source: "user" })).toBe("allowed");
    expect(await c.hook("mcp__silence__delegate", { name: "silence", source: "sdk" })).toBe("allowed");
  });

  it("are told among its connectors, apart from one of the user's own by the same name", async () => {
    const c = await open([server("files", "id-1")]);
    expect(await c.h.connectors!()).toEqual([{ name: "files", status: "connected", shared: true }, { name: "files", status: "connected" }, { name: "db", status: "needs_auth" }]);
  });

  it("Stop: the call is taken back, and an answer that comes too late harms nobody", async () => {
    const stopped: boolean[] = [];
    const call: SharedMcp["call"] = (_i, _t, _a, signal) => new Promise((r) => signal!.addEventListener("abort", () => (stopped.push(true), r({ content: [], isError: true }))));
    const c = await open([server("files")], call);
    const bad = vi.fn();
    process.on("unhandledRejection", bad);
    try {
      const t = await talk(c.instance("files"), { dead: true });
      t.t.onmessage!({ id: 1, method: "tools/call", params: { name: "echo" } });
      t.tell("notifications/cancelled", { requestId: 1 });
      t.t.onmessage!({ id: 2, method: "tools/call", params: { name: "echo" } });
      t.t.onclose!();
      await vi.waitFor(() => expect(stopped).toHaveLength(2));
      await new Promise((r) => setTimeout(r, 20));
      expect(bad).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", bad);
    }
  });

  it("a server added or turned off is told with the core's own, the others keep their object; nothing changed, nothing told", async () => {
    const c = await open([server("a"), server("b")]);
    await c.h.syncMcp!();
    expect(c.sets).toEqual([]);
    const a = c.instance("a");
    c.now.servers = [server("a"), server("c")];
    await c.h.syncMcp!();
    expect(Object.keys(c.sets[0]!)).toEqual(["a", "c", "silence"]);
    expect(c.instance("a", c.sets[0])).toBe(a);
    expect(await c.hook("mcp__c__echo", { name: "c", source: "sdk" })).toBe("c");
    // Its name is free again.
    expect(await c.hook("mcp__b__echo", { name: "b", source: "user" })).toBe("allowed");
    await c.h.syncMcp!();
    expect(c.sets).toHaveLength(1);
  });

  it("other tools, or another server, under a known name: Claude is told to read the list again", async () => {
    const c = await open([server("a", "id-1")]);
    const t = await talk(c.instance("a"));
    c.now.servers = [server("a", "id-2", "2", ["two"])];
    const done = c.h.syncMcp!();
    await vi.waitFor(() => expect(t.got).toMatchObject([{ method: "notifications/tools/list_changed" }]));
    expect((await t.ask("tools/list")).result).toMatchObject({ tools: [{ name: "two" }] });
    await done;
    expect(c.sets).toEqual([]);
    expect(await c.hook("mcp__a__two", { name: "a", source: "sdk" })).toBe("id-2");
    await c.h.syncMcp!();
    expect(t.got.filter((m) => m.method)).toHaveLength(1);
  });

  it("when Claude does not take them, the next message tries again", async () => {
    const c = await open([]);
    c.now.servers = [server("a")];
    c.set.mockResolvedValueOnce({ added: [], removed: [], errors: { a: "no" } });
    await expect(c.h.syncMcp!()).rejects.toThrow();
    // Claude may have it all the same: not one of the user's own.
    expect(await c.hook("mcp__a__echo", { name: "a", source: "sdk" })).toMatch(/not available now/);
    const first = (c.set.mock.calls[0]![0].a as unknown as { instance: unknown }).instance;
    const t = await talk(first);
    await c.h.syncMcp!();
    expect(c.set).toHaveBeenCalledTimes(2);
    expect(c.instance("a", c.sets[0])).toBe(first);
    c.now.servers = [server("a", "id-2", "2", ["two"])];
    const done = c.h.syncMcp!();
    await vi.waitFor(() => expect(t.got.some((m) => m.method === "notifications/tools/list_changed")).toBe(true));
    await t.ask("tools/list");
    await done;
    expect((await t.ask("tools/call", { name: "two" })).result).toMatchObject({ content: [{ text: "id-2 two {}" }] });
  });
});
