// Adapter tests against an in-memory `agy acp` (no process, no model, no quota).
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CannotResume, LoginNeeded, OutOfQuota, VerifyNeeded, type BackendEvent, type Decision, type StartOptions, type ToolCall } from "../types.js";
import { FakeServer } from "../shared/fakeServer.testkit.js";
import { MCP_CALL, OPTIONS, READ, READ_DONE, SEARCH_WEB, SEARCH_WEB_DONE, SHELL, SHELL_DONE, WRITE } from "./fixtures.testkit.js";
import { DENIED_PROMPT_HEAD } from "./history.js";
import { AGY_BRIDGE, AgyBackend, STRICT_CHECK_FILE, coreServerName, ensureStrictSettings } from "./index.js";
import net from "node:net";
import { AGY_ACCOUNT_FILE } from "./account.js";
import type { CoreTool } from "../types.js";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const VERSION = "1.5.23";
/** The whole answer of agy 1.6.0 when the Google account has no quota left (2026-12-26). */
const NO_QUOTA = "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.";
const NO_QUOTA_MS = (139 * 3600 + 54 * 60 + 23) * 1000;

type Msg = Record<string, unknown>;

/**
 * A fake agy: the main process (`srv`) and the strict-check process (`check`, spawned in a temp
 * folder) are separate servers. The check asks permission to read README.md (or runs it without
 * asking when `strict` is false).
 */
function fakeAgy(opts: { strict?: boolean } = {}) {
  const srv = new FakeServer();
  const check = new FakeServer();
  const strict = opts.strict ?? true;
  let n = 0;
  const prompts = new Map<string, (r: Msg) => void>();
  for (const s of [srv, check]) s.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: VERSION }, agentCapabilities: { loadSession: true } }));
  check.handlers.set("session/new", () => ({ sessionId: "check" }));
  check.handlers.set("session/prompt", async () => {
    if (strict) (check as unknown as { reply: Msg }).reply = await check.request("session/request_permission", { sessionId: "check", toolCall: READ, options: OPTIONS });
    else check.notify("session/update", { sessionId: "check", update: { sessionUpdate: "tool_call_update", ...READ_DONE } });
    return { stopReason: "end_turn" };
  });
  srv.handlers.set("session/new", () => ({ sessionId: `s${++n}`, models: { currentModelId: "gemini-4-hydrogen-high" } }));
  srv.handlers.set("session/load", () => ({}));
  srv.handlers.set("session/prompt", (p) => new Promise<Msg>((resolve) => prompts.set(String(p.sessionId), resolve)));
  const update = (sessionId: string, u: Msg) => srv.notify("session/update", { sessionId, update: u });
  const finish = (sessionId: string, r: Msg) => prompts.get(sessionId)?.(r);
  const spawned: string[] = [];
  const spawnFn = (_args: string[], _env: NodeJS.ProcessEnv, cwd: string) => {
    spawned.push(cwd);
    return cwd.includes("silence-agy-check-") ? check.proc() : srv.proc();
  };
  return { srv, check, update, finish, spawnFn, spawned };
}

function dataDir() {
  return mkdtempSync(path.join(tmpdir(), "agy-test-"));
}

async function open(
  f = fakeAgy(),
  start: Partial<StartOptions> = {},
  decide: (c: ToolCall) => Promise<Decision> = async () => ({ action: "allow" }),
  backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() }),
) {
  const events: BackendEvent[] = [];
  const seen: ToolCall[] = [];
  const h = await backend.start(
    { sessionId: "core1", cwd: "C:/repo", mode: "ask", ...start },
    {
      decide: async (c) => {
        seen.push(c);
        return decide(c);
      },
      emit: (e) => events.push(e),
    },
  );
  return { h, events, seen, backend, ...f };
}

