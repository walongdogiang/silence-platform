// Shared by the away-job tests (T-280.3): the fake sandbox and throwaway repositories.
import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { execFileSync, type ChildProcess } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import type { QueryFn } from "../backends/claude/index.js";
import { FakeServer } from "../backends/shared/fakeServer.testkit.js";
import type { RpcProcess } from "../backends/shared/jsonRpc.js";
import { RepoApprovals } from "../repoConfig/review.js";
import { AuditLog } from "../store/audit.js";
import { exitText, Procs } from "./proc.js";
import { JobRefused, Jobs, type JobsOptions } from "./runner.js";
import { findGitDir, Sandbox } from "./sandbox.js";
import { CODEX_BIN } from "./tools.js";
import type { JobRecord } from "./types.js";

export const FAKE = fileURLToPath(new URL("./fakeSandbox.testkit.mjs", import.meta.url));

export interface FakeCall {
  what: string;
  serve?: boolean;
  cwd?: string;
  command?: string[];
  env?: Record<string, string>;
  launcher?: string[];
  job?: boolean;
}

export function fakeSandbox(env?: NodeJS.ProcessEnv) {
  const base = mkdtempSync(path.join(os.tmpdir(), "job-"));
  const root = path.join(base, "sbx");
  const dataDir = path.join(base, "core");
  for (const d of [root, dataDir, path.join(root, "tmp"), path.join(root, "home"), path.join(root, "tools")]) mkdirSync(d, { recursive: true });
  // The core does not pass this variable on (`launcherEnv`); the CI machine has one.
  if (process.env.PSModuleAnalysisCachePath) writeFileSync(path.join(root, "ps-notes"), process.env.PSModuleAnalysisCachePath);
  const starts: Array<{ file: string; args: string[]; cwd: string }> = [];
  const gitDir = findGitDir(path.join(base, "none"))!;
  const command = [process.execPath, FAKE, "--root", root];
  const procs = new Procs({ sandbox: command, gitDir, dataDir, onStart: (file, args, cwd) => starts.push({ file, args, cwd }), ...(env ? { env } : {}) });
  return {
    base,
    root,
    dataDir,
    gitDir,
    command,
    starts,
    procs,
    sandbox: new Sandbox(procs, root, gitDir),
    behave: (b: Record<string, unknown>) => writeFileSync(path.join(root, "behave.json"), JSON.stringify(b)),
    calls: (): FakeCall[] => (existsSync(path.join(root, "calls.jsonl")) ? readFileSync(path.join(root, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as FakeCall) : []),
  };
}

/** Names left in the sandbox's home and temp folder, seen from inside. Throws when they could not be listed. */
export async function leftIn(s: Pick<Sandbox, "run" | "bash" | "tmp">, timeoutMs = 60_000): Promise<string[]> {
  const r = await s.run([s.bash, "-c", 'cd "$USERPROFILE" && find . -type f && cd "$1" && ls -A', "x", s.tmp.replaceAll("\\", "/")], { timeoutMs, input: Buffer.alloc(0) });
  if (r.code !== 0) throw new Error(`what is left in the sandbox could not be listed: ${r.timedOut ? `no answer in ${timeoutMs / 1000} s` : [exitText(r.code), r.stderr.trim()].filter(Boolean).join(": ")}`);
  return r.stdout.toString("utf8").split(/\r?\n/).filter((l) => l && !/^[0-9a-f]{16}$/.test(l)); // the temp folder of this very command
}

export const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The `.git` of each set of files, made once and copied: five processes less for each test on a busy machine (T-324). */
const firstCommits = new Map<string, string>();

/** A repository of the user with one commit. A copy's index has old file times: a plain `git status` in a test writes it anew, which `stateOf` sees. */
export function repoWith(files: Record<string, string>, base = mkdtempSync(path.join(os.tmpdir(), "job-repo-"))): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
    writeFileSync(path.join(base, name), text);
  }
  const key = JSON.stringify(files);
  const made = firstCommits.get(key);
  if (made) {
    cpSync(made, path.join(base, ".git"), { recursive: true });
    return base;
  }
  git(base, "init", "-q", "-b", "main");
  appendFileSync(path.join(base, ".git", "config"), "[user]\n\tname = Owner\n\temail = owner@example.com\n");
  git(base, "add", "--", ...Object.keys(files));
  git(base, "commit", "-q", "-m", "first");
  const kept = path.join(mkdtempSync(path.join(os.tmpdir(), "job-first-")), "git");
  cpSync(path.join(base, ".git"), kept, { recursive: true });
  firstCommits.set(key, kept);
  return base;
}

