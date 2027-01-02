// Codex CLI backend through `codex app-server` (JSON-RPC over stdio; ADR 0007, docs/adapters/codex-app-server.md).
// The core decides every tool call: Codex runs with `approvalPolicy: "untrusted"`, so every command and
// file change is a server → client approval request that waits for `hooks.decide`. A failure is a decline,
// an unknown request is a JSON-RPC error, never an approval.
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { REPLIES_NOTE, REPLIES_TOOL } from "../../replies/replies.js";
import { STEPS_NOTE, STEPS_TOOL } from "../../steps/steps.js";
import { SETTINGS_FILES } from "../../repoConfig/review.js";
import type { Backend, BackendErrorCode, BackendEvent, BackendHooks, BackendModel, Capabilities, Connector, CoreTool, CoreToolImage, CoreToolResult, Decision, Effort, HistoryItem, Mode, SessionHandle, StartOptions, ToolCall, UserMessage } from "../types.js";
import { cannotRead, CliNotFoundError, LoginNeeded, SessionBusy } from "../types.js";
import { type CodexAccount, ownDatabase } from "../../accounts/codexHome.js";
import { onPath } from "../shared/onPath.js";
import { METHOD_NOT_FOUND, RpcError, RpcPeer, type RpcProcess } from "../shared/jsonRpc.js";
import { agentsMd } from "./agentsMd.js";
import { toCodexHistory } from "./history.js";
import { BackgroundTasks } from "../shared/background.js";
import { coreToolSchema } from "../shared/coreToolSchema.js";
import { SharedServers } from "./sharedMcp.js";
import { commandCall, coreToolCall, fileChangeCalls, hasReservedName, itemEnd, itemStart, mcpCall, mcpToolName, planCall, type CodexFileChange } from "./toolMap.js";

export type SpawnFn = (env: NodeJS.ProcessEnv) => RpcProcess;

export interface CodexBackendOptions {
  /** Injected in tests (fake app-server); defaults to spawning `codex app-server`. */
  spawnFn?: SpawnFn;
  /** Environment for the child (default `process.env`; Codex reads its own login from `~/.codex`). */
  env?: NodeJS.ProcessEnv;
  /** The added account Codex runs on (T-418.1), `id` or the one in use; none = the login of `env`. */
  account?: (id?: string) => Promise<CodexAccount | undefined>;
  /**
   * An away job (T-280.5): 5ilence's own sandbox is around Codex, and nobody answers. Codex builds none inside it, trusts nothing of
   * the repository, hears why a call was refused, and a call it did not ask about stops the turn.
   */
  away?: true;
}

export const CODEX_CAPABILITIES: Capabilities = {
  interrupt: true,
  resume: true,
  fork: false,
  setMode: true,
  setModel: true,
  partialText: true,
  cost: "none",
  quotaEvents: true,
  decide: "callback",
  images: true,
  externalSessions: false,
  // `submit_plan` through `dynamicTools`; Codex keeps it across `thread/resume` (checked live on 0.173.0, T-113).
  planTool: true,
  searchUnasked: true,
  historyTellsEnd: true,
  sharedMcp: true,
  // Outside Windows it runs commands it holds for safe without asking, so the core cannot say what they brought in.
  ...(process.platform === "win32" ? { tellsOutside: true as const } : {}),
  browserTools: true,
};

/** Codex version the request/notification names were checked against (ADR 0007 → Đã kiểm). */
const CHECKED_VERSION = "0.173.0";

const NOT_FOUND_HINT = "Codex CLI not found: install it (`npm i -g @openai/codex`) and run `codex login`.";

/** Output of a call refused by `hasReservedName`: Codex itself reports "user rejected", which the user never did. */
const CONNECTOR_STATUS: Partial<Record<string, Connector["status"]>> = { starting: "connecting", ready: "connected", failed: "failed" };
const RESERVED_NAME_REASON = "refused by 5ilence: this MCP server's name gives tool names reserved for 5ilence's own tools; rename the server in the Codex config";

/** The longest a chat waits for the lock of the process that had it, and a closed one for its process to end. */
const LOCK_MS = 5_000;
const CLOSE_MS = 3_000;

const WIN = process.platform === "win32";
const PROGRAM = WIN ? "codex.cmd" : "codex";

export function defaultSpawn(env: NodeJS.ProcessEnv): RpcProcess {
  // On Windows `codex` is an npm `.cmd` shim, which needs a shell; the arguments are fixed, nothing from the user.
  return spawn(PROGRAM, ["app-server"], { stdio: ["pipe", "pipe", "pipe"], shell: WIN, windowsHide: true, env });
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];
const asEffort = (v: unknown): Effort | undefined => (EFFORTS.includes(v as Effort) ? (v as Effort) : undefined);

/** `model/list` of an app-server (T-132): visible models, with the efforts each takes. */
export async function listCodexModels(rpc: RpcPeer, hidden = false): Promise<BackendModel[]> {
  const out: BackendModel[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res = await rpc.request<{ data?: Array<Record<string, unknown>>; nextCursor?: string | null }>("model/list", { ...(cursor ? { cursor } : {}), ...(hidden ? { includeHidden: true } : {}) });
    for (const m of res?.data ?? []) {
      if ((m.hidden === true && !hidden) || typeof m.id !== "string") continue;
      const efforts = (Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : [])
        .map((e) => asEffort((e as Record<string, unknown>)?.reasoningEffort))
        .filter((e): e is Effort => Boolean(e));
      const def = asEffort(m.defaultReasoningEffort);
      const vision = !Array.isArray(m.inputModalities) || m.inputModalities.includes("image");
      out.push({ id: m.id, label: str(m.displayName) || m.id, efforts, ...(def ? { defaultEffort: def } : {}), ...(m.isDefault === true ? { isDefault: true } : {}), ...(vision ? {} : { vision }) });
    }
    cursor = str(res?.nextCursor) || undefined;
    if (!cursor) break;
  }
  return out;
}

export class CodexBackend implements Backend {
  readonly info = { id: "codex", name: "Codex", about: "OpenAI Codex", version: CHECKED_VERSION, capabilities: CODEX_CAPABILITIES, repoConfig: SETTINGS_FILES };