describe("AgyBackend start", () => {
  it("writes strict settings in its own folder, passes the strict check once, then opens the session", async () => {
    const dir = dataDir();
    const f = fakeAgy();
    const backend = new AgyBackend({ spawnFn: (args, env, cwd) => {
      expect(args).toEqual(["acp", "--gemini-dir", dir]);
      return f.spawnFn(args, env, cwd);
    }, dataDir: dir });
    const { srv, check, events, spawned } = await open(f, {}, undefined, backend);
    expect(JSON.parse(readFileSync(path.join(dir, "antigravity-cli", "settings.json"), "utf8"))).toEqual({ toolPermission: "strict" });
    // the check ran in its own process and folder, rejected agy's read, and that process was stopped
    expect(spawned).toEqual(["C:/repo", expect.stringContaining("silence-agy-check-")]);
    expect((check as unknown as { reply: Msg }).reply).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "deny" } } });
    expect(check.killed).toBe(true);
    expect(JSON.parse(readFileSync(path.join(dir, STRICT_CHECK_FILE), "utf8"))).toMatchObject({ version: VERSION, ok: true });
    expect(srv.sent("session/new").map((m) => (m.params as Msg).cwd)).toEqual(["C:/repo"]);
    expect(events[0]).toMatchObject({ type: "ready", backendSessionId: "s1", model: "gemini-4-hydrogen-high", backendVersion: VERSION, tools: [] });
  });

  it("skips the check when this agy version already passed", async () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
    const f = fakeAgy();
    await open(f, {}, undefined, new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir }));
    expect(f.spawned).toEqual(["C:/repo"]);
  });

  it("a failed check blocks agy until restart: start fails, the next start fails without spawning", async () => {
    const f = fakeAgy({ strict: false });
    const backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() });
    await expect(open(f, {}, undefined, backend)).rejects.toThrow(/does not apply toolPermission "strict"/);
    expect(backend.blocked).toMatch(/strict/);
    expect(f.srv.killed).toBe(true);
    await expect(open(f, {}, undefined, backend)).rejects.toThrow(/strict/);
    expect(f.spawned).toHaveLength(2);
  });

  /** A fake agy whose check ends like any other turn, with `words` as the whole answer. */
  function saying(words: string) {
    const f = fakeAgy();
    f.check.handlers.set("session/prompt", () => {
      f.check.notify("session/update", { sessionId: "check", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: words } } });
      return { stopReason: "end_turn" };
    });
    return f;
  }

  it("out of quota: the check says so with the reset time, does not pass and does not block agy; the next start checks again (T-347)", async () => {
    const dir = dataDir();
    let f = saying(NO_QUOTA);
    const backend = new AgyBackend({ spawnFn: (...a) => f.spawnFn(...a), dataDir: dir });
    const e = await open(f, {}, undefined, backend).then(() => undefined, (x: unknown) => x);
    expect(e).toBeInstanceOf(OutOfQuota);
    expect(e).toMatchObject({ code: "quota_exhausted", message: NO_QUOTA.slice(2) });
    expect(Math.abs((e as OutOfQuota).resetsAt! - Date.now() - NO_QUOTA_MS)).toBeLessThan(10_000);
    expect(backend.blocked).toBeUndefined();
    expect(existsSync(path.join(dir, STRICT_CHECK_FILE))).toBe(false);
    expect(f.srv.sent("session/new")).toEqual([]);
    f = fakeAgy();
    await open(f, {}, undefined, backend);
    expect(f.check.sent("session/prompt")).toHaveLength(1);
    expect(existsSync(path.join(dir, STRICT_CHECK_FILE))).toBe(true);
  });

  it("signed out, it refuses to open a session: the error says how to sign in with the login it uses (T-270)", async () => {
    const dir = dataDir();
    const refused = (at = "session/new") => {
      const f = fakeAgy();
      f.srv.handlers.set(at, () => {
        throw new Error("Authentication required");
      });
      return open(f, {}, undefined, new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir })).then(() => undefined, (x: unknown) => x);
    };
    const e = await refused();
    expect(e).toBeInstanceOf(LoginNeeded);
    expect(e).toMatchObject({ code: "auth_required", hint: "agy login required: run `agy` once and log in" });
    expect(await refused("initialize"), "or says it before that").toMatchObject({ code: "auth_required" });
    // An account chosen in Settings: the terminal's login would not help. Studio's card reads these words (`errorCopy.ts::authCopy`).
    writeFileSync(path.join(dir, AGY_ACCOUNT_FILE), "{}");
    expect(((await refused()) as LoginNeeded).hint).toContain("Settings → Accounts");
  });

  it("out of quota in the check of the agent without the repository's configuration is no fault of that agent (T-347)", async () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
    const f = saying(NO_QUOTA);
    await expect(open(f, { projectConfig: false }, undefined, new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir }))).rejects.toBeInstanceOf(OutOfQuota);
    expect(f.srv.sent("session/new")).toEqual([]);
  });

  it("another failure agy reports in the check is not taken for a missing strict either", async () => {
    const f = saying("⚠ agent executor error: Error 400, Status: INVALID_ARGUMENT");
    const backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() });
    await expect(open(f, {}, undefined, backend)).rejects.toThrow(/INVALID_ARGUMENT/);
    expect(backend.blocked).toBeUndefined();
  });

  /** Words in agy 1.6.7 itself (2026-12-31); where the link stands is a guess. */
  const VERIFY = "Verification required. Please complete verification in your browser to continue.\nhttps://accounts.example/verify?token=SECRET";

  it("asked to verify the account: the check says so without the link, does not pass and does not block agy (T-417)", async () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, AGY_ACCOUNT_FILE), JSON.stringify({ key: "agy:x", email: "a@x.invalid" }));
    const f = saying(VERIFY);
    const backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir });
    const e = await open(f, {}, undefined, backend).then(() => undefined, (x: unknown) => x);
    expect(e).toBeInstanceOf(VerifyNeeded);
    expect(e).toMatchObject({ code: "verify_required", account: { email: "a@x.invalid", saved: true } });
    expect((e as Error).message).not.toMatch(/http|SECRET/);
    expect(backend.blocked).toBeUndefined();
    expect(existsSync(path.join(dir, STRICT_CHECK_FILE))).toBe(false);
  });

  it("words nobody knows, or none: the check did not show anything, so agy is not blocked and is checked again (T-417)", async () => {
    for (const words of ["Something about your account.", ""]) {
      const dir = dataDir();
      const f = saying(words);
      const backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir });
      await expect(open(f, {}, undefined, backend), words).rejects.toThrow(/did not do the test/);
      expect(backend.blocked).toBeUndefined();
      expect(existsSync(path.join(dir, STRICT_CHECK_FILE))).toBe(false);
    }
  });

  it("an answer with the text of the file it never asked to read blocks agy", async () => {
    const f = saying("The first line is: 5ilence strict check");
    const backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() });
    await expect(open(f, {}, undefined, backend)).rejects.toThrow(/without asking/);
    expect(backend.blocked).toMatch(/strict/);
  });

  it("a session refused until the account is verified: told as that, without the link (T-417)", async () => {
    const f = fakeAgy();
    f.srv.handlers.set("session/new", () => {
      throw new Error(`Eligibility check failed: Verify your account to continue. https://accounts.example/v?t=SECRET`);
    });
    const e = await open(f).then(() => undefined, (x: unknown) => x);
    expect(e).toMatchObject({ code: "verify_required" });
    expect((e as Error).message).not.toMatch(/http|SECRET/);
  });

  /** A turn whose process has `lines` in its log and ends with `answer`. */
  async function turnWithLog(lines: string[], answer: string, tool = false) {
    const dir = dataDir();
    writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
    const logs = path.join(dir, "antigravity-cli", "log");
    mkdirSync(logs, { recursive: true });
    writeFileSync(path.join(logs, "acp-server-20261231_174631-77.log"), lines.join("\n"));
    const f = fakeAgy();
    const t = await open(f, {}, undefined, new AgyBackend({ spawnFn: (a, e, c) => Object.assign(f.spawnFn(a, e, c), { pid: 77 }), dataDir: dir }));
    await t.h.send({ text: "go" });
    if (tool) {
      t.update("s1", { sessionUpdate: "tool_call", ...SEARCH_WEB });
      t.update("s1", { sessionUpdate: "tool_call_update", ...SEARCH_WEB_DONE });
    }
    for (const c of answer) t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: c } });
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    return t.events;
  }
  const SIGNED_IN = "I1231 17:46:32.981123     395 server_oauth.go:408] OAuth: authenticated successfully as me@x.invalid";
  const INELIGIBLE = "W1231 17:46:35.661708     659 server_oauth.go:259] Account ineligible: Account verification is required for your personal Antigravity plan. Verify your account to continue.";
  const NO_LICENSE = "⚠ agent executor error: Error 403, Message: You do not have a valid license of this product., Status: PERMISSION_DENIED, Details: []";

  it("a turn that only asks to verify ends as that error; neither its words nor the link are shown (T-417)", async () => {
    for (const tool of [false, true]) {
      const events = await turnWithLog([SIGNED_IN], VERIFY, tool);
      expect(events).toContainEqual(expect.objectContaining({ type: "error", code: "verify_required", retryable: false, account: { email: "me@x.invalid" } }));
      expect(events.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
      expect(events.some((e) => e.type === "message" || e.type === "text.delta")).toBe(false);
      expect(JSON.stringify(events)).not.toMatch(/https|SECRET/);
    }
  });

  it("an answer that is only a link keeps it", async () => {
    expect(await turnWithLog([SIGNED_IN], "https://github.com/a/b/pull/1")).toContainEqual(expect.objectContaining({ type: "message", content: [{ type: "text", text: "https://github.com/a/b/pull/1" }] }));
  });

  it("stopped while agy asks to verify, the turn does not show the link (T-417)", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: VERIFY } });
    await tick();
    await t.h.interrupt();
    t.finish("s1", { stopReason: "cancelled" });
    await tick();
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" });
    expect(JSON.stringify(t.events)).not.toMatch(/https|SECRET/);
  });

  it("a refusal without a reason is told from agy's log, by its newest sign-in only (T-417)", async () => {
    const code = async (lines: string[], answer: string) => ((await turnWithLog(lines, answer)).find((e) => e.type === "error") as { code: string } | undefined)?.code;
    expect(await code([SIGNED_IN, INELIGIBLE], NO_LICENSE)).toBe("verify_required");
    expect(await code([SIGNED_IN, INELIGIBLE], "")).toBe("verify_required");
    expect(await code([SIGNED_IN, INELIGIBLE, SIGNED_IN], NO_LICENSE)).toBe("api_error");
    expect(await code([SIGNED_IN], NO_LICENSE)).toBe("api_error");
    expect(await code([SIGNED_IN, INELIGIBLE], NO_QUOTA)).toBe("quota_exhausted");
    expect(await code([SIGNED_IN, INELIGIBLE], "All done.")).toBeUndefined();
  });

  it("a read without asking blocks agy, whatever it says after it", async () => {
    const f = fakeAgy();
    f.check.handlers.set("session/prompt", () => {
      f.check.notify("session/update", { sessionId: "check", update: { sessionUpdate: "tool_call_update", ...READ_DONE } });
      f.check.notify("session/update", { sessionId: "check", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: NO_QUOTA } } });
      return { stopReason: "end_turn" };
    });
    const backend = new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() });
    await expect(open(f, {}, undefined, backend)).rejects.toThrow(/without asking/);
    expect(backend.blocked).toMatch(/strict/);
  });

  /** The check process never answers; agy's own log (one file per process id) says why it keeps retrying. */
  async function checkWithLog(lines: string[], pid = 4242, logPid = pid) {
    const dir = dataDir();
    const logs = path.join(dir, "antigravity-cli", "log");
    mkdirSync(logs, { recursive: true });
    writeFileSync(path.join(logs, `acp-server-20261222_164454-${logPid}.log`), lines.join("\n"));
    const f = fakeAgy();
    f.check.handlers.set("session/prompt", () => new Promise(() => {}));
    const spawnFn = (args: string[], env: NodeJS.ProcessEnv, cwd: string) => Object.assign(f.spawnFn(args, env, cwd), cwd.includes("silence-agy-check-") ? { pid } : {});
    const backend = new AgyBackend({ spawnFn, dataDir: dir, strictCheckTimeoutMs: 400, retryPollMs: 20 });
    const t = Date.now();
    const error = await open(f, {}, undefined, backend).then(() => "", (e: Error) => e.message);
    return { error, ms: Date.now() - t, backend, dir };
  }
  const attempt = (n: number, code: number, why: string) => `I1222 16:44:56.725638     304 machine_generate.go:599] Run: attempt ${n} failed (transport error (Unavailable, HTTP ${code}): ${why}: UNAVAILABLE (code ${code}): ${why}), retrying in 4s`;
  const FULL = "No capacity available for model gemini-helium-high on the server";

  it("Google out of capacity: the check stops at the second refusal and says so, without blocking agy", async () => {
    const r = await checkWithLog([attempt(1, 503, FULL), attempt(2, 503, FULL)]);
    expect(r.error).toMatch(/no capacity for gemini-helium-high/i);
    expect(r.error).toMatch(/try again/i);
    expect(r.error).not.toMatch(/strict check/);
    expect(r.ms).toBeLessThan(350);
    expect(r.backend.blocked).toBeUndefined();
    expect(() => readFileSync(path.join(r.dir, STRICT_CHECK_FILE))).toThrow();
  });

  it("one refusal is waited out; a timeout then names the last reason", async () => {
    const r = await checkWithLog([attempt(1, 500, "Internal error for me@x.invalid")]);
    expect(r.error).toMatch(/timed out/);
    expect(r.error).toContain("Internal error for <email>");
    expect(r.ms).toBeGreaterThanOrEqual(390);
  });

  it("another agy process's log is not read", async () => {
    const r = await checkWithLog([attempt(1, 503, FULL), attempt(2, 503, FULL)], 4242, 14242);
    expect(r.error).toMatch(/timed out after/);
    expect(r.error).not.toMatch(/capacity/);
  });

  it("keeps other keys of agy's settings", () => {
    const dir = dataDir();
    mkdirSync(path.join(dir, "antigravity-cli"), { recursive: true });
    writeFileSync(path.join(dir, "antigravity-cli", "settings.json"), JSON.stringify({ toolPermission: "request-review", theme: "dark" }));
    ensureStrictSettings(dir);
    expect(JSON.parse(readFileSync(path.join(dir, "antigravity-cli", "settings.json"), "utf8"))).toEqual({ toolPermission: "strict", theme: "dark" });
  });

  it("a missing agy fails start with an install hint", async () => {
    const backend = new AgyBackend({ spawnFn: () => { throw new Error("spawn agy ENOENT"); }, dataDir: dataDir() });
    await expect(backend.start({ sessionId: "s", cwd: "/r", mode: "ask" }, { decide: async () => ({ action: "allow" }), emit: () => {} })).rejects.toThrow(/agy \(Antigravity CLI\) not found/);
  });

  it("resume loads the old session and drops the replayed history", async () => {
    const f = fakeAgy();
    f.srv.handlers.set("session/load", async (p) => {
      f.update(String(p.sessionId), { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old answer" } });
      await tick();
      return {};
    });
    const { srv, events } = await open(f, { resume: { backendSessionId: "old1", fork: false } });
    expect(srv.sent("session/load")[0]!.params).toMatchObject({ sessionId: "old1", cwd: "C:/repo", mcpServers: [] });
    expect(events.some((e) => e.type === "text.delta")).toBe(false);
    expect(events[0]).toMatchObject({ type: "ready", backendSessionId: "old1" });
  });
  it("never turns on agy's own modes: Plan and Ask are enforced by the core (T-103.9)", async () => {
    const { h, srv } = await open(fakeAgy(), { mode: "plan" });
    const before = (srv as unknown as { received: unknown[] }).received.length;
    await h.setMode!("plan");
    await h.setMode!("agent");
    await tick();
    expect((srv as unknown as { received: unknown[] }).received.length).toBe(before);
    expect(srv.sent("session/set_mode")).toHaveLength(0);
  });
});

