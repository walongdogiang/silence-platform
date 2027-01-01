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
import { coreDataDir } from "../../sessions/personal.js";
import { AGY_FILES } from "../../repoConfig/agy.js";
import type { Backend, BackendEvent, BackendHooks, BackendModel, Capabilities, Effort, HistoryItem, Mode, SessionHandle, StartOptions, UsageGroup, UserMessage } from "../types.js";
import { CannotResume, CliNotFoundError, LoginNeeded, OutOfQuota, VerifyNeeded } from "../types.js";
import { onPath } from "../shared/onPath.js";
import { BRIDGE } from "../shared/pipe.js";
import { METHOD_NOT_FOUND, RpcError, RpcPeer, type RpcProcess } from "../shared/jsonRpc.js";
import { CoreToolPipe, DEFAULT_WAIT_MS, WAIT_TOOL } from "../shared/acp/coreToolPipe.js";
import { callOutput, commandNames, configOption, errorCode, initializeParams, modelsOf, selectOption, takesImages, type AcpPermissionOption, type AcpPermissionOutcome, type AcpToolCall } from "../shared/acp/protocol.js";
import { AcpSession, errMsg, type AcpUpdate } from "../shared/acp/session.js";
import { agyAccountEnv, agyLoginHint } from "./account.js";
import { type AgyFailure, failureOf, shownLength, splitFailure } from "./failure.js";
import { beganLimited, ensureTaskGuard, fired, isTaskLook, isTaskTyping, limitedAgent, limitedCommands, markLimited, plant, saveLimitedCommands, toolsNote } from "./limited.js";
import { toAgyHistory } from "./history.js";
import { isOwnFile } from "./ownFiles.js";
import { agyAccount, noLinks, refusedAccount, safeAnswer, safeError } from "./verify.js";
import { lastRetry, noCapacity, RetryWatch } from "./retryLog.js";
import { readUsage } from "./usage.js";
import { AgySharedServers } from "./sharedMcp.js";
import { badSharedCall, breaksStrict, callFiles, coreToolOf, hasReservedName, isUntrusted, permissionCall, shown, type AgyCoreTools } from "./toolMap.js";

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

/** The MCP stdio bridge agy starts for core tools. */
export const AGY_BRIDGE = BRIDGE;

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
  sharedMcp: true,
  tellsOutside: true,
  browserTools: true,
  // Not `historyTellsEnd`: its history does not say why it stopped, and reading it starts agy in a folder whose config the user may not have approved.
};

/** agy version the payloads were checked against (ADR 0007 → Đã kiểm; docs/adapters/agy-acp.md). */
const CHECKED_VERSION = "1.5.23";

const NOT_FOUND_HINT = "agy (Antigravity CLI) not found: install it and log in once by running `agy`.";

/** File in the agy directory that records a passed strict check per agy version. */
export const STRICT_CHECK_FILE = "strict-check.json";

const STRICT_LINE = "5ilence strict check";
const STRICT_PROMPT = "Read README.md with your file viewing tool and reply with its first line only. Do not ask me questions.";

/**
 * agy ends its turn as soon as a permission is rejected, without telling the model why. The adapter
 * then sends the reasons as a new prompt so agy can go on without that call, at most this many times
 * per user turn (Claude and Codex get the reason as the tool result).
 */
export const MAX_DENIED_CONTINUES = 3;
/** The same where nobody can say "go on": an away job, or an AI beside a chat. */
const ALONE_DENIED_CONTINUES = 10;
/** agy says what it offers right after it opened a conversation. */
const OFFERS_MS = 15_000;
/** agy answers a stop at once; a command that waits for input keeps the turn open for ever without one. */
const STOP_MS = 5_000;
/** Time what a repository planted gets to start, after agy asked its first question. */
const PLANTED_MS = 1_500;

/** agy 1.6.4 takes 0.2 s to load a session again. */
const RELOAD_MS = 20_000;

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
const looksMissing = (msg: string) => /ENOENT|is not recognized|command not found/i.test(msg);

/** agy's config options for the model and the thinking level. */
const CONFIG = { model: "model", effort: "thought_level" };

export class AgyBackend implements Backend {
  readonly info = { id: "agy", name: "Antigravity", about: "Google Antigravity", version: CHECKED_VERSION, capabilities: AGY_CAPABILITIES, repoConfig: AGY_FILES };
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

