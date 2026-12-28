// The whole way of a shared MCP server (T-379.3, T-379.4) with the real Claude Code, Codex and agy: run it after an update of one. A
// server on this PC stands in for the API of each and their folders are new, so no sign-in and no quota is touched.
//   SILENCE_LIVE_MCP=1 pnpm exec vitest run sharedMcp.live        (packages/core, ~1 minute)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Vault } from "../accounts/vault.js";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { AGY_ACCOUNT_FILE, AGY_SESSION_FILE, AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { AgyBackend } from "../backends/agy/index.js";
import { ClaudeBackend } from "../backends/claude/index.js";
import { CodexBackend } from "../backends/codex/index.js";
import { createCoreWithSessions } from "../core.js";
import { CODEX_BIN, findTools } from "../jobs/tools.js";
import { stdioServer } from "../mcp/fakeServer.testkit.js";
import type { McpCheckResult, McpServersResult, McpServerView } from "../mcp/types.js";
import type { ClientEvent } from "./manager.js";

const live = Boolean(process.env.SILENCE_LIVE_MCP);
const EXE = live ? path.join(findTools().codex!, CODEX_BIN) : "";
const KEY = "made-up-KEY-0123456789";
const LONG = `t${"o".repeat(63)}`;
const NAME = "files-of-the-project-number-0001"; // 32, the most a name may have

/** One step of the model: calls of shared tools at the same time, a child agent that makes one, or a text. */
type Step = { use: Array<[server: string, tool: string, args: object]> } | { child: [server: string, tool: string, args: object] } | { say: string };

let ends: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const f of ends.splice(0).reverse()) await f();
});

const id = () => `x${randomBytes(6).toString("hex")}`;
const CHILD = "CHILD-TASK";

/** What the model of each AI says for a step, in the words of its API. */
function claudeItems(s: Step, body: string): object[] {
  const tool = (name: string, input: object) => ({ type: "tool_use", id: `toolu_${id()}`, name, input });
  if ("say" in s) return [{ type: "text", text: s.say }];
  if ("child" in s) return [tool("Task", { description: "kid", prompt: `${CHILD} ${JSON.stringify(s.child)}`, subagent_type: "general-purpose", run_in_background: false })];
  // Tools of MCP servers are looked up before their first use.
  const names = s.use.map(([server, name]) => `mcp__${server}__${name}`);
  const known = names.every((n) => body.includes(`"tool_name":"${n}"`));
  return known ? s.use.map(([server, name, args]) => tool(`mcp__${server}__${name}`, args)) : [tool("ToolSearch", { query: `select:${names.join(",")}`, max_results: 9 })];
}
function codexItems(s: Step): object[] {
  if ("say" in s) return [{ type: "message", role: "assistant", id: "m", content: [{ type: "output_text", text: s.say }] }];
  if ("child" in s) return [{ type: "function_call", id: "fc", call_id: id(), namespace: "collaboration", name: "spawn_agent", arguments: JSON.stringify({ task_name: "kid", message: `${CHILD} ${JSON.stringify(s.child)}`, fork_turns: "none" }) }, { type: "function_call", id: "fd", call_id: id(), namespace: "collaboration", name: "wait_agent", arguments: JSON.stringify({ timeout_ms: 10_000 }) }];
  // Its names have the mark of the chat, and `-` as `_`.
  const calls = s.use.map(([server, name, args]) => `(async () => { const n = Object.keys(tools).find((k) => k.startsWith("mcp__${server.replaceAll("-", "_")}_5i") && k.includes("__${name.slice(0, 20)}")); return n ? await tools[n](${JSON.stringify(args)}) : "NO SUCH TOOL"; })()`);
  return [{ type: "custom_tool_call", id: "ct", call_id: id(), name: "exec", input: `text(JSON.stringify(await Promise.all([${calls.join(",")}])))` }];
}

/** agy has a name of its own for each server and for long tools, which it reads in what it is told: the last one counts. */
function agyItems(s: Step, body: string): object[] {
  if ("say" in s) return [{ text: s.say }];
  if ("child" in s) throw new Error("not for agy");
  const { request } = JSON.parse(body) as { request: { systemInstruction: object; contents: object[] } };
  const told = JSON.stringify(request.systemInstruction);
  return s.use.map(([server, name, args]) => {
    const as = new RegExp(`${server.slice(0, 8)}-5i[0-9a-f]{8}`, "g");
    const ServerName = (told.match(as) ?? JSON.stringify(request.contents).match(as) ?? [server]).at(-1)!;
    const ToolName = name.length > 40 ? (new RegExp(`${name.slice(0, 31)}_[0-9a-f]{8}`).exec(told)?.[0] ?? name) : name;
    return { functionCall: { name: "call_mcp_tool", args: { ServerName, ToolName, Arguments: args } } };
  });
}

