// Scripted stand-in for the Claude CLI, for Studio end-to-end tests (T-151). Studio's core uses it
// only when started with SILENCE_E2E_FAKE_AI=1 (host/utility.ts); it never calls a model.
// Each user message picks a script by keyword:
//   "slow" → starts `echo slow` (auto-allowed) and keeps running until the turn is stopped;
//   "race" → like "slow", then after Stop makes one more tool call (the T-112 path): a correct core
//            ends the turn there, a broken one makes the fake say "Fake reply: the command was blocked.";
//   "later" → says "Waiting a moment.", pauses 3 s, then "Fake reply after a pause." (a chat that finishes while another is open, T-231);
//   "ask"  → asks to run `npm install left-pad` (needs approval), then reports allow or deny; "ask-soon" waits 4 s before (T-379.5);
//   "cli-crash" → asks the same, then dies 3 s later without waiting for the answer (T-107);
//   "question" → AskUserQuestion "Which color?" with Red / "Blue (Recommended)" (T-171), then says
//            "Fake reply: you picked <answer>." (or "Fake reply: skipped.");
//   "propose" → hands in a two-step plan (`ExitPlanMode`, T-214), then says "Fake reply: plan handed in.";
//   "locked-file" → writes `.claude/settings.local.json` (hard block, T-218), then says
//            "Fake reply: I may not edit that file." (or "Fake reply: edited." if it was allowed);
//   "edit-files" → edits README.md, then creates `new-note.md` (T-219; both ask in Manual mode), then says
//            "Fake reply: README.md edited, new-note.md not created." (what each call got);
//   "make-files" → really writes a plan with its tool, then a page, a table, a picture and 12 code files as a command would
//            (T-351.2), and reports four MCP servers from then on; says "Fake reply: files made.";
//   "dev-server" → starts three commands in the background (T-351.3): a server that goes on until it is stopped, one that
//            ends well and one that fails, both 1 s after the turn; says "Fake reply: three commands started.";
//   "edit-blind" → edits `app/[id]/page.tsx` with text the file does not hold, so the card has no preview,
//            like a Codex or agy edit (T-276);
//   "chat-file" → reads and then writes this chat's own folder (`chat.jsonl`), then reads another chat's folder
//            (T-226); says "Fake reply: own chat read, writing it refused, another chat refused." (what each call got);
//   "signed-out" → fails as not signed in, again and again in the process that said it first (it keeps the old
//            login); a new process says "Fake reply: signed in now." (T-253);
//   "limit-20" → the usage limit is reached and resets in 20 s (T-415.1);
//   "rate-limited" / "overloaded" / "no-network" → that API error ends the turn ("overloaded" after 2 s) (T-253, T-305);
//   "bad-request" → the API refuses the request (400), which ends the turn (T-307);
//   "retry-net" / "retry-busy" → Claude tries its API again, 3 times in 2 s: no connection, or overloaded (T-306). The
//            first then waits for "Stop"; the second gets through 3 s later and says "Fake reply: back again.";
//   "start-hangs" / "start-lags" → replies as to anything else, and the next process of it never starts, or only after 3 s
//            (a rewind or a fork starts one, T-381; `SILENCE_E2E_CUT_MS` = how long the core waits for it);
//   "shared-tool" → calls `echo` of the first shared MCP server it was given, with the message as `text` (T-379.5); says
//            "Fake reply: the server said <answer>.", "Fake reply: the call was refused." or "Fake reply: no shared server.";
//   "offer-replies" → says "The cart is fixed.", offers `FAKE_REPLIES` with `suggest_replies` as Claude does, and asks (T-390);
//   "give-commands" → an answer with the commands of `FAKE_COMMANDS`, each in a block of its own (T-394);
//   "hand-over <kind> <kind>" → gives each to an AI of its own with `delegate`, at once (T-372.7), and says "Fake reply: <n> answers, <n> stopped.".
//            A child "reads" (says something, reads README.md, goes on until it is stopped), "ends" (the same, done after 4 s) or
//            "asks" (needs approval to read a secret file, then is done);
//   the message of "Ask the AI to fix it" (T-372.6) → really merges the base branch into the chat's worktree, keeps both sides of
//            README.md and commits; says "Fake reply: conflict resolved.";
//   anything else → replies "Fake reply: <message>".
// T-228: a call soft-stopped because an Auto chat moves to a worktree first ends the turn ("Moving to its
// own worktree first."); the core's "go on" message (`<silence-continue>`) then runs the same script again.
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { Options, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { defaultLoginSpawn, type LoginSpawn } from "../accounts/login.js";
import { AGY_ACCOUNT_FILE, AGY_PLAIN_TOKEN_FILE, AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { ClaudeBackend, type QueryFn } from "../backends/claude/index.js";
import { type Backend, VerifyNeeded } from "../backends/types.js";
import { AGY_FILES } from "../repoConfig/agy.js";
import { SETTINGS_FILES } from "../repoConfig/review.js";
import type { CoreOptions } from "../core.js";

type Msg = Record<string, unknown>;
type HookOut = { continue?: boolean; hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };

/** "offer-replies": what stands on the buttons. */
export const FAKE_REPLIES = ["Refuse it, keep the cart", "Drop the code", "Show me first what both would look like in the checkout"];
/** "give-commands": what the user is told to run. */
export const FAKE_COMMANDS = ["git status --short", "git show no-such-commit", "node ask.js", "git reset --hard", "rm -rf /no-such-folder-5ilence", "git switch -c <name>"];
const SESSION = "fake-session";
/** The script to run again after a split (T-228); one slot: e2e tests run one such turn at a time. */
let replay: string | null = null;
/** "signed-out": the process (its input) that holds the old login. */
let oldLogin: unknown = null;
/** "start-hangs", "start-lags": what the next process waits for, once. */
let nextStart: (() => Promise<void>) | null = null;
/** "make-files": the MCP servers it says it has from then on. */
let servers: Msg[] = [];
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** "cli-crash" (not "crash": the core-exit e2e sends "after crash"): how long the approval card stays on screen before the fake CLI dies. */
const CRASH_AFTER_MS = 3000;
/**
 * "cli-crash": how long the first ask may take to come back with the worktree soft stop (T-228) before the fake takes
 * the card for pending. Too short (500 ms) and a busy machine answered late: the fake started its death timer with no
 * card on screen, and the e2e test never saw the card (T-230).
 */
const SPLIT_ANSWER_MS = 4000;
const textOf = (m: SDKUserMessage): string => {
  const c = (m.message as { content?: unknown }).content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((b) => (b && typeof b === "object" && (b as Msg).type === "text" ? String((b as Msg).text ?? "") : "")).join("");
};

/** What the fake says fills its context, as Claude's `/context` does (T-343). */
const FAKE_CONTEXT = {
  categories: [
    { id: "system_prompt", name: "System prompt", tokens: 3600, color: "", kind: "used" },
    { id: "system_tools", name: "System tools", tokens: 13_200, color: "", kind: "used" },
    { id: "memory_files", name: "Memory files", tokens: 8600, color: "", kind: "used" },
    { id: "skills", name: "Skills", tokens: 6500, color: "", kind: "used" },
    { id: "messages", name: "Messages", tokens: 176_000, color: "", kind: "used" },
    { id: "mcp_tools_deferred", name: "MCP tools (deferred)", tokens: 106_700, color: "", kind: "deferred" },
    { id: "autocompact_buffer", name: "Autocompact buffer", tokens: 33_000, color: "", kind: "buffer" },
    { id: "free_space", name: "Free space", tokens: 159_100, color: "", kind: "free" },
  ],
  totalTokens: 207_900,
  maxTokens: 400_000,
  rawMaxTokens: 400_000,
  model: "fake",
  memoryFiles: [{ path: "D:/ws/AGENTS.md", type: "Project", tokens: 5600 }, { path: "D:/ws/CLAUDE.md", type: "Project", tokens: 3000 }],
  mcpTools: [{ name: "open", serverName: "browser", tokens: 106_700, isLoaded: false }],
  agents: [],
};

const FAKE_COMPACTED = {
  ...FAKE_CONTEXT,
  categories: FAKE_CONTEXT.categories.map((c) => (c.id === "messages" ? { ...c, tokens: 6000 } : c.id === "free_space" ? { ...c, tokens: 329_100 } : c)),
  totalTokens: 37_900,
};

/** An answer with the word "cached" says what Claude sent and keeps for an hour (T-387). */
const FAKE_CACHED = { input_tokens: 4, cache_read_input_tokens: 200_000, cache_creation_input_tokens: 8000, cache_creation: { ephemeral_1h_input_tokens: 8000, ephemeral_5m_input_tokens: 0 } };

export const fakeClaudeQuery: QueryFn = ({ prompt, options }) => {
  const input = prompt[Symbol.asyncIterator]();
  // Stop can arrive before the slow command starts waiting (the hook is still returning): remember it.
  let stopTurn: (() => void) | null = null;
  let stopped = false;
  let compacted = false;
  let turns = 0;
  let calls = 0;
  /** "dev-server": what runs in the background, and what the fake says about it between turns. */
  let tasks: Msg[] = [];
  const later: Msg[] = [];
  let wake: () => void = () => {};
  const endTask = (id: string, status: string) => {
    if (!tasks.some((t) => t.task_id === id)) return;
    tasks = tasks.filter((t) => t.task_id !== id);
    later.push({ type: "system", subtype: "task_notification", task_id: id, status }, { type: "system", subtype: "background_tasks_changed", tasks });
    wake();
  };

  let mcp = { ...options.mcpServers } as Record<string, { type?: string; instance?: unknown }>;
  /** The way into an in-process server, made once as Claude does. */
  const ways = new Map<unknown, (method: string, params: Msg) => Promise<Msg>>();
  const wayTo = async (instance: unknown) => {
    const have = ways.get(instance);
    if (have) return have;
    const waiting = new Map<number, (m: Msg) => void>();
    const t: { onmessage?: (m: Msg) => void; start(): Promise<void>; send(m: Msg): Promise<void> } = { start: async () => {}, send: async (m) => waiting.get(m.id as number)?.((m.result ?? {}) as Msg) };
    await (instance as { connect(t: unknown): Promise<void> }).connect(t);
    let n = 0;
    const way = (method: string, params: Msg) => new Promise<Msg>((r) => (waiting.set(++n, r), t.onmessage?.({ jsonrpc: "2.0", id: n, method, params })));
    ways.set(instance, way);
    return way;
  };

  const hook = async (tool_name: string, tool_input: Msg, mcp_server?: Msg): Promise<{ id: string; out: HookOut }> => {
    const id = `fake-tool-${++calls}`;
    const matcher = (options as Options).hooks?.PreToolUse?.[0];
    const out = (await matcher!.hooks[0]!(
      { hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: id, session_id: SESSION, transcript_path: "", cwd: options.cwd ?? "", ...(mcp_server ? { mcp_server } : {}) } as never,
      id,
      { signal: new AbortController().signal },
    )) as HookOut;
    return { id, out };
  };
  const say = (t: string, id: string): Msg[] => [
    { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } },
    { type: "assistant", parent_tool_use_id: null, message: { id, content: [{ type: "text", text: t }], ...(/\bcached\b/.test(t) ? { model: "claude-opus-5-6", usage: FAKE_CACHED } : {}) } },
  ];
  const toolResult = (id: string, content: string, isError = false): Msg => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] },
  });
  const result = (stopReason: string): Msg => ({
    type: "result",
    subtype: "success",
    usage: { input_tokens: 1, output_tokens: 1 },
    total_cost_usd: 0,
    duration_ms: 5,
    stop_reason: stopReason,
  });
  const denied = (out: HookOut) => out.hookSpecificOutput?.permissionDecision === "deny";
  /** The core stopped the call softly: the chat moves to its own worktree first (T-228). */
  const splitStop = (out: HookOut) => denied(out) && /^Not yet: this chat moves/.test(out.hookSpecificOutput?.permissionDecisionReason ?? "");
  async function* moveFirst(text: string, id: string, out: HookOut, n: number): AsyncGenerator<Msg> {
    replay = text;
    yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "denied", true);
    yield* say("Moving to its own worktree first.", `fake-msg-${n}-split`);
    yield result("end_turn");
  }

  async function* turn(text: string): AsyncGenerator<Msg> {
    const n = turns;
    const race = /\brace\b/i.test(text);
    if (race || /\bslow\b/i.test(text)) {
      yield* say("Running a slow command.", `fake-msg-${n}-a`);
      const { id, out } = await hook("Bash", { command: "echo slow" });
      if (out.continue === false) return yield result("tool_use");
      if (denied(out)) {
        yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "denied", true);
        return yield result("end_turn");
      }
      if (!stopped) await new Promise<void>((resolve) => (stopTurn = resolve));
      stopTurn = null;
      yield toolResult(id, "Interrupted by user", true);
      if (race) {
        // T-112: one more tool call reaches the hook after Stop. The core must answer "deny and stop
        // the turn" (`continue: false`); if that is lost, the fake talks on like Claude did.
        const next = await hook("Bash", { command: "echo after-stop" });
        if (next.out.continue === false) return yield result("tool_use");
        yield toolResult(next.id, next.out.hookSpecificOutput?.permissionDecisionReason ?? "denied", denied(next.out));
        yield* say("Fake reply: the command was blocked.", `fake-msg-${n}-b`);
      }
      return yield result("end_turn");
    }
    const apiError = async function* (error: string, words: string, fields: Msg = {}): AsyncGenerator<Msg> {
      yield { type: "assistant", parent_tool_use_id: null, error, message: { id: `fake-msg-${n}-a`, content: [{ type: "text", text: words }] } };
      // Claude's shape: a success that says `is_error`.
      yield { ...result("stop_sequence"), is_error: true, terminal_reason: "api_error", api_error_status: null, ...fields };
    };
    const child = /\bchild-(reads|ends|asks)\b/.exec(text)?.[1];
    if (child) {
      yield* say("Looking at the change.", `fake-msg-${n}-a`);
      const { id, out } = await hook("Read", { file_path: child === "asks" ? path.join(homedir(), ".ssh", "config") : path.join(options.cwd ?? "", "README.md") });
      yield { type: "assistant", parent_tool_use_id: null, message: { id: `fake-msg-${n}-b`, content: [{ type: "tool_use", id, name: "Read", input: { file_path: "README.md" } }] } };
      if (out.continue === false) return yield result("tool_use");
      yield toolResult(id, "# e2e", denied(out));
      if (child !== "asks" && !stopped) await new Promise<void>((r) => ((stopTurn = r), child === "ends" && setTimeout(r, 4000)));
      stopTurn = null;
      if (!stopped) yield* say("No bugs found.", `fake-msg-${n}-c`);
      return yield result("end_turn");
    }
    const kinds = /\bhand-over ([a-z ]+)/i.exec(text)?.[1]?.trim().split(/ +/);
    if (kinds) {
      const got = await Promise.all(
        kinds.map(async (kind) => {
          const args = { goal: `Review the login fix (child-${kind})`, asked: "user" };
          const { out } = await hook("mcp__silence__delegate", args, { name: "silence", source: "sdk" });
          return denied(out) ? "" : String(((await (await wayTo(mcp.silence!.instance))("tools/call", { name: "delegate", arguments: args })).content as Msg[] | undefined)?.[0]?.text);
        }),
      );
      yield* say(`Fake reply: ${got.filter((x) => x.includes("No bugs found.")).length} answers, ${got.filter((x) => x.startsWith("The user stopped this AI")).length} stopped.`, `fake-msg-${n}-a`);
      return yield result("end_turn");
    }
    const start = /\bstart-(hangs|lags)\b/i.exec(text)?.[1]?.toLowerCase();
    if (start) nextStart = () => new Promise((r) => start === "lags" && setTimeout(r, 3000));
    if (/\bsigned-out\b/i.test(text)) {
      oldLogin ??= input;
      if (oldLogin === input) return yield* apiError("authentication_failed", "Please run /login");
      yield* say("Fake reply: signed in now.", `fake-msg-${n}-a`);
      return yield result("end_turn");
    }
    const limit = /^limit-(\d+)\b/.exec(text)?.[1];
    if (limit) {
      yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.ceil(Date.now() / 1000) + Number(limit), utilization: 1 } };
      return yield* apiError("rate_limit", "You've hit your limit");
    }
    if (/\brate-limited\b/i.test(text)) return yield* apiError("rate_limit", "API Error: 429");
    if (/\boverloaded\b/i.test(text)) {
      await new Promise((r) => setTimeout(r, 2000)); // time to type the next message
      return yield* apiError("server_error", "API Error: 529 Overloaded", { api_error_status: 529, api_error_type: "overloaded_error" });
    }
    const retry = /\bretry-(net|busy)\b/i.exec(text)?.[1]?.toLowerCase();
    if (retry) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        yield { type: "system", subtype: "api_retry", attempt, max_retries: 10, retry_delay_ms: 1000, ...(retry === "net" ? { error_status: null, error: "unknown" } : { error_status: 529, error: "overloaded" }) };
        if (attempt < 3) await new Promise((r) => setTimeout(r, 1000));
      }
      if (retry === "net") {
        if (!stopped) await new Promise<void>((resolve) => (stopTurn = resolve));
        stopTurn = null;
        return yield { ...result("end_turn"), subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_streaming" };
      }
      await new Promise((r) => setTimeout(r, 3000));
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: {} } };
      yield* say("Fake reply: back again.", `fake-msg-${n}-a`);
      return yield result("end_turn");
    }
    const fix = /^Merging this chat's branch \S+ into (\S+) runs into conflicts/.exec(text);
    if (fix) {
      const cwd = options.cwd ?? "";
      try {
        execFileSync("git", ["merge", fix[1]!], { cwd, stdio: "ignore" });
      } catch {
        // the conflict it is asked about
      }
      const file = path.join(cwd, "README.md");
      writeFileSync(file, readFileSync(file, "utf8").replace(/^(<<<<<<<|=======|>>>>>>>).*\r?\n/gm, ""));
      execFileSync("git", ["commit", "-q", "-am", "Merge the base branch"], { cwd, stdio: "ignore" });
      yield* say("Fake reply: conflict resolved.", `fake-msg-${n}-a`);
      return yield result("end_turn");
    }
    if (/\bbad-request\b/i.test(text)) return yield* apiError("unknown", "API Error: 400 messages: something is wrong", { api_error_status: 400, api_error_type: "invalid_request_error" });
    if (/\bno-network\b/i.test(text)) return yield* apiError("server_error", "API Error: Connection dropped (ECONNRESET)", { api_error: "connection_failed" });
    if (/\blater\b/i.test(text)) {
      yield* say("Waiting a moment.", `fake-msg-${n}-a`);
      await new Promise((r) => setTimeout(r, 3000));
      yield* say("Fake reply after a pause.", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bcli-crash\b/i.test(text)) {
      // T-107: the CLI dies while its approval card waits; the answer is never awaited.
      // A read first: the core answers tool calls only once the turn's undo point is taken (T-163), so
      // the crash timer starts when the card can show, not while git is still busy.
      await hook("Read", { file_path: "README.md" });
      const asked = hook("Bash", { command: "npm install left-pad" });
      asked.catch(() => {});
      // An Auto chat in the main checkout answers at once with a soft stop (T-228): move first, ask again there.
      const early = await Promise.race([asked.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), SPLIT_ANSWER_MS))]);
      if (early && splitStop(early.out)) return yield* moveFirst(text, early.id, early.out, n);
      await new Promise((r) => setTimeout(r, CRASH_AFTER_MS));
      throw new Error("Claude Code process exited with code 1");
    }
    if (/\bquestion\b/i.test(text)) {
      // T-171: Claude marks the option it recommends with a "(Recommended)" label suffix.
      const questions = [{ question: "Which color?", header: "Color", options: [{ label: "Red", description: "" }, { label: "Blue (Recommended)", description: "cool" }], multiSelect: false }];
      const { id, out } = await hook("AskUserQuestion", { questions });
      if (out.continue === false) return yield result("tool_use");
      if (denied(out)) {
        yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "denied", true);
        yield* say("Fake reply: skipped.", `fake-msg-${n}-b`);
      } else {
        const answers = (out.hookSpecificOutput as { updatedInput?: { answers?: Record<string, string> } } | undefined)?.updatedInput?.answers ?? {};
        yield toolResult(id, "answered");
        yield* say(`Fake reply: you picked ${answers["Which color?"] ?? "nothing"}.`, `fake-msg-${n}-b`);
      }
      return yield result("end_turn");
    }
    if (/\bpropose\b/i.test(text)) {
      const { id, out } = await hook("ExitPlanMode", { plan: "1. Edit a.txt\n2. Run the tests" });
      if (out.continue === false) return yield result("tool_use");
      yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "ok", denied(out));
      yield* say("Fake reply: plan handed in.", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\blocked-file\b/i.test(text)) {
      // T-218: a write the core refuses outright (permission rules file, hard block).
      const { id, out } = await hook("Write", { file_path: ".claude/settings.local.json", content: "{}" });
      if (out.continue === false) return yield result("tool_use");
      yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "written", denied(out));
      yield* say(denied(out) ? "Fake reply: I may not edit that file." : "Fake reply: edited.", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bedit-files\b/i.test(text)) {
      // T-219: a card for a file that exists, then one for a file that does not. Nothing is really written.
      const got: string[] = [];
      for (const [tool, name, args] of [["Edit", "README.md", { old_string: "# e2e", new_string: "# edited" }], ["Write", "new-note.md", { content: "note\n" }]] as const) {
        const { id, out } = await hook(tool, { file_path: path.join(options.cwd ?? "", name), ...args });
        if (out.continue === false) return yield result("tool_use");
        if (splitStop(out)) return yield* moveFirst(text, id, out, n);
        got.push(`${name} ${denied(out) ? "not " : ""}${tool === "Edit" ? "edited" : "created"}`);
        yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "ok", denied(out));
      }
      yield* say(`Fake reply: ${got.join(", ")}.`, `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bmake-files\b/i.test(text)) {
      const at = (name: string) => path.join(options.cwd ?? "", name);
      const put = (name: string, data: string | Buffer) => {
        mkdirSync(path.dirname(at(name)), { recursive: true });
        writeFileSync(at(name), data);
      };
      const plan = "docs/a release plan whose name is too long for the column.md";
      const { id, out } = await hook("Write", { file_path: at(plan), content: "# Plan\n" });
      if (out.continue === false) return yield result("tool_use");
      if (splitStop(out)) return yield* moveFirst(text, id, out, n);
      yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "ok", denied(out));
      if (!denied(out)) {
        put(plan, "# Plan\n");
        put("report.html", "<h1>Report</h1>\n");
        put("data/prices.csv", "name,price\npen,2\n");
        put("chart.png", Buffer.from(PIXEL, "base64"));
        for (let i = 1; i <= 12; i++) put(`src/part${i}.ts`, "export {};\n");
      }
      servers = [{ name: "silence", status: "connected", source: "sdk" }, { name: "claude.ai Calendar with a name that is too long", status: "connected" }, { name: "docs", status: "connected" }, { name: "mail", status: "needs-auth" }, { name: "database", status: "failed" }];
      yield* say("Fake reply: files made.", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bdev-server\b/i.test(text)) {
      for (const [task_id, description, command] of [["bg-1", "Start the dev server with a description that is too long for the column", "echo server"], ["bg-2", "Run the tests", "echo tests"], ["bg-3", "Build", "echo build"]] as const) {
        const { id, out } = await hook("Bash", { command, description, run_in_background: true });
        if (out.continue === false) return yield result("tool_use");
        tasks = [...tasks, { task_id, task_type: "local_bash", description, start_time: Date.now() }];
        yield { type: "system", subtype: "background_tasks_changed", tasks };
        yield { type: "system", subtype: "task_started", task_id, tool_use_id: id, description, task_type: "local_bash", is_backgrounded: true };
        yield toolResult(id, `Command running in background with ID: ${task_id}`);
      }
      setTimeout(() => (endTask("bg-2", "completed"), endTask("bg-3", "failed")), 1000);
      yield* say("Fake reply: three commands started.", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bedit-blind\b/i.test(text)) {
      const { id, out } = await hook("Edit", { file_path: path.join(options.cwd ?? "", "app", "[id]", "page.tsx"), old_string: "not in the file", new_string: "x" });
      if (out.continue === false) return yield result("tool_use");
      if (splitStop(out)) return yield* moveFirst(text, id, out, n);
      yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "ok", denied(out));
      yield* say(denied(out) ? "Fake reply: page not edited." : "Fake reply: page edited.", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bchat-file\b/i.test(text)) {
      // T-226: the chat's own folder is open to reading and closed to writing; another chat's folder still asks.
      // Only meaningful in the e2e run, where SILENCE_CORE_DATA is this run's temp core data dir.
      const chats = path.join(process.env.SILENCE_CORE_DATA ?? "", "chats");
      const own = path.join(chats, readdirSync(chats)[0] ?? "none", "chat.jsonl");
      const other = path.join(chats, "other-chat", "chat.jsonl");
      const results: boolean[] = [];
      for (const [tool, input] of [["Read", { file_path: own }], ["Write", { file_path: own, content: "{}" }], ["Read", { file_path: other }]] as const) {
        const { id, out } = await hook(tool, input);
        if (out.continue === false) return yield result("tool_use");
        results.push(denied(out));
        yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "ok", denied(out));
      }
      const [ownRead, ownWrite, otherRead] = results.map((d) => (d ? "refused" : "read"));
      yield* say(`Fake reply: own chat ${ownRead}, writing it ${ownWrite === "refused" ? "refused" : "allowed"}, another chat ${otherRead}.`, `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bask\b/i.test(text)) {
      if (/\bask-soon\b/i.test(text)) await new Promise((r) => setTimeout(r, 4000));
      const { id, out } = await hook("Bash", { command: "npm install left-pad" });
      if (out.continue === false) return yield result("tool_use");
      if (splitStop(out)) return yield* moveFirst(text, id, out, n);
      if (denied(out)) {
        yield toolResult(id, out.hookSpecificOutput?.permissionDecisionReason ?? "denied", true);
        yield* say("Fake reply: not installed.", `fake-msg-${n}-b`);
      } else {
        yield toolResult(id, "added 1 package");
        yield* say("Fake reply: installed.", `fake-msg-${n}-b`);
      }
      return yield result("end_turn");
    }
    if (/\bshared-tool\b/i.test(text)) {
      const [name, server] = Object.entries(mcp).find(([k, v]) => v.type === "sdk" && k !== "silence") ?? [];
      const args = { text: text.trim() };
      const call = name ? await hook(`mcp__${name}__echo`, args, { name, source: "sdk" }) : undefined;
      if (call?.out.continue === false) return yield result("tool_use");
      if (call && splitStop(call.out)) return yield* moveFirst(text, call.id, call.out, n);
      let words = "no shared server";
      if (call && denied(call.out)) {
        yield toolResult(call.id, call.out.hookSpecificOutput?.permissionDecisionReason ?? "denied", true);
        words = "the call was refused";
      } else if (call) {
        const r = await (await wayTo(server!.instance))("tools/call", { name: "echo", arguments: args });
        const got = String((r.content as Msg[] | undefined)?.[0]?.text);
        yield toolResult(call.id, got, r.isError === true);
        words = `the server said ${got}`;
      }
      yield* say(`Fake reply: ${words}.`, `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\boffer-replies\b/i.test(text)) {
      yield* say("The cart is fixed.", `fake-msg-${n}-a`);
      const args = { replies: FAKE_REPLIES };
      const { id, out } = await hook("mcp__silence__suggest_replies", args, { name: "silence", source: "sdk" });
      if (out.continue === false) return yield result("tool_use");
      const r = denied(out) ? { isError: true } : await (await wayTo(mcp.silence!.instance))("tools/call", { name: "suggest_replies", arguments: args });
      yield toolResult(id, JSON.stringify(r), r.isError === true);
      yield* say("What should happen to a discount code that has expired?", `fake-msg-${n}-b`);
      return yield result("end_turn");
    }
    if (/\bgive-commands\b/i.test(text)) {
      yield* say(["Merged. To use it, run these:", ...FAKE_COMMANDS.map((c) => `\`\`\`powershell\n${c}\n\`\`\``)].join("\n\n"), `fake-msg-${n}-a`);
      return yield result("end_turn");
    }
    yield* say(`Fake reply: ${text.trim()}`, `fake-msg-${n}-a`);
    yield result("end_turn");
  }

  async function* run(): AsyncGenerator<Msg> {
    let asked = input.next();
    for (;;) {
      yield* later.splice(0);
      const next = await Promise.race([asked, new Promise<null>((r) => (wake = () => r(null)))]);
      if (!next) continue;
      if (next.done) return;
      asked = input.next();
      if (turns++ === 0) {
        yield { type: "system", subtype: "init", session_id: SESSION, model: "fake", tools: ["Bash"], claude_code_version: "fake", apiKeySource: "none" };
      }
      stopped = false;
      let text = textOf(next.value);
      if (text.startsWith("<silence-continue>") && replay !== null) {
        text = replay;
        replay = null;
      }
      if (text === "/compact") {
        // Long enough to see "Compacting…"; Stop closes this process (T-344).
        await new Promise((r) => setTimeout(r, 1500));
        compacted = true;
        yield { type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 207_900 } };
        yield result("end_turn");
        continue;
      }
      yield* turn(text);
    }
  }

  return Object.assign(run(), {
    interrupt: async () => {
      stopped = true;
      stopTurn?.();
    },
    close: () => {},
    setPermissionMode: async () => {},
    setModel: async () => {},
    applyFlagSettings: async () => {},
    mcpServerStatus: async () => [...servers, ...Object.keys(mcp).map((name) => ({ name, source: "sdk", status: "connected" }))],
    setMcpServers: async (s: typeof mcp) => ((mcp = s), { added: [], removed: [], errors: {} }),
    stopTask: async (id: string) => endTask(id, "stopped"),
    getContextUsage: async () => (compacted ? FAKE_COMPACTED : FAKE_CONTEXT),
    supportedModels: async () => [{ value: "fake", displayName: "Fake", description: "Scripted test model" }],
  }) as unknown as Query;
};