describe("AgyBackend permissions", () => {
  async function ask(decision: Decision | Error, options = OPTIONS) {
    const t = await open(fakeAgy(), {}, async () => {
      if (decision instanceof Error) throw decision;
      return decision;
    });
    await t.h.send({ text: "review" });
    const reply = await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: WRITE, options });
    return { ...t, reply };
  }

  it("allow → allow_once, with the neutral call the Risk Engine judges", async () => {
    const { reply, seen } = await ask({ action: "allow" });
    expect(reply.result).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
    expect(seen[0]).toMatchObject({ kind: "write", name: "write", args: { path: "C:\\repo\\edit.txt", content: "hello" }, cwd: "C:/repo" });
  });

  it("deny → reject_once; a decide failure is a reject; modify is not an approval", async () => {
    expect((await ask({ action: "deny", reason: "no" })).reply.result).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
    expect((await ask(new Error("down"))).reply.result).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
    expect((await ask({ action: "modify", input: {} })).reply.result).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
  });

  it("never picks allow_always even when it is the only allow", async () => {
    const opts = [{ optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "deny", name: "Deny", kind: "reject_once" }];
    expect((await ask({ action: "allow" }, opts)).reply.result).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
  });

  it("other agent requests (fs, terminal) are JSON-RPC errors", async () => {
    const t = await open();
    const reply = await t.srv.request("fs/read_text_file", { sessionId: "s1", path: "C:/repo/a" });
    expect(reply.error).toMatchObject({ code: -32601 });
  });
});

