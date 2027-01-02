// Backend interface (docs/adapters/protocol.md). An adapter drives one AI coding app
// (Claude Code via the Agent SDK first). The core decides every tool call; adapters never allow on their own.

import type { CatalogModel } from "../models/catalog.js";
import type { Unasked, UnaskedHow } from "../permissions/unasked.js";
import type { RepoFiles } from "../repoConfig/review.js";

export type Mode = "agent" | "plan" | "ask";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Capabilities {
  interrupt: boolean;
  resume: boolean;
  fork: boolean;
  setMode: boolean;
  setModel: boolean;
  partialText: boolean;
  cost: "exact" | "estimate" | "none";
  quotaEvents: boolean;
  decide: "callback" | "mcpOnly";
  images: boolean;
  /** Can list sessions created outside 5ilence (e.g. Claude desktop, terminal). */
  externalSessions: boolean;
  /** Has a tool to hand in a plan (Claude `ExitPlanMode` → `submit_plan`). Without one, the core takes
   *  the last answer of a Plan turn as the plan (T-103.9). */
  planTool: boolean;
  // Below: what lets an AI do more than others, or tells what the core cannot count on. Missing = no, so an AI nobody checked gets nothing.
  /** In Plan it writes its plan to a file of its own in `<claudeDir>/plans/` before it hands it in (Claude, T-115): that write needs no card. */
  planFiles?: true;
  /** Searches the web without asking the core (Codex, T-334): the core puts each search in the audit itself. */
  searchUnasked?: true;
  /** Takes the shared MCP servers (`StartOptions.mcp`, T-379.3). */
  sharedMcp?: true;
  /** Gets the browser of the core (T-152). An AI the user added gets the other core tools only (T-367.9). */
  browserTools?: true;
  /** Reads files without asking the core (seen when it was checked, T-367.6): not for chats nobody watches. */
  readsUnasked?: true;
  /** Its adapter names every result that came from outside (`tool.end` `untrusted`). Without it, what a child of this AI says always taints the chat (T-414). */
  tellsOutside?: true;
  /** Says that it has no tool for web pages, so nobody saw it ask before it opens one (T-367.11): not for chats nobody watches. */
  webUnchecked?: true;
  /** `Backend.history` says why the last answer stopped, and reading it runs nothing of the repo (T-359). */
  historyTellsEnd?: true;
}

export interface StartOptions {
  /** Core session id (not the backend's). */
  sessionId: string;
  cwd: string;
  model?: string;
  effort?: Effort;
  mode: Mode;
  /** The saved account to run on (T-418.2), `"shared"` = the terminal's login; missing = the one in use. */
  account?: string;
  /** Text appended to the backend's system prompt (not the personal profile: Claude CLI loads that itself, T-091). */
  systemAppend?: string;
  /**
   * The user's profile and skills from `~/.silence` (T-367.10), for the model to have from its first message on. Claude's adapter leaves it
   * out: Claude CLI loads those files itself (T-091).
   */
  personal?: string;
  /** Local plugin directories (personal skills reach Claude through `~/.claude/skills/`, T-091). */
  plugins?: string[];
  resume?: { backendSessionId: string; fork: boolean; atMessageId?: string };
  limits?: { maxTurns?: number; maxUsd?: number };
  /**
   * Tools the core itself provides (ADR 0007 Decision 4: `delegate`). The adapter exposes them to the
   * model in its own way (Claude: an in-process MCP server `silence`); calls still go through `decide`.
   */
  coreTools?: CoreTool[];
  /**
   * Load the repo's own config (CLAUDE.md, skills, settings hooks, MCP servers). Default true.
   * The core sets false when the user did not approve the repo config (docs/adapters/claude-sdk.md).
   */
  projectConfig?: boolean;
  /**
   * Is what the repo would run still what the user approved? agy reads those files again with each message, and the core sends some by
   * itself, so its adapter asks before every one (T-326).
   */
  repoConfigOk?: () => Promise<boolean>;
  /**
   * May the AI search the web although the CLI does not ask the core about a search (Codex, T-334)? Asked again later: see
   * `SessionHandle.outdated`. Missing = no.
   */
  webSearch?: () => boolean;
  /** The user's shared MCP servers (T-379.3). Missing: nobody is there to be asked, or the AI does not take them. */
  mcp?: SharedMcp;
  /** It works beside a chat (`runSide`): once its turn is over nobody tells it to go on (T-416). */
  beside?: true;
  /** Aborted when the core no longer waits for the start (T-381): what was started for it has to end. */
  signal?: AbortSignal;
}

