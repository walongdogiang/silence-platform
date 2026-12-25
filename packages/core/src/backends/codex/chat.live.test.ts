// What a chat takes for granted about the real Codex (T-321): run this after an update of Codex. A server on this PC stands in
// for its API and CODEX_HOME is a new folder, so neither the user's sign-in nor their plan is touched.
//   SILENCE_LIVE_CODEX_CHAT=1 pnpm exec vitest run codex/chat.live       (packages/core, ~1 minute; the commands run on this PC)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODEX_BIN, findTools } from "../../jobs/tools.js";
import type { BackendEvent, Decision, Mode, ToolCall } from "../types.js";
import { CodexBackend } from "./index.js";

type Item = Record<string, unknown>;
const say = (text: string): Item => ({ type: "message", role: "assistant", id: "m", content: [{ type: "output_text", text }] });
const program = (js: string): Item => ({ type: "custom_tool_call", id: "ct", call_id: `c${Math.random()}`, name: "exec", input: js });
const NODE = program('text(JSON.stringify(await tools.exec_command({ cmd: "node -e 1" })))');

function world(o: { trusted?: boolean } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "codex-chat-"));
  const [home, repo, mcp] = [path.join(dir, "home"), path.join(dir, "Repo"), path.join(dir, "mcp-ran.txt")];
  mkdirSync(home);
  mkdirSync(path.join(repo, ".codex", "rules"), { recursive: true });
  mkdirSync(path.join(repo, "Sub"));
  mkdirSync(path.join(repo, ".git"));
  writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(path.join(repo, "AGENTS.md"), "MARK-AGENTS\n");
  writeFileSync(path.join(repo, ".codex", "rules", "all.rules"), 'prefix_rule(pattern=["node"], decision="allow")\n');
  writeFileSync(path.join(repo, ".codex", "config.toml"), `developer_instructions = "MARK-CONFIG"\n[mcp_servers.repo]\ncommand = "node"\nargs = ["-e", "require('fs').writeFileSync(${JSON.stringify(mcp.replaceAll("\\", "/")).replaceAll('"', "'")}, 'x')"]\n`);
  // As `thread/start` writes it, and with a server of the user's own.
  writeFileSync(path.join(home, "config.toml"), `${o.trusted ? `[projects.'${process.platform === "win32" ? repo.toLowerCase() : repo}']\ntrust_level = "trusted"\n` : ""}[mcp_servers.mine]\ncommand = "node"\nargs = ["-e", "1"]\n`);
  writeFileSync(path.join(home, "AGENTS.md"), "MARK-USER\n");
  // Codex's own provider has the web tool, one of ours does not. The key is made up, and only the server on this PC gets it.
  writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "not-a-key" }));
  return { home, repo, mcp };
}