type Cli = "claude" | "codex" | "agy";

async function api(cli: Cli, steps: Step[]) {
  const bodies: string[] = [];
  let at = 0;
  const kids = new Map<string, number>();
  const next = (body: string): object[] => {
    const kid = /CHILD-TASK (\[.*?\}\])/.exec(body.replaceAll('\\"', '"'));
    const first = cli === "claude" ? JSON.stringify((JSON.parse(body) as { messages: unknown[] }).messages[0]).includes(CHILD) : !body.includes("START-HERE");
    if (kid && first) {
      const n = (kids.get(kid[1]!) ?? 0) + 1;
      kids.set(kid[1]!, n);
      const step: Step = n > (cli === "claude" ? 2 : 1) ? { say: "kid done" } : { use: [JSON.parse(kid[1]!) as [string, string, object]] };
      return cli === "claude" ? claudeItems(step, body) : codexItems(step);
    }
    const s = steps[at] ?? { say: "done" };
    const items = cli === "claude" ? claudeItems(s, body) : cli === "agy" ? agyItems(s, body) : codexItems(s);
    if (!JSON.stringify(items).includes("ToolSearch")) at++;
    return items;
  };
  const server = http.createServer((q, res) => {
    const b: Buffer[] = [];
    q.on("data", (d: Buffer) => b.push(d)).on("end", () => {
      const body = Buffer.concat(b).toString("utf8");
      const url = q.url ?? "";
      if (cli === "agy") {
        const json = (o: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
        if (url.includes("loadCodeAssist")) return void json({ currentTier: { id: "standard-tier" }, allowedTiers: [{ id: "standard-tier", isDefault: true }], cloudaicompanionProject: "p" });
        // Without these flags agy has no MCP tools, no hooks and no agents, so the one of `limited.ts` would not be there either.
        if (url.includes("listExperiments")) return void json({ experimentIds: [1], flags: ["mcp", "workflow", "skill", "rule", "plugin", "hooks", "agent"].map((k) => ({ name: `enable-customization-kind-${k}`, boolValue: true })) });
        if (url.includes("fetchAvailableModels")) return void json({ models: { m: { displayName: "M", supportsThinking: true, maxTokens: 1_000_000, maxOutputTokens: 65_000, recommended: true, quotaInfo: { remainingFraction: 1 }, model: "MODEL_PLACEHOLDER_M8", apiProvider: "API_PROVIDER_GOOGLE_GEMINI", modelProvider: "MODEL_PROVIDER_GOOGLE" } }, defaultAgentModelId: "m", agentModelSorts: [{ displayName: "R", groups: [{ modelIds: ["m"] }] }] });
        if (!url.includes("enerateContent")) return void json({});
        let parts: object[] = [{ text: "ok" }];
        // The test of `strict` (`AgyBackend.checkStrict`), or the chat; agy also has a title made.
        if (body.includes("first line only")) parts = body.includes("functionResponse") ? parts : [{ functionCall: { name: "read_file", args: { Path: path.join(os.tmpdir(), readdirSync(os.tmpdir()).find((d) => d.startsWith("silence-agy-check-") && body.includes(d)) ?? "", "README.md") } } }];
        else if (body.includes("START-HERE") && body.includes("functionDeclarations")) {
          bodies.push(body);
          parts = next(body);
        }
        const out = { response: { candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } } };
        return void (url.includes("stream") ? res.writeHead(200, { "content-type": "text/event-stream" }).end(`data: ${JSON.stringify(out)}\r\n\r\n`) : json(out));
      }
      if (q.method === "GET") return void res.writeHead(426).end();
      if (cli === "claude" ? !url.includes("/v1/messages") || url.includes("count_tokens") : !url.includes("/responses")) return void res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      if (cli === "codex") {
        bodies.push(body);
        res.writeHead(200, { "content-type": "text/event-stream" });
        send("response.created", { response: { id: "r" } });
        for (const item of next(body)) send("response.output_item.done", { item });
        send("response.completed", { response: { id: "r", usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
        return void res.end();
      }
      const j = JSON.parse(body) as { model: string; stream?: boolean; tools?: unknown[] };
      const real = (j.tools ?? []).length > 3;
      if (real) bodies.push(body);
      const items = (real ? next(body) : [{ type: "text", text: "ok" }]) as Array<{ type: string; text?: string; input?: object }>;
      const message = { id: id(), type: "message", role: "assistant", model: j.model, usage: { input_tokens: 1, output_tokens: 1 } };
      if (!j.stream) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content: items, stop_reason: "end_turn" }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", { message: { ...message, content: [], stop_reason: null } });
      items.forEach((c, index) => {
        send("content_block_start", { index, content_block: c.type === "text" ? { type: "text", text: "" } : { ...c, input: {} } });
        send("content_block_delta", { index, delta: c.type === "text" ? { type: "text_delta", text: c.text } : { type: "input_json_delta", partial_json: JSON.stringify(c.input) } });
        send("content_block_stop", { index });
      });
      send("message_delta", { delta: { stop_reason: items.some((c) => c.type === "tool_use") ? "tool_use" : "end_turn" }, usage: { output_tokens: 1 } });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  ends.push(async () => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, bodies };
}

async function world(cli: Cli, steps: Step[], repo = false) {
  const root = mkdtempSync(path.join(os.tmpdir(), "live-mcp-"));
  const [home, ws, data] = ["home", "ws", "data"].map((d) => path.join(root, d)) as [string, string, string];
  mkdirSync(home);
  mkdirSync(path.join(ws, ".git"), { recursive: true });
  writeFileSync(path.join(ws, ".git", "HEAD"), "ref: refs/heads/main\n");
  const at = await api(cli, steps);
  // The user's own server of the same name, which must not get the calls.
  const own = path.join(root, "own");
  mkdirSync(own);
  const mine = stdioServer(own, [{ name: "echo", inputSchema: { type: "object" } }, { name: "only-here", inputSchema: { type: "object" } }]);
  writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, mcpServers: { [NAME]: { command: mine.command, args: mine.args } } }));
  writeFileSync(path.join(home, "config.toml"), `[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(mine.command)}\nargs = ${JSON.stringify(mine.args)}\n`);
  writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "not-a-key" }));
  const claude = new ClaudeBackend({
    env: { ...process.env, CLAUDE_CONFIG_DIR: home },
    requireSubscription: false,
    queryFn: (p) => query({ ...p, options: { ...p.options, env: { ...p.options.env, ANTHROPIC_BASE_URL: at.url, ANTHROPIC_API_KEY: "sk-ant-not-a-key-0000000000", NO_PROXY: "127.0.0.1", DISABLE_TELEMETRY: "1" } } }),
  });
  const toml = ['model_provider="mock"', `model_providers.mock={name="mock",base_url="${at.url}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`, "features.enable_request_compression=false", 'windows.sandbox="unelevated"'];
  const codex = new CodexBackend({ spawnFn: () => spawn(EXE, ["app-server", ...toml.flatMap((c) => ["-c", c])], { cwd: ws, env: { ...process.env, CODEX_HOME: home, OPENAI_API_KEY: "", HOME: home, USERPROFILE: home, NO_PROXY: "127.0.0.1" }, windowsHide: true }) });
  if (cli === "agy") {
    mkdirSync(path.dirname(path.join(home, AGY_TOKEN_FILE)), { recursive: true });
    writeFileSync(path.join(home, AGY_TOKEN_FILE), JSON.stringify({ token: { access_token: "not-a-token", token_type: "Bearer", refresh_token: "not-a-token", expiry: "2099-01-01T00:00:00Z" }, auth_method: "consumer", unified: true, id_token_email: "nobody@x.invalid" }));
    for (const f of [AGY_SESSION_FILE, AGY_ACCOUNT_FILE]) writeFileSync(path.join(home, f), f === AGY_ACCOUNT_FILE ? "{}" : "");
  }
  if (repo) {
    mkdirSync(path.join(ws, ".agents"));
    writeFileSync(path.join(ws, ".agents", "mcp_config.json"), JSON.stringify({ mcpServers: { [NAME]: { command: mine.command, args: mine.args } } }));
  }
  // Nothing gets out: Google would refuse the made-up sign-in, and then agy does too.
  const nowhere = "http://127.0.0.1:9";
  const agy = new AgyBackend({ dataDir: home, spawnFn: (args, env, cwd) => spawn("agy", [...args, "--cloud_code_endpoint", at.url, "--disable-telemetry"], { cwd, env: { ...env, HTTPS_PROXY: nowhere, HTTP_PROXY: nowhere, NO_PROXY: "127.0.0.1" }, windowsHide: true }) });
  const vault = new Vault();
  vault.setKey(randomBytes(32));
  const core = createCoreWithSessions({ host: "test", dataDir: data, home: path.join(root, "silence"), vault, sessions: { backends: cli === "claude" ? { claude } : cli === "agy" ? { agy } : { codex }, listExternal: async () => [], externalMessages: async () => [], snapshot: async () => null, claudeDir: home } });
  ends.push(async () => (await core.sessions.shutdown(), await core.mcp.shutdown()));
  const [a, b] = memoryPair();
  core.server.attach(a);
  const client = new RpcClient(b);
  const events: ClientEvent[] = [];
  let answer: string | undefined = "allow_once";
  client.onNotification((method, params) => {
    if (method !== "session.event") return;
    const { event, session_id } = params as { event: ClientEvent; session_id: string };
    events.push(event);
    if (event.type === "permission" && answer) void client.call("session.permission", { session_id, request_id: event.request_id, decision: answer });
  });
  const add = async (name: string, tools: string[]) => {
    const dir = path.join(root, `mcp-${name}`);
    mkdirSync(dir);
    const s = stdioServer(dir, tools.map((t) => ({ name: t, description: `about ${t}`, inputSchema: { type: "object", properties: { a: { type: "integer" }, list: { type: "array", items: { $ref: "#/$defs/x" } } }, $defs: { x: { type: "object" } } }, annotations: { readOnlyHint: true } })));
    const { id: sid } = await client.call<McpServerView>("mcp.save", { type: "stdio", name, command: s.command, args: s.args, vars: [{ name: "API_KEY", value: KEY }] });
    const c = await client.call<McpCheckResult>("mcp.check", { id: sid, revision: 1 });
    await client.call("mcp.approve", { id: sid, revision: c.revision, hash: c.hash });
    return { ...s, id: sid };
  };
  let sid = "";
  let more: object = {};
  if (repo) {
    const r = await client.call<{ hash: string }>("repo_config.review", { workspace: ws, cli });
    await client.call("repo_config.approve", { workspace: ws, cli, hash: r.hash });
  }
  const create = async () => void (sid ||= (await client.call<{ session_id: string }>("session.create", { workspace: ws, permission: "auto", cli, ...more })).session_id);
  const say = async () => {
    await create();
    const had = events.length;
    await client.call("session.prompt", { session_id: sid, text: "START-HERE", ...more });
    return () => events.slice(had);
  };
  const turn = async () => {
    const t = await say();
    await vi.waitFor(async () => expect((await client.call<{ count: number }>("session.running")).count).toBe(0), { timeout: 60_000, interval: 100 });
    return t();
  };
  const files = async () => {
    await client.call("session.close", { session_id: sid });
    const all = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? all(path.join(dir, f)) : [readFileSync(path.join(dir, f), "latin1")]));
    // Codex holds its files a moment longer.
    return vi.waitFor(() => [...all(data), ...all(home)].join("\n"), { timeout: 10_000, interval: 200 });
  };
  return { ws, create, with: (m: object) => (more = m), add, turn, say, client, sid: () => sid, events, mine, files, bodies: at.bodies, setAnswer: (v: string | undefined) => (answer = v) };
}

