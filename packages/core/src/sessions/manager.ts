// Session manager (roadmap 1.5b): owns core sessions, drives a Backend, and is the one place that
// decides tool calls (Risk Engine → Balanced policy → ask the user). Writes the event log, audit
// trail and per-turn git snapshots, and turns backend events into `session.event` for clients.
// Spec: docs/adapters/protocol.md, docs/security/permissions.md.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createdPr, opensPr, type PrWatch } from "../github/prs.js";
import { RpcFailure, ErrorCodes, type CallContext } from "../api/jsonrpc.js";
import type { Backend, BackendEvent, BackendModel, BackgroundTask, Connector, ContextRow, ContextSnapshot, CoreTool, Decision, Effort, Mode, OneShotResult, SessionHandle, ToolCall, UserMessage } from "../backends/types.js";
import { CannotResume, LoginNeeded, OutOfQuota } from "../backends/types.js";
import { changedSince, deleteSnapshots, dropSnapshot, fileAt, fileDiff, listSnapshots, takeSnapshot, turnDiff, type SnapshotName } from "../git/snapshot.js";
import { AUTO_REVIEW_SETTINGS, DAILY_LIMIT, forUser, mergeFindings, parseDecisions, parseFindings, parseReviewers, QUOTA_HOLD_MS, REVIEW_TIMEOUT_MS, REVIEWER_SYSTEM, reviewPrompt, shouldReview, testTampered, writerPrompt, type AutoReviewSetting, type Finding, type Reviewer, type WriterDecision } from "../review/auto.js";
import { changedPaths, changedReason, watchFiles, type FileChange } from "./fileState.js";
import { PHONE_FILES } from "../jobs/publish.js";
import { turnFiles } from "./turnFiles.js";
import { type ChatEnvironment, type ChatOutputs, environmentOf, outputsOf } from "./overview.js";
import { type ChangedFileText, type ChangesScope, type ChatChanges, changedFileOf, changesOf, DIFF_MAX, FILE_MAX } from "./changes.js";
import { backfill } from "./backfill.js";
import { StopTimes } from "../host/stopTimes.js";
import { promptText } from "./promptText.js";
import { type HeldWhy, REQUEST_ID, type ShownWaiting, Waiting, WAITING_MAX, type WaitingMessage } from "./waiting.js";
import { cliCut, cutPoint, startsAlike, type CliCut } from "./rewind.js";
import { applyRewind, lastUndoable, previewRewind, undoRewind, type RewindApplied, type RewindPreview } from "./rewindCode.js";
import { realExistingPrefix } from "../fs/workspaceFs.js";
import { canSplitAt, createWorktree, dirtyFiles, discardWorktree, findWorktree, restoreWorktree, isDirty, isInside, mergeWorktree, removeIfDone, repoPrefix, repoRoot, unmergedFiles, worktreeBase, worktreeChanges, type KeepReason, type WorktreeInfo, type WorktreeReason } from "../worktrees/worktrees.js";
import { COMMIT_TIMEOUT_MS } from "../worktrees/commitMessage.js";
import type { AddedAis } from "../ais/added.js";
import { AiList, type AiListResult } from "../ais/list.js";
import { coreSessionMetrics, externalSessionMetrics, isLegacyLog, localDay, summarize, transcriptLines, type MetricsSummary, type SessionMetrics, type TranscriptMessage } from "../metrics/metrics.js";
import { applyLesson, LESSON_SYSTEM, lessonPrompt, lessonTargets, parseProposal, type LessonContext, type LessonProposal } from "../lessons/lessons.js";
import { fixPrompt, loadVerify, MAX_FIX_ROUNDS, planChecks, runCheck, type CheckResult, type VerifyApprovals } from "../verify/verify.js";
import { appKey, classify, localOrigin, shellPattern, type Verdict } from "../risk/classify.js";
import { skillDirs } from "../risk/skills.js";
import { unwrapShell } from "../risk/unwrap.js";
import { applyEdit } from "../permissions/applyEdit.js";
import { type AskedMcp, ChatMcp } from "../mcp/chat.js";
import type { McpServers } from "../mcp/servers.js";
import { McpError } from "../mcp/types.js";
import { phoneApproval, type PhoneApproval, unseen } from "../permissions/approval.js";
import { phoneChange } from "../permissions/phoneChange.js";
import { askModeAllows, ASK_MODE_REASON, movedReason, PLAN_MODE_REASON, PLAN_SUBMITTED_REASON, SPLIT_STOP_REASON, impactOf, levelOf, modeAction, normalizeMode, PERM_MODES, type Level, type ModeAction, type PermMode } from "../permissions/modes.js";
import { judgeUnasked, type Unasked, type UnaskedHow } from "../permissions/unasked.js";
import { addClaudeRule, claudeLocalSettings, RuleFileError, claudeUserSettings, defaultClaudeDir, denyShellTool, loadRules, matchRules, projectRulesFile, ruleFor, shellOf, shellSegments, tightensWeb, UNREADABLE, userRulesFile, type Rule, type RuleSet } from "../permissions/rules.js";
import { checkReplies } from "../replies/check.js";
import { offerIn, REPLIES_AGAIN, REPLIES_MAIN_ONLY, REPLIES_TOOL, repliesTool, type Offer } from "../replies/replies.js";
import { nextSteps, STEPS_MAIN_ONLY, STEPS_TOOL, stepsTool, type StepList } from "../steps/steps.js";
import { StepTrack, type StepsView } from "../steps/track.js";
import type { AuditLog } from "../store/audit.js";
import { backendSession, currentCwd, lastModes, lastMove, type EventLog, type SessionSummary, type WorktreeMode } from "../store/eventLog.js";
import { secretArgs } from "../risk/secretArgs.js";
import { loggedSummary, OLD_RECORD_CLI, startCliOf, toolPaths, type ChatBody, type ChatLog, type ChatRecord, type ChatState } from "../store/chatLog.js";
import { type ChatEnded, outcomeOf } from "../store/chatEnd.js";
import { type ChatNow, type PhoneEvent, PhoneStream } from "./phone.js";
import { estTokens, latestContexts, type Measured, rowsOf } from "./contextMeter.js";
import { type CutOff, CutOffs } from "./cutOff.js";
import { activeSummaries, buildDelta, cutOffNote, lostWorkNote, summaryInput } from "./delta.js";
import { CONTINUE_TAG, splitContinueText, splitTrigger } from "./split.js";
import { assistantText, oneCall, type OneCall } from "./oneCall.js";
import { linkPersonalToCli, loadPersonal, personalText, projectName, silenceHome, type Personal } from "./personal.js";
import { type RepoApprovals, type RepoFiles, type RepoReview, scanForUnknown, scanRepoConfig } from "../repoConfig/review.js";
import { CHAT_SYSTEM, CHILD_SYSTEM, childPrompt, delegateTool, DIFF_MAX_CHARS, MAX_DELEGATES_PER_TURN, parseDelegateArgs, SUMMARY_MAX_CHARS, SUMMARY_SYSTEM, summaryPrompt, workspaceDiff, wrapResult, type DelegateArgs } from "../delegate/delegate.js";
import { catalog, type CatalogModel } from "../models/catalog.js";
import { BrowserService, type BrowserFrameEvent } from "../browser/tools.js";
import { playwrightEngine } from "../browser/playwright.js";

/** JSON-RPC error: the repo config needs the user's review first (`data.review`: `RepoReview`). */
export const REPO_CONFIG_REVIEW = -32010;

/** `session.history` (T-015): conversation records only, the last 200 by default (at most 1000)… */
const HISTORY_TYPES: ReadonlySet<string> = new Set(["user", "assistant", "tool", "turn_end"]);
/** Records Studio's page puts itself right by (`sync`); chats it did not have that are told of at once: it keeps them all in one small store. */
const SYNCED_TYPES: ReadonlySet<string> = new Set(["user", "assistant", "turn_end", "rewind"]);
const SYNC_NEW_MAX = 50;
const HISTORY_DEFAULT_RECORDS = 200;
const HISTORY_MAX_RECORDS = 1000;
/** …and at most ~1 MiB of JSON, far below the 8 MiB a remote client may lag behind (api/remote.ts). */
const HISTORY_MAX_CHARS = 1024 * 1024;
/** Outside transcripts read at once when building the metrics page. */
const EXTERNAL_READ_CONCURRENCY = 8;
/** How long an AI may take to compact its session (T-344). */
const COMPACT_MS = 5 * 60_000;
/** How long Claude may take to say how full its context is. */
const CONTEXT_ASK_MS = 2000;
const COMPACT_STOPPED = "stopped";
/** The same for its connectors (~50 ms once Claude runs, seconds while it starts): folder and files are not held back for them. */
const CONNECTORS_ASK_MS = 1000;
/** How long a CLI may take to end a background task. */
const STOP_BACKGROUND_MS = 10_000;
/** How long a turn that was stopped may take to end before its CLI is closed (`halt`). */
const HALT_MS = 10_000;
/** How long `session.overview` waits for the end of a turn to be written. */
const OUTPUTS_WAIT_MS = 15_000;

/** Same shape as in packages/protocol (T-351.3). */
export interface ChatBackground {
  running: BackgroundTask[];
  finished: number;
  failed: number;
  stopped: number;
}

/** `SessionEvent` of `packages/protocol` (subset the core emits). */
export type ClientEvent =
  | { type: "token"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_start"; call_id: string; name: string; input: unknown }
  | { type: "tool_end"; call_id: string; name: string; ok: boolean; output: string }
  /** `edit_path`: the file of a write/edit card, with or without a preview (T-276, see `packages/protocol`). `phone`: what the phone shows of it and may do (T-327.4). */
  | { type: "permission"; request_id: string; name: string; input: unknown; reason: string; risk?: ReturnType<Verdict["toRisk"]>; preview?: FilePreview; edit_path?: string; phone?: PhoneApproval }
  | { type: "plan"; markdown: string }
  /** The steps the AI works through (T-348), always the whole list; `current` = index of the one it is on, `steps.length` = all done. `clock`: only its times are new; it may come in the middle of a word (T-396). */
  | ({ type: "steps"; clock?: true } & StepsView)
  /** The agent asks the user (Claude `AskUserQuestion`); answer with `session.answer` (0.1.22). */
  | { type: "question"; request_id: string; questions: Question[] }
  /** A `question` was answered or skipped by some client: every client closes that card (T-015). */
  | { type: "question_resolved"; request_id: string }
  /** A permission card ended (countdown ran out, Stop, turn ended: T-193) or was answered by some client (T-213): every client closes it. */
  | { type: "permission_expired"; request_id: string }
  /** A write/edit was refused by a hard block, a deny rule or the user's Deny (T-218); `path` is absolute. */
  | { type: "file_blocked"; path: string; reason: string; by: "policy" | "rule" | "user" | "changed" }
  /** A remote client (the phone) sent this turn's message: other clients show it (T-015); `images` = count, `request` = its `request_id`. */
  | { type: "user_prompt"; text: string; images?: number; request?: string }
  /** The phone's messages of this chat that wait (T-327.6): all of them, whenever one comes, goes or is held. */
  | { type: "waiting"; messages: ShownWaiting[] }
  /** What a turn sent from the phone would run on changed (`session.turn_defaults`, T-191). */
  | ({ type: "next_turn" } & NextTurn)
  /** The phone made or reopened this chat (T-327.5): Studio adds it to its list. Sent before the message that follows. */
  | ({ type: "chat_opened"; /** What it held before; missing for a client that came later: `session.history`. */ records?: ChatRecord[] } & OpenedChat)
  /** The chat moved into its own worktree mid-turn, when it first changed the checkout (T-228). */
  | { type: "worktree_split"; folder: string; worktree: PublicWorktree }
  /** The backend switched the work mode itself (Claude `EnterPlanMode`, plan approved) (0.1.22). */
  | { type: "mode_changed"; mode: Mode }
  /** The CLI tries its API again (Claude, T-306); `null` = that is over. Sent before the turn ends, not kept. */
  | { type: "retrying"; retry: { why: "network" | "overloaded"; attempt: number } | null }
  /** What the AI runs in the background changed (T-351.3), also between turns: all of it. Not kept. */
  | { type: "background"; background: ChatBackground }
  | { type: "diff"; path: string; before: string; after: string; applied?: boolean }
  | { type: "trace"; event: string; detail: unknown }
  | { type: "cost"; input_tokens: number; output_tokens: number; usd: number; cache_read_tokens?: number; cache_write_tokens?: number }
  /** `replies`: buttons under the answer (T-390). */
  | { type: "done"; stop: string; replies?: Offer }
  /** A CLI's quota report (T-103.7); `resets_at` in ms. Side runs (review, delegate) report theirs too. */
  | { type: "quota"; cli: string; status: "ok" | "warning" | "exhausted"; resets_at?: number; utilization?: number; window?: string }
  /** Checks after a turn (roadmap 1.8). `final` = no more fix rounds follow this one. */
  | { type: "verify"; ok: boolean; round: number; final: boolean; source: "user" | "repo"; changed: number; checks: CheckResult[] }
  /**
   * Automatic review of the turn (T-103.8, T-133). `running` → `fixing` (the writer handles the findings) →
   * `done`; or `skipped` / `failed` with `reason`. `findings` = what reaches the user's card; `reviewers` =
   * each reviewer's state (`reviewer` / `cross` / `fallback`: one-reviewer reviews before T-133).
   */
  | { type: "review"; id: string; phase: "running" | "fixing" | "done" | "skipped" | "failed"; reviewers?: ReviewerState[]; reviewer?: string; cross?: boolean; fallback?: string; reason?: string; findings?: ReviewItem[]; raw?: string }
  /** The agent's headless browser (T-152.2, Studio Browser tab); empty `url` = closed. Not logged. */
  | BrowserFrameEvent
  | { type: "error"; message: string; error?: ErrorInfo };

type PermissionEvent = Extract<ClientEvent, { type: "permission" }>;
type QuestionEvent = Extract<ClientEvent, { type: "question" }>;

/** What the client's error card is made of (`ErrorInfo` in `@silence/protocol`). */
type ErrorInfo = { code: string; retryable: boolean; detail: string; cli?: string };

/** A session made outside 5ilence (Claude desktop, terminal), from the SDK's `listSessions`. */
export interface ExternalSession {
  sessionId: string;
  summary: string;
  lastModified: number;
  customTitle?: string;
  firstPrompt?: string;
  gitBranch?: string;
  cwd?: string;
  createdAt?: number;
}

export interface SessionManagerOptions {
  backends: Record<string, Backend>;
  /** The AIs the user added (T-367.6): the usable ones are in `backends`. */
  added?: AddedAis;
  /** The user's shared MCP servers (T-379.3). */
  mcp?: McpServers;
  /** May the phone write in chats now (T-327.6)? Asked again when a message of it that waited goes out. */
  phoneMayWrite?: () => Promise<boolean>;
  /** A card or a plan waits for the user (T-327.4); `still`: it does so now. */
  onWaiting?: (still: () => boolean) => void;
  /** Called after a chat is closed (any reason), e.g. to stop its terminal (roadmap 2.1b). */
  onClosed?: (sessionId: string) => void | Promise<void>;
  log: EventLog;
  /** The chat itself (`chat.jsonl`, ADR 0007 Decision 2). */
  chats: ChatLog;
  audit: AuditLog;
  /** `~/.silence`: profile and plugin. */
  home: string;
  /** Claude Code config folder (`~/.claude`): its `settings.json` permission rules apply too. Tests set it. */
  claudeDir?: string;
  /** Lists the backend's own sessions (Claude: SDK `listSessions`). */
  listExternal?: (opts: { dir?: string; limit?: number }) => Promise<ExternalSession[]>;
  /** Approved repo-config hashes (roadmap 1.6). */
  approvals: RepoApprovals;
  /** Approved commands of a repo's own `.silence/verify.yaml` (roadmap 1.8). */
  verifyApprovals: VerifyApprovals;
  /** Where worktrees go (tests); default `worktreeBase()`. */
  worktreeBase?: string;
  /** Turns running at once across sessions (roadmap 1.11, default 2); more are queued. */
  maxConcurrent?: number;
  /** One backend session by id (Claude: SDK `getSessionInfo`): its title for `session.title`. */
  sessionInfo?: (sessionId: string, dir?: string) => Promise<ExternalSession | undefined>;
  /** Renames a backend session (Claude: SDK `renameSession`), so the terminal's `claude --resume` shows it. */
  renameBackend?: (sessionId: string, title: string, dir?: string) => Promise<void>;
  /** Deletes a backend session for good (Claude: SDK `deleteSession`). Throws "not found" when it is already gone. */
  deleteBackend?: (sessionId: string) => Promise<void>;
  /** Archives / unarchives a backend session (Claude: SDK `archiveSession` / `unarchiveSession`). */
  archiveBackend?: (sessionId: string, archived: boolean) => Promise<void>;
  /** How long `session.title` waits for the backend to name a new chat. Tests shorten it. */
  titleRetry?: { tries: number; delayMs: number };
  /** Messages of an outside session (Claude: SDK `getSessionMessages`). */
  externalMessages?: (sessionId: string, dir?: string) => Promise<TranscriptMessage[]>;
  /** Injected in tests, in place of the AI that writes lesson proposals and commit messages (`askOnce`). */
  oneShot?: (system: string, prompt: string, o: { model?: string }) => Promise<OneShotResult>;
  /** PRs the chats open (T-101): `gh pr create` output links one; a turn's end re-reads the chat's open PRs. */
  /** Tests: instead of `HALT_MS`. */
  haltMs?: number;
  /** Tests: instead of `CUT_MS`. */
  cutMs?: number;
  prs?: Pick<PrWatch, "link" | "turnEnded">;
  /** Write the worktree-merge commit message with a model call (T-174). Off unless set or `oneShot` is injected, so tests never call an AI. */
  aiCommitMessage?: boolean;
  /** Injected in tests; default `takeSnapshot`. */
  snapshot?: (root: string, session: string, name: SnapshotName) => Promise<string | null>;
  /** Injected in tests; default `turnDiff` (automatic review, T-103.8). */
  turnDiff?: typeof turnDiff;
  /** Reviewer wall time; default REVIEW_TIMEOUT_MS. Tests shorten it. */
  reviewTimeoutMs?: number;
  /** Automatic reviews per day; default DAILY_LIMIT. */
  reviewDailyLimit?: number;
  newId?: () => string;
  /** The agent's browser (T-152.2). Tests inject one with a fake engine; default: installed Edge/Chrome, started on first use. */
  browser?: BrowserService;
}

/** `review.stats` result (`ReviewStats` of `packages/protocol`). */
export interface ReviewStats {
  reviews: number;
  failed: number;
  findings: number;
  accepted: number;
  rejected: number;
  tampered: number;
  marked_right: number;
  marked_wrong: number;
  by_direction: Record<string, { reviews: number; findings: number; accepted: number; marked_wrong: number }>;
}

/** One finding on the review card: the reviewer's finding, then what the writer did with it. */
export type ReviewItem = Finding & { n: number; decision?: WriterDecision["decision"]; reason?: string; test_result?: "red" | "green" | "none"; tampered?: boolean };

/** One reviewer's part of a review (`ReviewerState` of `packages/protocol`, T-133). */
export interface ReviewerState {
  cli: string;
  model: string;
  phase: "running" | "done" | "skipped" | "failed";
  reason?: string;
  findings?: number;
  raw?: string;
}

/** Review sent to the writer this turn, waiting for its answer and the checks after it. */
interface PendingReview {
  id: string;
  reviewers: ReviewerState[];
  /** All reviewers' findings, merged (`mergeFindings`), each with `by`. */
  findings: Finding[];
  /** The writer's answer to the review (its first answer after the review was sent). */
  answer?: string;
}

/** Answer to a permission card. `allow_always` / `deny_always` also save a rule for the project. */
export type PermAnswer = "allow_once" | "allow_always" | "deny" | "deny_always";

interface Pending {
  /** `expired`: the turn ended (CLI died, Stop, chat closed) before the user answered (T-107). */
  resolve: (answer: PermAnswer | "expired") => void;
  callId: string;
  /** The card as it was sent, for a client that asks again (`session.pending`, T-213: Studio's page reloaded). */
  event: Extract<ClientEvent, { type: "permission" }>;
  /** Order the cards were asked in (`SessionManager.cardOrder`). */
  at: number;
  /** When a countdown card refuses on its own (ms since epoch). */
  expiresAt?: number;
}

/** One question of a `question` event (shape of Claude's `AskUserQuestion`). */
export interface Question {
  question: string;
  header: string;
  /** `recommended`: set by the backend (Claude: label suffix, `markRecommended`); never preselected. */
  options: Array<{ label: string; description: string; recommended?: true }>;
  multiSelect: boolean;
}

/** Waiting `question` event: answers by question text, or null when the user skipped it. */
interface PendingQuestion {
  resolve: (answers: Record<string, string> | null) => void;
  /** Kept so a client that attaches later (the phone, T-015) can show the card: `session.history`. */
  questions: Question[];
  /** Order the cards were asked in (`SessionManager.cardOrder`). */
  at: number;
}

interface Session {
  id: string;
  cwd: string;
  backend: string;
  mode: Mode;
  model?: string;
  effort?: Effort;
  /** Model + effort the client last picked for the current CLI (T-132); `model` above may be the one the CLI reported. */
  pick: TurnPick;
  backendSessionId?: string;
  /** No one is watching: `ask` becomes `deny` (job queue, schedules). */
  unattended: boolean;
  handle: SessionHandle;
  /** The shared MCP servers of each AI of this chat that is not closed yet: more than one while it switches (T-379.3). */
  mcps: Set<ChatMcp>;
  /** Ends the checks that run after its turn (`halt`, T-351.5). */
  checks?: AbortController;
  /** `halt` is at work: checks that were about to start do not. */
  halting?: boolean;
  /** What its AI runs in the background, and how many ended since the chat was opened (T-351.3). */
  background?: ChatBackground;
  clients: Set<CallContext>;
  pending: Map<string, Pending>;
  /** Card generation, bumped whenever waiting cards expire: a call asked before that shows no card (T-107). */
  cardGen: number;
  questions: Map<string, PendingQuestion>;
  toolNames: Map<string, string>;
  /** `gh pr create` commands of calls still running, by call id (T-101): `tool.end` carries no command. */
  prCommands: Map<string, string>;
  /** One-line summary of each running tool call, written to `chat.jsonl` when it ends. */
  toolSummaries: Map<string, string>;
  /** Latest session id recorded in a `link` record of `chat.jsonl` for this chat's backend. */
  linked?: string;
  /** The backend session was started without resume and took no turn yet: its first turn gets the whole chat (T-103.5). */
  fresh: boolean;
  /**
   * The backend session got the last turn's message itself: it has seen every turn, so the next turn on the
   * same CLI has no delta to send and need not wait for the last turn's end (T-178). Set by a sent message,
   * cleared by every (re)start of the backend session (new chat, rewind, summary, CLI switch).
   */
  inSync?: boolean;
  /** The API rejected the CLI's history (T-172): the next turn resumes the session first, which repairs it. */
  historyBroken?: boolean;
  /**
   * Account epoch of `backend` when `handle` started (T-227): an account switch bumps the CLI's epoch and
   * closes its handles, so an older one is reopened (resumed) before it is used again.
   */
  epoch?: number;
  /**
   * `handle` cannot take the next turn, so it is reopened first (T-253): its CLI reported `auth_required` (the
   * process may keep the old login after the user signs in), or it never started (`closedHandle`).
   */
  reopen?: boolean;
  /** CLI of the turn being prepared or running (it may differ from `backend` until `switchCli`, T-227). */
  turnCli?: string;
  /** A rewind is under way: it uses the handle, so an account switch of this CLI waits (T-227). */
  rewinding?: boolean;
  /** Its history is being cut or copied (rewind, fork); over once the client has the answer, never rejects (T-381). */
  cutting?: Promise<void>;
  /** Its turns are being summarized: the CLI session is replaced after `running` is over. */
  summing?: boolean;
  /** A message of the phone is on its way out of the line (T-327.6): it has the slot, though nothing runs yet. */
  draining?: boolean;
  /** The phone's messages of this chat by `request_id`, with the answer to each: one that comes twice is one. */
  asked?: Promise<Map<string, Promise<PhoneSent>>>;
  /** `chat.jsonl` records wait for this (the `user` record of a turn sent before the last one was closed, T-178). */
  chatGate?: Promise<void>;
  /** User turn started and not yet closed by a `turn_end` record. */
  openTurn?: number;
  /** Last turn an AI got this run; `turn` may be past it (a message whose AI could not start, T-269). */
  ranTurn?: number;
  /** The CLI's id of the turn now ending (from `turn.end`). */
  turnRef?: string;
  /** End snapshot + `turn_files` + `turn_end` of the last turn, still being written (T-103.11). */
  closing?: Promise<void>;
  /** How full the session of each CLI is, as measured in this run (T-343); `chat.jsonl` `context` has the rest. */
  measured: Map<string, Measured>;
  /** Estimated size of the message that opened a new CLI session, until its first call was measured. */
  firstSent?: number;
  /** The chat's CLI compacts its session (T-344): its events go here, not into the chat. `end` with an error = give up. */
  compacting?: { ok: boolean; ended: boolean; error?: string; context?: Extract<BackendEvent, { type: "context" }>; end: (failed?: Error) => void };
  /** Claude is being asked how full it is, after its turn; ends within `CONTEXT_ASK_MS`. */
  measuring?: Promise<void>;
  turn: number;
  running: boolean;
  /** When the user's turn now running (or queued) was sent (ms since epoch); unset for a summary (T-213). */
  turnAt?: number;
  /**
   * The chat took in outside content (web, MCP, another AI's answer): the Risk Engine tightens shell calls.
   * Kept for the whole chat, since that content stays in the conversation (T-162); `chat.jsonl` `taint`.
   */
  tainted: boolean;
  /** Localhost origins (`http://localhost:5173`) a `browser_open` was let through for in this chat (T-152.1). */
  browserOrigins: Set<string>;
  /** Electron apps (`appKey`) a `browser_open_app` was let through for in this chat (T-152.3). */
  appPaths: Set<string>;
  /** Problems found in `~/.silence` at start, shown once with the first turn. */
  personalWarnings: string[];
  /** Permission mode (docs/security/permissions.md). Decisions read it through `modeOf`. */
  permMode: PermMode;
  /** The modes last written to the event log (`keepModes`). */
  keptModes?: string;
  /**
   * The last user turn came from a remote (WebSocket) client (T-014): Bypass does not apply to it, even when
   * Studio turns Bypass on while it runs. Set by every `prompt`, so the next local prompt clears it.
   */
  remoteTurn?: boolean;
  /**
   * A `prompt` passed the "already running?" check and is preparing the turn (awaits before `running`):
   * a second prompt (Studio and the phone at once, T-015) must be refused, not start a second turn.
   */
  starting?: boolean;
  /**
   * What Studio's picker and Settings show for this chat now (`session.turn_defaults`): a turn that sends
   * none of these (the phone, T-015) uses them. Kept apart from the running turn's own state.
   */
  defaults?: TurnDefaults;
  /** The phone made or reopened it in this run of the core (T-327.5): what Studio needs to list it. */
  opened?: OpenedChat;
  /** allow / ask / deny rules, reloaded every turn and after a card saves one. */
  rules: RuleSet;
  /** `~/.silence/projects/<project>/`: where "Always allow" / "Deny always" save rules. */
  project: string;
  /** Turn whose git snapshot exists (an edit can be undone). */
  snapshotTurn: number;
  /**
   * Start snapshot of the turn, running beside the CLI (T-163): `decide` waits for it, so no tool call
   * runs before the undo point exists. Never rejects. Absent when no snapshot is pending.
   */
  snapReady?: Promise<void>;
  /** Start time (`performance.now()`) of the pending snapshot, until a tool call has waited for it. */
  snapStarted?: number;
  /** Resolved by Stop: tool calls waiting for the snapshot go on at once (to be denied); Stop never waits for git. */
  snapStop?: Promise<void>;
  snapRelease?: () => void;
  /** Main checkout of the session's repo (null outside git). */
  root: string | null;
  /** Set when the chat runs in its own worktree (roadmap 1.11). */
  worktree?: WorktreeInfo;
  /** The chat's worktree switch, kept across restarts in `session.start` (T-228.2). */
  worktreeMode: WorktreeMode;
  /** T-228: a call of this turn was soft-stopped; the turn goes on in a new worktree when the CLI ends it. */
  splitPending?: boolean;
  /** Soft stops this turn (the 6th also interrupts the CLI, `splitInterrupted`). */
  splitDenies?: number;
  splitInterrupted?: boolean;
  /** The main checkout folder the chat left, and the turn it moved in (from `session.move`). */
  splitFrom?: string;
  splitTurn?: number;
  /** Known: this checkout can split (only a yes is kept: a repo without a commit may get one). */
  canSplit?: boolean;
  /** CLI turn id of the part before the split (Codex): a rewind of the whole turn cuts before it. */
  keepTurnRef?: string;
  /** The turn waits for a free slot (`maxConcurrent`). */
  queued: boolean;
  /** Fix rounds already sent for this turn's failed checks (0..MAX_FIX_ROUNDS). */
  verifyRound: number;
  /** Files of this turn already told as `new_file`. */
  newFiles: Set<string>;
  /** Paths each write/edit call of this turn changes, by call; a call that failed or was refused goes (Codex starts a patch before it asks). */
  edits: Map<string, string[]>;
  /** Files the last failed check covered: a fix round checks them again even when the fix put
   *  them back as they were at the turn's start (the git snapshot then reports no change). */
  verifyFiles: string[];
  /** The backend loads the repo's own config (approved, or nothing to review). An AI with files of its own: see `ownOff`. */
  projectConfig: boolean;
  /** Hash of the repo config the session started with (empty when none). */
  configHash: string;
  /** An AI that can leave its files out at any time (agy) runs without them, for as long as the chat is open (T-326). */
  ownOff?: true;
  /** `delegate` calls in this user turn (ADR 0007: at most MAX_DELEGATES_PER_TURN). */
  delegates: number;
  /** Child sessions running for this chat's `delegate` calls (stopped with the chat's turn). */
  children: Set<SessionHandle>;
  /** Set on the view of a child session: its dispatch id (permission cards show the source). */
  delegateOf?: string;
  /** A plan was handed in (`submit_plan`) this turn. */
  planSubmitted: boolean;
  /** The last plan shown and not yet answered: Studio's page asks for it again after a reload (T-214). */
  plan?: string;
  /** The steps the AI said it works through in this turn (T-348), and what was measured of them (T-396). */
  steps?: StepTrack;
  /** The replies the AI offered in this turn (T-390): shown once it ends well. */
  replies?: string[];
  /** The ones under the last answer, for a click to be checked against; null = none, undefined = look in `chat.jsonl`. */
  offer?: Offer | null;
  /** The AI wrote since its last tool call, and then called one that no client is told of: what it writes next is a new paragraph. */
  midText?: boolean;
  gapBefore?: boolean;
  /** Last assistant answer of this turn: the plan of a Plan turn when the backend has no plan tool. */
  lastAnswer: string;
  /** Claude's own plan file written in Plan (`~/.claude/plans/*.md`): the plan when `ExitPlanMode` comes empty (T-115). */
  planFile?: string;
  /** Automatic review setting, sent with each `session.prompt` (T-103.8); "off" when not sent. */
  autoReview: AutoReviewSetting;
  /** The chat's reviewers, sent with each `session.prompt` (T-133); empty = no review. */
  reviewers: Reviewer[];
  /** The user's text of this turn: the reviewer sees it verbatim. */
  userText: string;
  /** Its images, while the turn runs: a new CLI session in the middle of it gets them again (T-332). */
  userImages?: UserMessage["images"];
  /** An automatic review already ran this turn (at most one). */
  reviewed: boolean;
  /** Review handed to the writer this turn, closed when the turn finishes. */
  review?: PendingReview;
  /** The user pressed Stop during this turn (set from the moment `session.prompt` comes in, T-110). */
  aborted: boolean;
  /** A message went to the CLI and its `turn.end` has not come yet: only then is there something for `interrupt()` to stop (T-110, T-143). */
  sent: boolean;
  /** The CLI reported it is out of quota during this turn: no retry is offered, and an `error` stop is a `quota` one (T-103.7). */
  quotaOut: boolean;
  /** An `error` event already reached the client this turn. */
  turnError: boolean;
  /** The last checks of this turn found something wrong (`verify`). */
  checksFailed?: boolean;
  /** How the last turn of this run ended (the phone's chat list, T-327.1). */
  ended?: ChatEnded;
  /** Its events on the way to the phone. */
  phone: PhoneStream;
}

/** A finding as stored in `chat.jsonl`: the test code cut to a readable length. */
function storedFinding(f: Finding): Finding {
  return f.test ? { ...f, test: { ...f.test, code: f.test.code.slice(0, 2000) } } : f;
}

/** Files the AI's write/edit calls changed this turn, as written ("changed files" outside git). */
const editedPaths = (s: Session): string[] => [...new Set([...s.edits.values()].flat())];

/** What `p` gives, or undefined when it fails or takes longer than `ms`. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)));
  try {
    return await Promise.race([p, late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How long a rewind, a fork or the opening of an old chat waits for each thing a CLI has to do (T-381). Studio is locked
 * meanwhile; opening takes agy about 15 s at worst.
 */
const CUT_MS = 30_000;
/** The same for a new chat: longer than an AI over ACP takes for its own (`openMs`), which tells more. */
const OPEN_MS = 100_000;
/** For a CLI that is to end. */
const CLOSE_MS = 5_000;

/** The CLI did not answer in time. */
class AiSilent extends RpcFailure {
  constructor(name: string, ms: number) {
    super(ErrorCodes.Internal, `${name} did not answer within ${Math.ceil(ms / 1000)} seconds`, { code: "ai_silent" });
  }
}

/** Product name of a CLI id, for messages the user reads. */
const EFFORT_LEVELS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** The chat's model pick for a turn (T-132): `""` = the CLI's default model, missing effort = its default level. */
type TurnPick = { model?: string; effort?: Effort };
/** AI, model and effort of the next turn that names none; no `model` = the CLI's default model (T-191). */
type NextTurn = { cli: string } & TurnPick;
type TurnDefaults = { cli?: string; pick?: TurnPick; autoReview?: AutoReviewSetting; reviewers?: Reviewer[] };

const shortLine = (line: string) => (line.length > 40 ? `${line.slice(0, 40).trimEnd()}…` : line);

/** `session.prompt` `model` / `effort`; null when the client sent neither (keep what the session has). */
function turnPick(p: Record<string, unknown>): TurnPick | null {
  if (!("model" in p) && !("effort" in p)) return null;
  const model = str(p.model);
  const effort = EFFORT_LEVELS.includes(p.effort as Effort) ? (p.effort as Effort) : undefined;
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/**
 * `shown` (what the user sees of a call) with the AI a `delegate` goes to when `args` names none: the one that asks, which only the core
 * knows. `args` = the neutral ones: `shown` may be the CLI's own envelope around them (Codex), where the name is not at the top.
 */
function withTarget(name: string, args: Record<string, unknown>, own: string, shown = args): Record<string, unknown> {
  return name === "delegate" && args.cli == null ? { ...shown, cli: own } : shown;
}

/** Errors Studio's card names the AI for (T-103.7, T-253). */
const NAMED_ERRORS: ReadonlySet<string> = new Set(["quota_exhausted", "auth_required", "rate_limited", "overloaded", "network", "api_error", "backend_not_found"]);

/** Stand-in for the handle of a reopened chat whose CLI could not start (T-253); `Session.reopen` replaces it. */
const closedHandle: SessionHandle = {
  send: () => Promise.reject(new Error("this AI is not running")),
  interrupt: () => Promise.resolve(),
  close: () => Promise.resolve(),
};

/** A backend's quota report as the client event: which AI, and when it resets (T-103.7). */
function quotaEvent(cli: string, ev: Extract<BackendEvent, { type: "quota" }>): ClientEvent {
  return {
    type: "quota",
    cli,
    status: ev.status,
    ...(typeof ev.resetsAt === "number" ? { resets_at: ev.resetsAt } : {}),
    ...(typeof ev.utilization === "number" ? { utilization: ev.utilization } : {}),
    ...(typeof ev.window === "string" ? { window: ev.window } : {}),
  };
}

/** `runSide` failures the automatic review tells apart (T-103.8). */
const SIDE_TIMEOUT = "the other AI took too long";
/** A lesson proposal rewrites whole files, so it may take a while; the user sees it work and can close the box. */
const LESSON_TIMEOUT_MS = 120_000;
const SIDE_QUOTA = "the other AI is out of quota";
/** Why a CLI cannot run a side task (T-173): remembered for UNREADY_HOLD_MS so the next one is skipped. */
type Unready = "not_installed" | "login";
const UNREADY_HOLD_MS = 5 * 60_000;
/** Quitting (T-335): how long the end snapshot of a turn that just ended may still take, and the whole `shutdown`. Studio cuts the core off after 3 s (`CORE_STOP_MS`). */
export const QUIT_GIT_MS = 1_500;
export const QUIT_MS = 2_500;
/** What the delegating AI, or the user (`forUser`), reads when an AI cannot take the task now (T-173). */
function notReadyText(name: string, why: Unready | "quota", quotaUntil?: number, forUser = false): string {
  const what =
    why === "quota"
      ? `${name} is out of quota${quotaUntil ? ` until ${new Date(quotaUntil).toISOString()}` : ""}`
      : why === "login"
        ? `${name} is not logged in${forUser ? "" : " (the user must log in to it)"}`
        : `${name} is not installed${forUser ? "" : " (the user must install it)"}`;
  if (forUser) return `${what}. Pick another AI.`;
  return `${what}; it was not started. Use another AI or do the task yourself, and tell the user.`;
}
/** A `runSide` failure whose cause is known (T-173); `message` is the CLI's own hint (install / log in). */
class SideFailure extends Error {
  constructor(
    readonly reason: Unready,
    message: string,
  ) {
    super(message);
  }
}
/** Why a tool call after Stop is refused (the agent reads it, T-110). */
const MCP_NOT_HERE = "5ilence's shared MCP servers cannot be used here. Do not retry it.";
/** To tell an open AI which shared MCP servers there are now. */
const MCP_SYNC_MS = 5_000;
const STOPPED_REASON = "the user stopped the turn. Do not continue.";
/** The soft stop that also interrupts the CLI (T-228): room for a few parallel edits first. */
const SPLIT_INTERRUPT_AT = 6;

/** A card that expired unanswered (T-107): the turn ended first, so the call is denied. */
const EXPIRED_REASON = "the turn ended before the user answered. Do not retry it.";

/** Turns a child session may take (it answers once; this only stops a runaway). */
const CHILD_MAX_TURNS = 40;

const DIFF_MAX_BYTES = 512 * 1024;

/** What a write/edit would change, for the permission card (`path` relative to the session folder when inside it). */
export interface FilePreview {
  path: string;
  before: string;
  after: string;
}
const UNATTENDED_REASON = "needs human approval; the call was logged for review. Do not retry it; continue without it or stop.";

/** `D:/w/src/a.ts` → `src/a.ts` inside the session folder; outside it stays absolute. */
function displayPath(cwd: string, file: string): string {
  const rel = path.relative(cwd, file);
  return rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : file;
}

function toMode(m: unknown): Mode {
  return m === "plan" || m === "ask" ? m : "agent";
}

/** Same rule as the event log's file names. */
const SAFE_SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/;

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

/** An error's message only (no stack, no env), one line, cut to 300 characters: safe to put in a log (T-141). */
function whyFailed(e: unknown): string {
  const msg = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim();
  return msg.length > 300 ? `${msg.slice(0, 300)}…` : msg;
}

/** The name the backend gave a session; "" while it only has the first prompt (not named yet). */
export function backendTitle(x: Pick<ExternalSession, "summary" | "customTitle" | "firstPrompt">): string {
  if (x.customTitle?.trim()) return x.customTitle.trim();
  const summary = x.summary?.trim() ?? "";
  return summary && summary !== x.firstPrompt?.trim() ? summary : "";
}

/**
 * The session `cli` is on now was compacted (T-344): where a turn of the chat is in its history can no longer be
 * told, so a rewind or a fork from a message starts a new session with the kept turns, as in a chat of several AIs.
 */
function wasCompacted(records: ChatRecord[], cli: string): boolean {
  return records.filter((r) => (r.type === "link" || r.type === "compact") && r.cli === cli).at(-1)?.type === "compact";
}

/** The session `cli` is on by the chat's own links, or was on last, when it was let go of and none came after it. */
const lastSession = (records: ChatRecord[], cli: string): string | undefined =>
  records.flatMap((r) => (r.type === "link" && r.cli === cli && r.session ? [r.session] : [])).at(-1);

/**
 * Where in `records` the session `cli` is on now begins; 0 = it got every turn that went to this CLI. Later when it took the place of
 * another one (T-381): the turns before are only told in its first message, so none of them can be found in its history.
 */
function sessionStart(records: ChatRecord[], cli: string): number {
  const now = lastSession(records, cli);
  if (!now) return 0;
  const links = records.flatMap((r, at) => (r.type === "link" && r.cli === cli ? [{ at, session: r.session, told: r.told }] : []));
  const told = links.filter((l) => l.told && l.session === now).at(-1);
  if (told) return told.at;
  const first = links.find((l) => l.session === now)!.at;
  // The first of the chat, or a copy of the session of the chat it was forked from: that has the turns.
  if (links[0]!.at === first) return 0;
  // Claude tells its session only once it has the message: that one is its own.
  let start = first;
  for (let at = first - 1; at >= 0 && records[at]!.type !== "turn_end"; at--) if (records[at]!.type === "user") start = at;
  return clisOf(records.slice(0, start)).has(cli) ? start : 0;
}

/** A rewind let go of the session of `cli`, and no message started another one: the old one still knows what was cut. */
const letGo = (records: ChatRecord[], cli: string): boolean => records.flatMap((r) => (r.type === "link" && r.cli === cli ? [r.session] : [])).at(-1) === "";

/**
 * CLIs that took the user turns of a chat from turn `from` on (records without `cli`: the starting backend);
 * one that could not start took none (T-269).
 */
function clisOf(records: ChatRecord[], from = 1): Set<string> {
  const first = startCliOf(records);
  return new Set(records.flatMap((r) => (r.type === "user" && !r.undelivered && r.turn >= from ? [r.cli ?? first] : [])));
}

/**
 * Turn of user message number `keep + 1` (`keep` = messages kept, as Studio counts them) in `chat.jsonl`
 * (T-147). Turn numbers can skip: a chat reopened after its whole conversation was cut goes on from its
 * old snapshots, so the message count is not the turn. Past the last message: the turn after it.
 */
function turnAfter(records: ChatRecord[], keep: number): number {
  const turns = [...new Set(records.flatMap((r) => (r.type === "user" ? [r.turn] : [])))].sort((a, b) => a - b);
  return turns[keep] ?? Math.max(keep, turns.at(-1) ?? 0) + 1;
}

/** `cliCut` for the chat's CLI; refused when the picked message is one no AI got and `text` is not its text. `cutsItself`: `cutFor` finds the place. */
function cutInCli(records: ChatRecord[], from: number, keep: number, text: string | undefined, cutsItself: boolean): CliCut | null {
  const cut = cliCut(records, from, keep, text);
  if (cut !== "mismatch") return cut;
  // The CLI's transcript still tells whether the client is right.
  if (cutsItself && clisOf(records).size <= 1) return { keep, turn: from, text };
  throw new RpcFailure(ErrorCodes.InvalidParams, "message not found in the chat (the chat and the core disagree)");
}

function obj(params: unknown): Record<string, unknown> {
  if (typeof params !== "object" || params === null) throw new RpcFailure(ErrorCodes.InvalidParams, "params must be an object");
  return params as Record<string, unknown>;
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  /** Number of the last `session.event` sent, for every chat (T-213): tells a client's older events from newer. */
  private eventSeq = 0;
  /** Counter giving waiting cards their order. */
  private cardOrder = 0;
  /** Every chat's browser page (T-152.2). */
  private readonly browser: BrowserService;
  /** Log/audit writes started from events; `list` and `close` wait for them. */
  private readonly inflight = new Map<Promise<unknown>, string>();
  /** Metrics of outside sessions by id + lastModified (transcripts are large; re-read only when changed). */
  private readonly externalCache = new Map<string, { key: number; m: SessionMetrics }>();
  /** Turns waiting for a free slot, oldest first (roadmap 1.11). */
  private readonly queue: Array<{ s: Session; cli: string; start: () => Promise<void> }> = [];
  private maxConcurrent: number;
  /** Lesson proposals waiting for review (roadmap 1.9), by id. */
  private readonly lessons = new Map<string, { lesson: string; ctx: LessonContext; proposal: LessonProposal; at: number }>();
  /** Older chats being given a `chat.start` (T-103.10), so two writes started together import once. */
  private readonly importing = new Map<string, Promise<void>>();
  /** Serializes `takeDailyReview` so chats ending together cannot both pass the limit. */
  private dailyReviews: Promise<unknown> = Promise.resolve();
  /** CLIs out of quota → until when (ms): left out of automatic reviews (T-133). */
  private quotaUntil = new Map<string, number>();
  /** Account epoch per CLI (T-227): bumped by `closeCli`. */
  private readonly cliEpochs = new Map<string, number>();
  /** Side runs (review, delegate) running now, per CLI (T-227: an account switch waits for none). */
  private readonly sideRuns = new Map<string, number>();
  /** Questions to an AI outside a chat (`askOnce`) whose process is not gone yet. */
  private readonly oneCalls = new Set<OneCall>();
  /** Merges under way, by main checkout: the worktree each takes in, and when it is over (T-372.6). */
  private readonly merges = new Map<string, { path: string; over: Promise<void> }>();
  /** Openings, closings and deletions of one chat, one after the other (`inTurn`, T-327.5). */
  private readonly turns = new Map<string, Promise<void>>();
  /** Messages of the phone that wait for a turn to end or for a slot (T-327.6). */
  readonly waiting: Waiting;
  /** Grows with every "stop everything": a chat being opened then starts nothing. */
  private stops = 0;
  /** Chats deleted in this run: a message on its way does not come back into them. */
  private readonly deleted = new Set<string>();
  /** What Studio's picker and Settings show for a new chat: one from the phone starts with it (T-327.5). */
  private newChat: TurnDefaults = {};
  /** The connection of Studio's page (`pageIs`). */
  private page: CallContext | null = null;
  private readonly gone = new WeakSet<CallContext>();
  /** Called after a turn ends, with the CLI that took it (T-227: save the refreshed login back). */
  onTurnEnd?: (cli: string) => void;
  /** Chats cut off when 5ilence went away (T-359). */
  private readonly cuts: CutOffs;
  /** CLIs found not installed / not logged in by a side run → why and until when (T-173). */
  private unready = new Map<string, { reason: Unready; until: number }>();

  /** What each AI is called and can do. */
  private readonly ais: AiList;

  constructor(private readonly o: SessionManagerOptions) {
    this.ais = new AiList(o.backends, o.added);
    this.maxConcurrent = clampLimit(o.maxConcurrent ?? 2);
    this.waiting = new Waiting(o.chats.dataDir);
    this.cuts = new CutOffs({ chats: o.chats, ais: this.ais, list: () => o.log.list() });
    this.browser = o.browser ?? new BrowserService(playwrightEngine({ appsDir: path.join(o.chats.dataDir, "apps") }));
  }

  // ---- RPC ---------------------------------------------------------------------------------

  create(params: unknown, ctx?: CallContext): Promise<Created> {
    const id = str(obj(params).reopen_session_id);
    return id ? this.inTurn(id, () => this.open(params, ctx, obj(params).only_reopen === true ? { onlyReopen: true } : {})) : this.open(params, ctx);
  }

  /** `own`: from the core itself, never a client's (but `only_reopen`): the new chat's id, only an old chat and no new one in its place, or a copy of a chat, also of one whose AI is gone. */
  private async open(params: unknown, ctx?: CallContext, own: { id?: string; onlyReopen?: true; fork?: true } = {}): Promise<Created> {
    const p = obj(params);
    let cwd = str(p.workspace);
    if (!cwd) throw new RpcFailure(ErrorCodes.InvalidParams, "workspace is required");
    const permMode = normalizeMode(p.permission);
    if (!permMode) throw new RpcFailure(ErrorCodes.InvalidParams, "permission yolo is not allowed over RPC");
    // A session made outside 5ilence goes on with the AI it is from. Nobody named one (Studio, whose first message says which): not
    // `newChat.cli`, as the model that came along is not always one of its own.
    let backendId = str(p.backend) ?? (str(p.resume_backend_session) ? this.ais.withSessions() : undefined) ?? (await this.ais.pick());
    if (!own.fork) this.known(backendId);
    // Reopen a chat after the app restarted (T-032.2): same id, same folder (Claude keeps sessions per
    // folder), resume the session of the CLI that took its last turn (T-103.5). Not found → a new chat, as before.
    const reopenId = str(p.reopen_session_id);
    let reopen: { id: string; cwd: string; cli: string; backendSessionId?: string; worktreeMode: WorktreeMode } | null = null;
    if (reopenId) {
      const live = this.sessions.get(reopenId);
      if (live) {
        this.join(live, ctx);
        const personal = await loadPersonal(this.o.home, live.cwd, this.cliDir());
        return { session_id: live.id, folder: live.cwd, personal: personalSummary(personal), worktree: live.worktree ? publicWorktree(live.worktree) : null, reopened: true };
      }
      reopen = await this.reopenable(reopenId);
      if (!reopen && own.onlyReopen) throw chatGone();
      if (reopen) {
        cwd = reopen.cwd;
        backendId = reopen.cli;
      }
    }
    // The AI of an old chat is no longer there (T-367.3): none is started in its place, the next message says which one goes on.
    const gone = !this.ais.get(backendId);
    const id = reopen?.id ?? own.id ?? (this.o.newId ?? randomUUID)();
    // The old read-only `ask` permission mode is the Ask work mode now.
    const mode = p.permission === "ask" ? "ask" : toMode(p.mode);
    // `cli`: whose model and effort these are. Another AI knows neither (T-367.3).
    const theirs = str(p.cli) !== undefined && str(p.cli) !== backendId;
    const model = theirs ? undefined : str(p.model);
    const effort = theirs ? undefined : (str(p.effort) as Effort | undefined);
    // Read fresh each session: a skill added to ~/.silence is linked into ~/.claude before the next chat.
    await this.linkCli();
    const personal = await loadPersonal(this.o.home, cwd, this.cliDir());
    const resume = reopen ? reopen.backendSessionId : str(p.resume_backend_session);
    const unattended = p.unattended === true;
    const files = this.repoFiles(backendId);
    // Nothing is started for an AI that is gone, so there is nothing to ask: the chat can be read.
    const review = gone ? { workspace: path.resolve(cwd), hash: "", items: [] } : await this.scan(cwd, backendId, true);
    let projectConfig = true;
    if (p.repo_config === "ignore" && files) projectConfig = false;
    else if (!(await this.approvedAs(review, cwd, backendId, review.unknown ? await this.mainFolder(cwd) : undefined))) {
      if (!unattended) throw reviewNeeded(review);
      if (!files) {
        this.watchedOnly({ unattended }, backendId);
        throw this.notAllowedHere(backendId);
      }
      projectConfig = false; // nobody to ask: run without the repo's hooks, MCP servers and CLAUDE.md
    }

    // Parallel chats (roadmap 1.11): split off into a worktree when another chat already works in this
    // checkout and is running or left uncommitted changes, or when the chat asks for it.
    const want = p.worktree === "on" || p.worktree === "off" ? p.worktree : "auto";
    const root = await repoRoot(cwd);
    let worktree: WorktreeInfo | undefined;
    // A reopened chat stays in its folder even when another chat runs there (as Claude Code desktop:
    // the folder is fixed when the chat is made); the UI is told so.
    const sharedWithRunning = Boolean(reopen && root && [...this.sessions.values()].some((x) => x.running && x.root && !x.worktree && samePath(x.root, root)));
    if (root && want !== "off" && !reopen) {
      // Always splits now; Auto splits later, when the chat first changes the checkout (T-228, `splitAndContinue`).
      if (want === "on") worktree = await createWorktree(root, personal.projectName ?? path.basename(root), "forced", this.o.worktreeBase);
    }
    const workCwd = worktree && root ? path.join(worktree.path, await repoPrefix(cwd)) : path.resolve(cwd);
    // These files are looked at in the chat's own folder with each message: do not ask twice (T-326).
    if (worktree) for (const [f, cli] of this.knownFiles()) if (f.skip === "any") await this.approveCopy(cwd, await this.scan(workCwd, cli), cli);
    // An unknown AI and a worktree with something that was not approved (T-367.7): asked about with the first message. Asked now, each try would make another worktree.
    const held = Boolean(worktree) && !gone && !files && !(await this.approvedAs(await this.scan(workCwd, backendId), workCwd, backendId, cwd));
    // A chat reopened or forked inside a worktree 5ilence made keeps its banner and merge card (T-166).
    const split = Boolean(worktree);
    if (!worktree && root) worktree = (await restoreWorktree(cwd, (dir) => this.worktreeRecord(dir), this.o.worktreeBase)) ?? undefined;

    const s = {
      id,
      cwd: workCwd,
      root: worktree && !split ? worktree.root : root,
      ...(worktree ? { worktree } : {}),
      worktreeMode: reopen ? reopen.worktreeMode : want,
      queued: false,
      backend: backendId,
      mode,
      ...(model ? { model } : {}),
      ...(effort && effort !== ("auto" as string) ? { effort } : {}),
      pick: { ...(model ? { model } : {}), ...(effort && effort !== ("auto" as string) ? { effort } : {}) },
      unattended,
      // A chat that starts with an AI that has files of its own was only asked about those.
      projectConfig: projectConfig || files?.skip !== "start",
      configHash: projectConfig && files?.skip === "start" ? review.hash : "",
      ...(files?.skip === "any" && !projectConfig ? { ownOff: true as const } : {}),
      clients: new Set<CallContext>(ctx && !this.gone.has(ctx) ? [ctx] : []),
      pending: new Map(),
      cardGen: 0,
      questions: new Map(),
      toolNames: new Map(),
      prCommands: new Map(),
      toolSummaries: new Map(),
      turn: 0,
      running: false,
      tainted: false,
      browserOrigins: new Set(),
      appPaths: new Set(),
      personalWarnings: personal.warnings,
      permMode,
      project: personal.projectName ?? path.basename(path.resolve(cwd)),
      rules: { rules: [], errors: [] },
      snapshotTurn: 0,
      verifyRound: 0,
      edits: new Map<string, string[]>(),
      newFiles: new Set<string>(),
      verifyFiles: [],
      delegates: 0,
      children: new Set<SessionHandle>(),
      mcps: new Set<ChatMcp>(),
      planSubmitted: false,
      lastAnswer: "",
      fresh: true,
      measured: new Map<string, Measured>(),
      autoReview: "off",
      reviewers: [],
      userText: "",
      reviewed: false,
      aborted: false,
      sent: false,
      quotaOut: false,
      turnError: false,
      phone: new PhoneStream(),
    } as Omit<Session, "handle"> as Session;
    s.rules = await this.rulesFor(s.project, s.cwd, this.localDir(s));
    if (reopen) {
      // A chat older than `chat.jsonl` gets its start there before its new turns (T-103.10).
      await this.ensureChatStart(id).catch(() => undefined);
      // The core may have died mid-turn: fill in and close that turn from the CLI's history (T-103.12).
      await this.backfillChat(id, s.cwd, backendId, reopen.backendSessionId);
      // Turn numbers go on from the last run (T-098): `chat.jsonl`, else the chat's git snapshots.
      const st = await this.o.chats.state(id).catch(() => null);
      s.turn = st?.turns || Math.max(0, ...(await listSnapshots(s.cwd, id).catch(() => [])));
      s.linked = st?.links.get(backendId);
      // Outside content read before the restart is still in the conversation (T-162).
      s.tainted = st?.tainted ?? false;
      // A chat that moved into its own worktree keeps the main checkout off limits (T-228).
      const moved = lastMove(await this.o.log.read(id).catch(() => []));
      if (moved && samePath(moved.cwd, s.cwd)) {
        s.splitFrom = moved.from;
        s.splitTurn = moved.turn;
      }
    }
    this.sessions.set(id, s);
    // A reopened chat keeps its first `session.start` (folder, backend); `session.backend` follows on ready.
    if (!reopen) {
      await this.o.log.append(id, { type: "session.start", cwd: s.cwd, backend: backendId, mode, ...(model ? { model } : {}), worktree: s.worktreeMode });
      await this.chatNow(s, { type: "chat.start", cwd: s.cwd, backend: backendId, mode, ...(model ? { model } : {}) });
    }
    if (review.hash) {
      this.track(this.o.audit.append({ session: id, kind: "repo_config", detail: { hash: review.hash, items: review.items.length, loaded: projectConfig, by: projectConfig ? "approved" : p.repo_config === "ignore" ? "user" : "unattended" } }));
    }
    let lost: string | undefined;
    try {
      const at = str(p.at_message_id);
      if (gone || held) {
        s.handle = closedHandle;
        s.reopen = true;
      } else s.handle = await this.startHandle(s, resume ? { backendSessionId: resume, fork: p.fork === true, ...(at ? { atMessageId: at } : {}) } : undefined, reopen || own.fork ? this.cutMs : (this.o.cutMs ?? OPEN_MS));
    } catch (e) {
      // A chat of an earlier run stays open when its AI is missing or signed out (T-253): its next message
      // shows the card for it, or goes to another AI.
      // The same for a conversation agy cannot go on with (T-326): the next message starts another one, with the whole chat.
      // And for one that does not answer (T-381), also in a new chat. A copy is there whatever its AI does: it starts anew, with the turns copied.
      if (!(e instanceof AiSilent) && !own.fork && (!reopen || !(this.startError(s, backendId, e) || e instanceof CannotResume))) {
        this.sessions.delete(id);
        if (own.id) {
          // Nothing was said in it, and the phone tries again: no empty chat for each try (T-327.5).
          await this.settle();
          await this.o.log.remove(id);
          await this.o.chats.remove(id);
        } else await this.o.log.append(id, { type: "session.end", reason: `start failed: ${e instanceof Error ? e.message : String(e)}` });
        throw e;
      }
      s.handle = closedHandle;
      s.reopen = true;
      if (!reopen) {
        s.fresh = true;
        lost = whyFailed(e);
      }
    }
    this.keepModes(s);
    this.track(this.o.audit.append({ session: id, kind: "personal", detail: { ...personalSummary(personal) } }));
    if (worktree && split) this.track(this.o.audit.append({ session: id, kind: "worktree.create", path: worktree.path, detail: { branch: worktree.branch, base: worktree.base, reason: worktree.reason } }));
    return {
      session_id: id,
      folder: s.cwd,
      personal: personalSummary(personal),
      worktree: worktree ? publicWorktree(worktree) : null,
      ...(reopenId ? { reopened: Boolean(reopen) } : {}),
      ...(sharedWithRunning ? { shared_with_running: true } : {}),
      ...(lost ? { ai_lost: lost } : {}),
    };
  }

  private get cutMs(): number {
    return this.o.cutMs ?? CUT_MS;
  }

  /** What `work` gives, or an error when that takes longer than `cutMs`. It goes on then, so it must change nothing. */
  private async inTime<T>(s: Session, work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new AiSilent(this.ais.name(s.backend), this.cutMs)), this.cutMs)));
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The files of a repository `cli` runs things from; undefined: nobody knows (T-367.7). */
  private repoFiles(cli: string): RepoFiles | undefined {
    return this.ais.get(cli)?.info.repoConfig;
  }

  /** Each kind of files the AIs of this core declare, with one AI that reads them. */
  private knownFiles(): Map<RepoFiles, string> {
    const out = new Map<RepoFiles, string>();
    for (const id of this.ais.ids()) {
      const f = this.repoFiles(id);
      if (f && !out.has(f)) out.set(f, id);
    }
    return out;
  }

  /** What the repository in `cwd` holds for `cli`. `opening`: the chat is being opened, when each known AI can still do without. */
  private async scan(cwd: string, cli: string, opening = false): Promise<RepoReview> {
    const files = this.repoFiles(cli);
    const review = files ? await scanRepoConfig(cwd, files) : await scanForUnknown(cwd, cli);
    return { ...review, cli, ai: this.ais.name(cli), can_skip: files ? opening || files.skip === "any" : false };
  }

  /** Whether `cli` loads the repo's own config in this chat. An unknown AI always does: it is not started unless that is approved. */
  private loadsConfig(s: Session, cli = s.backend): boolean {
    const files = this.repoFiles(cli);
    return !files || (files.skip === "any" ? !s.ownOff : s.projectConfig);
  }

  /** The folder of the main checkout that `cwd`, in a worktree of 5ilence, is a copy of. */
  private async mainFolder(cwd: string, worktree?: WorktreeInfo): Promise<string | undefined> {
    const wt = worktree ?? (await restoreWorktree(cwd, (dir) => this.worktreeRecord(dir), this.o.worktreeBase));
    return wt ? path.join(wt.root, await repoPrefix(cwd)) : undefined;
  }

  /** Whether `review` of `cwd` is approved. For an unknown AI a worktree goes by what is approved in its main checkout, `main`, when it has nothing else. */
  private async approvedAs(review: RepoReview, cwd: string, cli: string, main?: string): Promise<boolean> {
    if (await this.o.approvals.isApproved(review.workspace, review.hash)) return true;
    return Boolean(review.unknown && main && !samePath(main, cwd)) && this.approveCopy(main!, review, cli);
  }

  private async configApproved(s: Session, cli: string): Promise<boolean> {
    const { cwd, worktree } = s;
    const review = await this.scan(cwd, cli);
    return this.approvedAs(review, cwd, cli, review.unknown && worktree ? await this.mainFolder(cwd, worktree) : undefined);
  }

  /** `chat`: the one that hands it work. In a worktree only a yes for that folder helps, which the user can give in that chat alone. */
  private notAllowedHere(cli: string, chat?: Session): RpcFailure {
    const name = this.ais.name(cli);
    const how = chat?.worktree ? `pick ${name} for a message in this chat, which works in a worktree of its own,` : `open a chat with ${name} in this project`;
    return new RpcFailure(ErrorCodes.InvalidRequest, `${name} was not allowed to work in this project yet, and 5ilence cannot tell what it would run from it. The user has to ${how} and allow it.`);
  }

  /** Before an AI of this chat runs: what the repo would run in it is approved. Else the user is asked, or it goes on without where that was chosen. */
  private async reviewRepo(s: Session, cli: string, ignore: boolean): Promise<void> {
    const files = this.repoFiles(cli);
    if (!files) {
      if (await this.configApproved(s, cli)) return;
      this.watchedOnly(s, cli);
      throw s.unattended ? this.notAllowedHere(cli) : reviewNeeded(await this.scan(s.cwd, cli));
    }
    if (files.skip === "any") await this.reviewOwn(s, cli, ignore);
    else await this.reviewConfig(s, cli);
  }

  /** Before an AI with files of its own takes a turn (T-326): they are approved, or it runs without them from here on. */
  private async reviewOwn(s: Session, cli: string, ignore: boolean): Promise<void> {
    if (s.ownOff) return;
    const review = await this.scan(s.cwd, cli);
    if (await this.o.approvals.isApproved(review.workspace, review.hash)) return;
    if (!ignore && !s.unattended) throw reviewNeeded(review);
    s.ownOff = true;
    // The process that is open has the repo's config: the turn opens another one.
    if (s.backend === cli) s.reopen = true;
    this.track(this.o.audit.append({ session: s.id, kind: "repo_config", detail: { cli, hash: review.hash, items: review.items.length, loaded: false, by: ignore ? "user" : "unattended" } }));
  }

  /** The repo config may have changed since the session started (the agent or a pull edited it). */
  private async reviewConfig(s: Session, cli: string): Promise<void> {
    if (!s.projectConfig) return;
    const review = await this.scan(s.cwd, cli);
    if (review.hash === s.configHash) return;
    if (!(await this.o.approvals.isApproved(review.workspace, review.hash))) throw reviewNeeded(review);
    s.configHash = review.hash;
  }

  /**
   * Start (or restart, after a rewind) the backend session of `s`. `ms`: how long to wait for it; one that comes later is
   * closed and heard no more, as the chat may be on another one by then (T-381).
   */
  private startHandle(s: Session, resume?: { backendSessionId: string; fork: boolean; atMessageId?: string }, ms?: number): Promise<SessionHandle> {
    if (this.quitting) return Promise.reject(new Error("Studio is quitting"));
    s.fresh = !resume;
    s.inSync = false;
    // Read now, set once the start worked: a start that fails leaves the old (stale) epoch, so the next
    // use tries again; a start that was under way when an account switch began comes out stale (T-227).
    const epoch = this.cliEpochs.get(s.backend) ?? 0;
    const mode = s.mode;
    // `s.model` / `s.effort` always name the current CLI's (T-132: set with the CLI on a switch).
    const cli = s.backend;
    const mcp = this.openMcp(s, cli);
    /** It did not come in time. */
    let gaveUp = false;
    const stop = new AbortController();
    const open = async () => {
      // Every way to start the chat's AI comes by here: an unknown one never runs in a repository it was not allowed in (T-367.7).
      if (this.ais.get(cli) && !this.repoFiles(cli)) await this.reviewRepo(s, cli, false);
      // Read each time: an edit reaches every new session. Codex keeps what a thread began with (seen on 0.178.0).
      return start(await personalText(this.o.home));
    };
    const start = async (personal: string) => (this.watchedOnly(s, cli), this.known(cli)).start(
      {
        sessionId: s.id,
        cwd: s.cwd,
        mode,
        ...(s.model ? { model: s.model } : {}),
        ...(s.effort ? { effort: s.effort } : {}),
        ...(resume ? { resume } : {}),
        ...(this.loadsConfig(s) ? { repoConfigOk: () => this.configApproved(s, s.backend) } : { projectConfig: false }),
        coreTools: [delegateTool((args) => this.runDelegate(s, args, cli), this.ais, cli), stepsTool((args) => this.updateSteps(s, args)), repliesTool((args) => this.suggestReplies(s, args)), ...(this.ais.can(cli, "browserTools") ? this.browserTools(s) : [])].map((t) => this.tainting(s, t)),
        systemAppend: CHAT_SYSTEM,
        ...(personal ? { personal } : {}),
        // The chat's own mode: the user may change it while the CLI starts. Nobody is there to see a search of an unattended chat.
        webSearch: () => s.mode === "agent" && !s.unattended && !tightensWeb(s.rules),
        ...(mcp ? { mcp: mcp.ai } : {}),
        signal: stop.signal,
      },
      {
        decide: (call) => (gaveUp ? Promise.resolve({ action: "deny" as const, reason: STOPPED_REASON }) : this.decide(s, call, cli, mcp)),
        emit: (ev) => {
          if (gaveUp) return;
          if (ev.type === "tool.end") mcp?.ended(ev.callId);
          this.onEvent(s, ev);
        },
        unasked: (calls, how, off) => this.unasked(s, calls, cli, how, off),
      },
    );
    const opened = (mcp && !this.o.mcp?.loaded ? this.o.mcp!.ready().then(open) : open()).then(async (h) => {
      if (gaveUp) {
        await h.close().catch(() => undefined);
        throw new AiSilent(this.ais.name(cli), ms!);
      }
      if (mcp) {
        const close = h.close.bind(h);
        h.close = (o) => {
          this.closeMcp(s, mcp);
          return close(o);
        };
      }
      s.epoch = epoch;
      s.reopen = false;
      // Changed while the CLI started, when `setMode` had no handle to tell (T-334).
      if (s.mode !== mode) await h.setMode?.(s.mode).catch(() => undefined);
      return h;
    }, (e: unknown) => {
      if (mcp) this.closeMcp(s, mcp);
      throw e;
    });
    if (ms === undefined) return opened;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => {
        gaveUp = true;
        if (mcp) this.closeMcp(s, mcp);
        no(new AiSilent(this.ais.name(cli), ms));
        stop.abort();
      }, ms);
    });
    return Promise.race([opened, late]).finally(() => clearTimeout(timer));
  }

  /** The shared MCP servers for one start of `cli` (T-379.3). None where nobody is there to be asked. */
  private openMcp(s: Session, cli: string): ChatMcp | undefined {
    if (!this.o.mcp || s.unattended || !this.ais.can(cli, "sharedMcp")) return undefined;
    const mcp = new ChatMcp(this.o.mcp, async ({ name, tool, id, revision, callId }) => {
      // Here and not when the AI tells of the call: something else may have used its way in.
      this.taint(s, `mcp__${name}__${tool}`);
      await this.o.audit.append({ session: s.id, kind: "mcp_call", tool: `mcp__${name}__${tool}`, detail: { cli, id, revision, callId } });
    });
    s.mcps.add(mcp);
    return mcp;
  }

  private closeMcp(s: Session, mcp: ChatMcp): void {
    mcp.close();
    s.mcps.delete(mcp);
  }

  /**
   * What the client's error card is told about a failed `Backend.start` of `cli` (T-253); undefined = a
   * failure without a code of its own. No await: callers go on in the state the failure left.
   */
  private startError(s: Session, cli: string, e: unknown): ErrorInfo | undefined {
    const detail = e instanceof Error ? e.message : String(e);
    if ((e as { code?: unknown } | null)?.code === "backend_not_found") {
      // Windows and Node say ENOENT for a missing working folder too: then the CLI is not what is missing.
      return existsSync(s.cwd) ? { code: "backend_not_found", retryable: false, detail, cli } : undefined;
    }
    if (e instanceof OutOfQuota) return { code: "quota_exhausted", retryable: false, detail, cli };
    if (e instanceof LoginNeeded) return { code: "auth_required", retryable: false, detail: e.hint, cli };
    return undefined;
  }

  /** Ends a turn whose AI could not start. */
  private failStart(s: Session, cli: string, e: unknown, error: ErrorInfo | undefined): void {
    if (e instanceof OutOfQuota) this.spent(s, cli, e);
    this.emit(s, { type: "error", message: e instanceof Error ? e.message : String(e), ...(error ? { error } : {}) });
    this.finishTurn(s, e instanceof OutOfQuota ? "quota" : "error");
  }

  /** `cli` could not start for its quota (T-347): the same report as one in a turn. */
  private spent(s: Session, cli: string, { resetsAt }: OutOfQuota): void {
    const ev = { type: "quota" as const, status: "exhausted" as const, ...(resetsAt !== undefined ? { resetsAt } : {}) };
    this.noteQuota(cli, ev);
    this.emit(s, quotaEvent(cli, ev));
  }

  /** Backend session id of a live chat; read from the event log when no `ready` came this run yet. */
  private async backendIdOf(s: Session): Promise<string | undefined> {
    if (s.backendSessionId) return s.backendSessionId;
    await this.settle();
    return backendSession(await this.o.log.read(s.id).catch(() => []), s.backend);
  }

  /** Its AI goes on from any message of its own transcript, which the core can read (`cutFor`). */
  private cutsItself(s: Session): boolean {
    return this.ais.can(s.backend, "fork") && this.ais.can(s.backend, "externalSessions");
  }

  /**
   * Cut point in the chat's Claude transcript: `cut`, else as the client counts (`asked`: a chat continued from a
   * session made outside has older messages the core has no record of); throws when it cannot be found.
   */
  private async cutFor(s: Session, bid: string, cut: { keep: number; text?: string }, asked: { keep: number; text?: string }) {
    if (!this.o.externalMessages) throw new RpcFailure(ErrorCodes.InvalidRequest, "this backend cannot read its transcript");
    const messages = await this.o.externalMessages(bid, s.cwd);
    const point = cutPoint(messages, cut.keep, cut.text) ?? (cut.keep === asked.keep ? null : cutPoint(messages, asked.keep, asked.text));
    if (!point) throw new RpcFailure(ErrorCodes.InvalidParams, "message not found in the Claude session (the chat and Claude disagree)");
    return point;
  }

  /** The models of each AI (T-034, T-132), kept for this run; a failure of `listModels` is retried after a minute. */
  private readonly cliModels = new Map<string, { at: number; list: BackendModel[] | null }>();

  /**
   * `models.list {cli}`: the picker's models for one CLI. Asks the backend's `listModels` (T-132), else a live session of that CLI
   * (T-034); nothing yet → its `fallbackModels`, else an empty list (the picker keeps its "Default" row).
   */
  async models(params?: unknown): Promise<{ models: CatalogModel[]; source: "backend" | "fallback" }> {
    const cli = str(obj(params ?? {}).cli) ?? (await this.ais.pick());
    const backend = this.known(cli);
    const list = await this.cliModelList(cli, backend);
    const shown = list ?? backend.fallbackModels ?? [];
    return { models: backend.catalog?.(shown) ?? catalog(shown, cli, backend.info.name), source: list ? "backend" : "fallback" };
  }

  /** `ai.list` (T-367.2): the AIs, and the one a new chat gets. */
  aiList(): Promise<AiListResult> {
    return this.ais.list(this.newChat.cli);
  }

  /** The backend of an AI a client named, or an error that says it is not there. */
  private known(cli: string): Backend {
    const backend = this.ais.get(cli);
    if (!backend) throw new RpcFailure(ErrorCodes.InvalidParams, this.ais.whyNot(cli));
    return backend;
  }

  /** Nobody is there to see what it reads (the user's word, 2026-12-27), or that it opens a page after all (2026-12-28). */
  private watchedOnly(s: Pick<Session, "unattended">, cli: string): void {
    if (s.unattended && this.ais.can(cli, "readsUnasked")) throw new RpcFailure(ErrorCodes.InvalidRequest, `${this.ais.name(cli)} reads files without asking, so it does not work while nobody is watching`);
    if (s.unattended && this.ais.can(cli, "webUnchecked")) throw new RpcFailure(ErrorCodes.InvalidRequest, `${this.ais.name(cli)} was not seen to ask before it opens web pages, so it does not work while nobody is watching`);
  }

  private async cliModelList(cli: string, backend: Backend): Promise<BackendModel[] | null> {
    const known = this.cliModels.get(cli);
    if (known && (known.list || Date.now() - known.at < 60_000)) return known.list;
    let list: BackendModel[] | null = null;
    // Why each source gave nothing (T-141); logged once when none worked, so an empty picker has a cause.
    let fromBackend = "not supported";
    const fromSessions: string[] = [];
    try {
      const got = await backend.listModels?.();
      if (got?.length) list = got;
      else if (got) fromBackend = "returned an empty list";
    } catch (e) {
      // CLI missing or not logged in: try a live session, then give up for a minute.
      fromBackend = `threw: ${whyFailed(e)}`;
    }
    for (const s of list ? [] : this.sessions.values()) {
      // Claude answers only once it was talked to.
      if (s.backend !== cli || !s.handle.models || !s.backendSessionId || this.stale(s)) continue;
      let why = "returned an empty list";
      const got = await s.handle.models().catch((e: unknown) => {
        why = `threw: ${whyFailed(e)}`;
        return [] as BackendModel[];
      });
      if (got.length) {
        list = got;
        break;
      }
      fromSessions.push(why);
    }
    // The picker has something to show meanwhile: nothing is wrong, and the next session that opens is asked at once.
    if (!list && backend.fallbackModels) return null;
    if (!list) console.warn(`[core] models.list ${cli}: no models (listModels: ${fromBackend}; live session: ${fromSessions.join(", ") || "none"})`);
    this.cliModels.set(cli, { at: Date.now(), list });
    return list;
  }

  /**
   * `session.context` (T-032.4, T-343): how full the session of each AI of the chat is; the AI the chat is
   * with comes first, measured or not. Works for a chat not reopened yet (what `chat.jsonl` kept).
   */
  async context(params: unknown): Promise<{ ais: Array<Omit<Measured, "base" | "rows"> & { cli: string; current: boolean; measured: boolean; rows: ContextRow[]; can_compact?: false }> }> {
    const id = obj(params).session_id;
    // A live chat is not made to wait for its writes: a running turn always has some.
    const s = typeof id === "string" ? this.sessions.get(id) : undefined;
    const closed = s ? undefined : await this.liveOrClosed(id);
    const all = latestContexts(s ? await this.o.chats.read(s.id).catch(() => []) : await closed!.records());
    const current = s?.backend ?? (await this.o.chats.state(closed!.id)).cli ?? OLD_RECORD_CLI;
    if (s) {
      for (const [cli, m] of s.measured) {
        const base = m.base ?? all.get(cli)?.base;
        all.set(cli, { ...m, ...(base !== undefined ? { base } : {}) });
      }
      // A new session of this CLI got nothing yet, whatever its last one held (also: its first message failed, T-269).
      if (s.fresh) all.delete(s.backend);
      else {
        const now = await this.askContext(s);
        if (now) all.set(s.backend, { ...now, turn: this.turnOf(s) });
      }
    }
    const none: Measured = { turn: 0, used: 0, window: 0, model: "" };
    const view = (cli: string, m: Measured | undefined) => {
      const { turn, used, window, model } = m ?? none;
      return { cli, current: cli === current, turn, used, window, model, measured: m !== undefined, rows: m ? rowsOf(m) : [], ...(cli === s?.backend && (!s.handle.compact || s.handle.cannotCompact?.()) ? { can_compact: false as const } : {}) };
    };
    const others = [...all].filter(([cli]) => cli !== current).sort((a, b) => b[1].turn - a[1].turn);
    return { ais: [view(current, all.get(current)), ...others.map(([cli, m]) => view(cli, m))] };
  }

  /** Ask the chat's CLI how full it is (Claude); undefined when it cannot say, or not soon. */
  private async askContext(s: Session): Promise<ContextSnapshot | undefined> {
    if (!s.handle.contextUsage || this.stale(s)) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), CONTEXT_ASK_MS)));
      const got = await Promise.race([s.handle.contextUsage(), late]);
      return got && got.window > 0 ? got : undefined;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Keep Claude's numbers after its turn, for when the chat goes on with another AI or is not open. Beside
   * `closing`, never in it: a quick send waits for that. Dropped when the session moved on meanwhile.
   */
  private measureAfter(s: Session, turn: number): void {
    const { handle, backend: cli, closing } = s;
    if (!handle.contextUsage) return;
    const same = () => s.handle === handle && s.openTurn === undefined && !s.rewinding && !this.quitting && this.sessions.get(s.id) === s;
    s.measuring = (async () => {
      const got = await this.askContext(s);
      await closing;
      if (!got || !same()) return;
      const { used, window, model } = got;
      const rows = got.rows.map(({ items: _items, ...row }) => row);
      s.measured.set(cli, { turn, used, window, model, rows });
      await this.chatNow(s, { type: "context", turn, cli, used, window, model, rows });
    })();
    this.track(s.measuring, "context numbers");
  }

  /** `keep_user_turns` (user messages kept); the first turn a rewind drops is `turnAfter(records, keep)`. */
  private keepOf(p: Record<string, unknown>): number {
    const keep = p.keep_user_turns;
    if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 0) throw new RpcFailure(ErrorCodes.InvalidParams, "keep_user_turns must be a whole number");
    return keep;
  }

  /**
   * First turn a code rewind may restore (T-228): never before the turn the chat moved into its worktree.
   * Turns before it only read, and their snapshots are of the main checkout (with the user's uncommitted files).
   */
  private codeFrom(s: Session, dropped: number, records: ChatRecord[]): number {
    // A turn whose AI never started has no snapshot: the next one that ran starts from the same files (T-269).
    const from = records.flatMap((r) => (r.type === "user" && !r.undelivered && r.turn >= dropped ? [r.turn] : []))[0] ?? dropped;
    return s.splitTurn !== undefined && from < s.splitTurn ? s.splitTurn : from;
  }

  /** `chat.jsonl` of a chat once the last turn's end is written. */
  private async chatRecords(s: Session) {
    await s.closing?.catch(() => {});
    await this.settle();
    return this.o.chats.read(s.id).catch(() => []);
  }

  /**
   * `session.rewind_preview` (T-103.11): what a code rewind to before user message `keep_user_turns`
   * would do: files put back, removed, in conflict (changed after the AI), changed only by commands.
   */
  async rewindPreview(params: unknown): Promise<RewindPreview> {
    const p = obj(params);
    const s = this.get(p.session_id);
    const keep = this.keepOf(p);
    const records = await this.chatRecords(s);
    return previewRewind(s.cwd, s.id, this.codeFrom(s, turnAfter(records, keep), records), records);
  }

  /**
   * `session.rewind` (T-032.3, T-103.11): go back to before user message `keep_user_turns`.
   * `conversation` (default true): cut `chat.jsonl` there and the CLI's own history (Claude: reopen at
   * the entry before it; Codex: `thread/revert`; others: a new session). `code`: put back the files
   * turns from then on changed (core change record, every CLI), `files` = the paths picked (default:
   * all but conflicts). `skipped` = files left as they are.
   *
   * The chat is cut or it is not, and `chat.jsonl` says so in one step (T-381). What its AI has to do comes after that: an
   * AI that fails, or does not answer in time, loses its session (`ai_lost` = why), and the next message starts a new one
   * with the turns that stay.
   */
  async rewind(params: unknown): Promise<{ ok: true; restored?: number; removed?: number; skipped?: string[]; ai_lost?: string }> {
    const s = this.get(obj(params).session_id);
    return this.whileCutting(s, async () => {
      s.rewinding = true;
      try {
        await this.mergeOver(s);
        return await this.rewindInner(s, params);
      } finally {
        s.rewinding = false;
        this.pump();
      }
    });
  }

  /** Rewinds and forks of one chat run one after the other; its next message and `sync` wait for them. */
  private async whileCutting<T>(s: Session, work: () => Promise<T>): Promise<T> {
    while (s.cutting) await s.cutting;
    const run = work();
    const over = run.then(
      () => undefined,
      () => undefined,
    );
    s.cutting = over;
    try {
      return await run;
    } finally {
      if (s.cutting === over) s.cutting = undefined;
    }
  }

  private async rewindInner(s: Session, params: unknown): Promise<{ ok: true; restored?: number; removed?: number; skipped?: string[]; ai_lost?: string }> {
    const p = obj(params);
    if (s.running || s.starting || s.queued) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    const keep = this.keepOf(p);
    const code = p.code === true;
    const conversation = p.conversation !== false;
    if (!code && !conversation) throw new RpcFailure(ErrorCodes.InvalidParams, "nothing to rewind: code and conversation are both off");
    const files = Array.isArray(p.files) ? p.files.filter((f): f is string => typeof f === "string") : undefined;
    const records = await this.inTime(s, this.chatRecords(s));
    const from = turnAfter(records, keep);
    // What the CLI's own history loses; `null` = nothing (only messages it never got are dropped, T-269), so it is
    // not touched and need not be able to start.
    const cut = conversation ? cutInCli(records, from, keep, str(p.text), this.cutsItself(s)) : null;
    let lost: string | undefined;
    // A handle closed by an account switch is reopened first: the cut below must not reach a closed one (T-227).
    if (cut && this.stale(s)) {
      await this.reopenStale(s, this.cutMs).catch((e: unknown) => {
        lost = whyFailed(e);
      });
    }
    // As the links say it, not the event log, which also has a session whose turns were all cut.
    const bid = s.backendSessionId ?? lastSession(records, s.backend) ?? (await this.inTime(s, this.backendIdOf(s)));
    // Turns taken by more than one CLI (T-103.5): Claude's transcript has only its own turns (and their
    // context), so it cannot be cut by turn count; its new session gets the kept turns from `chat.jsonl`.
    const multi = clisOf(records).size > 1 || wasCompacted(records, s.backend) || sessionStart(records, s.backend) > 0;

    // Claude: find the cut in its transcript before touching anything (throws when the chat and Claude disagree).
    const point = cut && bid && this.cutsItself(s) && keep > 0 && !multi ? await this.inTime(s, this.cutFor(s, bid, cut, { keep, text: str(p.text) })) : null;
    // Code next: a refusal leaves the conversation as it was.
    let applied: RewindApplied | null = null;
    let preview: RewindPreview | null = null;
    if (code) {
      preview = await previewRewind(s.cwd, s.id, this.codeFrom(s, from, records), records);
      if (preview.unavailable) throw new RpcFailure(ErrorCodes.InvalidRequest, `cannot rewind the code: ${preview.unavailable}`);
      if (!preview.unavailable) applied = await applyRewind(s.cwd, s.id, this.codeFrom(s, from, records), preview, files);
    }
    const all = preview ? [...preview.restore, ...preview.remove, ...preview.other, ...preview.conflict] : [];
    const skipped = applied ? all.filter((f) => !applied!.files.includes(f)) : all;
    // Turned back by hand or by an earlier rewind: nothing to write, but it is as it was there all the same.
    // Also when only the conversation goes: Studio offers no code then, for there is nothing to put back.
    const codeTurn = this.codeFrom(s, from, records);
    const seen = preview ?? (records.some((r) => r.type === "rewind" && (r.code || r.same || r.undone)) ? await previewRewind(s.cwd, s.id, codeTurn, records).catch(() => null) : null);
    const differ = seen ? [...seen.restore, ...seen.remove, ...seen.other, ...seen.conflict] : [];
    const same = seen && !seen.unavailable ? [...new Set(records.flatMap((r) => (r.type === "turn_files" && r.turn >= codeTurn ? r.files.map((f) => f.path) : [])))].filter((f) => !differ.includes(f)) : [];
    const counts = applied ? { restored: applied.restored, removed: applied.removed } : {};
    const said: ChatBody = {
      type: "rewind",
      to_turn: from,
      code: Boolean(applied),
      conversation,
      ...(applied ? { snap: applied.snap, files: applied.files, ...counts } : {}),
      ...(code ? { skipped: skipped.length } : {}),
      ...(same.length ? { same } : {}),
      ...(codeTurn !== from ? { code_turn: codeTurn } : {}),
    };

    if (!conversation || !records.some((r) => r.type === "chat.start")) await this.chatNow(s, said);
    else {
      // Each CLI whose session saw a dropped turn loses it: its next turn starts a new one (ADR 0007 Decision 2). The chat's
      // own gets its link back below, once it is cut too.
      const gone = new Set([...clisOf(records, from)].filter((cli) => cli !== s.backend));
      if (cut) gone.add(s.backend);
      // Claude goes on in the same session: its link may be among what is cut.
      const link: ChatBody[] = bid && point?.beforeUuid ? [{ type: "link", cli: s.backend, session: bid }] : [];
      const then: ChatBody[] = [...link, ...[...gone].map((cli) => ({ type: "link" as const, cli, session: "" })), said];
      if (cut) await this.o.chats.truncate(s.id, from, then);
      else await this.o.chats.dropUndelivered(s.id, from, then);
      // Taint read in a dropped turn is gone from the conversation; one read before stays (T-162).
      s.tainted = await this.o.chats.state(s.id).then((x) => x.tainted, () => s.tainted);
    }
    if (conversation) {
      s.plan = undefined;
      s.offer = undefined;
      s.measured.clear();
      s.turn = from - 1;
      if (bid && cut) {
        this.denyPending(s);
        for (const m of s.mcps) m.stop();
        // Codex id of the first turn dropped that it took, read before the cut.
        const ref = records.find((r) => r.type === "turn_end" && r.turn === cut.turn && r.ref);
        // Going back to before its first turn would leave it with nothing, not with the turns that stay.
        const more = records.slice(sessionStart(records, s.backend)).some((r) => r.type === "user" && !r.undelivered && r.turn < cut.turn);
        const turnRef = ref?.type === "turn_end" && cut.keep > 0 && more && !s.fresh && !wasCompacted(records, s.backend) ? ref.ref : undefined;
        lost ??= await this.cutAi(s, bid, turnRef, point?.beforeUuid).then(
          () => undefined,
          (e: unknown) => whyFailed(e),
        );
        if (lost) await this.dropAi(s);
      }
    }
    this.track(
      this.o.audit.append({
        session: s.id,
        kind: "session.rewind",
        detail: { keep_user_turns: keep, conversation, code, ...counts, ...(code ? { skipped: skipped.length, ...(preview?.unavailable ? { unavailable: preview.unavailable } : {}) } : {}), ...(lost ? { ai_lost: lost } : {}) },
      }),
    );
    return { ok: true, ...(code ? { ...counts, restored: applied?.restored ?? 0, removed: applied?.removed ?? 0, skipped } : {}), ...(lost && bid ? { ai_lost: lost } : {}) };
  }

  /** The chat's AI forgets what was cut: Codex goes back to before its turn `turnRef`, Claude goes on from its message `at`, any other starts anew. */
  private async cutAi(s: Session, bid: string, turnRef: string | undefined, at: string | undefined): Promise<void> {
    if (s.handle.revertTo && turnRef) {
      await this.inTime(s, s.handle.revertTo(turnRef));
      await this.chatNow(s, { type: "link", cli: s.backend, session: bid });
      return;
    }
    await within(s.handle.close(), CLOSE_MS);
    s.backendSessionId = undefined;
    // Written again when the AI is ready. Until then a restart starts a new session: the old one still has what was cut.
    s.linked = undefined;
    s.handle = await this.startHandle(s, at ? { backendSessionId: bid, fork: false, atMessageId: at } : undefined, this.cutMs);
  }

  /** The chat goes on without the session its AI was in: the next message starts a new one, with the turns of the chat. */
  private async dropAi(s: Session): Promise<void> {
    await within(s.handle.close(), CLOSE_MS);
    s.handle = closedHandle;
    s.reopen = true;
    s.fresh = true;
    s.inSync = false;
    s.backendSessionId = undefined;
    s.linked = undefined;
  }

  /** `session.rewind_undo` (T-103.11): put the files of the last code rewind back as they were before it. */
  async rewindUndo(params: unknown): Promise<{ ok: true; restored: number; removed: number }> {
    const c = await this.liveOrClosed(obj(params).session_id);
    const s = c.s;
    if (!s) return this.undoNow(c);
    return this.whileCutting(s, async () => {
      // Busy, so that no merge takes in files that are half put back (T-372.6).
      s.rewinding = true;
      try {
        return await this.undoNow(c);
      } finally {
        s.rewinding = false;
        this.pump();
      }
    });
  }

  private async undoNow(c: Awaited<ReturnType<SessionManager["liveOrClosed"]>>): Promise<{ ok: true; restored: number; removed: number }> {
    await this.mergeOver(c);
    if (c.s && (c.s.running || c.s.queued)) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    const last = lastUndoable(await c.records());
    if (!last) throw new RpcFailure(ErrorCodes.InvalidRequest, "no code rewind to undo (a turn ran since, or it was undone)");
    const r = await undoRewind(c.cwd, c.id, last.snap, last.files);
    if (c.s) await this.chatNow(c.s, { type: "rewind_undo", snap: last.snap });
    else await this.o.chats.append(c.id, { type: "rewind_undo", snap: last.snap });
    this.track(this.o.audit.append({ session: c.id, kind: "session.rewind_undo", detail: { snap: last.snap, ...r } }));
    return { ok: true, ...r };
  }

  /**
   * `session.rewind_state` (T-121): whether "Undo rewind" still works for this chat and what the rewind
   * did, so Studio shows the button again when the chat is opened (also after the app restarted).
   */
  async rewindState(params: unknown): Promise<{ undo: { restored: number; removed: number } | null }> {
    const c = await this.liveOrClosed(obj(params).session_id);
    const last = lastUndoable(await c.records());
    return { undo: last ? { restored: last.restored, removed: last.removed } : null };
  }

  /**
   * A live chat, or one of an earlier run not reopened yet (T-121: Studio reopens it only on the next
   * message): its id, folder and `chat.jsonl` records. Unknown id → `unknown session`.
   */
  private async liveOrClosed(id: unknown): Promise<{ s?: Session; id: string; cwd: string; records: () => Promise<ChatRecord[]> }> {
    const s = typeof id === "string" ? this.sessions.get(id) : undefined;
    if (s) return { s, id: s.id, cwd: s.cwd, records: () => this.chatRecords(s) };
    const r = typeof id === "string" ? await this.reopenable(id) : null;
    if (!r) throw new RpcFailure(ErrorCodes.InvalidParams, `unknown session: ${String(id)}`);
    return { id: r.id, cwd: r.cwd, records: () => this.o.chats.read(r.id).catch(() => []) };
  }

  /**
   * `session.summarize` (T-103.13, like Claude CLI's "Summarize from here / up to here"): a fresh Ask
   * session of the chat's CLI summarizes turns `keep_user_turns + 1`… (`range: "from"`) or …`keep_user_turns`
   * (`"upto"`), widened to whole older summaries it overlaps. `chat.jsonl` keeps the turns and gets a
   * `summary` record; every CLI session of the chat is dropped, so the next turn starts a new one that
   * gets the summary in place of those turns (`buildDelta`). Files are not touched. Nothing changes
   * when the summarizer fails or is stopped.
   */
  async summarizeTurns(params: unknown): Promise<{ ok: true; summary: string; from_turn: number; to_turn: number }> {
    const s = this.get(obj(params).session_id);
    if (s.summing) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    s.summing = true;
    try {
      return await this.summarizeInner(params);
    } finally {
      s.summing = false;
      this.pump();
    }
  }

  private async summarizeInner(params: unknown): Promise<{ ok: true; summary: string; from_turn: number; to_turn: number }> {
    const p = obj(params);
    const s = this.get(p.session_id);
    if (s.running || s.starting || s.queued) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    const keep = this.keepOf(p);
    const range = p.range;
    if (range !== "from" && range !== "upto") throw new RpcFailure(ErrorCodes.InvalidParams, 'range must be "from" or "upto"');
    const text = str(p.text);
    const instructions = str(p.instructions)?.slice(0, 2000);
    const records = await this.chatRecords(s);
    if (!records.some((r) => r.type === "chat.start")) throw new RpcFailure(ErrorCodes.InvalidRequest, "this chat has no conversation record to summarize");
    const turns = records.flatMap((r) => (r.type === "user" ? [r.turn] : []));
    const at = turnAfter(records, keep);
    const picked = records.find((r) => r.type === "user" && r.turn === at);
    if (text && (picked?.type !== "user" || !startsAlike(picked.text, text))) {
      throw new RpcFailure(ErrorCodes.InvalidParams, "message not found in the chat (the chat and the core disagree)");
    }
    let from = range === "from" ? at : 1;
    let to = range === "from" ? Math.max(0, ...turns) : at - 1;
    for (const old of activeSummaries(records)) {
      if (old.to_turn >= from && old.from_turn <= to) {
        from = Math.min(from, old.from_turn);
        to = Math.max(to, old.to_turn);
      }
    }
    const file = this.o.chats.file(s.id);
    const input = from <= to ? summaryInput(records, from, to, file) : "";
    if (!input) throw new RpcFailure(ErrorCodes.InvalidParams, "no turns to summarize there");
    // An unknown AI cannot sum up without the repo's config, as the others do (T-367.7).
    this.known(s.backend);
    if (!this.repoFiles(s.backend)) {
      // No turn starts while the files are looked at.
      s.starting = true;
      try {
        await this.reviewRepo(s, s.backend, false);
      } finally {
        s.starting = false;
      }
    }

    s.running = true;
    s.turnCli = undefined;
    let summary: string;
    try {
      summary = (
        await this.runSide(s, {
          cli: s.backend,
          id: `sum-${randomUUID().slice(0, 8)}`,
          prompt: summaryPrompt(input, instructions),
          systemAppend: SUMMARY_SYSTEM,
          maxTurns: 1,
          decide: () => Promise.resolve<Decision>({ action: "deny", reason: "summarize from the turns in the message; do not use tools." }),
          taint: () => {}, // every tool call is refused: nothing to taint
        })
      ).trim();
      if (!summary) throw new Error("the AI gave no summary");
    } catch (e) {
      throw new RpcFailure(ErrorCodes.Internal, `summary failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      s.running = false;
      this.pump();
    }
    if (summary.length > SUMMARY_MAX_CHARS) summary = `${summary.slice(0, SUMMARY_MAX_CHARS - 1)}…`;

    await this.chatNow(s, { type: "summary", from_turn: from, to_turn: to, cli: s.backend, text: summary, ...(instructions ? { instructions } : {}) });
    // Every CLI's own history still has the summarized turns: drop the sessions, the next turn starts a new one.
    const links = (await this.o.chats.state(s.id).catch(() => null))?.links ?? new Map<string, string>();
    for (const cli of new Set([...links.keys(), s.backend])) await this.chatNow(s, { type: "link", cli, session: "" });
    s.plan = undefined;
    s.measured.clear();
    this.denyPending(s);
    await s.handle.close().catch(() => undefined);
    s.backendSessionId = undefined;
    s.linked = undefined;
    try {
      s.handle = await this.startHandle(s);
    } catch (e) {
      if (!(e instanceof RpcFailure && e.code === REPO_CONFIG_REVIEW)) throw e;
      // The files changed while it summed up (T-367.7): the summary is there, the next message asks and starts the AI.
      await this.dropAi(s);
    }
    this.track(this.o.audit.append({ session: s.id, kind: "session.summarize", detail: { range, from_turn: from, to_turn: to, cli: s.backend, chars: summary.length, instructions: Boolean(instructions) } }));
    return { ok: true, summary, from_turn: from, to_turn: to };
  }

  /**
   * `session.compact {session_id, cli}` (T-344): the chat's AI compacts its own session, as its `/compact` does.
   * The chat keeps all its messages and gets no turn; the sessions of its other AIs are not touched.
   */
  async compact(params: unknown): Promise<{ ok: true }> {
    const p = obj(params);
    const s = this.get(p.session_id);
    if (s.running || s.starting || s.queued || s.rewinding) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    if (str(p.cli) !== s.backend) throw new RpcFailure(ErrorCodes.InvalidRequest, `this chat is with ${s.backend} now`);
    this.known(s.backend);
    const nothing = () => new RpcFailure(ErrorCodes.InvalidRequest, "there is nothing to compact yet");
    if (s.fresh) throw nothing();
    s.starting = true;
    s.aborted = false;
    try {
      // The repository's hooks run on a compaction too, so its config is checked as before a turn.
      await this.reviewRepo(s, s.backend, false);
      s.running = true;
    } finally {
      s.starting = false;
      if (!s.running) queueMicrotask(() => this.pump());
    }
    const t0 = performance.now();
    const cli = s.backend;
    let failed: string | undefined;
    try {
      await s.closing?.catch(() => undefined);
      await s.measuring;
      if (this.stale(s) || s.handle.outdated?.()) await this.reopenStale(s);
      else if (s.historyBroken) await this.resumeRepaired(s);
      if (s.fresh) throw nothing();
      const no = s.handle.compact ? s.handle.cannotCompact?.() : `${cli} cannot compact a chat`;
      if (no) throw new RpcFailure(ErrorCodes.InvalidRequest, no);
      const last = await this.runCompact(s);
      const base = s.measured.get(cli)?.base;
      s.measured.delete(cli);
      const turn = this.turnOf(s);
      await this.chatNow(s, { type: "compact", turn, cli });
      const now = last ?? (await this.askContext(s));
      if (now) {
        const rows = "rows" in now ? now.rows.map(({ items: _items, ...row }) => row) : undefined;
        const m: Measured = { turn, used: now.used, window: now.window, model: now.model, ...(base !== undefined ? { base } : {}), ...(rows ? { rows } : {}) };
        s.measured.set(cli, m);
        await this.chatNow(s, { type: "context", cli, ...m });
      }
      return { ok: true };
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
      throw e instanceof RpcFailure ? e : new RpcFailure(ErrorCodes.Internal, failed);
    } finally {
      s.running = false;
      this.track(this.o.audit.append({ session: s.id, kind: "session.compact", detail: { cli, ok: failed === undefined, ms: Math.round(performance.now() - t0), ...(failed !== undefined ? { error: failed } : {}) } }));
      this.pump();
    }
  }

  /** The compaction itself; throws when it failed, was stopped or takes too long. Its last `context`, if any. */
  private async runCompact(s: Session): Promise<Extract<BackendEvent, { type: "context" }> | undefined> {
    let end!: (failed?: Error) => void;
    const done = new Promise<Error | undefined>((r) => (end = r));
    const c: NonNullable<Session["compacting"]> = { ok: false, ended: false, end };
    if (s.aborted) throw new Error(COMPACT_STOPPED);
    s.compacting = c;
    const timer = setTimeout(() => end(new Error("the AI did not finish in 5 minutes")), COMPACT_MS);
    try {
      s.handle.compact!().catch((e: unknown) => end(e instanceof Error ? e : new Error(String(e))));
      const failed = await done;
      if (!failed) return c.context;
      // Still at it, or in a state nobody knows: the next message resumes the session in a new process.
      if (!c.ended) {
        s.reopen = true;
        await s.handle.close().catch(() => undefined);
      }
      throw failed;
    } finally {
      clearTimeout(timer);
      s.compacting = undefined;
    }
  }

  /** An event of a CLI that compacts; true = it is handled like any other as well. */
  private compactEvent(s: Session, ev: BackendEvent): boolean {
    const c = s.compacting!;
    switch (ev.type) {
      case "ready":
      case "quota":
      case "history.broken":
      case "history.repaired":
        return true;
      case "compacted":
        c.ok = true;
        break;
      case "context":
        c.context = ev;
        break;
      case "message":
        // Claude says in words why it did not ("Not enough messages to compact.").
        if (ev.role === "assistant") c.error ??= assistantText(ev.content)?.slice(0, 300) || undefined;
        break;
      case "error":
        if (ev.code === "auth_required") s.reopen = true;
        c.error = ev.message;
        break;
      case "usage":
        this.auditUsage(s, ev);
        break;
      case "turn.end":
        c.ended = true;
        c.end(c.ok ? undefined : new Error(c.error ?? "the AI ended without compacting"));
        break;
      default:
    }
    return false;
  }

  private auditUsage(s: Session, ev: Extract<BackendEvent, { type: "usage" }>): void {
    this.track(this.o.audit.append({ session: s.id, kind: "usage", inputTokens: ev.inputTokens, outputTokens: ev.outputTokens, usd: ev.usd, detail: { usdKind: ev.usdKind, cacheRead: ev.cacheRead, cacheWrite: ev.cacheWrite } }));
  }

  /**
   * `session.fork` (T-032.3): a new chat in the same folder that continues a copy of this chat's
   * Claude session (Claude `forkSession`), cut before `keep_user_turns` when given. `chat.jsonl` is
   * copied up to the cut (T-103.11; code rewind in the new chat covers only its own turns). The source is unchanged.
   * An AI that does not answer in time: as for `rewind`, the new chat is there and its AI starts anew (`ai_lost`, T-381).
   */
  async fork(params: unknown, ctx?: CallContext): Promise<{ session_id: string; ai_lost?: string }> {
    const s = this.get(obj(params).session_id);
    return this.whileCutting(s, () => this.forkInner(s, obj(params), ctx));
  }

  private async forkInner(s: Session, p: Record<string, unknown>, ctx?: CallContext): Promise<{ session_id: string; ai_lost?: string }> {
    const keep = p.keep_user_turns;
    if (keep !== undefined && (typeof keep !== "number" || !Number.isInteger(keep) || keep < 0)) throw new RpcFailure(ErrorCodes.InvalidParams, "keep_user_turns must be a whole number");
    // A chat several CLIs answered (T-103.5): the copy starts a new session and gets the copied turns as context.
    const records = await this.inTime(s, this.chatRecords(s));
    // So does one of an AI that opens no old session, or is gone (T-367.6).
    const multi = clisOf(records).size > 1 || sessionStart(records, s.backend) > 0 || (keep !== undefined && wasCompacted(records, s.backend)) || !this.ais.can(s.backend, "resume");
    const bid = multi ? undefined : (s.backendSessionId ?? lastSession(records, s.backend) ?? (await this.inTime(s, this.backendIdOf(s))));
    let at: string | undefined;
    let copy = Boolean(bid) && !letGo(records, s.backend);
    // No cut in the CLI's history when only messages it never got are left out (T-269): the whole of it is copied.
    const cut = bid && typeof keep === "number" ? cutInCli(records, turnAfter(records, keep), keep, str(p.text), this.cutsItself(s)) : null;
    if (bid && cut) {
      const point = await this.inTime(s, this.cutFor(s, bid, cut, { keep: keep as number, text: str(p.text) }));
      at = point.beforeUuid;
      copy = Boolean(at); // cut before the first message: an empty chat
    }
    const r = await this.open(
      {
        workspace: s.cwd,
        backend: s.backend,
        mode: s.mode,
        permission: s.permMode,
        // A copy of a chat in the main checkout splits like it (T-228.2); one in a worktree shares it (T-166).
        worktree: s.worktree ? "off" : s.worktreeMode,
        ...(s.model ? { model: s.model } : {}),
        ...(s.effort ? { effort: s.effort } : {}),
        ...(this.loadsConfig(s) && p.repo_config !== "ignore" ? {} : { repo_config: "ignore" }),
        ...(s.unattended ? { unattended: true } : {}),
        ...(copy && bid ? { resume_backend_session: bid, fork: true, ...(at ? { at_message_id: at } : {}) } : {}),
      },
      ctx,
      { fork: true },
    );
    // The new chat's conversation, up to the cut (T-103.11); its turns go on from there.
    await s.closing?.catch(() => {});
    await this.settle();
    const copied = await this.o.chats.copyConversation(s.id, r.session_id, typeof keep === "number" ? turnAfter(records, keep) : undefined).catch(() => null);
    const forked = this.sessions.get(r.session_id);
    if (forked) {
      forked.turn = copied ?? 0;
      // A new session, open already (Codex) or not before the next message (Claude): the copied turns are not in it.
      if (copied && (!copy || r.ai_lost)) await this.chatNow(forked, { type: "link", cli: forked.backend, session: forked.backendSessionId ?? "", told: true });
      // Nor in the one another AI that took some of them starts here.
      const others = copied ? clisOf(records, 1) : new Set<string>();
      others.delete(forked.backend);
      for (const cli of others) await this.chatNow(forked, { type: "link", cli, session: "", told: true });
      // The copy carries the source's taint up to the cut (T-162); a failed copy keeps the source's.
      forked.tainted = copied === null ? s.tainted : await this.o.chats.state(r.session_id).then((x) => x.tainted, () => s.tainted);
    }
    this.track(this.o.audit.append({ session: r.session_id, kind: "session.fork", detail: { from: s.id, ...(typeof keep === "number" ? { keep_user_turns: keep } : {}) } }));
    return { session_id: r.session_id, ...(r.ai_lost ? { ai_lost: r.ai_lost } : {}) };
  }

  /** Base and reason recorded when the worktree at `dir` was made (any chat: a fork shares it). */
  private async worktreeRecord(dir: string): Promise<{ base?: string; reason?: WorktreeReason } | null> {
    const recs = await this.o.audit.query(undefined, Number.MAX_SAFE_INTEGER);
    const rec = [...recs].reverse().find((e) => e.kind === "worktree.create" && typeof e.path === "string" && samePath(e.path, dir));
    if (!rec) return null;
    const d = rec.detail ?? {};
    const reason = d.reason === "forced" || d.reason === "write" || d.reason === "other_running" || d.reason === "dirty" ? d.reason : undefined;
    return { ...(typeof d.base === "string" ? { base: d.base } : {}), ...(reason ? { reason } : {}) };
  }

  /**
   * `session.folder` (T-082): the folder a chat works in, so Studio's file views read the same files as
   * the AI. A chat not open in this core: the folder its log started in. `null` = not known, or gone
   * (a discarded worktree, also under a fork that shared it).
   */
  async folder(params: unknown): Promise<{ folder: string | null }> {
    const id = str(obj(params).session_id) ?? "";
    const cwd = this.sessions.get(id)?.cwd ?? (await this.reopenable(id))?.cwd;
    const there = cwd ? await stat(cwd).then((x) => x.isDirectory()).catch(() => false) : false;
    return { folder: cwd && there ? cwd : null };
  }

  /**
   * What a command the user runs from a card of chat `id` is judged by, and where it runs (T-394); also for a chat of an earlier run.
   * Null: the chat or its folder is not there.
   */
  async runContext(id: string): Promise<{ cwd: string; tainted: boolean; chatDir: string; coreDir: string } | null> {
    const { folder } = await this.folder({ session_id: id });
    if (!folder) return null;
    const live = this.sessions.get(id);
    // Not readable: as if it had read something from outside, so it asks.
    const tainted = live ? live.tainted : await this.o.chats.state(id).then((x) => x.tainted, () => true);
    return { cwd: folder, tainted, chatDir: path.dirname(this.o.chats.file(id)), coreDir: this.o.chats.dataDir };
  }

  /**
   * `session.overview` (T-351.2): where the chat works, the files the AI made and the outside tools its CLI is connected to.
   * Also for a chat of an earlier run; its CLI does not run, so it has no connectors. What a turn just made is written
   * after its `done`: waited for, or the client would miss it.
   */
  async overview(params: unknown): Promise<{ environment: ChatEnvironment | null; outputs: ChatOutputs; connectors: Connector[]; background?: ChatBackground }> {
    const id = str(obj(params).session_id) ?? "";
    const s = this.sessions.get(id);
    if (s?.closing) await within(s.closing, OUTPUTS_WAIT_MS);
    const connectors = s ? this.connectorsOf(s) : [];
    const [environment, outputs] = await this.madeIn(id, s);
    const told = { environment, outputs, connectors: await connectors };
    // Last: an event sent while the rest was read must not be older than this answer.
    return { ...told, ...(s?.background ? { background: s.background } : {}) };
  }

  private async madeIn(id: string, s: Session | undefined): Promise<[ChatEnvironment | null, ChatOutputs]> {
    const { folder } = await this.folder({ session_id: id });
    if (!folder) return [null, { files: [] }];
    const moved = s ? (s.splitFrom && s.splitTurn !== undefined ? { turn: s.splitTurn, from: s.splitFrom } : undefined) : lastMove(await this.o.log.read(id).catch(() => []));
    const records = await this.o.chats.read(id).catch(() => []);
    return Promise.all([environmentOf(folder), outputsOf(folder, records, moved)]);
  }

  /** The file on disk behind one path of `session.overview`; `null` when it is not (or no longer) one of them. Main opens nothing the core did not name. */
  async outputPath(params: unknown): Promise<{ path: string | null }> {
    const id = str(obj(params).session_id) ?? "";
    const { folder } = await this.folder({ session_id: id });
    const [, outputs] = await this.madeIn(id, this.sessions.get(id));
    const file = outputs.files.find((f) => f.path === obj(params).path);
    return { path: folder && file ? path.resolve(folder, file.path) : null };
  }

  private noteBackground(s: Session, ev: Extract<BackendEvent, { type: "background" }>): void {
    const b = s.background ?? { running: [], finished: 0, failed: 0, stopped: 0 };
    s.background = { ...b, running: ev.running, ...(ev.ended ? { [ev.ended]: b[ev.ended] + 1 } : {}) };
    this.emit(s, { type: "background", background: s.background });
  }

  /** `session.stop_background` (T-351.3): the user ends one task of `background`. What becomes of it comes as an event. */
  async stopBackground(params: unknown): Promise<{ ok: boolean }> {
    const p = obj(params);
    const s = this.sessions.get(str(p.session_id) ?? "");
    const task = s?.background?.running.find((t) => t.id === p.id);
    if (!s || !task || !s.handle.stopBackground) return { ok: false };
    this.track(this.o.audit.append({ session: s.id, kind: "background.stop", detail: { cli: s.backend, title: task.title, ...(task.command ? { command: task.command } : {}) } }));
    if (!(await within(s.handle.stopBackground(task.id).then(() => true), STOP_BACKGROUND_MS))) throw new RpcFailure(ErrorCodes.Internal, `${this.ais.name(s.backend)} did not stop it`);
    return { ok: true };
  }

  /**
   * `session.halt` (T-351.5): the user deletes or archives a chat in the middle of something. Unlike `abort` it answers once
   * nothing runs any more: the turn, then what it left in the background. A CLI that does not end its turn is closed (`closed`);
   * the chat goes on with its next message. `ok: false`: a background command could not be stopped, or a newer turn runs.
   */
  async halt(params: unknown): Promise<{ ok: boolean; closed?: true }> {
    const s = this.sessions.get(str(obj(params).session_id) ?? "");
    if (!s) return { ok: true }; // not open: nothing of it runs
    const ms = this.o.haltMs ?? HALT_MS;
    const here = () => this.sessions.get(s.id) === s;
    // The turn it was asked to stop: a message sent since has reset `aborted`, and its turn is not ours to end.
    const stuck = () => here() && (s.running || s.starting === true) && s.aborted;
    s.halting = true; // stays when its CLI is closed: this `Session` starts nothing more
    const aborting = this.abort({ session_id: s.id });
    s.checks?.abort();
    await within(aborting, ms);
    for (const until = Date.now() + ms; stuck() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 50));
    const left = await Promise.all((here() ? (s.background?.running ?? []) : []).map((t) => this.stopBackground({ session_id: s.id, id: t.id }).then((r) => r.ok || !s.background?.running.some((x) => x.id === t.id), () => false)));
    const ok = left.every(Boolean);
    // A CLI may say a moment later that they are gone.
    for (const until = Date.now() + Math.min(ms, 3000); ok && here() && s.background?.running.length && Date.now() < until; ) await new Promise((r) => setTimeout(r, 50));
    if (!stuck()) {
      s.halting = false;
      return { ok: ok && !this.goesOn(s.id) };
    }
    await this.inTurn(s.id, async () => {
      if (!stuck()) return;
      await within(this.closeSession(s, "halted"), ms);
      s.clients.clear(); // whatever it still says is not about the chat that is opened next
    });
    return { ok, closed: true };
  }

  /** Something runs in the chat, or will as soon as there is room for it: also a message of the phone in line (T-327.6). */
  private goesOn(id: string): boolean {
    const s = this.sessions.get(id);
    return this.waiting.of(id).some((m) => !m.held) || Boolean(s && (this.busy(s) || s.background?.running.length));
  }

  /** None when the CLI does not say, or not soon. */
  private async connectorsOf(s: Session): Promise<Connector[]> {
    if (!s.handle.connectors || this.stale(s)) return [];
    return (await within(s.handle.connectors(), CONNECTORS_ASK_MS)) ?? [];
  }

  /** `backfill` on reopen; a failure is audited and never stops the chat from opening. */
  private async backfillChat(id: string, cwd: string, cli: string, fallbackSession?: string): Promise<void> {
    try {
      const session = (await this.o.chats.state(id)).links.get(cli) ?? fallbackSession;
      const n = await backfill({ chats: this.o.chats, chat: id, cwd, cli, backend: this.ais.get(cli), ...(session ? { session } : {}), ...(this.o.snapshot ? { snapshot: this.o.snapshot } : {}) });
      if (n) this.track(this.o.audit.append({ session: id, kind: "backfill", detail: { records: n } }));
    } catch (e) {
      this.track(this.o.audit.append({ session: id, kind: "backfill", detail: { error: e instanceof Error ? e.message : String(e) } }));
    }
  }

  /**
   * A chat of an earlier run that can be reopened: its event log, its folder still there, the CLI of its
   * last turn and that CLI's session (from `chat.jsonl` links; older chats: the event log).
   */
  private async reopenable(sid: string): Promise<{ id: string; cwd: string; cli: string; backendSessionId?: string; worktreeMode: WorktreeMode } | null> {
    if (!SAFE_SESSION_ID.test(sid)) return null;
    await this.settle();
    const recs = await this.o.log.read(sid).catch(() => []);
    const start = recs.find((r) => r.body.type === "session.start");
    if (!start || start.body.type !== "session.start") return null;
    const cwd = currentCwd(recs) ?? start.body.cwd;
    if (!(await stat(cwd).then((x) => x.isDirectory()).catch(() => false))) return null;
    const st = await this.o.chats.state(sid).catch(() => null);
    const cli = st?.cli ?? start.body.backend;
    const bid = st?.started ? st.links.get(cli) : backendSession(recs, cli);
    return { id: sid, cwd, cli, ...(bid ? { backendSessionId: bid } : {}), worktreeMode: start.body.worktree ?? "off" };
  }

  /** What `~/.silence` gives a session in `workspace` (profile, skills, link to Claude CLI, warnings). */
  async profileStatus(params: unknown): Promise<PersonalSummary> {
    const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
    return personalSummary(await loadPersonal(this.o.home, str(p.workspace), this.cliDir()));
  }

  /**
   * Claude config folder that `~/.silence` is linked into (T-091): `claudeDir` when given, else the
   * real `~/.claude` only for the real `~/.silence` (a test home never touches the user's Claude).
   */
  private cliDir(): string | null {
    if (this.o.claudeDir) return this.o.claudeDir;
    return path.resolve(this.o.home) === path.resolve(silenceHome()) ? defaultClaudeDir() : null;
  }

  /** Link `~/.silence` into Claude CLI; a failure is logged, never blocks a chat. */
  private async linkCli(): Promise<void> {
    const dir = this.cliDir();
    if (!dir) return;
    try {
      await linkPersonalToCli(this.o.home, dir);
    } catch (e) {
      console.warn(`[core] could not link ~/.silence into ${dir}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `line`: a message of the phone whose turn it is (`sendOut`), which has a slot already. */
  async prompt(params: unknown, ctx?: CallContext, line?: WaitingMessage): Promise<{ ok: true; turn: number; queued?: boolean }> {
    const p = obj(params);
    const s = this.get(p.session_id);
    this.join(s, ctx);
    const text = typeof p.text === "string" ? p.text : "";
    const context = str(p.context);
    // Images alone are a message (T-342).
    if (!text.trim() && !context && !(Array.isArray(p.images) && p.images.length)) throw new RpcFailure(ErrorCodes.InvalidParams, "text is required");
    const replyTo = str(p.reply_to);
    if (replyTo) await this.readOffer(s);
    if (s.running || s.starting || (line && this.busy(s))) throw replyTo ? replyOver("a turn is already running") : new RpcFailure(ErrorCodes.InvalidRequest, "a turn is already running", { code: "chat_busy" });
    // No wait since the check above: the answer the button stood under is still the last one.
    if (replyTo && (s.offer?.id !== replyTo || !s.offer.items.includes(text))) throw replyOver();
    // Bypass lifts hard blocks; only the user at the machine may run a turn in it (T-014).
    const remote = line !== undefined || ctx?.origin === "remote";
    if (remote && s.permMode === "bypass") throw inBypass();
    // Claimed before the first await, so a prompt from another client in the meantime is refused (T-015).
    s.starting = true;
    let cli: string;
    let pick: TurnPick | null;
    let images: Array<{ mediaType: string; data: string }>;
    let full: boolean;
    try {
      s.remoteTurn = remote;
      // Reset before the first await: a Stop pressed while the turn is being prepared must stick (T-110).
      s.aborted = false;
      // The AI that takes this turn (T-103.5); missing = what Studio's picker shows (`turn_defaults`), else the chat's current one.
      const next = this.nextTurn(s, str(p.cli));
      cli = next.cli;
      this.known(cli);
      // Before the first await: an account switch checks it to see whether this CLI is busy (T-227).
      s.turnCli = cli;
      // The page was loaded again while its rewind was under way (T-381).
      await s.cutting;
      await this.mergeOver(s);
      if (this.sessions.get(s.id) !== s) throw new RpcFailure(ErrorCodes.InvalidParams, `unknown session: ${s.id}`); // discarded meanwhile
      // Automatic review (T-103.8, T-133): when (the app's setting) and who (the chat's reviewers), per turn; missing = none.
      // A remote turn (the phone, T-015) sends neither: it takes Studio's current choice (`turn_defaults`), else
      // what Studio set for this chat's last turn.
      if (!remote) {
        s.autoReview = AUTO_REVIEW_SETTINGS.includes(p.auto_review as AutoReviewSetting) ? (p.auto_review as AutoReviewSetting) : "off";
        s.reviewers = parseReviewers(p.reviewers);
      } else {
        if (s.defaults?.autoReview) s.autoReview = s.defaults.autoReview;
        if (s.defaults?.reviewers) s.reviewers = s.defaults.reviewers;
      }
      pick = turnPick(p) ?? next.pick;
      images = parseImages(p.images);
      s.userText = promptText(text, images.length);
      s.userImages = images;
      await this.reviewRepo(s, cli, p.repo_config === "ignore");
      s.rules = await this.rulesFor(s.project, s.cwd, this.localDir(s));
      // Count before marking this session as running, or it would take its own slot.
      full = !line && this.activeCount() >= this.maxConcurrent;
      s.running = true;
      s.turnAt = Date.now();
      s.plan = undefined;
    } finally {
      s.starting = false;
      if (!s.running) {
        s.turnCli = undefined;
        queueMicrotask(() => this.pump()); // what the phone sent meanwhile waits for this turn, which never came
      }
    }
    if (line?.told) this.tellWaiting(s.id);
    // Studio did not type this message: show it there (and on other phones) like its own (T-015).
    const request = line?.id ?? (remote ? str(p.request_id) : undefined);
    if (remote) this.emit(s, { type: "user_prompt", text, ...(images.length ? { images: images.length } : {}), ...(request ? { request } : {}) });
    if (full) {
      // No free slot: wait in line; the turn starts when another one finishes.
      s.queued = true;
      this.queue.push({ s, cli, start: () => this.startTurn(s, text, context, images, cli, pick, request, replyTo) });
      this.emit(s, { type: "trace", event: "queued", detail: { position: this.queue.length, limit: this.maxConcurrent } });
      return { ok: true, turn: s.turn + 1, queued: true };
    }
    try {
      await this.startTurn(s, text, context, images, cli, pick, request, replyTo);
    } catch (e) {
      const error = this.startError(s, cli, e);
      // Studio was told a turn started (`user_prompt`) and waits for its end: end it, as `pump` does (T-015).
      // An AI that is missing or signed out ends the turn the same way: a rejected RPC carries no code (T-253).
      if (remote || error) this.failStart(s, cli, e, error);
      // The phone keeps the text and shows the reason of a refused call; a failed start is not in its `session.history`.
      if (remote || !error) throw e;
    }
    return { ok: true, turn: s.turn };
  }

  /** Turns running now, or about to (queued ones excluded). */
  private activeCount(): number {
    return [...this.sessions.values()].filter((x) => (x.running && !x.queued) || x.draining).length;
  }

  /** Something goes on in the chat that a message has to wait for. */
  private busy(s: Session): boolean {
    return Boolean(s.running || s.starting || s.queued || s.rewinding || s.summing);
  }

  /** Start queued turns while there are free slots, then what the phone sent meanwhile, the oldest first (T-327.6). */
  private pump(): void {
    if (this.quitting) return;
    while (this.queue.length && this.activeCount() < this.maxConcurrent) {
      const next = this.queue.shift()!;
      next.s.queued = false;
      this.emit(next.s, { type: "trace", event: "dequeued", detail: {} });
      void next.start().catch((e) => this.failStart(next.s, next.cli, e, this.startError(next.s, next.cli, e)));
    }
    while (this.activeCount() < this.maxConcurrent) {
      const next = [...this.sessions.values()]
        .flatMap((s) => (this.mayGo(s) ? [{ s, m: this.waiting.next(s.id) }] : []))
        .reduce<{ s: Session; m: WaitingMessage } | null>((a, { s, m }) => (m && (!a || m.at < a.m.at) ? { s, m } : a), null);
      if (!next) return;
      void this.sendOut(next.s, next.m).catch(() => undefined); // it is held then, and says why
    }
  }

  /** Not while its CLI is still being opened. */
  private mayGo(s: Session): boolean {
    return !this.busy(s) && !s.draining && Boolean(s.handle);
  }

  /** `core.set_limit {max}`: turns at once (1..4, from Settings). */
  setLimit(params: unknown): { max: number } {
    this.maxConcurrent = clampLimit(Number(obj(params).max));
    this.pump();
    return { max: this.maxConcurrent };
  }

  /**
   * `session.pending` (T-213): what Studio's page needs again after it reloaded (Ctrl+R, or a crash): the
   * chats of this client with a user turn running or queued (a summary is not one), and the permission and
   * question cards still waiting, oldest first, each as its event was sent. A countdown card shows the
   * seconds left. `plans` (T-214): plans shown and not yet answered. `modes` (T-216): the work mode of each chat of this client. `seq`: the last `session.event`
   * number sent; the client's events up to it are in this answer, later ones are newer. Taken in one go (no await), so nothing changes in between.
   */
  pending(ctx: CallContext): {
    seq: number;
    running: Array<{ session_id: string; started_at: number }>;
    cards: Array<{ session_id: string; event: ClientEvent }>;
    plans: Array<{ session_id: string; markdown: string }>;
    modes: Array<{ session_id: string; mode: Mode }>;
    opened: Array<{ session_id: string } & OpenedChat>;
    waiting: Array<{ session_id: string; messages: ShownWaiting[] }>;
    background: Array<{ session_id: string; background: ChatBackground }>;
  } {
    const now = Date.now();
    const background: Array<{ session_id: string; background: ChatBackground }> = [];
    const running: Array<{ session_id: string; started_at: number }> = [];
    const plans: Array<{ session_id: string; markdown: string }> = [];
    const cards: Array<{ at: number; session_id: string; event: ClientEvent }> = [];
    const modes: Array<{ session_id: string; mode: Mode }> = [];
    const opened: Array<{ session_id: string } & OpenedChat> = [];
    for (const s of this.sessions.values()) {
      if (!s.clients.has(ctx)) continue;
      if (s.opened) opened.push({ session_id: s.id, ...s.opened });
      if (s.background) background.push({ session_id: s.id, background: s.background });
      modes.push({ session_id: s.id, mode: s.mode });
      if (s.running && s.turnAt !== undefined) running.push({ session_id: s.id, started_at: s.turnAt });
      if (s.plan !== undefined) plans.push({ session_id: s.id, markdown: s.plan });
      cards.push(...this.cardsOf(s, now));
    }
    cards.sort((a, b) => a.at - b.at);
    // Also of chats that are not open: the core was started again, and they did not go out.
    const waiting = this.waiting.ids().map((id) => ({ session_id: id, messages: this.waiting.shown(id) }));
    return { seq: this.eventSeq, running, cards: cards.map(({ session_id, event }) => ({ session_id, event })), plans, modes, opened, waiting, background };
  }

  /** The cards of a chat that wait for the user; a countdown card has the seconds it has left. */
  private cardsOf(s: Session, now: number): Array<{ at: number; session_id: string; event: PermissionEvent | QuestionEvent }> {
    const cards: Array<{ at: number; session_id: string; event: PermissionEvent | QuestionEvent }> = [];
    for (const p of s.pending.values()) {
      if (p.expiresAt === undefined) {
        cards.push({ at: p.at, session_id: s.id, event: p.event });
        continue;
      }
      const left = Math.ceil((p.expiresAt - now) / 1000);
      if (left <= 0) continue;
      const risk = p.event.risk ? { ...p.event.risk, countdown_s: left } : undefined;
      cards.push({ at: p.at, session_id: s.id, event: { ...p.event, ...(risk ? { risk } : {}) } });
    }
    for (const [request_id, q] of s.questions) cards.push({ at: q.at, session_id: s.id, event: { type: "question", request_id, questions: q.questions } });
    return cards;
  }

  /**
   * `session.states` (T-327.1): every chat open here, also those the client is not attached to, and the cards that wait
   * in them. In memory only, so that the phone can ask every few seconds.
   */
  states(): { chats: Array<{ session_id: string; state: ChatNow; ended?: ChatEnded; unsent?: number; steps?: { current: number; total: number; text: string } }>; cards: Array<{ session_id: string; event: PermissionEvent | QuestionEvent }> } {
    const now = Date.now();
    const cards = [...this.sessions.values()].flatMap((s) => this.cardsOf(s, now)).sort((a, b) => a.at - b.at);
    const waits = new Set(cards.map((c) => c.session_id));
    return {
      chats: [...this.sessions.values()].map((s) => {
        const busy = s.running || s.starting === true;
        // A plan is handed in while its turn still ends; it waits once that is over.
        const line = s.queued || (!busy && this.waiting.next(s.id) !== undefined);
        const state: ChatNow = waits.has(s.id) || (s.plan !== undefined && !busy) ? "needs_you" : line ? "queued" : busy ? "running" : "idle";
        const unsent = this.unsent(s.id);
        return { session_id: s.id, state, ...(s.ended && !busy && !s.queued ? { ended: s.ended } : {}), ...(unsent ? { unsent } : {}), ...(s.running && s.steps?.list ? { steps: { current: s.steps.list.current, total: s.steps.list.steps.length, text: s.steps.list.steps[s.steps.list.current] ?? "" } } : {}) };
      }),
      cards: cards.map(({ session_id, event }) => ({ session_id, event })),
    };
  }

  /** Messages of the phone that did not go out, and not because the user pressed Stop: they should hear of it. */
  unsent(id: string): number {
    return this.waiting.of(id).filter((m) => m.held && m.held.why !== "stopped").length;
  }

  /** `session.running`: chats with a turn running, starting or queued (T-007: quitting from the tray asks first). */
  runningCount(): { count: number } {
    let count = 0;
    for (const s of this.sessions.values()) if (s.running || s.starting || s.queued || this.waiting.next(s.id)) count++;
    return { count };
  }

  private async startTurn(s: Session, text: string, context: string | undefined, images: Array<{ mediaType: string; data: string }>, cli = s.backend, pick: TurnPick | null = null, request?: string, replyTo?: string): Promise<void> {
    s.queued = false;
    // The last turn's end snapshot must not see this turn's edits, and its `turn_end` goes before this
    // turn's `user` record (rewind and fork cut `chat.jsonl` at a `user` record).
    const t0 = performance.now();
    const closing = s.closing?.catch(() => {});
    const repick = pick !== null && (pick.model !== s.pick.model || pick.effort !== s.pick.effort);
    // Same CLI, same session that took the last turn: no delta, so the message need not wait for that
    // turn's end (T-178, ~1–3 s on a quick send). Its `user` record and start snapshot still do, below.
    // A new model or effort keeps the CLI session (`setModel`), so it does not need the wait either.
    const quick = closing !== undefined && s.inSync === true && cli === s.backend && !s.historyBroken && !this.stale(s) && !s.handle.outdated?.();
    if (!quick) await closing;
    let closingWait = Math.round(performance.now() - t0);
    let delta = "";
    let notes = "";
    try {
      if (images.length && !this.ais.can(cli, "images")) throw new RpcFailure(ErrorCodes.InvalidRequest, `${this.ais.name(cli)} takes no pictures`, { code: "no_images" });
      if (this.o.mcp && !this.o.mcp.loaded) await this.o.mcp.ready();
      if (cli !== s.backend) await this.switchCli(s, cli, pick ?? {});
      else {
        // One that hangs must not keep the turn running for good (T-381).
        if (this.stale(s) || s.handle.outdated?.()) await this.reopenStale(s, this.o.cutMs ?? OPEN_MS);
        else if (s.historyBroken) await this.resumeRepaired(s);
        if (repick) await this.applyPick(s, pick);
      }
      // Nothing is sent then: the client gives the message back with the reason (T-332).
      const refused = images.length ? await s.handle.refusesImages?.() : undefined;
      if (refused) throw new RpcFailure(ErrorCodes.InvalidRequest, refused, { code: "no_images" });
      // The turns this CLI's session has not seen (ADR 0007 Decision 3); "" in a chat one CLI answers.
      if (!quick) {
        const records = await this.chatRecords(s);
        delta = buildDelta(records, s.backend, this.o.chats.file(s.id), { fresh: s.fresh });
        // Work this CLI handed off that died with the core (T-122); a fresh session reads it in the delta.
        notes = [cutOffNote(records), s.fresh ? "" : lostWorkNote(records, s.backend)].filter(Boolean).join("\n\n");
      }
    } catch (e) {
      // The client shows this message and counts it, so the chat keeps it, marked as never received (T-269).
      await closing;
      // Not in a chat closed or deleted meanwhile: that would bring its folder back.
      if (this.sessions.get(s.id) === s) {
        this.countTurn(s);
        this.chat(s, { type: "user", turn: s.turn, text, cli, ...(images.length ? { images: images.length } : {}), ...(context ? { context_chars: context.length } : {}), undelivered: true });
        this.chat(s, { type: "turn_end", turn: s.turn, stop: "error" });
      }
      s.running = false;
      s.turnAt = undefined;
      s.userImages = undefined;
      s.ended = { at: new Date().toISOString(), outcome: "failed" };
      this.holdWaiting(s, "failed");
      this.pump();
      throw e;
    }
    this.countTurn(s);
    s.openTurn = s.turn;
    s.ranTurn = s.turn;
    const user: ChatBody = {
      type: "user",
      turn: s.turn,
      text,
      cli: s.backend,
      ...(s.pick.model ? { model: s.pick.model } : {}),
      ...(s.pick.effort ? { effort: s.pick.effort } : {}),
      ...(images.length ? { images: images.length } : {}),
      ...(request ? { request } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(context ? { context_chars: context.length } : {}),
      ...(delta ? { delta_chars: delta.length } : {}),
    };
    // Quick send: the `user` record waits for the last turn's `turn_end`, and every record after it waits
    // in line (`chatGate`); the start snapshot waits for both, so `decide` holds the first tool call.
    const logged = quick
      ? closing!.then(() => {
          closingWait = Math.round(performance.now() - t0);
          return this.chatNow(s, user);
        })
      : undefined;
    if (logged) this.gateChat(s, logged);
    else this.chat(s, user);
    s.verifyRound = 0;
    s.delegates = 0;
    s.reviewed = false;
    s.review = undefined;
    s.quotaOut = false;
    s.turnError = false;
    s.checksFailed = false;
    s.planSubmitted = false;
    s.lastAnswer = "";
    s.steps = undefined;
    s.replies = undefined;
    s.offer = null;
    s.midText = s.gapBefore = false;
    s.splitPending = false;
    s.splitDenies = 0;
    s.splitInterrupted = false;
    s.keepTurnRef = undefined;
    s.edits.clear();
    s.newFiles.clear();
    s.verifyFiles = [];
    const ready = this.startSnapshot(s, s.turn, () => closingWait, logged);
    // A CLI whose every tool call waits for `decide` gets the message now: `decide` holds its first call
    // until the snapshot is taken (T-163). Any other CLI could edit before that, so it waits here.
    if (this.ais.get(s.backend)?.info.capabilities.decide !== "callback") await ready;
    // Before the check below: a message stopped meanwhile must not go out. When it fails, the AI goes on with the servers it had.
    if (s.handle.syncMcp && !s.aborted) await within(s.handle.syncMcp(), MCP_SYNC_MS);
    // Stopped while the turn was being prepared: the CLI never gets the message (T-110). Nor when Studio quits.
    if (s.aborted || this.quitting) {
      this.finishTurn(s, "interrupted");
      return;
    }
    try {
      // The notes go after the user's text: a rewind finds the prompt by how it starts (`cutPoint`).
      const body = `${promptText(text, images.length)}${context ? `\n\n${context}` : ""}${notes ? `\n\n${notes}` : ""}`;
      const full = delta ? `${delta}\n\n${body}` : body;
      this.noteFirst(s, full, images.length);
      s.sent = true;
      await s.handle.send({ text: full, ...(images.length ? { images } : {}) });
      s.fresh = false;
      s.inSync = true;
    } catch (e) {
      s.sent = false;
      s.inSync = false;
      s.running = false;
      s.turnAt = undefined;
      s.ended = { at: new Date().toISOString(), outcome: "failed" };
      this.holdWaiting(s, "failed");
      this.pump();
      throw e;
    }
  }

  /** Before a message goes out: the first one of a new CLI session tells what its own prompt and tools take (T-343). */
  private noteFirst(s: Session, text: string, images: number): void {
    s.firstSent = s.fresh ? estTokens(text, images) : undefined;
    if (s.fresh) s.measured.delete(s.backend);
  }

  /** A CLI said how full its session is (T-343). */
  private noteContext(s: Session, ev: Extract<BackendEvent, { type: "context" }>): void {
    let base = s.measured.get(s.backend)?.base;
    if (s.firstSent !== undefined && ev.input) {
      base = Math.max(0, ev.input - s.firstSent);
      s.firstSent = undefined;
    }
    s.measured.set(s.backend, { turn: this.turnOf(s), used: ev.used, window: ev.window, model: ev.model, ...(base !== undefined ? { base } : {}) });
  }

  /** The next turn's number; the chat's first turn also shows what is wrong with the personal config. */
  private countTurn(s: Session): void {
    s.turn += 1;
    if (s.turn === 1 && s.personalWarnings.length) this.emit(s, { type: "trace", event: "profile", detail: { warnings: s.personalWarnings } });
  }

  /**
   * Take the turn's start snapshot (the undo point) in the background; `s.snapReady` resolves when it is
   * done and never rejects. Audit `snapshot` gets the time it took (T-163). A failure in a git repo is
   * told in the chat (`trace` `snapshot_failed`): that turn cannot be undone for code. Outside git: silent.
   * `after`: taken once this is done (a quick send: the last turn's end and this turn's `user` record, T-178).
   */
  private startSnapshot(s: Session, turn: number, closingWait: () => number, after?: Promise<unknown>): Promise<void> {
    s.snapStarted = performance.now();
    const ready = (async () => {
      await after?.catch(() => {});
      const t0 = performance.now();
      let ref: string | null = null;
      let error: string | undefined;
      try {
        ref = await (this.o.snapshot ?? takeSnapshot)(s.cwd, s.id, turn, this.quitStart.signal);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      const ms = Math.round(performance.now() - t0);
      if (ref) {
        s.snapshotTurn = turn;
        await this.o.audit.append({ session: s.id, kind: "snapshot", detail: { ref, turn, ms, closing_wait_ms: closingWait() } }).catch(() => {});
        return;
      }
      if (this.quitStart.signal.aborted && error === undefined) {
        // Stopped by `shutdown`, not failed. No tool of the turn ran without it (`decide`), so it changed nothing: said in
        // the chat, or no earlier turn could be rewound for code past this one (`previewRewind`).
        if (s.root) await this.chatNow(s, { type: "turn_files", turn, files: [] });
        return;
      }
      if (error === undefined && !s.root) return; // not a git repo: nothing to undo
      const reason = error ?? "git did not finish";
      this.emit(s, { type: "trace", event: "snapshot_failed", detail: { turn, reason } });
      await this.o.audit.append({ session: s.id, kind: "snapshot.failed", detail: { turn, ms, reason } }).catch(() => {});
    })().catch(() => {});
    s.snapReady = ready;
    s.snapStop = new Promise<void>((r) => (s.snapRelease = r));
    // Tracked: `settle()` (delete, fork, reopen) waits for the ref, so none is left behind.
    this.track(ready, "start snapshot");
    return ready;
  }

  /** `decide`: wait for the turn's start snapshot; the first tool call of the turn records how long it waited (T-163). */
  private async snapshotDone(s: Session): Promise<void> {
    if (!s.snapReady) return;
    const t0 = performance.now();
    await Promise.race([s.snapReady, s.snapStop]);
    if (s.aborted || s.snapStarted === undefined || s.delegateOf) return;
    s.snapStarted = undefined;
    this.track(this.o.audit.append({ session: s.id, kind: "snapshot_wait", detail: { turn: s.turn, wait_ms: Math.round(performance.now() - t0) } }));
  }

  /**
   * Hand the chat to another CLI between turns (T-103.5): resume its session from the chat's `link`
   * when it has one (a new session when that fails), keep folder, work mode and permission mode, close
   * the old session. Throws and keeps the old CLI when the new one cannot start.
   */
  private async switchCli(s: Session, cli: string, pick: TurnPick): Promise<void> {
    // Its last numbers are read from the process that is about to close.
    await s.measuring;
    const prev = { backend: s.backend, handle: s.handle, linked: s.linked, backendSessionId: s.backendSessionId, fresh: s.fresh, model: s.model, effort: s.effort, pick: s.pick, epoch: s.epoch };
    // Model names belong to one CLI: the new one starts on the turn's pick, or its own default (T-132).
    s.model = pick.model;
    s.effort = pick.effort;
    s.pick = pick;
    const link = (await this.o.chats.state(s.id).catch(() => null))?.links.get(cli);
    s.backend = cli;
    s.backendSessionId = undefined;
    s.linked = link;
    try {
      try {
        s.handle = await this.startHandle(s, link ? { backendSessionId: link, fork: false } : undefined);
      } catch (e) {
        if (!link) throw e;
        s.handle = await this.startHandle(s);
      }
    } catch (e) {
      Object.assign(s, prev);
      throw e;
    }
    await prev.handle.close().catch(() => undefined);
    this.track(this.o.audit.append({ session: s.id, kind: "cli_switch", detail: { from: prev.backend, to: cli, resumed: !s.fresh } }));
  }

  /** T-228: this call should stop softly so the chat moves into its own worktree first. */
  private async splitWanted(s: Session, call: ToolCall, v: Verdict): Promise<boolean> {
    if (s.worktreeMode !== "auto" || s.worktree || s.mode !== "agent" || s.delegateOf || !s.root || call.origin) return false;
    const p = typeof call.args.path === "string" ? call.args.path : undefined;
    const inRepo = p ? isInside(await realExistingPrefix(s.root), await realExistingPrefix(path.resolve(call.cwd || s.cwd, p))) : true;
    if (!splitTrigger(call, v, inRepo)) return false;
    // A call refused outright anyway (permission files, T-218) needs no worktree; in Bypass it would run, so it splits.
    if (levelOf(v) === "hard_block" && this.modeOf(s) !== "bypass") return false;
    if (!s.canSplit) s.canSplit = await canSplitAt(s.cwd);
    return s.canSplit;
  }

  /** T-228: after a split, a write/edit below the main checkout, or a shell command that names it. */
  private async touchesMain(s: Session, call: ToolCall): Promise<boolean> {
    const from = s.splitFrom!;
    if ((call.kind === "write" || call.kind === "edit") && typeof call.args.path === "string") {
      return isInside(await realExistingPrefix(from), await realExistingPrefix(path.resolve(call.cwd || s.cwd, call.args.path)));
    }
    if (call.kind === "shell" && typeof call.args.command === "string") {
      const norm = (x: string) => x.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      return norm(call.args.command).includes(norm(from));
    }
    return false;
  }

  /**
   * T-228: the CLI ended a turn that was soft-stopped. Make a worktree, reopen the CLI session there by
   * resume, and send "go on", all inside the same turn (the client sees no new turn, only
   * `worktree_split`). Failure → error, the turn ends, the chat stays in the main checkout (the next turn
   * tries again). Design: todo T-228 → Đã chốt 3.
   */
  private async splitAndContinue(s: Session): Promise<void> {
    const alive = () => this.sessions.get(s.id) === s;
    const from = s.cwd;
    const root = s.root!;
    let wt: WorktreeInfo | undefined;
    let moved = false;
    try {
      const dirty = await dirtyFiles(root);
      wt = await createWorktree(root, s.project, "write", this.o.worktreeBase);
      // Recorded at once, so tidying finds it even if a later step fails.
      this.track(this.o.audit.append({ session: s.id, kind: "worktree.create", path: wt.path, detail: { branch: wt.branch, base: wt.base, reason: wt.reason } }));
      if (!alive()) return void (await removeIfDone(wt).catch(() => undefined));
      const to = path.join(wt.path, await repoPrefix(from));
      const bid = await this.backendIdOf(s);
      await this.adoptRepoConfig(s, from, to);
      // The worktree has something that was not approved: an unknown AI waits there for the user's word (T-367.7).
      const held = !this.repoFiles(s.backend) && !(await this.approvedAs(await this.scan(to, s.backend), to, s.backend, from));
      // Close first (as `resumeRepaired`): the old CLI must not write the transcript while the new one resumes it.
      await s.handle.close().catch(() => undefined);
      s.cwd = to;
      s.worktree = wt;
      moved = true;
      let resumed = Boolean(bid);
      if (held) await this.dropAi(s);
      else try {
        s.handle = await this.startHandle(s, bid ? { backendSessionId: bid, fork: false } : undefined);
      } catch {
        resumed = false;
        try {
          s.handle = await this.startHandle(s);
        } catch (e) {
          // Back to the main checkout, where the CLI session still is.
          s.cwd = from;
          s.worktree = undefined;
          moved = false;
          s.handle = await this.startHandle(s, bid ? { backendSessionId: bid, fork: false } : undefined).catch(() => s.handle);
          throw e;
        }
      }
      if (!alive()) {
        await s.handle.close().catch(() => undefined);
        return void (await removeIfDone(wt).catch(() => undefined));
      }
      s.rules = await this.rulesFor(s.project, s.cwd, this.localDir(s));
      // The turn's undo point, again in the worktree: one taken in the main checkout holds the user's
      // uncommitted files, and must never be restored here.
      s.snapshotTurn = 0;
      await dropSnapshot(root, s.id, s.turn).catch(() => undefined);
      await this.startSnapshot(s, s.turn, () => 0);
      s.splitFrom = from;
      s.splitTurn = s.turn;
      await this.o.log.append(s.id, { type: "session.move", cwd: s.cwd, turn: s.turn, from });
      this.emit(s, { type: "worktree_split", folder: s.cwd, worktree: publicWorktree(wt) });
      if (s.aborted) {
        this.finishTurn(s, "interrupted");
        return;
      }
      if (held) {
        s.sent = false;
        const message = `This chat moved to its own worktree, where files that ${this.ais.name(s.backend)} may take its configuration from are not the ones you allowed. Send a message to look at them.`;
        this.emit(s, { type: "error", message, error: { code: "unsupported", retryable: false, detail: message } });
        this.finishTurn(s, "error");
        return;
      }
      s.replies = undefined;
      let text = splitContinueText({ from, to: s.cwd, dirty });
      // A new CLI session knows nothing yet: the chat so far goes first (tag first, so rewind skips it).
      if (!resumed) {
        // This turn's images go with this message.
        const records = (await this.chatRecords(s)).map((r) => (r.type === "user" && r.turn === s.turn ? { ...r, images: 0 } : r));
        const delta = buildDelta(records, s.backend, this.o.chats.file(s.id), { fresh: true });
        text = `${CONTINUE_TAG}\n${delta ? `${delta}\n\n` : ""}The user's message this turn:\n${s.userText}\n\n${text.slice(CONTINUE_TAG.length).trimStart()}`;
      }
      if (!resumed) this.noteFirst(s, text, s.userImages?.length ?? 0);
      s.sent = true;
      await s.handle.send({ text, ...(!resumed && s.userImages?.length ? { images: s.userImages } : {}) });
      s.fresh = false;
      s.inSync = true;
    } catch (e) {
      s.sent = false;
      if (wt && !moved) await removeIfDone(wt).catch(() => undefined);
      if (!alive()) return;
      const detail = e instanceof Error ? e.message : String(e);
      this.track(this.o.audit.append({ session: s.id, kind: "worktree.split_failed", detail: { reason: detail } }));
      this.emit(s, { type: "error", message: `Could not move this chat to its own worktree: ${detail}`, error: { code: "worktree_split_failed", retryable: false, detail } });
      this.finishTurn(s, "error");
    }
  }

  /** Approve `there`, the config in a worktree of `from`, when it has nothing that was not approved in `from`. */
  private async approveCopy(from: string, there: RepoReview, cli: string): Promise<boolean> {
    const main = await this.scan(from, cli);
    const known = new Set(main.items.map((i) => JSON.stringify(i)));
    if (!(await this.o.approvals.isApproved(main.workspace, main.hash)) || !there.items.every((i) => known.has(JSON.stringify(i)))) return false;
    if (there.hash) await this.o.approvals.approve(there.workspace, there.hash);
    return true;
  }

  /**
   * T-228: the worktree's repo config (hooks, MCP servers, commands) is the committed one. Approved in the
   * main checkout and nothing new → approve it for the worktree too (else the next turn asks again: the
   * worktree lacks `.claude/settings.local.json`); otherwise the CLI there starts without repo config.
   */
  private async adoptRepoConfig(s: Session, from: string, to: string): Promise<void> {
    // The files of each AI: another one of this chat may work in the worktree too.
    for (const [files, cli] of this.knownFiles()) {
      if (!this.loadsConfig(s, cli)) continue;
      const mine = files === this.repoFiles(s.backend);
      const there = await this.scan(to, cli);
      if (await this.approveCopy(from, there, cli)) {
        if (files.skip === "start") s.configHash = there.hash;
        continue;
      }
      if (!mine) continue; // asked about when that AI takes a turn
      if (files.skip === "any") s.ownOff = true;
      else {
        s.projectConfig = false;
        s.configHash = "";
      }
      this.emit(s, { type: "trace", event: "repo_config_dropped", detail: { workspace: there.workspace } });
    }
  }

  /**
   * The API rejected the CLI's history last turn (T-172): resume the same session, which repairs its
   * history first (`history.repaired`). Not resumable → the chat goes on as it is (the turn shows the error).
   */
  private async resumeRepaired(s: Session): Promise<void> {
    const bid = await this.backendIdOf(s);
    if (!bid) {
      s.historyBroken = false;
      return;
    }
    // Close first: the old CLI process must not write the transcript (or hold it open on Windows) while it is repaired.
    await s.handle.close().catch(() => undefined);
    // A failed start leaves the flag set, so the next turn tries again instead of sending to the closed session.
    s.handle = await this.startHandle(s, { backendSessionId: bid, fork: false });
    s.historyBroken = false;
    this.track(this.o.audit.append({ session: s.id, kind: "history_resume", detail: { cli: s.backend } }));
  }

  // ---- accounts (T-227) ------------------------------------------------------------------------

  /**
   * The chat's handle cannot take the next turn: opened before the last account switch of its CLI, marked
   * (`Session.reopen`), or its process ended by itself (T-268).
   */
  private stale(s: Session): boolean {
    return s.reopen === true || s.handle.exited?.() !== undefined || (s.epoch ?? 0) < (this.cliEpochs.get(s.backend) ?? 0);
  }

  /**
   * Reopen a handle an account switch closed, one that needs a new login (T-253), one whose process ended (T-268), or an outdated one:
   * resume the CLI session (which also repairs a broken history), else a new one that gets the whole chat (`fresh`),
   * with a line in the chat saying so. `ms`: as for `startHandle`.
   */
  private async reopenStale(s: Session, ms?: number): Promise<void> {
    const exited = s.handle.exited?.();
    const outdated = !this.stale(s);
    // Until the start below worked, the next turn has to come here as well.
    s.reopen = true;
    await s.handle.close().catch(() => undefined);
    // A session that got no message yet is not on disk.
    const { fresh } = s;
    const bid = fresh ? undefined : await this.backendIdOf(s);
    const resume = exited ? exited.resume : bid ? { backendSessionId: bid, fork: false } : undefined;
    let resumed = false;
    if (resume) {
      try {
        s.handle = await this.startHandle(s, resume, ms);
        resumed = true;
      } catch (e) {
        // Signed out or out of quota: a new session would fail the same way. Not for a missing CLI: Codex says so for any ENOENT.
        if (e instanceof OutOfQuota || e instanceof AiSilent || this.startError(s, s.backend, e)?.code === "auth_required") throw e;
        console.warn(`[core] resume ${s.backend}: ${whyFailed(e)}`);
      }
    }
    if (!resumed) {
      s.backendSessionId = undefined;
      try {
        s.handle = await this.startHandle(s, undefined, ms);
      } catch (e) {
        // The old session is still there for the next try.
        s.fresh = fresh;
        throw e;
      }
      if (bid) this.emit(s, { type: "trace", event: "account_resume_failed", detail: { cli: s.backend } });
    }
    s.historyBroken = false;
    this.track(this.o.audit.append({ session: s.id, kind: "account_resume", detail: { cli: s.backend, resumed, ...(outdated ? { reason: "outdated" } : {}) } }));
  }

  /** Chats whose turn is being prepared or running with `cli`, plus side runs on it. */
  cliBusy(cli: string): number {
    let n = this.sideRuns.get(cli) ?? 0;
    for (const s of this.sessions.values()) {
      if ((s.starting || (s.running && !s.queued)) && (s.turnCli ?? s.backend) === cli) n++;
      else if (s.rewinding && s.backend === cli) n++;
    }
    return n;
  }

  /** From its next turn on a chat of `cli` opens it anew; a turn that runs goes on (T-367.6). */
  outdate(cli: string): void {
    this.cliEpochs.set(cli, (this.cliEpochs.get(cli) ?? 0) + 1);
    this.accountSwitched(cli);
  }

  /**
   * Close every handle of `cli` (T-227). The epoch is bumped before the first await, so a turn that
   * starts from here on reopens its handle (through the CLI's gate) instead of using the closed one.
   */
  async closeCli(cli: string): Promise<void> {
    this.cliEpochs.set(cli, (this.cliEpochs.get(cli) ?? 0) + 1);
    const closing: Promise<void>[] = [];
    for (const s of this.sessions.values()) {
      if (s.backend !== cli) continue;
      s.inSync = false;
      // Not there yet: being opened. The new epoch makes it stale, so its first turn opens it again.
      if (s.handle) closing.push(s.handle.close().catch(() => undefined));
    }
    await Promise.all(closing);
  }

  /** After an account switch: the new account has its own quota and login state. */
  accountSwitched(cli: string): void {
    this.quotaUntil.delete(cli);
    this.unready.delete(cli);
    this.cliModels.delete(cli);
  }

  async abort(params: unknown): Promise<{ ok: true }> {
    const s = this.get(obj(params).session_id);
    // Nothing the phone sent before this goes out after it; what it sends from now on does (T-327.6).
    if (this.waiting.hold(s.id, "stopped")) this.tellWaiting(s.id);
    if (s.queued) {
      const i = this.queue.findIndex((q) => q.s === s);
      if (i >= 0) this.queue.splice(i, 1);
      s.queued = false;
      this.finishTurn(s, "interrupted");
      return { ok: true };
    }
    this.denyPending(s);
    s.aborted = true;
    for (const m of s.mcps) m.stop();
    if (s.compacting) {
      s.compacting.end(new Error(COMPACT_STOPPED));
      return { ok: true };
    }
    s.snapRelease?.();
    for (const c of s.children) void c.interrupt().catch(() => {});
    // Before the message is sent there is nothing to stop: `startTurn` sees `aborted` and does not send it.
    // Interrupting an idle CLI would only leave its "interrupted" flag on for the next turn (T-110).
    if (s.running && s.sent) await s.handle.interrupt();
    return { ok: true };
  }

  /** Change the work mode for the next tool calls (Ask is enforced here; plan goes to the backend too). */
  async setMode(params: unknown): Promise<{ ok: true }> {
    const p = obj(params);
    const s = this.get(p.session_id);
    const mode = toMode(p.mode);
    if (mode !== s.mode) {
      s.mode = mode;
      this.keepModes(s);
      // A handle closed by an account switch takes the mode when it is reopened (T-227).
      if (!this.stale(s)) await s.handle.setMode?.(mode);
    }
    return { ok: true };
  }

  /** Change the permission mode from the next tool call. `yolo` is refused; legacy `ask` = Ask work mode + Auto. */
  setPermission(params: unknown): { ok: true; permission: PermMode } {
    const p = obj(params);
    const s = this.get(p.session_id);
    const mode = normalizeMode(p.permission);
    if (!mode) throw new RpcFailure(ErrorCodes.InvalidParams, "permission yolo is not allowed over RPC");
    if (p.permission === "ask" && s.mode !== "ask") {
      s.mode = "ask";
      void s.handle.setMode?.("ask")?.catch(() => undefined);
    }
    if (mode !== s.permMode) this.track(this.o.audit.append({ session: s.id, kind: "permission_mode", detail: { from: s.permMode, to: mode } }));
    s.permMode = mode;
    this.keepModes(s);
    return { ok: true, permission: mode };
  }

  /** Written down when they changed: a chat reopened from the phone goes on in them (T-327.5). */
  private keepModes(s: Session): void {
    const now = `${s.mode} ${s.permMode}`;
    if (s.keptModes === now) return;
    s.keptModes = now;
    this.track(this.o.log.append(s.id, { type: "session.modes", mode: s.mode, permission: s.permMode }));
  }

  /** Hand the turn's pick to the running CLI (T-132); kept on the session only once the CLI took it. */
  private async applyPick(s: Session, pick: TurnPick): Promise<void> {
    await s.handle.setModel?.(pick.model, pick.effort);
    const from = { model: s.pick.model ?? "", effort: s.pick.effort ?? "" };
    s.model = pick.model;
    s.effort = pick.effort;
    s.pick = pick;
    this.track(this.o.audit.append({ session: s.id, kind: "model_pick", detail: { cli: s.backend, from, to: { model: pick.model ?? "", effort: pick.effort ?? "" } } }));
  }

  /** What the repo config of `workspace` would run, and whether that exact content is approved. */
  async reviewRepoConfig(params: unknown): Promise<RepoReview & { approved: boolean }> {
    const ws = str(obj(params).workspace);
    if (!ws) throw new RpcFailure(ErrorCodes.InvalidParams, "workspace is required");
    const cli = str(obj(params).cli) ?? (await this.ais.pick());
    this.known(cli);
    const review = await this.scan(ws, cli);
    return { ...review, approved: await this.o.approvals.isApproved(review.workspace, review.hash) };
  }

  /** Approve the reviewed config. `hash` must match the config on disk now (no swap after review). */
  async approveRepoConfig(params: unknown): Promise<{ ok: true }> {
    const p = obj(params);
    const ws = str(p.workspace);
    if (!ws) throw new RpcFailure(ErrorCodes.InvalidParams, "workspace is required");
    const cli = str(p.cli);
    if (cli) this.known(cli);
    // A client that does not say for which AI: the hash tells which of the known files were reviewed.
    const all = await Promise.all((cli ? [cli] : [...this.knownFiles().values()]).map((id) => this.scan(ws, id)));
    if (all.every((x) => !x.hash)) return { ok: true };
    const review = all.find((x) => x.hash && x.hash === p.hash);
    if (!review) throw new RpcFailure(REPO_CONFIG_REVIEW, "the repo config changed since it was reviewed", { review: all[0] });
    await this.o.approvals.approve(review.workspace, review.hash);
    await this.o.audit.append({ session: "", kind: "repo_config.approve", path: review.workspace, detail: { cli: review.cli, hash: review.hash, items: review.items } });
    return { ok: true };
  }

  /** Rules that apply in `workspace` (user, project, repo ask/deny), and where to edit them. */
  async listRules(params: unknown): Promise<{ rules: Array<{ behavior: string; text: string; source: string }>; errors: string[]; files: { user: string; project: string; claude_user: string; claude_local: string }; project: string }> {
    const ws = str(obj(params).workspace);
    if (!ws) throw new RpcFailure(ErrorCodes.InvalidParams, "workspace is required");
    const project = await projectName(ws);
    const set = await this.rulesFor(project, ws);
    return {
      rules: set.rules.map((r) => ({ behavior: r.behavior, text: r.text, source: r.source })),
      errors: set.errors,
      files: { user: userRulesFile(this.o.home), project: projectRulesFile(this.o.home, project), claude_user: claudeUserSettings(this.o.claudeDir ?? defaultClaudeDir()), claude_local: claudeLocalSettings(ws) },
      project,
    };
  }

  /**
   * Lesson loop step 1 (roadmap 1.9): one call of `cli` (the AI of the chat, T-367.10) proposes edits to the personal files from the
   * lesson and the turn. Nothing is written until `lesson.apply`.
   */
  async lessonPropose(params: unknown): Promise<{ lesson_id: string; project: string; model: string; summary: string; edits: LessonProposal["edits"]; warnings: string[] }> {
    const p = obj(params);
    const lesson = typeof p.text === "string" ? p.text.trim() : "";
    if (!lesson) throw new RpcFailure(ErrorCodes.InvalidParams, "text is required");
    const workspace = str(p.workspace);
    const project = workspace ? await projectName(workspace) : "default";
    const ctx: LessonContext = { ...(str(p.user) ? { user: str(p.user)! } : {}), ...(str(p.answer) ? { answer: str(p.answer)! } : {}), ...(workspace ? { workspace } : {}) };
    const targets = await lessonTargets(this.o.home, project);
    const model = str(p.model);
    const prompt = lessonPrompt(lesson, ctx, project, targets);
    const res = this.o.oneShot
      ? await this.o.oneShot(LESSON_SYSTEM, prompt, model ? { model } : {})
      : await this.askOnce(str(p.cli) ?? (await this.ais.pick()), { system: LESSON_SYSTEM, prompt, timeoutMs: LESSON_TIMEOUT_MS, ...(model ? { model } : {}) });
    let proposal: LessonProposal;
    try {
      proposal = parseProposal(res.text, project, targets);
    } catch (e) {
      throw new RpcFailure(ErrorCodes.Internal, `could not read the proposal: ${e instanceof Error ? e.message : String(e)}`);
    }
    const id = randomUUID();
    for (const [k, v] of this.lessons) if (Date.now() - v.at > 3_600_000) this.lessons.delete(k);
    this.lessons.set(id, { lesson, ctx, proposal, at: Date.now() });
    await this.o.audit.append({ session: "", kind: "lesson.propose", inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, usd: res.usage.usd, detail: { model: res.model, project, edits: proposal.edits.map((e) => e.file), warnings: proposal.warnings } });
    return { lesson_id: id, project, model: res.model, summary: proposal.summary, edits: proposal.edits, warnings: proposal.warnings };
  }

  /** Lesson loop step 2: write the accepted edits + the lesson note, commit and push ~/.silence. */
  async lessonApply(params: unknown): Promise<Awaited<ReturnType<typeof applyLesson>>> {
    const p = obj(params);
    const id = str(p.lesson_id) ?? "";
    const entry = this.lessons.get(id);
    if (!entry) throw new RpcFailure(ErrorCodes.InvalidParams, "unknown or expired lesson; propose again");
    const idx = Array.isArray(p.accept) ? p.accept.filter((i): i is number => Number.isInteger(i)) : [];
    const accepted = entry.proposal.edits.filter((_, i) => idx.includes(i));
    let res: Awaited<ReturnType<typeof applyLesson>>;
    try {
      res = await applyLesson(this.o.home, entry.lesson, entry.ctx, entry.proposal, accepted);
    } catch (e) {
      throw new RpcFailure(ErrorCodes.InvalidRequest, e instanceof Error ? e.message : String(e));
    }
    this.lessons.delete(id);
    await this.linkCli(); // a new skill reaches the terminal too
    await this.o.audit.append({ session: "", kind: "lesson.apply", detail: { written: res.written, lessonFile: res.lessonFile, commit: res.commit, pushed: res.pushed, note: res.note } });
    return res;
  }

  /**
   * The chat's worktree, what it changed so far and what is in conflict in it (T-372.6). With `shared`, also the names of the
   * other chats that work in it: that reads every chat, so only before a Discard (T-198). Also for a chat of an earlier run
   * that is not open yet: a conflict left in it must show before the next message.
   */
  async worktreeStatus(params: unknown): Promise<{ worktree: PublicWorktree | null; files: Awaited<ReturnType<typeof worktreeChanges>>["files"]; commits: number; unmerged: string[]; shared?: string[] }> {
    const p = obj(params);
    const c = await this.liveOrClosed(p.session_id);
    const w = c.s ? c.s.worktree : await restoreWorktree(c.cwd, (dir) => this.worktreeRecord(dir), this.o.worktreeBase);
    if (!w) return { worktree: null, files: [], commits: 0, unmerged: [] };
    if (p.shared === true) await this.settle();
    const [ch, unmerged, shared] = await Promise.all([
      worktreeChanges(w),
      unmergedFiles(w.path),
      p.shared === true ? this.otherChatsIn(w.path, c.id).then((ids) => this.chatNames(ids)) : undefined,
    ]);
    return { worktree: publicWorktree(w), ...ch, unmerged, ...(shared ? { shared } : {}) };
  }

  /** Holds a worktree and its main checkout for one merge or discard at a time; what comes to that worktree meanwhile waits (`mergeOver`). */
  private async holding<T>(w: WorktreeInfo, work: () => Promise<T>): Promise<T> {
    const root = path.resolve(w.root).toLowerCase();
    if (this.merges.has(root)) throw new RpcFailure(ErrorCodes.InvalidRequest, "another merge into this checkout is under way; try again when it is done");
    let done = () => {};
    this.merges.set(root, { path: w.path, over: new Promise((r) => (done = r)) });
    try {
      return await work();
    } finally {
      this.merges.delete(root);
      done();
    }
  }

  /** Waits while the worktree `s` works in is being merged or discarded: nothing may change in it then. */
  private async mergeOver(s: { cwd: string }): Promise<void> {
    for (;;) {
      const merge = [...this.merges.values()].find((m) => isInside(m.path, s.cwd));
      if (!merge) return;
      await merge.over;
    }
  }

  /** One question to `cli` outside any chat, or for `s` (T-367.10). Its process may outlive the answer: until then `cli` counts as busy. */
  private async askOnce(cli: string, o: { system: string; prompt: string; model?: string; timeoutMs: number }, s?: Session): Promise<OneShotResult> {
    if (this.quitting) throw new Error("Studio is quitting");
    const backend = this.known(cli);
    // A merge goes on without it. Who asks by hand may just have signed in, so that is tried.
    const why = s && this.notReady(cli);
    if (why) throw new RpcFailure(ErrorCodes.InvalidRequest, notReadyText(this.ais.name(cli), why, this.quotaUntil.get(cli), true));
    let noted = false;
    const note = (ev: Extract<BackendEvent, { type: "quota" }>) => {
      if (ev.status === "exhausted") noted = true;
      this.noteQuota(cli, ev);
      if (s) this.emit(s, quotaEvent(cli, ev));
    };
    const call = oneCall(backend, o, {
      unasked: (cwd, calls, how, off) => this.unaskedAt({ id: s?.id ?? "", cwd, rules: { rules: [], errors: [] }, mode: "manual" }, calls, cli, how, off),
      quota: note,
    });
    this.sideRuns.set(cli, (this.sideRuns.get(cli) ?? 0) + 1);
    this.oneCalls.add(call);
    void call.ended.then(() => {
      this.oneCalls.delete(call);
      this.sideRuns.set(cli, Math.max(0, (this.sideRuns.get(cli) ?? 1) - 1));
    });
    try {
      const res = await call.answer;
      this.unready.delete(cli);
      return res;
    } catch (e) {
      if (e instanceof OutOfQuota) {
        if (!noted) note({ type: "quota", status: "exhausted", ...(e.resetsAt !== undefined ? { resetsAt: e.resetsAt } : {}) });
        throw new RpcFailure(ErrorCodes.InvalidRequest, notReadyText(this.ais.name(cli), "quota", this.quotaUntil.get(cli), true));
      }
      const reason: Unready | undefined = e instanceof LoginNeeded ? "login" : (e as { code?: unknown }).code === "backend_not_found" ? "not_installed" : undefined;
      if (reason) this.unready.set(cli, { reason, until: Date.now() + UNREADY_HOLD_MS });
      throw new RpcFailure(ErrorCodes.Internal, e instanceof LoginNeeded ? e.hint : e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Merge the chat's worktree into its base branch (conflict → aborted, files listed). One at a time into a checkout, and not
   * while any chat works in the worktree; a message or a rewind that comes meanwhile waits (`mergeOver`).
   */
  async worktreeMerge(params: unknown): Promise<Awaited<ReturnType<typeof mergeWorktree>>> {
    const p = obj(params);
    const s = this.get(p.session_id);
    if (!s.worktree) throw new RpcFailure(ErrorCodes.InvalidRequest, "this chat has no worktree");
    const w = s.worktree;
    // No wait between these checks and `holding`: a message claims its chat before its first wait too.
    if (this.busy(s)) throw new RpcFailure(ErrorCodes.InvalidRequest, "wait for the turn to finish before merging");
    if ([...this.sessions.values()].some((x) => x !== s && this.busy(x) && isInside(w.path, x.cwd))) throw new RpcFailure(ErrorCodes.InvalidRequest, "another chat is working in this worktree; wait for it to finish before merging");
    return this.holding(w, () => this.mergeNow(s, w, p));
  }

  private async mergeNow(s: Session, w: WorktreeInfo, p: Record<string, unknown>): Promise<Awaited<ReturnType<typeof mergeWorktree>>> {
    const allowed = Array.isArray(p.allow_markers) ? p.allow_markers.filter((f): f is string => typeof f === "string") : [];
    // The AI of the chat has seen this code. When it cannot answer, no other one is sent the diff: the merge takes the plain message.
    const ask = (system: string, prompt: string) => this.askOnce(s.backend, { system, prompt, timeoutMs: COMMIT_TIMEOUT_MS }, s);
    const ai = this.o.oneShot ?? (this.o.aiCommitMessage ? ask : undefined);
    const res = await mergeWorktree(w, str(p.title) ?? "chat changes", ai ? { oneShot: ai } : undefined, { allowMarkers: allowed, stop: () => this.quitting });
    await this.o.audit.append({ session: s.id, kind: "worktree.merge", path: w.path, detail: { branch: w.branch, base: w.base, ...(allowed.length ? { allow_markers: allowed } : {}), ...res } });
    return res;
  }

  /** Chats other than `id` (open now, or only in their log) that work in the worktree at `dir`. */
  private async otherChatsIn(dir: string, id: string): Promise<string[]> {
    const chats = [...this.sessions.values(), ...(await this.chatsLogged())].filter((c) => c.id !== id);
    // As real paths: a chat may spell the folder through a junction or a Windows 8.3 name.
    const real = await realExistingPrefix(dir);
    const inside = await Promise.all(chats.map(async (c) => isInside(real, await realExistingPrefix(c.cwd))));
    return [...new Set(chats.filter((_, i) => inside[i]).map((c) => c.id))];
  }

  /** What to call those chats in a message to the user: their name, else how their first message starts. */
  private async chatNames(ids: string[]): Promise<string[]> {
    const logged = new Map((await this.chatsLogged()).map((r) => [r.id, r]));
    return Promise.all(
      ids.map(async (id) => {
        const own = (await this.chatState(id))?.title;
        const r = logged.get(id);
        const cli = own || !r?.backendSessionId ? undefined : (await this.backendTitles([r.backendSessionId])).get(r.backendSessionId);
        return own || cli || r?.title || (await this.firstMessage(id)) || "untitled";
      }),
    );
  }

  /** The first line of a chat's first message, shortened; "" when it has none. */
  private async firstMessage(id: string): Promise<string> {
    return shortLine((await this.chatState(id))?.first ?? "");
  }

  /**
   * Delete the chat's worktree and branch, and end the session (the next message starts a new one).
   * Refused while another chat works in the same worktree (a fork shares it): its work would go too (T-196).
   */
  async worktreeDiscard(params: unknown): Promise<{ ok: true }> {
    const id = String(obj(params).session_id);
    return this.inTurn(id, () => this.discardWorktreeOf(this.get(id)));
  }

  private async discardWorktreeOf(s: Session): Promise<{ ok: true }> {
    if (!s.worktree) throw new RpcFailure(ErrorCodes.InvalidRequest, "this chat has no worktree");
    const w = s.worktree;
    return this.holding(w, () => this.discardNow(s, w));
  }

  private async discardNow(s: Session, w: WorktreeInfo): Promise<{ ok: true }> {
    await this.settle();
    const others = await this.otherChatsIn(w.path, s.id);
    if (others.length) {
      const names = (await this.chatNames(others)).map((n) => `“${n}”`).join(", ");
      const [who, them] = others.length === 1 ? [`Another chat (${names}) also works`, "that chat"] : [`Other chats (${names}) also work`, "those chats"];
      throw new RpcFailure(ErrorCodes.InvalidRequest, `${who} in this worktree. Nothing was deleted. Delete ${them} first, or use Keep branch.`);
    }
    await this.closeSession(s, "worktree discarded");
    await discardWorktree(w);
    await this.o.audit.append({ session: s.id, kind: "worktree.discard", path: w.path, detail: { branch: w.branch } });
    return { ok: true };
  }

  /** Answer a `permission` event. */
  permission(params: unknown): { ok: boolean } {
    const p = obj(params);
    const s = this.get(p.session_id);
    const rid = str(p.request_id) ?? "";
    const pending = s.pending.get(rid);
    if (!pending) return { ok: false };
    s.pending.delete(rid);
    this.noteWait(s);
    pending.resolve(toAnswer(p));
    // Every client closes the card, not only the one that answered (T-213: a Studio page that asked
    // `session.pending` meanwhile, the phone); no "expired" note, the card is simply gone.
    this.emit(s, { type: "permission_expired", request_id: rid });
    return { ok: true };
  }

  /**
   * The phone's answer (T-327.4): this step only, never a rule. An allow is refused for a card it does not show in full, as the
   * core found when it made the card, and in a chat that is in Bypass by now. `shown`: the app says that it shows the change of an
   * edit; a page loaded before it could (T-327.7) does not, and has an Allow under nothing but the file's name.
   */
  permissionFromPhone(p: { session_id: unknown; request_id: unknown; decision: "allow_once" | "deny"; shown?: unknown }): { ok: boolean } {
    const s = this.get(p.session_id);
    const card = s.pending.get(str(p.request_id) ?? "")?.event;
    if (!card) return { ok: false };
    if (p.decision !== "deny" && (!card.phone || card.phone.computer || s.permMode === "bypass")) {
      throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "this step can only be allowed on the computer", { code: "card_computer" });
    }
    if (p.decision !== "deny" && card.phone?.change && p.shown !== true) {
      throw new RpcFailure(ErrorCodes.InvalidRequest, "this page of the app is an old one: close the app, open it again, and look at the change first", { code: "app_old" });
    }
    return this.permission({ session_id: s.id, request_id: card.request_id, decision: p.decision });
  }

  /** Answer a `question` event; `cancel: true` (or no answers) skips it and the agent is told so. */
  answer(params: unknown): { ok: boolean } {
    const p = obj(params);
    const s = this.get(p.session_id);
    const rid = str(p.request_id) ?? "";
    const pending = s.questions.get(rid);
    if (!pending) return { ok: false };
    s.questions.delete(rid);
    this.noteWait(s);
    const raw = p.cancel === true ? null : p.answers;
    const answers: Record<string, string> = {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "string" && v.trim()) answers[k] = v;
    }
    pending.resolve(Object.keys(answers).length ? answers : null);
    // Every client closes the card, not only the one that answered (Studio and the phone, T-015).
    this.emit(s, { type: "question_resolved", request_id: rid });
    return { ok: true };
  }

  /**
   * `session.turn_defaults {session_id, cli?, model?, effort?, auto_review?, reviewers?}` (T-015): what Studio's
   * picker and Settings show for this chat, sent whenever they change. Only remembered: a turn that sends
   * none of these (the phone) uses them; a running turn and Studio's own turns are not touched. Fields
   * left out keep their last value; `model: ""` is the CLI's default model. Without `session_id`: what a new chat
   * starts with, for one made on the phone (T-327.5).
   */
  turnDefaults(params: unknown): { ok: true } {
    const p = obj(params);
    const s = p.session_id === undefined ? null : this.get(p.session_id);
    const next: TurnDefaults = { ...(s ? s.defaults : this.newChat) };
    const cli = str(p.cli);
    if (cli !== undefined) {
      this.known(cli);
      next.cli = cli;
    }
    const pick = turnPick(p);
    if (pick) next.pick = pick;
    if (p.auto_review !== undefined) next.autoReview = AUTO_REVIEW_SETTINGS.includes(p.auto_review as AutoReviewSetting) ? (p.auto_review as AutoReviewSetting) : "off";
    if (p.reviewers !== undefined) next.reviewers = parseReviewers(p.reviewers);
    if (!s) {
      this.newChat = next;
      return { ok: true };
    }
    const before = this.shownNext(s);
    s.defaults = next;
    const now = this.shownNext(s);
    if (before.cli !== now.cli || before.model !== now.model || before.effort !== now.effort) this.emit(s, { type: "next_turn", ...now });
    return { ok: true };
  }

  /** What a turn runs on when it names no model, and no AI unless `cli` does. A model name belongs to one CLI: another one starts on its default. */
  private nextTurn(s: Session, cli = s.defaults?.cli ?? s.backend): { cli: string; pick: TurnPick } {
    return { cli, pick: s.defaults?.pick ?? (cli === s.backend ? s.pick : {}) };
  }

  private shownNext(s: Session): NextTurn {
    const { cli, pick } = this.nextTurn(s);
    return { cli, ...(pick.model ? { model: pick.model } : {}), ...(pick.effort ? { effort: pick.effort } : {}) };
  }

  /**
   * `session.history {session_id, limit?}` (T-015): what a client that attaches late (the phone) needs to
   * draw a running chat: the last conversation records of `chat.jsonl` (redacted when written), whether a
   * turn runs, and the questions and permission cards waiting for an answer. Live chats only, like a remote `session.create`.
   * The current turn's answer is not in `chat.jsonl` until the turn ends: fetch again on `done`.
   * `next`: what a turn sent from the phone would run on (T-191). A chat that is not open: `closedHistory`.
   */
  async history(params: unknown, ctx?: CallContext): Promise<ChatHistory> {
    const p = obj(params);
    const s = this.get(p.session_id);
    // The phone follows a chat it looks at, also one that was opened while it asked (T-327.5).
    if (ctx?.origin === "remote") this.join(s, ctx);
    const cut = await this.cutHere(s.id); // first: nothing below may be older than what it waited for
    const chat = await this.chatRecords(s);
    // `all`, for Studio: the messages it counts for rewind and fork, also those no AI got.
    const records = p.all === true && ctx?.origin !== "remote" ? chat.filter((r) => HISTORY_TYPES.has(r.type)) : shownRecords(chat, p.limit, ctx?.origin === "remote");
    const questions = [...s.questions].map(([request_id, q]) => ({ request_id, questions: q.questions }));
    const permissions = this.cardsOf(s, Date.now()).flatMap((c) => (c.event.type === "permission" ? [c.event] : []));
    return { records, running: s.running || s.starting === true, questions, permissions, next: this.shownNext(s), waiting: this.waiting.shown(s.id), ...(s.running && s.steps?.list ? { steps: s.steps.view()! } : {}), ...(this.inUse(s.id) ? {} : cut) };
  }

  /**
   * `session.sync {since, known, session_id?}` (T-381): the chats written since `since` (ms), or only that one, for Studio to
   * put right what it shows: it may have missed the end of a rewind, or not have saved its last messages. `known`: those it
   * has; any other with a message in it comes with what is needed to list it. Waits for a rewind or a fork under way.
   */
  async sync(params: unknown): Promise<{ chats: SyncedChat[] }> {
    const p = obj(params);
    const known = new Set(Array.isArray(p.known) ? p.known : []);
    const only = str(p.session_id);
    await Promise.all([...this.sessions.values()].map((s) => s.cutting));
    const chats: SyncedChat[] = [];
    let added = 0;
    for (const id of only ? [only] : await this.o.chats.changed(typeof p.since === "number" ? p.since : 0)) {
      const missing = !only && !known.has(id);
      if (missing && added >= SYNC_NEW_MAX) continue;
      try {
        const s = this.sessions.get(id);
        const all = s ? await this.chatRecords(s) : await this.o.chats.read(id);
        const records = all.flatMap((r) => (SYNCED_TYPES.has(r.type) && !(r.type === "rewind" && !r.conversation) ? [r] : []));
        const chat: SyncedChat = { session_id: id, records, running: this.inUse(id) };
        if (missing) {
          if (!records.some((r) => r.type === "user")) continue;
          chat.opened = await this.listed(id, s);
          added++;
        }
        chats.push(chat);
      } catch {
        /* a chat that cannot be read hides no other */
      }
    }
    return { chats };
  }

  /** What Studio needs to list a chat it does not have. */
  private async listed(id: string, s: Session | undefined): Promise<OpenedChat & { archived: boolean }> {
    const st = await this.o.chats.state(id);
    const named = { title: st.title ?? st.first ?? "", archived: st.archived };
    if (s) return { ...this.openedView(s), ...named };
    const { cwd, mode, next } = await this.closedChat(id);
    const root = await repoRoot(cwd);
    const worktree = root ? ((await restoreWorktree(cwd, (dir) => this.worktreeRecord(dir), this.o.worktreeBase)) ?? undefined) : undefined;
    const { model, effort } = next.pick;
    return {
      workspace: this.localDir({ cwd, worktree }),
      folder: cwd,
      ...(worktree ? { worktree: publicWorktree(worktree) } : {}),
      cli: next.cli,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      mode,
      ...named,
    };
  }

  /**
   * `session.turn_diff` (T-327.7): what turn `turn` did to file `index` of its `turn_files`, with both versions of the file (to mask by).
   * Null: not kept any more (only the last turns have snapshots, a fork has none of its source). `may`: refuses the folder of a chat that is not open.
   */
  async turnDiff(params: unknown, may?: (folder: string) => Promise<void>): Promise<{ path: string; diff: string; before: string; after: string } | "too_big" | null> {
    const { session_id, turn, index } = obj(params);
    const id = String(session_id);
    if (![turn, index].every((n) => Number.isSafeInteger(n) && (n as number) >= 0)) throw new RpcFailure(ErrorCodes.InvalidParams, "turn and index are required");
    let at: { cwd: string; chat: ChatRecord[] };
    if (this.isLive(id)) at = { cwd: this.get(id).cwd, chat: await this.chatRecords(this.get(id)) };
    else {
      at = await this.closedChat(id);
      await may?.(at.cwd);
    }
    const record = at.chat.filter((r) => r.type === "turn_files" && r.turn === turn).at(-1);
    const file = record?.type === "turn_files" ? record.files[index as number] : undefined;
    if (!file) return null;
    const [from, to] = [turn as number, `${turn as number}-end` as const];
    const diff = await fileDiff(at.cwd, id, from, to, file.path, DIFF_MAX);
    if (!diff) return null;
    if (diff === "too_big") return diff;
    if (!diff.includes("\n@@ ")) return { path: file.path, diff, before: "", after: "" }; // not a text, or empty
    const [before, after] = await Promise.all([
      file.change === "added" ? "" : fileAt(at.cwd, id, from, file.path, FILE_MAX),
      file.change === "deleted" ? "" : fileAt(at.cwd, id, to, file.path, FILE_MAX),
    ]);
    if (before === "too_big" || after === "too_big") return "too_big";
    return { path: file.path, diff, before: before ?? "", after: after ?? "" };
  }

  /** `session.changes` (T-372.4): the files the chat changed, in all or in its last turn. Also for a chat of an earlier run. */
  async changes(params: unknown): Promise<ChatChanges> {
    const { id, folders, records, scope } = await this.changesAt(params);
    return changesOf(folders, id, records, scope);
  }

  /** `session.changed_file` (T-372.4): both versions of one of them. */
  async changedFile(params: unknown): Promise<ChangedFileText> {
    const { id, folders, records, scope } = await this.changesAt(params);
    return changedFileOf(folders, id, records, scope, String(obj(params).path));
  }

  /** `workspace`: the chat's project, for a chat whose own folder is gone. Only this chat's snapshots are read there. */
  private async changesAt(params: unknown): Promise<{ id: string; folders: string[]; records: ChatRecord[]; scope: ChangesScope }> {
    const { session_id, scope, workspace } = obj(params);
    const id = String(session_id);
    if (scope !== "chat" && scope !== "turn") throw new RpcFailure(ErrorCodes.InvalidParams, "scope is chat or turn");
    if (!SAFE_SESSION_ID.test(id)) throw chatGone();
    const live = this.isLive(id) ? this.get(id) : undefined;
    const cwd = live?.cwd ?? (await this.reopenable(id))?.cwd;
    const records = live ? await this.chatRecords(live) : await this.o.chats.read(id).catch(() => []);
    return { id, scope, folders: [cwd, str(workspace)].flatMap((f) => (f ? [f] : [])), records };
  }

  async close(params: unknown): Promise<{ ok: true }> {
    const id = String(obj(params).session_id);
    return this.inTurn(id, async () => {
      await this.closeSession(this.get(id), "closed");
      return { ok: true };
    });
  }

  /** `chat.jsonl` state of a chat; `null` when it cannot be read (a broken file must not hide the chat). */
  private chatState(id: string): Promise<ChatState | null> {
    return this.o.chats.state(id).catch(() => null);
  }

  /**
   * Make sure a chat's `chat.jsonl` starts with `chat.start` before the core writes to it (T-103.10). A chat
   * made before `chat.jsonl` gets its start and CLI link copied from `events.jsonl`, then `imported`.
   * Its old messages are not copied: the UI keeps its own copy, and the CLI's transcript is reachable
   * through the link. Reads never import; only the first write does ("lazy").
   */
  private ensureChatStart(id: string): Promise<void> {
    const running = this.importing.get(id);
    if (running) return running;
    const job = (async () => {
      if ((await this.o.chats.state(id)).started) return;
      const recs = await this.o.log.read(id);
      const start = recs.find((r) => r.body.type === "session.start");
      if (!start || start.body.type !== "session.start") return;
      const { cwd, backend, mode, model } = start.body;
      const b = backendSession(recs, backend);
      await this.o.chats.append(id, { type: "chat.start", cwd, backend, mode, ...(model ? { model } : {}) });
      if (b) await this.o.chats.append(id, { type: "link", cli: backend, session: b });
      await this.o.chats.append(id, { type: "imported", from: "events" });
    })().finally(() => this.importing.delete(id));
    this.importing.set(id, job);
    return job;
  }

  /** Append one chat-level record (name, archive flag), importing an older chat first. */
  private async chatRecord(id: string, body: ChatBody): Promise<void> {
    await this.ensureChatStart(id);
    await this.o.chats.append(id, body);
  }

  /** How the last turn ended: what this run knows (its record may still be on the way to the file), else the file. */
  private endedOf(id: string, st: ChatState | null | undefined): { ended?: ChatEnded } {
    const s = this.sessions.get(id);
    const ended = this.inUse(id) ? undefined : (s?.ended ?? this.cuts.ended(id, st ?? null));
    return ended ? { ended } : {};
  }

  /** A turn runs in it, or is about to. */
  private inUse(id: string): boolean {
    const s = this.sessions.get(id);
    return Boolean(s && (s.running || s.starting || s.queued));
  }

  /** Its last turn was cut off, and nothing was said since (T-359). */
  private async cutHere(id: string): Promise<{ cut?: true }> {
    if (this.inUse(id)) return {};
    await this.cuts.known();
    return this.endedOf(id, await this.chatState(id)).ended?.cut ? { cut: true } : {};
  }

  /** At the start of the core: which chats the last one left in the middle of a turn. */
  checkCutOffs(): Promise<void> {
    return this.cuts.check();
  }

  /** `session.cut_off` (T-359): the chats whose last turn was cut off, with what the AI had said in it. */
  async cutOff(): Promise<{ chats: CutOff[] }> {
    return { chats: (await this.cuts.list((id) => this.inUse(id) || this.sessions.get(id)?.ended !== undefined)).map(({ turn: _turn, ...c }) => c) };
  }

  /** When chats are cut off that the phone was not told of: what to call once it was. */
  async cutOffNews(): Promise<(() => Promise<void>) | null> {
    return this.cuts.news(await this.cuts.list((id) => this.inUse(id) || this.sessions.get(id)?.ended !== undefined));
  }

  /** `mask` (the phone, T-191): also give `ended`, `project`, and `first_message` of chats without a name, passed through it. */
  async list(params: unknown, mask?: (text: string) => string): Promise<{ sessions: unknown[]; external: unknown[] }> {
    const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
    await this.settle();
    if (mask) await this.cuts.known();
    const ours = await this.chatsLogged();
    const live = new Set(this.sessions.keys());
    const states = new Map(await Promise.all(ours.map(async (r) => [r.id, await this.chatState(r.id)] as const)));
    // The name lives in `chat.jsonl`; ask Claude only for chats that have none there yet (older chats).
    const titles = await this.backendTitles(ours.filter((r) => !states.get(r.id)?.title).map((r) => r.backendSessionId).filter((x): x is string => Boolean(x)));
    const sessions = ours
      .map((r) => {
        const st = states.get(r.id);
        const title = st?.title || (r.backendSessionId && titles.get(r.backendSessionId)) || r.title || "";
        const updated = st?.updatedAt && st.updatedAt > r.updatedAt ? st.updatedAt : r.updatedAt;
        return {
          session_id: r.id,
          workspace: r.cwd,
          // The CLI of the last turn (T-103.5): the one a reopened chat goes on with.
          backend: st?.cli ?? r.backend,
          title,
          // Masked before it is cut: half a key fits no pattern.
          ...(mask && !title && st?.first ? { first_message: shortLine(mask(st.first)) } : {}),
          ...(mask ? { project: r.project, ...this.endedOf(r.id, st) } : {}),
          created_at: r.startedAt,
          updated_at: updated,
          archived: st?.archived ?? false,
          live: live.has(r.id),
          ...(r.backendSessionId ? { backend_session_id: r.backendSessionId } : {}),
        };
      })
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    let external: unknown[] = [];
    const theirs = this.ais.withSessions();
    if (theirs && this.o.listExternal && p.external !== false) {
      const known = new Set(ours.map((r) => r.backendSessionId).filter(Boolean));
      try {
        const dir = str(p.workspace);
        const limit = typeof p.limit === "number" ? p.limit : 50;
        external = (await this.o.listExternal({ ...(dir ? { dir } : {}), limit }))
          .filter((x) => !known.has(x.sessionId))
          .map((x) => ({
            backend: theirs,
            backend_session_id: x.sessionId,
            title: x.customTitle || x.summary || x.firstPrompt || "",
            workspace: x.cwd ?? "",
            updated_at: new Date(x.lastModified).toISOString(),
            ...(x.gitBranch ? { git_branch: x.gitBranch } : {}),
          }));
      } catch {
        external = []; // the backend's own store is optional
      }
    }
    return { sessions, external };
  }

  /** Names the backend gave these sessions (one `listSessions` call); empty when it cannot list. */
  private async backendTitles(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!ids.length || !this.o.listExternal) return out;
    const want = new Set(ids);
    try {
      for (const x of await this.o.listExternal({ limit: 1000 })) {
        const t = want.has(x.sessionId) ? backendTitle(x) : "";
        if (t) out.set(x.sessionId, t);
      }
    } catch {
      /* the backend's own store is optional */
    }
    return out;
  }

  /** Our own chats, with the session each has in the store of the AI that keeps one (`AiList.withSessions`). */
  private chatsLogged(): Promise<SessionSummary[]> {
    return this.o.log.list(this.ais.withSessions());
  }

  /** Folder of a 5ilence chat and its session in the AI's own store, from its event log (title, rename, archive, delete use that store). */
  private async backendOf(params: unknown): Promise<{ cwd: string; backendSessionId?: string }> {
    const sid = str(obj(params).session_id);
    if (!sid || !SAFE_SESSION_ID.test(sid)) throw new RpcFailure(ErrorCodes.InvalidParams, "session_id is required");
    await this.settle();
    const recs = await this.o.log.read(sid);
    const start = recs.find((r) => r.body.type === "session.start");
    if (!start || start.body.type !== "session.start") throw new RpcFailure(ErrorCodes.InvalidParams, `unknown session: ${sid}`);
    const theirs = this.ais.withSessions();
    const b = theirs && backendSession(recs, theirs);
    return { cwd: currentCwd(recs) ?? start.body.cwd, ...(b ? { backendSessionId: b } : {}) };
  }

  /**
   * `session.title`: the name Claude gave the chat (it names every session itself, as in the terminal),
   * so 5ilence never calls a model for it. Claude may name it a moment after the first turn: ask again a
   * few times. `""` = not named (yet): the UI keeps its temporary title.
   */
  async title(params: unknown): Promise<{ title: string }> {
    const { cwd, backendSessionId } = await this.backendOf(params);
    const id = str(obj(params).session_id)!;
    // Named already (by the user, or by Claude on an earlier ask): `chat.jsonl` is the source (T-103.10).
    const known = (await this.chatState(id))?.title;
    if (known) return { title: known };
    const info = this.o.sessionInfo;
    if (!backendSessionId || !info) return { title: "" };
    const { tries, delayMs } = this.o.titleRetry ?? { tries: 3, delayMs: 3000 };
    for (let i = 0; i < tries; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, delayMs));
      try {
        const x = await info(backendSessionId, cwd);
        const t = x ? backendTitle(x) : "";
        if (t) {
          // Kept once; a failed write only means Claude is asked again next time.
          await this.chatRecord(id, { type: "title", text: t, by: "cli" }).catch(() => undefined);
          return { title: t };
        }
      } catch {
        /* transcript not written yet: try again */
      }
    }
    return { title: "" };
  }

  /** `session.rename`: rename the Claude session too, so `claude --resume` shows the same name. */
  async rename(params: unknown): Promise<{ ok: true; synced: boolean }> {
    const title = str(obj(params).title)?.trim();
    if (!title) throw new RpcFailure(ErrorCodes.InvalidParams, "title is required");
    // A chat the core never ran (an Engine chat, or one with no log): only the UI title changes.
    const known = await this.backendOf(params).catch((e: unknown) => {
      if (e instanceof RpcFailure && /unknown session/.test(e.message)) return null;
      throw e;
    });
    if (!known) return { ok: true, synced: false };
    const { cwd, backendSessionId } = known;
    // The core keeps the name (T-103.10), then pushes it to Claude one way.
    await this.chatRecord(str(obj(params).session_id)!, { type: "title", text: title, by: "user" });
    // No turn yet: Claude has no session to rename.
    if (!backendSessionId || !this.o.renameBackend) return { ok: true, synced: false };
    await this.o.renameBackend(backendSessionId, title, cwd);
    return { ok: true, synced: true };
  }

  /**
   * Work left in a chat, or something in it that waits for the user: a turn, a rewind, a card, a plan, a turn that was cut off,
   * a message of the phone that did not go out, a command in the background (its end can start a turn).
   */
  private async unfinished(id: string): Promise<boolean> {
    await this.waiting.ready();
    if ((await this.cutHere(id)).cut) return true;
    const now = this.states().chats.find((c) => c.session_id === id)?.state ?? "idle";
    const s = this.sessions.get(id);
    return now !== "idle" || this.waiting.of(id).length > 0 || Boolean(s && (this.busy(s) || s.background?.running.length));
  }

  /**
   * `session.archive`: archive / unarchive the Claude session too (Studio's Archive, T-032.5). `if_idle` (T-351.4, Studio
   * archives by itself): a chat that is not finished stays as it is, and the answer is `busy`. `if_stopped` (T-351.5, after
   * `halt`): the same, but only for what runs; a plan or a turn that was cut off does not matter then.
   */
  async archive(params: unknown): Promise<{ ok: true; synced: boolean; busy?: true }> {
    const archived = obj(params).archived !== false;
    const ifStopped = obj(params).if_stopped === true;
    const ifIdle = obj(params).if_idle === true || ifStopped;
    const unfinished = async (chat: string) => (ifStopped ? this.goesOn(chat) : this.unfinished(chat));
    const known = await this.backendOf(params).catch((e: unknown) => {
      if (e instanceof RpcFailure && /unknown session/.test(e.message)) return null;
      throw e;
    });
    const id = str(obj(params).session_id)!;
    const was = known && ifIdle ? (await this.chatState(id))?.archived === true : false;
    if (known && ifIdle && (await unfinished(id))) return { ok: true, synced: false, busy: true };
    if (known) await this.chatRecord(id, { type: "archived", value: archived });
    const backend = known?.backendSessionId;
    let synced = false;
    const tell = async (value: boolean) => {
      if (backend && this.o.archiveBackend) await this.o.archiveBackend(backend, value).then(() => (synced = true));
    };
    // Nobody clicked: the chat is archived here, and the CLI's own list is not worth a second try.
    await (ifIdle ? tell(archived).catch(() => undefined) : tell(archived));
    // A turn that started meanwhile wins: put back what was there. One that starts later, Studio sees by itself.
    if (known && ifIdle && was !== archived && (await unfinished(id))) {
      await this.chatRecord(id, { type: "archived", value: was });
      await tell(was).catch(() => undefined);
      return { ok: true, synced: false, busy: true };
    }
    return { ok: true, synced };
  }

  /**
   * `session.delete`: delete 5ilence chats for good, their Claude session included (T-032.5). Claude
   * first, log second: the log is the only link to the Claude session, so it stays when Claude fails
   * (try again later). `unknown` = ids the core has no log for (Engine chats); the audit log is kept.
   */
  async delete(params: unknown): Promise<{ deleted: string[]; unknown: string[]; failed: string[]; kept_worktrees?: KeptWorktree[] }> {
    const raw = obj(params).session_ids;
    const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x !== "") : [];
    const out = { deleted: [] as string[], unknown: [] as string[], failed: [] as string[] };
    const kept: KeptWorktree[] = [];
    for (const id of new Set(ids)) {
      if (!SAFE_SESSION_ID.test(id)) {
        out.unknown.push(id);
        continue;
      }
      const r = await this.inTurn(id, () => this.deleteOne(id));
      out[r.status].push(id);
      if (r.kept) kept.push(r.kept);
    }
    return kept.length ? { ...out, kept_worktrees: kept } : out;
  }

  private async deleteOne(id: string): Promise<{ status: "deleted" | "unknown" | "failed"; kept?: KeptWorktree }> {
    const live = this.sessions.get(id);
    // A rewind under way would write the chat again after it is gone (T-381).
    await live?.cutting;
    if (live) await this.closeSession(live, "deleted");
    else await this.o.onClosed?.(id); // it may still run commands of its cards (T-394)
    const known = await this.backendOf({ session_id: id }).catch(() => null);
    if (!known) return { status: "unknown" };
    if (known.backendSessionId && this.o.deleteBackend) {
      try {
        await this.o.deleteBackend(known.backendSessionId);
      } catch (e) {
        // Already gone (deleted in the terminal, or by Claude itself): nothing left to delete there.
        if (!/not found/i.test(e instanceof Error ? e.message : String(e))) return { status: "failed" };
      }
    }
    // Other CLIs in the chat's links (Codex, agy, after T-103.5) have no delete call: their sessions stay.
    await this.o.log.remove(id);
    await this.o.chats.remove(id);
    this.deleted.add(id);
    await this.waiting.ready();
    await this.waiting.clear(id);
    await this.o.audit.append({ session: id, kind: "session.delete" }).catch(() => undefined);
    // Its rewind snapshots are of no use without the log (T-149). Before the worktree goes: git needs a folder of the repo.
    const snaps = await deleteSnapshots(known.cwd, id).catch(() => 0);
    if (snaps) await this.o.audit.append({ session: id, kind: "snapshot.remove", path: known.cwd, detail: { refs: snaps } });
    // After the log is gone nothing in the app points at the chat's worktree any more (T-146).
    const kept = await this.tidyWorktree(id, known.cwd).catch(() => null);
    return kept ? { status: "deleted", kept } : { status: "deleted" };
  }

  /**
   * A deleted chat's worktree (T-146): removed with its branch when nothing would be lost, else kept
   * and returned so the UI can say where the work is. Closing a chat never comes here.
   */
  private async tidyWorktree(id: string, cwd: string): Promise<KeptWorktree | null> {
    const w = await findWorktree(cwd, this.o.worktreeBase ?? worktreeBase());
    if (!w) return null;
    const keep = async (reason: KeepReason | "failed", message?: string): Promise<KeptWorktree> => {
      await this.o.audit.append({ session: id, kind: "worktree.kept", path: w.path, detail: { branch: w.branch, reason, ...(message ? { message } : {}) } });
      return { session_id: id, path: w.path, branch: w.branch, reason };
    };
    // Another chat (open now, or only in its log) works in the same worktree: it is not this chat's to remove.
    if ((await this.otherChatsIn(w.path, id)).length) return keep("shared");
    const r = await removeIfDone(w);
    if (!r.removed) return keep(r.reason, r.message);
    await this.o.audit.append({ session: id, kind: "worktree.remove", path: w.path, detail: { branch: w.branch } });
    return null;
  }

  /**
   * `session.prune`: delete 5ilence chats not used for `older_than_days` (Settings → Data). Last use =
   * the later of the log's last record and the Claude transcript's last change: the log no longer holds
   * the messages (T-032.6). Never prunes `keep` (pinned) or a chat open now; sessions made outside
   * 5ilence are never touched (the core only walks its own logs).
   */
  async prune(params: unknown): Promise<{ deleted: string[] }> {
    const p = obj(params);
    const days = typeof p.older_than_days === "number" ? p.older_than_days : 0;
    if (!(days > 0)) return { deleted: [] };
    const keep = new Set(Array.isArray(p.keep) ? p.keep.filter((x): x is string => typeof x === "string") : []);
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    await this.settle();
    const deleted: string[] = [];
    for (const r of await this.chatsLogged()) {
      if (keep.has(r.id) || this.sessions.has(r.id) || Date.parse(r.updatedAt) >= cutoff) continue;
      const st = await this.chatState(r.id);
      if (st?.turns) {
        // The turns are in `chat.jsonl` (T-103.4): its last record is the last use, no need to ask Claude.
        if (st.updatedAt && Date.parse(st.updatedAt) >= cutoff) continue;
      } else if (r.backendSessionId && this.o.sessionInfo) {
        // No folder: search every project, since the chat's worktree may be gone already.
        const info = await this.o.sessionInfo(r.backendSessionId).catch(() => undefined);
        if (info && info.lastModified >= cutoff) continue;
      }
      const gone = await this.inTurn(r.id, async () => {
        // The phone may have reopened it since the look above (T-327.5).
        const last = (await this.o.log.read(r.id).catch(() => [])).at(-1);
        if (this.sessions.has(r.id) || (last && Date.parse(last.ts) >= cutoff)) return false;
        return (await this.deleteOne(r.id)).status === "deleted";
      });
      if (gone) deleted.push(r.id);
    }
    return { deleted };
  }

  /**
   * Sessions made outside 5ilence (Claude desktop / terminal), newest first. Leaves out the ones
   * 5ilence started (known backend id) and the lesson calls run in ~/.silence.
   */
  async externalSessions(params: unknown): Promise<{ sessions: Array<{ backend_session_id: string; title: string; workspace: string; updated_at: string; created_at?: string; git_branch?: string }> }> {
    const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
    if (!this.o.listExternal) return { sessions: [] };
    await this.settle();
    const known = new Set((await this.chatsLogged()).map((r) => r.backendSessionId).filter(Boolean));
    const home = path.resolve(this.o.home).toLowerCase();
    const dir = str(p.workspace);
    const limit = typeof p.limit === "number" ? Math.min(p.limit, 500) : 100;
    let list: ExternalSession[] = [];
    try {
      list = await this.o.listExternal({ ...(dir ? { dir } : {}), limit });
    } catch {
      return { sessions: [] };
    }
    return {
      sessions: list
        .filter((x) => !known.has(x.sessionId) && !(x.cwd && path.resolve(x.cwd).toLowerCase() === home))
        .sort((a, b) => b.lastModified - a.lastModified)
        .map((x) => ({
          backend_session_id: x.sessionId,
          title: x.customTitle || x.summary || x.firstPrompt || "",
          workspace: x.cwd ?? "",
          updated_at: new Date(x.lastModified).toISOString(),
          ...(x.createdAt ? { created_at: new Date(x.createdAt).toISOString() } : {}),
          ...(x.gitBranch ? { git_branch: x.gitBranch } : {}),
        })),
    };
  }

  /** Read-only transcript of an outside session (user / assistant text only). */
  async externalMessages(params: unknown): Promise<{ lines: Array<{ role: "user" | "assistant"; text: string }> }> {
    const p = obj(params);
    const id = str(p.backend_session_id);
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new RpcFailure(ErrorCodes.InvalidParams, "backend_session_id is required");
    if (!this.o.externalMessages) return { lines: [] };
    return { lines: transcriptLines(await this.o.externalMessages(id, str(p.workspace))) };
  }

  /** Roadmap 1.10: 5ilence sessions (event log + their Claude transcript) next to outside Claude sessions, last `days` days. */
  async metricsSummary(params: unknown): Promise<MetricsSummary> {
    const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
    const days = typeof p.days === "number" && p.days >= 1 ? Math.min(Math.floor(p.days), 365) : 30;
    await this.settle();
    const cutoff = Date.now() - days * 86_400_000;
    const read = this.o.externalMessages;
    // Transcript reads, a few at a time: reading hundreds one by one took ~10s on a cold cache.
    const jobs: Array<() => Promise<void>> = [];
    const core: SessionMetrics[] = [];
    // Since T-032.6 a core chat's cost estimate is only in the audit log.
    const usd = new Map<string, number>();
    for (const e of await this.o.audit.query(undefined, Number.MAX_SAFE_INTEGER).catch(() => [])) {
      if (e.kind === "usage" && e.session) usd.set(e.session, (usd.get(e.session) ?? 0) + (Number(e.usd) || 0));
    }
    for (const s of await this.chatsLogged()) {
      const recs = await this.o.log.read(s.id);
      const own = { usd: usd.get(s.id) ?? 0 };
      // Chat content is in Claude's transcript; read it only for chats the summary can show.
      if (read && s.backendSessionId && !isLegacyLog(recs) && localDay(s.startedAt) >= localDay(cutoff)) {
        const bid = s.backendSessionId;
        jobs.push(async () => {
          const messages = await read(bid, s.cwd).catch(() => undefined);
          const m = coreSessionMetrics(s.id, recs, { ...own, ...(messages ? { messages } : {}) });
          if (m) core.push(m);
        });
      } else {
        const m = coreSessionMetrics(s.id, recs, own);
        if (m) core.push(m);
      }
    }
    const external: SessionMetrics[] = [];
    if (read) {
      const { sessions } = await this.externalSessions({ limit: 500 });
      for (const x of sessions) {
        const modified = Date.parse(x.updated_at);
        if (modified < cutoff) continue;
        const hit = this.externalCache.get(x.backend_session_id);
        if (hit && hit.key === modified) {
          external.push(hit.m);
          continue;
        }
        jobs.push(async () => {
          try {
            const msgs = await read(x.backend_session_id, x.workspace || undefined);
            const m = externalSessionMetrics(x.backend_session_id, x.workspace, Date.parse(x.created_at ?? x.updated_at), msgs);
            this.externalCache.set(x.backend_session_id, { key: modified, m });
            external.push(m);
          } catch {
            /* unreadable transcript: leave it out */
          }
        });
      }
    }
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < jobs.length) await jobs[next++]!();
    };
    await Promise.all(Array.from({ length: Math.min(EXTERNAL_READ_CONCURRENCY, jobs.length) }, worker));
    return summarize(core, external, days);
  }

  /** Studio quits: `shutdown` ran, nothing starts, runs or is written for a turn any more. */
  private quitting = false;
  /** Stops the start snapshots under way, at once: no tool of the turn ran yet, so there is nothing to undo. */
  private readonly quitStart = new AbortController();
  /** Stops the end snapshots under way, after `QUIT_GIT_MS`. */
  private readonly quitEnd = new AbortController();

  /**
   * End every CLI, the side ones too, and wait for the log writes under way (Studio quits, T-279). Unlike
   * `closeSession` it writes nothing about it (but that the user had stopped it): a turn cut off here stays open in `chat.jsonl`, as when the core
   * is killed, so reopening the chat fills it in from the CLI's own history (`backfill`). Never rejects.
   * Bounded by `QUIT_MS`. The snapshots of a turn are ~15 git runs, over 3 s on a busy machine: waiting for all of
   * them is what got the core cut off (T-335). `times` = what it waited for.
   */
  async shutdown(times = new StopTimes()): Promise<void> {
    this.quitting = true;
    this.queue.length = 0;
    const closing: Array<Promise<unknown>> = [times.watch("browser", this.browser.shutdown())];
    for (const s of this.sessions.values()) {
      this.denyPending(s);
      // Stopped by the user, and its CLI has not said so yet: that turn was not cut off (T-359).
      if (s.aborted && s.openTurn !== undefined) this.chat(s, { type: "turn_stop", turn: s.openTurn, stop: "interrupted" });
      // A chat still being created has no handle yet.
      const handles: Array<SessionHandle | undefined> = [s.handle, ...s.children];
      for (const h of handles) if (h) closing.push(times.watch(h === s.handle ? `${s.backend} chat` : "side AI", h.close({ quit: true })));
    }
    for (const call of this.oneCalls) {
      call.quit();
      closing.push(times.watch("side AI", call.ended));
    }
    for (const m of this.merges.values()) closing.push(times.watch("merge", m.over));
    this.quitStart.abort();
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const after = (ms: number) => new Promise<void>((r) => timers.push(setTimeout(r, ms)));
    void after(QUIT_GIT_MS).then(() => this.quitEnd.abort());
    await Promise.race([Promise.allSettled(closing).then(() => this.settle(times)), after(QUIT_MS)]);
    for (const t of timers) clearTimeout(t);
  }

  // ---- decisions ---------------------------------------------------------------------------

  /** The core's answer to one tool call of `cli`, which may not be the chat's: a side AI, or one the chat just switched from. Any failure is a deny, never an allow. */
  async decide(s: Session, call: ToolCall, cli: string, mcp?: ChatMcp): Promise<Decision> {
    if (this.quitting) return { action: "deny", reason: STOPPED_REASON, interrupt: true };
    let d: Decision;
    const gen = s.cardGen; // read before any await: the turn this call belongs to
    let asked: AskedMcp | undefined;
    try {
      if (call.mcp?.shared) asked = mcp?.ask(call);
      // No tool call runs before the turn's undo point exists (T-163); after Stop, deny at once.
      if (!s.aborted) await this.snapshotDone(s);
      // `shutdown` gave up that undo point while the call waited for it.
      if (this.quitting) return { action: "deny", reason: STOPPED_REASON, interrupt: true };
      d = await this.decideInner(s, call, gen, cli, asked);
      if (asked) {
        const said = d;
        d = asked.settle(said);
        // Allowed in the audit already, and then stopped or changed: it does not run.
        if (said.action === "allow" && d.action === "deny") this.track(this.record(s, call, null, "error", "deny", "policy", { late: true }));
      }
    } catch (e) {
      const reason = `harness error: ${e instanceof Error ? e.message : String(e)}`;
      this.track(this.record(s, call, null, "error", "deny", "policy"));
      d = { action: "deny", reason };
    }
    // A denied call never gets `tool.start`, so keep its name and summary for the `tool.end` record (T-111).
    if (d.action === "deny") {
      s.steps?.refused(call.callId);
      s.toolNames.set(call.callId, call.name);
      try {
        s.toolSummaries.set(call.callId, loggedSummary(call.name, call.args));
      } catch {
        s.toolSummaries.set(call.callId, call.name); // unreadable args: the name alone, never an allow
      }
    }
    return d;
  }

  /** `cli` did `calls` without asking (T-367.5): each goes to the audit, and the worst of them says whether the AI goes on. */
  private unasked(s: Session, calls: ToolCall[], cli: string, how?: UnaskedHow, off?: boolean): Unasked {
    return this.unaskedAt({ id: s.id, cwd: s.cwd, rules: s.rules, mode: this.modeOf(s) }, calls, cli, how, off);
  }

  /** `at.id` is "" outside a chat. */
  private unaskedAt(at: { id: string; cwd: string; rules: RuleSet; mode: PermMode }, calls: ToolCall[], cli: string, how: UnaskedHow = "unasked", off = false): Unasked {
    let worst: Unasked = { action: "go_on" };
    for (const call of calls) {
      // Not tainted: that is a reason to ask, and says nothing of what the command does.
      const v = classify(call.name, call.args, { workspace: at.cwd, tainted: false, mcpReadOnly: false, sent: call.raw.input, coreDir: this.o.chats.dataDir, ...(at.id ? { chatDir: path.dirname(this.o.chats.file(at.id)) } : {}), shell: shellOf(call) });
      const did: Unasked = off ? { action: "off" } : judgeUnasked(call, v, at.rules, how);
      if (did.action === "off" || worst.action === "go_on") worst = did;
      const p = typeof call.args.path === "string" && !v.codes.includes("SECRET_ARG") ? call.args.path : undefined;
      // Not awaited: the verdict has to be there before the AI goes on.
      this.track(this.o.audit.append({ session: at.id, kind: "unasked_call", tool: call.name, ...(p ? { path: p } : {}), detail: { cli, codes: v.codes, action: did.action, how, mode: at.mode, callId: call.callId, ...(v.codes.includes("SECRET_ARG") ? {} : typeof call.args.command === "string" ? { command: call.args.command } : call.name === UNREADABLE ? { request: call.raw.input } : {}) } }));
    }
    return worst;
  }

  private async decideInner(s: Session, call: ToolCall, gen: number, cli: string, asked?: AskedMcp): Promise<Decision> {
    const v = classify(call.name, call.args, { workspace: s.cwd, tainted: s.tainted, mcpReadOnly: call.mcp?.readOnly ?? false, sent: call.raw.input, browserOrigins: s.browserOrigins, appPaths: s.appPaths, chatDir: path.dirname(this.o.chats.file(s.id)), coreDir: this.o.chats.dataDir, skillDirs: skillDirs(cli, { claudeDir: this.o.claudeDir ?? defaultClaudeDir(), home: this.o.home, coreDir: this.o.chats.dataDir }), shell: shellOf(call), ...(call.ownFile ? { ownFile: true } : {}) });
    const level = levelOf(v);
    // An allow rule goes by the name of a server, which another one may have had (T-379.3): "Always allow" for a shared one is kept with it.
    const shared = call.mcp?.shared !== undefined;
    const rule = matchRules(shared ? { ...s.rules, rules: s.rules.rules.filter((r) => r.behavior !== "allow") } : s.rules, call);
    const deny = async (reason: string, by: DecisionBy, detail: Record<string, unknown> = {}): Promise<Decision> => {
      await this.record(s, call, v, level, "deny", by, detail);
      return { action: "deny", reason };
    };

    if (s.compacting) return deny("5ilence is compacting this conversation: no tools now.", "policy");
    // 0. After Stop, nothing more runs and no card is shown while the CLI winds down (T-110).
    if (s.aborted) {
      await this.record(s, call, v, level, "deny", "user", { stopped: true });
      return { action: "deny", reason: STOPPED_REASON, interrupt: true };
    }
    if (call.kind === "agent" && call.name === STEPS_TOOL && call.parentCallId) return deny(STEPS_MAIN_ONLY, "policy");
    if (call.kind === "agent" && call.name === REPLIES_TOOL) {
      if (call.parentCallId) return deny(REPLIES_MAIN_ONLY, "policy");
      this.gap(s); // here, as a refused call has no start
    }
    // 1. A deny rule wins over everything, Bypass included.
    if (rule?.behavior === "deny") {
      this.fileBlocked(s, call, `denied by your rule ${rule.text}`, "rule");
      return deny(`denied by the user's rule ${rule.text}. Do not retry it.`, "remembered", { rule: rule.text });
    }
    // In Plan, Claude writes its plan to its own plan file before `ExitPlanMode` (T-115): only a
    // Markdown file directly in `<claudeDir>/plans/`, nothing else of `~/.claude`.
    const planFile = s.mode === "plan" && this.ais.can(s.backend, "planFiles") ? this.claudePlanFile(s, call) : null;
    if (planFile) {
      s.planFile = planFile;
      await this.record(s, call, v, level, "allow", "policy", { plan_file: true });
      return { action: "allow" };
    }
    // 2. The Ask and Plan work modes only offer reading; nothing (not even an allow rule or Bypass)
    //    widens them. The core enforces both, whatever the CLI does on its side (T-103.9).
    if (s.mode === "ask" && !askModeAllows(call, v)) return deny(ASK_MODE_REASON, "policy");
    if (s.mode === "plan" && !askModeAllows(call, v)) return deny(PLAN_MODE_REASON, "policy");
    const noMcp = shared ? (asked && !s.unattended && !s.delegateOf ? asked.refusal() : MCP_NOT_HERE) : undefined;
    if (noMcp) return deny(noMcp, "policy");
    // `ownFile` is no change to the project, even when the core data sits inside the repo.
    // 2b. T-228: after a split the main checkout is the user's again, in every permission mode (Bypass too).
    if (s.splitFrom && !call.ownFile && (await this.touchesMain(s, call))) {
      await this.record(s, call, v, level, "deny", "policy", { moved: true });
      return { action: "deny", reason: movedReason(s.splitFrom, s.cwd), quiet: true };
    }
    // 2c. An Auto chat in the main checkout: the first call that would change it stops softly; the turn
    //     goes on in a new worktree when the CLI ends it (`splitAndContinue`). Before hard blocks and Bypass:
    //     a worktree is about isolation, not permission.
    if (!call.ownFile && (await this.splitWanted(s, call, v))) {
      s.splitPending = true;
      s.splitDenies = (s.splitDenies ?? 0) + 1;
      if (s.splitDenies === 1) this.chat(s, { type: "turn_moves", turn: this.turnOf(s) });
      const interrupt = s.splitDenies >= SPLIT_INTERRUPT_AT;
      if (interrupt) s.splitInterrupted = true;
      await this.record(s, call, v, level, "deny", "policy", { split: true });
      return { action: "deny", reason: SPLIT_STOP_REASON, quiet: true, ...(interrupt ? { interrupt: true } : {}) };
    }

    // 3. Hard blocks and Bypass exceptions come from the mode; otherwise ask/allow rules, then the mode.
    const permMode = this.modeOf(s);
    const special = permMode === "bypass" ? modeAction("bypass", call, v).kind === "ask" : level === "hard_block";
    let action: ModeAction;
    let by: DecisionBy = "policy";
    if (special) action = modeAction(permMode, call, v);
    else if (rule?.behavior === "ask") action = { kind: "ask" };
    // An allow rule never covers a red call or a `never_remember` code (deletion, secrets, taint…), T-161.
    else if ((rule?.behavior === "allow" || asked?.granted(this.localDir(s))) && level !== "danger" && !v.neverRemember()) {
      action = { kind: "allow" };
      by = "remembered";
    } else action = modeAction(permMode, call, v);
    // ADR 0007 Decision 6: Manual asks before every `delegate`, even a read-only one.
    if (call.kind === "agent" && call.name === "delegate" && permMode === "manual" && action.kind === "allow" && by === "policy") action = { kind: "ask" };

    if (action.kind === "deny") {
      // The user reads the card's explanation, not the agent's "do not retry" message.
      if (action.by === "hard_block") this.fileBlocked(s, call, v.toRisk().reasons[0]?.detail || v.title() || action.reason, "policy");
      return deny(action.reason, "policy");
    }
    if (action.kind === "ask") {
      if (s.unattended) return deny(UNATTENDED_REASON, "unattended");
      const answer = await this.askUser(s, call, v, level, action.countdownSec, gen, rule?.behavior === "ask" ? (rule.maybeDeny ?? rule) : undefined, asked);
      if (answer === "expired") {
        if (!s.aborted) return deny(EXPIRED_REASON, "policy", { expired: true });
        await this.record(s, call, v, level, "deny", "user", { stopped: true });
        return { action: "deny", reason: STOPPED_REASON, interrupt: true };
      }
      // Allowed, but the file is no longer the one the agent asked about: nothing is written (T-274).
      if (typeof answer === "object") {
        const { path: file, how } = answer.changed;
        this.emit(s, { type: "file_blocked", path: file, reason: `it was ${how} while the card waited`, by: "changed" });
        await this.record(s, call, v, level, "deny", "policy", { file_changed: how, answer: answer.answer });
        return { action: "deny", reason: changedReason(displayPath(s.cwd, file), how), retry: true };
      }
      // Only an explicit allow runs the call; anything else is a refusal.
      if (answer !== "allow_once" && answer !== "allow_always") {
        this.fileBlocked(s, call, "you declined it", "user");
        return deny("the user declined this call. Do not retry it; ask what they want instead.", "user", { answer });
      }
      const gone = asked?.refusal();
      if (gone) return deny(gone, "policy", { answer });
      by = "user";
    }
    await this.record(s, call, v, level, "allow", by, rule && by === "remembered" ? { rule: rule.text } : {});
    // A shell download (`curl`, `iwr`…) taints the chat once allowed, whatever allowed it (T-203): its output,
    // or a file it saves that is read later, is outside content. Failed or stopped runs taint too.
    if (call.kind === "shell" && v.bringsExternalContent()) this.taint(s, "shell");
    // A localhost origin asked about once is not asked again in this chat (T-152.1).
    if (call.name === "browser_open") {
      const origin = localOrigin(call.args.url);
      if (origin) s.browserOrigins.add(origin);
    }
    if (call.name === "browser_open_app") {
      const app = appKey(call.args.path, s.cwd);
      if (app) s.appPaths.add(app);
    }

    if (call.kind === "question") {
      const questions = toQuestions(call.args.questions);
      if (!questions.length) return { action: "deny", reason: "the question had no valid options" };
      if (s.unattended) return { action: "deny", reason: "nobody is watching to answer. Decide yourself and say what you assumed." };
      const answers = await this.askQuestion(s, questions, gen);
      if (!answers) return { action: "deny", reason: "the user skipped the question. Continue with your best judgement, or ask in plain text." };
      return { action: "answer", answers };
    }

    if (call.name === "submit_plan" && s.mode === "plan") {
      // In Plan the plan goes to the user, who leaves Plan (Studio "Approve plan"); the agent does
      // not leave it on its own (Claude would otherwise switch to default and edit in the same turn).
      // Claude Code may hand in an empty input with the plan in its plan file (T-115).
      this.showPlan(s, await this.submittedPlan(s, call));
      s.planSubmitted = true;
      return { action: "deny", reason: PLAN_SUBMITTED_REASON };
    }
    if (call.name === "submit_plan" && typeof call.args.markdown === "string") this.showPlan(s, call.args.markdown);
    if (call.kind === "write" || call.kind === "edit") {
      await this.emitDiff(s, call);
      await this.noteNewFiles(s, call);
    }
    return { action: "allow" };
  }

  /** What an allowed write/edit makes where nothing is yet, for the chat's Outputs (T-351.2). Never throws: that would refuse the call. */
  private async noteNewFiles(s: Session, call: ToolCall): Promise<void> {
    if (call.ownFile) return;
    for (const file of changedPaths(call, call.cwd || s.cwd)) {
      if (s.newFiles.has(file)) continue;
      const code = await stat(file).then(() => "", (e: NodeJS.ErrnoException) => e.code);
      if (code !== "ENOENT" && code !== "ENOTDIR") continue;
      s.newFiles.add(file);
      this.chat(s, { type: "new_file", turn: this.turnOf(s), path: file });
    }
  }

  /**
   * Tells clients a write/edit of a file was refused (T-218), so the user can fix the file in VS Code.
   * Only hard blocks, deny rules and the user's Deny call this; Stop, Ask/Plan and expiry do not.
   */
  private fileBlocked(s: Session, call: ToolCall, reason: string, by: "policy" | "rule" | "user"): void {
    if ((call.kind !== "write" && call.kind !== "edit") || typeof call.args.path !== "string" || !call.args.path) return;
    this.emit(s, { type: "file_blocked", path: path.resolve(s.cwd, call.args.path), reason, by });
  }

  /** The absolute path when `call` writes or edits a `.md` file directly in Claude's plans folder. */
  private claudePlanFile(s: Session, call: ToolCall): string | null {
    if ((call.kind !== "write" && call.kind !== "edit") || typeof call.args.path !== "string") return null;
    const file = path.resolve(s.cwd, call.args.path);
    const plans = path.resolve(this.o.claudeDir ?? defaultClaudeDir(), "plans");
    const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
    return same(path.dirname(file), plans) && path.extname(file).toLowerCase() === ".md" ? file : null;
  }

  /** Text of a plan handed in: the tool input, else Claude's plan file, else the turn's last answer. */
  private async submittedPlan(s: Session, call: ToolCall): Promise<string> {
    const given = call.args.markdown;
    if (typeof given === "string" && given.trim()) return given;
    if (s.planFile) {
      const text = await readFile(s.planFile, "utf8").catch(() => "");
      if (text.trim()) return text;
    }
    return s.lastAnswer.trim() ? s.lastAnswer : "_(The plan was submitted without any content.)_";
  }

  /** Show the plan card and keep the plan until a turn, rewind or summary answers it (T-214). */
  private showPlan(s: Session, markdown: string): void {
    s.plan = markdown;
    this.emit(s, { type: "plan", markdown });
    this.o.onWaiting?.(() => s.plan === markdown && this.sessions.get(s.id) === s);
  }

  /** Show a question card and wait for `session.answer` (null: skipped, aborted or closed). */
  private askQuestion(s: Session, questions: Question[], gen: number): Promise<Record<string, string> | null> {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      if (s.cardGen !== gen) return resolve(null); // the turn already ended: no card (T-107)
      s.replies = undefined; // written before the user answered this
      s.questions.set(requestId, { resolve, questions, at: ++this.cardOrder });
      this.emit(s, { type: "question", request_id: requestId, questions });
      this.o.onWaiting?.(() => s.questions.has(requestId));
    });
  }

  /**
   * Show a permission card and wait. Red calls never offer "Always allow"; a countdown ends in a refusal.
   * `expired` (T-107): the turn ended before an answer, or before the card could show (cards of
   * generation `gen` were expired meanwhile; no `gen` = no such check). `changed` (T-274): the user
   * allowed it, but a file it writes is not what it was when the card was made. `askRule` (T-297): the
   * rule that asks whatever else does. The card names it and never offers "Always allow", since that rule
   * is matched before any allow rule and would ask again.
   */
  private async askUser(s: Session, call: ToolCall, v: Verdict, level: Level, countdownSec?: number, gen?: number, askRule?: Rule, asked?: AskedMcp): Promise<PermAnswer | "expired" | { changed: FileChange; answer: PermAnswer }> {
    const requestId = randomUUID();
    const cmd = call.kind === "shell" && typeof call.args.command === "string" ? call.args.command : null;
    const pattern = cmd ? shellPattern(cmd) : null;
    // A repo's verify command: "Always allow" approves that exact command (not a Bash rule the agent
    // could reuse); no deny rule is offered, since it would also bind the agent.
    const isVerify = call.origin === "verify";
    // No pattern rule for a `never_remember` code (T-161); a verify command is one exact command, not a pattern.
    const always = !askRule && (level === "safe" || level === "caution") ? (isVerify ? (cmd?.trim() ?? null) : v.neverRemember() ? null : ruleFor(call, pattern)) : null;
    // Rules match the command inside a shell wrapper (T-103.9), so a whole-line deny rule saves that.
    const denyRule = isVerify ? null : (ruleFor(call, pattern, "deny") ?? (cmd ? `${denyShellTool(call)}(${unwrapShell(cmd).trim()})` : null));
    const segs = cmd ? shellSegments(cmd) : [];
    const ctx = { workspace: s.cwd, tainted: s.tainted, mcpReadOnly: call.mcp?.readOnly ?? false, chatDir: path.dirname(this.o.chats.file(s.id)), coreDir: this.o.chats.dataDir };
    // Before the preview is read: what the card shows is never newer than what is compared later.
    const files = changedPaths(call, call.cwd || s.cwd);
    const changedSince = files.length ? await watchFiles(files) : null;
    // The card shows the file and its diff instead of the raw tool input.
    const change = call.kind === "write" || call.kind === "edit" ? await this.changeOf(s, call) : null;
    const preview: FilePreview | null = change ? { ...change, path: displayPath(s.cwd, change.path) } : null;
    const editPath = preview?.path ?? this.editedInside(s, call);
    const risk = {
      ...v.toRisk(pattern ?? undefined),
      // A green "Safe" next to "may touch a file of this rule" would mislead. Only the card: the audit keeps the real level.
      level: askRule?.unsure && level === "safe" ? ("caution" as const) : level,
      codes: v.codes,
      ...(segs.length > 1
        ? {
            segments: segs.map((text) => {
              const sv = classify("shell", { command: text }, ctx);
              return { text, level: levelOf(sv), codes: sv.codes };
            }),
          }
        : {}),
      impact: impactOf(v, call, s.snapshotTurn === s.turn),
      source: call.origin ?? (s.delegateOf ? "delegate" : call.parentCallId ? "subagent" : "agent"),
      tainted: s.tainted,
      mode: this.modeOf(s),
      ...(always ? { allow_rule: always } : {}),
      ...(call.mcp?.shared !== undefined ? { shared_mcp: true as const } : {}),
      ...(denyRule ? { deny_rule: denyRule } : {}),
      ...(askRule ? { rule: { text: askRule.text, behavior: askRule.written ?? askRule.behavior, source: askRule.source, ...(askRule.unsure ? { unsure: true } : {}) } } : {}),
      ...(countdownSec ? { countdown_s: countdownSec } : {}),
    };
    // Read after `watchFiles`, like the preview: what the phone shows is never newer than what is compared later.
    const forPhone = await phoneChange(call, call.cwd || s.cwd, unseen);
    const answer = await new Promise<PermAnswer | "expired">((resolve) => {
      if (gen !== undefined && s.cardGen !== gen) return resolve("expired");
      let timer: NodeJS.Timeout | undefined;
      const done = (a: PermAnswer | "expired") => {
        if (timer) clearTimeout(timer);
        resolve(a);
      };
      if (countdownSec) {
        timer = setTimeout(() => {
          if (s.pending.delete(requestId)) {
            resolve("deny");
            this.emit(s, { type: "permission_expired", request_id: requestId });
          }
        }, countdownSec * 1000);
      }
      const event = { type: "permission" as const, request_id: requestId, name: call.mcp && call.name.startsWith("mcp__") ? call.name : call.raw.tool, input: withTarget(call.name, call.args, s.backend, call.raw.input), reason: v.title(), risk, ...(preview ? { preview } : {}), ...(editPath ? { edit_path: editPath } : {}), phone: phoneApproval(call, { cwd: s.cwd, level, countdown: !!countdownSec, bypass: s.permMode === "bypass", secret: v.secretArgs.length > 0, change: forPhone }) };
      s.pending.set(requestId, { resolve: done, callId: call.callId, event, at: ++this.cardOrder, ...(countdownSec ? { expiresAt: Date.now() + countdownSec * 1000 } : {}) });
      this.emit(s, event);
      this.o.onWaiting?.(() => s.pending.has(requestId));
    });
    // An allow counts only while the files are still what the card was about; checked last, after any rule is saved (T-274).
    const checked = async (a: PermAnswer | "expired") => {
      if (!changedSince || (a !== "allow_once" && a !== "allow_always")) return a;
      const changed = await changedSince();
      if (gen !== undefined && s.cardGen !== gen) return "expired" as const; // Stop while reading the files
      return changed ? { changed, answer: a } : a;
    };
    if (asked && answer === "allow_always" && always) {
      try {
        await asked.grant(this.localDir(s));
      } catch (e) {
        this.emit(s, { type: "trace", event: "rule_save_failed", detail: { behavior: "allow", rule: always, shared_mcp: true, reason: e instanceof McpError ? e.code : "write_failed" } });
        return checked("allow_once");
      }
      return checked(answer);
    }
    // Save the rule the card offered; "Always allow" is ignored where it was not offered (red calls).
    const save = isVerify ? null : answer === "allow_always" ? always : answer === "deny_always" ? denyRule : null;
    if (save) {
      // Saved where Claude in a terminal reads it too (ADR 0004 Decision 6).
      const file = claudeLocalSettings(this.localDir(s));
      const behavior = answer === "allow_always" ? "allow" : "deny";
      try {
        await addClaudeRule(file, behavior, save);
      } catch (e) {
        // A broken or unwritable settings file must not turn the user's answer into a harness error (T-206):
        // "Always allow" runs this step once, "Always deny" refuses it once, and the chat is told. Only a
        // reason code goes out, never the error text: a JSON error quotes part of the file (it may hold keys).
        const code = e instanceof RuleFileError ? undefined : typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : undefined;
        const reason = e instanceof RuleFileError ? e.reason : "write_failed";
        const detail = { behavior, rule: save, file, reason, ...(code ? { code } : {}) };
        await this.o.audit.append({ session: s.id, kind: "rule.add_failed", path: file, detail });
        this.emit(s, { type: "trace", event: "rule_save_failed", detail });
        return checked(answer === "allow_always" ? "allow_once" : "deny");
      }
      s.rules = await this.rulesFor(s.project, s.cwd, this.localDir(s));
      await this.o.audit.append({ session: s.id, kind: "rule.add", path: file, detail: { behavior, rule: save } });
    }
    return checked(answer === "allow_always" && !always ? "allow_once" : answer);
  }

  // ---- core tools: list of steps (T-348), replies (T-390), browser, delegate (ADR 0007, T-103.1) --------------

  /** `update_steps` (T-348): the new list goes to the clients. A call that lands after the turn would redraw a finished one. */
  private updateSteps(s: Session, args: Record<string, unknown>): StepList | string {
    if (!s.running || s.aborted) return "The turn is over: nothing is shown.";
    const track = (s.steps ??= new StepTrack(() => s.cwd));
    const next = nextSteps(args, track.list);
    if (typeof next === "string") return next;
    this.emit(s, { type: "steps", ...track.set(next) });
    return next;
  }

  /** `suggest_replies` (T-390): kept until the turn ends, for what the AI still does may make them wrong. */
  private suggestReplies(s: Session, args: Record<string, unknown>): string[] | string {
    this.gap(s);
    if (!s.running || s.aborted) return "The turn is over: nothing is shown.";
    if (s.unattended) return "Nobody is there to click: put the question in your answer.";
    const items = checkReplies(args);
    if (typeof items !== "string") s.replies = items;
    return items;
  }

  /** The core sends the AI back to work in the middle of its turn: what it offered was about the answer before. */
  private dropReplies(s: Session): string {
    const had = s.replies !== undefined;
    s.replies = undefined;
    return had ? REPLIES_AGAIN : "";
  }

  /** What is under the last answer, for `prompt` to compare a click with: read once, kept by `finishTurn` after that. */
  private async readOffer(s: Session): Promise<void> {
    while (s.cutting) await s.cutting;
    if (s.offer !== undefined) return;
    const found = offerIn(await this.chatRecords(s));
    if (s.offer === undefined) s.offer = found;
  }

  /** What the AI writes next must not run together with what it wrote before a call that no client is told of. */
  private gap(s: Session): void {
    if (s.midText) s.gapBefore = true;
    s.midText = false;
  }

  /** The browser tools of chat `s` (T-152.2): its page outlives CLI switches and rewinds. */
  private browserTools(s: Session): CoreTool[] {
    return this.browser.tools({ id: s.id, origins: s.browserOrigins, apps: s.appPaths, workspace: s.cwd, turn: () => s.turn, emit: (ev) => this.emit(s, ev) });
  }

  /** The user is about to give chat `id` text from outside, such as the output of a command (T-394). */
  async taintBy(id: string, source: string): Promise<void> {
    const live = this.sessions.get(id);
    if (live) return this.taint(live, source);
    const st = await this.o.chats.state(id);
    if (!st.tainted) await this.o.chats.append(id, { type: "taint", turn: st.turns, source });
  }

  /**
   * Chat `s` took in outside content (T-162): tainted from now on, and a `taint` record so a reopened,
   * forked or rewound chat knows it. A delegate/review view only taints itself (it has no chat of its own).
   */
  private taint(s: Session, source: string): void {
    if (s.tainted) return;
    s.tainted = true;
    if (!s.delegateOf) this.chat(s, { type: "taint", turn: this.turnOf(s), source });
  }

  /** A core tool whose `untrusted` result taints the chat, the same on every CLI (T-152.1, T-162). */
  private tainting(s: Session, t: CoreTool): CoreTool {
    return {
      ...t,
      run: async (args) => {
        const r = await t.run(args);
        if (r.untrusted) this.taint(s, t.name);
        return r;
      },
    };
  }

  /**
   * How a side AI (delegate child, reviewer) of chat `s` is decided: as `s` in Ask mode, one level only.
   * What the user can change while it runs is read live from `s`, since a copy taken when the side AI
   * started would keep the old value: Stop and the turn's card generation (T-205), the permission mode,
   * a remote turn, the rules, and the chat's taint (T-209). A rule saved from the side AI's card goes to `s`,
   * so the chat uses it at once; the side AI's own taint stays its own (it never taints `s` through here).
   */
  private sideView(s: Session, id: string): Session {
    const view: Session = { ...s, mode: "ask", delegateOf: id, toolNames: new Map(), delegates: MAX_DELEGATES_PER_TURN, children: new Set() };
    let tainted = s.tainted; // the parent never goes back to untainted while a side AI runs; kept latched anyway
    return Object.defineProperties(view, {
      aborted: { get: () => s.aborted, enumerable: true },
      cardGen: { get: () => s.cardGen, enumerable: true },
      permMode: { get: () => s.permMode, enumerable: true },
      remoteTurn: { get: () => s.remoteTurn, enumerable: true },
      rules: { get: () => s.rules, set: (r: RuleSet) => void (s.rules = r), enumerable: true },
      tainted: { get: () => tainted || s.tainted, set: (v: boolean) => void (tainted = v), enumerable: true },
    });
  }

  /** `delegate` tool of chat `s`: check, log, run a fresh read-only child, return its answer as data. */
  /** `own`: the AI that calls. */
  private async runDelegate(s: Session, raw: Record<string, unknown>, own: string): Promise<{ text: string; isError?: boolean }> {
    const a = parseDelegateArgs(raw, this.ais.ids(), own);
    if ("error" in a) return { text: a.error, isError: true };
    // An AI known not to run now is refused at once, with why (T-173); it does not use up a delegation.
    const why = this.ais.get(a.cli) ? this.notReady(a.cli) : undefined;
    if (why) return { text: notReadyText(this.ais.name(a.cli), why, this.quotaUntil.get(a.cli)), isError: true };
    if (s.delegates >= MAX_DELEGATES_PER_TURN) {
      return {
        text: `already ${MAX_DELEGATES_PER_TURN} delegated tasks for this user message (at most ${MAX_DELEGATES_PER_TURN} review rounds). Do not call delegate again; finish with what you have and tell the user.`,
        isError: true,
      };
    }
    s.delegates += 1;
    const id = randomUUID().slice(0, 8);
    const started = Date.now();
    await this.chatNow(s, { type: "dispatch", id, cli: a.cli, permission: a.permission, goal: a.goal.slice(0, 500) });
    this.track(this.o.audit.append({ session: s.id, kind: "dispatch", detail: { id, cli: a.cli, permission: a.permission, scope: a.scope } }));
    let answer: string;
    let ok = false;
    try {
      answer = await this.runChild(s, a, id);
      ok = true;
    } catch (e) {
      answer = e instanceof Error ? e.message : String(e);
    }
    const ms = Date.now() - started;
    await this.chatNow(s, { type: "dispatch_end", id, ok, ms, summary: answer.slice(0, 300) });
    this.track(this.o.audit.append({ session: s.id, kind: "dispatch_end", detail: { id, ok, ms } }));
    return ok ? { text: wrapResult(a.cli, id, answer) } : { text: `delegate ${id} failed: ${answer}`, isError: true };
  }

  /**
   * Start a new backend session for one dispatch (Ask mode, no core tools, no questions to the user)
   * and resolve with its last answer. Its tool calls go through `decide` as the parent chat (same id,
   * permission mode, rules and clients), so its permission cards appear in the parent's chat.
   */
  private async runChild(s: Session, a: DelegateArgs, id: string): Promise<string> {
    const prompt = childPrompt(a, await workspaceDiff(s.cwd, a.scope));
    const view = this.sideView(s, id);
    return this.runSide(s, {
      cli: a.cli,
      id,
      prompt,
      systemAppend: CHILD_SYSTEM,
      maxTurns: CHILD_MAX_TURNS,
      abortable: true, // Stop while the child CLI is still starting ends it too (T-205)
      decide: (call) =>
        call.kind === "question"
          ? Promise.resolve<Decision>({ action: "deny", reason: "you cannot ask the user; write the question and your assumption in your answer." })
          : call.kind === "agent" && call.name === "delegate"
            ? Promise.resolve<Decision>({ action: "deny", reason: "delegated work cannot delegate again (one level only)." })
            : this.decide(view, call, a.cli),
      taint: () => void (view.tainted = true),
    });
  }

  /**
   * One-off session of `o.cli` beside chat `s` (Ask mode, no core tools): send `o.prompt`, resolve with
   * its last answer when the turn completes. Used by `delegate` and by `session.summarize`.
   */
  private runSide(s: Session, o: { cli: string; id: string; prompt: string; systemAppend: string; maxTurns: number; decide: (call: ToolCall) => Promise<Decision>; taint: () => void; timeoutMs?: number; abortable?: boolean; model?: string; effort?: Effort }): Promise<string> {
    const backend = this.ais.get(o.cli);
    if (!backend) return Promise.reject(new Error(`backend ${o.cli} is not available`));
    const { prompt, id } = o;
    return new Promise<string>((resolve, reject) => {
      this.sideRuns.set(o.cli, (this.sideRuns.get(o.cli) ?? 0) + 1);
      let last = "";
      let failure = "";
      let quota = false;
      let login = false;
      let handle: SessionHandle | undefined;
      let settled = false;
      const timer = o.timeoutMs ? setTimeout(() => end(new Error(SIDE_TIMEOUT)), o.timeoutMs) : undefined;
      const end = (err?: Error) => {
        if (settled || this.quitting) return; // quitting: the hand-off stays open, `backfill` closes it as lost
        settled = true;
        this.sideRuns.set(o.cli, Math.max(0, (this.sideRuns.get(o.cli) ?? 1) - 1));
        if (timer) clearTimeout(timer);
        // Not installed / not logged in: the next side task skips this CLI for a while (T-173).
        if (err instanceof SideFailure) this.unready.set(o.cli, { reason: err.reason, until: Date.now() + UNREADY_HOLD_MS });
        else if (!err) this.unready.delete(o.cli);
        if (handle) {
          s.children.delete(handle);
          void handle.close().catch(() => {});
        }
        if (err) reject(err);
        else resolve(last);
      };
      // Nobody was asked about the files of this AI yet when it is not the chat's own: without an approval it runs without them.
      const approved = this.loadsConfig(s, o.cli) ? this.configApproved(s, o.cli) : Promise.resolve(false);
      const mayRun = (ok: boolean): Backend => {
        this.watchedOnly(s, o.cli);
        if (!ok && !this.repoFiles(o.cli)) throw this.notAllowedHere(o.cli, s);
        return backend;
      };
      approved
        .then((ok) => mayRun(ok).start(
          {
            sessionId: `${s.id}~${id}`,
            cwd: s.cwd,
            mode: "ask",
            // A reviewer runs the model it was picked with (T-133). Otherwise the chat's model names a
            // model of its own backend; another CLI uses its own default.
            ...(o.model ? { model: o.model, ...(o.effort ? { effort: o.effort } : {}) } : s.model && o.cli === s.backend ? { model: s.model } : {}),
            systemAppend: o.systemAppend,
            limits: { maxTurns: o.maxTurns },
            ...(ok ? { repoConfigOk: () => this.configApproved(s, o.cli) } : { projectConfig: false }),
          },
          {
            decide: o.decide,
            unasked: (calls, how, off) => this.unasked(s, calls, o.cli, how, off),
            emit: (ev) => {
              if (this.quitting) return;
              if (ev.type === "message" && ev.role === "assistant") {
                const t = assistantText(ev.content);
                if (t) last = t;
              } else if (ev.type === "error") {
                failure = ev.message;
                if (ev.code === "auth_required") login = true;
              }
              // Outside content read by the side AI tightens its own later shell calls (T-162).
              else if (ev.type === "tool.end" && ev.untrusted) o.taint();
              else if (ev.type === "quota") {
                // The Studio keeps which AI is out of quota for the whole app (T-103.7), side runs included.
                this.emit(s, quotaEvent(o.cli, ev));
                this.noteQuota(o.cli, ev);
                if (ev.status === "exhausted") quota = true;
              }
              // Out of quota fails even when the CLI ends the turn as completed (its text is the quota notice).
              else if (ev.type === "turn.end")
                end(
                  quota
                    ? new Error(SIDE_QUOTA)
                    : login && ev.stop !== "completed"
                      ? new SideFailure("login", failure)
                      : ev.stop === "completed"
                        ? undefined
                        : new Error(failure || `the other AI stopped (${ev.stop})`),
                );
            },
          },
        ))
        .then(async (h) => {
          handle = h;
          if (settled || this.quitting) return void h.close().catch(() => {});
          // Stop pressed while this CLI was starting: it was not in s.children to be interrupted.
          if (o.abortable && s.aborted) return end(new Error("the other AI was stopped"));
          s.children.add(h);
          await h.send({ text: prompt });
        })
        .catch((e) => {
          const err = e instanceof Error ? e : new Error(String(e));
          // A CLI that is not installed throws `CliNotFoundError` from `start` (T-173); agy signed out refuses to
          // open a session (T-270).
          if (err instanceof OutOfQuota) {
            this.spent(s, o.cli, err);
            return end(new Error(SIDE_QUOTA));
          }
          const known = this.startError(s, o.cli, err);
          end(known?.code === "auth_required" ? new SideFailure("login", known.detail) : (err as { code?: unknown }).code === "backend_not_found" ? new SideFailure("not_installed", err.message) : err);
        });
    });
  }

  /** Why `cli` cannot take a side task now (T-173): out of quota, or recently not installed / not logged in. */
  private notReady(cli: string): Unready | "quota" | undefined {
    if (this.outOfQuota(cli)) return "quota";
    const u = this.unready.get(cli);
    if (!u) return undefined;
    if (u.until > Date.now()) return u.reason;
    this.unready.delete(cli);
    return undefined;
  }

  // ---- verification (roadmap 1.8) -----------------------------------------------------------

  /** A finished `gh pr create` that printed a PR URL links that PR to the chat (T-101). */
  private linkPr(s: Session, callId: string, output: string): void {
    const command = s.prCommands.get(callId);
    if (command === undefined) return;
    s.prCommands.delete(callId);
    const pr = createdPr(command, output);
    // Not tracked: `settle()` (delete, fork) must not wait for a `gh` read.
    if (pr) void this.o.prs?.link(s.id, pr).catch(() => undefined);
  }

  /**
   * Ends the turn and tells clients: `done`, then the close of every card the turn left waiting (T-230). The
   * order matters: Studio writes the "approval expired" note when `done` finds the card still open, so a close
   * that came first (and a render between the two events) lost the note.
   */
  private finishTurn(s: Session, stop: string): void {
    if (this.quitting) return;
    void this.o.prs?.turnEnded(s.id).catch(() => undefined);
    let offer: Offer | undefined;
    if (s.openTurn !== undefined) {
      const turn = s.openTurn;
      const ref = s.turnRef;
      // Only under an answer that is the end of it: not with checks that fail, and a plan has its own buttons.
      if (s.replies && stop === "completed" && !s.aborted && !s.checksFailed && s.plan === undefined) offer = { id: randomUUID(), items: s.replies };
      s.offer = offer ?? null;
      s.openTurn = undefined;
      s.turnRef = undefined;
      const edited = editedPaths(s).map((p) => path.resolve(s.cwd, p));
      const seen = s.measured.get(s.backend);
      const closing = this.closeTurn(s, turn, stop, ref, s.snapReady, edited, s.checksFailed, seen?.turn === turn ? { type: "context", cli: s.backend, ...seen } : undefined, offer);
      s.closing = closing;
      this.track(closing, "end of turn");
      this.measureAfter(s, turn);
    }
    s.running = false;
    const steps = s.steps?.end();
    s.steps = undefined;
    s.replies = undefined;
    s.turnAt = undefined;
    s.ended = { at: new Date().toISOString(), outcome: outcomeOf(stop, s.checksFailed) };
    s.sent = false;
    const turnCli = s.turnCli ?? s.backend;
    s.turnCli = undefined;
    if (this.onTurnEnd) queueMicrotask(() => this.onTurnEnd?.(turnCli));
    s.verifyRound = 0;
    s.verifyFiles = [];
    s.userImages = undefined;
    const closed = this.cancelPending(s);
    if (steps) this.emit(s, { type: "steps", ...steps, clock: true });
    this.emit(s, { type: "done", stop, ...(offer ? { replies: offer } : {}) });
    this.announceClosed(s, closed);
    if (stop !== "completed") this.holdWaiting(s, "failed");
    else if (s.plan !== undefined) this.holdWaiting(s, "plan"); // a message answers it, and these were not written for it
    queueMicrotask(() => this.pump());
  }

  /**
   * End of a turn in `chat.jsonl` (T-103.11): end snapshot, `turn_files` (start vs end, `by: tool` when
   * the AI wrote the path with a write/edit tool this turn), then `turn_end`. Without git (no start
   * snapshot) only `turn_end`. Never throws: a failed snapshot only loses the code rewind of this turn.
   * `started`: the turn's start snapshot, maybe still running (T-163).
   */
  private async closeTurn(s: Session, turn: number, stop: string, ref: string | undefined, started: Promise<void> | undefined, edited: string[], checksFailed = false, context?: ChatBody, replies?: Offer): Promise<void> {
    await started;
    if (s.snapshotTurn === turn) {
      try {
        const t0 = performance.now();
        const changed = await turnFiles(s.cwd, s.id, turn, edited, this.o.snapshot, this.quitEnd.signal);
        // Studio quits and git is slow: left open like a turn cut off, so reopening the chat works its files out from the
        // start snapshot (`backfill`), which only looks at the last turn.
        if (!changed && this.quitEnd.signal.aborted && turn === s.turn) return void (await this.chatNow(s, { type: "turn_stop", turn, stop, ...(checksFailed ? { checks: "failed" as const } : {}) }));
        this.track(this.o.audit.append({ session: s.id, kind: "snapshot_end", detail: { turn, ms: Math.round(performance.now() - t0), ok: changed !== null } }));
        if (changed) await this.chatNow(s, { type: "turn_files", turn, ...changed });
      } catch {
        /* no turn_files: this turn cannot be rewound for code */
      }
    }
    if (context) await this.chatNow(s, context);
    await this.chatNow(s, { type: "turn_end", turn, stop, ...(ref ? { ref } : {}), ...(checksFailed ? { checks: "failed" as const } : {}), ...(replies && s.offer?.id === replies.id ? { replies } : {}) });
  }

  /** Files changed this turn: snapshot diff, or the paths the agent wrote/edited when there is no git. */
  private async changedFiles(s: Session): Promise<string[]> {
    if (s.snapshotTurn === s.turn) {
      const fromGit = await changedSince(s.cwd, s.id, s.turn);
      if (fromGit) return fromGit;
    }
    return editedPaths(s).map((p) => path.relative(s.cwd, path.resolve(s.cwd, p)).split(path.sep).join("/"));
  }

  /** Run the checks for this turn's changes; on failure send the errors back (at most MAX_FIX_ROUNDS). */
  private async afterTurn(s: Session, stop: string): Promise<void> {
    try {
      // Checks and review compare with the start snapshot, maybe still being taken (T-163).
      await s.snapReady;
      if (this.quitting) return; // no checks or reviews any more
      s.snapStarted = undefined; // tool calls of checks and reviews are not the turn's first call
      // The writer's first answer after an automatic review holds its decisions (T-103.8).
      if (s.review && s.review.answer === undefined) s.review.answer = s.lastAnswer;
      const now = await this.changedFiles(s);
      // A fix round re-checks what failed, even if the fix reverted it to the turn's start.
      const changed = s.verifyRound > 0 ? [...new Set([...now, ...s.verifyFiles])] : now;
      const cfg = changed.length ? await loadVerify(this.o.home, s.project, s.cwd) : null;
      const plan = cfg ? planChecks(cfg, changed) : null;
      if (!cfg || !plan || (!plan.commands.length && !plan.pairErrors.length)) {
        if (await this.reviewTurn(s, true)) return;
        this.finishTurn(s, s.aborted ? "interrupted" : stop);
        return;
      }
      const checks: CheckResult[] = plan.pairErrors.map((e) => ({ command: "pairs", ok: false, ms: 0, output: e }));
      const { signal } = (s.checks = new AbortController());
      if (s.halting && s.aborted) s.checks.abort();
      for (const c of plan.commands) {
        if (signal.aborted) break;
        const gate = cfg.source === "repo" ? await this.gateVerify(s, c.run) : "run";
        if (gate !== "run") {
          checks.push({ command: c.run, ok: false, skipped: gate, ms: 0, output: "" });
          continue;
        }
        if (!signal.aborted) checks.push(await runCheck(c.run, s.cwd, c.timeoutSec, process.env, signal));
      }
      s.checks = undefined;
      if (signal.aborted) {
        // They say nothing about the code. An open review ends with the turn.
        if (s.review) await this.closeReview(s);
        return this.finishTurn(s, "interrupted");
      }
      const failed = checks.filter((r) => !r.ok && !r.skipped);
      const ok = failed.length === 0; // nothing failed: skipped checks start no fix round, clients tell them from passed ones
      const skipped = checks.filter((r) => r.skipped).length;
      const round = s.verifyRound;
      await this.o.log.append(s.id, { type: "verify", ok, round, commands: checks.map((r) => r.command), ...(skipped ? { skipped } : {}), ...(ok ? {} : { output: failed.map((r) => `$ ${r.command}\n${r.output}`).join("\n\n").slice(0, 8000) }) });
      // After the last await: a Stop pressed while the checks ran sends no fix round (T-143).
      const retry = !ok && round < MAX_FIX_ROUNDS && s.running && !s.aborted;
      this.track(this.o.audit.append({ session: s.id, kind: "verify", detail: { ok, round, source: cfg.source, changed: changed.length, checks: checks.map((r) => ({ command: r.command, ok: r.ok, skipped: r.skipped, ms: r.ms })) } }));
      s.checksFailed = !ok;
      this.emit(s, { type: "verify", ok, round, final: !retry, source: cfg.source, changed: changed.length, checks });
      if (retry) {
        s.verifyRound = round + 1;
        s.verifyFiles = changed;
        s.sent = true;
        await s.handle.send({ text: `${fixPrompt(failed, s.verifyRound)}${this.dropReplies(s)}` });
        return; // the fix turn ends in another turn.end, which checks again
      }
      if (await this.reviewTurn(s, ok)) return;
      this.finishTurn(s, s.aborted ? "interrupted" : stop);
    } catch (e) {
      this.emit(s, { type: "error", message: `verify failed to run: ${e instanceof Error ? e.message : String(e)}` });
      if (s.review) await this.closeReview(s).catch(() => {});
      this.finishTurn(s, s.aborted ? "interrupted" : stop);
    }
  }

  // ---- automatic review (T-103.8, ADR 0007 Decision 7) ----------------------------------------

  /**
   * At the end of a turn's checks: close the review the writer just handled, or start one when the
   * setting and the turn's diff call for it. Returns true when the review went to the writer (the turn
   * goes on; its next `turn.end` runs the checks again and then closes the review).
   */
  private async reviewTurn(s: Session, checksOk: boolean): Promise<boolean> {
    if (s.review) {
      await this.closeReview(s);
      return false;
    }
    if (s.reviewed || s.aborted || !checksOk || s.delegateOf || s.mode !== "agent" || s.autoReview === "off" || !s.reviewers.length) return false;
    s.reviewed = true;
    const id = randomUUID().slice(0, 8);
    const skip = (reason: string, reviewers?: ReviewerState[]) => {
      this.emit(s, { type: "review", id, phase: "skipped", reason, ...(reviewers ? { reviewers } : {}) });
      this.track(this.o.audit.append({ session: s.id, kind: "review.skip", detail: { id, reason } }));
      return false;
    };
    const turn = s.snapshotTurn === s.turn ? await (this.o.turnDiff ?? turnDiff)(s.cwd, s.id, s.turn, DIFF_MAX_CHARS) : null;
    const want = shouldReview(turn?.files ?? [], s.autoReview, turn !== null);
    if (!want.review) {
      // Quiet when nothing worth a review changed; say why when an edit could not be reviewed.
      if (want.reason === "secret" || (want.reason === "no_git" && s.edits.size)) return skip(want.reason);
      return false;
    }
    // Who runs: a CLI that is not installed, not logged in (seen lately, T-173) or out of quota is left out
    // before the daily limit is counted, so it costs nothing; each reviewer that runs counts once.
    const states: ReviewerState[] = [];
    const runs: Array<{ r: Reviewer; st: ReviewerState }> = [];
    for (const r of s.reviewers) {
      const base = { cli: r.cli, model: r.model };
      let st: ReviewerState;
      const why = this.ais.get(r.cli) ? this.notReady(r.cli) : "unavailable";
      if (why) st = { ...base, phase: "skipped", reason: why };
      else if (!(await this.takeDailyReview())) st = { ...base, phase: "skipped", reason: "daily_limit" };
      else {
        st = { ...base, phase: "running" };
        runs.push({ r, st });
      }
      states.push(st);
    }
    if (!runs.length) return skip(states[0]!.reason!, states);
    const snapshot = () => states.map((x) => ({ ...x }));
    const prompt = reviewPrompt(s.userText, { diff: turn!.diff, untracked: [], cut: turn!.cut });
    const view = this.sideView(s, id);
    this.emit(s, { type: "review", id, phase: "running", reviewers: snapshot() });
    const parts = await Promise.all(
      runs.map(async ({ r, st }, i) => {
        const started = Date.now();
        let result: { ok: boolean; findings: Finding[]; reason?: string; raw?: string };
        try {
          const answer = await this.runSide(s, {
            cli: r.cli,
            model: r.model,
            ...(r.effort ? { effort: r.effort } : {}),
            id: runs.length > 1 ? `${id}.${i + 1}` : id,
            prompt,
            systemAppend: REVIEWER_SYSTEM,
            maxTurns: CHILD_MAX_TURNS,
            timeoutMs: this.o.reviewTimeoutMs ?? REVIEW_TIMEOUT_MS,
            abortable: true,
            decide: (call) =>
              call.kind === "question" || (call.kind === "agent" && call.name === "delegate")
                ? Promise.resolve<Decision>({ action: "deny", reason: "a reviewer only reads files and answers once." })
                : this.decide(view, call, r.cli),
            taint: () => void (view.tainted = true),
          });
          const parsed = parseFindings(answer);
          // An empty answer is an answer without the json block too (not "no issues").
          result = parsed.ok ? { ok: true, findings: parsed.findings } : { ok: false, findings: [], raw: parsed.raw || "(empty answer)" };
          st.phase = "done";
          st.findings = result.findings.length;
          if (result.raw) st.raw = result.raw.slice(0, 4000);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          const reason = s.aborted ? "stopped" : e instanceof SideFailure ? e.reason : msg === SIDE_TIMEOUT ? "timeout" : msg === SIDE_QUOTA ? "quota" : "error";
          result = { ok: false, findings: [], reason };
          st.phase = "failed";
          st.reason = reason === "error" ? msg.slice(0, 300) : reason;
        }
        this.track(
          this.o.audit.append({
            session: s.id,
            kind: "review",
            detail: { id, writer: s.backend, reviewer: r.cli, model: r.model, ok: result.ok, ...(result.reason ? { reason: result.reason } : {}), findings: result.findings.map((f) => f.level), ms: Date.now() - started },
          }),
        );
        // Progress on the card while the others still run.
        if (!s.aborted && runs.some((x) => x.st.phase === "running")) this.emit(s, { type: "review", id, phase: "running", reviewers: snapshot() });
        return { r, ...result };
      }),
    );
    const findings = mergeFindings(parts.filter((p) => p.ok).map((p) => ({ by: { cli: p.r.cli, model: p.r.model }, findings: p.findings })));
    const answered = parts.some((p) => p.ok || p.raw !== undefined);
    const firstRaw = parts.find((p) => p.raw !== undefined)?.raw;
    const failure = parts.find((p) => p.reason)?.reason;
    await this.chatNow(s, {
      type: "review",
      id,
      turn: s.turn,
      writer: s.backend,
      reviewers: states.map((x) => ({ cli: x.cli, model: x.model, ok: parts.some((p) => p.ok && p.r.cli === x.cli && p.r.model === x.model), ...(x.reason ? { reason: x.reason } : {}), ...(x.raw ? { raw: x.raw.slice(0, 2000) } : {}) })),
      setting: s.autoReview,
      ok: parts.some((p) => p.ok),
      ...(!answered && failure ? { reason: failure } : {}),
      findings: findings.map(storedFinding),
    });
    if (!answered) {
      this.emit(s, { type: "review", id, phase: "failed", reviewers: snapshot(), reason: states.find((x) => x.phase === "failed")?.reason ?? failure ?? "error" });
      return false;
    }
    if (!findings.length || s.aborted) {
      this.emit(s, { type: "review", id, phase: "done", reviewers: snapshot(), findings: [], ...(firstRaw ? { raw: firstRaw.slice(0, 4000) } : {}) });
      return false;
    }
    // The findings are text from an AI that read outside content (web, MCP): handing them to the writer
    // takes that content into this chat, so the chat is tainted too (T-185), same as a web read here.
    if (view.tainted) this.taint(s, "review");
    s.review = { id, reviewers: snapshot(), findings };
    s.verifyRound = 0;
    s.verifyFiles = [];
    this.emit(s, { type: "review", id, phase: "fixing", reviewers: snapshot(), findings: forUser(findings).map((f) => ({ ...f, n: findings.indexOf(f) + 1 })) });
    // The writer's reply to the review is read from lastAnswer; an old answer must not stand in for it.
    s.lastAnswer = "";
    s.sent = true;
    await s.handle.send({ text: `${writerPrompt(id, findings, (cli) => this.ais.name(cli))}${this.dropReplies(s)}` });
    return true;
  }

  /** The writer handled the review: record its decision on each finding and show the card. */
  private async closeReview(s: Session): Promise<void> {
    const r = s.review!;
    s.review = undefined;
    const decisions = parseDecisions(r.answer ?? s.lastAnswer, r.findings.length);
    const diff = r.findings.some((f) => f.test) && s.snapshotTurn === s.turn ? ((await (this.o.turnDiff ?? turnDiff)(s.cwd, s.id, s.turn, Number.MAX_SAFE_INTEGER))?.diff ?? "") : "";
    const items: ReviewItem[] = r.findings.map((f, i) => {
      const d = decisions[i]!;
      // A kept test must be the reviewer's own; a rejected one should be gone, so it is not checked.
      const tampered = f.test && d.decision === "accepted" ? testTampered(f.test.code, diff) : undefined;
      return { ...f, n: i + 1, decision: d.decision, ...(d.reason ? { reason: d.reason } : {}), ...(d.test ? { test_result: d.test } : {}), ...(tampered !== undefined ? { tampered } : {}) };
    });
    for (const it of items) {
      await this.chatNow(s, { type: "review_decision", id: r.id, n: it.n, decision: it.decision ?? "unknown", ...(it.reason ? { reason: it.reason.slice(0, 500) } : {}), ...(it.test_result ? { test: it.test_result } : {}), ...(it.tampered !== undefined ? { tampered: it.tampered } : {}) });
    }
    this.track(
      this.o.audit.append({
        session: s.id,
        kind: "review.decision",
        detail: { id: r.id, writer: s.backend, decisions: items.map((it) => ({ n: it.n, level: it.level, reviewer: it.by?.cli, model: it.by?.model, decision: it.decision, test: it.test_result, tampered: it.tampered })) },
      }),
    );
    const shown = new Set(forUser(r.findings));
    this.emit(s, { type: "review", id: r.id, phase: "done", reviewers: r.reviewers, findings: items.filter((it) => shown.has(r.findings[it.n - 1]!)) });
  }

  /** Remembers that `cli` is out of quota (until its reset, or QUOTA_HOLD_MS) or back (T-133). */
  private noteQuota(cli: string, ev: Extract<BackendEvent, { type: "quota" }>): void {
    if (ev.status === "exhausted") this.quotaUntil.set(cli, typeof ev.resetsAt === "number" && ev.resetsAt > Date.now() ? ev.resetsAt : Date.now() + QUOTA_HOLD_MS);
    else if (ev.status === "ok") this.quotaUntil.delete(cli);
  }

  private outOfQuota(cli: string): boolean {
    const until = this.quotaUntil.get(cli);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.quotaUntil.delete(cli);
    return false;
  }

  /** `review.feedback {session_id, review_id, n, verdict}`: the user marks a finding right or wrong. */
  async reviewFeedback(params: unknown): Promise<{ ok: true }> {
    const p = obj(params);
    const sid = str(p.session_id);
    const id = str(p.review_id);
    const n = Number(p.n);
    const verdict = p.verdict === "right" || p.verdict === "wrong" ? p.verdict : undefined;
    if (!sid || !id || !Number.isInteger(n) || n < 1 || !verdict) throw new RpcFailure(ErrorCodes.InvalidParams, "session_id, review_id, n and verdict (right | wrong) are required");
    const rec = (await this.o.chats.read(sid)).find((r) => r.type === "review" && r.id === id) as Extract<ChatBody, { type: "review" }> | undefined;
    if (!rec || n > rec.findings.length) throw new RpcFailure(ErrorCodes.InvalidParams, "no such review finding");
    await this.o.chats.append(sid, { type: "review_feedback", id, n, verdict });
    // The finding's own reviewer (T-133); a review made before names one reviewer for all its findings.
    const f = rec.findings[n - 1]!;
    await this.o.audit.append({ session: sid, kind: "review.feedback", detail: { id, n, verdict, writer: rec.writer, reviewer: f.by?.cli ?? rec.reviewer, ...(f.by ? { model: f.by.model } : {}), level: f.level } });
    return { ok: true };
  }

  /** `review.stats`: totals of automatic reviews from the audit trail, per direction (writer→reviewer). */
  async reviewStats(): Promise<ReviewStats> {
    const out: ReviewStats = { reviews: 0, failed: 0, findings: 0, accepted: 0, rejected: 0, tampered: 0, marked_right: 0, marked_wrong: 0, by_direction: {} };
    const dir = (d: Record<string, unknown>) => {
      const k = `${String(d.writer)}→${String(d.reviewer)}`;
      return (out.by_direction[k] ??= { reviews: 0, findings: 0, accepted: 0, marked_wrong: 0 });
    };
    const marks = new Map<string, Record<string, unknown>>();
    for (const e of await this.o.audit.query(undefined, Number.MAX_SAFE_INTEGER)) {
      const d = (e.detail ?? {}) as Record<string, unknown>;
      if (e.kind === "review") {
        if (d.ok !== true) {
          out.failed += 1;
          continue;
        }
        const n = Array.isArray(d.findings) ? d.findings.length : 0;
        out.reviews += 1;
        out.findings += n;
        dir(d).reviews += 1;
        dir(d).findings += n;
      } else if (e.kind === "review.decision" && Array.isArray(d.decisions)) {
        for (const x of d.decisions as Array<Record<string, unknown>>) {
          if (x.decision === "accepted") {
            out.accepted += 1;
            // Each finding's own reviewer (T-133); before, one reviewer for the whole review.
            dir({ writer: d.writer, reviewer: x.reviewer ?? d.reviewer }).accepted += 1;
          } else if (x.decision === "rejected") out.rejected += 1;
          if (x.tampered === true) out.tampered += 1;
        }
      } else if (e.kind === "review.feedback") {
        // The user may mark a finding again: the last verdict wins (the trail is oldest first).
        marks.set(`${String(d.id)}:${String(d.n)}`, d);
      }
    }
    for (const d of marks.values()) {
      if (d.verdict === "right") out.marked_right += 1;
      else if (d.verdict === "wrong") {
        out.marked_wrong += 1;
        dir(d).marked_wrong += 1;
      }
    }
    return out;
  }

  /** Counts one automatic review against today's limit; false when the limit is reached. */
  private takeDailyReview(): Promise<boolean> {
    const next = this.dailyReviews.then(() => this.countDailyReview());
    this.dailyReviews = next.catch(() => undefined);
    return next;
  }

  private async countDailyReview(): Promise<boolean> {
    const file = path.join(this.o.chats.dataDir, "review-count.json");
    const today = localDay(Date.now());
    let count = 0;
    try {
      const j = JSON.parse(await readFile(file, "utf8")) as { day?: string; count?: number };
      if (j.day === today && typeof j.count === "number") count = j.count;
    } catch {
      /* first review today */
    }
    if (count >= (this.o.reviewDailyLimit ?? DAILY_LIMIT)) return false;
    await writeFile(file, JSON.stringify({ day: today, count: count + 1 })).catch(() => {});
    return true;
  }

  /**
   * A command from the repo's own verify.yaml (untrusted, decision 4d): approved and unchanged → run;
   * otherwise the same flow as a tool call (deny rules, hard blocks, Bypass) and a permission card. An ask rule, or a deny rule
   * that may cover it (T-295), asks every time: the approval and Bypass do not answer it (T-317).
   * Unattended → refused. Returns "run" or why it was skipped.
   */
  private async gateVerify(s: Session, command: string): Promise<"run" | string> {
    // Named after the shell `runCheck` starts, so that the rules read the line as that shell does.
    const call: ToolCall = { callId: `verify-${randomUUID()}`, kind: "shell", name: "shell", args: { command }, raw: { tool: process.platform === "win32" ? "PowerShell" : "Bash", input: { command } }, cwd: s.cwd, origin: "verify" };
    const v = classify(call.name, call.args, { workspace: s.cwd, tainted: false, mcpReadOnly: false, chatDir: path.dirname(this.o.chats.file(s.id)), coreDir: this.o.chats.dataDir });
    const level = levelOf(v);
    const rule = matchRules(s.rules, call);
    const askRule = rule?.behavior === "ask" ? (rule.maybeDeny ?? rule) : undefined;
    const detail = { origin: "verify", ...(askRule ? { rule: askRule.text } : {}) };
    const deny = async (why: string, by: DecisionBy) => {
      await this.record(s, call, v, level, "deny", by, detail);
      return why;
    };
    if (rule?.behavior === "deny") return deny(`denied by rule ${rule.text}`, "remembered");
    const permMode = this.modeOf(s);
    const special = permMode === "bypass" ? modeAction("bypass", call, v) : null;
    if (level === "hard_block" && permMode !== "bypass") return deny(v.blockMessage(), "policy");
    let countdown: number | undefined;
    if (special?.kind === "ask") countdown = special.countdownSec;
    else if (!askRule) {
      const approved = level !== "hard_block" && (await this.o.verifyApprovals.isApproved(this.localDir(s), command));
      if (approved || special?.kind === "allow") {
        await this.record(s, call, v, level, "allow", approved ? "remembered" : "policy", detail);
        return "run";
      }
    }
    if (s.unattended) return deny(askRule ? `needs approval: the rule ${askRule.text} asks (unattended)` : "needs approval (unattended)", "unattended");
    const answer = await this.askUser(s, call, v, level, countdown, undefined, askRule);
    if (answer === "expired") return deny("expired", "policy");
    if (answer !== "allow_once" && answer !== "allow_always") return deny("declined", "user");
    if (answer === "allow_always" && level !== "danger" && level !== "hard_block") {
      await this.o.verifyApprovals.approve(this.localDir(s), command);
      this.track(this.o.audit.append({ session: s.id, kind: "verify.approve", detail: { command } }));
    }
    await this.record(s, call, v, level, "allow", "user", detail);
    return "run";
  }

  /** Expire every waiting card (turn ended, Stop, chat closed): each becomes a deny, never an allow (T-107). */
  private denyPending(s: Session): void {
    this.announceClosed(s, this.cancelPending(s));
  }

  /** The cancelling half of `denyPending`: every waiting card is denied; returns the ids to announce. */
  private cancelPending(s: Session): { perms: string[]; questions: string[] } {
    s.cardGen++;
    const perms = [...s.pending.keys()];
    const questions = [...s.questions.keys()];
    for (const p of s.pending.values()) p.resolve("expired");
    s.pending.clear();
    for (const q of s.questions.values()) q.resolve(null);
    s.questions.clear();
    return { perms, questions };
  }

  /** Clients close the cards the core ended on its own (T-193). */
  private announceClosed(s: Session, closed: { perms: string[]; questions: string[] }): void {
    for (const id of closed.perms) this.emit(s, { type: "permission_expired", request_id: id });
    for (const id of closed.questions) this.emit(s, { type: "question_resolved", request_id: id });
  }

  private async record(s: Session, call: ToolCall, v: Verdict | null, level: Level | "error", action: "allow" | "deny", by: DecisionBy, extra: Record<string, unknown> = {}): Promise<void> {
    const tier = v?.tier ?? "error";
    const codes = v?.codes ?? ["INTERNAL_ERROR"];
    await this.o.log.append(s.id, { type: "decision", callId: call.callId, tool: call.raw.tool, tier, codes, action, by });
    // What holds a key may be the path; the masks do not know every kind.
    const p = typeof call.args.path === "string" && !codes.includes("SECRET_ARG") ? call.args.path : undefined;
    await this.o.audit.append({ session: s.id, kind: "decision", tool: call.name, ...(p ? { path: p } : {}), detail: { tier, level, codes, action, by, mode: this.modeOf(s), ...(s.remoteTurn ? { remote: true } : {}), ...(call.ownFile ? { own_file: true } : {}), callId: call.callId, ...extra } });
  }

  /** The file `call` writes or edits, relative to the chat's folder; null for other calls and for a file outside it (T-276). */
  private editedInside(s: Session, call: ToolCall): string | null {
    if ((call.kind !== "write" && call.kind !== "edit") || typeof call.args.path !== "string" || !call.args.path) return null;
    const shown = displayPath(s.cwd, path.resolve(s.cwd, call.args.path));
    return path.isAbsolute(shown) ? null : shown;
  }

  /** What a write/edit changes (absolute path); null when unknown, unchanged or too large. */
  private async changeOf(s: Session, call: ToolCall): Promise<FilePreview | null> {
    const rel = typeof call.args.path === "string" ? call.args.path : "";
    if (!rel) return null;
    const file = path.resolve(s.cwd, rel);
    let before = "";
    try {
      before = await readFile(file, "utf8");
    } catch {
      before = "";
    }
    if (before.length > DIFF_MAX_BYTES) return null;
    const after = applyEdit(call, before);
    if (after === null || after === before || after.length > DIFF_MAX_BYTES) return null;
    return { path: file, before, after };
  }

  /** Diff card before the write lands (Balanced: `applied`, the UI offers Undo). */
  private async emitDiff(s: Session, call: ToolCall): Promise<void> {
    const change = await this.changeOf(s, call);
    if (change) this.emit(s, { type: "diff", ...change, applied: true });
  }

  // ---- events ------------------------------------------------------------------------------

  private onEvent(s: Session, ev: BackendEvent): void {
    if (ev.type === "background" && !this.quitting) return this.noteBackground(s, ev);
    if (this.quitting) return; // a CLI being closed may still report an error or the end of its turn
    if (s.compacting && !this.compactEvent(s, ev)) return;
    if (ev.type === "context") return this.noteContext(s, ev);
    if (this.isStepsCall(s, ev) || this.isRepliesCall(s, ev)) return;
    // Claude goes on by itself when a background command ends: what stood under the answer before is not about this one.
    // Not `running`: that lasts through the checks and the review, when the CLI is done with what it was sent.
    if (!s.sent && (ev.type === "text.delta" || (ev.type === "message" && ev.role === "assistant"))) {
      s.offer = null;
      s.replies = undefined;
    }
    if (ev.type === "text.delta" && ev.text) {
      if (s.gapBefore) ev = { ...ev, text: `\n\n${ev.text}` };
      s.gapBefore = false;
      s.midText = true;
    } else if (ev.type === "tool.start") s.midText = s.gapBefore = false;
    // The phone's rest of a message goes before the message is in the history, or it would show twice.
    if ((ev.type === "message" && ev.role === "assistant") || ev.type === "turn.end") this.endPhoneText(s);
    this.toChat(s, ev);
    const out = this.toClient(s, ev);
    if (out) this.emit(s, out);
    if (ev.type === "ready") s.backendSessionId = ev.backendSessionId;
    if (ev.type === "ready" || ev.type === "quota") this.track(this.log(s, ev));
    if (ev.type === "history.broken") s.historyBroken = true;
    if (ev.type === "history.repaired") this.track(this.o.audit.append({ session: s.id, kind: "history_repaired", detail: { cli: s.backend, emptyText: ev.emptyText, images: ev.images } }));
    if (ev.type === "usage") this.auditUsage(s, ev);
  }

  /** The start or end of an `update_steps` call: the list itself is shown (`updateSteps`), so the call is no step of the work and in no history. A failed one is told: it shows no list, and the text before and after it must not run together. */
  private isStepsCall(s: Session, ev: BackendEvent): boolean {
    if (ev.type === "tool.start" && ev.name === STEPS_TOOL) {
      s.toolNames.set(ev.callId, ev.name);
      (s.steps ??= new StepTrack(() => s.cwd)).announce();
    } else if (ev.type !== "tool.end" || s.toolNames.get(ev.callId) !== STEPS_TOOL) return false;
    else {
      s.toolNames.delete(ev.callId);
      s.toolSummaries.delete(ev.callId);
      s.steps?.settle();
      if (!ev.ok) this.emit(s, { type: "tool_end", call_id: ev.callId, name: STEPS_TOOL, ok: false, output: ev.output });
    }
    return true;
  }

  /** The start or end of a `suggest_replies` call: no step of the work and in no history either (T-390). */
  private isRepliesCall(s: Session, ev: BackendEvent): boolean {
    if (ev.type === "tool.start" && ev.name === REPLIES_TOOL) {
      s.toolNames.set(ev.callId, ev.name);
      this.gap(s);
      return true;
    }
    if (ev.type !== "tool.end" || s.toolNames.get(ev.callId) !== REPLIES_TOOL) return false;
    s.toolNames.delete(ev.callId);
    s.toolSummaries.delete(ev.callId);
    return true;
  }

  /** Turn a backend event belongs to: the open one, else (a message that comes between turns) the last an AI got. */
  private turnOf(s: Session): number {
    return s.openTurn ?? Math.min(s.turn, s.ranTurn ?? s.turn);
  }

  /** The conversation part of a backend event, to `chat.jsonl` (runs before `toClient`, which may end the turn). */
  private toChat(s: Session, ev: BackendEvent): void {
    const turn = this.turnOf(s);
    if (ev.type === "ready") {
      if (ev.backendSessionId && ev.backendSessionId !== s.linked) {
        s.linked = ev.backendSessionId;
        this.chat(s, { type: "link", cli: s.backend, session: ev.backendSessionId });
      }
    } else if (ev.type === "tool.start") s.toolSummaries.set(ev.callId, loggedSummary(ev.name, ev.args));
    else if (ev.type === "tool.end") {
      const summary = s.toolSummaries.get(ev.callId) ?? s.toolNames.get(ev.callId) ?? "tool";
      s.toolSummaries.delete(ev.callId);
      const paths = s.edits.get(ev.callId) ?? [];
      this.chat(s, { type: "tool", turn, cli: s.backend, name: s.toolNames.get(ev.callId) ?? summary.split(" ")[0]!, summary, ok: ev.ok, ...(paths.length > 1 || (paths.length && summary.endsWith("…")) ? { paths } : {}) });
    } else if (ev.type === "message" && ev.role === "assistant") {
      const text = assistantText(ev.content);
      if (text) s.lastAnswer = text;
      if (text) this.chat(s, { type: "assistant", turn, cli: s.backend, text, ...(ev.messageId ? { ref: ev.messageId } : {}), ...(ev.notice ? { notice: true as const } : {}) });
    }
  }

  /** Write one `chat.jsonl` record now; a failed write is reported as a trace and never breaks the turn. */
  private async chatNow(s: Session, body: ChatBody): Promise<void> {
    try {
      await this.o.chats.append(s.id, body);
    } catch (e) {
      this.emit(s, { type: "trace", event: "chat_log_error", detail: { record: body.type, message: e instanceof Error ? e.message : String(e) } });
    }
  }

  /** `chatNow` without waiting (records keep call order, behind `chatGate` when set; `settle` waits for them). */
  private chat(s: Session, body: ChatBody): void {
    if (s.chatGate) this.gateChat(s, s.chatGate.then(() => this.chatNow(s, body)));
    else this.track(this.chatNow(s, body));
  }

  /** Records of `s` wait for `p` (and so stay after it); the gate goes once the last write in line is done (T-178). */
  private gateChat(s: Session, p: Promise<void>): void {
    s.chatGate = p;
    this.track(p.then(() => {
      if (s.chatGate === p) s.chatGate = undefined;
    }));
  }

  /** `what`: its name in the log of a slow quit (T-335). */
  private track(p: Promise<unknown>, what = "log writes"): void {
    const q = p.catch(() => {}).finally(() => this.inflight.delete(q));
    this.inflight.set(q, what);
  }

  /** Wait until every log/audit write started so far is on disk. */
  async settle(times?: StopTimes): Promise<void> {
    while (this.inflight.size) await Promise.all([...this.inflight].map(([p, what]) => times?.watch(what, p) ?? p));
  }

  /** Only what Claude's transcript lacks: the chat's Claude session id and quota reports (T-032.6). */
  private async log(s: Session, ev: BackendEvent): Promise<void> {
    try {
      if (ev.type === "ready") await this.o.log.append(s.id, { type: "session.backend", backendSessionId: ev.backendSessionId, cli: s.backend });
      else if (ev.type === "quota") {
        await this.o.log.append(s.id, {
          type: "quota",
          status: ev.status,
          ...(typeof ev.utilization === "number" ? { utilization: ev.utilization } : {}),
          ...(typeof ev.window === "string" ? { window: ev.window } : {}),
          ...(typeof ev.resetsAt === "number" ? { resetsAt: ev.resetsAt } : {}),
        });
      }
    } catch {
      /* logging must not break the turn */
    }
  }

  private toClient(s: Session, ev: BackendEvent): ClientEvent | null {
    switch (ev.type) {
      case "text.delta":
        return { type: "token", text: ev.text };
      case "thinking.delta":
        return { type: "thinking", text: ev.text };
      case "tool.start":
        s.toolNames.set(ev.callId, ev.name);
        s.steps?.toolStart(ev.callId, ev.name, ev.args);
        // No `decide` saw it, and what the AI asked for left this computer (T-334).
        if (ev.name === "web_search" && this.ais.can(s.backend, "searchUnasked")) this.track(this.o.audit.append({ session: s.id, kind: "web_search", tool: ev.name, detail: { cli: s.backend, ...(secretArgs(ev.args).length ? { secret: true } : { query: ev.args.query }), mode: this.modeOf(s), callId: ev.callId } }));
        if (ev.name === "shell" && opensPr(ev.args.command)) s.prCommands.set(ev.callId, ev.args.command);
        if (ev.name === "write" || ev.name === "edit") s.edits.set(ev.callId, toolPaths(ev.args));
        return { type: "tool_start", call_id: ev.callId, name: ev.name, input: withTarget(ev.name, ev.args, s.backend) };
      case "tool.end":
        if (!ev.ok) s.edits.delete(ev.callId);
        s.steps?.toolEnd(ev.callId, ev.ok, ev.background);
        if (ev.untrusted) this.taint(s, s.toolNames.get(ev.callId) || "tool");
        this.linkPr(s, ev.callId, ev.output);
        return { type: "tool_end", call_id: ev.callId, name: s.toolNames.get(ev.callId) ?? "", ok: ev.ok, output: ev.output };
      case "usage":
        return { type: "cost", input_tokens: ev.inputTokens, output_tokens: ev.outputTokens, usd: ev.usd, cache_read_tokens: ev.cacheRead, cache_write_tokens: ev.cacheWrite };
      case "turn.end": {
        // A turn split into a worktree keeps the CLI turn id of its first part (Codex rewind, T-228).
        s.turnRef = s.keepTurnRef ?? ev.ref;
        s.keepTurnRef = undefined;
        // The CLI is idle now; checks and review may still run. Stop must not interrupt it (T-143):
        // the adapter would keep its "interrupted" flag on for the next turn.
        s.sent = false;
        if (s.splitPending) {
          s.splitPending = false;
          // Not after Stop, an error or the quota; the core's own interrupt (6th soft stop) still splits.
          const go = !s.aborted && !s.quotaOut && (ev.stop === "completed" || (ev.stop === "interrupted" && s.splitInterrupted === true));
          if (go) {
            s.keepTurnRef = ev.ref;
            void this.splitAndContinue(s);
            return null;
          }
        }
        // Out of quota (T-103.7): a turn that failed on it ends as `quota` (agy only says `error`); a quota turn
        // runs no checks or review, and the client gets one error for the card. A turn the CLI completed
        // stays completed even if a report hit 100% meanwhile: it did its work.
        const stop = s.quotaOut && ev.stop === "error" ? "quota" : ev.stop;
        // This CLI just ran a turn: installed and logged in after all (T-173).
        if (stop === "completed") this.unready.delete(s.backend);
        // And it has quota again, unless it said otherwise during the turn: agy never reports that it is back (T-347).
        if (stop === "completed" && !s.quotaOut) this.quotaUntil.delete(s.backend);
        if (stop === "quota" && !s.turnError) {
          s.turnError = true;
          const message = `${this.ais.name(s.backend)} usage limit reached`;
          this.emit(s, { type: "error", message, error: { code: "quota_exhausted", retryable: false, detail: message, cli: s.backend } });
        }
        // A Plan turn of a backend without a plan tool: its last answer is the plan (T-103.9).
        if (stop === "completed" && s.mode === "plan" && !s.planSubmitted && s.lastAnswer.trim() && !this.ais.can(s.backend, "planTool")) {
          s.planSubmitted = true;
          this.showPlan(s, s.lastAnswer);
        }
        // A completed turn that edited files is checked first; `done` is sent once checks finish.
        if (stop === "completed" && s.mode !== "ask") {
          void this.afterTurn(s, stop);
          return null;
        }
        // The writer's review fix ended early (Stop, error, max turns): close the review card first.
        if (s.review) {
          void this.closeReview(s)
            .catch(() => {})
            .then(() => this.finishTurn(s, stop));
          return null;
        }
        this.finishTurn(s, stop);
        return null;
      }
      case "error":
        if (ev.code === "quota_exhausted" && s.running) s.quotaOut = true;
        s.turnError = true;
        // The user signs in and retries: that turn needs a CLI process that reads the new login (T-253).
        if (ev.code === "auth_required") s.reopen = true;
        return { type: "error", message: ev.message, error: { code: ev.code, retryable: ev.retryable && !s.quotaOut, detail: ev.message, ...(NAMED_ERRORS.has(ev.code) ? { cli: s.backend } : {}) } };
      case "ready":
        if (!s.model && ev.model) s.model = ev.model;
        return { type: "trace", event: "ready", detail: { model: ev.model, backend_version: ev.backendVersion, auth: ev.auth.source } };
      case "quota":
        if (ev.status === "exhausted" && s.running) s.quotaOut = true;
        this.noteQuota(s.backend, ev);
        return quotaEvent(s.backend, ev);
      case "retrying":
        return ev;
      case "background": // kept by `noteBackground`
      case "context": // kept by `noteContext`
        return null;
      case "compacted":
      case "subagent": {
        const { type, ...detail } = ev;
        return { type: "trace", event: type, detail };
      }
      case "history.repaired":
        return { type: "trace", event: "history_repaired", detail: { empty_text: ev.emptyText, images: ev.images } };
      case "history.broken":
        return null;
      case "mode":
        // A backend may narrow the mode (Claude `EnterPlanMode`), never widen it: Ask and Plan end only
        // through `session.set_mode` (the user). Claude is put back in plan mode (second wall).
        if (ev.mode === s.mode || (s.mode === "ask" && ev.mode === "agent")) return null;
        if (s.mode === "plan" && ev.mode === "agent") {
          this.track(this.o.audit.append({ session: s.id, kind: "mode_ignored", detail: { to: ev.mode, by: "backend", kept: s.mode } }));
          void s.handle.setMode?.("plan")?.catch(() => undefined);
          return null;
        }
        s.mode = ev.mode;
        this.keepModes(s);
        this.track(this.o.audit.append({ session: s.id, kind: "mode", detail: { to: ev.mode, by: "backend" } }));
        return { type: "mode_changed", mode: ev.mode };
      case "message":
        return null;
    }
  }

  private endPhoneText(s: Session): void {
    this.send(s, [], s.phone.end(this.hasPhone(s)));
  }

  private emit(s: Session, ev: ClientEvent): void {
    this.noteWait(s);
    // The phone gets its own, with secrets masked. Followed without one too, or it could come in the middle of a word.
    this.send(s, [ev], s.phone.push(ev, this.hasPhone(s)));
  }

  /** The clock of the step it is on stands still while a card waits for the user; the clients run their own from what they were told last. */
  private noteWait(s: Session): void {
    const steps = s.steps?.waiting(s.pending.size > 0 || s.questions.size > 0 || s.plan !== undefined);
    if (steps && s.running && !s.aborted) this.emit(s, { type: "steps", ...steps, clock: true });
  }

  private hasPhone(s: Session): boolean {
    return [...s.clients].some((c) => c.origin === "remote");
  }

  private send(s: Session, local: ClientEvent[], remote: PhoneEvent[]): void {
    const seq = ++this.eventSeq;
    for (const c of s.clients) {
      try {
        for (const event of c.origin === "remote" ? remote : local) c.notify("session.event", { session_id: s.id, event, seq });
      } catch {
        s.clients.delete(c);
      }
    }
  }

  // ---- chats made and reopened from the phone (T-327.5) ----------------------------------------

  /**
   * Opening, closing and deleting one chat happen one after the other: Studio and the phone may both want it at once.
   * Nothing inside a turn may wait for another turn of the same chat: `open`, `closeSession`, `deleteOne` and `prompt` never do.
   */
  private inTurn<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.turns.get(id) ?? Promise.resolve()).then(fn);
    const end = run.then(
      () => undefined,
      () => undefined,
    );
    this.turns.set(id, end);
    void end.then(() => this.turns.get(id) === end && this.turns.delete(id));
    return run;
  }

  /** For the callers from outside: a call for a chat being opened, closed or deleted comes after that; any other runs at once. */
  whenSettled<T>(params: unknown, fn: () => T | Promise<T>): T | Promise<T> {
    const busy = this.turns.get(String(obj(params).session_id));
    return busy ? busy.then(() => this.whenSettled(params, fn)) : fn();
  }

  /** `ctx` gets the events of `s`; not one that went away while its call waited. */
  private join(s: Session, ctx: CallContext | undefined): void {
    if (ctx && !this.gone.has(ctx)) s.clients.add(ctx);
  }

  /** Studio's page listens on `ctx` (its main process calls `job.list` on every start of the core): it gets the chats the phone opened before. */
  pageIs(ctx: CallContext): void {
    this.page = ctx;
    for (const s of this.sessions.values()) {
      if (!s.opened || s.clients.has(ctx)) continue;
      this.join(s, ctx);
      this.emit(s, { type: "chat_opened", ...s.opened });
    }
  }

  private openedView(s: Session): Omit<OpenedChat, "title"> {
    const { cli, model, effort } = this.shownNext(s);
    const reviewers = s.defaults?.reviewers;
    return {
      workspace: this.localDir(s),
      folder: s.cwd,
      ...(s.worktree ? { worktree: publicWorktree(s.worktree) } : {}),
      cli,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(reviewers?.length ? { reviewers } : {}),
      mode: s.mode,
    };
  }

  private tellPage(s: Session, title: string, records: ChatRecord[] = []): void {
    s.opened = { ...this.openedView(s), title };
    this.join(s, this.page ?? undefined);
    this.emit(s, { type: "chat_opened", ...s.opened, records });
  }

  /** A chat that is not open, as the phone would reopen it; refused when it, or its folder, is gone. */
  private async closedChat(id: string): Promise<ClosedChat> {
    const at = await this.reopenable(id);
    if (!at) throw chatGone();
    const recs = await this.o.log.read(id);
    const start = recs.find((r) => r.body.type === "session.start");
    const kept = lastModes(recs);
    const chat: ChatRecord[] = await this.o.chats.read(id).catch(() => []);
    const last = [...chat].reverse().find((r) => r.type === "user" && !r.undelivered && (r.cli ?? at.cli) === at.cli);
    const pick: TurnPick = last?.type === "user" ? { ...(last.model ? { model: last.model } : {}), ...(last.effort ? { effort: last.effort as Effort } : {}) } : {};
    return {
      cwd: at.cwd,
      mode: toMode(kept?.mode ?? (start?.body.type === "session.start" ? start.body.mode : undefined)),
      permission: phoneMode(kept?.permission),
      next: { cli: at.cli, pick },
      chat,
    };
  }

  /** Folder of a chat that is not open: whoever asks for the phone checks it first. */
  async closedFolder(id: unknown): Promise<string> {
    return (await this.closedChat(String(id))).cwd;
  }

  /** `session.history` of a chat that is not open, for the phone. Starts no AI. `opens_as`: the permission mode a message reopens it in. */
  async closedHistory(id: unknown): Promise<ChatHistory> {
    const cut = await this.cutHere(String(id));
    const { chat, next, permission } = await this.closedChat(String(id));
    const { model, effort } = next.pick;
    return { records: shownRecords(chat, undefined, true), running: false, questions: [], permissions: [], next: { cli: next.cli, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, opens_as: permission, waiting: this.waiting.shown(String(id)), ...cut };
  }

  /** A chat for the phone to write in. One that is not open is reopened, in the modes it was in (Bypass, or not known: Manual) and on the AI and model of its last message. Inside `inTurn`. */
  private async reopenForPhone(id: string, was: ClosedChat, title: string, ctx: CallContext | undefined): Promise<Session> {
    await this.open({ workspace: was.cwd, reopen_session_id: id, backend: was.next.cli, mode: was.mode, permission: was.permission, ...was.next.pick }, ctx, { onlyReopen: true });
    const s = this.get(id);
    s.defaults = { ...reviewOf(this.newChat), cli: was.next.cli, pick: was.next.pick };
    const st = await this.chatState(id);
    this.tellPage(s, st?.title ?? st?.first ?? title, was.chat.filter((r) => HISTORY_TYPES.has(r.type)));
    return s;
  }

  /**
   * A message from the phone; a chat that is not open is reopened with it. `may`: refuses a folder the phone may not use.
   * The same `request_id` is the same message, also after a restart of the core.
   */
  async promptFromPhone(p: { session_id: unknown; text: unknown; images?: unknown; request_id?: unknown; reply_to?: unknown }, ctx: CallContext, may: (folder: string) => Promise<void>): Promise<PhoneSent> {
    const id = String(p.session_id);
    const m = phoneMessage(p);
    const { stops } = this;
    await this.waiting.ready();
    if (this.isLive(id) && !this.turns.has(id)) return this.say(this.get(id), m, ctx, stops);
    return this.inTurn(id, async () => {
      if (this.isLive(id)) return this.say(this.get(id), m, ctx, stops);
      const was = await this.closedChat(id);
      await may(was.cwd);
      const turn = this.waiting.find(id, m.id) ? undefined : takenRequests(was.chat).get(m.id);
      if (turn !== undefined) return { ok: true, turn };
      if (m.replyTo && offerIn(was.chat)?.id !== m.replyTo) throw replyOver(); // not worth opening the chat for
      return this.say(await this.reopenForPhone(id, was, m.text, ctx), m, ctx, stops);
    });
  }

  /**
   * `session.new` (T-327.5): a chat made on the phone, with its first message. Always Auto and Agent, whatever Studio's
   * defaults are; its AI, model and reviewers are those. The same `request_id` is the same chat, also after a restart of
   * the core: its message is sent once. `sent: false`: the chat is there, but its message did not go out. `may`: as for
   * `promptFromPhone`; the chat of an earlier try may be in another folder than `workspace`.
   */
  async newFromPhone(o: { request_id: string; workspace: string; text: string; images?: unknown }, ctx: CallContext, may: (folder: string) => Promise<void>): Promise<{ session_id: string; sent: boolean; error?: unknown }> {
    const m = phoneMessage(o);
    const id = idOf(o.request_id);
    const { stops } = this;
    await this.waiting.ready();
    return this.inTurn(id, async () => {
      const live = this.sessions.get(id);
      const recs = await this.o.log.read(id);
      const there = Boolean(live) || recs.length > 0;
      if (!there && (await this.o.audit.query(id)).some((e) => e.kind === "session.delete")) throw chatGone();
      if (there) {
        const got = (await this.o.chats.read(id)).some((r) => r.type === "user" && !r.undelivered);
        const line = this.waiting.find(id, m.id);
        if (line ? line.held?.why !== "closed" : got || live?.running || live?.starting) {
          if (live) this.join(live, ctx);
          return { session_id: id, sent: true };
        }
      }
      if (!live) {
        if (there) await may((await this.closedChat(id)).cwd);
        const { cli: wanted, pick: picked = {} } = this.newChat;
        const cli = await this.ais.pick(wanted);
        const pick = wanted === undefined || wanted === cli ? picked : {}; // a model belongs to its own AI
        // One whose message never went out may have been put in another mode in Studio meanwhile.
        const kept = lastModes(recs)?.permission;
        await this.open({ workspace: o.workspace, backend: cli, cli, mode: "agent", permission: kept ? phoneMode(kept) : "auto", ...pick, ...(there ? { reopen_session_id: id } : {}) }, ctx, there ? { onlyReopen: true } : { id });
        const s = this.get(id);
        s.defaults = { ...reviewOf(this.newChat), cli, pick };
        this.tellPage(s, promptText(m.text, m.images.length));
      }
      try {
        await this.say(this.get(id), m, ctx, stops);
        return { session_id: id, sent: true };
      } catch (error) {
        return { session_id: id, sent: false, error };
      }
    });
  }

  // ---- messages of the phone that wait (T-327.6) -------------------------------------------------

  /**
   * One message of the phone. It stands in line first, on the disk, and goes out at once when nothing is before it; what goes wrong
   * then is the answer, and the phone keeps the text. `stops`: as it was when the phone called; "stop everything" since then holds it.
   */
  private async say(s: Session, m: PhoneMessage, ctx: CallContext, stops: number): Promise<PhoneSent> {
    this.join(s, ctx);
    s.asked ??= this.chatRecords(s).then(
      (chat) => new Map([...takenRequests(chat)].map(([id, turn]) => [id, Promise.resolve<PhoneSent>({ ok: true, turn })])),
      () => new Map<string, Promise<PhoneSent>>(),
    );
    const asked = await s.asked;
    const before = asked.get(m.id);
    const line = this.waiting.find(s.id, m.id);
    // 5ilence or the chat was closed before it went out, and the phone sends it again: that is the user's word.
    const again = line?.held?.why === "closed" ? line : undefined;
    if (!again && (before || line)) return before ?? { ok: true, turn: s.turn, waiting: true };
    const answer = again ? this.release(s, again) : m.replyTo ? this.click(s, m, ctx, stops) : this.lineUp(s, m, ctx, stops);
    asked.set(m.id, answer);
    answer.catch(() => asked.delete(m.id));
    return answer;
  }

  /** A button under the answer (T-390). It never waits in line: by the time it went out it would answer something else. */
  private async click(s: Session, m: PhoneMessage, ctx: CallContext, stops: number): Promise<PhoneSent> {
    if (this.stops !== stops || this.waiting.next(s.id) || !this.mayGo(s) || this.quitting) throw replyOver();
    const { turn } = await this.prompt({ session_id: s.id, text: m.text, request_id: m.id, reply_to: m.replyTo }, ctx);
    return { ok: true, turn };
  }

  private async lineUp(s: Session, { id, text, images }: PhoneMessage, ctx: CallContext, stops: number): Promise<PhoneSent> {
    if (s.permMode === "bypass") throw inBypass();
    if (this.waiting.of(s.id).length >= WAITING_MAX) throw new RpcFailure(ErrorCodes.InvalidRequest, `${WAITING_MAX} messages wait in this chat already`, { code: "waiting_full" });
    const m = await this.waiting.add(s.id, id, text, images);
    if (this.sessions.get(s.id) !== s) m.held ??= { why: "closed" };
    else if (this.stops !== stops) m.held ??= { why: "stopped" };
    if (this.waiting.next(s.id) === m && this.mayGo(s) && this.activeCount() < this.maxConcurrent) return this.sendOut(s, m, ctx);
    this.tellWaiting(s.id);
    this.pump(); // one that came before it was not on the disk yet
    return { ok: true, turn: s.turn, waiting: true };
  }

  /** A held one may go out again: now, or when its turn comes. */
  private async release(s: Session, m: WaitingMessage): Promise<PhoneSent> {
    delete m.held;
    if (this.waiting.next(s.id) === m && this.mayGo(s) && this.activeCount() < this.maxConcurrent) return this.sendOut(s, m);
    this.tellWaiting(s.id);
    return { ok: true, turn: s.turn, waiting: true };
  }

  /**
   * The message goes to the AI. Its file stays until the AI has it. When it cannot go out this throws, and the message is held in its
   * place; one that never waited (`from`: who just sent it) goes away instead, for the phone still has it and hears why.
   * A chat that got busy meanwhile only keeps it waiting.
   */
  private async sendOut(s: Session, m: WaitingMessage, from?: CallContext): Promise<PhoneSent> {
    s.draining = true;
    const later: PhoneSent = { ok: true, turn: s.turn, waiting: true };
    try {
      if (!from && (await this.o.phoneMayWrite?.()) === false) throw new RpcFailure(ErrorCodes.NotAllowedRemotely, "messages from the phone to chats are off", { code: "chats_off" });
      const images = m.images ? await this.waiting.images(s.id, m.id) : [];
      // Stopped, removed or closed meanwhile. No wait between this and `prompt`, which from its first line on hears of a Stop itself.
      if (this.quitting || m.held || this.waiting.find(s.id, m.id) !== m || this.sessions.get(s.id) !== s) {
        this.tellWaiting(s.id);
        return later;
      }
      this.waiting.take(s.id, m.id); // from here on it cannot be removed any more
      const { turn } = await this.prompt({ session_id: s.id, text: m.text, ...(images.length ? { images } : {}) }, undefined, m);
      // Quitting: nobody knows whether the AI got it, so it is shown again.
      if (!this.quitting) this.track(this.waiting.forget(s.id, m.id));
      return { ok: true, turn };
    } catch (e) {
      const code = codeOf(e);
      if (from && code !== "chat_busy" && !this.gone.has(from)) {
        this.waiting.take(s.id, m.id);
        this.track(this.waiting.forget(s.id, m.id));
        throw e;
      }
      if (!this.deleted.has(s.id)) {
        if (code !== "chat_busy") m.held = code === "chats_off" ? { why: "off" } : { why: "failed", ...(code ? { code } : {}) };
        this.waiting.put(s.id, m);
      }
      this.tellWaiting(s.id);
      if (code === "chat_busy") return later;
      throw e;
    } finally {
      s.draining = false;
      queueMicrotask(() => this.pump());
    }
  }

  /** `session.waiting_send`: one that was held goes out now, or when its turn comes. `false`: it is gone. `may`: as for `promptFromPhone`; Studio has none. */
  async sendWaiting(params: unknown, ctx: CallContext, may: (folder: string) => Promise<void> = () => Promise.resolve()): Promise<{ ok: boolean }> {
    const p = obj(params);
    const [chat, id] = [String(p.session_id), String(p.id)];
    await this.waiting.ready();
    return this.inTurn(chat, async () => {
      if (!this.waiting.find(chat, id)) return { ok: false };
      let s = this.sessions.get(chat);
      if (!s) {
        const was = await this.closedChat(chat);
        await may(was.cwd);
        s = await this.reopenForPhone(chat, was, "", ctx);
      }
      const m = this.waiting.find(chat, id); // removed while the chat was opened
      if (!m) return { ok: false };
      await this.release(s, m);
      return { ok: true };
    });
  }

  /** `session.waiting_remove`. `false`: it went out already, or is gone. */
  async removeWaiting(params: unknown): Promise<{ ok: boolean }> {
    const p = obj(params);
    const [chat, id] = [String(p.session_id), String(p.id)];
    await this.waiting.ready();
    if (!this.waiting.take(chat, id)) return { ok: false };
    await this.waiting.forget(chat, id);
    this.tellWaiting(chat);
    return { ok: true };
  }

  /** The phone may not write any more, or is another one: what it sent before does not go out by itself. */
  async phoneIsOut(): Promise<void> {
    await this.waiting.ready();
    for (const id of this.waiting.ids()) if (this.waiting.hold(id, "off")) this.tellWaiting(id);
  }

  /** A turn failed or a plan waits: what is behind it stays. Not after Stop, which held what was there; the rest was sent since then. */
  private holdWaiting(s: Session, why: HeldWhy): void {
    if (!s.aborted && this.waiting.hold(s.id, why)) this.tellWaiting(s.id);
  }

  /** A chat that is not open has no clients: Studio's page is told all the same. */
  private tellWaiting(id: string): void {
    const event: ClientEvent = { type: "waiting", messages: this.waiting.shown(id) };
    for (const m of this.waiting.of(id)) m.told = true;
    const s = this.sessions.get(id);
    if (s) return this.emit(s, event);
    try {
      this.page?.notify("session.event", { session_id: id, event, seq: ++this.eventSeq });
    } catch {
      /* gone */
    }
  }

  /**
   * "Stop everything", the part of the chats: every turn that runs or is in line ends, and no message of the phone that waits goes
   * out. `failed`: chats that still run after `patience`. `held`: messages that would have gone out.
   */
  async stopAll(patience: number): Promise<{ stopped: number; failed: string[]; held: number }> {
    this.stops++;
    await this.waiting.ready();
    let held = 0;
    for (const id of this.waiting.ids()) {
      const n = this.waiting.hold(id, "stopped");
      if (n) this.tellWaiting(id);
      held += n;
    }
    // Those in line first and all in one go: one that stops makes room for the next.
    const on = [...this.sessions.values()].filter((s) => s.running || s.starting || s.queued).sort((a, b) => Number(b.queued) - Number(a.queued));
    for (const s of on) void this.abort({ session_id: s.id }).catch(() => undefined);
    // `aborted` is over when the user sent something new since.
    const still = () => on.filter((s) => this.sessions.get(s.id) === s && (s.running || s.starting) && s.aborted);
    for (const until = Date.now() + patience; still().length && Date.now() < until; ) await new Promise((r) => setTimeout(r, 50));
    const failed = still().map((s) => s.id);
    return { stopped: on.length - failed.length, failed, held };
  }

  // ---- helpers -----------------------------------------------------------------------------

  /** Working folder of a live chat (its worktree when split off); throws for unknown ids. */
  cwdOf(id: unknown): string {
    return this.get(id).cwd;
  }

  /** The chat is open in this core (not only on disk). */
  isLive(id: unknown): boolean {
    return typeof id === "string" && this.sessions.has(id);
  }

  /** A client went away (T-014): stop sending it events of any chat. */
  detach(ctx: CallContext): void {
    this.gone.add(ctx);
    if (this.page === ctx) this.page = null;
    for (const s of this.sessions.values()) s.clients.delete(ctx);
  }

  /** Permission mode a decision uses: a remote turn never runs in Bypass (T-014), it falls back to Auto. */
  private modeOf(s: Session): PermMode {
    return s.remoteTurn && s.permMode === "bypass" ? "auto" : s.permMode;
  }

  private rulesFor(project: string, cwd: string, local: string = cwd): Promise<RuleSet> {
    return loadRules(this.o.home, project, cwd, this.o.claudeDir ?? defaultClaudeDir(), local);
  }

  /**
   * Where a chat's own approvals live (T-228.2): `.claude/settings.local.json` rules and "Always allow", and
   * `verify.yaml` approvals. A worktree chat uses its main checkout's (the same folder below the repo top):
   * those files are gitignored, so the worktree has none and the user's deny rules would not apply there.
   */
  private localDir(s: Pick<Session, "cwd" | "worktree">): string {
    if (!s.worktree) return s.cwd;
    const rel = path.relative(s.worktree.path, s.cwd);
    return rel.startsWith("..") || path.isAbsolute(rel) ? s.cwd : path.join(s.worktree.root, rel);
  }

  private get(id: unknown): Session {
    const s = typeof id === "string" ? this.sessions.get(id) : undefined;
    if (!s) throw new RpcFailure(ErrorCodes.InvalidParams, `unknown session: ${String(id)}`);
    return s;
  }

  private async closeSession(s: Session, reason: string): Promise<void> {
    const qi = this.queue.findIndex((q) => q.s === s);
    if (qi >= 0) this.queue.splice(qi, 1);
    this.denyPending(s);
    this.sessions.delete(s.id);
    if (this.waiting.hold(s.id, "closed")) this.tellWaiting(s.id);
    s.compacting?.end(new Error("the chat was closed"));
    for (const c of s.children) void c.close().catch(() => {});
    s.children.clear();
    void this.browser.close(s.id).catch(() => undefined);
    try {
      await s.handle?.close();
    } finally {
      await this.settle();
      await this.o.log.append(s.id, { type: "session.end", reason });
      await this.o.onClosed?.(s.id); // a command still running there would hold the folder of a worktree that goes next
      this.pump(); // its slot is free
    }
  }
}

/** RPC shape of the personal layer (no profile text: it may be long and is the user's own file). */
export type PersonalSummary = Personal;

function personalSummary(p: Personal): PersonalSummary {
  return { home: p.home, profile: p.profile, ...(p.projectName ? { projectName: p.projectName } : {}), skills: p.skills, cli: p.cli, warnings: p.warnings };
}

type DecisionBy = "policy" | "user" | "remembered" | "unattended";

/** What clients see of a worktree (no internal sha / root needed for display). */
export type PublicWorktree = { path: string; branch: string; base: string; reason: WorktreeReason };
/** A deleted chat's worktree that was kept (T-146): `failed` = git could not remove it. */
export type KeptWorktree = { session_id: string; path: string; branch: string; reason: KeepReason | "failed" };

function publicWorktree(w: WorktreeInfo): PublicWorktree {
  return { path: w.path, branch: w.branch, base: w.base, reason: w.reason };
}

function clampLimit(n: number): number {
  return Number.isFinite(n) ? Math.min(4, Math.max(1, Math.floor(n))) : 2;
}

function samePath(a: string, b: string): boolean {
  const n = (x: string) => path.resolve(x).toLowerCase();
  return n(a) === n(b);
}

/** Questions from a backend call, keeping only well-formed ones (text + at least one labelled option). */
export function toQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  const out: Question[] = [];
  for (const q of raw) {
    if (!q || typeof q !== "object") continue;
    const r = q as Record<string, unknown>;
    if (typeof r.question !== "string" || !r.question.trim() || !Array.isArray(r.options)) continue;
    const options = r.options
      .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && typeof (o as Record<string, unknown>).label === "string")
      .map((o) => ({ label: String(o.label), description: typeof o.description === "string" ? o.description : "", ...(o.recommended === true ? { recommended: true as const } : {}) }));
    if (!options.length) continue;
    out.push({ question: r.question, header: typeof r.header === "string" ? r.header : "", options, multiSelect: r.multiSelect === true });
  }
  return out;
}

/** `session.permission` params -> answer. Legacy `{allow, scope|remember}` still works. */
function toAnswer(p: Record<string, unknown>): PermAnswer {
  const d = p.decision;
  if (d === "allow_once" || d === "allow_always" || d === "deny" || d === "deny_always") return d;
  if (p.allow !== true) return "deny";
  return p.scope === "workspace" || p.scope === "session" || p.remember === true ? "allow_always" : "allow_once";
}

/** The answer to a message of the phone. `waiting`: it is in line, and goes out by itself. */
export type PhoneSent = { ok: true; turn: number; waiting?: true };

type Created = { session_id: string; folder: string; personal: PersonalSummary; worktree: PublicWorktree | null; reopened?: boolean; shared_with_running?: boolean; ai_lost?: string };

/** One chat of `session.sync` (T-381). `opened`: only of one the client did not name. */
export interface SyncedChat {
  session_id: string;
  records: ChatRecord[];
  running: boolean;
  opened?: OpenedChat & { archived: boolean };
}

/** What Studio needs to list a chat the phone opened. `workspace`: the user's folder, `folder`: where the chat works. */
export interface OpenedChat {
  workspace: string;
  folder: string;
  worktree?: PublicWorktree;
  cli: string;
  model?: string;
  effort?: string;
  reviewers?: Reviewer[];
  /** Its name, else its first message. */
  title: string;
  mode: Mode;
}

/** The answer of `session.history`. */
export interface ChatHistory {
  records: ChatRecord[];
  running: boolean;
  questions: Array<{ request_id: string; questions: Question[] }>;
  permissions: PermissionEvent[];
  next: NextTurn;
  /** Messages of the phone that did not go out yet (T-327.6). */
  waiting: ShownWaiting[];
  /** The chat is not open: the permission mode a message from the phone reopens it in. */
  opens_as?: PermMode;
  /** What the AI works through in the turn that runs (T-348). */
  steps?: StepsView;
  /** Its last turn was cut off when 5ilence went away (T-359). */
  cut?: true;
}

/** Longest diff of a file the phone gets, and the largest file one is made of. */

interface ClosedChat {
  cwd: string;
  mode: Mode;
  permission: PermMode;
  next: { cli: string; pick: TurnPick };
  chat: ChatRecord[];
}

const chatGone = () => new RpcFailure(ErrorCodes.InvalidRequest, "this chat, or its folder, is not there any more", { code: "chat_gone" });
/** The mode the phone reopens a chat in: never Bypass, and the strictest when nobody wrote it down (`normalizeMode` would say Auto). */
const phoneMode = (kept: string | undefined): PermMode => PERM_MODES.find((m) => m === kept && m !== "bypass") ?? "manual";
const reviewOf = ({ autoReview, reviewers }: TurnDefaults): TurnDefaults => ({ ...(autoReview ? { autoReview } : {}), ...(reviewers ? { reviewers } : {}) });
/** A chat's id from the phone's `request_id`, in the form of the others. */
function idOf(request: string): string {
  const h = createHash("sha256").update(`phone chat ${request}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const inBypass = () => new RpcFailure(ErrorCodes.NotAllowedRemotely, "this chat is in Bypass permissions mode: remote clients cannot send it prompts", { code: "chat_bypass" });
const codeOf = (e: unknown): string | undefined => {
  if (!(e instanceof RpcFailure)) return undefined;
  const code = e.code === REPO_CONFIG_REVIEW ? "config_unapproved" : (e.data as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : undefined;
};

/** `request_id`s of the messages an AI surely got, with their turns: it answered, or the turn came to an end that is no error. */
function takenRequests(chat: ChatRecord[]): Map<string, number> {
  const took = new Set(chat.flatMap((r) => (r.type === "assistant" || r.type === "tool" || (r.type === "turn_end" && r.stop !== "error" && !r.backfilled) ? [r.turn] : [])));
  return new Map(chat.flatMap((r) => (r.type === "user" && r.request && !r.undelivered && took.has(r.turn) ? [[r.request, r.turn] as const] : [])));
}

/** The last records for a client that draws the chat. A message no AI got is not shown: the phone that sent it keeps the text in its box (T-269). */
/** `phone`: also the files each turn changed (T-327.7), of which it gets the first `PHONE_FILES`. */
function shownRecords(chat: ChatRecord[], max?: unknown, phone = false): ChatRecord[] {
  const limit = typeof max === "number" && max >= 1 ? Math.min(Math.floor(max), HISTORY_MAX_RECORDS) : HISTORY_DEFAULT_RECORDS;
  const unsent = new Set(chat.flatMap((r) => (r.type === "user" && r.undelivered ? [r.turn] : [])));
  const all = chat.filter((r) => (HISTORY_TYPES.has(r.type) || (phone && r.type === "turn_files")) && !("turn" in r && unsent.has(r.turn)));
  const records: ChatRecord[] = [];
  let bytes = 0;
  for (let i = all.length - 1; i >= 0 && records.length < limit; i--) {
    const r = all[i]!;
    bytes += JSON.stringify(r.type === "turn_files" ? r.files.slice(0, PHONE_FILES) : r).length;
    if (bytes > HISTORY_MAX_CHARS && records.length) break;
    records.push(all[i]!);
  }
  return records.reverse();
}

/** What the phone sent, checked before anything is opened for it. */
/** A message of the phone; `replyTo`: a button under an answer, not typed (T-390). */
type PhoneMessage = { id: string; text: string; images: string[]; replyTo?: string };

/** The button stood under an answer that is no longer the last one. The code is in the message too: Studio's page gets nothing else. */
const replyOver = (why = "this answer is no longer the last one of the chat") => new RpcFailure(ErrorCodes.InvalidRequest, `reply_over: ${why}`, { code: "reply_over" });

function phoneMessage(p: { text: unknown; images?: unknown; request_id?: unknown; reply_to?: unknown }): PhoneMessage {
  const text = typeof p.text === "string" ? p.text : "";
  parseImages(p.images); // throws when one is none
  const images = Array.isArray(p.images) ? (p.images as string[]).slice(0, 4) : [];
  if (!text.trim() && !images.length) throw new RpcFailure(ErrorCodes.InvalidParams, "text is required");
  return { id: typeof p.request_id === "string" && REQUEST_ID.test(p.request_id) ? p.request_id : randomUUID(), text, images, ...(typeof p.reply_to === "string" && p.reply_to ? { replyTo: p.reply_to } : {}) };
}

function reviewNeeded(review: RepoReview): RpcFailure {
  return new RpcFailure(REPO_CONFIG_REVIEW, review.unknown ? `${review.ai} was not allowed to work in ${review.workspace} yet, or files it may take its configuration from changed` : `the repo config of ${review.workspace} runs commands outside tool calls and needs review`, { review });
}


/** Text blocks of an assistant message (Claude content blocks, or a plain string). */
/** `data:image/<png|jpeg|gif|webp>;base64,...` URLs (max 4) → backend images. */
export function parseImages(v: unknown): Array<{ mediaType: string; data: string }> {
  if (!Array.isArray(v)) return [];
  const out: Array<{ mediaType: string; data: string }> = [];
  for (const u of v.slice(0, 4)) {
    const m = typeof u === "string" ? u.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/) : null;
    if (!m) throw new RpcFailure(ErrorCodes.InvalidParams, "images must be base64 data URLs (png, jpeg, gif, webp)");
    if (m[2]!.length > Math.ceil((5 * 1024 * 1024 * 4) / 3)) throw new RpcFailure(ErrorCodes.InvalidParams, "image larger than 5 MB");
    out.push({ mediaType: m[1]!, data: m[2]! });
  }
  return out;
}