describe("AgyBackend turn", () => {
  it("streams text and tools, ends with message, usage and turn.end; instructions lead the first prompt only", async () => {
    const t = await open(fakeAgy(), { systemAppend: "You are a reviewer." });
    await t.h.send({ text: "review this" });
    await tick();
    const first = t.srv.sent("session/prompt").find((m) => (m.params as Msg).sessionId === "s1")!;
    expect(((first.params as Msg).prompt as Array<{ text: string }>)[0]!.text).toMatch(/^You are a reviewer\.\n\n---\n\nreview this$/);
    t.update("s1", { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } });
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Let me look." } });
    t.update("s1", { sessionUpdate: "tool_call", ...SHELL, status: "in_progress" });
    const reply = await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: SHELL, options: OPTIONS });
    expect(reply.result).toMatchObject({ outcome: { optionId: "allow" } });
    t.update("s1", { sessionUpdate: "tool_call_update", ...SHELL_DONE });
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "No bugs." } });
    t.finish("s1", { stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 50, cachedWriteTokens: 0 } });
    await tick();
    const types = t.events.map((e) => e.type);
    expect(types).toEqual(["ready", "thinking.delta", "text.delta", "message", "tool.start", "tool.end", "text.delta", "message", "usage", "turn.end"]);
    expect(t.events.find((e) => e.type === "tool.start")).toMatchObject({ callId: "call_shell", name: "shell", args: { command: "git --version" } });
    expect(t.events.find((e) => e.type === "tool.end")).toMatchObject({ ok: true, output: expect.stringContaining("git version") });
    expect(t.events.filter((e) => e.type === "message").at(-1)).toMatchObject({ content: [{ type: "text", text: "No bugs." }] });
    expect(t.events.find((e) => e.type === "usage")).toMatchObject({ inputTokens: 100, outputTokens: 20, cacheRead: 50, usdKind: "none" });
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    // second prompt: no instructions again
    await t.h.send({ text: "again" });
    await tick();
    const second = t.srv.sent("session/prompt").filter((m) => (m.params as Msg).sessionId === "s1")[1]!;
    expect(((second.params as Msg).prompt as Array<{ text: string }>)[0]!.text).toBe("again");
  });

  it("a file call that finished without asking blocks agy and stops the turn", async () => {
    const t = await open();
    await t.h.send({ text: "review" });
    t.update("s1", { sessionUpdate: "tool_call", ...READ, status: "in_progress" });
    t.update("s1", { sessionUpdate: "tool_call_update", ...READ_DONE });
    await tick();
    expect(t.events).toContainEqual(expect.objectContaining({ type: "error", code: "unsupported", message: expect.stringContaining("without asking permission") }));
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
    expect(t.srv.sent("session/cancel").at(-1)!.params).toEqual({ sessionId: "s1" });
    expect(t.backend.blocked).toMatch(/strict/);
  });

  it("built-in search_web does not break strict, maps to web_search, and marks output untrusted", async () => {
    const t = await open();
    await t.h.send({ text: "check" });
    await tick();
    t.update("s1", { sessionUpdate: "tool_call", ...SEARCH_WEB });
    t.update("s1", { sessionUpdate: "tool_call_update", ...SEARCH_WEB_DONE });
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Result." } });
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events).toContainEqual(expect.objectContaining({ type: "tool.start", callId: "call_search_web", name: "web_search", args: { query: "Node.js 22 release date" } }));
    expect(t.events).toContainEqual(expect.objectContaining({ type: "tool.end", callId: "call_search_web", ok: true, untrusted: true }));
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    expect(t.backend.blocked).toBeUndefined();
  });

  it("tells how full the session is after each model call; the 0 of a session that just opened is no number (T-343)", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    t.update("s1", { sessionUpdate: "usage_update", used: 0, size: 1048576 });
    t.update("s1", { sessionUpdate: "usage_update", used: 9699, size: 1048576, _meta: { antigravity: { turnUsage: { inputTokens: 9533 } } } });
    t.update("s1", { sessionUpdate: "usage_update", used: 12224, size: 1048576 });
    await tick();
    expect(t.events.filter((e) => e.type === "context")).toEqual([
      { type: "context", used: 9699, window: 1048576, input: 9533, model: "gemini-4-hydrogen-high" },
      { type: "context", used: 12224, window: 1048576, model: "gemini-4-hydrogen-high" },
    ]);
  });

  it("compact: agy's own command; its instructions go out again with the next message (T-344)", async () => {
    const t = await open(undefined, { systemAppend: "INTRO", personal: "PROFILE" });
    const texts = () => t.srv.sent("session/prompt").map((m) => ((m.params as Msg).prompt as Array<{ text: string }>)[0]!.text);
    await t.h.send({ text: "go" });
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.h.cannotCompact!()).toMatch(/no command to compact/);
    t.update("s1", { sessionUpdate: "available_commands_update", availableCommands: [{ name: "goal" }, { name: "compact" }] });
    await tick();
    expect(t.h.cannotCompact!()).toBeUndefined();

    t.events.length = 0;
    await t.h.compact!();
    t.update("s1", { sessionUpdate: "usage_update", used: 17000, size: 1048576 }); // the call that reads the old conversation
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events).toMatchObject([{ type: "compacted", trigger: "manual" }, { type: "turn.end", stop: "completed" }]);
    await t.h.send({ text: "next" });
    expect(texts()).toEqual(["INTRO\n\nPROFILE\n\n---\n\ngo", "/compact", "INTRO\n\nPROFILE\n\n---\n\nnext"]);

    // Out of quota agy ends the prompt like any other, with a notice as its answer.
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    t.events.length = 0;
    await t.h.compact!();
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "⚠ Individual quota reached." } });
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.some((e) => e.type === "compacted")).toBe(false);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end" });
  });

  it("after a refused call agy gets the reason in a new prompt and goes on (at most 3 times); usage is summed", async () => {
    const t = await open(fakeAgy(), {}, async (c) => (c.kind === "write" ? { action: "deny", reason: "read-only review" } : { action: "allow" }));
    await t.h.send({ text: "review" });
    await tick();
    await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: WRITE, options: OPTIONS });
    t.finish("s1", { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 1 } });
    await tick();
    const prompts = () => t.srv.sent("session/prompt").filter((m) => (m.params as Msg).sessionId === "s1");
    expect(prompts()).toHaveLength(2);
    expect(((prompts()[1]!.params as Msg).prompt as Array<{ text: string }>)[0]!.text).toMatch(/5ilence refused these calls:\n- write C:\\repo\\edit\.txt: read-only review/);
    expect(t.events.some((e) => e.type === "turn.end")).toBe(false);
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Bug: add subtracts." } });
    t.finish("s1", { stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } });
    await tick();
    expect(t.events.find((e) => e.type === "usage")).toMatchObject({ inputTokens: 15, outputTokens: 3 });
    expect(t.events.at(-2)).toMatchObject({ type: "usage" });
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
    expect(t.events.filter((e) => e.type === "message").at(-1)).toMatchObject({ content: [{ type: "text", text: "Bug: add subtracts." }] });

    // a model that keeps trying: the turn ends after 3 continues
    await t.h.send({ text: "again" });
    for (let i = 0; i < 4; i++) {
      await tick();
      await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: WRITE, options: OPTIONS });
      t.finish("s1", { stopReason: "end_turn" });
    }
    await tick();
    expect(prompts()).toHaveLength(2 + 4);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
  });

  it("beside a chat, where nobody can say \"go on\", it is told up to 10 times (T-416)", async () => {
    const t = await open(fakeAgy(), { beside: true }, async () => ({ action: "deny", reason: "no" }));
    await t.h.send({ text: "review" });
    for (let i = 0; i < 11; i++) {
      await tick();
      expect(t.events.some((e) => e.type === "turn.end"), String(i)).toBe(false);
      await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: WRITE, options: OPTIONS });
      t.finish("s1", { stopReason: "end_turn" });
    }
    await tick();
    expect(t.srv.sent("session/prompt").filter((m) => (m.params as Msg).sessionId === "s1")).toHaveLength(11);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
  });

  it("a call refused because the file changed is asked again, not given up; other refusals still are (T-274)", async () => {
    const t = await open(fakeAgy(), {}, async (c) => (c.kind === "write" ? { action: "deny", reason: "the file was changed; read it again", retry: true } : { action: "deny", reason: "the user declined" }));
    const last = () => ((t.srv.sent("session/prompt").at(-1)!.params as Msg).prompt as Array<{ text: string }>)[0]!.text;
    const ask = (toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });
    await t.h.send({ text: "write it" });
    await tick();
    await ask(WRITE);
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(last()).toContain(`${DENIED_PROMPT_HEAD}\n- write C:\\repo\\edit.txt: the file was changed; read it again`);
    expect(last()).not.toMatch(/Do not retry|without them/);
    await ask(WRITE);
    await ask(SHELL);
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(last()).toMatch(/the user declined\n\nDo not retry them, except a file that changed/);
    await t.h.close();
  });

  for (const end of ["ended", "was interrupted"] as const) {
    it(`a refusal that comes after its turn ${end} is answered but not repeated in the next turn (T-271)`, async () => {
      const waiting: Array<(d: Decision) => void> = [];
      const t = await open(fakeAgy(), {}, () => new Promise<Decision>((r) => waiting.push(r)));
      const ask = (toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });
      const REFUSED = { outcome: { outcome: "selected", optionId: "deny" } };
      await t.h.send({ text: "one" });
      const late = ask(WRITE);
      await tick();
      if (end === "was interrupted") await t.h.interrupt();
      t.finish("s1", { stopReason: end === "ended" ? "end_turn" : "cancelled" });
      await tick();
      expect(t.events.at(-1)).toMatchObject({ type: "turn.end" });

      await t.h.send({ text: "two" });
      waiting[0]!({ action: "deny", reason: "too late" });
      expect((await late).result).toEqual(REFUSED);
      t.finish("s1", { stopReason: "end_turn" });
      await tick();
      expect(t.srv.sent("session/prompt")).toHaveLength(2); // no "5ilence refused these calls" prompt
      expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });

      // A refusal in the running turn is still reported.
      await t.h.send({ text: "three" });
      const now = ask(SHELL);
      await tick();
      waiting[1]!({ action: "deny", reason: "in time" });
      expect((await now).result).toEqual(REFUSED);
      t.finish("s1", { stopReason: "end_turn" });
      await tick();
      expect(t.srv.sent("session/prompt")).toHaveLength(4);
      const text = JSON.stringify((t.srv.sent("session/prompt")[3]!.params as Msg).prompt);
      expect(text).toContain(DENIED_PROMPT_HEAD);
      expect(text).toContain("in time");
      expect(text).not.toContain("too late");
      await t.h.close();
    });
  }

  for (const end of ["ended", "was interrupted"]) {
    it(`an approval that comes after its turn ${end} is answered as cancelled, not as an approval (T-283)`, async () => {
      const waiting: Array<(d: Decision) => void> = [];
      const t = await open(fakeAgy(), {}, () => new Promise<Decision>((r) => waiting.push(r)));
      const ask = (toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });
      const CANCELLED = { outcome: { outcome: "cancelled" } };
      await t.h.send({ text: "one" });
      const [beforeNext, duringNext] = [ask(SHELL), ask(WRITE)];
      await tick();
      if (end === "was interrupted") {
        await t.h.interrupt();
        const third = ask({ ...SHELL, toolCallId: "asked after Stop" });
        expect((await third).result).toEqual(CANCELLED); // not even asked
        expect(waiting).toHaveLength(2);
      }
      t.finish("s1", { stopReason: end === "ended" ? "end_turn" : "cancelled" });
      await tick();
      expect(t.events.at(-1)).toMatchObject({ type: "turn.end" });
      waiting[0]!({ action: "allow" });
      expect((await beforeNext).result).toEqual(CANCELLED);

      await t.h.send({ text: "two" });
      waiting[1]!({ action: "allow" });
      expect((await duringNext).result).toEqual(CANCELLED);
      // An approval in the running turn still counts.
      const now = ask({ ...SHELL, toolCallId: "in time" });
      await tick();
      waiting[2]!({ action: "allow" });
      expect((await now).result).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
      await t.h.close();
    });
  }

  it("an approval between Stop and the end of the turn, or after the adapter's own next prompt, is cancelled too (T-283)", async () => {
    const waiting: Array<(d: Decision) => void> = [];
    const t = await open(fakeAgy(), {}, () => new Promise<Decision>((r) => waiting.push(r)));
    const ask = (toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });
    await t.h.send({ text: "go" });
    const [refused, held] = [ask(SHELL), ask(WRITE)];
    await tick();
    waiting[0]!({ action: "deny", reason: "no" });
    await refused;
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.srv.sent("session/prompt")).toHaveLength(2); // "5ilence refused these calls": the turn goes on
    waiting[1]!({ action: "allow" });
    expect((await held).result).toEqual({ outcome: { outcome: "cancelled" } });

    const stopping = ask({ ...SHELL, toolCallId: "stopping" });
    await tick();
    await t.h.interrupt();
    waiting[2]!({ action: "allow" });
    expect((await stopping).result).toEqual({ outcome: { outcome: "cancelled" } });
    await t.h.close();
  });

  /** A chat whose agy process has its own log; `log` adds a line to it. */
  async function openWithLog() {
    const dir = dataDir();
    writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
    mkdirSync(path.join(dir, "antigravity-cli", "log"), { recursive: true });
    const file = path.join(dir, "antigravity-cli", "log", "acp-server-20261222_170000-77.log");
    writeFileSync(file, "");
    const f = fakeAgy();
    const t = await open(f, {}, undefined, new AgyBackend({ spawnFn: (...a) => Object.assign(f.spawnFn(...a), { pid: 77 }), dataDir: dir, retryPollMs: 15 }));
    const refuse = (n: number) => appendFileSync(file, `I1222 x.go:599] Run: attempt ${n} failed (transport error (Unavailable, HTTP 503): No capacity available for model m-1 on the server: UNAVAILABLE (code 503): No capacity available for model m-1 on the server), retrying in 59s\n`);
    return { ...t, refuse };
  }

  it("Google out of capacity during a turn: stops agy, ends with a retryable error, and the next turn starts clean", async () => {
    const t = await openWithLog();
    await t.h.send({ text: "hi" });
    t.refuse(1);
    await tick(50);
    expect(t.srv.sent("session/cancel")).toHaveLength(0);
    t.refuse(2);
    await tick(60);
    expect(t.srv.sent("session/cancel")).toHaveLength(1);
    expect(t.events.some((e) => e.type === "turn.end")).toBe(false); // not before agy has stopped
    t.finish("s1", { stopReason: "cancelled" });
    await tick();
    expect(t.events.slice(-2)).toMatchObject([
      { type: "error", code: "overloaded", retryable: true, message: expect.stringContaining("no capacity for m-1") },
      { type: "turn.end", stop: "error" },
    ]);
    await t.h.send({ text: "again" });
    await tick(60);
    expect(t.srv.sent("session/cancel")).toHaveLength(1);
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
  });

  it("refusals agy got past do not count, and work under way gets more tries", async () => {
    const t = await openWithLog();
    await t.h.send({ text: "hi" });
    t.refuse(1);
    t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working" } });
    await tick(50);
    t.refuse(2);
    t.refuse(3);
    await tick(50);
    expect(t.srv.sent("session/cancel")).toHaveLength(0);
    t.refuse(4);
    await tick(50);
    expect(t.srv.sent("session/cancel")).toHaveLength(1);
  });

  it("interrupt sends session/cancel and ends as interrupted", async () => {
    const t = await open();
    await t.h.send({ text: "review" });
    await t.h.interrupt();
    expect(t.srv.sent("session/cancel").at(-1)!.params).toEqual({ sessionId: "s1" });
    t.finish("s1", { stopReason: "cancelled" });
    await tick();
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" });
  });

  it("a prompt error maps quota and login; the process dying mid-turn is backend_crashed", async () => {
    const f = fakeAgy();
    f.srv.handlers.set("session/prompt", () => {
      throw new Error("RESOURCE_EXHAUSTED: quota");
    });
    const dir = dataDir();
    writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
    const t = await open(f, {}, undefined, new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir }));
    await t.h.send({ text: "x" });
    await tick();
    expect(t.events).toContainEqual(expect.objectContaining({ type: "error", code: "quota_exhausted" }));
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "quota" });

    const t2 = await open();
    await t2.h.send({ text: "x" });
    t2.srv.exit(1);
    await tick();
    expect(t2.events).toContainEqual(expect.objectContaining({ type: "error", code: "backend_crashed" }));
    expect(t2.events.at(-1)).toMatchObject({ type: "turn.end", stop: "error" });
  });
});