/** A second AI for chats that change AI (T-343): "Fake Codex reply." to everything, and a total for its context as Codex gives it. */
const fakeCodex: Backend = {
  info: { id: "codex", name: "Codex", version: "fake", capabilities: { interrupt: true, resume: true, fork: false, setMode: true, setModel: true, partialText: true, cost: "none", quotaEvents: false, decide: "callback", images: false, externalSessions: false, planTool: false }, repoConfig: SETTINGS_FILES },
  start: async (start, hooks) => {
    hooks.emit({ type: "ready", backendSessionId: start.resume?.backendSessionId ?? "fake-codex", model: "fake-codex", tools: [], backendVersion: "fake", auth: { source: "codex" } });
    return {
      send: async () => {
        hooks.emit({ type: "text.delta", text: "Fake Codex reply." });
        hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "Fake Codex reply." }], messageId: "m" });
        hooks.emit({ type: "context", used: 15_400, window: 258_400, input: 11_200, model: "fake-codex" });
        hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      },
      interrupt: async () => {},
      setMode: async () => {},
      setModel: async () => {},
      models: async () => [],
      close: async () => {},
    };
  },
};

/** An AI with a name no code knows (T-367.3): what it declares is all that Studio can go by. No pictures; a model to pick. */
const fakeDemo: Backend = {
  info: { id: "acp-demo", name: "Demo AI", version: "fake", capabilities: { ...fakeCodex.info.capabilities } },
  listModels: async () => [{ id: "demo-1", label: "Demo One" }],
  start: async (_start, hooks) => {
    hooks.emit({ type: "ready", backendSessionId: "fake-demo", model: "demo-1", tools: [], backendVersion: "fake", auth: { source: "none" } });
    return {
      send: async () => {
        hooks.emit({ type: "text.delta", text: "Demo reply." });
        hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text: "Demo reply." }], messageId: "m" });
        hooks.emit({ type: "turn.end", stop: "completed", durationMs: 1 });
      },
      interrupt: async () => {},
      setMode: async () => {},
      setModel: async () => {},
      models: async () => [{ id: "demo-1", label: "Demo One" }],
      close: async () => {},
    };
  },
};

