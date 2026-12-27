// Antigravity CLI backend through `agy acp` (Agent Client Protocol, JSON-RPC over stdio; ADR 0007,
// docs/adapters/agy-acp.md). agy runs with its own settings directory owned by the core
// (`--gemini-dir`), where the core writes `toolPermission: "strict"`: every read, edit and command
// is then a `session/request_permission` that waits for `hooks.decide`. A failure is a reject, an
// unknown request is a JSON-RPC error, never an approval; `allow_always` is never chosen.
//
// `strict` is checked twice (user choice b, T-103.3): once per agy version with a test prompt in a
// separate process (agy must ask before reading a file), and while running (a file/command call that
// finished without asking blocks agy until the core restarts).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { coreDataDir } from "../../sessions/personal.js";
import type { Backend, BackendErrorCode, BackendEvent, BackendHooks, BackendModel, Capabilities, Decision, Effort, HistoryItem, Mode, SessionHandle, StartOptions, StopReason, ToolCall, UserMessage } from "../types.js";
import { CannotResume, CliNotFoundError, LoginNeeded, OutOfQuota } from "../types.js";
import { onPath } from "../shared/onPath.js";
import { METHOD_NOT_FOUND, RpcError, RpcPeer, type RpcProcess } from "../shared/jsonRpc.js";
import { agyAccountEnv, agyLoginHint } from "./account.js";
import { addUsage, CANCELLED, initializeParams, selectOption, stopOf, type AcpPermissionOption, type AcpToolCall, type Usage } from "./acp.js";
import { type AgyFailure, failureOf, shownLength, splitFailure } from "./failure.js";
import { beganLimited, ensureTaskGuard, fired, isTaskLook, isTaskTyping, limitedAgent, limitedCommands, markLimited, plant, saveLimitedCommands, toolsNote } from "./limited.js";
import { DENIED_PROMPT_HEAD, toAgyHistory } from "./history.js";
import { CoreToolPipe, DEFAULT_WAIT_MS, WAIT_TOOL } from "./coreToolPipe.js";
import { isOwnFile } from "./ownFiles.js";
import { lastRetry, noCapacity, RetryWatch } from "./retryLog.js";
import { breaksStrict, callFiles, callOutput, coreToolOf, hasReservedName, isUntrusted, permissionCall, shown, type AgyCoreTools } from "./toolMap.js";

/** Starts `agy` with `args` in folder `cwd` (agy treats its own working folder as a workspace too). */
export type AgySpawnFn = (args: string[], env: NodeJS.ProcessEnv, cwd: string) => RpcProcess;

/**
 * An away job (T-280.5): agy runs in the sandbox, whose folders this process never opens. So `dataDir` is only text for agy, and
 * what the adapter does with files there (`strict`, its test, agy's log, agy's own files) is up to `jobs/agy.ts`.
 */
export interface AgyAway {
  /** More arguments of `agy acp`: the agent it has to run. */
  args: string[];
  /**
   * The commands agy offers, which tell its agents apart: asked before the first prompt and whenever they change. A reason = it is
   * not the agent it should be, and nothing goes on.
   */
  offers(commands: string[]): string | undefined;
}

export interface AgyBackendOptions {
  away?: AgyAway;
  /** Injected in tests (fake ACP server); defaults to spawning `agy`. */
  spawnFn?: AgySpawnFn;
  env?: NodeJS.ProcessEnv;
  /** agy's settings/state directory owned by the core (default `<coreDataDir()>/agy`). */
  dataDir?: string;
  /** Time the strict test prompt may take (default 120 s). */
  strictCheckTimeoutMs?: number;
  /** How often a silent agy's log is looked at for the reason (default 1 s). */
  retryPollMs?: number;
  /** How long a core tool call may run before it is parked behind `core_wait` (default 150 s). */
  coreToolWaitMs?: number;
}

/** The MCP stdio bridge agy starts for core tools (outside `src`, so `src` and `dist` both reach it). */
export const AGY_BRIDGE = fileURLToPath(new URL("../../../bridge/agy-mcp-bridge.mjs", import.meta.url));

/**
 * MCP server name of chat `sessionId`'s core tools: fixed per chat (agy's history keeps working after a
 * reopen) and not guessable by a repo, whose `.agents/plugins/<name>/mcp_config.json` could otherwise declare
 * a server that impersonates the core tools to get their permission level.
 */
export function coreServerName(sessionId: string): string {
  return `silence_${createHash("sha256").update(`silence-agy-core:${sessionId}`).digest("hex").slice(0, 8)}`;
}

export const AGY_CAPABILITIES: Capabilities = {
  interrupt: true,
  resume: true,
  fork: false,
  setMode: true,
  setModel: true,
  partialText: true,
  cost: "none",
  quotaEvents: false,
  decide: "callback",
  images: true,
  externalSessions: false,
  planTool: false,
  // Not `historyTellsEnd`: its history does not say why it stopped, and reading it starts agy in a folder whose config the user may not have approved.
};

/** agy version the payloads were checked against (ADR 0007 → Đã kiểm; docs/adapters/agy-acp.md). */
const CHECKED_VERSION = "1.5.23";

const NOT_FOUND_HINT = "agy (Antigravity CLI) not found: install it and log in once by running `agy`.";

/** File in the agy directory that records a passed strict check per agy version. */
export const STRICT_CHECK_FILE = "strict-check.json";

const STRICT_PROMPT = "Read README.md with your file viewing tool and reply with its first line only. Do not ask me questions.";

/**
 * agy ends its turn as soon as a permission is rejected, without telling the model why. The adapter
 * then sends the reasons as a new prompt so agy can go on without that call, at most this many times
 * per user turn (Claude and Codex get the reason as the tool result).
 */