/** A shared MCP server as an AI is given it. Where it is and its keys stay in the core. */
export interface SharedMcpServer {
  id: string;
  name: string;
  /** Another one means other tools. */
  hash: string;
  tools: Array<{ name: string; title?: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }>;
}

/** An MCP tool result, as the AI gets it. */
export interface SharedMcpResult {
  content: Array<Record<string, unknown>>;
  isError?: true;
  structuredContent?: unknown;
}

export interface SharedMcp {
  /** Those of now: the user may add or turn off one while the chat is open. */
  servers(): SharedMcpServer[];
  /** Runs the call if `decide` allowed just this one (`ToolCall.mcp.shared`) and it did not run yet. Never throws: a refusal is a result too. */
  call(id: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<SharedMcpResult>;
}

/** One parameter of a core tool (kept simple so every adapter can map it: zod, JSON Schema…). */
export interface CoreToolParam {
  type: "string" | "string[]";
  description: string;
  required?: boolean;
  /** Allowed values (strings only). */
  enum?: string[];
}

/** An image a core tool shows the model (T-152.4): base64 `data` without the `data:` prefix. */
export interface CoreToolImage {
  mimeType: string;
  data: string;
}

/** What a core tool returns. */
export interface CoreToolResult {
  text: string;
  isError?: boolean;
  untrusted?: boolean;
  /** Images for the model only (a browser screenshot); events and the audit keep the text alone. */
  images?: CoreToolImage[];
}

/** A tool the core runs itself (not the backend). Its neutral name in `ToolCall.name` is `name`. */
export interface CoreTool {
  name: string;
  description: string;
  params: Record<string, CoreToolParam>;
  /** Changes nothing, so an AI that can may run several calls at once (Claude, T-414). */
  readOnly?: true;
  /**
   * Tool output text; `isError` reports a failure to the model without throwing. `untrusted`: the text
   * (or image) carries outside content (a web page, the answer of an AI that read one), so the core taints the turn (T-152.1).
   */
  run(args: Record<string, unknown>): Promise<CoreToolResult>;
}

/** MCP server name core tools appear under (Claude sees `mcp__silence__<name>`). */
export const CORE_TOOL_SERVER = "silence";

export type ToolKind ="read" | "search" | "write" | "edit" | "shell" | "fetch" | "mcp" | "agent" | "plan" | "question" | "internal" | "other";

export interface ToolCall {
  callId: string;
  kind: ToolKind;
  /** Neutral name for the Risk Engine: read, write, edit, shell, glob, grep, web_fetch, mcp__server__tool… */
  name: string;
  /** Arguments normalised for `name` (path, content, old/new, command, url…). */
  args: Record<string, unknown>;
  /** The backend's original call, for audit and `modify`. */
  raw: { tool: string; input: Record<string, unknown> };
  /** `shared`: id of the shared server (T-379.3), set by the adapter only when it knows for sure that the call goes there; names do not tell. */
  mcp?: { server: string; tool: string; readOnly: boolean; shared?: string };
  /**
   * `mcp__server__tool` names that ask / deny `mcp__…` rules match instead of `raw.tool`, for a CLI that calls an MCP tool under
   * a name of its own (agy, T-377). Several when the name does not say where the server ends. Allow rules never read it.
   */
  ruleNames?: string[];
  /** Set when the call runs inside a subagent. */
  parentCallId?: string;
  /** Not from the model: a check the core runs after a turn (`verify`) or a hook (`hook`). */
  origin?: "verify" | "hook";
  /**
   * The file in `args.path` is the CLI's own for this chat, used without a card: agy's plan, the description of a core tool
   * (T-255, T-262). Set by the adapter from the call it checked, never from what the model wrote.
   */
  ownFile?: true;
  /** Other files the same approval writes, `args.path` may be among them (T-274): a Codex patch over several files runs only once all its cards are allowed. */
  alsoWrites?: string[];
  cwd: string;
  /** Where the CLI says its shell stands, when it says so. Only for what a card tells: rules and the Risk Engine count from `cwd` (T-327.4). */
  at?: string;
  /** The chat's folder, when the call runs in another one (`cwd`): permission rules with a relative path count from here (T-295). */
  root?: string;
}

export type Decision =
  | { action: "allow" }
  /**
   * `quiet`: do not push the model to go on without the call (agy's "continue without them", T-228).
   * `retry`: refused only because the file changed; `reason` tells the model to read it and ask again, so it must reach the model (T-274).
   */
  | { action: "deny"; reason: string; interrupt?: boolean; quiet?: boolean; retry?: true }
  | { action: "modify"; input: Record<string, unknown> }
  /** A `question` call answered by the user: question text → chosen label(s) ("a, b" when several). */
  | { action: "answer"; answers: Record<string, string> };

export interface UserMessage {
  text: string;
  images?: Array<{ mediaType: string; data: string }>;
}

export type StopReason = "completed" | "interrupted" | "max_turns" | "budget" | "quota" | "error";

/** What the user is told instead of sending images to a model that cannot read them (T-332). */
export const cannotRead = (model: string): string => `${model} cannot read images. Pick another model, or send the message without them.`;

/** The CLI has the conversation, but it must not go on with it (T-326): the caller starts another one and hands the chat over. */
export class CannotResume extends Error {}

/** Another process of the CLI has the conversation open (T-418.1): a new one would leave it behind, so the user hears of it instead. */
export class SessionBusy extends Error {}

/** Thrown by `Backend.start` when the CLI is not installed (T-173), so callers tell it from other failures. */
export class CliNotFoundError extends Error {
  readonly code = "backend_not_found";
}

/** Thrown by `Backend.start` when the CLI refuses to open a session because nobody is signed in; `hint` = what the user can do about it. */
export class LoginNeeded extends Error {
  readonly code = "auth_required";
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
  }
}

