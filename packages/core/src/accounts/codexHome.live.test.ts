// What accounts of their own take for granted about the real Codex (T-418.1): run this after an update of Codex. A server on this PC
// stands in for its API, the logins are made up, and all folders are new: neither the user's sign-in, plan nor chats are touched.
//   SILENCE_LIVE_CODEX_ACCOUNTS=1 pnpm exec vitest run accounts/codexHome.live       (packages/core, ~20 seconds)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CodexBackend } from "../backends/codex/index.js";
import { type BackendEvent, SessionBusy, type SessionHandle } from "../backends/types.js";
import { CODEX_BIN, findTools } from "../jobs/tools.js";
import { CodexHomes } from "./codexHome.js";

const live = Boolean(process.env.SILENCE_LIVE_CODEX_ACCOUNTS);

describe.skipIf(!live || process.platform !== "win32")("Codex on accounts of their own (live)", { timeout: 60_000 }, () => {
  const exe = live ? path.join(findTools().codex!, CODEX_BIN) : "";
  const dir = mkdtempSync(path.join(os.tmpdir(), "codex-accounts-"));
  const [main, root, repo, temp] = ["main", "accounts", "repo", "temp"].map((n) => path.join(dir, n)) as [string, string, string, string];
  const seen: Array<{ login?: string | undefined; body: string }> = [];
  const open: SessionHandle[] = [];
  let server: http.Server;
  let homes: CodexHomes;
  let b = "";

  beforeAll(async () => {
    for (const d of [main, root, repo, temp]) mkdirSync(d);
    server = http.createServer((q, res) => {
      const parts: Buffer[] = [];
      q.on("data", (d: Buffer) => parts.push(d)).on("end", () => {
        if (q.method !== "POST" || !q.url?.includes("/responses")) return void res.writeHead(404).end("{}");
        const body = Buffer.concat(parts).toString("utf8");
        seen.push({ login: q.headers.authorization, body });
        const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        res.writeHead(200, { "content-type": "text/event-stream" });
        send("response.created", { response: { id: "r" } });
        const { input, tools } = JSON.parse(body) as { input: Array<{ role?: string }>; tools: Array<{ name?: string }> };
        const run = input.at(-1)?.role === "user" && /RUN (\w+)/.exec(JSON.stringify(input.at(-1)));
        const shell = tools.some((t) => t.name === "exec_command") ? "exec_command" : "shell_command";
        const cmd = run && `Set-Content ${run[1]}.txt ok; Get-Content ${run[1]}.txt`;
        const item = cmd
          ? { type: "function_call", id: "f", call_id: `c${seen.length}`, name: shell, arguments: JSON.stringify(shell === "exec_command" ? { cmd } : { command: cmd }) }
          : { type: "message", role: "assistant", id: "m", content: [{ type: "output_text", text: `answer ${seen.length}` }] };
        send("response.output_item.done", { item });
        send("response.completed", { response: { id: "r", usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as net.AddressInfo;
    writeFileSync(
      path.join(main, "config.toml"),
      `model = "gpt-5"\nmodel_provider = "mock"\nfeatures.enable_request_compression = false\n[windows]\nsandbox = "unelevated"\n[model_providers.mock]\nname = "mock"\nbase_url = "http://127.0.0.1:${port}/v1"\nwire_api = "responses"\nrequires_openai_auth = true\nsupports_websockets = false\n`,
    );
    const login = (home: string, key: string) => writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: key }));
    login(main, "key-main");
    // A small Temp: Codex's sandbox gives itself rights on all of it the first time.
    homes = new CodexHomes("core", { ...process.env, CODEX_HOME: main, SILENCE_CODEX_ACCOUNTS: root, OPENAI_API_KEY: "key-env", TEMP: temp, TMP: temp, NO_PROXY: "127.0.0.1" });
    b = await homes.create();
    login(homes.dir(b), "key-b");
  });
  afterAll(async () => {
    await Promise.all(open.map((h) => h.close()));
    server?.closeAllConnections();
    server?.close();
  });

  /** A chat on `account` (none = the terminal's login); `say` runs one turn. */
  const chat = async (account?: string, resume?: string) => {
    const events: BackendEvent[] = [];
    let ended = (_: string) => {};
    const env = { ...process.env, CODEX_HOME: main, OPENAI_API_KEY: "", TEMP: temp, TMP: temp, NO_PROXY: "127.0.0.1" };
    const backend = new CodexBackend({ env, ...(account ? { account: () => homes.open(account) } : {}), spawnFn: (e) => spawn(exe, ["app-server"], { cwd: repo, env: e, windowsHide: true }) });
    const h = await backend.start({ sessionId: "s", cwd: repo, mode: "agent", ...(resume ? { resume: { backendSessionId: resume, fork: false } } : {}) }, { decide: async () => ({ action: "allow" }), emit: (e) => (events.push(e), e.type === "turn.end" && ended(e.stop)) });
    open.push(h);
    const say = async (text: string) => {
      const end = new Promise<string>((r) => (ended = r));
      await h.send({ text });
      expect(await end, JSON.stringify(events.filter((e) => e.type === "error"))).toBe("completed");
      return seen.filter((s) => s.body.includes(text)).at(-1)!;
    };
    return { h, say, id: events.flatMap((e) => (e.type === "ready" ? [e.backendSessionId] : []))[0]! };
  };

  it("two at once, each with its own login; a chat goes from one to the other and back, also once its account is gone", async () => {
    const [m, x] = await Promise.all([chat(), chat(b)]);
    const [onMain, onB] = await Promise.all([m.say("MARK-ONE"), x.say("MARK-TWO")]);
    expect([onMain.login, onB.login]).toEqual(["Bearer key-main", "Bearer key-b"]);

    // Still open on the main one: refused after a while, not started anew.
    await expect(chat(b, m.id)).rejects.toBeInstanceOf(SessionBusy);
    // Closed and opened at once: the lock is waited for.
    await m.h.close();
    const moved = await chat(b, m.id);
    const went = await moved.say("MARK-THREE");
    expect(went.login).toBe("Bearer key-b");
    expect(went.body).toContain("MARK-ONE");

    await Promise.all([moved.h.close(), x.h.close()]);
    await homes.remove(b);
    expect(readdirSync(homes.dir(b)).sort()).toEqual([".5ilence.json", "archived_sessions", "generated_images", "sessions"]);
    for (const [id, before] of [[x.id, "MARK-TWO"], [m.id, "MARK-THREE"]] as const) {
      const back = await chat(undefined, id);
      const r = await back.say(`MARK-BACK-${before}`);
      expect(r.login).toBe("Bearer key-main");
      expect(r.body).toContain(before);
      await back.h.close();
    }
    expect(readFileSync(path.join(main, "auth.json"), "utf8")).toContain("key-main");
  });

  it("signed in with ChatGPT: the account's own token goes out, not a key of the environment", async () => {
    const c = await homes.create();
    const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86_400, ...claims })).toString("base64url")}.c2ln`;
    const token = jwt({});
    const id = jwt({ email: "c@x.invalid", "https://api.openai.com/auth": { chatgpt_plan_type: "pro", chatgpt_account_id: "acc-c" } });
    writeFileSync(path.join(homes.dir(c), "auth.json"), JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: id, access_token: token, refresh_token: "made-up", account_id: "acc-c" }, last_refresh: new Date().toISOString() }));
    const x = await chat(c);
    expect((await x.say("MARK-PLAN")).login).toBe(`Bearer ${token}`);
    await x.h.close();
  });

  it("a command that writes in the workspace ends, in Codex's own sandbox", async () => {
    const c = await homes.create();
    writeFileSync(path.join(homes.dir(c), "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "key-c" }));
    const x = await chat(c);
    await x.say("RUN made");
    expect(readFileSync(path.join(repo, "made.txt"), "utf8").trim()).toBe("ok");
  });
});
