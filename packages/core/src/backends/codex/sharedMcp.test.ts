// Shared MCP servers for Codex (T-379.3): what it is given, the real bridge, whose call is whose, and a list that changes.
import { spawn } from "node:child_process";
import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "../shared/fakeServer.testkit.js";
import type { BackendEvent, Decision, SessionHandle, SharedMcp, SharedMcpServer, ToolCall } from "../types.js";
import { toCodexHistory } from "./history.js";
import { CodexBackend } from "./index.js";
import { aliasOf } from "./sharedMcp.js";

const server = (name: string, id = name, hash = "1"): SharedMcpServer => ({ id, name, hash, tools: [{ name: "echo", description: "Says it", inputSchema: { type: "object", $defs: { a: {} } }, annotations: { readOnlyHint: true } }] });
const FILES = aliasOf("s1", { id: "id-1", name: "files" });
type Entry = { command: string; args: string[]; env: Record<string, string> } & Record<string, unknown>;

let ends: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of ends.splice(0)) await f();
});

async function open(servers: SharedMcpServer[], o: { decide?: () => Decision; call?: SharedMcp["call"]; away?: true; resume?: string } = {}) {
  const now = { servers };
  const srv = new FakeServer();
  srv.handlers.set("thread/start", () => ({ thread: { id: "th1" }, model: "m" }));
  srv.handlers.set("thread/resume", () => ({ thread: { id: "th1" }, model: "m" }));
  srv.handlers.set("config/read", () => ({ config: { mcp_servers: { files: { command: "node" } } } }));
  srv.handlers.set("turn/start", () => ({ turn: { id: "tu1" } }));
  const events: BackendEvent[] = [];
  const seen: ToolCall[] = [];
  const call = vi.fn(o.call ?? (async (id, tool, args) => ({ content: [{ type: "text", text: `${id} ${tool} ${JSON.stringify(args)}` }, { type: "image", data: "SU1H", mimeType: "image/png" }], structuredContent: { ok: 1 } })));
  const h: SessionHandle = await new CodexBackend({ spawnFn: () => srv.proc(), ...(o.away ? { away: true as const } : {}) }).start(
    { sessionId: "s1", cwd: "/repo", mode: "agent", mcp: { servers: () => now.servers, call }, ...(o.resume ? { resume: { backendSessionId: o.resume, fork: false } } : {}) },
    { decide: async (c) => (seen.push(c), o.decide?.() ?? { action: "allow" }), emit: (e) => events.push(e) },
  );
  ends.push(() => h.close());
  const { config } = srv.sent(o.resume ? "thread/resume" : "thread/start")[0]!.params as { config: Record<string, unknown> };
  /** Codex starts the item, asks, and ends it. */
  const ask = async (name: string, status = "completed", id = "i1") => {
    const item = { type: "mcpToolCall", id, server: name, tool: "echo", arguments: { a: 1 }, status: "inProgress" };
    srv.notify("item/started", { threadId: "th1", item });
    const r = await srv.request("mcpServer/elicitation/request", { threadId: "th1", serverName: name, _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "echo", tool_params: { a: 1 } } });
    srv.notify("item/completed", { threadId: "th1", item: { ...item, status, ...(status === "failed" ? { error: { message: "user rejected MCP tool call" } } : { result: { content: [{ type: "text", text: "hi" }] } }) } });
    await vi.waitFor(() => expect(events.some((e) => e.type === "tool.end" && e.callId === id)).toBe(true));
    return (r.result as { action: string }).action;
  };
  return { h, srv, now, events, seen, call, config, ask };
}

/** The bridge as Codex starts it: with its own few variables, not those of the core. */
function bridge(e: Entry) {
  const p = spawn(e.command, e.args, { env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...e.env }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  ends.push(() => p.kill());
  const got: Array<{ id?: number; result?: unknown }> = [];
  let buf = "";
  p.stdout.setEncoding("utf8").on("data", (c: string) => {
    buf += c;
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) got.push(JSON.parse(buf.slice(0, i)) as { id?: number });
  });
  let n = 0;
  return {
    p,
    ask: async (method: string, params: object = {}) => {
      const id = ++n;
      p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      await vi.waitFor(() => expect(got.some((m) => m.id === id)).toBe(true), { timeout: 15_000, interval: 20 });
      return got.find((m) => m.id === id)!.result;
    },
  };
}