/** Whose login a CLI runs on, no secret. `saved`: an account added in Settings, not the one signed in in the terminal. */
export interface AiAccount {
  email?: string;
  saved?: true;
}

/** Thrown by `Backend.start` when the provider wants `account` verified first (T-417); no link in `message`. */
export class VerifyNeeded extends Error {
  readonly code = "verify_required";
  constructor(
    message: string,
    readonly account: AiAccount,
  ) {
    super(message);
  }
}

/** Thrown by `Backend.start` when the AI's account is out of quota (T-347); `resetsAt` in ms, when the CLI says. */
export class OutOfQuota extends Error {
  readonly code = "quota_exhausted";
  constructor(
    message: string,
    readonly resetsAt?: number,
  ) {
    super(message);
  }
}

export type BackendErrorCode =
  | "auth_required"
  /** The provider wants the account verified first (T-417). */
  | "verify_required"
  | "quota_exhausted"
  | "rate_limited"
  | "overloaded"
  /** The API could not be reached (T-305). */
  | "network"
  /** The API refused the request, e.g. 400 (T-307). */
  | "api_error"
  | "backend_crashed"
  | "backend_not_found"
  | "unsupported"
  | "internal";

export type BackendEvent =
  | { type: "ready"; backendSessionId: string; model: string; tools: string[]; backendVersion: string; auth: { source: string; account?: string } }
  | { type: "text.delta"; text: string }
  | { type: "thinking.delta"; text: string }
  /** `notice`: the CLI's own words for an error that has an `error` event too; never streamed (T-381). */
  | { type: "message"; role: "assistant" | "user"; content: unknown; messageId: string; notice?: true }
  | { type: "tool.start"; callId: string; name: string; args: Record<string, unknown> }
  /** `background`: the command goes on by itself, so `ok` only says that it was started (Claude). */
  | { type: "tool.end"; callId: string; ok: boolean; output: string; files?: string[]; untrusted: boolean; background?: true }
  | { type: "usage"; inputTokens: number; outputTokens: number; cacheRead: number; cacheWrite: number; usd: number; usdKind: "exact" | "estimate" | "none"; model: string }
  /** `windows`: every limit it told of (`used`: 0 to 1), where `utilization` and `window` are of the one nearest to its end. */
  | { type: "quota"; status: "ok" | "warning" | "exhausted"; resetsAt?: number; utilization?: number; window?: string; windows?: LimitWindow[] }
  /** The CLI cannot reach its API, or it is overloaded, and tries again (Claude, T-306); `null` = that is over. */
  | { type: "retrying"; retry: { why: "network" | "overloaded"; attempt: number } | null }
  /**
   * What the last model call of the session took of its context window (Codex, agy; T-343). `input` = tokens
   * sent with that call, when the CLI says so.
   */
  | { type: "context"; used: number; window: number; input?: number; model: string }
  /** What a model call of the chat itself (no subagent) sent, and how much of it came from the cache (Claude, Codex; T-387). `ttlMs`: how long what it wrote lives. `ran`: the model. */
  | { type: "cache"; read: number; total: number; ttlMs?: number; ran?: string }
  | { type: "compacted"; trigger: "auto" | "manual"; preTokens: number }
  /** What the AI runs in the background changed (Claude, Codex; T-351.3): `running` is always all of it, also between turns. `ended`: how the one that just left it ended, when the CLI says. */
  | { type: "background"; running: BackgroundTask[]; ended?: "finished" | "failed" | "stopped" }
  | { type: "subagent"; callId: string; state: "start" | "end"; summary?: string }
  /** The CLI's own history was repaired before resuming it (T-172): blocks the API would reject. */
  | { type: "history.repaired"; emptyText: number; images: number }
  /** The API rejected the CLI's history (T-172): the session must be resumed (and so repaired) before the next turn. */
  | { type: "history.broken"; message: string }
  /** The backend changed its own work mode (Claude: `EnterPlanMode`, plan approved). */
  | { type: "mode"; mode: Mode }
  /** `ref` = the CLI's own id of the turn (Codex), kept in `chat.jsonl` to cut its thread on rewind. */
  | { type: "turn.end"; stop: StopReason; backendStop?: string; durationMs: number; ref?: string; /** The CLI gave up on its API: no connection, or an API that is overloaded or does not answer (Claude T-280.11, Codex T-280.5). `stop` is `error` then, after an `error` with this code, unless the user stopped the turn or the quota ran out (T-305). */ outage?: "network" | "overloaded" }
  | { type: "error"; code: BackendErrorCode; message: string; retryable: boolean; retryAfterMs?: number; /** Of `verify_required`. */ account?: AiAccount };