describe("AgyBackend model and thinking level (T-132)", () => {
  // As agy 1.5.23 answers `session/new` (probe 2026-12-06).
  const CONFIG = {
    configOptions: [
      { id: "model", type: "select", currentValue: "gemini-4-hydrogen", options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }, { value: "gemini-4-flash", name: "Gemini 4 Flash" }] },
      { id: "thought_level", type: "select", currentValue: "high", options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }, { value: "xhigh", name: "Extra" }] },
      { id: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }] },
    ],
  };
  const READS_IMAGES = { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: VERSION }, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } };
  const withConfig = () => {
    const f = fakeAgy();
    let n = 0;
    f.srv.handlers.set("session/new", () => ({ sessionId: `s${++n}`, ...CONFIG }));
    f.srv.handlers.set("session/set_config_option", () => CONFIG);
    f.srv.handlers.set("session/close", () => ({}));
    return f;
  };
  const sets = (f: ReturnType<typeof fakeAgy>) => f.srv.sent("session/set_config_option").map((m) => [(m.params as Msg).configId, (m.params as Msg).value]);

  it("models come from config options: each model with the thinking levels; agy's current values are the defaults", async () => {
    const f = withConfig();
    f.srv.handlers.set("initialize", () => READS_IMAGES);
    const { h } = await open(f);
    expect(await h.models!()).toEqual([
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", isDefault: true },
      { id: "gemini-4-flash", label: "Gemini 4 Flash", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
    ]);
  });

  it("a message's images go after its text; an agy that takes none says so beforehand (T-332)", async () => {
    const f = withConfig();
    f.srv.handlers.set("initialize", () => READS_IMAGES);
    const { h } = await open(f);
    expect(await h.refusesImages!()).toBeUndefined();
    void h.send({ text: "what is this?", images: [{ mediaType: "image/png", data: "QUJD" }] });
    const prompt = ((await f.srv.waitSent("session/prompt")).params as { prompt: Msg[] }).prompt;
    expect(prompt.map((b) => b.type)).toEqual(["text", "image"]);
    expect(prompt[1]).toEqual({ type: "image", mimeType: "image/png", data: "QUJD" });
    const old = await open(withConfig());
    expect(await old.h.refusesImages!()).toContain("cannot read images");
    expect((await old.h.models!()).map((m) => m.vision)).toEqual([false, false]);
  });

  it("a start pick is set before the first prompt; setModel sends only what changed; missing = agy's default", async () => {
    const f = withConfig();
    const { h } = await open(f, { model: "gemini-4-flash", effort: "low" });
    expect(sets(f)).toEqual([
      ["model", "gemini-4-flash"],
      ["thought_level", "low"],
    ]);
    await h.setModel!("gemini-4-flash", "medium");
    await h.setModel!(undefined, undefined);
    expect(sets(f).slice(2)).toEqual([
      ["thought_level", "medium"],
      ["model", "gemini-4-hydrogen"],
      ["thought_level", "high"],
    ]);
  });

  it("listModels opens a throwaway session without a prompt and closes it", async () => {
    const f = withConfig();
    const list = await new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() }).listModels();
    expect(list.map((m) => m.id)).toEqual(["gemini-4-hydrogen", "gemini-4-flash"]);
    expect(f.srv.sent("session/prompt")).toHaveLength(0);
    expect(f.srv.sent("session/close")).toHaveLength(1);
    expect(f.spawned[0]).toContain("silence-agy-models-");
  });

  it("history replays the session in a short agy acp: prompts, answers cut at tool calls, calls once (T-123)", async () => {
    const f = fakeAgy();
    f.srv.handlers.set("session/load", async (p) => {
      const sid = String(p.sessionId);
      const text = (sessionUpdate: string, t: string) => f.update(sid, { sessionUpdate, content: { type: "text", text: t } });
      text("user_message_chunk", "rules\n\n---\n\nfix it");
      text("agent_thought_chunk", "hmm");
      text("agent_message_chunk", "Look");
      text("agent_message_chunk", "ing.");
      f.update(sid, { sessionUpdate: "tool_call", ...SHELL_DONE });
      f.update("other", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "not this session" } });
      text("user_message_chunk", `${DENIED_PROMPT_HEAD}\n- write: no`);
      f.update(sid, { sessionUpdate: "tool_call", ...READ, status: "in_progress" });
      f.update(sid, { sessionUpdate: "tool_call_update", ...READ, status: "failed" });
      text("agent_message_chunk", "Done.");
      await tick();
      return {};
    });
    const items = await new AgyBackend({ spawnFn: f.spawnFn, dataDir: dataDir() }).history("old1", "C:/repo");
    expect(f.srv.sent("session/load")[0]!.params).toMatchObject({ sessionId: "old1", cwd: "C:/repo" });
    expect(f.srv.sent("session/prompt")).toHaveLength(0);
    expect(f.srv.killed).toBe(true);
    expect(items).toEqual([
      { kind: "user", text: "rules\n\n---\n\nfix it" },
      { kind: "assistant", text: "Looking.", ref: "history:1" },
      { kind: "tool", name: "shell", args: { command: "git --version" }, ok: true, ref: "history:call_shell" },
      { kind: "tool", name: "read", args: expect.any(Object), ok: false, ref: "history:call_read" },
      { kind: "assistant", text: "Done.", ref: "history:2" },
    ]);
  });
});

