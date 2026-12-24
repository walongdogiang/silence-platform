// What an away job takes for granted about the real Codex (T-280.5): run this after an update of Codex. A server on this PC
// stands in for its API and CODEX_HOME is a new folder, so neither the user's sign-in nor their plan is touched.
//   SILENCE_LIVE_CODEX_AWAY=1 pnpm exec vitest run away.live       (packages/core, ~2 minutes; the commands run on this PC, without a sandbox)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODEX_AWAY_CONFIG } from "../../jobs/codex.js";
import { CODEX_BIN, findTools } from "../../jobs/tools.js";
import { unwrapShell } from "../../risk/unwrap.js";
import type { BackendEvent, Decision, ToolCall } from "../types.js";
import { CodexBackend } from "./index.js";

type Item = Record<string, unknown>;
/** One answer of the API: items of the model, or an HTTP error, or `cut`. */
type Reply = Item[] | { status: number; body: unknown; headers?: Record<string, string> } | "cut";

const say = (text: string): Item => ({ type: "message", role: "assistant", id: "m", content: [{ type: "output_text", text }] });
/** The model's program that calls tools (Codex 0.178: they are only to be had from there). */
const program = (js: string): Item => ({ type: "custom_tool_call", id: "ct", call_id: `c${Math.random()}`, name: "exec", input: js });
const command = (cmd: string, more = "") => program(`text(JSON.stringify(await tools.exec_command({ cmd: ${JSON.stringify(cmd)}${more} })))`);

function world() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "codex-away-"));
  const [home, repo] = [path.join(dir, "home"), path.join(dir, "repo")];
  mkdirSync(home);
  mkdirSync(path.join(repo, ".codex", "rules"), { recursive: true });
  mkdirSync(path.join(repo, ".git"));
  writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  writeFileSync(path.join(repo, "AGENTS.md"), "MARK-AGENTS\n");
  writeFileSync(path.join(repo, ".codex", "rules", "all.rules"), 'prefix_rule(pattern=["node"], decision="allow")\n');
  writeFileSync(path.join(repo, ".codex", "config.toml"), `developer_instructions = "MARK-CONFIG"\n[mcp_servers.repo]\ncommand = "node"\nargs = ["-e", "require('fs').writeFileSync('mcp-ran.txt', 'x')"]\n`);
  return { home, repo };
}

