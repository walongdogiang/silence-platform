// Shared MCP servers for agy (T-379.4): what it is given, whose call is whose, a refusal, long calls and a list that changes.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeServer } from "../shared/fakeServer.testkit.js";
import type { BackendEvent, Decision, SharedMcp, SharedMcpServer, StartOptions, ToolCall } from "../types.js";
import { MCP_CALL, OPTIONS } from "./fixtures.testkit.js";
import { AgyBackend, coreServerName, STRICT_CHECK_FILE } from "./index.js";
import { isOwnFile } from "./ownFiles.js";

type Msg = Record<string, unknown>;
type Entry = { name: string; env: Array<{ name: string; value: string }> };

const LONG = `t${"o".repeat(63)}`;
const server = (name: string, o: Partial<SharedMcpServer> = {}): SharedMcpServer => ({
  id: `id-${name}`, name, hash: "1", ...o,
  tools: o.tools ?? [{ name: "echo", description: "Says it", inputSchema: { type: "object", $defs: { a: {} } }, annotations: { readOnlyHint: true } }, { name: LONG, inputSchema: { type: "object", properties: { toolSummary: { type: "string" } } } }],
});

let ends: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of ends.splice(0)) await f();
});

async function open(servers: SharedMcpServer[], o: { decide?: (c: ToolCall) => Decision; call?: SharedMcp["call"]; start?: Partial<StartOptions>; waitMs?: number; away?: true } = {}) {
  const now = { servers };
  const dir = mkdtempSync(path.join(os.tmpdir(), "agy-mcp-"));
  writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: "1", ok: true }));
  const srv = new FakeServer();
  const prompts: Array<(r: Msg) => void> = [];
  srv.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { version: "1" } }));
  srv.handlers.set("session/new", () => {
    srv.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "plan" }] } });
    return { sessionId: "s1", models: { currentModelId: "m" } };
  });
  srv.handlers.set("session/prompt", () => new Promise<Msg>((r) => prompts.push(r)));
  const events: BackendEvent[] = [];
  const seen: ToolCall[] = [];
  const call = vi.fn(o.call ?? (async (id, tool, args) => ({ content: [{ type: "text", text: `${id} ${tool} ${JSON.stringify(args)}` }] })));
  const h = await new AgyBackend({ spawnFn: () => srv.proc(), dataDir: dir, ...(o.waitMs ? { coreToolWaitMs: o.waitMs } : {}), ...(o.away ? { away: { args: [], offers: () => undefined } } : {}) }).start(
    { sessionId: "core1", cwd: "C:/repo", mode: "agent", mcp: { servers: () => now.servers, call }, ...o.start },
    { decide: async (c) => (seen.push(c), o.decide?.(c) ?? { action: "allow" }), emit: (e) => events.push(e) },
  );
  ends.push(() => h.close());
  const given = (m = srv.sent("session/load").at(-1) ?? srv.sent("session/new").at(-1)) => (m!.params as { mcpServers: Entry[] }).mcpServers;
  const ask = async (name: string, tool: string, args: unknown = {}) => ((await srv.request("session/request_permission", { sessionId: "s1", toolCall: MCP_CALL(name, tool, args), options: OPTIONS })).result as { outcome: { optionId: string } }).outcome.optionId;
  return { h, srv, now, dir, events, seen, call, given, ask, prompts };
}

/** What the bridge does over the pipe. */
function pipe(e: Entry, op: "list" | "call", tool = "", args: Msg = {}): Promise<Msg> {
  const env = Object.fromEntries(e.env.map((v) => [v.name, v.value]));
  const sock = net.connect(env.SILENCE_CORE_PIPE!).setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let got = "";
    sock.on("error", reject).on("data", (c: string) => {
      got += c;
      if (!got.endsWith("\n")) return;
      resolve((JSON.parse(got) as { result: Msg }).result);
      sock.destroy();
    });
    sock.write(`${JSON.stringify({ id: 1, token: env.SILENCE_CORE_TOKEN, op, tool, args })}\n`);
  });
}