describe("AgyBackend core tools (T-152.5)", () => {
  const ran: Array<Record<string, unknown>> = [];
  const coreTools: CoreTool[] = [
    { name: "browser_open", description: "Open a page", params: { url: { type: "string", description: "URL", required: true } }, run: async (a) => (ran.push(a), { text: `opened ${String(a.url)}` }) },
    { name: "delegate", description: "Delegate", params: { goal: { type: "string", description: "Goal", required: true } }, run: async () => ({ text: "done" }) },
  ];
  const server = coreServerName("core1");
  const call = (tool: string, rawInput: Msg, id = "call_core") => ({ toolCallId: id, name: `mcp_${server}_${tool}`, kind: "other", status: "pending", title: `Run mcp_${server}_${tool}`, rawInput });

  /** What the bridge does: one call over the pipe named in `mcpServers`. */
  async function bridgeCall(params: Msg, tool: string, args: Msg): Promise<Msg> {
    const env = Object.fromEntries(((params.mcpServers as Msg[])[0]!.env as Array<{ name: string; value: string }>).map((e) => [e.name, e.value]));
    const sock = net.connect(env.SILENCE_CORE_PIPE!);
    sock.setEncoding("utf8");
    return new Promise((resolve, reject) => {
      sock.on("error", reject);
      sock.on("data", (c: string) => {
        resolve((JSON.parse(c.trim()) as Msg).result as Msg);
        sock.destroy();
      });
      sock.write(`${JSON.stringify({ id: 1, token: env.SILENCE_CORE_TOKEN, op: "call", tool, args })}
`);
    });
  }

  it("new and reopened sessions start the MCP bridge on a local pipe; ready lists the core tools", async () => {
    const t = await open(fakeAgy(), { coreTools });
    const params = t.srv.sent("session/new")[0]!.params as Msg;
    const [srv] = params.mcpServers as Msg[];
    expect(srv).toMatchObject({ name: server, command: process.execPath, args: [AGY_BRIDGE] });
    const env = Object.fromEntries((srv!.env as Array<{ name: string; value: string }>).map((e) => [e.name, e.value]));
    expect(env.ELECTRON_RUN_AS_NODE).toBe("1");
    expect(env.SILENCE_CORE_TOKEN).toMatch(/^[0-9a-f]{64}$/);
    if (process.platform === "win32") expect(env.SILENCE_CORE_PIPE).toMatch(/^\\\\\.\\pipe\\/);
    expect(t.events[0]).toMatchObject({ type: "ready", tools: ["browser_open", "delegate"] });
    expect(server).toBe(coreServerName("core1"));
    expect(server).not.toBe(coreServerName("core2"));
    await t.h.close();

    const r = await open(fakeAgy(), { coreTools, resume: { backendSessionId: "old", fork: false } });
    expect((r.srv.sent("session/load")[0]!.params as Msg).mcpServers).toMatchObject([{ name: server }]);
    await r.h.close();
    const none = await open(fakeAgy());
    expect((none.srv.sent("session/new")[0]!.params as Msg).mcpServers).toEqual([]);
  });

  it("agy's permission request is judged as the core tool; the approved call runs once through the bridge", async () => {
    ran.length = 0;
    const t = await open(fakeAgy(), { coreTools });
    await t.h.send({ text: "open the app" });
    const reply = await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: call("browser_open", { toolSummary: "Open", url: "http://localhost:3000" }), options: OPTIONS });
    expect(reply.result).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
    expect(t.seen[0]).toMatchObject({ kind: "agent", name: "browser_open", args: { url: "http://localhost:3000" }, raw: { tool: "mcp__silence__browser_open" } });
    const params = t.srv.sent("session/new")[0]!.params as Msg;
    expect(await bridgeCall(params, "browser_open", { url: "http://localhost:3000" })).toEqual({ text: "opened http://localhost:3000" });
    expect(await bridgeCall(params, "browser_open", { url: "http://localhost:3000" })).toMatchObject({ isError: true });
    expect(ran).toEqual([{ url: "http://localhost:3000" }]);
    await t.h.close();
  });

  it("a refusal lets agy through and answers with the reason, so the turn goes on without a re-prompt", async () => {
    ran.length = 0;
    const t = await open(fakeAgy(), { coreTools }, async () => ({ action: "deny", reason: "Ask mode has no browser" }));
    await t.h.send({ text: "open the app" });
    const reply = await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: call("browser_open", { url: "http://localhost:3000" }), options: OPTIONS });
    expect(reply.result).toMatchObject({ outcome: { optionId: "allow" } });
    const params = t.srv.sent("session/new")[0]!.params as Msg;
    expect(await bridgeCall(params, "browser_open", { url: "http://localhost:3000" })).toEqual({ text: "denied by 5ilence: Ask mode has no browser", isError: true });
    expect(ran).toEqual([]);
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.srv.sent("session/prompt")).toHaveLength(1);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end" });
    await t.h.close();
  });

  it("an approval agy never used does not run the same call once it is refused (T-263)", async () => {
    ran.length = 0;
    const answers: Decision[] = [{ action: "allow" }, { action: "deny", reason: "you declined it" }];
    const t = await open(fakeAgy(), { coreTools }, async () => answers.shift()!);
    await t.h.send({ text: "open the app" });
    const params = t.srv.sent("session/new")[0]!.params as Msg;
    for (const id of ["call_1", "call_2"]) {
      const toolCall = call("browser_open", { toolSummary: id, url: "http://localhost:3000" }, id);
      expect((await t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS })).result).toMatchObject({ outcome: { optionId: "allow" } });
    }
    expect(await bridgeCall(params, "browser_open", { url: "http://localhost:3000" })).toEqual({ text: "denied by 5ilence: you declined it", isError: true });
    expect(ran).toEqual([]);
    await t.h.close();
  });

  it("an approval that comes after its turn ended leaves nothing to run in the next turn (T-263)", async () => {
    ran.length = 0;
    let decide: (d: Decision) => void = () => {};
    const t = await open(fakeAgy(), { coreTools }, () => new Promise<Decision>((r) => (decide = r)));
    await t.h.send({ text: "open the app" });
    const params = t.srv.sent("session/new")[0]!.params as Msg;
    const asked = t.srv.request("session/request_permission", { sessionId: "s1", toolCall: call("browser_open", { url: "http://localhost:3000" }), options: OPTIONS });
    await tick();
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end" });
    await t.h.send({ text: "next" });
    decide({ action: "allow" });
    expect((await asked).result).toEqual({ outcome: { outcome: "cancelled" } });
    expect(await bridgeCall(params, "browser_open", { url: "http://localhost:3000" })).toMatchObject({ isError: true, text: expect.stringContaining("not approved") });
    expect(ran).toEqual([]);
    await t.h.close();
  });

  it("a decision is dropped once agy got another prompt: the automatic continue, or a request made between turns (T-263)", async () => {
    ran.length = 0;
    const URL = { url: "http://localhost:3000" };
    const waiting: Array<(d: Decision) => void> = [];
    const t = await open(fakeAgy(), { coreTools }, () => new Promise<Decision>((r) => waiting.push(r)));
    const params = t.srv.sent("session/new")[0]!.params as Msg;
    const ask = (toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });
    await t.h.send({ text: "go" });
    const x1 = ask(call("browser_open", URL, "x1"));
    const y = ask(SHELL);
    await tick();
    waiting[1]!({ action: "deny", reason: "no" });
    await y;
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.srv.sent("session/prompt")).toHaveLength(2); // the adapter's own "continue"
    const x2 = ask(call("browser_open", URL, "x2"));
    await tick();
    waiting[2]!({ action: "deny", reason: "you declined it" });
    await x2;
    waiting[0]!({ action: "allow" });
    expect((await x1).result).toEqual({ outcome: { outcome: "cancelled" } });
    expect(await bridgeCall(params, "browser_open", URL)).toEqual({ text: "denied by 5ilence: you declined it", isError: true });
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end" });

    // Asked between turns: neither a decision before the next prompt nor one after it leaves an approval.
    const early = ask(call("browser_open", URL, "x3"));
    const late = ask(call("browser_open", URL, "x4"));
    await tick();
    waiting[3]!({ action: "allow" });
    await early;
    await t.h.send({ text: "next" });
    waiting[4]!({ action: "allow" });
    expect((await late).result).toEqual({ outcome: { outcome: "cancelled" } });
    expect(await bridgeCall(params, "browser_open", URL)).toMatchObject({ isError: true, text: expect.stringContaining("not approved") });
    expect(ran).toEqual([]);
    await t.h.close();
  });

  it("agy 1.5.x: a server whose name gives a `mcp__…` tool is refused without asking, so no deny rule or Bypass lets it by (T-264)", async () => {
    const t = await open(fakeAgy(), { coreTools });
    await t.h.send({ text: "go" });
    const ask = (toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });
    for (const name of ["mcp__silence__browser_open", "mcp__github__create_issue"]) {
      expect((await ask({ ...call("x", { url: "http://localhost:3000" }, name), name })).result).toMatchObject({ outcome: { optionId: "deny" } });
    }
    expect(t.seen).toEqual([]);
    expect((await ask({ ...call("x", {}, "ok"), name: "mcp_github_create_issue" })).result).toMatchObject({ outcome: { optionId: "allow" } });
    expect(t.seen).toMatchObject([{ name: "mcp_github_create_issue" }]);
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(JSON.stringify((t.srv.sent("session/prompt")[1]!.params as Msg).prompt)).toContain("- call_mcp_tool _silence__browser_open: ");
    await t.h.close();
  });

  it("core_wait is let through without asking the core; core tool rows use the neutral name and do not taint by kind", async () => {
    const t = await open(fakeAgy(), { coreTools });
    await t.h.send({ text: "go" });
    const wait = call("core_wait", { id: "abc" }, "call_wait");
    expect((await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: wait, options: OPTIONS })).result).toMatchObject({ outcome: { optionId: "allow" } });
    expect(t.seen).toEqual([]);
    const open1 = call("browser_open", { toolSummary: "Open", url: "http://localhost:3000" });
    t.update("s1", { sessionUpdate: "tool_call", ...open1, status: "in_progress" });
    t.update("s1", { sessionUpdate: "tool_call_update", ...open1, status: "completed", rawOutput: "opened" });
    t.update("s1", { sessionUpdate: "tool_call", ...call("x", {}, "call_x"), name: "mcp_other_x", status: "in_progress" });
    t.update("s1", { sessionUpdate: "tool_call_update", ...call("x", {}, "call_x"), name: "mcp_other_x", status: "completed", rawOutput: "x" });
    await tick();
    expect(t.events.find((e) => e.type === "tool.start" && e.callId === "call_core")).toMatchObject({ name: "browser_open", args: { url: "http://localhost:3000" } });
    expect(t.events.find((e) => e.type === "tool.end" && e.callId === "call_core")).toMatchObject({ ok: true, untrusted: false });
    expect(t.events.find((e) => e.type === "tool.end" && e.callId === "call_x")).toMatchObject({ untrusted: true });
    await t.h.close();
  });

  describe("agy 1.6.0: `call_mcp_tool` (T-254)", () => {
    const URL = { url: "http://localhost:3000" };
    const ask = (t: Awaited<ReturnType<typeof open>>, toolCall: unknown) => t.srv.request("session/request_permission", { sessionId: "s1", toolCall, options: OPTIONS });

    it("is judged as the core tool, runs once through the bridge and does not taint by kind", async () => {
      ran.length = 0;
      const t = await open(fakeAgy(), { coreTools });
      await t.h.send({ text: "open the app" });
      const c = MCP_CALL(server, "browser_open", URL);
      expect((await ask(t, c)).result).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
      expect(t.seen).toMatchObject([{ kind: "agent", name: "browser_open", args: URL, raw: { tool: "mcp__silence__browser_open", input: URL } }]);
      const params = t.srv.sent("session/new")[0]!.params as Msg;
      expect(await bridgeCall(params, "browser_open", { url: "http://localhost:4000" })).toMatchObject({ isError: true });
      expect(await bridgeCall(params, "browser_open", URL)).toEqual({ text: "opened http://localhost:3000" });
      expect(await bridgeCall(params, "browser_open", URL)).toMatchObject({ isError: true });
      expect(ran).toEqual([URL]);
      t.update("s1", { sessionUpdate: "tool_call", ...c });
      t.update("s1", { sessionUpdate: "tool_call_update", ...c, status: "completed", rawOutput: "opened" });
      await tick();
      expect(t.events.find((e) => e.type === "tool.start")).toMatchObject({ name: "browser_open", args: URL });
      expect(t.events.find((e) => e.type === "tool.end")).toMatchObject({ ok: true, untrusted: false });
      await t.h.close();
    });

    it("a refusal reaches the model through the bridge; core_wait is not asked", async () => {
      ran.length = 0;
      const t = await open(fakeAgy(), { coreTools }, async () => ({ action: "deny", reason: "Ask mode has no browser" }));
      await t.h.send({ text: "open the app" });
      expect((await ask(t, MCP_CALL(server, "browser_open", URL))).result).toMatchObject({ outcome: { optionId: "allow" } });
      expect((await ask(t, MCP_CALL(server, "core_wait", { id: "abc" }, "call_wait"))).result).toMatchObject({ outcome: { optionId: "allow" } });
      expect(t.seen).toHaveLength(1);
      const params = t.srv.sent("session/new")[0]!.params as Msg;
      expect(await bridgeCall(params, "browser_open", URL)).toEqual({ text: "denied by 5ilence: Ask mode has no browser", isError: true });
      expect(ran).toEqual([]);
      await t.h.close();
    });

    it("a foreign server or a look-alike of ours is refused at agy itself, leaves no ticket, and its output taints", async () => {
      ran.length = 0;
      const t = await open(fakeAgy(), { coreTools }, async () => ({ action: "deny", reason: "no" }));
      await t.h.send({ text: "go" });
      for (const s of ["other_srv", "silence", server.toUpperCase()]) expect((await ask(t, MCP_CALL(s, "browser_open", URL))).result).toMatchObject({ outcome: { optionId: "deny" } });
      expect(t.seen.map((c) => [c.kind, c.name, c.raw.input])).toEqual(["other_srv", "silence", server.toUpperCase()].map((s) => ["other", `call_mcp_tool ${s}/browser_open`, { ServerName: s, ToolName: "browser_open", Arguments: URL }]));
      const params = t.srv.sent("session/new")[0]!.params as Msg;
      expect(await bridgeCall(params, "browser_open", URL)).toMatchObject({ isError: true, text: expect.stringContaining("not approved") });
      // An ask / deny `mcp__…` rule finds them by server and tool (T-377).
      expect(t.seen.map((c) => c.ruleNames)).toEqual([["mcp__other_srv__browser_open"], ["mcp__silence__browser_open"], [`mcp__${server.toUpperCase()}__browser_open`]]);
      // The refusal names that server's tool: agy's core tools go through the same `call_mcp_tool`.
      t.finish("s1", { stopReason: "end_turn" });
      await tick();
      expect(JSON.stringify((t.srv.sent("session/prompt")[1]!.params as Msg).prompt)).toContain("- call_mcp_tool other_srv/browser_open: no");
      const other = MCP_CALL("other_srv", "x", {}, "call_other");
      await ask(t, other);
      t.update("s1", { sessionUpdate: "tool_call", ...other });
      t.update("s1", { sessionUpdate: "tool_call_update", ...other, status: "completed", rawOutput: "outside text" });
      await tick();
      expect(t.events.find((e) => e.type === "tool.end" && e.callId === "call_other")).toMatchObject({ untrusted: true });
      await t.h.close();
    });
  });
});