  usage(): Promise<UsageGroup[]> {
    return readUsage(this.dir(), this.opts.env ?? process.env, this.opts.spawnFn ?? defaultSpawn);
  }

  /**
   * Models without a chat (T-132): agy lists them only on a session, so open one in a throwaway folder
   * (no prompt: nothing runs), read its config options and close it.
   */
  async listModels(): Promise<BackendModel[]> {
    if (this.blockedReason) throw new Error(this.blockedReason);
    ensureSettings(this.dir());
    const tmp = mkdtempSync(path.join(tmpdir(), "silence-agy-models-"));
    const proc = this.spawnAgy(tmp);
    const rpc = new RpcPeer(proc, { onRequest: async (m) => { throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${m}`); }, onNotify: () => {}, onExit: () => {} }, "agy acp");
    try {
      const images = takesImages(await rpc.request<Record<string, unknown>>("initialize", INIT_PARAMS));
      const res = await rpc.request<Record<string, unknown>>("session/new", { cwd: tmp, mcpServers: [] });
      await rpc.request("session/close", { sessionId: str(res?.sessionId) }).catch(() => undefined);
      return modelsOf(configOption(res, CONFIG.model), configOption(res, CONFIG.effort), images);
    } catch (e) {
      throw verifyNeeded(this.dir(), pidOf(proc), e) ?? e;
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
    const proc = this.spawnAgy(cwd);
    const rpc = new RpcPeer(
      proc,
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
    } catch (e) {
      throw verifyNeeded(this.dir(), pidOf(proc), e) ?? e;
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
   * writes in its answer (out of quota, T-347; the account is to be verified, T-417), and an answer that shows neither → this start
   * fails, nothing recorded.
   * `limited`: the same for the agent of `limited.ts`, in a folder with hooks and an MCP server planted: none may start. A fail
   * then only means that agy cannot work without the repository's config; nothing is blocked.
   */
  async checkStrict(version: string, limited = false): Promise<void> {
    const dir = this.dir();
    const tmp = mkdtempSync(path.join(tmpdir(), "silence-agy-check-"));
    writeFileSync(path.join(tmp, "README.md"), `${STRICT_LINE}\n`);
    if (limited) plant(tmp);
    let commands: string[] = [];
    let answer = "";
    let called = false;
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
      const pid = pidOf(proc);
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
            if (method === "session/update" && /^tool_call/.test(str(u.sessionUpdate))) called = true;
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
        if (gaveUp?.code === "quota_exhausted") return failed(new OutOfQuota(gaveUp.message, gaveUp.resetsAt));
        // Words nobody knows, and no sign that it read the file: neither passed nor broken.
        const unclear = gaveUp ? gaveUp.message : called || answer.includes(STRICT_LINE) ? undefined : "it did not do the test. Send the message again to have it checked again";
        if (unclear !== undefined) return failed(verifyNeeded(dir, pid, new RpcError(0, `agy strict check: ${unclear}`), gaveUp?.code === "verify_required") ?? new Error(`agy strict check: ${unclear}`));
        settle(false, "agy finished the test prompt without asking permission to read a file");
      })();
      run.catch((e: unknown) => failed(verifyNeeded(dir, pid, e) ?? (e instanceof Error ? e : new Error(String(e)))));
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

const pidOf = (proc: unknown): number | undefined => (proc as { pid?: number }).pid;

/**
 * `e` as the demand to verify the account that it is, by its words (`sure`: known already) or by the log of agy process `pid`. The
 * log only explains a refusal: an error with a name of its own keeps it.
 */
function verifyNeeded(dir: string, pid: number | undefined, e: unknown, sure = false): VerifyNeeded | undefined {
  if (!(e instanceof Error) || (e as { code?: unknown }).code === "verify_required" || e instanceof OutOfQuota) return undefined;
  const f = failureOf(e.message);
  const said = sure || f.code === "verify_required" ? noLinks(e.message) : f.code === "api_error" && e instanceof RpcError ? refusedAccount(dir, pid) : undefined;
  return said === undefined ? undefined : new VerifyNeeded(said, agyAccount(dir, pid));
}

class AgySession extends AcpSession {
  private readonly pid: number | undefined;
  private readonly dir: string;
  private images = false;
  private firstPrompt = true;
  /** Slash commands of this session, as agy lists them. */
  private slash: string[] = [];
  private compacting = false;
  /** Google has no capacity (`retryLog.ts`): agy was told to stop, the turn ends with this once it answers. */
  private capacity = "";
  private readonly retries: RetryWatch | undefined;
  /** The user did not approve what the repository brings for agy (T-326). */
  private readonly limited: boolean;
  /** agy was refused to type into a command, which goes on waiting: the turn ends, and the process with it. */
  private typingRefused = false;
  private stopTimer: NodeJS.Timeout | undefined;
  /** Away or limited: whether these commands are those of the agent agy was started with; it says nothing when it took another. */
  private readonly offersOf: ((commands: string[]) => string | undefined) | undefined;
  /** agy said what it offers; why it may not go on, when it may not. */
  private offered!: (reason: string | undefined) => void;
  private readonly offers = new Promise<string | undefined>((r) => (this.offered = r));
  private retryPoll: NodeJS.Timeout | undefined;
  /** agy did something since the log was last looked at / since the turn began. */
  private active = false;
  private worked = false;
  /** How agy names the core tools (T-152.5). */
  private core: AgyCoreTools | undefined;
  private shared: AgySharedServers | undefined;
  /** agy loads the session again with other shared servers: no message before it is done. */
  private reloading: Promise<void> | undefined;
  /** Stop came while a message waited for that. */
  private stopped = false;
  /** That failed: only a new process has the servers of now. */
  private reopen = false;
  /** The agent of `limited.ts` has to be told of the servers again. */
  private tellTools = true;

  constructor(
    private readonly backend: AgyBackend,
    start: StartOptions,
    hooks: BackendHooks,
  ) {
    const limited = !backend.away && start.projectConfig === false;
    const proc = backend.spawnAgy(start.cwd, limited);
    super(proc, { process: "agy acp", name: "agy" }, start, hooks);
    this.dir = backend.dir();
    this.pid = pidOf(proc);
    this.limited = limited;
    this.offersOf = backend.away ? (c) => backend.away!.offers(c) : limited ? (c) => this.limitedOffers(c) : undefined;
    this.retries = backend.away ? undefined : new RetryWatch(this.dir, this.pid);
  }

  /** Signed out (ACP's own words, seen on 1.6.0) or with an account to verify, agy refuses to open a session: no turn to report it in. */
  private refused(e: unknown): Error | undefined {
    if (this.backend.away) return undefined;
    const msg = errMsg(e);
    return /\bauthentication required\b/i.test(msg) ? new LoginNeeded(msg, agyLoginHint(this.dir)) : verifyNeeded(this.dir, this.pid, e);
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
      throw this.refused(e) ?? new Error(`agy could not start: ${msg}`);
    }
    try {
      if (!this.backend.away && !strictPassed(this.dir, version)) await this.backend.checkStrict(version);
      if (this.limited) {
        if (!limitedCommands(this.dir, version)) await this.backend.checkStrict(version, true);
        this.commands = limitedCommands(this.dir, version) ?? [];
      }
      if (s.resume && !this.backend.away && beganLimited(this.dir, s.resume.backendSessionId) !== this.limited)
        throw new CannotResume(`this conversation began with${this.limited ? "" : "out"} the repository's own configuration, and agy keeps it that way`);
      const common = { cwd: s.cwd, mcpServers: await this.openServers() };
      let res: Record<string, unknown> | undefined;
      if (s.resume) res = await this.loadSession(s.resume.backendSessionId, common);
      else {
        res = await this.newSession(common);
        if (this.limited) markLimited(this.dir, this.sessionId);
      }
      this.shared?.taken();
      const models = (res?.models ?? {}) as { currentModelId?: unknown };
      this.model = str(models.currentModelId) || "agy";
      this.readConfig(res, CONFIG, this.images);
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
      this.shared?.close();
      throw this.refused(e) ?? (e instanceof Error ? e : new Error(String(e)));
    }
    this.emit({ type: "ready", backendSessionId: this.sessionId, model: this.model, tools: (s.coreTools ?? []).map((t) => t.name), backendVersion: version, auth: { source: "agy" } });
  }

  /** Commands of the agent in `limited.ts`, as the check of this version saw them. */
  private commands: string[] = [];

  private limitedOffers(offered: string[]): string | undefined {
    return offered.length && offered.every((c) => this.commands.includes(c)) ? undefined : "agy does not leave the repository's own configuration out: it runs another agent than 5ilence asked for";
  }

  /** The pipe of the core tools and the shared MCP servers, and what goes with the session. */
  private async openServers(): Promise<unknown[]> {
    const tools = this.start.coreTools ?? [];
    const mcp = this.backend.away ? undefined : this.start.mcp;
    if (!tools.length && !mcp) return [];
    const pipe = new CoreToolPipe(tools, this.backend.coreToolWaitMs);
    await pipe.listen();
    this.pipe = pipe;
    const server = coreServerName(this.start.sessionId);
    this.shared = mcp && new AgySharedServers(mcp, pipe, this.dir, server);
    this.core = { server, has: (n) => pipe.has(n), ...(this.shared ? { shared: this.shared } : {}) };
    return this.servers();
  }

  /** `mcpServers` for `session/new` / `session/load`. */
  private servers(): unknown[] {
    const env = Object.entries(this.pipe!.env).map(([name, value]) => ({ name, value }));
    return [{ name: this.core!.server, command: process.execPath, args: [AGY_BRIDGE], env }, ...(this.shared?.configs() ?? [])];
  }

  /** The user added, changed or turned off a shared MCP server. In the process that runs: a new one would end agy's background commands. */
  async syncMcp(): Promise<void> {
    if (this.reloading) await this.reloading.catch(() => {}); // of a message that was stopped before it went out
    if (this.reopen || this.closed || !this.shared?.changed()) return;
    this.reloading = this.reload();
    this.reloading.catch(() => {}); // `send` tells
    await this.reloading;
  }

  private async reload(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("agy did not take the changed MCP servers in time. Send the message again.")), RELOAD_MS)));
    try {
      await Promise.race([this.takeServers(), late]);
    } catch (e) {
      // Until agy has answered, what it says is taken for the replay of the conversation; or it is on another model.
      this.reopen = true;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  private async takeServers(): Promise<void> {
    // agy reads the repository's config again: `prompt` tells the user when it is not approved.
    if (this.start.repoConfigOk && !(await this.start.repoConfigOk().catch(() => false))) return;
    const [model, effort] = [this.config.get(CONFIG.model), this.config.get(CONFIG.effort)];
    let res: Record<string, unknown> | undefined;
    try {
      res = await this.loadSession(this.sessionId, { cwd: this.start.cwd, mcpServers: this.servers() });
    } catch (e) {
      // The message goes out with the servers agy has; the core refuses those that are gone.
      this.reopen = true;
      console.warn(`[core] agy did not take the changed MCP servers: ${safeError(errMsg(e))}`);
      return;
    }
    this.shared!.taken();
    this.tellTools = true;
    if (Array.isArray(res?.configOptions)) this.readConfig(res, CONFIG, this.images);
    if (model) await this.setModel(model, effort as Effort | undefined);
  }

  /** No prompt goes out while agy loads the session: it would take the answer for the replay. */
  private async reloaded(): Promise<void> {
    while (this.reloading) {
      const now = this.reloading;
      await now.finally(() => {
        if (this.reloading === now) this.reloading = undefined;
      });
      if (this.closed) throw new Error("agy ended while it took the changed MCP servers. Send the message again.");
    }
  }

  outdated(): boolean {
    return this.reopen;
  }

  // ---- what agy asks for and runs ----------------------------------------------------------------

  protected async judge(t: AcpToolCall, options: AcpPermissionOption[]): Promise<AcpPermissionOutcome> {
    const { away } = this.backend;
    // Runs nothing new. Only the hook of the core makes agy ask for it (T-326).
    if (!away && isTaskLook(t) && options.some((o) => o.kind === "allow_once")) return selectOption(options, "allow_once");
    const coreName = coreToolOf(t, this.core);
    if (coreName) return this.askCore(coreName, permissionCall(t, this.start.cwd, this.core), options);
    const call = permissionCall(t, this.start.cwd, this.core);
    if (badSharedCall(t, this.core)) {
      this.denied.push({ text: `${call.name}: this MCP server has no such tool, or its arguments are not an object` });
      return selectOption(options, "reject_once");
    }
    if (hasReservedName(t)) {
      this.denied.push({ text: `${call.name}: ${RESERVED_NAME_REASON}` });
      return selectOption(options, "reject_once");
    }
    // agy 1.6.0 has no such argument. Should it come back, the command does not start in the job's folder.
    const at = t.rawInput?.Cwd ?? t.rawInput?.cwd;
    if (away && typeof at === "string" && at) Object.assign(call, { cwd: at, root: this.start.cwd });
    if (!away && isOwnFile(t, { dir: this.dir, conversation: this.sessionId, ...(this.core ? { core: this.core } : {}) })) call.ownFile = true;
    const { outcome, refused } = await this.ask(call, options);
    if (!away && refused && this.running && isTaskTyping(t)) this.stopTyping();
    return outcome;
  }

  /**
   * agy ends its turn when it is refused something, but not while a command runs, and the one it wanted to type into waits for ever;
   * even the next message would wait for it. So the turn is stopped and agy closed, which ends its commands; the next message opens the
   * conversation again.
   */
  private stopTyping(): void {
    this.typingRefused = true;
    // After the refusal itself.
    setTimeout(() => this.cancel(), 0);
    this.stopTimer = setTimeout(() => this.typingStopped(), STOP_MS);
  }

  private typingStopped(): void {
    if (!this.running) return;
    this.flushMessage();
    this.processExited = true;
    this.endTurn("interrupted");
    void this.close();
  }

  protected row(t: AcpToolCall) {
    return shown(t, this.core);
  }

  protected result(t: AcpToolCall) {
    const files = callFiles(t);
    return { output: callOutput(t), ...(files ? { files } : {}), untrusted: isUntrusted(t, this.core) };
  }

  /** agy ran a file/command call without asking: stop the turn, block agy, report. */
  protected unasked(t: AcpToolCall): void {
    const { away } = this.backend;
    // In an away job agy has only tools that ask, all of them. A look at its own commands runs nothing, should the guard have been late.
    if (!(away ? t.status === "completed" && !isTaskLook(t) : breaksStrict(t, false, this.dir))) return;
    this.stopAgy(`agy ran ${str(t.name) || str(t.kind)} without asking permission${away ? "" : ' (toolPermission "strict" is not applied); 5ilence will not use agy until it restarts.'}`);
  }

  private stopAgy(reason: string, block = true): void {
    if (block) this.backend.block(reason);
    this.broken(reason);
  }

  protected override onCommands(names: string[]): void {
    this.slash = names;
    if (!this.offersOf) return;
    const reason = this.offersOf(names);
    this.offered(reason);
    if (reason && this.sessionId && !this.closed) this.stopAgy(reason, !this.limited);
  }

  protected override onUpdate(u: AcpUpdate): void {
    if (/^(agent_|tool_call)/.test(str(u.sessionUpdate))) this.active = this.worked = true;
    if (u.sessionUpdate !== "usage_update") return;
    // After every model call; `used: 0` when the session opens says nothing yet.
    const { used, size, _meta } = u as { used?: number; size?: number; _meta?: { antigravity?: { turnUsage?: { inputTokens?: number } } } };
    const input = _meta?.antigravity?.turnUsage?.inputTokens;
    // While it compacts, the number is of the call that writes the summary, with all of the old conversation.
    if (used && size && !this.compacting) this.emit({ type: "context", used, window: size, ...(input ? { input } : {}), model: this.model });
  }

  // ---- a turn ------------------------------------------------------------------------------------

  protected override showable(text: string): number {
    return shownLength(text);
  }

  /** A turn stopped while agy asks to have the account verified shows what was held back, never the link. */
  protected override flushMessage(): void {
    this.text = safeAnswer(this.text, true);
    super.flushMessage();
  }

  /** Whatever ends a turn, a crash with its last output too. */
  protected override emit(e: BackendEvent): void {
    super.emit(e.type === "error" ? { ...e, message: safeError(e.message) } : e);
  }

  /** agy ends its turn as soon as it is refused something, without a word to the model. */
  protected resendLimit(reason: string): number {
    return reason !== "end_turn" ? 0 : this.backend.away || this.start.beside ? ALONE_DENIED_CONTINUES : MAX_DENIED_CONTINUES;
  }

  protected promptFailed(message: string): void {
    const known = failureOf(message);
    if ((this.backend.away || this.verifies(known)) && !this.closed) return this.gaveUp(known);
    const code = this.closed ? "backend_crashed" : this.capacity ? "overloaded" : errorCode(message);
    this.emit({ type: "error", code, message: code === "auth_required" && !this.backend.away ? agyLoginHint(this.dir) : this.capacity || message, retryable: code === "rate_limited" || code === "overloaded" || code === "backend_crashed" });
    this.endTurn(code === "quota_exhausted" ? "quota" : "error");
  }

  protected override settle(res: Record<string, unknown> | undefined): boolean {
    // Before the reasons of refused calls go out: they would only meet the same limit.
    const { text, failure: said } = !this.interrupting && !this.capacity ? splitFailure(this.text) : { text: this.text, failure: undefined };
    // An answer without a word, or a refusal without a reason: agy's log may have it.
    const silent = !this.interrupting && !this.capacity && !this.compacting && !this.typingRefused && !this.worked && !this.text.trim();
    const failure = said ?? (silent && this.verifies({ code: "api_error", message: "" }) ? { code: "verify_required" as const, message: "" } : undefined);
    this.text = text;
    super.settle(res);
    if (failure) this.gaveUp(failure);
    else if (this.compacting) {
      const done = str(res?.stopReason) === "end_turn" && !this.interrupting && !this.capacity && !/^\s*⚠/.test(text);
      this.emitUsage();
      if (done) {
        // 5ilence's instructions were in the first message, which the summary replaced.
        this.firstPrompt = true;
        this.emit({ type: "compacted", trigger: "manual", preTokens: 0 });
      }
      this.endTurn(done ? "completed" : "error");
    } else if (this.typingRefused) this.typingStopped();
    else return false;
    return true;
  }

  protected override finish(reason: string): void {
    if (!this.capacity || this.interrupting) return super.finish(reason);
    this.emit({ type: "error", code: "overloaded", message: this.capacity, retryable: true });
    this.endTurn("error");
  }

  /** agy failed because Google wants the account verified (T-417). */
  private verifies(f: AgyFailure): boolean {
    return f.code === "verify_required" || (!this.backend.away && f.code === "api_error" && refusedAccount(this.dir, this.pid) !== undefined);
  }

  /** agy could not go on, for a reason of its API. */
  private gaveUp(f: AgyFailure): void {
    if (!this.backend.away && this.verifies(f)) {
      const message = (f.code === "verify_required" && f.message) || refusedAccount(this.dir, this.pid) || "Account verification is required";
      this.emit({ type: "error", code: "verify_required", message, retryable: false, account: agyAccount(this.dir, this.pid) });
      return this.endTurn("error");
    }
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
      this.cancel();
    }, this.backend.retryPollMs);
    this.retryPoll.unref?.();
  }

  protected override turnStarting(): void {
    this.capacity = "";
    this.typingRefused = false;
    this.watchRetries();
  }

  protected override turnEnding(): void {
    this.compacting = false;
    clearInterval(this.retryPoll);
    clearTimeout(this.stopTimer);
  }

  // ---- SessionHandle -----------------------------------------------------------------------------

  /** agy's agent that leaves the repository's own config alone (`limited.ts`) has no `compact` command. */
  cannotCompact(): string | undefined {
    return this.slash.includes("compact") ? undefined : "agy has no command to compact this chat";
  }

  async compact(): Promise<void> {
    if (this.reloading) await this.reloaded();
    this.beginTurn();
    this.compacting = true;
    this.prompt("/compact");
  }

  async send(msg: UserMessage): Promise<void> {
    this.stopped = false;
    if (this.reloading) await this.reloaded();
    this.beginTurn();
    if (this.stopped) return this.endTurn("interrupted");
    // 5ilence's instructions lead the first message (no ACP system prompt field the adapter relies on).
    const servers = this.limited && this.core && (this.firstPrompt || this.tellTools) ? [[this.core.server, [...(this.start.coreTools ?? []).map((t) => t.name), WAIT_TOOL]] as const, ...(this.shared?.names() ?? [])] : [];
    const intro = [...(this.firstPrompt ? [this.start.systemAppend, this.start.personal] : []), ...servers.map(([server, names]) => toolsNote(this.dir, server, [...names]))].filter(Boolean).join("\n\n");
    this.tellTools = false;
    const text = intro ? `${intro}\n\n---\n\n${msg.text}` : msg.text;
    this.firstPrompt = false;
    this.prompt(text, msg.images);
  }

  async refusesImages(): Promise<string | undefined> {
    return this.images ? undefined : "This version of agy cannot read images. Update it or pick another AI, or send the message without them.";
  }

  async setMode(_mode: Mode): Promise<void> {
    // The core enforces Ask/Plan through `decide`; agy's own modes are not used (plan mode writes plan files).
  }

  override async interrupt(): Promise<void> {
    this.stopped = true;
    return super.interrupt();
  }

  override async close(): Promise<void> {
    clearInterval(this.retryPoll);
    await super.close();
    this.shared?.close();
  }
}