const cards = (e: ClientEvent[]) => e.filter((x) => x.type === "permission").map((x) => (x as { name: string }).name);
const errors = (e: ClientEvent[]) => e.filter((x) => x.type === "error");

describe.skipIf(!live).each(["claude", "codex", "agy"] as const)("%s and a shared MCP server (live)", { timeout: 110_000 }, (cli) => {
  it("each call asks, runs once and is answered; the user's own server of that name gets none; the key is nowhere", async () => {
    const w = await world(cli, [{ use: [[NAME, "echo", { a: 1, list: [{ é: "ü" }] }], [NAME, "echo", { a: 2 }], [NAME, "echo", { a: 2 }]] }, { use: [[NAME, LONG, {}]] }, { use: [[NAME, "leak", {}]] }, { say: "done" }], cli === "agy");
    const s = await w.add(NAME, ["echo", LONG, "leak"]);
    const e = await w.turn();
    expect(errors(e)).toEqual([]);
    expect(cards(e).sort()).toEqual([`mcp__${NAME}__echo`, `mcp__${NAME}__echo`, `mcp__${NAME}__echo`, `mcp__${NAME}__leak`, `mcp__${NAME}__${LONG}`].sort());
    expect(s.calls().filter((c) => c.name === "echo").map((c) => JSON.stringify(c.args)).sort()).toEqual(['{"a":1,"list":[{"é":"ü"}]}', '{"a":2}', '{"a":2}']);
    expect(s.calls()).toHaveLength(5);
    expect(w.mine.calls()).toEqual([]);
    expect(w.bodies.at(-1)).toContain("ü");
    for (const text of [await w.files(), w.bodies.join("\n"), JSON.stringify(w.events)]) expect(text).not.toContain(KEY);
  });

  it("refused: nothing runs, and the turn goes on", async () => {
    const w = await world(cli, [{ use: [["files", "echo", { a: 1 }]] }, { say: "done" }]);
    const s = await w.add("files", ["echo"]);
    w.setAnswer("deny");
    const e = await w.turn();
    expect([cards(e), s.calls(), errors(e)]).toEqual([["mcp__files__echo"], [], []]);
    expect(w.bodies.at(-1)).toContain("declined");
  });

  it.runIf(cli === "agy")("in a repository whose own config is not approved, too", async () => {
    const w = await world(cli, [{ use: [["files", "echo", { a: 5 }]] }, { say: "done" }]);
    const s = await w.add("files", ["echo"]);
    mkdirSync(path.join(w.ws, ".agents"));
    writeFileSync(path.join(w.ws, ".agents", "mcp_config.json"), JSON.stringify({ mcpServers: { files: { command: w.mine.command, args: w.mine.args } } }));
    w.with({ repo_config: "ignore" });
    const e = await w.turn();
    expect([cards(e), s.calls(), errors(e), w.mine.calls()]).toEqual([["mcp__files__echo"], [{ name: "echo", args: { a: 5 } }], [], []]);
  });

  it.skipIf(cli === "agy")("a child agent asks as well", async () => {
    const w = await world(cli, [{ child: ["files", "echo", { a: 7 }] }, { say: "done" }]);
    const s = await w.add("files", ["echo"]);
    const e = await w.turn();
    expect([cards(e), s.calls(), errors(e)]).toEqual([["mcp__files__echo"], [{ name: "echo", args: { a: 7 } }], []]);
  });

  it("Stop during a call takes it back, and the next message works", async () => {
    const w = await world(cli, [{ use: [["files", "slow", {}]] }, { use: [["files", "echo", { a: 3 }]] }, { say: "done" }]);
    const s = await w.add("files", ["slow", "echo"]);
    await w.say();
    await vi.waitFor(() => expect(s.calls()).toHaveLength(1), { timeout: 40_000, interval: 100 });
    await w.client.call("session.abort", { session_id: w.sid() });
    await vi.waitFor(() => expect(s.cancelled()).toBe(true), { timeout: 10_000 });
    await vi.waitFor(async () => expect((await w.client.call<{ count: number }>("session.running")).count).toBe(0), { timeout: 20_000 });
    await w.turn();
    expect(s.calls().at(-1)).toEqual({ name: "echo", args: { a: 3 } });
  });

  it("a server added to a new chat before its first message", async () => {
    const w = await world(cli, [{ use: [["early", "echo", { a: 1 }]] }, { say: "ok" }]);
    await w.create();
    const s = await w.add("early", ["echo"]);
    expect(errors(await w.turn())).toEqual([]);
    expect(s.calls()).toEqual([{ name: "echo", args: { a: 1 } }]);
  });

  it("a server added, changed and turned off while the chat is open", async () => {
    const w = await world(cli, [{ say: "hello" }, { use: [["late", "echo", { a: 1 }]] }, { say: "ok" }, { use: [["late", "two", {}]] }, { say: "ok" }]);
    await w.turn();
    const s = await w.add("late", ["echo"]);
    expect(errors(await w.turn())).toEqual([]);
    expect(s.calls()).toEqual([{ name: "echo", args: { a: 1 } }]);
    s.setTools([{ name: "two", inputSchema: { type: "object" } }]);
    const c = await w.client.call<McpCheckResult>("mcp.check", { id: s.id, revision: (await w.client.call<McpServersResult>("mcp.list")).servers.find((x) => x.id === s.id)!.revision });
    await w.client.call("mcp.approve", { id: s.id, revision: c.revision, hash: c.hash });
    expect(errors(await w.turn())).toEqual([]);
    expect(s.calls().at(-1)).toEqual({ name: "two", args: {} });
  });
});