/** agy whose account Google wants verified until the file of SILENCE_E2E_AGY is there (T-417). As the real one, a process keeps the login it read. */
const fakeAgy = (verified: string): Backend => ({
  info: { ...fakeCodex.info, id: "agy", name: "Antigravity", repoConfig: AGY_FILES },
  start: async (start, hooks) => {
    const ok = existsSync(verified);
    const chosen = path.join(process.env.SILENCE_CORE_DATA ?? "", "agy", AGY_ACCOUNT_FILE);
    const account = { email: "you@example.invalid", ...(process.env.SILENCE_CORE_DATA && existsSync(chosen) ? { saved: true as const } : {}) };
    const why = "Account verification is required for your personal Antigravity plan.";
    // As agy may: a turn fails the first time, then it does not even open the conversation.
    if (!ok && start.resume) throw new VerifyNeeded(why, account);
    hooks.emit({ type: "ready", backendSessionId: start.resume?.backendSessionId ?? "fake-agy", model: "fake-agy", tools: [], backendVersion: "fake", auth: { source: "agy" } });
    return {
      send: async () => {
        const text = "Fake Antigravity reply.";
        if (ok) {
          hooks.emit({ type: "text.delta", text });
          hooks.emit({ type: "message", role: "assistant", content: [{ type: "text", text }], messageId: "m" });
        } else hooks.emit({ type: "error", code: "verify_required", message: why, retryable: false, account });
        hooks.emit({ type: "turn.end", stop: ok ? "completed" : "error", durationMs: 1 });
      },
      interrupt: async () => {},
      setMode: async () => {},
      setModel: async () => {},
      models: async () => [],
      close: async () => {},
    };
  },
});