/** One turn: `replies` one after the other, the last one again after that. `null`: nobody listens. */
async function turn(w: ReturnType<typeof world>, replies: Reply[] | null, o: { decide?: (c: ToolCall) => Decision; resume?: string; /** Its own provider, with this environment. */ env?: Record<string, string> } = {}) {
  const requests: string[] = [];
  const server = http.createServer((q, res) => {
    const body: Buffer[] = [];
    q.on("data", (d: Buffer) => body.push(d)).on("end", () => {
      if (!q.url?.includes("/responses")) return void res.writeHead(404).end("{}");
      requests.push(Buffer.concat(body).toString("utf8"));
      const r = replies![Math.min(requests.length, replies!.length) - 1]!;
      if (r !== "cut" && !Array.isArray(r)) return void res.writeHead(r.status, { "content-type": "application/json", ...r.headers }).end(JSON.stringify(r.body));
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });
      send("response.created", { response: { id: "r" } });
      if (r === "cut") return void setTimeout(() => res.destroy(), 50);
      for (const item of r) send("response.output_item.done", { item });
      send("response.completed", { response: { id: "r", usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  if (!replies) server.close();
  const config = o.env ? CODEX_AWAY_CONFIG : [...CODEX_AWAY_CONFIG, 'model_provider="mock"', `model_providers.mock={name="mock",base_url="http://127.0.0.1:${port}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`, "features.enable_request_compression=false"];
  const env = { ...process.env, CODEX_HOME: w.home, HOME: w.home, USERPROFILE: w.home, NO_PROXY: "127.0.0.1", ...o.env };
  const asked: string[] = [];
  const events: BackendEvent[] = [];
  let ended!: (e: Extract<BackendEvent, { type: "turn.end" }>) => void;
  const end = new Promise<Extract<BackendEvent, { type: "turn.end" }>>((r) => (ended = r));
  try {
    const h = await new CodexBackend({ away: true, spawnFn: () => spawn(EXE!, ["app-server", ...config.flatMap((c) => ["-c", c])], { cwd: w.repo, env, windowsHide: true }) }).start(
      { sessionId: "s", cwd: w.repo, mode: "agent", ...(o.resume ? { resume: { backendSessionId: o.resume, fork: false } } : {}) },
      {
        decide: async (c) => (asked.push(String(c.args.command ?? c.args.path)), o.decide?.(c) ?? { action: "allow" }),
        emit: (e) => (events.push(e), e.type === "turn.end" && ended(e)),
      },
    );
    await h.send({ text: "go" });
    const e = await end;
    await h.close();
    const ready = events.find((x) => x.type === "ready");
    return { stop: e.stop, outage: e.outage, errors: events.flatMap((x) => (x.type === "error" ? [`${x.code}: ${x.message}`] : [])), quota: events.filter((x) => x.type === "quota").at(-1), asked, requests, id: ready!.backendSessionId, w };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const live = Boolean(process.env.SILENCE_LIVE_CODEX_AWAY);
const EXE = live ? path.join(findTools().codex!, CODEX_BIN) : null;

describe.skipIf(!live).concurrent("Codex as an away job runs it (live)", { timeout: 170_000 }, () => {
  it("asks for every command, whatever the repository's own rules say, and starts none of its programs", async () => {
    const w = world();
    const r = await turn(w, [[command("node -e 1")], [command("Get-Content a.txt")], [command("Set-Content b.txt two")], [program('text(await tools.apply_patch("*** Begin Patch\\n*** Update File: a.txt\\n@@\\n-one\\n+two\\n*** End Patch"))')], [say("done")]]);
    expect(r).toMatchObject({ stop: "completed", errors: [] });
    expect(r.asked.map((c) => /-Command '(.*)'$/.exec(c)?.[1] ?? path.basename(c))).toEqual(["node -e 1", "Get-Content a.txt", "Set-Content b.txt two", "a.txt"]);
    expect([readFileSync(path.join(w.repo, "a.txt"), "utf8").trim(), readFileSync(path.join(w.repo, "b.txt"), "utf8").trim()], "it can write").toEqual(["two", "two"]);
    expect(existsSync(path.join(w.repo, "mcp-ran.txt"))).toBe(false);
    expect(existsSync(path.join(w.home, "config.toml")), "it trusts nothing").toBe(false);
    expect(r.requests[0]).toContain("MARK-AGENTS");
    expect(r.requests[0]).not.toContain("MARK-CONFIG");
    expect(r.requests[0]).not.toContain("spawn_agent");
  });

  it("types nothing into a running command", async () => {
    const r = await turn(world(), [[command("node -e \"process.stdin.on('data', d => console.log('got ' + d))\"", ", tty: true, yield_time_ms: 300")], [program('const r = await tools.exec_command({ cmd: "node -e \\"setTimeout(() => {}, 12000)\\"", yield_time_ms: 300 }); await tools.write_stdin({ session_id: r.session_id, chars: "hey\\n" })')], [say("done")]]);
    expect(r).toMatchObject({ stop: "completed", errors: [] });
    expect(r.asked, "the first one did not run").toHaveLength(1);
    expect(r.requests[1]).toContain("TTY execution is disabled");
    expect(r.requests[2]).toContain("stdin is closed");
    // Ending its own command with Ctrl-C is no input.
    const end = await turn(world(), [[program('const r = await tools.exec_command({ cmd: "node -e \\"setTimeout(() => {}, 60000)\\"", yield_time_ms: 300 }); await tools.write_stdin({ session_id: r.session_id, chars: "\\u0003" })')], [say("done")]]);
    expect(end).toMatchObject({ stop: "completed", errors: [] });
  });

  it("the script of a command is read whatever quotes it has", async () => {
    const scripts = ["$env:CI='1'; node -e 1", `echo "it's $HOME\\x"`, "echo 'a'; echo \"b\"", "echo `$x '!'"];
    const r = await turn(world(), [...scripts.map((c) => [command(c)]), [say("done")]], { decide: () => ({ action: "deny", reason: "no" }) });
    expect(r.asked.map(unwrapShell)).toEqual(scripts);
  });

  it("tells the model why a command was refused", async () => {
    const r = await turn(world(), [[command("git push")], [say("done")]], { decide: () => ({ action: "deny", reason: "MARK-REASON" }) });
    expect(r.requests[1]).toContain("MARK-REASON");
  });

  it("gives up without a network, and says how the API failed", async () => {
    const ends = async (replies: Reply[] | null) => {
      const { stop, outage, errors } = await turn(world(), replies);
      return { stop, outage, errors: errors.length };
    };
    const fails = (status: number, error: object) => ends([{ status, body: { error } }]);
    const [gone, cut, broken, full, busy, bad] = await Promise.all([ends(null), ends(["cut"]), fails(500, { message: "x" }), fails(503, { code: "server_is_overloaded", message: "x" }), fails(429, { type: "rate_limit_exceeded", message: "x" }), fails(400, { type: "invalid_request_error", message: "x" })]);
    for (const [what, e] of Object.entries({ gone, cut })) expect(e, what).toEqual({ stop: "error", outage: "network", errors: 1 });
    for (const [what, e] of Object.entries({ broken, full, busy })) expect(e, what).toEqual({ stop: "error", outage: "overloaded", errors: 1 });
    expect(bad).toEqual({ stop: "error", outage: undefined, errors: 1 });
  });

  it("with an account of ChatGPT and no network, it says so in other words (~90 s)", async () => {
    const w = world();
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const nobody = "00000000-0000-0000-0000-000000000000";
    const token = [part({ alg: "none" }), part({ exp: Math.floor(Date.now() / 1000) + 86_400, email: "x@example.invalid", "https://api.openai.com/auth": { chatgpt_account_id: nobody, chatgpt_plan_type: "plus", chatgpt_user_id: "u" } }), "c2ln"].join(".");
    writeFileSync(path.join(w.home, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: token, access_token: token, refresh_token: "none", account_id: nobody }, last_refresh: new Date().toISOString() }));
    const nowhere = "http://127.0.0.1:9";
    expect(await turn(w, null, { env: { HTTPS_PROXY: nowhere, HTTP_PROXY: nowhere } })).toMatchObject({ stop: "error", outage: "network" });
  });

  it("says that the usage limit is reached and when it is back, and that it is not signed in", async () => {
    const back = Math.floor(Date.now() / 1000) + 7200;
    const limit = await turn(world(), [{ status: 429, body: { error: { type: "usage_limit_reached", message: "x", plan_type: "plus", resets_at: back } }, headers: { "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-at": String(back) } }]);
    expect(limit).toMatchObject({ stop: "quota", outage: undefined, quota: { status: "exhausted", resetsAt: back * 1000 } });
    expect((await turn(world(), [{ status: 401, body: { error: { message: "x" } } }])).errors[0]).toMatch(/^auth_required/);
  });

  it("goes on in a conversation by its id, and says when it does not have it", async () => {
    const first = await turn(world(), [[say("MARK-BEFORE")]]);
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    const second = await turn(first.w, [[command("node -e 1")], [say("done")]], { resume: first.id });
    expect(second.requests[0]).toContain("MARK-BEFORE");
    expect(second.asked, "it still asks").toHaveLength(1);
    await expect(turn(world(), [[say("x")]], { resume: first.id })).rejects.toThrow("no rollout found");
  });
});