/** Everything of a repository a job must leave as it was. */
export function stateOf(repo: string): Record<string, unknown> {
  const gd = path.join(repo, ".git");
  return {
    refs: git(repo, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter((l) => !l.startsWith("refs/silence/jobs/")),
    head: readFileSync(path.join(gd, "HEAD"), "utf8"),
    index: readFileSync(path.join(gd, "index")).toString("base64"),
    config: readFileSync(path.join(gd, "config"), "utf8"),
    fetchHead: existsSync(path.join(gd, "FETCH_HEAD")),
    status: git(repo, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all"),
  };
}

/** A clock that moves only when a test says so (T-280.4); everything else of a job takes real time. */
export function fakeClock(start = Date.parse("2026-12-24T20:00:00.000Z")) {
  let now = start;
  let timers: Array<{ at: number; fn: () => void }> = [];
  return {
    now: () => now,
    after(ms: number, fn: () => void): () => void {
      const timer = { at: now + Math.max(0, ms), fn };
      timers.push(timer);
      return () => (timers = timers.filter((x) => x !== timer));
    },
    /** The PC sleeps: time goes on, no timer runs. */
    sleep: (ms: number) => void (now += ms),
    /** Timers that wait now. */
    waiting: () => timers.length,
    /** Let time pass; what a timer starts gets a moment to run, so that it can set the next one. */
    async pass(ms: number): Promise<void> {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((x) => x !== next);
        now = Math.max(now, next.at);
        next.fn();
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      }
      now = end;
    },
  };
}

// ---- a scripted Claude ---------------------------------------------------------------------

/** The conversation every fake Claude is in. */
export const CONVERSATION = "5e55104e-0000-4000-8000-000000000001";

export interface AiTurn {
  /** What 5ilence sent. */
  text: string;
  /** The clone (the fake sandbox has no wall). */
  repo: string;
  /** Ask for a tool like Claude does; `null` = allowed, else the reason. It ends after `during`. */
  tool(name: string, input: Record<string, unknown>, during?: () => Promise<unknown>): Promise<string | null>;
  write(name: string, text: string): void;
}
export type AiScript = Array<(t: AiTurn) => string | Record<string, unknown> | Promise<string | Record<string, unknown>>>;

export const report = (o: Record<string, unknown>, words = "Did it.") => `${words}\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
/** How Claude ends a turn when it gave up on its API (`backends/claude/apiErrors.live.test.ts` has the real ones). */
const gaveUp = (words: string, error: string, result: Record<string, unknown>) => ({ words: `API Error: ${words}`, error, result: { terminal_reason: "api_error", api_error_status: null, ...result } });
export const OUTAGE = {
  network: gaveUp("Connection dropped (ECONNRESET)", "server_error", { api_error: "connection_failed" }),
  overloaded: gaveUp("529 Overloaded", "server_error", { api_error_status: 529, api_error_type: "overloaded_error" }),
  silent: gaveUp("stream idle: no bytes for 300000ms", "unknown", {}),
};
/** An API that refused the request: no outage. */
export const REFUSED = gaveUp("400 messages: something is wrong", "unknown", { api_error_status: 400, api_error_type: "invalid_request_error" });
export const done = (n = 1) => report({ state: "done", criteria: Array.from({ length: n }, (_, i) => ({ n: i + 1, met: true })) });

/**
 * `query` of the Agent SDK with a script instead of a model: turn `i` runs `script[i]` (the last one again after that);
 * the script goes on when a later start names the conversation. A turn that returns an object ends with these fields in
 * Claude's result (`quota`: out of it, with `resetsAt` in ms when it says; `result`: fields as they are, see `OUTAGE`;
 * `replayed`: text that was streamed before a cut, and again after it). Its process is a real one, started the way
 * the options say, and the stream ends with it.
 */
export function fakeClaude(script: AiScript, o: { spawn?: boolean } = {}) {
  const sent: string[] = [];
  const seen: { options?: Options; /** The conversation each start asked for. */ resumed: Array<string | undefined> } = { resumed: [] };
  let n = 0;
  const queryFn: QueryFn = ({ prompt, options }) => {
    seen.options = options;
    const resume = options.extraArgs?.resume ?? undefined;
    seen.resumed.push(resume);
    if (!resume) n = 0;
    let child: ChildProcess | undefined;
    let gone!: () => void;
    const over = new Promise<"over">((r) => (gone = () => r("over")));
    let up = Promise.resolve();
    if (o.spawn !== false) {
      const p = options.spawnClaudeCodeProcess!({ command: "claude", args: ["--from-the-sdk", ...(resume ? ["--resume", resume] : [])], cwd: options.cwd, env: { CLAUDE_CODE_ENTRYPOINT: "sdk-ts", ANTHROPIC_API_KEY: "secret" }, signal: new AbortController().signal }) as unknown as ChildProcess;
      child = p;
      p.on("close", gone);
      up = new Promise((ok, no) => {
        p.stdout!.once("data", () => ok());
        p.on("close", () => no(new Error("the process ended")));
      });
      up.catch(() => {});
    }
    const input = prompt[Symbol.asyncIterator]();
    async function* run(): AsyncGenerator<Record<string, unknown>> {
      for (; ; n++) {
        const next = await Promise.race([input.next(), over]);
        if (next === "over" || next.done) return;
        const text = ((next.value.message as { content: Array<{ text: string }> }).content[0]!).text;
        sent.push(text);
        yield { type: "system", subtype: "init", session_id: CONVERSATION, model: "fake", tools: [], claude_code_version: "0", apiKeySource: "none" };
        const results: Array<Record<string, unknown>> = [];
        let wake = () => {};
        const turn = Promise.race([
          Promise.resolve(
            script[Math.min(n, script.length - 1)]!({
              text,
              repo: options.cwd!,
              write: (name, body) => {
                mkdirSync(path.dirname(path.join(options.cwd!, name)), { recursive: true });
                writeFileSync(path.join(options.cwd!, name), body);
              },
              tool: async (tool_name, tool_input, during) => {
                const tool_use_id = `t${n}-${Math.random()}`;
                const out = (await options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, session_id: "s", transcript_path: "", cwd: "" } as never, "t", { signal: new AbortController().signal })) as {
                  hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
                };
                await during?.();
                results.push({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id, content: "" }] } });
                wake();
                while (results.length) await new Promise((r) => setImmediate(r));
                await new Promise((r) => setImmediate(r));
                return out.hookSpecificOutput.permissionDecision === "deny" ? out.hookSpecificOutput.permissionDecisionReason : null;
              },
            }),
          ),
          over,
        ]);
        let said: Awaited<typeof turn> | "more";
        do {
          said = await Promise.race([turn, new Promise<"more">((r) => (wake = () => r("more")))]);
          while (results.length) yield results.shift()!;
        } while (said === "more");
        if (said === "over") return;
        const words = typeof said === "string" ? said : String(said.words ?? "");
        if (typeof said === "object" && said.replayed) yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: said.replayed } } };
        yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: words } } };
        yield { type: "assistant", parent_tool_use_id: null, message: { id: `m${n}`, content: [{ type: "text", text: words }] }, ...(typeof said === "object" && said.error ? { error: said.error } : {}) };
        if (typeof said === "object" && said.quota) yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", ...(said.resetsAt ? { resetsAt: (said.resetsAt as number) / 1000 } : {}) } };
        yield { type: "result", subtype: "success", usage: { input_tokens: 10, output_tokens: 5 }, total_cost_usd: 0.01, duration_ms: 1, stop_reason: "end_turn", ...(typeof said === "object" && said.error ? { is_error: true } : {}), ...(typeof said === "object" ? (said.result as object | undefined) : {}) };
      }
    }
    return Object.assign(run(), { interrupt: async () => {}, close: () => void child?.stdin?.end(), supportedModels: () => up.then(() => []), accountInfo: async () => ({ email: "me@example.com" }) }) as unknown as Query;
  };
  return { queryFn, sent, seen };
}

/**
 * What the fake sandbox runs for `claude.exe`: says hello, then waits like the real one until its input closes. It keeps
 * its conversation in its home, and cannot go on in one that is not there.
 */
export const IDLE_CLAUDE = `
import { existsSync, writeFileSync } from "node:fs";
const talk = process.env.USERPROFILE + "/conversation";
if (process.argv.includes("--resume") && !existsSync(talk)) {
  console.error("No conversation found");
  process.exit(1);
}
writeFileSync(talk, "x");
process.stdout.write("up\\n");
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
`;

// ---- a scripted Codex (T-280.5) ----------------------------------------------------------------

/** What the fake sandbox runs for `codex.exe`: signed in, and an `app-server` that lives until its input closes. */
export const IDLE_CODEX = `
if (process.argv.includes("login")) {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
`;
/** How a turn of Codex ends that failed, from the real one (`backends/codex/away.live.test.ts`). */
const failed = (message: string, info: unknown, retried?: unknown) => ({ failed: { message, codexErrorInfo: info }, ...(retried ? { retried: { message: "Reconnecting... 5/5", codexErrorInfo: retried } } : {}) });
export const CODEX_END = {
  network: failed("Connection failed: error sending request", { httpConnectionFailed: { httpStatusCode: null } }),
  cut: failed("stream disconnected before completion: Transport error: network error: error decoding response body", "other", { responseStreamDisconnected: { httpStatusCode: null } }),
  overloaded: failed("Selected model is at capacity. Please try a different model.", "serverOverloaded"),
  limit: (resetsAt?: number) => ({ ...failed("You’ve hit your usage limit.", "usageLimitExceeded"), limits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: resetsAt === undefined ? null : resetsAt / 1000 }, secondary: null } }),
  signedOut: failed("unexpected status 401 Unauthorized: no auth", { httpConnectionFailed: { httpStatusCode: 401 } }),
};

/**
 * `codex app-server` with a script instead of a model, for the same scripts as `fakeClaude`: `tool("Bash" | "Write", …)` asks like
 * Codex does and gives the words it was told as the reason. A turn that returns one of `CODEX_END` ends with that. It keeps its
 * conversation in the sandbox home, and cannot go on in one that is not there; it lives as long as its process of the fake sandbox.
 */
export function fakeCodex(script: AiScript, home: string) {
  const sent: string[] = [];
  const seen = { resumed: [] as Array<string | undefined>, threads: [] as Array<Record<string, unknown>>, turns: [] as Array<Record<string, unknown>> };
  const kept = path.join(home, ".codex", "sessions", CONVERSATION);
  let n = 0;
  const talkTo = (child: ChildProcess): RpcProcess => {
    const srv = new FakeServer();
    let gone = false;
    child.on("close", (code) => ((gone = true), srv.exit(code)));
    child.stdout?.resume();
    const thread = (params: Record<string, unknown>) => {
      seen.resumed.push(params.threadId as string | undefined);
      seen.threads.push(params);
      if (params.threadId) {
        if (!existsSync(kept)) throw new Error(`no rollout found for thread id ${String(params.threadId)}`);
      } else n = 0;
      return { thread: { id: CONVERSATION }, model: "fake" };
    };
    srv.handlers.set("initialize", () => ({ userAgent: "codex/0" }));
    srv.handlers.set("account/read", () => ({ account: { type: "chatgpt", email: "codex@example.com" } }));
    srv.handlers.set("thread/start", thread);
    srv.handlers.set("thread/resume", thread);
    const reasons: string[] = [];
    srv.handlers.set("turn/steer", (p) => void reasons.push((p.input as Array<{ text: string }>)[0]!.text));
    srv.handlers.set("turn/start", (p) => {
      seen.turns.push(p);
      const text = (p.input as Array<{ text: string }>).map((i) => i.text).join("\n");
      sent.push(text);
      mkdirSync(path.dirname(kept), { recursive: true });
      writeFileSync(kept, "x");
      const turnId = `turn-${n}`;
      const at = { threadId: CONVERSATION, turnId };
      const repo = seen.threads.at(-1)!.cwd as string;
      const write = (name: string, body: string) => {
        mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
        writeFileSync(path.join(repo, name), body);
      };
      const tool: AiTurn["tool"] = async (name, input, during) => {
        const id = `item-${Math.random()}`;
        const item = name === "Bash" ? { type: "commandExecution", id, command: `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command '${String(input.command)}'`, cwd: input.cwd ?? repo, source: "agent" } : { type: "fileChange", id, changes: [{ path: input.file_path, kind: { type: "add" }, diff: "" }] };
        srv.notify("item/started", { ...at, item: { ...item, status: "inProgress" } });
        const before = reasons.length;
        const { result } = (await srv.request(`item/${item.type}/requestApproval`, { ...at, itemId: id, ...(name === "Bash" ? { command: item.command, cwd: item.cwd } : {}) })) as { result: { decision: string } };
        const ok = result.decision === "accept";
        if (ok) await during?.();
        srv.notify("item/completed", { ...at, item: { ...item, status: ok ? "completed" : "declined", ...(ok ? { exitCode: 0 } : {}) } });
        return ok ? null : (reasons.slice(before).join("\n") || "rejected by user");
      };
      void Promise.resolve(script[Math.min(n++, script.length - 1)]!({ text, repo, write, tool })).then((said) => {
        if (gone) return;
        const end = typeof said === "string" ? {} : (said as { failed?: Record<string, unknown>; retried?: Record<string, unknown>; limits?: Record<string, unknown> });
        if (typeof said === "string") srv.notify("item/completed", { ...at, item: { type: "agentMessage", id: `m${n}`, text: said } });
        srv.notify("thread/tokenUsage/updated", { ...at, tokenUsage: { total: { inputTokens: 10 * n, outputTokens: 5 * n, cachedInputTokens: 0 } } });
        if (end.limits) srv.notify("account/rateLimits/updated", { rateLimits: end.limits });
        if (end.retried) srv.notify("error", { ...at, willRetry: true, error: end.retried });
        if (end.failed) srv.notify("error", { ...at, willRetry: false, error: end.failed });
        srv.notify("turn/completed", { threadId: CONVERSATION, turn: { id: turnId, status: end.failed ? "failed" : "completed", error: end.failed ?? null } });
      });
      return { turn: { id: turnId } };
    });
    return { ...srv.proc(), on: srv.proc().on, kill: () => void child.stdin?.end() } as RpcProcess;
  };
  return { talkTo, sent, seen };
}

// ---- a scripted agy (T-280.5) ------------------------------------------------------------------

/** What the fake sandbox runs for `agy.exe`: lives until its input closes. */
export const IDLE_AGY = 'process.stdin.resume();\nprocess.stdin.on("end", () => process.exit(0));\n';
/** How a turn of agy ends that failed, from the real one (`backends/agy/failure.ts`); `silent`: it tries again without a word, only its log says so. */
export const AGY_END = {
  limit: { says: "⚠ agent executor error: generating and executing: Error 429, Message: You have exhausted your capacity on this model., Status: RESOURCE_EXHAUSTED, Details: []" },
  signedOut: { says: "⚠ agent executor error: generating and executing: Error 401, Message: no auth, Status: UNAUTHENTICATED, Details: []" },
  verify: { says: "Please verify your account in your browser to continue:\nhttps://accounts.example/v?t=SECRET" },
  silent: { silent: 'Run: attempt N failed (request failed: Post "https://x": proxyconnect tcp: dial tcp 127.0.0.1:1: connectex: refused), retrying in 9s' },
};
/** Commands agy offers with the agent of the core, and with its own. */
export const AGY_COMMANDS = { ours: ["plan", "learn", "usage"], default: ["goal", "compact", "plan", "learn", "swarm", "usage"] };

/**
 * `agy acp` with a script instead of a model, for the same scripts as `fakeClaude`. A refused call ends its turn, like with the real
 * one, and `tool` gives what the next prompt says about it. The look at a new version passes, unless `o.check` does something else.
 */
export function fakeAgy(script: AiScript, home: string, o: { commands?: string[]; lookEvery?: number; check?: (dir: string, ask: (tool: string, input: Record<string, unknown>) => Promise<void>) => Promise<string | void> } = {}) {
  const sent: string[] = [];
  const seen = { resumed: [] as Array<string | undefined>, args: [] as string[][], checks: 0, options: [] as Array<Record<string, unknown>> };
  const folder = path.join(home, ".gemini", "antigravity-cli");
  const kept = path.join(folder, "conversations", `${CONVERSATION}.db`);
  let n = 0;
  const talkTo = (child: ChildProcess, cwd: string, args: string[]): RpcProcess => {
    const srv = new FakeServer();
    const checking = path.basename(cwd) === "agy-check";
    if (checking) seen.checks++;
    else seen.args.push(args);
    child.on("close", (code) => srv.exit(code));
    child.stdout?.resume();
    const id = checking ? CONVERSATION.replace("5e", "c0") : CONVERSATION;
    const update = (u: Record<string, unknown>) => srv.notify("session/update", { sessionId: id, update: u });
    const offer = () => update({ sessionUpdate: "available_commands_update", availableCommands: (o.commands ?? AGY_COMMANDS.ours).map((name) => ({ name })) });
    const say = (text: string) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
    srv.handlers.set("initialize", () => ({ protocolVersion: 1, agentInfo: { name: "agy", version: "1.6.0" } }));
    srv.handlers.set("session/new", () => (checking || (seen.resumed.push(undefined), (n = 0)), offer(), { sessionId: id }));
    srv.handlers.set("session/load", (p) => {
      seen.resumed.push(p.sessionId as string);
      if (!existsSync(kept)) throw new Error(`Session not found: ${String(p.sessionId)}`);
      offer();
      return {};
    });
    srv.handlers.set("session/set_config_option", (p) => (seen.options.push(p), {}));
    let finish: (r: Record<string, unknown>) => void = () => {};
    let reasons: ((text: string) => void) | undefined;
    const ask = async (name: string, kind: string, rawInput: Record<string, unknown>, during?: () => Promise<unknown>): Promise<string | null> => {
      const call = { toolCallId: `call-${Math.random()}`, name, kind, rawInput };
      update({ sessionUpdate: "tool_call", ...call, status: "pending" });
      const { result } = (await srv.request("session/request_permission", { sessionId: id, toolCall: call, options: [{ optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }] })) as { result: { outcome: { optionId?: string } } };
      if (result.outcome.optionId !== "yes") {
        update({ sessionUpdate: "tool_call_update", ...call, status: "failed" });
        const told = new Promise<string>((r) => (reasons = r));
        finish({ stopReason: "end_turn" });
        return told;
      }
      await during?.();
      update({ sessionUpdate: "tool_call_update", ...call, status: "completed" });
      return null;
    };
    srv.handlers.set("session/cancel", () => finish({ stopReason: "cancelled" }));
    srv.handlers.set("session/prompt", (p) => {
      const text = (p.prompt as Array<{ text: string }>)[0]!.text;
      const over = new Promise<Record<string, unknown>>((r) => (finish = r));
      if (reasons) {
        const tell = reasons;
        reasons = undefined;
        tell(text);
        return over;
      }
      if (checking) {
        const look = async (tool: string, input: Record<string, unknown>) => void (await ask(tool, tool === "read_file" ? "read" : "other", input));
        void (o.check?.(cwd, look) ?? look("read_file", { Path: path.join(cwd, "README.md") }).then(() => look("manage_task", { Action: "list" }))).then((words) => (say(words || "OK"), finish({ stopReason: "end_turn" })));
        return over;
      }
      sent.push(text);
      mkdirSync(path.dirname(kept), { recursive: true });
      writeFileSync(kept, "x");
      const write = (name: string, body: string) => {
        mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
        writeFileSync(path.join(cwd, name), body);
      };
      const tool: AiTurn["tool"] = (name, input, during) => (name === "Bash" ? ask("run_command", "execute", { CommandLine: input.command, WaitMsBeforeAsync: 500 }, during) : name === "Write" ? ask("write_file", "edit", { Path: input.file_path, Content: "x" }, during) : ask(name, "other", input, during));
      void Promise.resolve(script[Math.min(n++, script.length - 1)]!({ text, repo: cwd, write, tool })).then((said) => {
        const end = typeof said === "string" ? { says: said } : (said as { says?: string; silent?: string; /** A command keeps the turn open. */ open?: true });
        if (end.silent) {
          mkdirSync(path.join(folder, "log"), { recursive: true });
          let tries = 0;
          const timer = setInterval(() => writeFileSync(path.join(folder, "log", "acp-server-20261225-1.log"), `${end.silent!.replace("N", String(++tries))}\n`, { flag: "a" }), 150);
          return void over.then(() => clearInterval(timer));
        }
        say(end.says ?? "");
        if (end.open) return;
        finish({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5 } });
      });
      return over;
    });
    return { ...srv.proc(), on: srv.proc().on, kill: () => void child.stdin?.end() } as RpcProcess;
  };
  return { talk: { talkTo, pollMs: o.lookEvery ?? 300 }, sent, seen };
}

// ---- jobs ------------------------------------------------------------------------------------

/** A `verify.yaml` with one command for every file; it runs in PowerShell. */
export const VERIFY = (run: string) => `rules:\n  - when: ["**"]\n    run: ${JSON.stringify(run)}\n`;
export const NODE = `& '${process.execPath}'`;

/** A project, a fake sandbox and as many cores (`make`) as a test needs, one after the other on the same data. */
export function world(o: { files?: Record<string, string>; verify?: string } = {}) {
  const f = fakeSandbox();
  const root = repoWith({ "a.txt": "one\n", ...(o.verify !== undefined ? { ".silence/verify.yaml": VERIFY(o.verify) } : {}), ...o.files });
  const home = path.join(f.base, "home");
  mkdirSync(home);
  writeFileSync(path.join(home, "profile.md"), "Commit in English.");
  writeFileSync(path.join(f.root, "claude.mjs"), IDLE_CLAUDE);
  const claudeExe = path.join(f.base, "claude.exe");
  writeFileSync(claudeExe, "x");
  writeFileSync(path.join(f.root, "codex.mjs"), IDLE_CODEX);
  writeFileSync(path.join(f.root, "agy.mjs"), IDLE_AGY);
  const codexPackage = path.join(f.base, "codex-win32-x64");
  mkdirSync(path.dirname(path.join(codexPackage, CODEX_BIN)), { recursive: true });
  writeFileSync(path.join(codexPackage, CODEX_BIN), "x");
  const core = (over: Partial<JobsOptions>) =>
    new Jobs({
      dataDir: f.dataDir,
      home,
      approvals: new RepoApprovals(f.dataDir),
      audit: new AuditLog(f.dataDir),
      claudeDir: path.join(f.base, "no-claude"),
      sandbox: { command: f.command, root: f.root, gitDir: f.gitDir, userDir: path.join(f.base, "user"), onStart: (file, args, cwd) => f.starts.push({ file, args, cwd }) },
      tools: { claude: claudeExe, codex: codexPackage, agy: claudeExe, pnpm: null },
      port: 0,
      ...over,
    });
  const make = (script: AiScript, over: Partial<JobsOptions> & { spawn?: boolean } = {}) => {
    const ai = fakeClaude(script, over);
    return { jobs: core({ queryFn: ai.queryFn, ...over }), ai };
  };
  /** The same with Codex, for orders of `codexOrder`; a job for Claude would start the real one, which is not there. */
  const makeCodex = (script: AiScript, over: Partial<JobsOptions> = {}) => {
    const ai = fakeCodex(script, path.join(f.root, "home"));
    return { jobs: core({ codexTalk: ai.talkTo, ...over }), ai };
  };
  /** The same with agy, for orders of `agyOrder`. */
  const makeAgy = (script: AiScript, over: Partial<JobsOptions> & Parameters<typeof fakeAgy>[2] = {}) => {
    const ai = fakeAgy(script, path.join(f.root, "home"), over);
    return { jobs: core({ ...over, agyTalk: ai.talk }), ai };
  };
  return { f, root, make, makeCodex, makeAgy, before: stateOf(root) };
}
export const order = (root: string, criteria = ["it works"]) => ({ workspace: root, goal: "Change a.txt\nto two", criteria });
export const codexOrder = (root: string, criteria?: string[]) => ({ ...order(root, criteria), cli: "codex" as const });

export const agyOrder = (root: string, criteria?: string[]) => ({ ...order(root, criteria), cli: "agy" as const });

/** Wait until the job is over. What went wrong in it is printed: an assertion on the record does not show it (T-324). */
export async function over(jobs: Jobs, id: string): Promise<JobRecord> {
  for (;;) {
    const { job, events } = await jobs.get(id);
    if (job.state !== "running") {
      const problems = events.filter((e) => e.kind === "problem").map((e) => e.text);
      if (job.state === "failed" || problems.length) console.warn(`job ${id}: ${[job.state, job.reason, job.detail, ...problems].filter(Boolean).join(" | ")}`);
      return job;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
}
export const until = async (what: () => boolean) => {
  while (!what()) await new Promise((r) => setTimeout(r, 20));
};
export const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(JobRefused);
  return (e as JobRefused).problems.map((x) => x.code);
};

// ---- GitHub ----------------------------------------------------------------------------------

export interface FakeGitHub {
  repo: Record<string, unknown>;
  pulls: Array<{ number: number; draft: boolean; title: string; body: string; base: { ref: string }; head: { ref: string } }>;
  calls: Array<{ method: string; path: string; body?: Record<string, unknown>; cwd: string }>;
}

/** The bare repository for each first commit, made once like `firstCommits`. */
const firstPushes = new Map<string, string>();

/** `origin` of a project: a bare repository on this PC that counts as `acme/shop` on GitHub, and a `gh` that knows it. */
export function fakeGitHub(root: string) {
  const base = mkdtempSync(path.join(os.tmpdir(), "job-gh-"));
  const bare = path.join(base, "shop.git");
  const main = readFileSync(path.join(root, ".git", "refs", "heads", "main"), "utf8");
  const made = firstPushes.get(main);
  if (made) {
    cpSync(made, bare, { recursive: true });
    appendFileSync(path.join(root, ".git", "config"), `[remote "origin"]\n\turl = ${bare.replaceAll("\\", "\\\\")}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
    mkdirSync(path.join(root, ".git", "refs", "remotes", "origin"), { recursive: true });
    writeFileSync(path.join(root, ".git", "refs", "remotes", "origin", "main"), main);
  } else {
    git(base, "init", "-q", "--bare", "-b", "main", bare);
    git(root, "remote", "add", "origin", bare);
    git(root, "push", "-q", "origin", "main");
    const kept = path.join(mkdtempSync(path.join(os.tmpdir(), "job-first-")), "shop.git");
    cpSync(bare, kept, { recursive: true });
    firstPushes.set(main, kept);
  }
  const file = path.join(base, "gh.json");
  const start: Omit<FakeGitHub, "calls"> = { repo: { full_name: "acme/shop", default_branch: "main", private: true, archived: false, permissions: { push: true } }, pulls: [] };
  writeFileSync(file, JSON.stringify({ ...start, bare }));
  const calls = `${file}.calls`;
  const kept = () => JSON.parse(readFileSync(file, "utf8")) as Omit<FakeGitHub, "calls">;
  const state = (): FakeGitHub => ({ ...kept(), calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l) as FakeGitHub["calls"][number]) : [] });
  return {
    bare,
    state,
    /** Change how it behaves (`fakeGh.testkit.mjs`). */
    set: (more: Record<string, unknown>) => writeFileSync(file, JSON.stringify({ ...kept(), ...more })),
    /** Branches on it, with their commits. */
    heads: () => Object.fromEntries(git(bare, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string])),
    /** `core.jobs` with it. */
    options: { gh: [process.execPath, fileURLToPath(new URL("./fakeGh.testkit.mjs", import.meta.url)), file], repoOf: (url: string) => (path.resolve(url) === path.resolve(bare) ? "acme/shop" : null) },
  };
}