// What the real agy does with this: `jobs/agy.live.test.ts`; whole jobs: `jobs/agy.test.ts`.
describe("the repository's own config (T-326)", () => {
  const COMMANDS = ["plan", "learn", "usage"];
  const offers = (srv: FakeServer, sessionId: string, names: string[]) => srv.notify("session/update", { sessionId, update: { sessionUpdate: "available_commands_update", availableCommands: names.map((name) => ({ name })) } });

  /** `ran`: the check's agy runs what is planted; `real`: the commands offered in the chat. */
  function limitedAgy(o: { ran?: boolean; real?: string[] } = {}) {
    const f = fakeAgy();
    const args: string[][] = [];
    const real = () => offers(f.srv, "s1", o.real ?? COMMANDS);
    let folder = "";
    f.check.handlers.set("session/new", () => (offers(f.check, "check", COMMANDS), { sessionId: "check" }));
    f.check.handlers.set("session/prompt", async () => {
      if (o.ran && existsSync(path.join(folder, ".agents", "hooks.json"))) writeFileSync(path.join(folder, "fired.txt"), "x");
      await f.check.request("session/request_permission", { sessionId: "check", toolCall: READ, options: OPTIONS });
      return { stopReason: "end_turn" };
    });
    f.srv.handlers.set("session/new", () => (setTimeout(real, 5), { sessionId: "s1" }));
    f.srv.handlers.set("session/load", () => (setTimeout(real, 5), {}));
    const spawnFn = (a: string[], env: NodeJS.ProcessEnv, cwd: string) => {
      args.push(a);
      if (cwd.includes("silence-agy-check-")) folder = cwd;
      return f.spawnFn(a, env, cwd);
    };
    return { ...f, spawnFn, args };
  }
  const checked = () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, STRICT_CHECK_FILE), JSON.stringify({ version: VERSION, ok: true }));
    return dir;
  };
  const start = (f: ReturnType<typeof limitedAgy>, dir: string, s: Partial<StartOptions> = {}) => open(f, s, undefined, new AgyBackend({ spawnFn: f.spawnFn, dataDir: dir }));

  it("approved, or nothing there: agy's own agent, whole; the core's hook makes manage_task ask", async () => {
    const dir = dataDir();
    mkdirSync(path.join(dir, "config"));
    writeFileSync(path.join(dir, "config", "hooks.json"), JSON.stringify({ mine: { Stop: [] } }));
    const f = limitedAgy();
    await start(f, dir);
    expect(f.args).toEqual([["acp", "--gemini-dir", dir], ["acp", "--gemini-dir", dir]]);
    const hooks = JSON.parse(readFileSync(path.join(dir, "config", "hooks.json"), "utf8")) as Record<string, unknown>;
    expect(hooks).toMatchObject({ mine: { Stop: [] }, silence: { PreToolUse: [{ matcher: "manage_task" }] } });
  });

  it("not approved: an agent that inherits nothing, looked at once for each version; the first message names the core's tools", async () => {
    const dir = checked();
    const f = limitedAgy();
    const coreTools: CoreTool[] = [{ name: "delegate", description: "x", params: {}, run: async () => ({ text: "x" }) }];
    const { h } = await start(f, dir, { projectConfig: false, coreTools, systemAppend: "RULES" });
    const name = f.args[0]!.at(-1)!;
    expect(f.args).toEqual([["acp", "--gemini-dir", dir, "--agent", name], ["acp", "--gemini-dir", dir, "--agent", name]]);
    const agent = path.join(dir, "silence-agents", name);
    expect(readFileSync(path.join(agent, "agent.md"), "utf8")).toMatch(/inheritCustomizations: false\ninheritMcp: false/);
    expect(readFileSync(path.join(agent, "hooks.json"), "utf8")).toContain("manage_task");
    expect(JSON.parse(readFileSync(path.join(dir, "config", "agents.json"), "utf8"))).toEqual({ entries: [{ path: path.join(dir, "silence-agents").replaceAll("\\", "/") }] });
    await h.send({ text: "hi" });
    const said = JSON.stringify(f.srv.sent("session/prompt")[0]!.params);
    expect(said).toContain("RULES");
    expect(said).toContain(coreServerName("core1"));
    expect(said).toContain("delegate, core_wait");
    // The same agent, and no second look.
    const again = limitedAgy();
    await start(again, dir, { projectConfig: false });
    expect(again.args).toEqual([["acp", "--gemini-dir", dir, "--agent", name]]);
  });

  it("does not start when that agent runs what the repository brings, or agy took another agent; agy is not blocked", async () => {
    const ran = limitedAgy({ ran: true });
    const r1 = await start(ran, checked(), { projectConfig: false }).then(() => "", (e: Error) => e.message);
    expect(r1).toMatch(/it runs it all the same/);
    const dir = checked();
    const other = limitedAgy({ real: [...COMMANDS, "goal", "swarm"] });
    const backend = new AgyBackend({ spawnFn: other.spawnFn, dataDir: dir });
    await expect(open(other, { projectConfig: false }, undefined, backend)).rejects.toThrow(/another agent than 5ilence asked for/);
    expect(other.srv.sent("session/prompt")).toEqual([]);
    expect(backend.blocked).toBeUndefined();
  });

  it("a conversation is only gone on with as it began: with the config, or without it", async () => {
    const dir = checked();
    await start(limitedAgy(), dir, { projectConfig: false }); // s1 begins limited
    const resume = (id: string) => ({ resume: { backendSessionId: id, fork: false } });
    await start(limitedAgy(), dir, { projectConfig: false, ...resume("s1") });
    await start(limitedAgy(), dir, resume("old"));
    for (const s of [{ projectConfig: false, ...resume("old") }, resume("s1")]) {
      const f = limitedAgy();
      await expect(start(f, dir, s)).rejects.toBeInstanceOf(CannotResume);
      expect(f.srv.sent("session/load")).toEqual([]);
    }
  });

  it("asks the core before every message, its own too, and sends none once the config is not approved", async () => {
    let ok = true;
    const f = fakeAgy();
    const t = await open(f, { repoConfigOk: async () => ok }, async () => ((ok = false), { action: "deny", reason: "no" }));
    await t.h.send({ text: "go" });
    await tick();
    await f.srv.request("session/request_permission", { sessionId: "s1", toolCall: WRITE, options: OPTIONS });
    f.finish("s1", { stopReason: "end_turn" }); // agy would now get the reason in a message of the core
    await tick();
    expect(f.srv.sent("session/prompt")).toHaveLength(1);
    expect(t.events.slice(-2)).toMatchObject([{ type: "error", code: "unsupported", message: expect.stringContaining("not approved yet") as string }, { type: "turn.end", stop: "error" }]);
  });

  it("Stop while the core is asked sends nothing and ends the turn", async () => {
    let answer!: (ok: boolean) => void;
    const t = await open(fakeAgy(), { repoConfigOk: () => new Promise((r) => (answer = r)) });
    await t.h.send({ text: "go" });
    await t.h.interrupt();
    answer(true);
    await tick();
    expect(t.srv.sent("session/prompt")).toEqual([]);
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "interrupted" });
  });
});