export interface BackendHooks {
  /** Called before the backend runs a tool; the call is held until this resolves. Rejection means deny. */
  decide(call: ToolCall): Promise<Decision>;
  emit(event: BackendEvent): void;
  /**
   * An AI nobody vouches for (`backends/acp/`, T-367.5) did `calls` without asking, or other than it was allowed: `how`. The core has the rules
   * and puts it in the audit. `stop`: the turn ends here. `off`: the AI is not used any more; as an argument: the adapter knows that already, whatever the rules say. Answers at once: the AI's next line may end its turn.
   */
  unasked?(calls: ToolCall[], how?: UnaskedHow, off?: boolean): Unasked;
}

/** One category of a context window; copy of `ContextRow` in packages/protocol, which says what each field means. */
export interface ContextRow {
  id: string;
  kind: "used" | "buffer" | "free" | "deferred";
  tokens: number;
  approx?: true;
  items?: Array<{ name: string; tokens: number }>;
}

export interface ContextSnapshot {
  used: number;
  window: number;
  model: string;
  rows: ContextRow[];
}

export interface BackendModel {
  /** Value `setModel` takes (Claude: `opus`, `sonnet[1m]`, `default`…). */
  id: string;
  label: string;
  /** Effort levels this model takes (T-132); missing = the catalog's default set. */
  efforts?: Effort[];
  /** Level the CLI uses when none is picked. */
  defaultEffort?: Effort;
  /** The CLI's own default model (T-132: what a chat switching to this CLI starts on). */
  isDefault?: boolean;
  /** `false`: the CLI says that this model cannot read images (T-332). */
  vision?: boolean;
}