  constructor(private readonly opts: CodexBackendOptions = {}) {}

  installed(): Promise<boolean> {
    return onPath(PROGRAM, this.opts.env);
  }

  /** Every start of Codex takes its folder from here. */
  private async at(account?: string): Promise<{ env: NodeJS.ProcessEnv; home?: string }> {
    return (await this.opts.account?.(account)) ?? { env: this.opts.env ?? process.env };
  }

  /** Models without a chat (T-132): a short app-server, `initialize` → `model/list`. */
  async listModels(account?: string): Promise<BackendModel[]> {
    const rpc = new RpcPeer((this.opts.spawnFn ?? defaultSpawn)((await this.at(account)).env), { onRequest: async () => ({}), onNotify: () => {}, onExit: () => {} });
    try {
      await rpc.request("initialize", { clientInfo: { name: "silence", title: "5ilence", version: "0.1.0" }, capabilities: { experimentalApi: true } });
      rpc.notify("initialized");
      return await listCodexModels(rpc);
    } finally {
      rpc.close();
    }
  }

  /**
   * The thread's own history (T-123): a short app-server, `thread/read` with its turns. Nothing runs:
   * a server request on this connection is refused.
   */
  async history(backendSessionId: string): Promise<HistoryItem[]> {
    const rpc = new RpcPeer((this.opts.spawnFn ?? defaultSpawn)((await this.at()).env), {
      onRequest: async (m) => {
        throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${m}`);
      },
      onNotify: () => {},
      onExit: () => {},
    });
    try {
      await rpc.request("initialize", { clientInfo: { name: "silence", title: "5ilence", version: "0.1.0" }, capabilities: { experimentalApi: true } });
      rpc.notify("initialized");
      const res = await rpc.request<{ thread?: { turns?: unknown } }>("thread/read", { threadId: backendSessionId, includeTurns: true });
      return toCodexHistory(res?.thread?.turns, (t) => t === PLAN_TURN_NOTE || t.startsWith(REFUSED_HEAD));
    } finally {
      rpc.close();
    }
  }

  async start(start: StartOptions, hooks: BackendHooks): Promise<SessionHandle> {
    const { env, home } = await this.at(start.account);
    if (start.signal?.aborted) throw new Error("Codex could not start: stopped");
    const s = new CodexSession(start, hooks, { ...this.opts, env }, home);
    await s.open();
    return s;
  }
}

/** Codex sandbox for a 5ilence work mode (the core enforces Ask/Plan too; this is the second wall). */
export const sandboxOf = (mode: Mode) => (mode === "agent" ? "workspace-write" : "read-only");
export const sandboxPolicyOf = (mode: Mode) => (mode === "agent" ? { type: "workspaceWrite" } : { type: "readOnly" });

/**
 * `projects` of the thread's config: the repository is not trusted, whatever `~/.codex/config.toml` says (T-321). In a trusted one
 * its `.codex/rules` let commands run without a question, and its MCP servers start. Codex itself writes that trust down when a
 * thread opens with a sandbox that may write. It looks folders up in lower case on Windows, and those above the chat's too.
 */
export function untrusted(cwd: string): Record<string, { trust_level: "untrusted" }> {
  const start = [path.resolve(cwd)];
  try {
    start.push(realpathSync.native(cwd));
  } catch {
    /* no such folder: Codex says so */
  }
  const out: Record<string, { trust_level: "untrusted" }> = {};
  for (const from of start) {
    for (let dir = from, last = ""; dir !== last; last = dir, dir = path.dirname(dir)) for (const key of [dir, dir.toLowerCase()]) out[key] = { trust_level: "untrusted" };
  }
  return out;
}

/**
 * The adapter's own plan tool (T-113), like Claude's `ExitPlanMode`: the core sees `submit_plan { markdown }`
 * and shows the plan for approval. Declared on every thread, so a chat switched to Plan later has it.
 */
export const SUBMIT_PLAN_TOOL = {
  type: "function",
  name: "submit_plan",
  description:
    "Hand in your implementation plan for the user to review. Call it in Plan mode once the plan is ready, with the whole plan in Markdown, then end your turn. Do not call it to answer a question.",
  inputSchema: {
    type: "object",
    properties: { markdown: { type: "string", description: "The whole plan, in Markdown." } },
    required: ["markdown"],
    additionalProperties: false,
  },
};

/** Starts the text that tells Codex why a file change did not run (`tellWhy`, T-274); `toCodexHistory` leaves it out. */
export const REFUSED_HEAD = "[5ilence] Your last file change did not run, and the user did not refuse it:";

/** The same for any call of an away job. */
const AWAY_REFUSED = "[5ilence] Your last call did not run, and no person refused it:";

/** How long a declined change waits for Codex to take that text. */
const STEER_WAIT_MS = 5000;
const ACCOUNT_WAIT_MS = 5000;

/** Sent before the user's text in a Plan turn: Codex has no Plan mode of its own to tell it. */
export const PLAN_TURN_NOTE =
  "[5ilence] This turn runs in Plan mode: read-only (reading, searching, read-only commands). Investigate, then hand in the plan with the `submit_plan` tool and end your turn. If the user only asks a question, answer it without `submit_plan`.";

const str = (v: unknown) => (typeof v === "string" ? v : "");

function errorCode(info: unknown): BackendErrorCode {
  switch (typeof info === "string" ? info : "") {
    case "usageLimitExceeded":
      return "quota_exhausted";
    case "rateLimitExceeded":
      return "rate_limited";
    case "serverOverloaded":
      return "overloaded";
    case "unauthorized":
      return "auth_required";
    default:
      return "internal";
  }
}

/**
 * Codex gave up on its API: no way to it, or it is overloaded (what 0.178 sends: `away.live.test.ts`). `retried`: why it tried
 * for the last time. At the end some failures are only `other`, with words that depend on what it was doing.
 */
function outageOf(info: unknown, retried: unknown): "network" | "overloaded" | undefined {
  if (info === "serverOverloaded" || info === "internalServerError") return "overloaded";
  if (info === "other") return retried === undefined || retried === "other" ? undefined : outageOf(retried, undefined);
  if (typeof info !== "object" || info === null) return undefined;
  const failure = Object.entries(info).find(([k]) => /^(httpConnectionFailed|responseStreamConnectionFailed|responseStreamDisconnected|responseTooManyFailedAttempts)$/.test(k))?.[1] as { httpStatusCode?: unknown } | undefined;
  if (!failure) return undefined;
  const status = failure.httpStatusCode;
  return typeof status !== "number" ? "network" : status === 429 || status >= 500 ? "overloaded" : undefined;
}

interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens?: number;
}

class CodexSession implements SessionHandle {
  private readonly rpc: RpcPeer;
  private threadId = "";
  private turnId = "";
  private model = "";
  private mode: Mode;
  /** Sandbox to send with the next `turn/start` after `setMode`. */
  private modeChanged = false;
  /** Whether the thread was opened with web search (T-334); Codex reads that only then. */
  private searches = false;
  private turnStartedAt = 0;
  private running = false;
  /** The running turn is a compaction the core asked for (T-344). */
  private compacting = false;
  private closed = false;
  /** Its own process ended: until then it holds the chat's lock. */
  private readonly gone: Promise<void>;
  /** The process ended by itself, not by `close` (T-268). */
  private processExited = false;
  private interrupting = false;
  /** Ids of MCP calls sent to `decide` (item ids, or `elicit-n` when no item matched), until the item completes. */
  private readonly decidedMcp = new Set<string>();
  private elicitSeq = 0;
  /** Why those of `decidedMcp` were refused, where Codex's own words ("user rejected") would mislead. */
  private readonly refusedMcp = new Map<string, string>();
  /** The user's shared MCP servers (T-379.3), from `open` on. */
  private shared: SharedServers | undefined;
  /** Items seen in `item/started` (file changes: the approval request carries only the item id). */
  private readonly items = new Map<string, Record<string, unknown>>();
  /** Commands of this thread that did not end yet, by item id; `since` = when it was let run. */
  private readonly commands = new Map<string, { command: string; since: number }>();
  /** Of them, those Codex did not have any more after a turn, though it never told their end. */
  private readonly goneCommands = new Set<string>();
  /** Of them, those somebody ends: they come back as failed. */
  private readonly stopping = new Set<string>();
  private readonly background = new BackgroundTasks((e) => this.emit(e));
  /** MCP servers Codex said it starts for this thread. */
  private readonly servers = new Map<string, Connector["status"]>();
  /** Commands and file changes sent to `decide`, until the item completes. */
  private readonly decidedItems = new Set<string>();
  private readonly away: boolean;
  /** `codexErrorInfo` of the last failure after which Codex tried again; not there once something went on. */
  private retried: unknown;
  private usageTotal: Usage | undefined;
  private usageAtTurnStart: Usage | undefined;
  private version = "";
  /** Model / effort to send with the next `turn/start` (T-132); Codex keeps them for later turns. */
  private nextPick: { model?: string; effort?: Effort } = {};

  constructor(
    private readonly start: StartOptions,
    private readonly hooks: BackendHooks,
    opts: CodexBackendOptions,
    /** Folder of the added account it runs on. */
    private readonly home?: string,
  ) {
    this.mode = start.mode;
    this.away = opts.away === true;
    // `thread/start` takes the model; the effort goes with the first turn.
    if (start.effort) this.nextPick = { effort: start.effort };
    let proc: RpcProcess;
    const spawnFn = opts.spawnFn ?? defaultSpawn;
    try {
      proc = spawnFn(opts.env ?? process.env);
    } catch (e) {
      throw new CliNotFoundError(`${NOT_FOUND_HINT} (${e instanceof Error ? e.message : String(e)})`);
    }
    this.gone = new Promise((r) => {
      proc.on("exit", () => r());
      proc.on("error", () => r());
    });
    this.rpc = new RpcPeer(proc, {
      onRequest: (m, p) => this.onRequest(m, (p ?? {}) as Record<string, unknown>),
      onNotify: (m, p) => this.onNotify(m, (p ?? {}) as Record<string, unknown>),
      onExit: (reason) => this.onExit(reason),
    });
    start.signal?.addEventListener("abort", () => this.rpc.close(), { once: true });
  }

  /** initialize → thread/start (or thread/resume); emits `ready`. Throws with a clear reason. */
  async open(): Promise<void> {
    const s = this.start;
    let account = "";
    try {
      const init = await this.rpc.request<Record<string, unknown>>("initialize", {
        clientInfo: { name: "silence", title: "5ilence", version: "0.1.0" },
        // `dynamicTools` (core tools and `submit_plan`) need the experimental API.
        capabilities: { experimentalApi: true },
      });
      this.version = str(init?.userAgent);
      // By now Codex has its database, and no chat is in it yet.
      if (this.home && (await ownDatabase(this.home))) throw new LoginNeeded("Codex keeps the chats of this account apart", "this version of Codex cannot share chats between accounts: use the terminal's login in Settings → Accounts");
      this.rpc.notify("initialized");
      // Not before Codex answered: a program that is missing says so first.
      this.shared = await SharedServers.open(this.away ? undefined : s.mcp, s.sessionId);
      // Codex leaves AGENTS.md out of a repository it does not trust; an away job does not say so and has it from Codex.
      const instructions = [s.systemAppend, s.personal, this.away || s.projectConfig === false ? "" : agentsMd(s.cwd)].filter(Boolean).join("\n\n");
      const common = {
        cwd: s.cwd,
        approvalPolicy: "untrusted",
        // Not an AI of Codex's own, which some accounts have as the default.
        approvalsReviewer: "user",
        // Opened with a sandbox that may write, Codex trusts the repository and takes its rules, which let commands run unasked.
        sandbox: this.away ? "read-only" : sandboxOf(s.mode),
        ...(s.model ? { model: s.model } : {}),
        ...(instructions ? { developerInstructions: instructions } : {}),
        config: await this.threadConfig(),
      };
      const tools = { dynamicTools: [...(s.coreTools ?? []).map((t) => ({ type: "function", name: t.name, description: t.description, inputSchema: coreToolSchema(t) })), ...(this.away ? [] : [SUBMIT_PLAN_TOOL])] };
      const res = s.resume
        ? await this.resume({ threadId: s.resume.backendSessionId, ...common, ...(this.away ? { excludeTurns: true } : {}) })
        : await this.rpc.request<Record<string, unknown>>("thread/start", { ...common, ...tools });
      const thread = (res?.thread ?? {}) as Record<string, unknown>;
      this.threadId = str(thread.id) || s.resume?.backendSessionId || "";
      this.model = str(res?.model);
      if (this.away) account = await this.accountName();
    } catch (e) {
      this.rpc.close();
      this.shared?.close();
      if (e instanceof SessionBusy || e instanceof LoginNeeded) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      if (/ENOENT|is not recognized|command not found/i.test(msg)) throw new CliNotFoundError(`${NOT_FOUND_HINT} (${msg})`);
      throw new Error(`Codex could not start: ${msg}`);
    }
    this.emit({ type: "ready", backendSessionId: this.threadId, model: this.model, tools: [...(s.coreTools ?? []).map((t) => t.name), ...(this.away ? [] : [SUBMIT_PLAN_TOOL.name])], backendVersion: this.version, auth: { source: "codex", ...(account ? { account } : {}) } });
  }

  /** `thread/resume`; while the process that had the chat before still ends, Codex refuses it. */
  private async resume(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    for (const until = Date.now() + LOCK_MS; ; ) {
      try {
        return await this.rpc.request<Record<string, unknown>>("thread/resume", params);
      } catch (e) {
        if (!(e instanceof RpcError) || !/already has an active writer/i.test(e.message)) throw e;
        if (Date.now() >= until) throw new SessionBusy("this chat is open in another Codex (a terminal?): close it there, then send again");
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  /** Codex does not ask about a search, so the core cannot refuse one: only in Agent, and nowhere unless the core says so (T-334). */
  private maySearch(): boolean {
    return !this.away && this.mode === "agent" && this.start.webSearch?.() === true;
  }

  outdated(): boolean {
    // Codex reads the MCP servers only when it opens a thread, and that ends the commands which run in the background: those come first.
    return this.searchChanged() || ([...this.commands.keys()].every((id) => this.goneCommands.has(id)) && this.shared?.changed() === true);
  }

  private searchChanged(): boolean {
    return this.searches !== this.maySearch();
  }

  /**
   * Config overrides for thread/start and thread/resume (T-204). Codex sends no approval request for its web
   * search or for MCP tools with `readOnlyHint`, so: web search off unless `maySearch` (then as the user has it in
   * Codex: its default is OpenAI's index, no live pages), and every MCP server the user configured (plus ChatGPT apps) asks before each tool call. Only names Codex has can be overridden (an unknown name
   * fails the thread), so they come from `config/read`; a failure there leaves the safety net in `onNotify`.
   * Without `cwd`: the repository's own servers are not loaded (`untrusted`), so their names are unknown ones.
   */
  private async threadConfig(): Promise<Record<string, unknown>> {
    const s = this.start;
    this.searches = this.maySearch();
    const config: Record<string, unknown> = {
      // A repo config the user did not approve: do not load its AGENTS.md (docs/adapters/codex-app-server.md).
      ...(s.projectConfig === false ? { project_doc_max_bytes: 0 } : {}),
      ...(this.searches ? {} : { web_search: "disabled" }),
      "apps._default.default_tools_approval_mode": "prompt",
      // What is typed into a running command is not asked about: `bash`, and then `git push`. Without a terminal its input is closed.
      "features.unified_exec_tty": false,
      // An away job has a CODEX_HOME without trust, and opens read-only so that none is written.
      ...(this.away ? {} : { projects: untrusted(s.cwd) }),
      ...this.shared?.config,
    };
    try {
      const res = await this.rpc.request<{ config?: { mcp_servers?: Record<string, unknown> | null } }>("config/read", {});
      // Codex server names are [A-Za-z0-9_-]; a name a dotted key cannot address is left to the safety net.
      for (const name of Object.keys(res?.config?.mcp_servers ?? {})) if (/^[\w-]+$/.test(name)) config[`mcp_servers.${name}.default_tools_approval_mode`] = "prompt";
    } catch {
      /* open without server overrides: an undecided MCP call still stops the turn */
    }
    return config;
  }

  /** Whom it is signed in as. Without a network the answer takes long, and is not worth it. */
  private async accountName(): Promise<string> {
    const asked = this.rpc.request<{ account?: { email?: unknown } }>("account/read", {}).then((r) => str(r?.account?.email), () => "");
    return Promise.race([asked, new Promise<string>((r) => setTimeout(() => r(""), ACCOUNT_WAIT_MS).unref())]);
  }

  /** A tool ran that the core never decided (T-204): stop the turn and say so; its output already taints the chat. */
  private stopUndecided(tool: string): void {
    this.stop(`Codex ran ${tool} without asking 5ilence, so the turn was stopped.`);
  }

  private shown(item: Record<string, unknown>): Record<string, unknown> {
    return this.shared?.shown(item) ?? item;
  }

  private stop(message: string): void {
    this.emit({ type: "error", code: "internal", message, retryable: false });
    void this.interrupt();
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
      return { action: "deny", reason: `harness unavailable: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /**
   * `decline` has no room for a reason and Codex tells its model the user said no, so a refusal the model
   * should act on (T-274) goes into the running turn as text, before the answer. False when Codex did not take it.
   */
  private async tellWhy(reason: string, head = REFUSED_HEAD): Promise<boolean> {
    if (!this.turnId) return false;
    const sent = this.rpc.request("turn/steer", { threadId: this.threadId, expectedTurnId: this.turnId, input: [{ type: "text", text: `${head} ${reason}` }] });
    let timer: NodeJS.Timeout | undefined;
    const told = await Promise.race([sent.then(() => true, () => false), new Promise<boolean>((r) => (timer = setTimeout(() => r(false), STEER_WAIT_MS)))]);
    clearTimeout(timer);
    return told;
  }

  // ---- server → client requests --------------------------------------------------------------

  private async onRequest(method: string, p: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "item/commandExecution/requestApproval": {
        const call = commandCall(p, this.start.cwd);
        this.decidedItems.add(str(p.itemId));
        // Text for a program that runs already: whatever the command line says, it is not what would be run.
        if (p.kind === "writeStdin") return { decision: "decline" };
        const d = await this.decide(call);
        const c = this.commands.get(str(p.itemId));
        if (c) c.since = Date.now();
        if (this.away && d.action === "deny" && !d.interrupt) await this.tellWhy(d.reason, AWAY_REFUSED);
        return { decision: d.action === "deny" ? (d.interrupt ? "cancel" : "decline") : "accept" };
      }
      case "item/fileChange/requestApproval": {
        const itemId = str(p.itemId);
        const changes = (this.items.get(itemId)?.changes as CodexFileChange[] | undefined) ?? [];
        // No item seen: nothing to judge, so no approval.
        if (!changes.length) return { decision: "decline" };
        this.decidedItems.add(itemId);
        for (const call of fileChangeCalls(itemId, changes, this.start.cwd, p.grantRoot)) {
          const d = await this.decide(call);
          if (d.action === "deny") {
            // Not told, Codex could send the same patch again, which an "Always allow" would let through: end the turn.
            const told = this.away && !d.interrupt ? await this.tellWhy(d.reason, AWAY_REFUSED) : !d.retry || (await this.tellWhy(d.reason));
            return { decision: d.interrupt || (!told && d.retry) ? "cancel" : "decline" };
          }
        }
        return { decision: "accept" };
      }
      case "item/permissions/requestApproval":
        // 5ilence does not widen Codex's sandbox mid-turn: grant nothing.
        return { permissions: {}, scope: "turn" };
      case "mcpServer/elicitation/request": {
        const call = mcpCall(p, this.start.cwd, "");
        if (!call) return { action: "decline" };
        const { item, open } = this.mcpItemFor(call);
        call.callId = item ? str(item.id) : `elicit-${++this.elicitSeq}`;
        // A question without the arguments (not seen so far): the item has them, and what is judged must be what runs.
        const meta = (p._meta ?? {}) as Record<string, unknown>;
        if (meta.tool_params == null && meta.arguments == null && open.some((i) => i.arguments != null)) {
          call.args = open.length === 1 ? (open[0]!.arguments as Record<string, unknown>) : { one_of: open.map((i) => i.arguments) };
          call.raw = { ...call.raw, input: call.args };
        }
        this.decidedMcp.add(call.callId);
        if (call.mcp && hasReservedName(call.mcp.server, call.mcp.tool)) {
          this.refusedMcp.set(call.callId, RESERVED_NAME_REASON);
          return { action: "decline", content: {} };
        }
        // Only now: the item above goes by the name Codex uses.
        const shared = call.mcp && this.shared?.of(call.mcp.server);
        if (shared && call.mcp) {
          call.name = mcpToolName(shared.name, call.mcp.tool);
          call.raw = { ...call.raw, tool: call.name };
          call.mcp = { ...call.mcp, server: shared.name, shared: shared.id };
        }
        const d = await this.decide(call);
        if (shared && d.action === "deny") this.refusedMcp.set(call.callId, d.reason);
        return { action: d.action === "deny" ? "decline" : "accept", content: {} };
      }
      case "item/tool/call":
        return p.tool === SUBMIT_PLAN_TOOL.name ? this.submitPlan(p) : this.runCoreTool(p);
      case "item/tool/requestUserInput":
        // Questions to the user from Codex: not wired yet (T-103.5, Codex as the chat's AI).
        return { answers: {} };
      default:
        throw new RpcError(METHOD_NOT_FOUND, `5ilence does not handle ${method}`);
    }
  }

  /**
   * The open `mcpToolCall` item an approval request is about (Codex starts the item, then asks): same server and
   * tool, not decided yet, same arguments first. Its id becomes the call id, so audit and `tool.start` join.
   */
  private mcpItemFor(call: ToolCall): { item?: Record<string, unknown> | undefined; open: Array<Record<string, unknown>> } {
    const open = [...this.items.values()].filter((i) => i.type === "mcpToolCall" && str(i.server) === call.mcp?.server && str(i.tool) === call.mcp?.tool && !this.decidedMcp.has(str(i.id)));
    const args = JSON.stringify(call.args);
    const item = open.find((i) => JSON.stringify(i.arguments ?? {}) === args) ?? open[0];
    return { item, open };
  }

  /** `submit_plan`: the core shows the plan on `decide` (in Plan it answers deny + "end your turn"). */
  private async submitPlan(p: Record<string, unknown>): Promise<unknown> {
    const call = planCall(p, this.start.cwd);
    this.emit({ type: "tool.start", callId: call.callId, name: call.name, args: call.args });
    const d = await this.decide(call);
    const text = d.action === "deny" ? d.reason : "Plan submitted.";
    this.emit({ type: "tool.end", callId: call.callId, ok: d.action !== "deny", output: text, untrusted: false });
    return { success: d.action !== "deny", contentItems: [{ type: "inputText", text }] };
  }

  /** A core tool (`delegate`) Codex called through `dynamicTools`: decide, run, answer. */
  private async runCoreTool(p: Record<string, unknown>): Promise<unknown> {
    const call = coreToolCall(p, this.start.cwd, this.threadId);
    const tool = this.start.coreTools?.find((t) => t.name === call.name);
    // Images (a browser screenshot, T-152.4) go to the model as `inputImage` data URLs after the text.
    const reply = (text: string, success: boolean, images: CoreToolImage[] = []) => ({
      success,
      contentItems: [{ type: "inputText", text }, ...images.map((i) => ({ type: "inputImage", imageUrl: `data:${i.mimeType};base64,${i.data}` }))],
    });
    if (!tool) return reply(`unknown tool ${call.name}`, false);
    const d = await this.decide(call);
    if (d.action === "deny") return reply(`denied by 5ilence: ${d.reason}`, false);
    this.emit({ type: "tool.start", callId: call.callId, name: call.name, args: call.args });
    let out: CoreToolResult;
    try {
      out = await tool.run(d.action === "modify" ? d.input : call.args);
    } catch (e) {
      out = { text: e instanceof Error ? e.message : String(e), isError: true };
    }
    this.emit({ type: "tool.end", callId: call.callId, ok: !out.isError, output: out.text.slice(0, 8000), untrusted: false });
    return reply(out.text, !out.isError, out.images);
  }

  // ---- notifications ---------------------------------------------------------------------------

  private onNotify(method: string, p: Record<string, unknown>): void {
    // Agents that Codex starts talk on the same connection. Their calls count; what they say and how they end is not this chat's.
    if (typeof p.threadId === "string" && this.threadId && p.threadId !== this.threadId && !this.isCall(p)) return;
    if (method.startsWith("item/")) this.retried = undefined;
    switch (method) {
      case "item/agentMessage/delta":
        if (p.delta) this.emit({ type: "text.delta", text: str(p.delta) });
        return;
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta":
        if (p.delta) this.emit({ type: "thinking.delta", text: str(p.delta) });
        return;
      case "item/started": {
        const item = (p.item ?? {}) as Record<string, unknown>;
        this.items.set(str(item.id), item);
        // What a search is about comes only with its end: it is shown then.
        const s = item.type === "webSearch" ? null : itemStart(this.shown(item));
        if (s) this.emit({ type: "tool.start", ...s });
        // Not of an agent that Codex started: the list of this thread does not have those.
        if (s && item.type === "commandExecution" && !this.away && (!p.threadId || p.threadId === this.threadId)) this.commands.set(s.callId, { command: str(s.args.command), since: Date.now() });
        return;
      }
      case "item/completed": {
        const item = (p.item ?? {}) as Record<string, unknown>;
        this.items.delete(str(item.id));
        if (item.type === "agentMessage") {
          this.emit({ type: "message", role: "assistant", content: [{ type: "text", text: str(item.text) }], messageId: str(item.id) });
          return;
        }
        if (item.type === "webSearch") return this.onSearch(item);
        if (item.type === "contextCompaction") {
          this.emit({ type: "compacted", trigger: this.compacting ? "manual" : "auto", preTokens: 0 });
          return;
        }
        const e = itemEnd(item);
        const why = this.refusedMcp.get(str(item.id));
        this.refusedMcp.delete(str(item.id));
        if (e) this.emit({ type: "tool.end", ...e, ...(why !== undefined && !e.ok ? { output: why } : {}) });
        if (e && this.commands.delete(e.callId)) this.background.end(e.callId, this.stopping.delete(e.callId) ? "stopped" : e.ok ? "finished" : "failed");
        // Safety net (T-204): an MCP call the core never decided still ran.
        // The same for commands and file changes (T-321). Outside Windows, Codex runs a command it knows to be safe without asking.
        const asks = item.type === "fileChange" || (item.type === "commandExecution" && (this.away || process.platform === "win32"));
        if (!this.decidedItems.delete(str(item.id)) && asks && item.status !== "declined") this.stopUndecided(item.type === "fileChange" ? "a file change" : `a command (${str(item.command).slice(0, 200)})`);
        if (item.type === "mcpToolCall" && !this.decidedMcp.delete(str(item.id))) {
          const { server, tool } = this.shown(item);
          this.stopUndecided(mcpToolName(str(server), str(tool)));
        }
        return;
      }
      case "item/commandExecution/terminalInteraction":
        // Ctrl-C only ends the command.
        if (str(p.stdin).includes("\u0003") && this.commands.has(str(p.itemId))) this.stopping.add(str(p.itemId));
        if (str(p.stdin).replaceAll("\u0003", "")) this.stopUndecided("input for a running command");
        return;
      case "thread/tokenUsage/updated": {
        const usage = p.tokenUsage as { total?: Usage; last?: Partial<Usage> & { totalTokens?: number }; modelContextWindow?: number | null } | undefined;
        const u = usage?.total;
        if (u) this.usageTotal = u;
        // Of an earlier turn, said after a resume: this one counts from there.
        if (u && this.running && typeof p.turnId === "string" && p.turnId !== this.turnId) this.usageAtTurnStart = u;
        // `last` = the last model call, so what the thread holds; `total` counts the history again on every call.
        const { last, modelContextWindow: window } = usage ?? {};
        void this.findBackground();
        if (last?.inputTokens) this.emit({ type: "cache", read: last.cachedInputTokens ?? 0, total: last.inputTokens });
        if (last?.totalTokens && window) this.emit({ type: "context", used: last.totalTokens, window, ...(last.inputTokens ? { input: last.inputTokens } : {}), model: this.model });
        return;
      }
      case "mcpServer/startupStatus/updated": {
        const name = p.name === "codex_apps" ? "ChatGPT apps" : str(p.name); // Codex's own server for them
        const status = p.failureReason === "reauthenticationRequired" ? "needs_auth" : CONNECTOR_STATUS[str(p.status)];
        if (status) this.servers.set(name, status);
        else this.servers.delete(name);
        return;
      }
      case "account/rateLimits/updated":
        this.onRateLimits((p.rateLimits ?? {}) as Record<string, unknown>);
        return;
      case "error": {
        if (p.willRetry === true) {
          this.retried = (p.error as { codexErrorInfo?: unknown } | undefined)?.codexErrorInfo;
          return;
        }
        const err = (p.error ?? {}) as { message?: string; codexErrorInfo?: unknown };
        // No login: Codex sends the API's 401 without the `unauthorized` tag (seen on 0.173, T-173).
        const named = errorCode(err.codexErrorInfo) === "internal" && /\b401 Unauthorized\b/i.test(str(err.message)) ? "auth_required" : errorCode(err.codexErrorInfo);
        // An away job asks once more after an answer it cannot use (T-307); the chat keeps its card.
        const code = this.away && named === "internal" ? "api_error" : named;
        this.emit({ type: "error", code, message: code === "auth_required" ? (this.home ? "this Codex account is signed out: add it again in Settings → Accounts, or use another one" : "Codex login required: run `codex login`") : str(err.message) || "Codex error", retryable: code === "rate_limited" || code === "overloaded" });
        return;
      }
      case "turn/completed":
        this.onTurnCompleted((p.turn ?? {}) as Record<string, unknown>);
        void this.findBackground();
        return;
      default:
        return; // other notifications (realtime, hooks, fs…) are not used
    }
  }

  /** Codex's own list of commands that run. It also has those Codex waits for. */
  private async terminals(): Promise<Array<{ itemId?: unknown; processId?: unknown }>> {
    const out: Array<{ itemId?: unknown; processId?: unknown }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this.rpc.request<{ data?: typeof out; nextCursor?: string | null }>("thread/backgroundTerminals/list", { threadId: this.threadId, ...(cursor ? { cursor } : {}) });
      out.push(...(res?.data ?? []));
      cursor = str(res?.nextCursor) || undefined;
      if (!cursor) break;
    }
    return out;
  }

  /**
   * Called where Codex has the answers of all calls the model made together (token usage: measured with 0.178, it comes only
   * then) and at the end of a turn: a command that has not ended by then runs in the background (T-351.3), if Codex still
   * has it. An older Codex without that list: nothing is told, as it could not be ended either.
   */
  private async findBackground(): Promise<void> {
    const open = [...this.commands.keys()];
    if (!open.length || this.closed) return;
    const idle = !this.running;
    let alive: Set<unknown>;
    try {
      alive = new Set((await this.terminals()).map((t) => t.itemId));
    } catch {
      return;
    }
    if (this.closed) return;
    if (idle) for (const id of open) if (!alive.has(id)) this.goneCommands.add(id);
    this.background.set(open.flatMap((id) => {
      const c = this.commands.get(id); // may have ended meanwhile
      return c && alive.has(id) ? [{ id, kind: "command" as const, title: c.command, command: c.command, since: c.since }] : [];
    }));
  }

  /** A web search that Codex did (T-334): shown, and the chat is tainted by it. Where it may not search (any more), the turn stops as well. */
  private onSearch(item: Record<string, unknown>, done = true): void {
    this.emit({ type: "tool.start", ...itemStart(item)! });
    this.emit({ type: "tool.end", ...itemEnd(item)!, ok: done });
    if (done && (!this.searches || this.searchChanged())) this.stop("Codex searched the web, which is off in this chat now, so the turn was stopped.");
  }

  private onRateLimits(r: Record<string, unknown>): void {
    type W = { usedPercent?: number; resetsAt?: number | null; windowDurationMins?: number | null };
    const windows = [r.primary, r.secondary].filter((w): w is W => !!w && typeof (w as W).usedPercent === "number");
    const worst = windows.sort((a, b) => (b.usedPercent ?? 0) - (a.usedPercent ?? 0))[0];
    const reached = typeof r.rateLimitReachedType === "string";
    const used = worst?.usedPercent;
    // Both reached: the one that resets last keeps the account out.
    const resetsAt = Math.max(0, ...windows.filter((w) => w === worst || (w.usedPercent ?? 0) >= 100).map((w) => w.resetsAt ?? 0));
    const nameOf = (mins?: number | null) => (mins ? (mins % 1440 === 0 ? `${mins / 1440}d` : mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`) : undefined);
    const window = nameOf(worst?.windowDurationMins);
    const all = windows.flatMap((w) => {
      const name = nameOf(w.windowDurationMins);
      return name ? [{ name, used: w.usedPercent! / 100, ...(w.resetsAt ? { resetsAt: w.resetsAt * 1000 } : {}) }] : [];
    });
    this.emit({
      type: "quota",
      status: reached || (used ?? 0) >= 100 ? "exhausted" : (used ?? 0) >= 80 ? "warning" : "ok",
      ...(used !== undefined ? { utilization: used / 100 } : {}),
      ...(resetsAt ? { resetsAt: resetsAt * 1000 } : {}),
      ...(window ? { window } : {}),
      ...(all.length ? { windows: all } : {}),
    });
  }

  private onTurnCompleted(turn: Record<string, unknown>): void {
    const t = this.usageTotal;
    const b = this.usageAtTurnStart;
    if (t) {
      const cacheRead = t.cachedInputTokens - (b?.cachedInputTokens ?? 0);
      this.emit({
        type: "usage",
        inputTokens: t.inputTokens - (b?.inputTokens ?? 0) - cacheRead,
        outputTokens: t.outputTokens - (b?.outputTokens ?? 0),
        cacheRead,
        cacheWrite: (t.cacheWriteInputTokens ?? 0) - (b?.cacheWriteInputTokens ?? 0),
        usd: 0,
        usdKind: "none",
        model: this.model,
      });
    }
    const status = str(turn.status);
    const err = turn.error as { codexErrorInfo?: unknown } | null | undefined;
    const stop = this.interrupting || status === "interrupted" ? "interrupted" : status === "completed" ? "completed" : errorCode(err?.codexErrorInfo) === "quota_exhausted" ? "quota" : "error";
    if (str(turn.id)) this.turnId = str(turn.id);
    this.endTurn(stop, typeof turn.durationMs === "number" ? turn.durationMs : undefined, stop === "error" && err ? outageOf(err.codexErrorInfo, this.retried) : undefined);
  }

  /** A notification about a command, a file change or an MCP call. */
  private isCall(p: Record<string, unknown>): boolean {
    const type = (p.item as { type?: unknown } | undefined)?.type;
    return type === "commandExecution" || type === "fileChange" || type === "mcpToolCall" || type === "webSearch" || typeof p.stdin === "string";
  }

  private endTurn(stop: "completed" | "interrupted" | "quota" | "error", durationMs?: number, outage?: "network" | "overloaded"): void {
    if (!this.running) return;
    // Cut off by the end of the turn: what it asked for is not known, but it may have been sent.
    for (const [id, item] of this.items) if (item.type === "webSearch" && this.items.delete(id)) this.onSearch(item, false);
    this.running = this.compacting = false;
    this.interrupting = false;
    const ref = this.turnId;
    this.turnId = "";
    this.emit({ type: "turn.end", stop, durationMs: durationMs ?? (this.turnStartedAt ? Date.now() - this.turnStartedAt : 0), ...(ref ? { ref } : {}), ...(outage ? { outage } : {}) });
  }

  private onExit(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.shared?.close();
    this.processExited = true;
    this.background.clear();
    if (this.running) {
      this.emit({ type: "error", code: "backend_crashed", message: `codex app-server ${reason}`, retryable: true });
      this.endTurn("error");
    }
  }

  // ---- SessionHandle ---------------------------------------------------------------------------

  exited(): { resume?: StartOptions["resume"] } | undefined {
    return this.processExited ? { resume: { backendSessionId: this.threadId, fork: false } } : undefined;
  }

  async connectors(): Promise<Connector[]> {
    return [...this.servers].map(([name, status]) => {
      const shared = this.shared?.of(name);
      return shared ? { name: shared.name, status, shared: true as const } : { name, status };
    });
  }

  async stopBackground(id: string): Promise<void> {
    const processId = (await this.terminals()).find((t) => t.itemId === id)?.processId;
    if (processId !== undefined) {
      this.stopping.add(id);
      try {
        const res = await this.rpc.request<{ terminated?: boolean }>("thread/backgroundTerminals/terminate", { threadId: this.threadId, processId });
        if (res?.terminated === true) return;
      } catch (e) {
        this.stopping.delete(id);
        throw e;
      }
      this.stopping.delete(id);
    }
    // Not ended by this call: fine when it ended by itself meanwhile, a failure when it is still told as running (T-366).
    await this.findBackground();
    if (this.background.since(id) !== undefined) throw new Error("Codex did not stop the command");
  }

  /** Said again with each message for the core tools it has: it forgets the system prompt by the time they are due. */
  private notes(): { additionalContext?: Record<string, { value: string; kind: "application" }> } {
    const has = (name: string) => this.start.coreTools?.some((t) => t.name === name);
    const all = {
      ...(has(STEPS_TOOL) ? { "5ilence-steps": { value: STEPS_NOTE, kind: "application" as const } } : {}),
      ...(has(REPLIES_TOOL) ? { "5ilence-replies": { value: REPLIES_NOTE, kind: "application" as const } } : {}),
    };
    return Object.keys(all).length ? { additionalContext: all } : {};
  }

  async send(msg: UserMessage): Promise<void> {
    this.turnStartedAt = Date.now();
    this.running = true;
    this.usageAtTurnStart = this.usageTotal;
    this.retried = undefined;
    const params = {
      threadId: this.threadId,
      input: [
        ...(this.mode === "plan" ? [{ type: "text", text: PLAN_TURN_NOTE }] : []),
        ...(msg.images ?? []).map((i) => ({ type: "image", url: `data:${i.mediaType};base64,${i.data}` })),
        { type: "text", text: msg.text },
      ],
      // Told by the app, not by the user: it is in no message of the chat (T-390, T-396).
      ...this.notes(),
      ...(this.away ? { sandboxPolicy: { type: "externalSandbox", networkAccess: "enabled" } } : this.modeChanged ? { sandboxPolicy: sandboxPolicyOf(this.mode) } : {}),
      ...this.nextPick,
    };
    this.modeChanged = false;
    if (this.nextPick.model) this.model = this.nextPick.model;
    this.nextPick = {};
    try {
      const res = await this.rpc.request<{ turn?: { id?: string } }>("turn/start", params);
      this.turnId = str(res?.turn?.id);
      // Stop was pressed before Codex gave the turn a name.
      if (this.interrupting) await this.interrupt();
    } catch (e) {
      this.emit({ type: "error", code: this.closed ? "backend_crashed" : "internal", message: e instanceof Error ? e.message : String(e), retryable: true });
      this.endTurn("error");
    }
  }

  /** The answer comes at once; the work is a turn of its own with one `contextCompaction` item. */
  async compact(): Promise<void> {
    this.turnStartedAt = Date.now();
    this.running = this.compacting = true;
    this.usageAtTurnStart = this.usageTotal;
    this.retried = undefined;
    try {
      await this.rpc.request("thread/compact/start", { threadId: this.threadId });
    } catch (e) {
      this.emit({ type: "error", code: this.closed ? "backend_crashed" : "internal", message: e instanceof Error ? e.message : String(e), retryable: true });
      this.endTurn("error");
    }
  }

  async interrupt(): Promise<void> {
    if (!this.running) return;
    this.interrupting = true;
    if (!this.turnId) return; // `send` stops it
    await this.rpc.request("turn/interrupt", { threadId: this.threadId, turnId: this.turnId }).catch(() => {});
  }

  /** Cut the thread's history before turn `beforeTurnRef` (T-103.11). Files are left alone: the core rewinds them. */
  async revertTo(beforeTurnRef: string): Promise<void> {
    if (this.running) throw new Error("a turn is running");
    await this.rpc.request("thread/revert", { threadId: this.threadId, beforeTurnId: beforeTurnRef });
  }

  /**
   * Model and effort from the next turn (T-132). Codex has no "back to default" value, so a missing
   * one is the default `model/list` names (the default model; that model's default effort).
   */
  async setModel(model?: string, effort?: Effort): Promise<void> {
    let m = model;
    let e = effort;
    if (!m || !e) {
      const list = await listCodexModels(this.rpc).catch(() => [] as BackendModel[]);
      m ||= list.find((x) => x.isDefault)?.id;
      e ||= list.find((x) => x.id === m)?.defaultEffort;
    }
    this.nextPick = { ...(m ? { model: m } : {}), ...(e ? { effort: e } : {}) };
  }

  async models(): Promise<BackendModel[]> {
    return listCodexModels(this.rpc);
  }

  /** Codex would leave the image out and tell only its model. */
  async refusesImages(): Promise<string | undefined> {
    const id = this.nextPick.model ?? this.model;
    const m = (await listCodexModels(this.rpc, true).catch(() => [] as BackendModel[])).find((x) => x.id === id);
    return m?.vision === false ? cannotRead(m.label) : undefined;
  }

  async setMode(mode: Mode): Promise<void> {
    if (mode === this.mode) return;
    if (sandboxOf(mode) !== sandboxOf(this.mode)) this.modeChanged = true;
    this.mode = mode;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.shared?.close();
    this.background.clear();
    this.rpc.close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.gone, new Promise((r) => (timer = setTimeout(r, CLOSE_MS)))]);
    clearTimeout(timer);
  }
}