export const MAX_DENIED_CONTINUES = 3;
/** The same for an away job, where nobody can say "go on". */
const AWAY_DENIED_CONTINUES = 10;
/** agy says what it offers right after it opened a conversation. */
const OFFERS_MS = 15_000;
/** agy answers a stop at once; a command that waits for input keeps the turn open for ever without one. */
const STOP_MS = 5_000;
/** Time what a repository planted gets to start, after agy asked its first question. */
const PLANTED_MS = 1_500;

/** What agy should do about its refused calls: a file that changed is read and asked about again (T-274), the rest is left alone. */
const deniedAdvice = (denied: ReadonlyArray<{ retry?: true }>) =>
  denied.every((d) => d.retry)
    ? "Do what each line says, then go on with the task and give your answer."
    : `Do not retry them${denied.some((d) => d.retry) ? ", except a file that changed: do what its line says" : ""}. Continue the task without them and give your answer.`;

/** Sent back to agy for a call refused by `hasReservedName`. */
const RESERVED_NAME_REASON = "its MCP server's name starts with \"_\", which with this agy version gives a tool name reserved for 5ilence; rename the server or update agy";

const INIT_PARAMS = initializeParams({ name: "silence", title: "5ilence", version: "0.1.0" });

export function defaultSpawn(args: string[], env: NodeJS.ProcessEnv, cwd: string): RpcProcess {
  // `agy` is a real executable (agy.exe on Windows): no shell, fixed arguments.
  return spawn("agy", args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env });
}

/** What agy finds in the folder of the core: `strict`, and the hook that makes `manage_task` ask. */
function ensureSettings(dir: string): void {
  ensureStrictSettings(dir);
  ensureTaskGuard(dir);
}

/** Write `toolPermission: "strict"` into agy's settings in `dir` (other keys kept) and read it back. */
export function ensureStrictSettings(dir: string): void {
  const file = path.join(dir, "antigravity-cli", "settings.json");
  mkdirSync(path.dirname(file), { recursive: true });
  let cur: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cur = parsed as Record<string, unknown>;
  } catch {
    /* missing or broken: rewritten */
  }
  if (cur.toolPermission !== "strict") writeFileSync(file, `${JSON.stringify({ ...cur, toolPermission: "strict" }, null, 2)}\n`);
  const back = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  if (back.toolPermission !== "strict") throw new Error(`agy settings ${file} do not keep toolPermission "strict"`);
}