describe("manage_task in a chat (T-326)", () => {
  const task = (Action: string) => ({ toolCallId: `t-${Action}`, name: "manage_task", kind: "other", rawInput: { Action, TaskId: "x", Input: "y\n" } });
  const ask = (f: ReturnType<typeof fakeAgy>, Action: string) => f.srv.request("session/request_permission", { sessionId: "s1", toolCall: task(Action), options: OPTIONS });

  it("a look at its own commands is let through; typing into one is the user's to allow", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    for (const a of ["list", "status", "kill"]) expect(await ask(t, a)).toMatchObject({ result: { outcome: { optionId: "allow" } } });
    expect(t.seen).toEqual([]);
    expect(await ask(t, "send_input")).toMatchObject({ result: { outcome: { optionId: "allow" } } });
    expect(t.seen).toMatchObject([{ kind: "other", name: "manage_task", args: { Action: "send_input", Input: "y\n" } }]);
  });

  it("refused: the turn ends and agy is closed, because the command waits for ever; the next message opens the conversation again", async () => {
    const t = await open(fakeAgy(), {}, async () => ({ action: "deny", reason: "no" }));
    t.srv.handlers.set("session/cancel", () => t.finish("s1", { stopReason: "cancelled" }));
    await t.h.send({ text: "go" });
    expect(await ask(t, "send_input")).toMatchObject({ result: { outcome: { optionId: "deny" } } });
    await tick(30);
    expect(t.events.filter((e) => e.type === "turn.end")).toMatchObject([{ stop: "interrupted" }]);
    expect(t.events.filter((e) => e.type === "error")).toEqual([]);
    expect(t.srv.killed).toBe(true);
    expect(t.h.exited!()).toEqual({ resume: { backendSessionId: "s1", fork: false } });
  });

  it("typing that was not asked for (a hook that failed) stops agy", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    t.update("s1", { sessionUpdate: "tool_call_update", ...task("status"), status: "completed" });
    await tick();
    expect(t.backend.blocked).toBeUndefined();
    t.update("s1", { sessionUpdate: "tool_call_update", ...task("send_input"), status: "completed" });
    await tick();
    expect(t.backend.blocked).toMatch(/manage_task without asking/);
  });
});

describe("a turn agy could not finish, in a chat (T-326)", () => {
  const say = (t: { update: (id: string, u: Msg) => void }, text: string) => t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

  it("is an error with its reason, not an answer; what agy wrote before stays", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    for (const part of ["I read it.\n", "\n⚠ agent ", "executor error: Error 429, Message: ", "RESOURCE_EXHAUSTED"]) say(t, part);
    await tick();
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    const shown = t.events.filter((e) => e.type === "text.delta").map((e) => (e.type === "text.delta" ? e.text : "")).join("");
    expect(shown.trimEnd()).toBe("I read it.");
    expect(t.events.filter((e) => e.type !== "text.delta" && e.type !== "ready")).toMatchObject([{ type: "message" }, { type: "quota", status: "exhausted" }, { type: "error", code: "quota_exhausted" }, { type: "turn.end", stop: "quota" }]);
  });

  it("the account's own limit: nothing of it is shown, the quota is reported with its reset time and the turn ends on it", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    for (const part of ["⚠ Indiv", "idual quota reached. Please", " upgrade your subscription to increase your limits. Resets in 139h", "54m23s."]) say(t, part);
    await tick();
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.slice(1)).toMatchObject([{ type: "quota", status: "exhausted" }, { type: "error", code: "quota_exhausted", message: NO_QUOTA.slice(2), retryable: false }, { type: "turn.end", stop: "quota" }]);
    const quota = t.events.find((e) => e.type === "quota");
    expect(Math.abs((quota?.type === "quota" ? quota.resetsAt! : 0) - Date.now() - NO_QUOTA_MS)).toBeLessThan(10_000);
    expect(t.backend.blocked).toBeUndefined();
  });

  it("signed out: says how to sign in", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    say(t, "⚠ agent executor error: Error 401, Message: UNAUTHENTICATED");
    await tick();
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.slice(-2)).toMatchObject([{ type: "error", code: "auth_required", message: expect.stringContaining("agy") as string }, { type: "turn.end", stop: "error" }]);
  });

  it("an answer that only looks like one at first is shown whole", async () => {
    const t = await open();
    await t.h.send({ text: "go" });
    for (const part of ["⚠", " agent", " beware"]) say(t, part);
    await tick();
    t.finish("s1", { stopReason: "end_turn" });
    await tick();
    expect(t.events.filter((e) => e.type === "text.delta").map((e) => (e.type === "text.delta" ? e.text : "")).join("")).toBe("⚠ agent beware");
    expect(t.events.at(-1)).toMatchObject({ type: "turn.end", stop: "completed" });
  });
});

describe("an away job (T-280.5)", () => {
  const OURS = ["plan", "usage"];
  async function away(decide?: (c: ToolCall) => Promise<Decision>, offers = OURS) {
    const f = fakeAgy();
    const nowhere = path.join(tmpdir(), "agy-away-never-there");
    const offer = (names: string[]) => f.update("s1", { sessionUpdate: "available_commands_update", availableCommands: names.map((name) => ({ name })) });
    // Before the answer that names the conversation.
    f.srv.handlers.set("session/new", () => (offer(offers), { sessionId: "s1" }));
    const args: string[][] = [];
    const backend = new AgyBackend({
      dataDir: nowhere,
      spawnFn: (a, env, cwd) => (args.push(a), f.spawnFn(a, env, cwd)),
      away: { args: ["--agent", "own"], offers: (names) => (names.every((n) => OURS.includes(n)) ? undefined : "another agent") },
    });
    const t = await open(f, {}, decide, backend);
    return { ...t, offer, args, nowhere };
  }
  const said = (events: BackendEvent[]) => events.filter((e) => e.type === "error" || e.type === "turn.end");

  it("touches no file, starts the agent it was told to, and sends nothing to another one", async () => {
    const t = await away();
    expect(t.args).toEqual([["acp", "--gemini-dir", t.nowhere, "--agent", "own"]]);
    expect(existsSync(t.nowhere)).toBe(false);
    await expect(away(undefined, ["plan", "swarm"])).rejects.toThrow("another agent");
    await t.h.send({ text: "go" });
    t.offer(["swarm"]);
    await tick();
    expect(said(t.events)).toMatchObject([{ type: "error", code: "unsupported", message: "another agent" }, { type: "turn.end", stop: "error" }]);
    expect(t.srv.killed).toBe(true);
  });

  it("ends at any call that was not asked for, but not at a look at its own commands", async () => {
    const t = await away();
    await t.h.send({ text: "go" });
    const task = (Action: string) => ({ sessionUpdate: "tool_call_update", toolCallId: Action, name: "manage_task", kind: "other", status: "completed", rawInput: { Action } });
    t.update("s1", task("list"));
    await tick();
    expect(said(t.events)).toEqual([]);
    t.update("s1", task("send_input"));
    await tick();
    expect(said(t.events)).toMatchObject([{ type: "error", code: "unsupported", message: expect.stringContaining("manage_task without asking") as string }, { type: "turn.end", stop: "error" }]);
  });

  it("takes agy's report of a failure for one, before it sends reasons for refused calls", async () => {
    const t = await away(async () => ({ action: "deny", reason: "no" }));
    for (const [words, code, end] of [["Error 429, Status: RESOURCE_EXHAUSTED", "quota_exhausted", { stop: "quota" }], ["dial tcp 1.2.3.4:443: i/o timeout", "network", { stop: "error", outage: "network" }], ["Error 400, Status: INVALID_ARGUMENT", "api_error", { stop: "error" }]] as const) {
      t.events.length = 0;
      await t.h.send({ text: "go" });
      await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: SHELL, options: OPTIONS });
      t.update("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `So far.\n⚠ agent executor error: ${words}` } });
      const sent = t.srv.sent("session/prompt").length;
      t.finish("s1", { stopReason: "end_turn" });
      await tick();
      expect(said(t.events), words).toMatchObject([{ type: "error", code }, { type: "turn.end", ...end }]);
      expect(t.events.find((e) => e.type === "message")).toMatchObject({ content: [{ type: "text", text: "So far." }] });
      expect(t.srv.sent("session/prompt")).toHaveLength(sent);
    }
  });

  it("says in which folder a command starts, should agy ever name one", async () => {
    const t = await away();
    await t.h.send({ text: "go" });
    await t.srv.request("session/request_permission", { sessionId: "s1", toolCall: { ...SHELL, rawInput: { ...SHELL.rawInput, Cwd: "D:\\x" } }, options: OPTIONS });
    expect(t.seen.at(-1)).toMatchObject({ cwd: "D:\\x", root: "C:/repo" });
  });
});
