
/** Copy of `packages/protocol` PermissionRisk (docs/security/permissions.md). */
export type RiskTier = "auto" | "logged" | "ask" | "block";
/** Copy of `packages/protocol` PermissionRule (T-297): the rule that asks. `text` may come from the repo: plain text only. */
export type PermissionRule = {
  text: string;
  behavior: "ask" | "deny";
  source: "user" | "project" | "repo" | "claude-user" | "claude-local";
  unsure?: true;
};
export type PermissionRisk = {
  tier: RiskTier;
  reasons: { code: string; title: string; detail: string }[];
  /** What "remember" stores, e.g. `npm install *`; absent = cannot be remembered. */
  pattern?: string;
  /** Below: TS core permission modes only (protocol 0.1.20). */
  level?: RiskLevel;
  codes?: string[];
  segments?: { text: string; level: RiskLevel; codes: string[] }[];
  impact?: { network: boolean; outside_workspace: boolean; deletes: boolean; admin: boolean; undoable: boolean };
  source?: "agent" | "subagent" | "verify" | "hook";
  tainted?: boolean;
  mode?: string;
  /** Rule "Always allow" saves; absent for red calls and when a `rule` asks. */
  allow_rule?: string;
  /** "Always allow" is kept with the shared MCP server, in no rules file. */
  shared_mcp?: true;
  deny_rule?: string;
  rule?: PermissionRule;
  /** Where the arguments hold what looks like a key (T-379.2); `arg` is the AI's text. */
  secret_args?: { arg: string; kind: string }[];
  /** Bypass: seconds before the card refuses on its own. */
  countdown_s?: number;
};
/** One check of a `verify` event. `skipped` = not run (refused). */
export type VerifyCheck = { command: string; ok: boolean; skipped?: string; exit_code?: number | null; ms: number; output: string };
/** Display level on the core's permission card: none, yellow, red, refused outright. */
export type RiskLevel = "safe" | "caution" | "danger" | "hard_block";
/** Answer on the core's permission card (`session.permission.decision`). */
export type PermAnswer = "allow_once" | "allow_always" | "deny" | "deny_always";

/** Copy of `FileBlockedBy` (`packages/protocol`, T-218): why a file write was refused. */
export type FileBlockedBy = "policy" | "rule" | "user" | "changed";

/** File change a write/edit would make (TS core permission card). */
export type FilePreview = { path: string; before: string; after: string };

/** One question of a `question` event (protocol 0.1.22), shape of Claude's `AskUserQuestion`. */
export type Question = { question: string; header: string; options: Array<{ label: string; description: string; recommended?: true }>; multiSelect: boolean };

/** A line of the core's chat log, what Studio reads of it. */
export type ChatRecordLite = { type: string; ts?: string; text?: string; images?: number; image_from?: number; auto?: true; stop?: string; notice?: true; replies?: ReplyOffer };

/** Short replies the AI offers under its last answer (`packages/protocol`, T-390). A click sends one of `items` with `reply_to: id`. */
export type ReplyOffer = { id: string; items: string[] };

/** Copy of a chat of `SessionSyncResult` (`packages/protocol`, 0.1.61, T-381). */
export type SyncedChat = { session_id: string; records: ChatRecordLite[]; running: boolean; opened?: OpenedChat & { archived: boolean } };

/** A chat the phone opened (T-327.5, `packages/protocol`). `records`: what it held before; missing = ask `session.history`. */
export type OpenedChat = {
  workspace: string;
  folder: string;
  worktree?: { path: string; branch: string; base: string; reason: "forced" | "write" | "other_running" | "dirty" };
  cli: string;
  model?: string;
  effort?: string;
  reviewers?: ReviewerPick[];
  title: string;
  mode: string;
  records?: ChatRecordLite[];
};