const FAKE_DEMAND = "Error: Account verification is required for your personal Antigravity plan. Verify your account to continue. (https://accounts.google.com/v3/signin/continue?plt=e2e-made-up-link)\n";
/** What the fake agy says to an account not verified yet. */
export const fakeAgySays = (verified: string) => (): string => (existsSync(verified) ? "" : FAKE_DEMAND);

/** Signing in to agy with that account (T-421, T-422), as the real ones: `agy login` refuses it until the file is there, agy's ACP mode saves it all the same; an email in the file = the one the user chose. */
export const fakeAgyLogin = (verified: string): LoginSpawn => (cli, env, old) => {
  if (cli !== "agy") return defaultLoginSpawn(cli, env, old);
  const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => (clearTimeout(answer), p.emit("exit", null)) });
  const answer = setTimeout(() => {
    const there = existsSync(verified);
    if (old && !there) {
      p.stderr.end(FAKE_DEMAND);
      p.stdout.end();
      return p.emit("exit", 1);
    }
    const who = there ? readFileSync(verified, "utf8").trim() : "";
    const file = path.join(env.USERPROFILE!, ".gemini", old ? AGY_TOKEN_FILE : AGY_PLAIN_TOKEN_FILE);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ token: { access_token: "e2e", refresh_token: "e2e" }, id_token_email: who.includes("@") ? who : "you@example.invalid" }));
    p.emit("exit", 0);
  }, 800);
  return p as never;
};