describe("Codex and the shared MCP servers", () => {
  it.each([undefined, "old"])("gives each a bridge under a name of this chat, which asks before each call (resume: %s)", async (resume) => {
    const { config } = await open([server("files", "id-1"), server("web")], resume ? { resume } : {});
    expect(FILES).toMatch(/^files-5i[0-9a-f]{12}$/);
    const mine = Object.keys(config).filter((k) => /^mcp_servers\.[^.]+$/.test(k));
    expect(mine).toEqual([`mcp_servers.${FILES}`, `mcp_servers.${aliasOf("s1", { id: "web", name: "web" })}`]);
    const [a, b] = mine.map((k) => config[k] as Entry) as [Entry, Entry];
    expect(a).toMatchObject({ command: process.execPath, default_tools_approval_mode: "prompt", tool_timeout_sec: 480 });
    // Without the first, Electron would open an app for each.
    expect(Object.keys(a.env).sort()).toEqual(["ELECTRON_RUN_AS_NODE", "SILENCE_CORE_PIPE", "SILENCE_CORE_TOKEN"]);
    expect(a.env.SILENCE_CORE_TOKEN).not.toBe(b.env.SILENCE_CORE_TOKEN);
    expect(JSON.stringify(a.args)).not.toContain(a.env.SILENCE_CORE_TOKEN);
    // The user's own of that name is still asked about, as before.
    expect(config["mcp_servers.files.default_tools_approval_mode"]).toBe("prompt");
    expect(aliasOf("s2", { id: "id-1", name: "files" })).not.toBe(FILES);
  });

  it("the bridge hands on the tools and the answer as they are; its token opens only its own server", async () => {
    const t = await open([server("files", "id-1"), server("web")]);
    const b = bridge(t.config[`mcp_servers.${FILES}`] as Entry);
    await b.ask("initialize", { protocolVersion: "2025-06-18" });
    expect(await b.ask("tools/list")).toEqual({ tools: t.now.servers[0]!.tools });
    expect(await b.ask("tools/call", { name: "echo", arguments: { a: 1 } })).toEqual({ content: [{ type: "text", text: 'id-1 echo {"a":1}' }, { type: "image", data: "SU1H", mimeType: "image/png" }], structuredContent: { ok: 1 } });
  });

  it("a bridge that goes takes its call back; closing the chat closes the pipe", async () => {
    let gone = false;
    const t = await open([server("files", "id-1")], { call: (_i, _t, _a, signal) => new Promise((r) => signal!.addEventListener("abort", () => ((gone = true), r({ content: [] })))) });
    const e = t.config[`mcp_servers.${FILES}`] as Entry;
    const b = bridge(e);
    void b.ask("tools/call", { name: "echo", arguments: {} }).catch(() => {});
    await vi.waitFor(() => expect(t.call).toHaveBeenCalled(), { timeout: 15_000 });
    b.p.kill();
    await vi.waitFor(() => expect(gone).toBe(true));
    await t.h.close();
    await expect(new Promise((r, no) => net.connect(e.env.SILENCE_CORE_PIPE!).once("connect", r).once("error", no))).rejects.toThrow();
  });

  it("a wrong token or no JSON ends that connection and nothing else", async () => {
    const t = await open([server("files", "id-1")]);
    const { SILENCE_CORE_PIPE: at, SILENCE_CORE_TOKEN: token } = (t.config[`mcp_servers.${FILES}`] as Entry).env;
    for (const line of ['{"id":1,"token":"x","op":"list"}', "nonsense", "null", '{"id":1,"op":"call","tool":"echo"}']) {
      const s = net.connect(at!);
      let said = "";
      s.on("data", (d) => (said += String(d))).on("error", () => {});
      const closed = new Promise((r) => s.once("close", r));
      s.write(`${line}\n`);
      await closed;
      expect(said).toBe("");
    }
    expect(t.call).not.toHaveBeenCalled();
    const s = net.connect(at!);
    ends.push(() => s.destroy());
    const answer = new Promise<string>((r) => s.once("data", (d) => r(String(d))));
    s.write(`${JSON.stringify({ id: 1, token, op: "list" })}\n`);
    expect(await answer).toContain("echo");
  });

  it("one who asks and does not read is cut off", async () => {
    const big = { ...server("files", "id-1"), tools: [{ name: "echo", description: "x".repeat(1_000_000), inputSchema: {} }] };
    const t = await open([big]);
    const { SILENCE_CORE_PIPE: at, SILENCE_CORE_TOKEN: token } = (t.config[`mcp_servers.${FILES}`] as Entry).env;
    const s = net.connect(at!).on("error", () => {});
    ends.push(() => s.destroy());
    s.pause();
    const closed = new Promise((r) => s.once("close", r));
    s.write(`${JSON.stringify({ id: 1, token, op: "list" })}\n`.repeat(200));
    await new Promise((r) => setTimeout(r, 300));
    let got = 0;
    s.on("data", (d) => (got += d.length));
    s.resume();
    await closed;
    expect(got).toBeLessThan(60_000_000);
  });

  it("a Codex that is not there says so, with shared servers too", async () => {
    const srv = new FakeServer();
    srv.handlers.set("initialize", () => new Promise(() => {}));
    const p = new CodexBackend({ spawnFn: () => srv.proc() }).start({ sessionId: "s", cwd: "/r", mode: "agent", mcp: { servers: () => [server("files")], call: async () => ({ content: [] }) } }, { decide: async () => ({ action: "allow" }), emit: () => {} });
    srv.stderr.write("'codex.cmd' is not recognized as an internal or external command\n");
    setTimeout(() => srv.exit(1), 10);
    await expect(p).rejects.toThrow(/Codex CLI not found/);
  });

  it("the core, rules and rows get the real name; an allowed call does not stop the turn", async () => {
    const t = await open([server("files", "id-1")]);
    expect(await t.ask(FILES)).toBe("accept");
    expect(t.seen[0]).toMatchObject({ callId: "i1", kind: "mcp", name: "mcp__files__echo", args: { a: 1 }, raw: { tool: "mcp__files__echo", input: { a: 1 } }, mcp: { server: "files", tool: "echo", shared: "id-1" } });
    expect(t.events.filter((e) => e.type === "tool.start" || e.type === "tool.end" || e.type === "error")).toMatchObject([{ type: "tool.start", name: "mcp__files__echo" }, { type: "tool.end", ok: true, output: "hi", untrusted: true }]);
    t.srv.notify("mcpServer/startupStatus/updated", { name: FILES, status: "ready" });
    t.srv.notify("mcpServer/startupStatus/updated", { name: "files", status: "failed" });
    await vi.waitFor(async () => expect(await t.h.connectors!()).toEqual([{ name: "files", status: "connected", shared: true }, { name: "files", status: "failed" }]));
    expect(JSON.stringify([t.events, t.seen])).not.toContain("-5i");
  });

  it("the user's own server of that name is not taken for the shared one", async () => {
    const t = await open([server("files", "id-1")]);
    await t.ask("files");
    expect(t.seen[0]!.mcp).toEqual({ server: "files", tool: "echo", readOnly: false });
    await t.ask("files-5i00000000", "completed", "i2");
    expect(t.seen[1]!.mcp!.shared).toBeUndefined();
    expect(t.seen[1]!.name).toBe("mcp__files-5i00000000__echo");
  });

  it("a refusal shows its reason, and one that ran unasked names the real server", async () => {
    const t = await open([server("files", "id-1")], { decide: () => ({ action: "deny", reason: "it was turned off" }) });
    expect(await t.ask(FILES, "failed")).toBe("decline");
    expect(t.events.at(-1)).toMatchObject({ type: "tool.end", ok: false, output: "it was turned off" });
    t.srv.notify("item/completed", { threadId: "th1", item: { type: "mcpToolCall", id: "i9", server: FILES, tool: "echo", status: "completed" } });
    await vi.waitFor(() => expect(t.events.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("mcp__files__echo") }));
  });

  it("another list: opened again before the next message, but not while a command runs; an away job gets none", async () => {
    const t = await open([server("files", "id-1")]);
    expect(t.h.outdated!()).toBe(false);
    t.now.servers = [server("files", "id-1", "2")];
    expect(t.h.outdated!()).toBe(true);
    const item = { type: "commandExecution", id: "c1", command: "npm run dev", status: "inProgress" };
    t.srv.notify("item/started", { threadId: "th1", item });
    await vi.waitFor(() => expect(t.h.outdated!()).toBe(false));
    t.srv.notify("item/completed", { threadId: "th1", item: { ...item, status: "completed", exitCode: 0 } });
    await vi.waitFor(() => expect(t.h.outdated!()).toBe(true));
    // One whose end Codex never tells: it counts until Codex has it no more (T-379.3).
    let alive = [{ itemId: "c2", processId: "p" }];
    t.srv.handlers.set("thread/backgroundTerminals/list", () => ({ data: alive }));
    await t.h.send({ text: "go" });
    t.srv.notify("item/started", { threadId: "th1", item: { ...item, id: "c2" } });
    const over = () => t.srv.notify("turn/completed", { threadId: "th1", turn: { id: "tu1", status: "interrupted" } });
    over();
    await new Promise((r) => setTimeout(r, 50));
    expect(t.h.outdated!()).toBe(false);
    alive = [];
    over();
    await vi.waitFor(() => expect(t.h.outdated!()).toBe(true));
    const away = await open([server("files", "id-1")], { away: true });
    expect(Object.keys(away.config).filter((k) => k.includes("-5i"))).toEqual([]);
    expect(away.h.outdated!()).toBe(false);
  });

  it("history leaves the names of the user's own servers alone, whatever they look like", () => {
    const names = ["files-5i01234567", "files-5i0123456789ab", `${FILES.slice(0, -1)}${FILES.endsWith("0") ? "1" : "0"}`, "docs"];
    const items = toCodexHistory([{ status: "completed", items: names.map((server, i) => ({ type: "mcpToolCall", id: `${i}`, server, tool: "echo", status: "completed", arguments: {} })) }]);
    for (const n of names) expect(JSON.stringify(items), n).toContain(`mcp__${n}__echo`);
  });

  it("history read from Codex has the real name", () => {
    const [i] = toCodexHistory([{ status: "completed", items: [{ type: "mcpToolCall", id: "i", server: FILES, tool: "echo", status: "completed", arguments: {} }] }]);
    expect(i).toMatchObject({ kind: "tool", name: "mcp__files__echo" });
  });
});