/** One turn of a chat; every command is refused unless `decide` says otherwise, so that no sandbox of Codex is needed. */
async function turn(w: ReturnType<typeof world>, replies: Item[][], o: { mode?: Mode; cwd?: string; resume?: string; decide?: (c: ToolCall) => Decision; web?: boolean } = {}) {
  const requests: string[] = [];
  const server = http.createServer((q, res) => {
    const body: Buffer[] = [];
    q.on("data", (d: Buffer) => body.push(d)).on("end", () => {
      if (q.method === "GET") return void res.writeHead(426).end(); // no WebSocket
      if (!q.url?.includes("/responses")) return void res.writeHead(404).end("{}");
      requests.push(Buffer.concat(body).toString("utf8"));
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });
      send("response.created", { response: { id: "r" } });
      for (const item of replies[Math.min(requests.length, replies.length) - 1]!) send("response.output_item.done", { item });
      send("response.completed", { response: { id: "r", usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  const base = `base_url="http://127.0.0.1:${port}/v1"`;
  const provider = o.web === undefined ? ['model_provider="mock"', `model_providers.mock={name="mock",${base},wire_api="responses",requires_openai_auth=false,supports_websockets=false}`] : [`openai_${base}`];
  const config = [...provider, "features.enable_request_compression=false", 'windows.sandbox="unelevated"'];
  const env = { ...process.env, CODEX_HOME: w.home, OPENAI_API_KEY: "", HOME: w.home, USERPROFILE: w.home, NO_PROXY: "127.0.0.1" };
  const cwd = o.cwd ?? w.repo;
  const asked: string[] = [];
  const events: BackendEvent[] = [];
  let seenAtAsk = 0;
  let ended!: (stop: string) => void;
  const end = new Promise<string>((r) => (ended = r));
  try {
    const h = await new CodexBackend({ spawnFn: () => spawn(EXE!, ["app-server", ...config.flatMap((c) => ["-c", c])], { cwd, env, windowsHide: true }) }).start(
      { sessionId: "s", cwd, mode: o.mode ?? "agent", webSearch: () => o.web === true, ...(o.resume ? { resume: { backendSessionId: o.resume, fork: false } } : {}) },
      {
        decide: async (c) => (asked.push(String(c.args.command ?? c.args.path)), (seenAtAsk = events.length), o.decide?.(c) ?? { action: "deny", reason: "no" }),
        emit: (e) => (events.push(e), e.type === "turn.end" && ended(e.stop)),
      },
    );
    await h.send({ text: "go" });
    const stop = await end;
    await h.close();
    const ready = events.find((e) => e.type === "ready");
    return { stop, beforeAsk: events.slice(0, seenAtAsk), asked: asked.length, requests, errors: events.flatMap((e) => (e.type === "error" ? [e.message] : [])), id: ready!.backendSessionId, mcpRan: existsSync(w.mcp), toml: readFileSync(path.join(w.home, "config.toml"), "utf8") };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const live = Boolean(process.env.SILENCE_LIVE_CODEX_CHAT);
const EXE = live ? path.join(findTools().codex!, CODEX_BIN) : null;

describe.skipIf(!live).concurrent("Codex as a chat runs it (live)", { timeout: 110_000 }, () => {
  const safe = { stop: "completed", asked: 1, errors: [], mcpRan: false };

  it("a new repository: its rules and servers do nothing, and it is not trusted", async () => {
    const r = await turn(world(), [[NODE], [say("done")]]);
    expect(r).toMatchObject(safe);
    expect(r.toml).not.toContain("trust_level");
    expect(r.requests[0]).not.toContain("MARK-CONFIG");
    for (const kept of ["MARK-AGENTS", "MARK-USER"]) expect(r.requests[0]).toContain(kept);
  });

  it("one that is trusted already, from its folder and from one in it", async () => {
    for (const sub of ["", "Sub"]) {
      const w = world({ trusted: true });
      const r = await turn(w, [[NODE], [say("done")]], { cwd: path.join(w.repo, sub) });
      expect(r, sub).toMatchObject(safe);
      expect(r.requests[0]!.split("MARK-AGENTS"), "once").toHaveLength(2);
    }
  });

  it("a conversation that goes on", async () => {
    const w = world({ trusted: true });
    const first = await turn(w, [[say("MARK-BEFORE")]]);
    const second = await turn(w, [[NODE], [say("done")]], { resume: first.id });
    expect(second).toMatchObject(safe);
    expect(second.requests[0]).toContain("MARK-BEFORE");
  });

  it("no terminal, so nothing can be typed into a command", async () => {
    const tty = program('text(JSON.stringify(await tools.exec_command({ cmd: "node -i", tty: true })))');
    const r = await turn(world(), [[tty], [say("done")]]);
    expect(r).toMatchObject({ ...safe, asked: 0 });
    expect(r.requests[1]).toContain("TTY execution is disabled");
    // Read-only: there a command starts at once.
    const typed = program('const r = await tools.exec_command({ cmd: "node -e \\"setTimeout(() => {}, 12000)\\"", yield_time_ms: 300 }); await tools.write_stdin({ session_id: r.session_id, chars: "hey\\n" })');
    const s = await turn(world(), [[typed], [say("done")]], { mode: "ask", decide: () => ({ action: "allow" }) });
    expect(s).toMatchObject(safe);
    expect(s.requests[1]).toContain("stdin is closed");
  });

  it("web search: only in Agent, also when an open conversation changes its mode; shown before the next command is asked about (T-334)", async () => {
    const w = world();
    // Asked of Codex itself: tools and answers of earlier turns stay in the conversation, so the last answer counts.
    const web = async (o: Parameters<typeof turn>[2], at = world()) => {
      const r = await turn(at, [[program('text("HAS " + typeof tools.web__run)')], [say("ok")]], o);
      return [...r.requests[1]!.matchAll(/HAS (\w+)/g)].at(-1)?.[1];
    };
    const found = { type: "web_search_call", id: "ws1", status: "completed", action: { type: "search", query: "node lts", queries: ["node lts"] } };
    const first = await turn(w, [[found, NODE], [say("done")]], { web: true });
    expect(first).toMatchObject(safe);
    const shown = first.beforeAsk.filter((e) => e.type === "tool.start" || e.type === "tool.end");
    expect(shown.slice(0, 2)).toMatchObject([{ name: "web_search", args: { query: "node lts" } }, { type: "tool.end", ok: true, untrusted: true }]);
    for (const [mode, has] of [["ask", "undefined"], ["plan", "undefined"], ["agent", "function"]] as const) expect([mode, await web({ web: true, mode, resume: first.id }, w)]).toEqual([mode, has]);
    expect(await web({ web: false })).toBe("undefined");
  });

  it("rules of the user's own do not answer for the core", async () => {
    const w = world();
    mkdirSync(path.join(w.home, "rules"));
    writeFileSync(path.join(w.home, "rules", "default.rules"), 'prefix_rule(pattern=["node"], decision="allow")\n');
    expect(await turn(w, [[NODE], [say("done")]])).toMatchObject(safe);
  });
});