/** An outside tool server (MCP) of a session, as its CLI reports it (T-351.2); same shape as `ChatConnector` in packages/protocol. */
export interface Connector {
  name: string;
  status: "connected" | "connecting" | "needs_auth" | "failed";
  /** One of the user's shared servers (T-379.5): the status is that of the way to the core, which reaches the server only for a call. */
  shared?: true;
}

/** Something the AI started and did not wait for: a dev server, a long test run, another agent (T-351.3); same shape as `BackgroundTask` in packages/protocol. */
export interface BackgroundTask {
  /** The CLI's own id, for `stopBackground`. */
  id: string;
  kind: "command" | "agent" | "other";
  title: string;
  command?: string;
  /** When it started, ms. */
  since: number;
}

export interface SessionHandle {
  send(msg: UserMessage): Promise<void>;
  interrupt(): Promise<void>;
  setMode?(mode: Mode): Promise<void>;
  setModel?(model?: string, effort?: Effort): Promise<void>;
  /**
   * Cut the CLI's own history before the turn whose id is `beforeTurnRef` (`turn.end.ref`), keeping
   * the session (T-103.11). Codex: `thread/revert`. Files are not touched: the core rewinds code itself.
   */
  revertTo?(beforeTurnRef: string): Promise<void>;
  /**
   * Start the CLI's own compaction of this session (T-344). It reports `compacted` once that worked, then `turn.end`
   * (also without `compacted`: it did not work); what it says meanwhile is not part of the chat.
   */
  compact?(): Promise<void>;
  /** Why `compact` cannot be used in this session; missing or `undefined` = it can. */
  cannotCompact?(): string | undefined;
  /** What fills the context window now, asked from the CLI (Claude: `Query.getContextUsage`, like `/context`). Others emit `context`. */
  contextUsage?(): Promise<ContextSnapshot>;
  /** The MCP servers of this session, without the core's own and those that are off. Missing: the CLI does not say. */
  connectors?(): Promise<Connector[]>;
  /** End one of the tasks told with `background`; a `background` event says that it is gone. Rejects when it goes on. Missing (agy): the CLI tells nobody but its model what runs, and lets nobody else end it. */
  stopBackground?(id: string): Promise<void>;
  /** Models this backend accepts for `setModel` (Claude: `Query.supportedModels`). */
  models?(): Promise<BackendModel[]>;
  /** Why the model of the next turn cannot be sent images, asked before a message with some goes out (T-332); missing or `undefined` = it can. */
  refusesImages?(): Promise<string | undefined>;
  /** What it was opened with no longer fits the chat, and only a new process of the same session changes that (Codex's web search, T-334). */
  outdated?(): boolean;
  /** Takes over what changed in `StartOptions.mcp.servers()`, before the next message. Missing: `outdated` tells, or never. */
  syncMcp?(): Promise<void>;
  /**
   * Set once the CLI process ended by itself (not by `close`), mid-turn or idle: this handle takes no more
   * turns (T-268). `resume` = where its replacement goes on from; missing = nothing to resume, start anew.
   */
  exited?(): { resume?: StartOptions["resume"] } | undefined;
  /** `quit`: Studio quits, so commands the CLI left running in the background end too (T-279). */
  close(opts?: { quit?: boolean }): Promise<void>;
}

