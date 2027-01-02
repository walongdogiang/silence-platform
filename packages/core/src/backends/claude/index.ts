// Claude Code backend through the Claude Agent SDK (ADR 0004, docs/adapters/claude-sdk.md).
// The core decides every tool call: the PreToolUse hook (runs before every permission rule) waits for
// `hooks.decide`; canUseTool only reuses that decision. Hook failures block the tool (onFailure: "block").
import {
  getSessionMessages,
  query as sdkQuery,
  type CanUseTool,
  type HookCallbackMatcher,
  type Options,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { SETTINGS_FILES } from "../../repoConfig/review.js";
import { CORE_TOOL_SERVER, type Backend, type BackendEvent, type BackendHooks, type BackendModel, type Capabilities, type Connector, type ContextSnapshot, type Decision, type Effort, type HistoryItem, type Mode, type OneShotRequest, type OneShotResult, type SessionHandle, type StartOptions, type UserMessage } from "../types.js";
import { toHistory } from "./history.js";
import type { TranscriptMessage } from "../../metrics/metrics.js";
import { coreToolServer } from "./coreTools.js";
import { SharedServers } from "./sharedMcp.js";
import { asInMain } from "../../accounts/claudeHome.js";
import { claudeEnv, SUBSCRIPTION_KEY_SOURCE } from "./env.js";
import { BackgroundTasks } from "../shared/background.js";
import { InputQueue } from "./inputQueue.js";
import { DISALLOWED, disallowedReason, isUntrustedOutput, reservedNameReason, toToolCall } from "./toolMap.js";
import { cacheOf, toContextSnapshot } from "./context.js";
import { claudeCatalog, FALLBACK_MODELS } from "./models.js";
import { claudeOneShot, type OneShotQueryFn } from "./oneShot.js";
import { findTranscript, repairTranscript } from "./repair.js";
import os from "node:os";
import path from "node:path";

/** API errors caused by the history itself (T-172): every later turn fails the same way until it is repaired. */
const BROKEN_HISTORY = /text content blocks must|image exceeds|image\.source\.base64|could not process image/i;

/** How long closing a chat waits for Claude to stop its running turn (usually ~0.5 s). */
export const CLOSE_INTERRUPT_MS = 2_000;

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;

export interface ClaudeBackendOptions {
  /** Injected in tests (record/replay); defaults to the SDK's `query`. */
  queryFn?: QueryFn;
  /** Environment to build the allowlisted env from (default `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Seconds a PreToolUse hook may wait for the user (default 1 hour). */
  hookTimeoutSec?: number;
  /** Reject sessions whose `apiKeySource` is not the subscription login (default true). */
  requireSubscription?: boolean;
  /** Injected in tests; defaults to the SDK's `getSessionMessages`. */
  sessionMessages?: (sessionId: string, dir: string) => Promise<TranscriptMessage[]>;
  /** Claude's config folder (transcripts in `projects/`); default `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  claudeDir?: string;
  /** The added account Claude runs on (T-227.3), `id` or the one in use: its folder, or none for the terminal's login; `added` = the user ever added one. */
  account?: (id?: string) => Promise<{ home?: string; added: boolean }>;
}

export const CLAUDE_CAPABILITIES: Capabilities = {
  interrupt: true,
  resume: true,
  fork: true,
  setMode: true,
  setModel: true,
  partialText: true,
  cost: "estimate",
  quotaEvents: true,
  decide: "callback",
  images: true,
  externalSessions: true,
  planTool: true,
  planFiles: true,
  sharedMcp: true,
  tellsOutside: true,
  browserTools: true,
  historyTellsEnd: true,
};

const SDK_VERSION = "0.3.358";

export class ClaudeBackend implements Backend {
  readonly info = { id: "claude", name: "Claude", about: "Anthropic Claude Code", version: SDK_VERSION, capabilities: CLAUDE_CAPABILITIES, repoConfig: SETTINGS_FILES };

  // No `installed`: the SDK brings its own Claude Code.
  readonly fallbackModels = FALLBACK_MODELS;
  readonly catalog = claudeCatalog;

  constructor(private readonly opts: ClaudeBackendOptions = {}) {}

  async start(start: StartOptions, hooks: BackendHooks): Promise<SessionHandle> {
    if (start.resume) await this.repair(start.resume.backendSessionId, start.cwd, hooks);
    const account = await this.opts.account?.(start.account);
    const session = new ClaudeSession(start, hooks, this.opts, account);
    session.run();
    return session;
  }

  /** Without tools, settings or a transcript, on the account in use; Haiku unless told otherwise. */
  async oneShot({ system, prompt, ...o }: OneShotRequest): Promise<OneShotResult> {
    const account = await this.opts.account?.();
    return claudeOneShot(system, prompt, {
      ...o,
      env: { ...(this.opts.env ?? process.env), ...(account?.home ? { CLAUDE_CONFIG_DIR: account.home } : {}) },
      ...(this.opts.queryFn ? { queryFn: this.opts.queryFn as unknown as OneShotQueryFn } : {}),
      ...(this.opts.requireSubscription !== undefined ? { requireSubscription: this.opts.requireSubscription } : {}),
    });
  }

  /** Repair the transcript the session resumes from (T-172); a failure never stops the chat from opening. */
  private async repair(backendSessionId: string, cwd: string, hooks: BackendHooks): Promise<void> {
    try {
      const file = await findTranscript(claudeMain(this.opts), cwd, backendSessionId);
      if (!file) return;
      const r = await repairTranscript(file);
      if (r.emptyText || r.images) hooks.emit({ type: "history.repaired", ...r });
    } catch (e) {
      console.warn(`[core] could not repair Claude session ${backendSessionId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The session's transcript as neutral items (T-103.12). */
  async history(backendSessionId: string, cwd: string): Promise<HistoryItem[]> {
    const read = this.opts.sessionMessages ?? (async (id: string, dir: string) => (await getSessionMessages(id, { dir })) as unknown as TranscriptMessage[]);
    return toHistory(await read(backendSessionId, cwd), cwd);
  }
}

/** Claude's main folder. */
function claudeMain(o: ClaudeBackendOptions): string {
  return o.claudeDir ?? ((o.env ?? process.env).CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"));
}

/** SDK permission mode for a work mode: only ever as strict as the core or stricter (never `acceptEdits` / `bypassPermissions`). */
export function toSdkMode(mode: Mode): Options["permissionMode"] {
  return mode === "plan" ? "plan" : "default";
}

class ClaudeSession implements SessionHandle {
  private readonly input = new InputQueue<SDKUserMessage>();
  private readonly q: Query;
  private readonly coreServers: NonNullable<Options["mcpServers"]>;
  private readonly shared: SharedServers;
  /** Decisions taken in the hook, reused by canUseTool for the same tool_use_id. */
  private readonly decided = new Map<string, Decision>();
  private readonly toolNames = new Map<string, string>();
  private readonly background = new BackgroundTasks((e) => this.emit(e));
  /** Command lines of the shell calls that did not answer yet, by call, and of the tasks made of them, by task. */
  private readonly shells = new Map<string, string>();
  private readonly taskCommands = new Map<string, string>();
  /** Tool call → its task, until the call's result. */
  private readonly callTasks = new Map<string, string>();
  private backendSessionId = "";
  private turnStartedAt = 0;
  /** A message was sent and its `result` has not come yet. */
  private turnOpen = false;
  /** A message was sent at all. */
  private asked = false;
  private closed = false;
  private closing: Promise<void> | undefined;
  /** The process ended by itself: nobody reads `input` any more (T-268). */
  private exit: { resume?: StartOptions["resume"] } | undefined;
  /** This turn reported `auth_required` or `rate_limited` (Claude may still recover from it). */
  private apiError = false;
  /** `error` of the last assistant message of the turn itself, not of a subagent. */
  private lastError: string | undefined;
  /** The last message, when it may be Claude Code saying that it gave up on its API: only `result` tells (T-305). */
  private held: Extract<BackendEvent, { type: "message" }> | undefined;
  /** The last `retrying` said that Claude tries its API again (T-306). */
  private retrying = false;
  /** Not on the subscription login: the turn was ended here, whatever Claude still sends is ignored. */
  private refused = false;

  constructor(
    private readonly start: StartOptions,
    private readonly hooks: BackendHooks,
    private readonly opts: ClaudeBackendOptions,
    private readonly account?: { home?: string; added: boolean },
  ) {
    this.sdkMode = toSdkMode(start.mode) ?? "default";
    const coreTools = coreToolServer(start.coreTools);
    this.coreServers = coreTools ? { [CORE_TOOL_SERVER]: coreTools } : {};
    this.shared = new SharedServers(start.mcp);
    const queryFn = opts.queryFn ?? (sdkQuery as unknown as QueryFn);
    this.q = queryFn({ prompt: this.input, options: this.options() });
  }

  private options(): Options {
    const s = this.start;
    const preToolUse: HookCallbackMatcher = {
      timeout: this.opts.hookTimeoutSec ?? 3600,
      onFailure: "block",
      hooks: [
        async (input) => {
          if (input.hook_event_name !== "PreToolUse") return {};
          const toolInput = (input.tool_input ?? {}) as Record<string, unknown>;
          const d = await this.decide(input.tool_name, toolInput, input.tool_use_id, input.agent_id, input.mcp_server, input.cwd);
          const updated = updatedInput(d, toolInput);
          // Claude never calls canUseTool after a hook deny, so "deny and stop the turn" has to stop it
          // here: `continue: false` ends the turn without another model call (T-112).
          const stop = d.action === "deny" && d.interrupt;
          if (stop) this.interrupting = true;
          return {
            ...(stop ? { continue: false, stopReason: d.reason } : {}),
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: d.action === "deny" ? "deny" : "allow",
              permissionDecisionReason: d.action === "deny" ? d.reason : "approved by 5ilence",
              ...(updated ? { updatedInput: updated } : {}),
            },
          };
        },
      ],
    };
    const canUseTool: CanUseTool = async (toolName, input, o): Promise<PermissionResult> => {
      const d = this.decided.get(o.toolUseID) ?? (await this.decide(toolName, input, o.toolUseID, o.agentID));
      if (d.action === "deny") return { behavior: "deny", message: d.reason, ...(d.interrupt ? { interrupt: true } : {}) };
      return { behavior: "allow", updatedInput: updatedInput(d, input) ?? input };
    };
    const mcpServers = { ...this.shared.configs(), ...this.coreServers };
    return {
      cwd: s.cwd,
      env: claudeEnv(this.opts.env, this.account?.home ? { CLAUDE_CONFIG_DIR: this.account.home } : {}),
      // Like `claude` in a terminal; a repo config the user did not approve leaves only their own.
      settingSources: s.projectConfig === false ? ["user"] : ["user", "project", "local"],
      permissionMode: toSdkMode(s.mode),
      tools: { type: "preset", preset: "claude_code" },
      disallowedTools: Object.keys(DISALLOWED),
      systemPrompt: { type: "preset", preset: "claude_code", ...(s.systemAppend ? { append: s.systemAppend } : {}) },
      includePartialMessages: true,
      // Prompts get their uuids in the stream (rewind cuts the transcript at them, T-032.3). Files are
      // rewound by the core for every CLI (T-103.11), not by Claude's file checkpoint.
      // A chat keeps the account it began on: another one of the user's may go on with it only when told so (T-227.3).
      extraArgs: { "replay-user-messages": null, ...(s.resume && this.account?.added ? { "allow-account-switch": null } : {}) },
      hooks: { PreToolUse: [preToolUse] },
      canUseTool,
      ...(Object.keys(mcpServers).length ? { mcpServers } : {}),
      ...(s.plugins?.length ? { plugins: s.plugins.map((path) => ({ type: "local" as const, path })) } : {}),
      ...(s.model ? { model: s.model } : {}),
      ...(s.effort ? { effort: s.effort } : {}),
      ...(s.limits?.maxTurns ? { maxTurns: s.limits.maxTurns } : {}),
      ...(s.limits?.maxUsd ? { maxBudgetUsd: s.limits.maxUsd } : {}),
      ...(s.resume ? { resume: s.resume.backendSessionId, ...(s.resume.fork ? { forkSession: true } : {}), ...(s.resume.atMessageId ? { resumeSessionAt: s.resume.atMessageId } : {}) } : {}),
    } as Options;
  }

  /** Ask the core; a failure is a deny, never an allow. */
  private async decide(toolName: string, input: Record<string, unknown>, toolUseId: string, agentId?: string, mcpServer?: { name: string; source: string }, at?: string): Promise<Decision> {
    const cached = this.decided.get(toolUseId);
    if (cached) return cached;
    if (this.closed) return { action: "deny", reason: "the chat was closed", interrupt: true };
    const off = disallowedReason(toolName);
    if (off) {
      const d: Decision = { action: "deny", reason: `${toolName} is turned off in 5ilence: ${off}` };
      this.decided.set(toolUseId, d);
      return d;
    }
    const reserved = reservedNameReason({ toolName, ...(mcpServer ? { mcpServer } : {}) }, this.start.coreTools) ?? this.shared.takenName(toolName, mcpServer);
    if (reserved) {
      const d: Decision = { action: "deny", reason: reserved };
      this.decided.set(toolUseId, d);
      return d;
    }
    const call = toToolCall({ toolName, input, toolUseId, cwd: this.start.cwd, ...(agentId ? { agentId } : {}), ...(mcpServer ? { mcpServer } : {}) });
    const shared = this.shared.idOf(toolName, mcpServer);
    if (shared && call.mcp) call.mcp.shared = shared;
    const home = this.account?.home;
    const asked = call.args.path;
    // Plans, skills and memory lie behind links in an added account's folder: judged by where they are.
    if (home && typeof call.args.path === "string") call.args = { ...call.args, path: await asInMain(call.args.path, home, claudeMain(this.opts)) };
    let d: Decision;
    try {
      d = await this.hooks.decide(at ? { ...call, at } : call);
    } catch (e) {
      d = { action: "deny", reason: `harness unavailable: ${e instanceof Error ? e.message : String(e)}` };
    }
    // The link was turned elsewhere while the user looked at the card: the write would not land where they allowed it.
    if (d.action !== "deny" && home && typeof asked === "string" && asked !== call.args.path && (await asInMain(asked, home, claudeMain(this.opts))) !== call.args.path) d = { action: "deny", reason: "the folder this file is in changed meanwhile" };
    this.decided.set(toolUseId, d);
    this.toolNames.set(toolUseId, toolName);
    if (d.action !== "deny" && call.kind === "shell" && typeof call.args.command === "string") this.shells.set(toolUseId, call.args.command);
    if (d.action !== "deny") this.emit({ type: "tool.start", callId: toolUseId, name: call.name, args: call.args });
    return d;
  }

  private emit(e: BackendEvent): void {
    try {
      this.hooks.emit(e);
    } catch {
      /* a listener error must not break the stream */
    }
  }

  /** Pump SDK messages into backend events until the query ends. */
  run(): void {
    void (async () => {
      let failure: string | null = null;
      try {
        for await (const m of this.q) {
          if (this.refused) break;
          // Closing: what Claude still says while it stops belongs to nobody (the turn stays open in the log).
          if (this.closed) continue;
          this.onMessage(m);
        }
        // Ended with a turn still open (the CLI exited without a result): the turn and its cards end below (T-107).
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
      }
      if (this.closed) return;
      this.background.clear();
      // Claude says which session it is on only once it got a message (`init`). Gone before that, idle: start its
      // replacement the same way (a rewind's cut is kept). Gone on that first message: most likely the session
      // cannot be resumed, so the replacement starts anew.
      if (this.backendSessionId) this.exit = { resume: { backendSessionId: this.backendSessionId, fork: false } };
      // It may close that turn with a `result` of its own before it goes, so the open turn alone does not tell.
      else this.exit = this.asked || !this.start.resume ? {} : { resume: this.start.resume };
      // Idle: nothing to tell, the next turn gets a new process (T-268).
      if (this.turnOpen) this.crashed(failure ?? "Claude Code exited before the turn finished");
    })();
  }

  exited(): { resume?: StartOptions["resume"] } | undefined {
    return this.exit;
  }

  private crashed(message: string): void {
    this.emit({ type: "error", code: "backend_crashed", message, retryable: true });
    this.endOpenTurn();
  }

  /** End the turn as an error, without a `result` from Claude. */
  private endOpenTurn(): void {
    this.turnOpen = false;
    this.answered();
    this.emit({ type: "turn.end", stop: "error", durationMs: this.turnStartedAt ? Date.now() - this.turnStartedAt : 0 });
  }

  private onMessage(m: SDKMessage): void {
    const any = m as Record<string, unknown> & { type: string; subtype?: string };
    switch (any.type) {
      case "system":
        if (any.subtype === "init") this.onInit(any);
        else if (any.subtype === "api_retry") this.onRetry(any);
        else if (any.subtype === "status" && typeof any.permissionMode === "string") this.onSdkMode(any.permissionMode);
        else if (any.subtype === "compact_boundary") {
          const meta = (any.compact_metadata ?? {}) as { trigger?: "auto" | "manual"; pre_tokens?: number };
          this.emit({ type: "compacted", trigger: meta.trigger ?? "auto", preTokens: meta.pre_tokens ?? 0 });
        } else this.onTask(any);
        return;
      case "stream_event": {
        const ev = any.event as { type?: string; delta?: { type?: string; text?: string; thinking?: string } } | undefined;
        // Not the first word: Claude may think for a while before it.
        if (ev?.type === "message_start") this.answered();
        if (ev?.type === "content_block_delta" && any.parent_tool_use_id == null) {
          if (ev.delta?.type === "text_delta" && ev.delta.text) this.emit({ type: "text.delta", text: ev.delta.text });
          if (ev.delta?.type === "thinking_delta" && ev.delta.thinking) this.emit({ type: "thinking.delta", text: ev.delta.thinking });
        }
        return;
      }
      case "assistant": {
        const msg = any.message as { id?: string; content?: unknown } | undefined;
        const err = any.error as string | undefined;
        this.answered();
        if (any.parent_tool_use_id == null) {
          this.release();
          const said = { type: "message", role: "assistant", content: msg?.content ?? [], messageId: String(msg?.id ?? any.uuid ?? ""), ...(err && OWN_ERROR.has(err) ? { notice: true as const } : {}) } as const;
          if (err && !OWN_ERROR.has(err)) this.held = said;
          else this.emit(said);
          this.lastError = err;
          const cache = cacheOf(any.message);
          if (cache) this.emit(cache);
        }
        if (err === "rate_limit" || err === "authentication_failed") this.apiError = true;
        if (err === "rate_limit") this.emit({ type: "error", code: "rate_limited", message: "rate limited", retryable: true });
        else if (err === "authentication_failed") this.emit({ type: "error", code: "auth_required", message: this.account?.home ? "this Claude account is signed out: add it again in Settings → Accounts, or use another one" : "Claude login required: run `claude` then /login", retryable: false });
        else if (err === "billing_error") this.emit({ type: "error", code: "quota_exhausted", message: "usage limit reached", retryable: false });
        else if (err) {
          const text = resultText(msg?.content);
          if (BROKEN_HISTORY.test(text)) this.emit({ type: "history.broken", message: text.slice(0, 500) });
        }
        return;
      }
      case "user": {
        const content = (any.message as { content?: unknown } | undefined)?.content;
        if (!Array.isArray(content)) return;
        for (const block of content as Array<Record<string, unknown>>) {
          if (block.type !== "tool_result") continue;
          const id = String(block.tool_use_id ?? "");
          const name = this.toolNames.get(id) ?? "";
          this.shells.delete(id);
          const task = this.callTasks.get(id);
          this.callTasks.delete(id);
          const goesOn = block.is_error !== true && ((task !== undefined && this.background.since(task) !== undefined) || typeof (any.tool_use_result as { backgroundTaskId?: unknown } | undefined)?.backgroundTaskId === "string");
          this.emit({ type: "tool.end", callId: id, ok: block.is_error !== true, output: resultText(block.content).slice(0, 8000), untrusted: isUntrustedOutput(name), ...(goesOn ? { background: true as const } : {}) });
        }
        return;
      }
      case "rate_limit_event":
        this.onRateLimit(any.rate_limit_info as Record<string, unknown> | undefined);
        return;
      case "result":
        this.onResult(any);
        return;
      default:
        return; // undocumented/new message types are ignored (spike: thinking_tokens, …)
    }
  }

  private onInit(m: Record<string, unknown>): void {
    this.backendSessionId = String(m.session_id ?? "");
    const source = String(m.apiKeySource ?? "");
    this.emit({ type: "ready", backendSessionId: this.backendSessionId, model: String(m.model ?? ""), tools: (m.tools as string[]) ?? [], backendVersion: String(m.claude_code_version ?? ""), auth: { source } });
    if ((this.opts.requireSubscription ?? true) && source !== SUBSCRIPTION_KEY_SOURCE) {
      this.emit({ type: "error", code: "auth_required", message: `Claude is using credential source "${source}", not the subscription login`, retryable: false });
      // End the turn here: `close` may drop Claude's own end, and a turn left open refuses the next one (T-253).
      this.refused = true;
      if (this.turnOpen) this.endOpenTurn();
      void this.close();
    }
  }

  /**
   * What runs in the background (T-351.3), measured with 2.1.358 on Windows: the whole list comes with every change, before
   * the `task_started` of a new one and after the `task_notification` of one that ended. A command that Claude waits for is
   * not in it. `ambient`: Claude's own housekeeping.
   */
  private onTask(m: Record<string, unknown> & { subtype?: string }): void {
    const id = String(m.task_id ?? "");
    if (m.subtype === "background_tasks_changed" && Array.isArray(m.tasks)) {
      this.background.set(
        (m.tasks as Array<Record<string, unknown>>).filter((t) => t.ambient !== true).map((t) => {
          const command = this.taskCommands.get(String(t.task_id));
          return {
            id: String(t.task_id),
            kind: t.task_type === "local_bash" ? ("command" as const) : t.task_type === "local_agent" ? ("agent" as const) : ("other" as const),
            title: String(t.description || command || t.task_type || ""),
            ...(command ? { command } : {}),
            since: this.sinceOf(String(t.task_id), t.start_time),
          };
        }),
      );
    } else if (m.subtype === "task_started") {
      const command = this.shells.get(String(m.tool_use_id ?? ""));
      if (!command) return;
      this.callTasks.set(String(m.tool_use_id), id);
      this.taskCommands.set(id, command);
      this.background.command(id, command);
    } else if (m.subtype === "task_notification") {
      this.taskCommands.delete(id);
      this.background.end(id, m.status === "completed" ? "finished" : m.status === "failed" ? "failed" : "stopped");
    }
  }

  /** `start_time` is not in the SDK's types: without it, the time a task was first told. */
  private sinceOf(id: string, start: unknown): number {
    return typeof start === "number" ? start : (this.background.since(id) ?? Date.now());
  }

  /** `EnterPlanMode` / an approved plan switch the SDK's mode: tell the core so the UI follows. */
  private onSdkMode(sdkMode: string): void {
    if (sdkMode === this.sdkMode) return;
    this.sdkMode = sdkMode;
    if (sdkMode === "plan") this.emit({ type: "mode", mode: "plan" });
    else if (sdkMode === "default") this.emit({ type: "mode", mode: "agent" });
  }

  private onRateLimit(info: Record<string, unknown> | undefined): void {
    if (!info) return;
    const windows = (info.unifiedWindows ?? {}) as Record<string, { utilization?: number; resetsAt?: number; status?: string }>;
    let worst: { name: string; utilization: number; resetsAt?: number; status?: string } | null = null;
    for (const [name, w] of Object.entries(windows)) {
      if (typeof w?.utilization === "number" && (!worst || w.utilization > worst.utilization)) worst = { name, utilization: w.utilization, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}), ...(w.status ? { status: w.status } : {}) };
    }
    const status = String(info.status ?? worst?.status ?? "allowed");
    // Several limits reached at once: the one that resets last keeps the account out. Not the week of one model, which this chat may not use.
    const spent = Object.entries(windows).flatMap(([name, w]) => ((name === "five_hour" || name === "seven_day" || name === info.rateLimitType) && w?.resetsAt && (w.status === "rejected" || (w.utilization ?? 0) >= 1) ? [w.resetsAt] : []));
    const resetsAt = status === "rejected" && spent.length ? Math.max(...spent) : (worst?.resetsAt ?? (info.resetsAt as number | undefined));
    const utilization = worst?.utilization ?? (info.utilization as number | undefined);
    const all = Object.entries(windows).flatMap(([name, w]) => (typeof w?.utilization === "number" ? [{ name, used: w.utilization, ...(w.resetsAt ? { resetsAt: w.resetsAt * 1000 } : {}) }] : []));
    // Paid extra usage keeps the turn going after the plan's limit: a warning, not out of quota (T-103.7).
    const out = status === "rejected" && info.isUsingOverage !== true;
    if (out) this.quotaOut = true;
    this.emit({
      type: "quota",
      status: out ? "exhausted" : status === "rejected" || status === "allowed_warning" ? "warning" : "ok",
      ...(resetsAt ? { resetsAt: resetsAt * 1000 } : {}),
      ...(utilization !== undefined ? { utilization } : {}),
      ...(worst ? { window: worst.name } : info.rateLimitType ? { window: String(info.rateLimitType) } : {}),
      ...(all.length ? { windows: all } : {}),
    });
  }

  /** Claude Code tries its API again (T-306): said while it lasts, for no connection and an overloaded API. */
  private onRetry(m: Record<string, unknown>): void {
    const status = typeof m.error_status === "number" ? m.error_status : null;
    if (!this.turnOpen) return; // a subagent that outlives the turn
    // A login or a rate it does not like (401, 429) is neither.
    if (status !== null && status < 500) return this.answered();
    this.retrying = true;
    this.emit({ type: "retrying", retry: { why: status === null ? "network" : "overloaded", attempt: Number(m.attempt) || 1 } });
  }

  /** The API answered, or the turn is over: Claude no longer tries again. */
  private answered(): void {
    if (!this.retrying) return;
    this.retrying = false;
    this.emit({ type: "retrying", retry: null });
  }

  /** The held message was the AI's after all. */
  private release(): void {
    const said = this.held;
    this.held = undefined;
    if (said) this.emit(said);
  }

  private onResult(m: Record<string, unknown>): void {
    this.answered();
    const outage = outageOf(m, this.lastError);
    const dead = outage !== undefined || refusedByApi(m, this.lastError);
    const gaveUp = dead ? resultText(this.held?.content).trim() : "";
    if (dead) this.held = undefined;
    else this.release();
    const usage = (m.usage ?? {}) as Record<string, number>;
    this.emit({
      type: "usage",
      inputTokens: usage.input_tokens ?? 0,
      outputTokens: usage.output_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
      usd: typeof m.total_cost_usd === "number" ? m.total_cost_usd : 0,
      usdKind: "estimate",
      model: "",
    });
    const sub = String(m.subtype ?? "");
    // Claude calls a turn that ended on an API error a success too (`is_error`): not a finished turn, so no
    // checks or review run on it and Retry is free at once (T-253).
    const failed = dead || (m.is_error === true && this.apiError);
    this.apiError = false;
    // Out of quota, Claude still ends the turn as a success whose answer is its limit notice (T-103.7).
    const stop = this.quotaOut ? "quota" : sub === "success" ? (failed ? "error" : "completed") : sub === "error_max_turns" ? "max_turns" : sub === "error_max_budget_usd" ? "budget" : "error";
    this.quotaOut = false;
    this.turnOpen = false;
    // The phone shows the message as it is; Studio has its own words and keeps this under "Technical details".
    if (dead && !OWN_ERROR.has(this.lastError ?? "") && stop === "error" && !this.interrupting) {
      const what = outage === "network" ? "Claude could not be reached" : outage ? "Claude is overloaded or does not answer" : "Claude returned an error";
      this.emit({ type: "error", code: outage ?? "api_error", message: gaveUp ? `${what}: ${gaveUp.slice(0, 1000)}` : what, retryable: true });
    }
    this.emit({
      type: "turn.end",
      stop: this.interrupting ? "interrupted" : stop,
      ...(outage ? { outage } : {}),
      ...(m.stop_reason ? { backendStop: String(m.stop_reason) } : {}),
      durationMs: typeof m.duration_ms === "number" ? m.duration_ms : this.turnStartedAt ? Date.now() - this.turnStartedAt : 0,
    });
    this.interrupting = false;
  }

  private interrupting = false;
  /** A rejected limit (no extra usage) came in this turn. */
  private quotaOut = false;
  /** Last permission mode sent to or reported by the SDK. */
  private sdkMode = "default";

  async send(msg: UserMessage): Promise<void> {
    this.turnStartedAt = Date.now();
    this.turnOpen = true;
    this.asked = true;
    this.apiError = false;
    this.lastError = undefined;
    this.held = undefined;
    // Sent to a process that just went (a round inside a turn): the turn ends, it must not wait for an answer (T-268).
    if (this.exit) return this.crashed("Claude Code is not running");
    const content: Array<Record<string, unknown>> = [];
    for (const img of msg.images ?? []) content.push({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } });
    content.push({ type: "text", text: msg.text });
    this.input.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null } as unknown as SDKUserMessage);
  }

  /** Claude Code's own command, sent like a message. */
  compact(): Promise<void> {
    return this.send({ text: "/compact" });
  }

  async interrupt(): Promise<void> {
    this.interrupting = true;
    await this.q.interrupt();
  }

  async setMode(mode: Mode): Promise<void> {
    this.sdkMode = toSdkMode(mode)!;
    await this.q.setPermissionMode(this.sdkMode as NonNullable<Options["permissionMode"]>);
  }

  /** The user added, changed or turned off a shared MCP server (T-379.3). Without a new process: that would end what runs in the background. */
  async syncMcp(): Promise<void> {
    if (this.exit || this.closed) return;
    await this.shared.sync(async (servers) => {
      const { errors } = await this.q.setMcpServers({ ...servers, ...this.coreServers });
      if (Object.keys(errors).length) throw new Error("Claude did not take the shared MCP servers");
    });
  }

  /** Model and effort for the next turns (T-132); `undefined` = Claude Code's default. */
  async setModel(model?: string, effort?: Effort): Promise<void> {
    await this.q.setModel(model);
    await this.q.applyFlagSettings({ effortLevel: effort ?? null });
  }

  async contextUsage(): Promise<ContextSnapshot> {
    return toContextSnapshot(await this.q.getContextUsage({ detail: "summary" }));
  }

  async connectors(): Promise<Connector[]> {
    // In-process (`sdk`) are the core's own server, which nobody needs to see, and the shared ones, whatever name another one took.
    return (await this.q.mcpServerStatus()).flatMap((m) => {
      const shared = m.source === "sdk" && this.shared.has(m.name);
      if (m.status === "disabled" || (m.source === "sdk" && !shared)) return [];
      return [{ name: m.name, status: CONNECTOR_STATUS[m.status] ?? "failed", ...(shared ? { shared: true as const } : {}) }];
    });
  }

  async stopBackground(id: string): Promise<void> {
    await this.q.stopTask(id);
  }

  async models(): Promise<BackendModel[]> {
    return (await this.q.supportedModels()).map((m) => ({ id: m.value, label: m.displayName }));
  }

  /** A second call waits for the first: the session is free to resume only once Claude was told to end. */
  close(opts?: { quit?: boolean }): Promise<void> {
    return (this.closing ??= this.end(opts?.quit === true));
  }

  private async end(quit: boolean): Promise<void> {
    this.closed = true;
    this.background.clear();
    // Closed in the middle of a turn, Claude leaves the command it runs behind, and itself with it (measured on
    // Windows, T-279). Stop the turn first, as the Stop button does: that ends the command. Bounded: a stuck
    // CLI must not hold up closing the chat or quitting Studio.
    // Idle, only when Studio quits: the same request also ends the commands it left in the background, which
    // closing, rewinding or switching a chat must not do. Before its first message Claude has none.
    if ((this.turnOpen || (quit && this.backendSessionId)) && !this.exit && !this.refused) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stopped = (async () => this.q.interrupt())().then(() => {}, () => {});
      await Promise.race([stopped, new Promise<void>((resolve) => (timer = setTimeout(resolve, CLOSE_INTERRUPT_MS)))]);
      clearTimeout(timer);
    }
    this.input.close();
    this.q.close();
  }
}

const CONNECTOR_STATUS: Partial<Record<string, Connector["status"]>> = { connected: "connected", pending: "connecting", "needs-auth": "needs_auth" };

/** Labels that are an `error` of their own as soon as their message comes. */
const OWN_ERROR: ReadonlySet<string> = new Set(["rate_limit", "authentication_failed", "billing_error"]);

/** Labels of the last message of a turn that ended on an outage. */
const OUTAGE_LABELS: ReadonlySet<string> = new Set(["server_error", "unknown", "overloaded"]);

/**
 * Did Claude give up on its API (T-280.11)? Measured with 2.1.327 (`apiErrors.live.test.ts`): after its own tries, some
 * minutes, it ends the turn as a success with `is_error`. A server that times out or stops in the middle leaves no status
 * and no kind, only the label of the last message, which is never "overloaded" then. A 4xx is no outage, see `refusedByApi`.
 */
function outageOf(m: Record<string, unknown>, lastError: string | undefined): "network" | "overloaded" | undefined {
  if (m.is_error !== true || m.terminal_reason !== "api_error") return undefined;
  const status = typeof m.api_error_status === "number" ? m.api_error_status : null;
  if (status !== null ? status < 500 : !OUTAGE_LABELS.has(lastError ?? "")) return undefined;
  return m.api_error === "connection_failed" ? "network" : "overloaded";
}

/**
 * Did the turn die on any other API error (T-307)? Also a success with `is_error`, with the API's status or the label of
 * its last message. `terminal_reason` does not tell: it is `api_error`, `prompt_too_long`, `image_error`…
 */
function refusedByApi(m: Record<string, unknown>, lastError: string | undefined): boolean {
  return m.is_error === true && m.subtype === "success" && (typeof m.api_error_status === "number" || lastError !== undefined);
}

/** Input the tool runs with: the core's rewrite, or the question plus the user's answers. */
function updatedInput(d: Decision, input: Record<string, unknown>): Record<string, unknown> | undefined {
  if (d.action === "modify") return d.input;
  if (d.action === "answer") return { ...input, answers: d.answers };
  return undefined;
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "object" && c && "text" in c ? String((c as { text: unknown }).text) : "")).join("\n");
  return "";
}