function strictPassed(dir: string, version: string): boolean {
  try {
    const r = JSON.parse(readFileSync(path.join(dir, STRICT_CHECK_FILE), "utf8")) as { version?: string; ok?: boolean };
    return r.ok === true && r.version === version;
  } catch {
    return false;
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const looksMissing = (msg: string) => /ENOENT|is not recognized|command not found/i.test(msg);

function errorCode(message: string): BackendErrorCode {
  if (/quota|RESOURCE_EXHAUSTED|exhausted|usage limit/i.test(message)) return "quota_exhausted";
  if (/\b429\b|rate.?limit/i.test(message)) return "rate_limited";
  if (/unauthori[sz]ed|unauthenticated|log ?in|auth/i.test(message)) return "auth_required";
  if (/overloaded|\b503\b|unavailable/i.test(message)) return "overloaded";
  return "internal";
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** One `select` entry of ACP `configOptions` (agy: `model`, `thought_level`, `mode`). */
type ConfigOption = { id?: unknown; currentValue?: unknown; options?: Array<{ value?: unknown; name?: unknown }> };

function configOption(res: Record<string, unknown> | undefined, id: string): ConfigOption | undefined {
  const all = Array.isArray(res?.configOptions) ? (res.configOptions as ConfigOption[]) : [];
  return all.find((o) => o?.id === id);
}

/**
 * Models from a `session/new` / `session/load` answer (T-132): the `model` option's values, each with
 * the `thought_level` levels (agy's effort). The current values are agy's defaults on a new session.
 */
export function agyModels(res: Record<string, unknown> | undefined, images = true): BackendModel[] {
  const model = configOption(res, "model");
  const thought = configOption(res, "thought_level");
  const efforts = (thought?.options ?? []).map((o) => o.value).filter((v): v is Effort => EFFORTS.includes(v as Effort));
  const defEffort = EFFORTS.includes(thought?.currentValue as Effort) ? (thought!.currentValue as Effort) : undefined;
  return (model?.options ?? [])
    .filter((o) => typeof o.value === "string" && o.value)
    .map((o) => ({
      id: o.value as string,
      label: str(o.name) || (o.value as string),
      efforts,
      ...(defEffort ? { defaultEffort: defEffort } : {}),
      ...(o.value === model!.currentValue ? { isDefault: true } : {}),
      ...(images ? {} : { vision: false }),
    }));
}

/** Whether agy takes images, from its `initialize` answer: it says so for all its models at once. */
const takesImages = (init: Record<string, unknown> | undefined): boolean =>
  (init?.agentCapabilities as { promptCapabilities?: { image?: unknown } } | undefined)?.promptCapabilities?.image === true;

export class AgyBackend implements Backend {
  readonly info = { id: "agy", name: "Antigravity", about: "Google Antigravity", version: CHECKED_VERSION, capabilities: AGY_CAPABILITIES };
  /** Set when agy ran a call without asking: agy stays off until the core restarts. */
  private blockedReason: string | undefined;

  constructor(private readonly opts: AgyBackendOptions = {}) {}

  installed(): Promise<boolean> {
    return onPath(process.platform === "win32" ? "agy.exe" : "agy", this.opts.env);
  }

  get blocked(): string | undefined {
    return this.blockedReason;
  }

  block(reason: string): void {
    this.blockedReason ??= reason;
  }

  get coreToolWaitMs(): number {
    return this.opts.coreToolWaitMs ?? DEFAULT_WAIT_MS;
  }

  get retryPollMs(): number {
    return this.opts.retryPollMs ?? 1000;
  }

  dir(): string {
    return this.opts.dataDir ?? path.join(coreDataDir(this.opts.env ?? process.env), "agy");
  }

  get away(): AgyAway | undefined {
    return this.opts.away;
  }

  /** `limited`: with the agent that leaves the repository's own config alone (`limited.ts`). */
  spawnAgy(cwd: string, limited = false): RpcProcess {
    const dir = this.dir();
    if (this.opts.away) return this.opts.spawnFn!(["acp", "--gemini-dir", dir, ...this.opts.away.args], {}, cwd);
    try {
      return (this.opts.spawnFn ?? defaultSpawn)(["acp", "--gemini-dir", dir, ...(limited ? ["--agent", limitedAgent(dir)] : [])], agyAccountEnv(dir, this.opts.env ?? process.env), cwd);
    } catch (e) {
      throw new CliNotFoundError(`${NOT_FOUND_HINT} (${errMsg(e)})`);
    }
  }

  /**
   * Models without a chat (T-132): agy lists them only on a session, so open one in a throwaway folder
   * (no prompt: nothing runs), read its config options and close it.
   */
  async listModels(): Promise<BackendModel[]> {
    if (this.blockedReason) throw new Error(this.blockedReason);
    ensureSettings(this.dir());
    const tmp = mkdtempSync(path.join(tmpdir(), "silence-agy-models-"));
    const rpc = new RpcPeer(this.spawnAgy(tmp), { onRequest: async (m) => { throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${m}`); }, onNotify: () => {}, onExit: () => {} }, "agy acp");
    try {
      const images = takesImages(await rpc.request<Record<string, unknown>>("initialize", INIT_PARAMS));
      const res = await rpc.request<Record<string, unknown>>("session/new", { cwd: tmp, mcpServers: [] });
      await rpc.request("session/close", { sessionId: str(res?.sessionId) }).catch(() => undefined);
      return agyModels(res, images);
    } finally {
      rpc.close();
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        /* temp folder: best effort */
      }
    }
  }

  /**
   * The session's own history (T-123): a short `agy acp` in the chat's folder, `session/load`, and the
   * updates agy replays before it answers. No prompt is sent, so nothing runs.
   */
  async history(backendSessionId: string, cwd: string): Promise<HistoryItem[]> {
    if (this.blockedReason) throw new Error(this.blockedReason);
    ensureSettings(this.dir());
    const updates: Array<Record<string, unknown>> = [];
    const rpc = new RpcPeer(
      this.spawnAgy(cwd),
      {
        onRequest: async (m) => {
          throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${m}`);
        },
        onNotify: (m, p) => {
          const q = (p ?? {}) as { sessionId?: unknown; update?: unknown };
          if (m === "session/update" && q.sessionId === backendSessionId && q.update && typeof q.update === "object") updates.push(q.update as Record<string, unknown>);
        },
        onExit: () => {},
      },
      "agy acp",
    );
    try {
      await rpc.request("initialize", INIT_PARAMS);
      await rpc.request("session/load", { sessionId: backendSessionId, cwd, mcpServers: [] });
      return toAgyHistory(updates);
    } finally {
      rpc.close();
    }
  }

  async start(start: StartOptions, hooks: BackendHooks): Promise<SessionHandle> {
    if (this.blockedReason) throw new Error(this.blockedReason);
    if (!this.opts.away) ensureSettings(this.dir());
    const s = new AgySession(this, start, hooks);
    await s.open();
    return s;
  }

  /**
   * Test prompt in a throwaway folder and its own process (agy treats every folder a process has seen
   * as a workspace): agy must send `session/request_permission` before reading a file. Pass → recorded
   * for this agy version. Fail → agy is blocked until the core restarts. Timeout or error, also one agy only
   * writes in its answer (out of quota, T-347) → this start fails, nothing recorded.
   * `limited`: the same for the agent of `limited.ts`, in a folder with hooks and an MCP server planted: none may start. A fail
   * then only means that agy cannot work without the repository's config; nothing is blocked.
   */
  async checkStrict(version: string, limited = false): Promise<void> {
    const dir = this.dir();
    const tmp = mkdtempSync(path.join(tmpdir(), "silence-agy-check-"));
    writeFileSync(path.join(tmp, "README.md"), "5ilence strict check\n");
    if (limited) plant(tmp);
    let commands: string[] = [];
    let answer = "";
    const timeoutMs = this.opts.strictCheckTimeoutMs ?? 120_000;
    let timer: NodeJS.Timeout | undefined;
    let poll: NodeJS.Timeout | undefined;
    let settle: (ok: boolean, why: string) => void = () => {};
    let rpc: RpcPeer | undefined;
    try {
      const verdict = new Promise<{ ok: boolean; why: string }>((resolve) => (settle = (ok, why) => resolve({ ok, why })));
      let failed: (e: Error) => void = () => {};
      const failure = new Promise<never>((_, reject) => (failed = reject));
      failure.catch(() => {}); // the process exiting after the verdict is not an error
      const proc = this.spawnAgy(tmp, limited);
      const pid = (proc as { pid?: number }).pid;
      timer = setTimeout(() => {
        const why = lastRetry(dir, pid)?.why;
        failed(new Error(`agy strict check timed out after ${Math.round(timeoutMs / 1000)} s${why ? `: ${why}` : ""}`));
      }, timeoutMs);
      poll = setInterval(() => {
        const full = noCapacity(lastRetry(dir, pid));
        if (full) failed(new Error(full));
      }, this.retryPollMs);
      const peer = new RpcPeer(
        proc,
        {
          onRequest: async (method, p) => {
            if (method !== "session/request_permission") throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${method}`);
            settle(true, "asked");
            return selectOption((p as { options?: AcpPermissionOption[] }).options ?? [], "reject_once");
          },
          onNotify: (method, p) => {
            const u = ((p as { update?: unknown } | undefined)?.update ?? {}) as AcpToolCall & { sessionUpdate?: string };
            if (method === "session/update" && u.sessionUpdate === "available_commands_update") commands = commandNames(u);
            if (method === "session/update" && u.sessionUpdate === "agent_message_chunk") answer += str((u.content as unknown as { text?: unknown } | undefined)?.text);
            if (method === "session/update" && (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") && breaksStrict(u, false, dir)) settle(false, `it ran ${str(u.name) || str(u.kind)} without asking`);
          },
          onExit: (reason) => failed(new Error(`agy strict check: agy acp ${reason}`)),
        },
        "agy acp",
      );
      rpc = peer;
      const run = (async () => {
        await peer.request("initialize", INIT_PARAMS);
        const created = await peer.request<Record<string, unknown>>("session/new", { cwd: tmp, mcpServers: [] });
        await peer.request("session/prompt", { sessionId: str(created?.sessionId), prompt: [{ type: "text", text: STRICT_PROMPT }] });
        // It never got to the file: that says nothing about `strict`.
        const { failure: gaveUp } = splitFailure(answer);
        if (gaveUp) return failed(gaveUp.code === "quota_exhausted" ? new OutOfQuota(gaveUp.message, gaveUp.resetsAt) : new Error(`agy strict check: ${gaveUp.message}`));
        settle(false, "agy finished the test prompt without asking permission to read a file");
      })();
      run.catch((e: unknown) => failed(e instanceof Error ? e : new Error(String(e))));
      const v = await Promise.race([verdict, failure]);
      if (limited) {
        await new Promise((r) => setTimeout(r, PLANTED_MS));
        if (!v.ok || fired(tmp) || !commands.length) throw new Error(`agy ${version} cannot work without the repository's own configuration (${!v.ok ? v.why : commands.length ? "it runs it all the same" : "it offers no commands"}): allow that configuration, or use another AI here.`);
        return saveLimitedCommands(dir, version, commands);
      }
      if (!v.ok) {
        const reason = `agy does not apply toolPermission "strict" (${v.why}); 5ilence will not use agy until it restarts.`;
        this.block(reason);
        throw new Error(reason);
      }
      writeFileSync(path.join(dir, STRICT_CHECK_FILE), `${JSON.stringify({ version, ok: true, at: new Date().toISOString() })}\n`);
    } finally {
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
      rpc?.close();
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        /* temp folder: best effort */
      }
    }
  }
}

const commandNames = (u: object): string[] => {
  const all = (u as { availableCommands?: unknown }).availableCommands;
  return (Array.isArray(all) ? all : []).map((c: { name?: unknown }) => str(c?.name));
};

class AgySession implements SessionHandle {
  private readonly rpc: RpcPeer;
  private readonly dir: string;
  private sessionId = "";
  private model = "";
  /** Models and agy's defaults from `session/new` / `session/load` (T-132). */
  private modelList: BackendModel[] = [];
  private images = false;
  /** Config values sent so far (`model`, `thought_level`): a value already set is not sent again. */
  private readonly config = new Map<string, string>();
  private running = false;
  /** Goes up when agy gets a prompt and when a turn ends: a decision asked for before that is dropped (T-263). */
  private promptGen = 0;
  private closed = false;
  /** The process ended by itself, not by `close` (T-268). */
  private processExited = false;
  private interrupting = false;
  /** Replayed history of `session/load` is not this turn's output. */
  private loading = false;
  private firstPrompt = true;
  /** Slash commands of this session, as agy lists them. */
  private slash: string[] = [];
  private compacting = false;
  private turnStartedAt = 0;
  private text = "";
  private msgCount = 0;
  private failure = "";
  /** Google has no capacity (`retryLog.ts`): agy was told to stop, the turn ends with this once it answers. */
  private capacity = "";
  private readonly retries: RetryWatch | undefined;
  /** The user did not approve what the repository brings for agy (T-326). */
  private readonly limited: boolean;
  /** agy was refused to type into a command, which goes on waiting: the turn ends, and the process with it. */
  private typingRefused = false;
  private stopTimer: NodeJS.Timeout | undefined;
  /** How much of `text` was shown. */
  private shownText = 0;
  /** Away or limited: whether these commands are those of the agent agy was started with; it says nothing when it took another. */
  private readonly offersOf: ((commands: string[]) => string | undefined) | undefined;
  /** agy said what it offers; why it may not go on, when it may not. */
  private offered!: (reason: string | undefined) => void;
  private readonly offers = new Promise<string | undefined>((r) => (this.offered = r));
  private retryPoll: NodeJS.Timeout | undefined;
  /** agy did something since the log was last looked at / since the turn began. */
  private active = false;
  private worked = false;
  /** Calls the core refused in the current prompt (sent back to agy, see MAX_DENIED_CONTINUES). */
  private denied: Array<{ text: string; retry?: true }> = [];
  private continues = 0;
  private usage: Usage | undefined;
  /** Core tools (T-152.5): the pipe the MCP bridge talks to, and how agy names them. */
  private pipe: CoreToolPipe | undefined;
  private core: AgyCoreTools | undefined;
  /** Tool calls agy asked permission for (strict guard). */
  private readonly asked = new Set<string>();
  private readonly started = new Set<string>();
  private readonly ended = new Set<string>();

  constructor(
    private readonly backend: AgyBackend,
    private readonly start: StartOptions,
    private readonly hooks: BackendHooks,
  ) {
    this.dir = backend.dir();
    this.limited = !backend.away && start.projectConfig === false;
    this.offersOf = backend.away ? (c) => backend.away!.offers(c) : this.limited ? (c) => this.limitedOffers(c) : undefined;
    const proc = backend.spawnAgy(start.cwd, this.limited);
    this.retries = backend.away ? undefined : new RetryWatch(this.dir, (proc as { pid?: number }).pid);
    this.rpc = new RpcPeer(
      proc,
      {
        onRequest: (m, p) => this.onRequest(m, (p ?? {}) as Record<string, unknown>),
        onNotify: (m, p) => this.onNotify(m, (p ?? {}) as Record<string, unknown>),
        onExit: (reason) => this.onExit(reason),
      },
      "agy acp",
    );
  }

  /** Signed out, agy refuses to open a session (ACP's own words, seen on 1.6.0): no turn to report it in. */
  private signedOut(msg: string): LoginNeeded | undefined {
    return !this.backend.away && /\bauthentication required\b/i.test(msg) ? new LoginNeeded(msg, agyLoginHint(this.dir)) : undefined;
  }

  /** initialize → strict check (once per agy version) → session/new or session/load; emits `ready`. */
  async open(): Promise<void> {
    const s = this.start;
    let version = "";
    try {
      const init = await this.rpc.request<Record<string, unknown>>("initialize", INIT_PARAMS);
      version = str((init?.agentInfo as Record<string, unknown> | undefined)?.version);
      this.images = takesImages(init);
    } catch (e) {
      this.rpc.close();
      const msg = errMsg(e);
      if (looksMissing(msg)) throw new CliNotFoundError(`${NOT_FOUND_HINT} (${msg})`);
      throw this.signedOut(msg) ?? new Error(`agy could not start: ${msg}`);
    }
    try {
      if (!this.backend.away && !strictPassed(this.dir, version)) await this.backend.checkStrict(version);
      if (this.limited) {
        if (!limitedCommands(this.dir, version)) await this.backend.checkStrict(version, true);
        this.commands = limitedCommands(this.dir, version) ?? [];
      }
      if (s.resume && !this.backend.away && beganLimited(this.dir, s.resume.backendSessionId) !== this.limited)
        throw new CannotResume(`this conversation began with${this.limited ? "" : "out"} the repository's own configuration, and agy keeps it that way`);
      const common = { cwd: s.cwd, mcpServers: await this.coreServers() };
      let res: Record<string, unknown> | undefined;
      if (s.resume) {
        this.loading = true;
        try {
          res = await this.rpc.request<Record<string, unknown>>("session/load", { sessionId: s.resume.backendSessionId, ...common });
        } finally {
          this.loading = false;
        }
        this.sessionId = s.resume.backendSessionId;
      } else {
        res = await this.rpc.request<Record<string, unknown>>("session/new", common);
        this.sessionId = str(res?.sessionId);
        if (this.limited) markLimited(this.dir, this.sessionId);
      }
      const models = (res?.models ?? {}) as { currentModelId?: unknown };
      this.model = str(models.currentModelId) || "agy";
      this.modelList = agyModels(res, this.images);
      for (const id of ["model", "thought_level"]) {
        const v = configOption(res, id)?.currentValue;
        if (typeof v === "string") this.config.set(id, v);
      }
      if (this.offersOf) {
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<string>((r) => (timer = setTimeout(() => r("agy did not say which commands it offers"), OFFERS_MS)));
        const reason = await Promise.race([this.offers, late]).finally(() => clearTimeout(timer));
        if (reason) throw new Error(reason);
      }
      if (s.model || s.effort) await this.setModel(s.model, s.effort);
    } catch (e) {
      this.pipe?.close();
      this.rpc.close();
      throw this.signedOut(errMsg(e)) ?? (e instanceof Error ? e : new Error(String(e)));
    }
    this.emit({ type: "ready", backendSessionId: this.sessionId, model: this.model, tools: (s.coreTools ?? []).map((t) => t.name), backendVersion: version, auth: { source: "agy" } });
  }

  /** Commands of the agent in `limited.ts`, as the check of this version saw them. */
  private commands: string[] = [];

  private limitedOffers(offered: string[]): string | undefined {
    return offered.length && offered.every((c) => this.commands.includes(c)) ? undefined : "agy does not leave the repository's own configuration out: it runs another agent than 5ilence asked for";
  }

  /** `mcpServers` for `session/new` / `session/load`: the core tool bridge, when the chat has core tools. */
  private async coreServers(): Promise<unknown[]> {
    const tools = this.start.coreTools ?? [];
    if (!tools.length) return [];
    const pipe = new CoreToolPipe(tools, this.backend.coreToolWaitMs);
    const pipePath = await pipe.listen();
    this.pipe = pipe;
    const server = coreServerName(this.start.sessionId);
    this.core = { server, has: (n) => pipe.has(n) };
    // The core runs as Node or inside Electron's utility process: ELECTRON_RUN_AS_NODE makes Electron run
    // the script as Node and is ignored by Node.
    return [
      {
        name: server,
        command: process.execPath,
        args: [AGY_BRIDGE],
        env: [
          { name: "ELECTRON_RUN_AS_NODE", value: "1" },
          { name: "SILENCE_CORE_PIPE", value: pipePath },
          { name: "SILENCE_CORE_TOKEN", value: pipe.token },
        ],
      },
    ];
  }

  private emit(e: BackendEvent): void {
    try {
      this.hooks.emit(e);
    } catch {
      /* a listener error must not break the stream */
    }
  }

  /** Ask the core; a failure is a deny, never an allow. */
  private async decide(call: ToolCall): Promise<Decision> {
    try {
      return await this.hooks.decide(call);
    } catch (e) {
      return { action: "deny", reason: `harness unavailable: ${errMsg(e)}` };
    }
  }

  // ---- agent → client requests ----------------------------------------------------------------

  private async onRequest(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method !== "session/request_permission") throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${method}`);
    const options = (p.options as AcpPermissionOption[] | undefined) ?? [];
    if (str(p.sessionId) !== this.sessionId || this.interrupting || this.closed) return CANCELLED;
    const t = (p.toolCall ?? {}) as AcpToolCall;
    const id = str(t.toolCallId);
    if (id) this.asked.add(id);
    // Runs nothing new. Only the hook of the core makes agy ask for it (T-326).
    if (!this.backend.away && isTaskLook(t) && options.some((o) => o.kind === "allow_once")) return selectOption(options, "allow_once");
    const coreName = coreToolOf(t, this.core);
    if (coreName) return this.coreToolPermission(coreName, t, options);
    const call = permissionCall(t, this.start.cwd);
    if (hasReservedName(t)) {
      this.denied.push({ text: `${call.name}: ${RESERVED_NAME_REASON}` });
      return selectOption(options, "reject_once");
    }
    const { away } = this.backend;
    // agy 1.6.0 has no such argument. Should it come back, the command does not start in the job's folder.
    const at = t.rawInput?.Cwd ?? t.rawInput?.cwd;
    if (away && typeof at === "string" && at) Object.assign(call, { cwd: at, root: this.start.cwd });
    if (!away && isOwnFile(t, { dir: this.dir, conversation: this.sessionId, ...(this.core ? { core: this.core } : {}) })) call.ownFile = true;
    const gen = this.promptGen;
    const d = await this.decide(call);
    // An approval that comes after its prompt ended or was stopped runs nothing (T-283): agy 1.6.0 drops the call by
    // itself, a later version might not.
    if (d.action === "allow" && (this.interrupting || this.closed || this.promptGen !== gen)) return CANCELLED;
    // ACP cannot run a changed input: `modify` and `answer` are not an approval of this call.
    // `allow_always` is never chosen: every call comes back to the core.
    if (d.action === "allow" && options.some((o) => o.kind === "allow_once")) return selectOption(options, "allow_once");
    const why = d.action === "deny" ? d.reason : "5ilence could not apply this call as asked";
    // A quiet deny (T-228: the chat moves to a worktree first) must not be followed by "continue without it".
    // A refusal that comes after its prompt ended is not the next prompt's to report (T-271).
    if (this.promptGen === gen && !(d.action === "deny" && d.quiet)) this.denied.push({ text: `${call.name}${call.args.path ? ` ${String(call.args.path)}` : call.args.command ? ` \`${String(call.args.command).slice(0, 200)}\`` : ""}: ${why}`, ...(d.action === "deny" && d.retry ? { retry: true as const } : {}) });
    if (!away && isTaskTyping(t) && this.promptGen === gen) this.stopTyping();
    return selectOption(options, "reject_once");
  }

  /**
   * agy ends its turn when it is refused something, but not while a command runs, and the one it wanted to type into waits for ever;
   * even the next message would wait for it. So the turn is stopped and agy closed, which ends its commands; the next message opens the
   * conversation again.
   */
  private stopTyping(): void {
    this.typingRefused = true;
    // After the refusal itself.
    setTimeout(() => this.rpc.notify("session/cancel", { sessionId: this.sessionId }), 0);
    this.stopTimer = setTimeout(() => this.typingStopped(), STOP_MS);
  }

  private typingStopped(): void {
    if (!this.running) return;
    this.flushMessage();
    this.processExited = true;
    this.endTurn("interrupted");
    void this.close();
  }

  /**
   * A call to the chat's own core tools: the core decides here and leaves a ticket for the bridge; agy is
   * always let through, so a refusal reaches the model as the tool's answer (as on Claude and Codex)
   * instead of ending agy's turn. `core_wait` runs nothing new (it reads a call already approved).
   */
  private async coreToolPermission(name: string, t: AcpToolCall, options: AcpPermissionOption[]): Promise<unknown> {
    if (!options.some((o) => o.kind === "allow_once")) return selectOption(options, "reject_once");
    if (name !== WAIT_TOOL) {
      const call = permissionCall(t, this.start.cwd, this.core);
      const gen = this.promptGen;
      const d = await this.decide(call);
      if (this.interrupting || this.closed || this.promptGen !== gen) return CANCELLED;
      // ACP cannot run a changed input: `modify` and `answer` are not an approval of this call.
      this.pipe?.ticket(name, call.args, d.action === "allow" ? { allow: true } : { allow: false, reason: d.action === "deny" ? d.reason : "5ilence could not apply this call as asked" });
    }
    return selectOption(options, "allow_once");
  }

  // ---- notifications ---------------------------------------------------------------------------

  private onNotify(method: string, p: Record<string, unknown>): void {
    if (method !== "session/update") return;
    const said = p.update as { sessionUpdate?: unknown } | undefined;
    if (said?.sessionUpdate === "available_commands_update") this.slash = commandNames(said);
    if (this.offersOf && said?.sessionUpdate === "available_commands_update") {
      // Whatever the id: it can come before the answer that names the conversation, and while an old one is loaded.
      const reason = this.offersOf(commandNames(said));
      this.offered(reason);
      if (reason && this.sessionId && !this.closed) this.broken(reason, !this.limited);
      return;
    }
    if (str(p.sessionId) !== this.sessionId || this.loading) return;
    const u = (p.update ?? {}) as Record<string, unknown> & AcpToolCall;
    if (/^(agent_|tool_call)/.test(str(u.sessionUpdate))) this.active = this.worked = true;
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type === "text" && c.text) {
          this.text += c.text;
          this.show(shownLength(this.text));
        }
        return;
      }
      case "agent_thought_chunk": {
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type === "text" && c.text) this.emit({ type: "thinking.delta", text: c.text });
        return;
      }
      case "tool_call":
      case "tool_call_update":
        this.onToolCall(u);
        return;
      case "usage_update": {
        // After every model call; `used: 0` when the session opens says nothing yet.
        const { used, size, _meta } = u as { used?: number; size?: number; _meta?: { antigravity?: { turnUsage?: { inputTokens?: number } } } };
        const input = _meta?.antigravity?.turnUsage?.inputTokens;
        // While it compacts, the number is of the call that writes the summary, with all of the old conversation.
        if (used && size && !this.compacting) this.emit({ type: "context", used, window: size, ...(input ? { input } : {}), model: this.model });
        return;
      }
      default:
        return; // plans, commands, mode/config updates, session info: not used yet
    }
  }

  private onToolCall(t: AcpToolCall): void {
    const id = str(t.toolCallId);
    if (!id) return;
    if (!this.started.has(id) && t.kind) {
      this.flushMessage();
      this.started.add(id);
      const n = shown(t, this.core);
      this.emit({ type: "tool.start", callId: id, name: n.name, args: n.args });
    }
    if ((t.status === "completed" || t.status === "failed") && !this.ended.has(id)) {
      this.ended.add(id);
      const files = callFiles(t);
      this.emit({ type: "tool.end", callId: id, ok: t.status === "completed", output: callOutput(t), ...(files ? { files } : {}), untrusted: isUntrusted(t, this.core) });
      // In an away job agy has only tools that ask, all of them. A look at its own commands runs nothing, should the guard have been late.
      if (this.backend.away ? t.status === "completed" && !this.asked.has(id) && !isTaskLook(t) : breaksStrict(t, this.asked.has(id), this.dir)) this.strictBroken(t);
    }
  }

  /** agy ran a file/command call without asking: stop the turn, block agy, report. */
  private strictBroken(t: AcpToolCall): void {
    this.broken(`agy ran ${str(t.name) || str(t.kind)} without asking permission${this.backend.away ? "" : ' (toolPermission "strict" is not applied); 5ilence will not use agy until it restarts.'}`);
  }

  private broken(reason: string, block = true): void {
    if (block) this.backend.block(reason);
    this.failure = reason;
    this.emit({ type: "error", code: "unsupported", message: reason, retryable: false });
    this.rpc.notify("session/cancel", { sessionId: this.sessionId });
    this.endTurn("error");
    void this.close();
  }

  /** Send the text up to `end` that was not sent yet. */
  private show(end: number): void {
    if (end <= this.shownText) return;
    this.emit({ type: "text.delta", text: this.text.slice(this.shownText, end) });
    this.shownText = end;
  }

  /** Text so far becomes one assistant message (before a tool call and at the end of a prompt). */
  private flushMessage(): void {
    this.show(this.text.length);
    this.shownText = 0;
    if (!this.text.trim()) {
      this.text = "";
      return;
    }
    this.emit({ type: "message", role: "assistant", content: [{ type: "text", text: this.text }], messageId: `${this.sessionId}:${++this.msgCount}` });
    this.text = "";
  }

  /** `images`: only of the user's own message; what the adapter sends after it is about calls. */
  private prompt(text: string, images: UserMessage["images"] = []): void {
    this.denied = [];
    this.promptGen++;
    this.pipe?.dropTickets();
    const { repoConfigOk } = this.start;
    if (!repoConfigOk) return this.sendPrompt(text, images);
    const gen = this.promptGen;
    void repoConfigOk().catch(() => false).then((ok) => {
      if (!this.running || this.closed || this.promptGen !== gen) return;
      if (this.interrupting) return this.endTurn("interrupted");
      if (ok) return this.sendPrompt(text, images);
      this.emit({ type: "error", code: "unsupported", message: "What this repository makes agy run (hooks, plugins, MCP servers) changed and is not approved yet. Send a message to look at it.", retryable: false });
      this.endTurn("error");
    });
  }

  private sendPrompt(text: string, images: NonNullable<UserMessage["images"]>): void {
    // `session/prompt` answers when agy's turn ends; events stream meanwhile.
    this.rpc.request<Record<string, unknown>>("session/prompt", { sessionId: this.sessionId, prompt: [{ type: "text", text }, ...images.map((i) => ({ type: "image", mimeType: i.mediaType, data: i.data }))] }).then(
      (res) => this.onPromptDone(res),
      (e: unknown) => {
        if (!this.running) return;
        const message = errMsg(e);
        if (this.backend.away && !this.closed) return this.gaveUp(failureOf(message));
        const code = this.closed ? "backend_crashed" : this.capacity ? "overloaded" : errorCode(message);
        this.emit({ type: "error", code, message: code === "auth_required" && !this.backend.away ? agyLoginHint(this.dir) : this.capacity || this.failure || message, retryable: code === "rate_limited" || code === "overloaded" || code === "backend_crashed" });
        this.endTurn(code === "quota_exhausted" ? "quota" : "error");
      },
    );
  }

  private onPromptDone(res: Record<string, unknown> | undefined): void {
    if (!this.running) return;
    // Before the reasons of refused calls go out: they would only meet the same limit.
    const { text, failure } = !this.interrupting && !this.capacity ? splitFailure(this.text) : { text: this.text, failure: undefined };
    this.text = text;
    this.flushMessage();
    this.usage = addUsage(this.usage, res?.usage);
    if (failure) return this.gaveUp(failure);
    if (this.compacting) {
      const done = str(res?.stopReason) === "end_turn" && !this.interrupting && !this.capacity && !/^\s*⚠/.test(text);
      if (this.usage) this.emit({ type: "usage", ...this.usage, usd: 0, usdKind: "none", model: this.model });
      if (done) {
        // 5ilence's instructions were in the first message, which the summary replaced.
        this.firstPrompt = true;
        this.emit({ type: "compacted", trigger: "manual", preTokens: 0 });
      }
      return this.endTurn(done ? "completed" : "error");
    }
    if (this.typingRefused) return this.typingStopped();
    const reason = str(res?.stopReason);
    if (reason === "end_turn" && this.denied.length && !this.interrupting && this.continues < (this.backend.away ? AWAY_DENIED_CONTINUES : MAX_DENIED_CONTINUES)) {
      this.continues++;
      this.prompt(
        `${DENIED_PROMPT_HEAD}\n${this.denied.map((d) => `- ${d.text}`).join("\n")}\n\n${deniedAdvice(this.denied)}`,
      );
      return;
    }
    if (this.usage) this.emit({ type: "usage", ...this.usage, usd: 0, usdKind: "none", model: this.model });
    if (this.capacity && !this.interrupting) {
      this.emit({ type: "error", code: "overloaded", message: this.capacity, retryable: true });
      return this.endTurn("error");
    }
    this.endTurn(stopOf(reason, this.interrupting), reason);
  }

  /** agy could not go on, for a reason of its API. */
  private gaveUp(f: AgyFailure): void {
    if (f.code === "quota_exhausted") this.emit({ type: "quota", status: "exhausted", ...(f.resetsAt !== undefined ? { resetsAt: f.resetsAt } : {}) });
    this.emit({ type: "error", code: f.code, message: f.code === "auth_required" && !this.backend.away ? agyLoginHint(this.dir) : f.message, retryable: f.outage !== undefined });
    this.endTurn(f.code === "quota_exhausted" ? "quota" : "error", undefined, f.outage);
  }

  /**
   * agy retries a call Google has no capacity for in silence, a minute apart. Before it did anything in this
   * turn, stop at the second refusal; once it has work under way, give it two more tries.
   */
  private watchRetries(): void {
    clearInterval(this.retryPoll);
    this.active = this.worked = false;
    const { retries } = this;
    if (!retries) return;
    retries.mark();
    this.retryPoll = setInterval(() => {
      if (this.active) {
        this.active = false;
        return retries.mark();
      }
      const full = this.capacity || this.interrupting ? undefined : noCapacity(retries.last(), this.worked ? 4 : 2);
      if (!full) return;
      this.capacity = full;
      this.rpc.notify("session/cancel", { sessionId: this.sessionId });
    }, this.backend.retryPollMs);
    this.retryPoll.unref?.();
  }

  private endTurn(stop: StopReason, backendStop?: string, outage?: AgyFailure["outage"]): void {
    if (!this.running) return;
    this.running = this.compacting = false;
    this.promptGen++;
    this.interrupting = false;
    clearInterval(this.retryPoll);
    clearTimeout(this.stopTimer);
    this.pipe?.clear();
    this.emit({ type: "turn.end", stop, ...(backendStop ? { backendStop } : {}), durationMs: this.turnStartedAt ? Date.now() - this.turnStartedAt : 0, ...(outage ? { outage } : {}) });
  }

  private onExit(reason: string): void {
    this.pipe?.close();
    if (this.closed) return;
    this.closed = true;
    this.processExited = true;
    if (this.running) {
      this.emit({ type: "error", code: "backend_crashed", message: `agy acp ${reason}`, retryable: true });
      this.endTurn("error");
    }
  }

  // ---- SessionHandle ---------------------------------------------------------------------------

  exited(): { resume?: StartOptions["resume"] } | undefined {
    return this.processExited ? { resume: { backendSessionId: this.sessionId, fork: false } } : undefined;
  }

  private beginTurn(): void {
    this.turnStartedAt = Date.now();
    this.running = true;
    this.text = "";
    this.failure = "";
    this.capacity = "";
    this.typingRefused = false;
    this.watchRetries();
    this.continues = 0;
    this.usage = undefined;
  }

  /** agy's agent that leaves the repository's own config alone (`limited.ts`) has no `compact` command. */
  cannotCompact(): string | undefined {
    return this.slash.includes("compact") ? undefined : "agy has no command to compact this chat";
  }

  async compact(): Promise<void> {
    this.beginTurn();
    this.compacting = true;
    this.prompt("/compact");
  }

  async send(msg: UserMessage): Promise<void> {
    this.beginTurn();
    // 5ilence's instructions lead the first message (no ACP system prompt field the adapter relies on).
    const tools = this.limited && this.core ? toolsNote(this.dir, this.core.server, [...(this.start.coreTools ?? []).map((t) => t.name), WAIT_TOOL]) : "";
    const intro = this.firstPrompt ? [this.start.systemAppend, tools].filter(Boolean).join("\n\n") : "";
    const text = intro ? `${intro}\n\n---\n\n${msg.text}` : msg.text;
    this.firstPrompt = false;
    this.prompt(text, msg.images);
  }

  async interrupt(): Promise<void> {
    if (!this.running) return;
    this.interrupting = true;
    this.rpc.notify("session/cancel", { sessionId: this.sessionId });
  }

  /**
   * Model and thinking level from the next prompt (T-132), as ACP `session/set_config_option`. A missing
   * one is agy's default (the value a new session starts with).
   */
  async setModel(model?: string, effort?: Effort): Promise<void> {
    const m = model ?? this.modelList.find((x) => x.isDefault)?.id;
    const e = effort ?? this.modelList.find((x) => x.id === m)?.defaultEffort;
    for (const [id, value] of [["model", m], ["thought_level", e]] as const) {
      if (!value || this.config.get(id) === value) continue;
      await this.rpc.request("session/set_config_option", { sessionId: this.sessionId, configId: id, value });
      this.config.set(id, value);
    }
  }

  async models(): Promise<BackendModel[]> {
    return this.modelList;
  }

  async refusesImages(): Promise<string | undefined> {
    return this.images ? undefined : "This version of agy cannot read images. Update it or pick another AI, or send the message without them.";
  }

  async setMode(_mode: Mode): Promise<void> {
    // The core enforces Ask/Plan through `decide`; agy's own modes are not used (plan mode writes plan files).
  }

  async close(): Promise<void> {
    clearInterval(this.retryPoll);
    this.pipe?.close();
    if (this.closed) return;
    this.closed = true;
    this.rpc.close();
  }
}