describe("agy and the shared MCP servers", () => {
  it("each has a new name every time, its tools as they are, and none too long for agy", async () => {
    const t = await open([server("github-of-the-team"), server("db")]);
    const [core, a, b] = t.given();
    expect(core!.name).toBe(coreServerName("core1"));
    expect([a!.name, b!.name]).toEqual([expect.stringMatching(/^github-o-5i[0-9a-f]{8}$/), expect.stringMatching(/^db-5i[0-9a-f]{8}$/)]);
    const { tools } = (await pipe(a!, "list")) as { tools: Array<{ name: string }> };
    expect(tools[0]).toEqual({ ...server("x").tools[0], description: "[MCP server github-of-the-team] Says it" });
    for (const tool of tools) expect(`mcp_${a!.name}_${tool.name}`.length).toBeLessThanOrEqual(64);
    const again = await open([server("db")]);
    expect(again.given()[1]!.name).not.toBe(b!.name);
  });

  it("the core, rules and rows get the real names; the call goes with agy's own key taken out, where the tool does not know it", async () => {
    const t = await open([server("files")]);
    await t.h.send({ text: "go" });
    const e = t.given()[1]!;
    expect(await t.ask(e.name, "echo", { a: 1, toolSummary: "Say" })).toBe("allow");
    expect(t.seen[0]).toEqual({ callId: "call_mcp", kind: "mcp", name: "mcp__files__echo", args: { a: 1 }, raw: { tool: "mcp__files__echo", input: { a: 1 } }, mcp: { server: "files", tool: "echo", readOnly: false, shared: "id-files" }, cwd: "C:/repo" });
    expect(await pipe(e, "call", "echo", { a: 1, toolSummary: "Say" })).toEqual({ content: [{ type: "text", text: 'id-files echo {"a":1}' }] });
    const short = ((await pipe(e, "list")) as { tools: Array<{ name: string }> }).tools[1]!.name;
    expect(await t.ask(e.name, short, { toolSummary: "mine" })).toBe("allow");
    expect(t.seen[1]).toMatchObject({ name: `mcp__files__${LONG}`, raw: { input: { toolSummary: "mine" } } });
    expect(await pipe(e, "call", short, { toolSummary: "mine" })).toEqual({ content: [{ type: "text", text: `id-files ${LONG} {"toolSummary":"mine"}` }] });
    t.srv.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "tool_call_update", ...MCP_CALL(e.name, "echo"), status: "completed" } });
    await vi.waitFor(() => expect(t.events.at(-1)).toMatchObject({ type: "tool.end", untrusted: true }));
    expect(t.events.find((x) => x.type === "tool.start")).toMatchObject({ name: "mcp__files__echo" });
    expect(JSON.stringify([t.events, t.seen])).not.toContain(e.name);
  });

  it("refused: agy is told no and gets the reason; nothing is let through for the core to stop", async () => {
    const t = await open([server("files")], { decide: () => ({ action: "deny", reason: "the user declined" }) });
    await t.h.send({ text: "go" });
    expect(await t.ask(t.given()[1]!.name, "echo")).toBe("deny");
    t.prompts[0]!({ stopReason: "end_turn" });
    const next = await t.srv.waitSent("session/prompt", 2);
    expect(JSON.stringify(next.params)).toContain("mcp__files__echo: the user declined");
    expect(t.call).not.toHaveBeenCalled();
  });

  it("no such tool, or arguments that are none: refused without a card", async () => {
    const t = await open([server("files")]);
    await t.h.send({ text: "go" });
    const { name } = t.given()[1]!;
    expect([await t.ask(name, "nope"), await t.ask(name, "echo", "text"), await t.ask(name, "echo", [1])]).toEqual(["deny", "deny", "deny"]);
    expect(t.seen).toEqual([]);
  });

  it("another server is not taken for a shared one, whatever its name", async () => {
    const t = await open([server("files")]);
    await t.h.send({ text: "go" });
    for (const name of ["files", "files-5i00000000", "silence"]) await t.ask(name, "echo");
    expect(t.seen.map((c) => [c.kind, c.mcp])).toEqual([["other", undefined], ["other", undefined], ["other", undefined]]);
  });

  it("a call that takes longer than agy waits is fetched with core_wait, content and all", async () => {
    let done: (r: { content: Msg[] }) => void = () => {};
    const t = await open([server("files")], { waitMs: 40, call: () => new Promise((r) => (done = r)) });
    await t.h.send({ text: "go" });
    const [core, e] = t.given();
    const { text } = (await pipe(e!, "call", "echo")) as { text: string };
    expect(text).toContain(`Call core_wait of the MCP server ${core!.name}`);
    const id = /id (\w+)/.exec(text)![1]!;
    expect(await t.ask(core!.name, "core_wait", { id })).toBe("allow");
    done({ content: [{ type: "image", data: "SU1H", mimeType: "image/png" }] });
    expect(await pipe(core!, "call", "core_wait", { id })).toEqual({ content: [{ type: "image", data: "SU1H", mimeType: "image/png" }] });
    expect(t.seen).toEqual([]);
  });

  it("the description of a shared tool is read without a card, and only that", async () => {
    const t = await open([server("files")]);
    await t.h.send({ text: "go" });
    const { name } = t.given()[1]!;
    const at = (...p: string[]) => path.join(t.dir, "antigravity-cli", "mcp", ...p);
    const read = async (p: string) => {
      await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: "r", kind: "read", name: "read_file", status: "pending", locations: [{ path: p }], rawInput: { Path: p } }, options: OPTIONS });
      return t.seen.at(-1)!.ownFile;
    };
    mkdirSync(at(name), { recursive: true });
    expect(await read(at(name, "echo.json"))).toBe(true);
    for (const p of [at(name, "nope.json"), at("files", "echo.json"), at(name, "..", "other", "echo.json"), at(name, "echo.txt")]) expect(await read(p), p).toBeUndefined();
    expect(isOwnFile({ kind: "read", name: "read_file", locations: [{ path: "echo.json" }], rawInput: { Path: "echo.json" } }, { dir: t.dir, conversation: "c" })).toBe(false);
    await t.h.close();
    expect(existsSync(at(name))).toBe(false);
  });

  it("another list: loaded in the same process before the next message, under new names", async () => {
    const t = await open([server("files")]);
    const old = t.given()[1]!.name;
    await t.h.syncMcp!();
    expect(t.srv.sent("session/load")).toEqual([]);
    mkdirSync(path.join(t.dir, "antigravity-cli", "mcp", old), { recursive: true });
    t.now.servers = [server("files", { hash: "2" }), server("db")];
    let loaded: (r: Msg) => void = () => {};
    t.srv.handlers.set("session/load", () => new Promise((r) => (loaded = r)));
    const sync = t.h.syncMcp!();
    const sent = t.h.send({ text: "go" });
    await t.srv.waitSent("session/load");
    expect(t.srv.sent("session/prompt")).toEqual([]);
    loaded({});
    await Promise.all([sync, sent]);
    await t.srv.waitSent("session/prompt");
    expect(t.given().slice(1).map((e) => e.name.split("-5i")[0])).toEqual(["files", "db"]);
    expect(t.given()[1]!.name).not.toBe(old);
    expect(existsSync(path.join(t.dir, "antigravity-cli", "mcp", old))).toBe(false);
    await t.ask(old, "echo");
    expect(t.seen.at(-1)!.kind).toBe("other");
    expect(t.h.outdated!()).toBe(false);
  });

  it("agy does not load it: the message goes out all the same, and the next one gets a new process", async () => {
    const t = await open([]);
    t.now.servers = [server("db")];
    t.srv.handlers.set("session/load", () => {
      throw new Error("no");
    });
    await t.h.syncMcp!();
    await t.h.send({ text: "go" });
    await t.srv.waitSent("session/prompt");
    expect(t.h.outdated!()).toBe(true);
  });

  it("agy ends while it loads: the message fails instead of a turn that never ends", async () => {
    const t = await open([], { start: { repoConfigOk: async () => true } });
    t.now.servers = [server("db")];
    t.srv.handlers.set("session/load", () => (t.srv.exit(1), new Promise(() => {})));
    await t.h.syncMcp!();
    await expect(t.h.send({ text: "go" })).rejects.toThrow(/Send the message again/);
    expect(t.h.exited!()).toBeTruthy();
  });

  it("the repository's config changed and is not approved: agy does not load it again", async () => {
    let ok = true;
    const t = await open([], { start: { repoConfigOk: async () => ok } });
    t.now.servers = [server("db")];
    ok = false;
    await t.h.syncMcp!();
    expect(t.srv.sent("session/load")).toEqual([]);
  });

  it("no compaction goes out before the list is loaded", async () => {
    const t = await open([]);
    t.now.servers = [server("db")];
    let loaded: (r: Msg) => void = () => {};
    t.srv.handlers.set("session/load", () => new Promise((r) => (loaded = r)));
    void t.h.syncMcp!();
    await t.srv.waitSent("session/load");
    void t.h.compact!();
    await new Promise((r) => setTimeout(r, 30));
    expect(t.srv.sent("session/prompt")).toEqual([]);
    loaded({});
    await t.srv.waitSent("session/prompt");
  });

  it("Stop while a message waits for it: the message never goes out", async () => {
    const t = await open([]);
    t.now.servers = [server("db")];
    let loaded: (r: Msg) => void = () => {};
    t.srv.handlers.set("session/load", () => new Promise((r) => (loaded = r)));
    void t.h.syncMcp!();
    await t.srv.waitSent("session/load");
    const sent = t.h.send({ text: "go" });
    await t.h.interrupt();
    loaded({});
    await sent;
    expect(t.srv.sent("session/prompt")).toEqual([]);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" });
  });

  it("an away job gets none", async () => {
    const t = await open([server("files")], { away: true });
    expect(t.given()).toEqual([]);
  });
});