/** What the core measured of a step (0.1.65, T-396; copy of `@silence/protocol`). `since`: it runs on from there. The phone gets the times only. */
export type StepWork = { ms: number; since?: number; files?: string[]; commands?: Array<{ text: string; ok?: boolean }> };
/** `work`: per step, null = the AI was never in it; missing in a chat saved before. */
export type StepsView = { steps: string[]; current: number; intro?: string; work?: Array<StepWork | null> };
export type SessionEvent =
  | { type: "token"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_start"; call_id: string; name: string; input: unknown }
  | { type: "tool_end"; call_id: string; name: string; ok: boolean; output: string }
  /** `edit_path`: the file of a write/edit card, with or without a preview (T-276, see `packages/protocol`). */
  | { type: "permission"; request_id: string; name: string; input: unknown; reason: string; risk?: PermissionRisk; preview?: FilePreview; edit_path?: string }
  | { type: "plan"; markdown: string }
  /** 0.1.46 (T-348): the steps the AI works through, the whole list; `current` = index of the one it is on, `steps.length` = all done. */
  | ({ type: "steps"; clock?: true } & StepsView)
  /** TS core (0.1.22): the agent asks the user; answer with `session.answer`. */
  | { type: "question"; request_id: string; questions: Question[] }
  /** A question was answered or skipped by some client: close that card (T-015). */
  | { type: "question_resolved"; request_id: string }
  /** A permission card ended without an answer (countdown, Stop, turn ended): close it (T-193). */
  | { type: "permission_expired"; request_id: string }
  /** A write/edit of `path` (absolute) was refused: hard block, deny rule or the user's Deny (T-218). */
  | { type: "file_blocked"; path: string; reason: string; by: FileBlockedBy }
  /** The phone sent this turn's message (T-015); `images` = count. */
  | { type: "user_prompt"; text: string; images?: number; image_from?: number; request?: string; auto?: true }
  | { type: "limit_wait"; wait: LimitWait | null }
  /** The phone picked this AI for the chat (T-415.5). */
  | { type: "phone_pick"; cli: string; request: string }
  /** The images of the message just sent got other numbers than it showed (T-372.16). */
  | { type: "images_numbered"; text: string; image_from: number }
  /** The phone's messages of this chat that did not go out yet, all of them (T-327.6). */
  | { type: "waiting"; messages: WaitingMessage[] }
  /** The phone made or reopened this chat (T-327.5). */
  | ({ type: "chat_opened" } & OpenedChat)
  /** The chat moved into its own worktree mid-turn, when the AI first changed something (T-228). */
  | { type: "worktree_split"; folder: string; worktree: { path: string; branch: string; base: string; reason: "forced" | "write" | "other_running" | "dirty" } }
  /** TS core (0.1.22): the backend switched the work mode itself (Claude `EnterPlanMode`). */
  | { type: "mode_changed"; mode: string }
  /** Claude tries its API again (0.1.33, T-306); `null` = that is over. */
  | { type: "retrying"; retry: { why: "network" | "overloaded"; attempt: number } | null }
  /** The core writes the edit before it sends this, so `applied` is always true (T-034). */
  /** What the AI runs in the background changed (T-351.3), always all of it; also between turns. */
  | { type: "background"; background: ChatBackground }
  /** The AIs that work for the chat's AI changed (T-372.7), always all of them; `ended`: the one that just went. */
  | { type: "children"; children: ChildAi[]; ended?: ChildAiEnd }
  | { type: "child_event"; id: string; event: ChildAiEvent }
  | { type: "diff"; path: string; before: string; after: string; applied?: boolean }
  | { type: "trace"; event: string; detail: unknown }
  /** `slot` on Auto (`frontier|strong|small`); `escalated` when Auto moved up on trouble. */
  | { type: "route"; task_class: string; model_id: string; reason: string; slot?: string; escalated?: boolean }
  /** `baseline_usd`: same tokens on the source's strongest model ("all Opus"). */
  | { type: "cost"; input_tokens: number; output_tokens: number; usd: number; slot?: string; baseline_usd?: number; cache_read_tokens?: number; cache_write_tokens?: number }
  /** `run_id` (0.1.64): output of a command run from a card, `tail` its last lines; else of the chat's shell. */
  | { type: "terminal"; data: string; run_id?: string; tail?: string[] }
  | { type: "terminal_exit"; run_id: string; code: number; ms: number; stopped?: true }
  /** Background process (`proc_start`): started, new localhost URL, or ended. `status`: running | stopped | exited <code>. */
  | { type: "proc"; id: string; command: string; status: string; urls: string[] }
  /** Agent's headless browser: address, title, small JPEG frame, totals of console errors / failed requests. Empty `url` = closed. */
  | { type: "browser"; url: string; title: string; frame?: string; errors: number; failed: number }
  /** `replies` (0.1.63, T-390): buttons under the answer. */
  | { type: "done"; stop: string; replies?: ReplyOffer }
  /** TS core: a CLI's quota report (T-103.7; copy of `@silence/protocol`). `resets_at` in ms. */
  | { type: "quota"; cli: string; status: "ok" | "warning" | "exhausted"; resets_at?: number; utilization?: number; window?: string }
  /** TS core: checks after a turn (protocol 0.1.21). `final` = no fix round follows. */
  | { type: "verify"; ok: boolean; round: number; final: boolean; source: "user" | "repo"; changed: number; checks: VerifyCheck[] }
  /** TS core: automatic review of the turn (T-103.8, T-133; copy of `@silence/protocol`). `reviewer`/`cross`/`fallback`: reviews before T-133. */
  | { type: "review"; id: string; phase: "running" | "fixing" | "done" | "skipped" | "failed"; reviewers?: ReviewerState[]; reviewer?: string; cross?: boolean; fallback?: string; reason?: string; findings?: ReviewItem[]; raw?: string; refused?: true }
  | { type: "error"; message: string; error?: ErrorInfo };

/** A reviewer's finding and what the writer did with it (copy of `@silence/protocol` `ReviewItem`). */
export type ReviewItem = {
  n: number;
  level: "bug" | "risk";
  file: string;
  line?: number;
  scenario: string;
  confidence?: string;
  test?: { file: string; code: string; command: string };
  decision?: "accepted" | "rejected" | "unknown";
  reason?: string;
  test_result?: "red" | "green" | "none";
  tampered?: boolean;
  /** AI and model that found it (T-133); missing on older reviews. */
  by?: { cli: string; model: string };
};

/** Who does handed-over work (copy of `@silence/protocol` `RoleId`, `RolePick`, `RoleListResult`, T-413). */
export type RoleId = "review" | "research";
export type RolePick = { cli: CliId; model?: string; effort?: "low" | "medium" | "high" | "xhigh" | "max"; auto?: boolean };
export type RoleListResult = { roles: Partial<Record<RoleId, RolePick>>; broken?: true };

/** One reviewer's part of a review (copy of `@silence/protocol` `ReviewerState`, T-133). */
export type ReviewerState = { cli: string; model: string; phase: "running" | "done" | "skipped" | "failed"; reason?: string; findings?: number; raw?: string };

/** A reviewer the chat picked (copy of `@silence/protocol` `ReviewerPick`, T-133). */
export type ReviewerPick = { cli: CliId; model: string; effort?: "auto" | "low" | "medium" | "high" | "xhigh" | "max" };

/** `review.stats` (copy of `@silence/protocol` `ReviewStats`). */
export type ReviewStats = {
  reviews: number;
  failed: number;
  findings: number;
  accepted: number;
  rejected: number;
  tampered: number;
  marked_right: number;
  marked_wrong: number;
  by_direction: Record<string, { reviews: number; findings: number; accepted: number; marked_wrong: number }>;
};

/** Codes the core sends: the adapter's `BackendErrorCode` (`backends/types.ts`) plus the session's own. */
export type ErrorCode =
  | "auth_required"
  | "verify_required"
  | "quota_exhausted"
  | "rate_limited"
  | "overloaded"
  | "network"
  | "api_error"
  | "backend_crashed"
  | "backend_not_found"
  | "unsupported"
  | "internal"
  | "worktree_split_failed";

/** Lỗi lượt lõi gửi. `detail` là nguyên message của CLI (chưa lọc secret, `docs/frontend/chat.md` → Lỗi trong lượt). */
export type ErrorInfo = {
  code: ErrorCode | string;
  retryable: boolean;
  detail: string;
  /** The AI it is about: set on `quota_exhausted` (T-103.7), `auth_required`, `rate_limited`, `overloaded`, `backend_not_found` (T-253), `network` (T-305), `api_error` (T-307), `verify_required` (T-417). */
  cli?: string;
  /** Of `verify_required`: whose login the AI ran on. `saved`: an account added in Settings, not the one of the terminal. */
  account?: { email?: string; saved?: true };
};


/** Copy of `ContextRow` in packages/protocol, which says what each field means. */
export type ContextRow = {
  id: string;
  kind: "used" | "buffer" | "free" | "deferred";
  tokens: number;
  approx?: true;
  items?: Array<{ name: string; tokens: number }>;
};
/** Copy of `ContextUsage` in packages/protocol: one AI of the chat; `session.context` gives `{ ais }`. */
export type ContextUsage = {
  cli: string;
  current: boolean;
  turn: number;
  used: number;
  window: number;
  model: string;
  measured: boolean;
  rows: ContextRow[];
  can_compact?: false;
  cache?: CacheState;
};
/** Copy of `CacheState` in packages/protocol (0.1.70, T-387), which says what each field means. */
export type CacheState = { at: number; ttl_ms?: number; read: number; total: number; model: string; ran?: string; lost?: "account" };

/** The AI that takes a turn (`session.prompt` `cli`, T-103.5; copy of `@silence/protocol` `CliId`): one of `ai.list`, or one that is gone. */
export type CliId = string;
/** The AIs with saved accounts and away jobs (copy of `@silence/protocol` `BuiltInCli`). */
export type BuiltInCli = "claude" | "codex" | "agy";
/** Copies of `AiInfo` and `AiFeatures` (0.1.55, T-367.2): answer of `ai.list`, event `ai.changed`. Read them through `ais.ts`. */
export type AiInfo = { id: CliId; name: string; installed: boolean; features: AiFeatures; needsVerify?: true; signedOut?: true };
export type AiFeatures = { images?: true; model?: true };
/** Copies of `AddedAi`, `AiCheck`, `AiChecking` and `AiErrorCode` (0.1.62, T-367.8): Settings → AIs. What each field means is said there. */
export type AddedAi = { id: CliId; name: string; command: string; args: string[]; usable: boolean; checking?: true; again?: string; mode?: string; check?: AiCheck };
export type AiCheck = {
  result: "ok" | "reads" | "unsafe" | "unknown";
  at: string;
  version: string;
  accepted?: true;
  unsafe?: Array<"edit" | "shell" | "fetch">;
  why?: "login" | "quota" | "timeout" | "not_tried" | "differs" | "not_found" | "failed";
  detail?: string;
  noFetch?: true;
  unreadable?: true;
};
export type AiChecking = { id: CliId; mode?: string; step: "edit" | "shell" | "fetch" | "docs" | "web_tool" | "curl" | "read" | "run" };
export type AiErrorCode = "invalid" | "name_taken" | "package_tool" | "shell" | "relative" | "script" | "not_found" | "secret" | "not_there" | "busy" | "stale" | "stopped" | "not_checked" | "locked";

export type ModelInfo = {
  id: string;
  label?: string;
  api_model?: string;
  tier: string;
  context_window: number;
  tools: boolean;
  vision: boolean;
  /** Effort levels the model accepts; empty = no effort control. */
  efforts?: string[];
  /** Level marked "Recommended". */
  default_effort?: string;
  /** Provider id the picker groups by. */
  provider?: string;
  provider_label?: string;
  provider_kind?: "openai_compat" | "claude_api" | "claude_cli" | "cli";
  /** The AI's own default model (Codex / agy, T-132). */
  is_default?: boolean;
  available?: boolean;
  unavailable_reason?: string;
};


/** Copy of `PrInfo` (`packages/protocol`, 0.1.47, T-101): a PR a chat opened, from `pr.list` / `pr.changed`. */
export type PrInfo = {
  url: string;
  repo: string;
  number: number;
  title: string;
  state: "open" | "merged" | "closed";
  draft: boolean;
  conflict: boolean;
  checks: "pass" | "fail" | "pending" | "none";
  failed_checks?: string[];
  additions: number;
  deletions: number;
  sessions: string[];
  linked_at: number;
  checked_at?: number;
  error?: "gh_missing" | "gh_failed";
};
/** Copy of a chat of `CutOffResult` (`packages/protocol`, 0.1.50, T-359): answer of `session.cut_off`. */
export type CutOffChat = { session_id: string; at: string; cli: CliId; text: string; answers: string[] };
/** Copies of `packages/protocol` (0.1.63, T-372.4): answers of `session.changes` and `session.changed_file`. */
export type ChatChangedFile = { path: string; change: "added" | "modified" | "deleted"; by: "tool" | "other"; added?: number; removed?: number; kind?: "symlink" | "mode"; kept?: "mixed" | "part" | "gone" };
export type ChatChanges = { root?: string; files: ChatChangedFile[]; cut?: true; no_git?: true };
export type ChangedFileResult = { before: string; after: string } | { binary: true } | { too_big: true } | { gone: true };
/** Copy of `SessionOverview` and its parts (`packages/protocol`, 0.1.49, T-351.2): answer of `session.overview`. */
export type ChatEnvironment = { folder: string; name: string; branch?: string; commit?: string; worktree?: true };
export type ChatOutput = { path: string; view?: true };
export type ChatConnector = { name: string; status: "connected" | "connecting" | "needs_auth" | "failed"; /** Of the user's shared servers: reached only for a call, so never "connected". */ shared?: true };
export type SessionOverview = { environment: ChatEnvironment | null; outputs: { files: ChatOutput[]; cut?: true }; connectors: ChatConnector[]; background?: ChatBackground };
/** 0.1.51 (T-351.3): also the event `background`. */
export type ChatBackground = { running: BackgroundTask[]; finished: number; failed: number; stopped: number };
export type BackgroundTask = { id: string; kind: "command" | "agent" | "other"; title: string; command?: string; since: number };
/** Copy of `ChildAi` and its parts (`packages/protocol`, 0.1.68, T-372.7): an AI that works for the chat's AI. */
export type ChildAi = { id: string; cli: string; goal: string; since: number };
export type ChildAiEnd = { id: string; how: "finished" | "stopped" | "failed"; why?: string };
export type ChildAiEvent = Extract<SessionEvent, { type: "token" | "thinking" | "tool_start" | "tool_end" }>;
/** Copy of `PrAttachResult` (`packages/protocol`, 0.1.27, T-194): answer of `pr.attach`. */
export type PrAttachReason = "invalid_url" | "no_folder" | "no_repo" | "other_repo" | "not_found" | "gh_missing" | "gh_failed";
export type PrAttachResult = { ok: true; pr: PrInfo; already?: true } | { ok: false; reason: PrAttachReason; repos?: string[] };
/** Copies of the saved-account types (`packages/protocol`, T-227): `accounts.list` and the `accounts.login` event. */
export type AccountView = { id: string; label: string; email?: string; active: boolean; broken?: boolean };
export type CliAccounts = {
  cli: BuiltInCli;
  supported: boolean;
  reason?: string;
  accounts: AccountView[];
  unsaved?: { email?: string };
  /** The CLI can also use the login it shares with the terminal (`accounts.switch` with id "shared"). `same` (0.1.88): the account of `accounts` that is the same one. */
  shared?: { active: boolean; email?: string; signedOut?: boolean; same?: string };
  busy: number;
  /** The account in use has to be verified with Google first (0.1.75, T-417). */
  needsVerify?: true;
  login?: AccountsLogin;
};
/** A sign-in under way (0.1.76, T-421: from `expect` on). */
export type AccountsLogin = { login_id: string; url?: string; expect?: string; verify?: { link: boolean; opened: boolean; saved?: true; still?: true }; checking?: true };
/** Answer of `accounts.verify_check`: whether the AI answers on an account. */
export type AccountAnswer = { state: "ok" } | { state: "refused"; why: "verify" | "login" | "quota" | "failed"; detail?: string };
export type AccountsListResult = { available: boolean; clis: CliAccounts[] };
export type AccountsLoginEvent = { cli: BuiltInCli; login_id: string } & (
  | { status: "url"; url: string }
  | { status: "verify"; link: boolean; opened: boolean; saved?: true; still?: true }
  | { status: "checking"; account: AccountView }
  | { status: "done"; account: AccountView; check?: AccountAnswer }
  | { status: "failed"; reason: string; detail?: string }
);

// ---- Away jobs (T-280.9): copies of the `Job*` types of `packages/protocol`, explained there ----
export type JobState = "running" | "done" | "needs_you" | "stopped" | "failed" | "interrupted";
export type JobStep = "preparing" | "copying" | "working" | "waiting" | "checking" | "collecting" | "cleaning";
export type JobReason = "question" | "no_report" | "too_many_rounds" | "nothing_changed" | "not_deliverable" | "checks_failed" | "time" | "disk" | "quota" | "auth" | "network" | "overloaded" | "ai_failed" | "wall" | "sandbox" | "repository" | "user" | "core_stopped" | "internal";
export type JobCriterion = { text: string; met: boolean; note?: string };
export type JobFileChange = { path: string; change: "added" | "modified" | "deleted"; added: number; removed: number; kind?: "symlink" | "mode" };
export type JobChecks = { state: "passed" | "failed" | "unchecked"; results: Array<{ command: string; ok: boolean; exit_code?: number | null; ms: number; output: string }>; changed: string[]; stale?: boolean };
export type JobResult = { ref: string; commit: string; files: JobFileChange[]; finished: boolean; ignored: string[]; branch?: string; push?: JobPush };
export type JobPush = { repo: string; branch: string; base: string; pushed?: true; pr?: { url: string; number: number } };
export type JobPushPlan = {
  ready: boolean; problem?: { code: string; message: string }; repo?: string; public?: boolean; branch?: string; base?: string;
  unpushed: Array<{ commit: string; title: string; date: string }>; more: number; runs: string[]; secrets: Array<{ file?: string; line?: number; commit?: string; kind: string }>; title: string; body: string; pushed?: true; token?: string;
};
export type JobWait = { why?: "network" | "overloaded"; since: string; until?: string; retry_at: string };
export type JobRecord = {
  id: string; root: string; project: string; title: string; goal: string; criteria: JobCriterion[]; cli: JobCli; model?: string; effort?: string; state: JobState; step: JobStep; created_at: string; ended_at?: string;
  reason?: JobReason; detail?: string; summary?: string; checks?: JobChecks; result?: JobResult; in_sandbox?: boolean; wait?: JobWait; paused?: true; refused: number;
};
/** The AIs an away job can be given to (T-280.5). */
export type JobCli = BuiltInCli;
export type JobSummary = Omit<JobRecord, "goal" | "summary" | "checks" | "result"> & { checks?: JobChecks["state"]; result?: { ref: string; commit: string; finished: boolean; files: number }; rescuing?: boolean; expires_at?: string };
export type JobEvent = { ts: string; kind: "step" | "message" | "say" | "tool" | "refused" | "check" | "problem"; text: string };
export type JobProblem = { code: string; message: string; fix?: "install" | "finish" | "repair" | "sign_in" };
/** Copies of the `SandboxSetup*` types (0.1.52, T-286): `sandbox.setup` and the `sandbox.changed` event. */
export type SandboxSetupNow = { kind: "install" | "sign_in"; cli?: JobCli; started_at: string; step?: string; place?: string; seen?: number; url?: string };
export type SandboxSetupReason = "refused" | "other_account" | "interrupted" | "cancelled" | "timeout" | "no_link" | "sandbox" | "failed";
export type SandboxSetupEnd = { kind: SandboxSetupNow["kind"]; cli?: JobCli; ok: boolean; at: string; reason?: SandboxSetupReason; detail?: string };
export type SandboxSetupState = { now: SandboxSetupNow | null; last: SandboxSetupEnd | null; program: string | null };
export type JobCheckResult = { ready: boolean; problems: JobProblem[]; root?: string; uncommitted: number; checks: "user" | "repo" | "none"; job?: string };
export type JobWatchFile = { path: string; why: "runs" | "link" | "packages" | "tests" | "check_config" };
export type JobGetResult = { job: JobRecord; events: JobEvent[]; watch: JobWatchFile[]; left_ms?: number };
export type JobDiffResult = { diff?: string; too_big?: boolean };
export type JobChangedEvent = { id: string; job?: JobSummary; gone?: boolean };

/** Copy of `WaitingMessage` of `packages/protocol`. */
/** Copies of `AiLimit` and the `limits` of `ai.limits` (`packages/protocol`, 0.1.82, T-415.2): what each AI last said of its usage limit. */
export type AiLimit = { use?: { at: number; used: number; resets_at?: number }; out?: { at: number; resets_at?: number }; not_ready_until?: number };
export type AiLimits = Record<string, AiLimit>;
/** Copy of `LimitWait` (`packages/protocol`, 0.1.80, T-415.1): a chat that stopped at its AI's usage limit. `at`: it goes on by itself then. */
export type LimitWait = { cli: string; resets_at?: number; at?: number; off?: "unknown" | "far" | "bypass" | "tries" | "pictures" | "cancelled" | "account" | "failed"; why?: string };
export type WaitingMessage = { id: string; text: string; images?: number; at: number; held?: { why: "stopped" | "failed" | "plan" | "closed" | "off"; code?: string } };

// Shared MCP servers (T-379.5): as in packages/protocol → "Shared MCP servers".
/** An "Always allow": this tool, in the project of this folder. `mcp.revoke { id, dir, tool }` takes one back, `mcp.revoke { id }` all of a server; both answer with the `McpServerView`. */
export type McpGrant = { dir: string; tool: string };

/** A server as Studio sees it: a secret has no `value`, an address only its `origin` (its path can be a key). `tools`: how many are approved; `changed`: it was turned off because it offered others than those; `allowed`: what the user said "Always allow" to. */
export type McpServerView = { id: string; name: string; revision: number; enabled: boolean; approved: boolean; changed?: true; tools: number; allowed: McpGrant[]; vars: Array<{ name: string; secret: boolean; value?: string }> } & (
  | { type: "stdio"; command: string; args: string[] }
  | { type: "http"; origin: string }
);
/** `no_key`: Windows secure storage is not available. `locked`: the saved list cannot be opened; nothing is saved until `mcp.reset`, which puts it aside. */
export type McpServersResult = { state: "ok" | "no_key" | "locked"; servers: McpServerView[] };
/** `mcp.save`: `id` = change that one. A `value` (or `url`) left out is kept, but not together with another command or address (`secrets_needed`). */
export type McpServerInput = { id?: string; name: string; vars: Array<{ name: string; secret: boolean; value?: string }> } & ({ type: "stdio"; command: string; args: string[] } | { type: "http"; url?: string });
/** `mcp.check { id, revision }` starts the server as the user sees it (`stale`: it is another one by now) and lists its tools; `mcp.check_cancel { id }` stops that. `mcp.approve { id, revision, hash }` agrees to exactly these. `skipped`: tools no AI can be given. */
export type McpCheckResult = { revision: number; hash: string; approved: boolean; skipped: number; tools: Array<{ name: string; title?: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }> };
/** `mcp.tools { id }`: the approved tools; starts nothing. */
export type McpToolsResult = { tools: McpCheckResult["tools"] };
/** Error `data.code` of a refused `mcp.*` call; `data.detail`: the server's own words, secrets masked. */
export type McpErrorCode =
  | "no_key" | "locked" | "invalid" | "not_found" | "secrets_needed" | "stale" | "not_approved" | "tools_changed"
  | "program_not_found" | "start_failed" | "ended" | "timeout" | "cancelled" | "bad_answer" | "too_big" | "redirect" | "http" | "unreachable" | "server_error";