/** Core overrides for SILENCE_E2E_FAKE_AI=1 (SILENCE_E2E_NO_DEMO=1: the third AI was removed): fake AIs, and no reads or writes of real Claude sessions. */
class FakeClaude extends ClaudeBackend {
  override async start(...args: Parameters<ClaudeBackend["start"]>): ReturnType<ClaudeBackend["start"]> {
    const wait = nextStart;
    nextStart = null;
    await wait?.();
    return super.start(...args);
  }
}

export function fakeAiSessions(): NonNullable<CoreOptions["sessions"]> {
  return {
    backends: { claude: new FakeClaude({ queryFn: fakeClaudeQuery }), codex: fakeCodex, ...(process.env.SILENCE_E2E_AGY ? { agy: fakeAgy(process.env.SILENCE_E2E_AGY) } : {}), ...(process.env.SILENCE_E2E_NO_DEMO === "1" ? {} : { "acp-demo": fakeDemo }) },
    limitMarginMs: 1000,
    listExternal: async () => [],
    sessionInfo: async () => undefined,
    renameBackend: async () => {},
    deleteBackend: async () => {},
    archiveBackend: async () => {},
    externalMessages: async () => [],
    ...(process.env.SILENCE_E2E_CUT_MS ? { cutMs: Number(process.env.SILENCE_E2E_CUT_MS) } : {}),
  };
}