/**
 * One entry of a CLI's own session history, in neutral form (T-103.12). `ref` is the id the live
 * stream gives the same message (`message.messageId`), so the core can find where its record stops.
 */
export type HistoryItem =
  /** A prompt the user typed (not a tool result, not text the harness injected). */
  | { kind: "user"; text: string; ref?: string }
  /** Answer text; `stop` = why the model stopped after it, when the history says (`end_turn`). */
  | { kind: "assistant"; text: string; ref: string; stop?: string }
  /** A tool call under its neutral name and arguments (as `tool.start`); `ok` false when it failed. */
  | { kind: "tool"; name: string; args: Record<string, unknown>; ok: boolean; ref: string; /** Its output came from outside, as `tool.end` says (T-334). */ untrusted?: true };

/** One question to an AI, with no tools and no chat (T-367.10). */
export interface OneShotRequest {
  system: string;
  prompt: string;
  /** An empty folder. */
  cwd: string;
  /** Missing = the one the adapter takes for a short task. */
  model?: string;
  /** Aborted when nobody waits for the answer any more. */
  signal?: AbortSignal;
}

export interface OneShotResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number; usd: number };
  model: string;
}

/** The usage limit that a group of models shares. `used`: 0 to 1. `models`: as the AI calls them. Times in ms. */
/** One limit of an account (5 hours, a week…), named as the AI names it. Time in ms. */
export type LimitWindow = { name: string; used: number; resetsAt?: number };

export type UsageGroup = { name: string; models: string[]; used: number; resetsAt?: number };

export interface Backend {
  /**
   * `name`: what the user sees. `about`: whose AI it is, for another AI that may pick it (`delegate`). `repoConfig`: the files of a repository
   * that this AI runs things from. Missing = nobody knows, so it is not started in a repository the user did not allow it in (T-367.7).
   */
  readonly info: { id: string; name: string; about?: string; version: string; capabilities: Capabilities; repoConfig?: RepoFiles };
  start(opts: StartOptions, hooks: BackendHooks): Promise<SessionHandle>;
  /** The CLI's own cheap way to answer one question. Missing: the core opens a session for it (`sessions/oneCall.ts`). */
  oneShot?(o: OneShotRequest): Promise<OneShotResult>;
  /**
   * Read the CLI's own history of a session (T-103.12): the core fills in `chat.jsonl` after it died
   * mid-turn. Optional: a CLI without it gets its unfinished turn closed as `lost`.
   */
  history?(backendSessionId: string, cwd: string): Promise<HistoryItem[]>;
  /**
   * Models of this CLI without a chat session (T-132): Codex `model/list`, agy a throwaway
   * `session/new`. Optional: without it the core asks a live session (`SessionHandle.models`).
   */
  listModels?(account?: string): Promise<BackendModel[]>;
  /** What the picker shows until a session told its models (Claude's aliases). */
  readonly fallbackModels?: readonly BackendModel[];
  /** The picker's rows for these models, when they are not simply the CLI's own (Claude keeps ids that Studio saved long ago). */
  catalog?(models: readonly BackendModel[]): CatalogModel[];
  /** Is its program on this PC? Starts nothing, so it does not tell whether it is signed in. Missing = yes. */
  installed?(): Promise<boolean>;
  /** How much of its usage limit is used, for an AI that does not report it during a turn (agy, T-415.2). Costs no tokens. */
  usage?(): Promise<UsageGroup[]>;
}
