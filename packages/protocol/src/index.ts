export const PROTOCOL_VERSION = "0.1.89";

/** Schema version of one line in a session `events.jsonl`. */
export const EVENT_LOG_VERSION = 1;

/**
 * Short replies the AI offers under its last answer (`suggest_replies`, 0.1.63, T-390). A click is `session.prompt { session_id, text: one of
 * items, reply_to: id }`, also from the phone: an ordinary message of the user, which approves nothing. Refused with `reply_over` (`data.code`,
 * and the start of the message) once that answer is not the last of the chat or a turn runs; it never waits in line.
 */
export type ReplyOffer = { id: string; items: string[] };

/**
 * `terminal.run { session_id, run_id, command, cwd?, confirmed?, cols?, rows? }` (0.1.64, T-394), Studio only: the user clicked Run on a command
 * an AI wrote. It runs in the chat's folder, in a process of its own. `ask`: show `codes` and send the call again with `confirmed: codes`;
 * empty `codes`: it can destroy data in a way no code names. Asked each time, and only for what is dangerous (0.1.86). `cwd`: the folder the card names; another one now → `moved`.
 * `terminal.run_report { session_id, run_id }` → `{ text }`: the end of its output for the AI, secrets masked.
 * Then `terminal.write` / `terminal.resize` with `run_id`, `terminal.run_stop { session_id, run_id }`, `terminal.runs { session_id }`.
 */
export type TerminalRunResult =
  | { state: "started"; run: TerminalRun }
  | { state: "ask"; codes: string[] }
  | { state: "blocked"; codes: string[] }
  | { state: "moved"; cwd: string }
  | { state: "no_folder" | "too_many" };
export type TerminalRun = { run_id: string; command: string; cwd: string; started_at: number; ended?: { code: number; ms: number; stopped?: true }; /** Started by `accounts.verify`: no `terminal.run_report` for it. */ account?: true };
/** `terminal.runs`: also what they wrote so far, the last 64 KB of each. */
export type TerminalRuns = { runs: Array<TerminalRun & { output: string; tail: string[] }> };

/**
 * The AI's list of steps (`steps` event, `session.history`). Since 0.1.65 (T-396) `intro`, one sentence of the AI above it, and `work`: what the
 * core measured per step, null = the AI was never in it. `ms`: its time without waits for the user; the current one runs on from `since`
 * (epoch ms). `files`, `commands`: what was done in it, once it ended, without what the user or a rule refused; a
 * command without `ok` was started in the background. Not for the phone. The event comes once more when the turn ends.
 */
export type StepWork = { ms: number; since?: number; files?: string[]; commands?: Array<{ text: string; ok?: boolean }> };
export type StepsView = { steps: string[]; current: number; intro?: string; work: Array<StepWork | null> };

export type SessionMode = "agent" | "plan" | "ask" | "debug" | "review" | "multitask";

/**
 * Params of `session.prompt`. `context`: extra text the UI attaches (e.g. Output tail in Debug).
 * `images`: pasted images as `data:image/<png|jpeg|gif|webp>;base64,...` URLs (5 MB each, at most 20 and 20 MB
 * of base64 together since 0.1.67, from the phone 4; more is refused); `text` may be "" then. `image_from` (0.1.67, T-372.16): the number of the
 * first one as the client shows it. Numbers run on through the chat; when the core has given it away meanwhile, it takes the next one and
 * says so with `images_numbered`, before anything of the turn.
 */
/** `ui_lang` (0.1.19): optional reply-language hint. Studio no longer sends it since its UI became English only (T-117). */
/**
 * `cli` (T-103.5): the AI that takes this turn; missing = the chat's current one. Another CLI than the
 * last turn's gets the turns it has not seen (ADR 0007 Decision 3) and stays the chat's CLI after.
 */
export type CliId = string;
/** The AIs that 5ilence brings an adapter of its own for: the only ones that take away jobs or have saved accounts. */
export type BuiltInCli = "claude" | "codex" | "agy";
/**
 * One AI of `ai.list` (0.1.55, T-367.2), also for the phone. `id` = what `cli` takes elsewhere. `installed`: its program is on this PC;
 * whether it is signed in shows only once it is used. `features` hold what it can do in a chat; missing = it cannot.
 * `needsVerify` (0.1.75, T-417): the provider wants the account in use verified before it answers; it can still be picked.
 * `signedOut` (0.1.89, T-437.2): no login it could run on, as far as the core can tell; it can still be picked. Not beside `needsVerify`.
 */
export type AiInfo = { id: CliId; name: string; installed: boolean; features: AiFeatures; needsVerify?: true; signedOut?: true };
export type AiFeatures = { /** Takes pictures with a message. */ images?: true; /** The model of a turn can be picked. */ model?: true };
/** `default`: the AI a new chat gets when nobody picks one. `ai.changed` brings the same to a local client that asked for the list, whenever it changes. */
export type AiListResult = {
  ais: AiInfo[];
  default: CliId;
  /** AIs that cannot be picked: removed, or added and not (or no longer) seen to ask before they act (0.1.59, T-367.6). Their chats still say whose they are. */
  unavailable?: Array<{ id: CliId; name: string }>;
  /** All that the user added, usable or not. Local clients only. */
  added?: AddedAi[];
};
/**
 * An AI added by the command that starts it (0.1.59, T-367.6; docs/adapters/acp.md). Local clients only: `ai.add { name, command, args?, replaces? }` and
 * `ai.check { id }` → `AddedAi`, `ai.accept { id, at }` (the user read the warning of `reads` or `noFetch`, one yes for both; `at` of the answer they saw) → `AddedAi`,
 * `ai.remove { id }` → `{ ok }`. `replaces`: an AI that cannot be used, removed once the new command is found in order; the new one has an id of its own (0.1.62, T-367.8).
 * A check takes minutes and tells each step with `ai.checking`; `ai.check_cancel { id }` → `{ ok }` once nothing of it runs any more, and the check ends with `stopped`. `data.code` of a refusal: `AiErrorCode`.
 */
export type AddedAi = {
  id: CliId;
  name: string;
  command: string;
  args: string[];
  /** It is in `ais`. */
  usable: boolean;
  checking?: true;
  /** Why it has to be checked again: it acted without asking, or its program is another one. */
  again?: string;
  /** The mode it was checked in and runs in. */
  mode?: string;
  check?: AiCheck;
};
export type AiCheck = {
  /** `ok`: asks for everything it was seen to do. `reads`: for all but reading files; usable once `accepted`, never in a chat nobody watches. `unsafe`: `unsafe` says what it did without asking. `unknown`: `why`. */
  result: "ok" | "reads" | "unsafe" | "unknown";
  at: string;
  version: string;
  accepted?: true;
  unsafe?: Array<"edit" | "shell" | "fetch">;
  /** `not_tried`: its model did not use the tool. `differs`: it tells another command after it ran than the one it asked about, so no yes can be held against it. */
  why?: "login" | "quota" | "timeout" | "not_tried" | "differs" | "not_found" | "failed";
  /** In the words of the AI, or how to sign in. */
  detail?: string;
  /** With `ok` and `reads`: it says that it has no tool for web pages, so it was not seen to ask for one (its `curl` was). As `reads`: usable once `accepted`, never in a chat nobody watches (T-367.11). */
  noFetch?: true;
  /** 5ilence cannot read its commands: each one asks, and one that did not ask ends the turn. */
  unreadable?: true;
};
/** `step`: what it is asked to do now; `docs` = a page some AIs fetch without asking, `web_tool` = whether it has a tool for web pages, `curl` = a page with the shell (both only when it did not try `fetch`), `run` = a command that is allowed. */
export type AiChecking = { id: CliId; mode?: string; step: "edit" | "shell" | "fetch" | "docs" | "web_tool" | "curl" | "read" | "run" };
/**
 * `package_tool` (`npx`…), `shell`, `relative`, `script`: such a command may run a file of the repository. `secret`: a key in the arguments.
 * `not_checked`: the new check could not be done, the last answer still counts.
 */
export type AiErrorCode = "invalid" | "name_taken" | "package_tool" | "shell" | "relative" | "script" | "not_found" | "secret" | "not_there" | "busy" | "stale" | "stopped" | "not_checked" | "locked";
/**
 * `auto_review` (T-103.8): when to review this turn after its checks (large changes / every edit); missing = "off".
 * `reviewers` (T-133): who reviews, the chat's own list of 0–3 AIs, each with a concrete model; empty or
 * missing = no review. Picking an AI here is the user's consent to send it the turn's code.
 * `model` / `effort` (T-132): the chat's pick for this turn's CLI; `""` / `"auto"` = its default, both
 * missing = keep the session's. A CLI the chat switches to starts on it (or its own default).
 */
export type AutoReviewSetting = "off" | "large" | "every";
/** One reviewer of a chat (T-133): an AI and one of its models (never "" / "auto"), effort optional. */
export type ReviewerPick = { cli: CliId; model: string; effort?: Effort };
export type PromptParams = { session_id: string; text: string; context?: string; images?: string[]; image_from?: number; ui_lang?: "vi" | "en"; cli?: CliId; model?: string; effort?: Effort; auto_review?: AutoReviewSetting; reviewers?: ReviewerPick[] };
/**
 * One reviewer's part of a review (T-133). `phase`: running → done, or skipped (quota, daily_limit,
 * unavailable, not_installed, login) / failed (timeout, quota, not_installed, login, stopped, or the CLI's
 * error text). `findings` = how many it found. not_installed / login: T-173.
 */
export type ReviewerState = { cli: string; model: string; phase: "running" | "done" | "skipped" | "failed"; reason?: string; findings?: number; raw?: string };

/** A reviewer's finding on the review card (T-103.8), with what the writer did with it. */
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
  /** Result of the reviewer's test before the fix, as the writer reports it. */
  test_result?: "red" | "green" | "none";
  /** The kept test is not the reviewer's own (the core compared it with the diff). */
  tampered?: boolean;
  /** The AI and model that found it (T-133); missing on reviews made before. */
  by?: { cli: string; model: string };
};
/** `review.feedback`: the user marks finding `n` of review `review_id` right or wrong. */
export type ReviewFeedbackParams = { session_id: string; review_id: string; n: number; verdict: "right" | "wrong" };
/** `review.stats`: totals of automatic reviews, per direction ("claude→codex" = codex reviewed claude's work). */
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
/** Params of `fs.read_image`: an image (png, jpg, gif, webp, svg; max 5 MB) inside `workspace`. */
export type FsReadImageParams = { workspace: string; path: string };
/** Result of `fs.read_image`. `data_url` = `data:<mime>;base64,...`. */
export type FsReadImageResult = { path: string; mime: string; bytes: number; data_url: string };
/**
 * Params of `fs.list` (T-085): one folder of `workspace`, one level. `path` is workspace-relative
 * (`""` = root). Gitignored entries and `.git` are left out; a path outside the workspace is an error.
 */
export type FsListParams = { workspace: string; path: string };
/** One entry of `fs.list`. `dir: true` also for an empty folder. */
export type FsListEntry = { name: string; dir: boolean };
/** Result of `fs.list`: folders first, then files, each by name. */
export type FsListResult = { entries: FsListEntry[] };
/** Params of `fs.git_status` (T-086): git status of the whole `workspace`. */
export type FsGitStatusParams = { workspace: string };
/** Explorer label, as in VS Code: Modified, Added, Untracked, Deleted (rename = `A` on the new path, conflict = `M`). */
export type GitFileStatus = "M" | "A" | "U" | "D";
/** Result of `fs.git_status`: changed files, `path` workspace-relative with `/`; `[]` outside a git repo. */
export type FsGitStatusResult = { files: { path: string; status: GitFileStatus }[] };
/**
 * Params of `fs.watch` / `fs.unwatch` (T-109). The core watches one workspace at a time: `fs.watch`
 * with another workspace stops the previous one; `fs.unwatch` stops only when it is that workspace.
 * Result `{ ok: true }`.
 */
export type FsWatchParams = { workspace: string };
/**
 * Notification `fs.changed` (T-109), core → Studio main → renderer as `{ fs_changed: FsChangedEvent }`
 * on `silence-event`. `dirs`: workspace-relative folders whose listing may have changed (`""` = root);
 * empty = only git changed (index, HEAD, refs); `["*"]` = too many, read everything again.
 */
export type FsChangedEvent = { workspace: string; dirs: string[] };
/** Params of `chat.title`: first user message + first assistant reply. Result: `ChatTitleResult`. */
export type ChatTitleParams = { session_id?: string; user_text: string; reply_text?: string };
export type ChatTitleResult = { title: string };
/**
 * Params of `session.rename` (core only, T-032.1): also renames the Claude session so `claude --resume`
 * shows the same name. Result `{ ok: true, synced }`; `synced: false` = no Claude session yet (no turn) or a chat of the old Rust Engine.
 */
export type SessionRenameParams = { session_id: string; title: string };
/**
 * Params of `session.archive` (core only, T-032.5): Studio's Archive / Unarchive also archives the Claude
 * session (`archived` defaults to true). Result `{ ok: true, synced }`, as `session.rename`.
 * `if_idle` (T-351.4): only a chat with nothing left in it; else nothing is done and the result has `busy: true`.
 * Not finished = a turn runs or is queued, a card or a plan waits, the last turn was cut off, a message of the phone did
 * not go out, or a command runs in the background. `if_stopped` (0.1.54, after `session.halt`): the same, but only a turn or a
 * background command counts.
 */
export type SessionArchiveParams = { session_id: string; archived?: boolean; if_idle?: boolean; if_stopped?: boolean };
export type SessionArchiveResult = { ok: true; synced: boolean; busy?: true };
/**
 * `session.halt { session_id }` (0.1.54, T-351.5, local clients only): stop everything in a chat, before it is deleted or archived.
 * Answers once nothing runs (at most about 30 seconds). `closed`: the CLI did not end its turn and was closed, so no `done` comes.
 * `ok: false`: a background command goes on, or a message sent meanwhile started a new turn. A chat that is not open: `{ ok: true }`.
 */
export type SessionHaltResult = { ok: boolean; closed?: true };
/** Params of `session.context`. */
export type SessionContextParams = { session_id: string };
/**
 * One category of a context window. `used` rows add up to `ContextUsage.used`; `free` + `buffer` are the
 * rest of the window (`buffer`: kept for the CLI's own compaction); `deferred` is not in the window.
 */
export type ContextRow = {
  /** Claude: the row ids of its `/context`. Codex, agy: `base` (their prompt and tools) and `messages`. */
  id: string;
  kind: "used" | "buffer" | "free" | "deferred";
  tokens: number;
  /** Worked out by the core: the CLI reports only its total. */
  approx?: true;
  /** What the row is made of (Claude's memory files, MCP tools, agents), largest first. */
  items?: Array<{ name: string; tokens: number }>;
};
/**
 * What an AI's provider still had of the chat at its last model call (0.1.70, T-387), so the next message need not send it at full
 * price. `at`: ms since epoch; `ttl_ms`: how long it lives after that, when the AI says so (Claude). `read` of the `total` tokens
 * sent came from the cache. `model`: as picked for that turn ("" = the default one); `ran`: the model that answered.
 * `lost`: gone whatever the time, as the account changed since.
 */
export type CacheState = { at: number; ttl_ms?: number; read: number; total: number; model: string; ran?: string; lost?: "account" };
/** How full the session of one AI in the chat is, as that AI reported it. */
export type ContextUsage = {
  cli: string;
  /** The AI the chat is with now. */
  current: boolean;
  /** Turn it was measured in (0 = not measured). */
  turn: number;
  used: number;
  window: number;
  /** Model it was measured with. */
  model: string;
  /** false: no number yet; `used` and `window` are 0. */
  measured: boolean;
  /** Empty when only the total is known. */
  rows: ContextRow[];
  /** This AI cannot compact the session (0.1.43, T-344); only known for a chat that is open in the core. */
  can_compact?: false;
  cache?: CacheState;
};
/**
 * Params of `session.compact` (0.1.43, T-344; local clients only): the chat's AI `cli` compacts its own session, like its
 * `/compact`. Result `{ ok: true }` once done; an error says why not. `session.abort` stops it.
 */
export type SessionCompactParams = { session_id: string; cli: string };
/** Result of `session.context` (0.1.41, T-343): each AI that has a number, and always the chat's own, first. */
export type SessionContextResult = { ais: ContextUsage[] };
/**
 * Notification `context.changed` (0.1.72, T-387) to a local client that asked for `session.context`: `cli` turned out to be on another
 * account, so its `cache` may be `lost` now. Ask again; the answer does not wait for the CLI to say who is signed in.
 */
export type ContextChanged = { cli: CliId };
/** Answer style appended to the system prompt; `default` (or absent) adds nothing. */
export type ResponseStyle = "default" | "concise" | "explanatory";
/** Params of `session.create`. */
export type SessionCreateParams = {
  workspace: string;
  model?: string;
  /** The AI that `model` and `effort` belong to (0.1.56, T-367.3): a chat that opens on another one gets neither. It does not pick the AI. */
  cli?: CliId;
  mode?: SessionMode;
  permission?: PermissionMode;
  /** `auto` (default) or one of low | medium | high | xhigh | max. */
  effort?: string;
  style?: ResponseStyle;
  /**
   * Core only (T-032.2): reopen this chat of an earlier run (same id, same folder, its Claude session
   * resumed). The result then has `reopened` (false = not found, a new chat was made) and
   * `shared_with_running: true` when another chat is running in the same checkout.
   */
  reopen_session_id?: string;
  /**
   * With `reopen_session_id` (0.1.66, T-383): not found is an error (`code: "chat_gone"`), and no new chat is made. For a caller that keeps
   * the old chat in its list (a fork): a chat made in its place would get its PRs.
   */
  only_reopen?: boolean;
};
/**
 * Core only (T-082). `session.create` returns `folder`, the folder the chat's CLI works in (its
 * worktree when split off); `session.folder` answers the same for a chat by id, `null` when the core
 * does not know it or the folder is gone. Studio only, not open to remote clients.
 */
export type SessionFolderParams = { session_id: string };
export type SessionFolderResult = { folder: string | null };
/** Params of `session.prune`: delete chats whose last event is older than `older_than_days`. `keep` = ids never deleted (pinned). */
export type SessionPruneParams = { older_than_days: number; keep?: string[] };
/**
 * Params of `session.delete`. Audit log is kept. On the core (T-032.5) a chat's Claude session is deleted
 * too, and prune counts the Claude transcript's last change as use.
 */
export type SessionDeleteParams = { session_ids: string[] };
export type SessionPruneResult = { deleted: string[] };
/**
 * Result of `session.delete`. Core only: `unknown` = ids it has no log for (chats of the old Rust Engine), `failed` = Claude could not delete the session (its log is kept, try again).
 * `kept_worktrees` (T-146): a deleted chat's worktree is removed with its `silence/…` branch when it has
 * no uncommitted file and no commit on no other branch; otherwise it stays and is listed here.
 */
export type SessionDeleteResult = { deleted: string[]; unknown?: string[]; failed?: string[]; kept_worktrees?: KeptWorktree[] };
/** A deleted chat's worktree that was kept: uncommitted files, unmerged commits, another chat works there, or git failed. */
export type KeptWorktree = { session_id: string; path: string; branch: string; reason: "dirty" | "unmerged" | "shared" | "failed" };

/** `balanced` is the default; `yolo` is refused over RPC (evals only). docs/security/permissions.md */
export type PermissionMode = "ask" | "allowlist" | "yolo" | "balanced" | "autonomous";

/** `session.permission` decision. `session` = until the session ends (memory only); `workspace` = saved. */
export type PermissionScope = "once" | "session" | "workspace";
export type PermissionDecision = {
  session_id: string;
  request_id: string;
  allow: boolean;
  /** Legacy: `true` = `scope: "workspace"`. */
  remember?: boolean;
  scope?: PermissionScope;
  /** TS core (0.1.20): read first. Without it the core falls back to `allow` / `scope` / `remember`. */
  decision?: PermissionAnswer;
};
/** Answer on the TS core's permission card; `*_always` also saves a rule for the project. */
export type PermissionAnswer = "allow_once" | "allow_always" | "deny" | "deny_always";
/** File change a write/edit would make, shown on the permission card (TS core). */
export interface FilePreview {
  path: string;
  before: string;
  after: string;
}

/** Why a file write was refused in a `file_blocked` event (T-218). `changed` (T-274): the user allowed it, but the file changed while the card waited. */
export type FileBlockedBy = "policy" | "rule" | "user" | "changed";

export type CorePermissionMode = "auto" | "manual" | "accept_edits" | "bypass";
/**
 * One question of a `question` event (0.1.22), shape of Claude's `AskUserQuestion`. `recommended`
 * (0.1.24, T-171): the agent recommends this option (at most one per question); never preselected.
 */
export type Question = { question: string; header: string; options: Array<{ label: string; description: string; recommended?: true }>; multiSelect: boolean };

/** One check of a `verify` event (0.1.21). `skipped` = not run (refused). */
export type VerifyCheck = { command: string; ok: boolean; skipped?: string; exit_code?: number | null; ms: number; output: string };
/** Display level on the permission card: none, yellow, red, refused outright. */
export type RiskLevel = "safe" | "caution" | "danger" | "hard_block";
export type RiskSegment = { text: string; level: RiskLevel; codes: string[] };
export type RiskImpact = { network: boolean; outside_workspace: boolean; deletes: boolean; admin: boolean; undoable: boolean };
/** `session.set_permission` — `yolo` is rejected. */
export type SetPermissionParams = { session_id: string; permission: PermissionMode };

export type RiskTier = "auto" | "logged" | "ask" | "block";
export type RiskReason = { code: string; title: string; detail: string };
/**
 * The rule that asks (T-297): an ask rule that matches, or a rule with a path when the shell command does not say
 * for sure which file it uses (`unsure`; `behavior` is then what the file says, ask or deny). It is matched before
 * every allow rule, so the card has no `allow_rule`. `text` is copied from the settings file `source`, which the
 * repo may have written: show it as plain text, never as a sign that the call is safe.
 */
export type PermissionRule = {
  text: string;
  behavior: "ask" | "deny";
  /** `repo`: `.claude/settings.json`; `claude-local`: `.claude/settings.local.json` (the repo's too when git tracks it). */
  source: "user" | "project" | "repo" | "claude-user" | "claude-local";
  unsure?: true;
};
/** Why the core asks: tier + reason codes; `pattern` is what "remember" stores (e.g. `npm install *`). */
export type PermissionRisk = {
  tier: RiskTier;
  reasons: RiskReason[];
  pattern?: string;
  /** Below: TS core only (0.1.20). */
  level?: RiskLevel;
  codes?: string[];
  segments?: RiskSegment[];
  impact?: RiskImpact;
  source?: "agent" | "subagent" | "verify" | "hook";
  tainted?: boolean;
  mode?: CorePermissionMode;
  /** Absent when "Always allow" would change nothing: red calls, `never_remember` codes, a `rule` below. */
  allow_rule?: string;
  /** A call to a shared MCP server (0.1.60, T-379.5): "Always allow" is kept with that server, in no rules file; `mcp.revoke` takes it back. */
  shared_mcp?: true;
  deny_rule?: string;
  /** Only when a rule asks. With `unsure`, `level` is at least `caution`, whatever `tier` says. */
  rule?: PermissionRule;
  /**
   * 0.1.58 (T-379.2): with the code `SECRET_ARG`, where the arguments hold what looks like a key, five places at most. `arg`: the place
   * (`headers.Authorization`), written by the AI, so plain text only. Never the value.
   */
  secret_args?: { arg: string; kind: string }[];
  countdown_s?: number;
};

export type RpcRequest = {
  jsonrpc: "2.0";
  id?: string | number;
  method: string;
  params?: unknown;
};

export type RpcResponse = {
  jsonrpc: "2.0";
  id?: string | number;
  result?: unknown;
  error?: { code: number; message: string };
};

export type SessionEvent =
  | { type: "token"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool_start"; call_id: string; name: string; input: unknown }
  | { type: "tool_end"; call_id: string; name: string; ok: boolean; output: string }
  /**
   * `edit_path` (T-276): the file a write/edit card is about, also when there is no `preview` (Codex, agy, a
   * notebook, a big file). Relative to the chat's folder; absolute only when `preview.path` is. Absent on
   * other cards, and for a file outside the chat's folder that has no preview.
   */
  | { type: "permission"; request_id: string; name: string; input: unknown; reason: string; risk?: PermissionRisk; preview?: FilePreview; edit_path?: string }
  | { type: "plan"; markdown: string }
  /**
   * 0.1.46 (T-348): the steps the AI says it works through in this turn, always the whole list; each one replaces the last.
   * `current`: index of the step it is on, the ones before it are done; `steps.length` = all done. The phone gets it since 0.1.48, masked.
   * `clock` (0.1.65, T-396): the same list with new times, sent when a card opens or closes and at the end of the turn. It is no place where the text is cut. Not sent to the phone.
   */
  | ({ type: "steps"; clock?: true } & StepsView)
  /** TS core (0.1.22): the agent asks the user (Claude `AskUserQuestion`); answer with `session.answer`. */
  | { type: "question"; request_id: string; questions: Question[] }
  /** A `question` was answered or skipped by some client: every client closes that card (T-015). */
  | { type: "question_resolved"; request_id: string }
  /** A permission card ended (countdown, Stop, turn ended: T-193) or was answered by some client (T-213): every client closes it. */
  | { type: "permission_expired"; request_id: string }
  /**
   * TS core (T-218): a write/edit of `path` was refused by a hard block (`policy`), the user's deny rule
   * (`rule`), the user's Deny (`user`), or because the file changed while its card waited (`changed`, T-274). Clients show it with a way to fix the file themselves.
   * Not sent for Stop, Ask/Plan, an expired card or an unattended chat.
   */
  | { type: "file_blocked"; path: string; reason: string; by: FileBlockedBy }
  /** A remote client (the phone) sent this turn's message: other clients show it (T-015); `images` = count, `image_from` (0.1.67) = number of the first; `request` (0.1.45) = its `request_id`; `auto` (0.1.80) = 5ilence sent it itself, when a usage limit reset. */
  | { type: "user_prompt"; text: string; images?: number; image_from?: number; request?: string; auto?: true }
  /** 0.1.83 (T-415.5): the phone picked this AI for the chat. Local clients only. */
  | { type: "phone_pick"; cli: string; request: string }
  /** 0.1.80 (T-415.1): the chat stopped at its AI's usage limit; `null` = that is over. */
  | { type: "limit_wait"; wait: LimitWait | null }
  /** 0.1.67: the images of the message this client just sent got these numbers, not the ones it showed; `text`: the message with them. */
  | { type: "images_numbered"; text: string; image_from: number }
  /** 0.1.45 (T-327.6): the phone's messages of this chat that did not go out yet, all of them, whenever one comes, goes or is held. */
  | { type: "waiting"; messages: WaitingMessage[] }
  /** What a turn sent from the phone would run on changed (T-191); no `model` = the CLI's default. Studio ignores it. */
  | { type: "next_turn"; cli: string; model?: string; effort?: string }
  /**
   * TS core (T-228): the chat moved into its own worktree mid-turn, when the AI first changed the checkout
   * (worktree switch Auto). `folder` = where it works now; `worktree` as in `session.create`.
   */
  | { type: "worktree_split"; folder: string; worktree: { path: string; branch: string; base: string; reason: "forced" | "write" | "other_running" | "dirty" } }
  /** TS core (0.1.22): the backend switched the work mode itself (Claude `EnterPlanMode`, plan approved). */
  | { type: "mode_changed"; mode: SessionMode }
  /** 0.1.33 (T-306): Claude has no connection to its API, or it is overloaded, and tries again for the `attempt`th time; `null` = that is over (always sent before the turn ends). Not logged. */
  | { type: "retrying"; retry: { why: "network" | "overloaded"; attempt: number } | null }
  /** 0.1.51 (T-351.3): what the AI runs in the background changed, during a turn or between turns; always all of it. Not logged; local clients only. */
  | { type: "background"; background: ChatBackground }
  /** 0.1.68 (T-372.7): the AIs that work for the chat's AI (`delegate`) changed; always all of them. `ended`: the one that just went. Not logged; local clients only. */
  | { type: "children"; children: ChildAi[]; ended?: ChildAiEnd }
  /** 0.1.68: what one of them does. */
  | { type: "child_event"; id: string; event: ChildAiEvent }
  /** The core writes the edit before it sends this, so `applied` is always true (T-034). */
  | { type: "diff"; path: string; before: string; after: string; applied?: boolean }
  | { type: "trace"; event: string; detail: unknown }
  /** `slot` is set on Auto (`frontier|strong|small`); `escalated` when Auto moved up on trouble. */
  | { type: "route"; task_class: string; model_id: string; reason: string; slot?: AutoSlot | ""; escalated?: boolean }
  /** `baseline_usd`: same tokens on the source's strongest model ("all Opus"). */
  | { type: "cost"; input_tokens: number; output_tokens: number; usd: number; slot?: AutoSlot | ""; baseline_usd?: number; cache_read_tokens?: number; cache_write_tokens?: number }
  /** `run_id` (0.1.64): output of a command run from a card (`terminal.run`), not of the chat's shell; `tail`: its last lines as plain text. */
  | { type: "terminal"; data: string; run_id?: string; tail?: string[] }
  /** That command ended (0.1.64). `stopped`: by the user, so `code` says nothing. */
  | { type: "terminal_exit"; run_id: string; code: number; ms: number; stopped?: true }
  /** Background process (`proc_start`) started, printed a localhost URL, or ended (0.1.17). `status`: running | stopped | exited <code> | exited. */
  | { type: "proc"; id: string; command: string; status: string; urls: string[] }
  /** Agent's headless browser (0.1.18): address, title, small JPEG `frame` (data URL), totals of console errors / failed requests. Empty `url` = closed. Not logged. */
  | { type: "browser"; url: string; title: string; frame?: string; errors: number; failed: number }
  /** `replies` (0.1.63, T-390): buttons under the answer that just ended, the recommended one first; also on the `turn_end` record of `session.history`. */
  | { type: "done"; stop: string; replies?: ReplyOffer }
  /** A CLI's quota report (T-103.7): `resets_at` in ms. Side runs (review, delegate) report theirs too. */
  | { type: "quota"; cli: string; /** 0.1.87: the account it is about, as `id` of `accounts.list` or `"shared"`. */ account?: string; status: "ok" | "warning" | "exhausted"; resets_at?: number; utilization?: number; window?: string }
  /** TS core (0.1.21): checks after a turn. `final` = no fix round follows. */
  | { type: "verify"; ok: boolean; round: number; final: boolean; source: "user" | "repo"; changed: number; checks: VerifyCheck[] }
  /**
   * Automatic review (T-103.8): `running` → `fixing` (the writer handles the findings) → `done`; or
   * `skipped` / `failed` with `reason` (secret, no_git, budget, daily_limit, timeout, quota, stopped, …).
   * `reviewers` (T-133): each reviewer's state. `reviewer` / `cross` / `fallback`: one-reviewer reviews made
   * before T-133 only. `raw`: an answer without the json block (one reviewer; per reviewer in `reviewers`).
   */
  | { type: "review"; id: string; phase: "running" | "fixing" | "done" | "skipped" | "failed"; reviewers?: ReviewerState[]; reviewer?: string; cross?: boolean; fallback?: string; reason?: string; findings?: ReviewItem[]; raw?: string; /** 0.1.84 (T-416): a reviewer was refused something that needs the user's permission. */ refused?: true }
  /** 0.1.42 (T-327.5): the phone opened this chat. `records`: what it held before, as in `session.history`; missing = ask for it. */
  | ({ type: "chat_opened"; records?: unknown[] } & OpenedChat)
  | { type: "error"; message: string; error?: ErrorInfo };

/**
 * A message of the phone that waits for the turn of its chat to end, or for a free slot (0.1.45, T-327.6). `held`: it does not go out
 * by itself any more: the user pressed Stop (`stopped`); the turn before it, or its own start, failed (`failed`, `code` = why); a plan
 * waits (`plan`); the chat or 5ilence was closed (`closed`); the phone may not write any more (`off`). Also `waiting` of `session.history` and
 * of `session.pending` (every chat that has some, also those not open).
 * `session.waiting_send { session_id, id }`: a held one goes out now or when its turn comes; `session.waiting_remove { session_id, id }`.
 * Both answer `{ ok }`; `false`: it went out already, or is gone.
 */
export type WaitingMessage = { id: string; text: string; images?: number; at: number; held?: { why: "stopped" | "failed" | "plan" | "closed" | "off"; code?: string } };

/**
 * 0.1.80 (T-415.1): a chat that stopped at its AI's usage limit. Also `limit_wait` of `session.history` and of the chats of `session.list`,
 * and `limit_waits` (`{ session_id, wait }[]`) of `session.pending`. `resets_at`, `at` in ms; `at`: 5ilence sends "Continue where you
 * stopped." itself then. `off`: it waits for the user, because the AI did not say when its limit resets (`unknown`); that is more than a
 * day away (`far`); the chat is in Bypass (`bypass`); it stopped at the limit too often in a row (`tries`); no AI got its message, which had
 * pictures (`pictures`); the user said so (`cancelled`: `session.limit_cancel { session_id }`, "Stop everything"); the AI runs on another
 * account (`account`); it could not go on (`failed`, `why`). Neither `at` nor `off`: automatic continuing is off (`core.set_auto_continue
 * { on, say? }`, local clients only), or another AI is picked. Any message of the user ends it.
 */
export type LimitWait = { cli: string; resets_at?: number; at?: number; off?: "unknown" | "far" | "bypass" | "tries" | "pictures" | "cancelled" | "account" | "failed"; why?: string };
/**
 * 0.1.82 (T-415.2): `ai.limits { fresh? }` → `{ limits }`, and the event `ai.limits_changed` with the same. Local clients only. By AI, for
 * the account it runs on, kept across restarts. `use`: the last number it gave (`used`: 0 to 1). `out`: it said that it is out.
 * `not_ready_until`: a chat could not start on it. Times in ms; one past its `resets_at` no longer holds. `fresh`: an AI that gives no
 * numbers by itself (agy) is asked when the last one is over five minutes old; what it says comes as the event.
 */
export type AiLimit = { use?: { at: number; used: number; resets_at?: number }; out?: { at: number; resets_at?: number }; not_ready_until?: number };
/**
 * 0.1.83 (T-415.5): `session.go_on_with { session_id, cli, request_id }` → `{ ok, turn }`, remote clients only: a chat that waits at a usage
 * limit (`limit_wait`) goes on with another AI, on its default model. The same `request_id` is one tap. Refused with `data.code`, and then
 * nothing of the chat changed: `limit_over`, `ai_unusable`, `chat_busy`, `chat_bypass`, `chats_off`, `not_allowed`, `chat_gone`,
 * `config_unapproved`. Studio hears of it by the event `phone_pick` and by `phone_picks` of `session.pending`, until it answers
 * `session.pick_taken { session_id, request }` or sends a message itself. Meanwhile the AI in its `session.turn_defaults` of that chat is not taken.
 * A remote client may call `ai.limits` since then, without `fresh` and without the event.
 */
export type PhonePick = { session_id: string; cli: string; request: string };
/**
 * 0.1.87 (T-418.3): a limit belongs to an account. `limits` is of the account each AI is on, as before; `accounts`: of every account something
 * is known of, by AI and then by `id` of `accounts.list` or `"shared"` (the terminal's login); `in_use`: which of them each AI is on, `""` =
 * it cannot be told. The last two also come with `ai.limits_changed`, which is sent at every switch too; not to a remote client.
 * `accounts.best { cli }` → `{ id?, label?, email?, left? }` (local clients only): the account with the most left (`left`: whole percent, missing =
 * not known), not the one in use, and none that is out or could not be used. Nothing is switched. `models.list { cli, account? }`: on that account.
 */
export type AiLimitsResult = { limits: Record<string, AiLimit>; accounts?: Record<string, Record<string, AiLimit>>; in_use?: Record<string, string> };
export type BestAccountResult = { id?: string; label?: string; email?: string; left?: number };
/** `core.stop_all` (0.1.45): ends every turn and the away job that runs. `failed`: chats still running after 10 s. `held`: messages of the phone kept back by it. */
export type StopAllResult = { chats: { stopped: number; failed: string[] }; job: "none" | "stopped" | "failed"; held: number };

/** What Studio needs to list a chat the phone opened. `workspace`: the user's folder; `folder`: where the chat works. */
export type OpenedChat = {
  workspace: string;
  folder: string;
  worktree?: { path: string; branch: string; base: string; reason: "forced" | "write" | "other_running" | "dirty" };
  cli: string;
  model?: string;
  effort?: string;
  reviewers?: unknown[];
  title: string;
  mode: SessionMode;
};

/** `session.event` notification. `seq` (T-213): the core numbers every event, for all chats, in the order sent. */
export type SessionEventNotification = { session_id: string; event: SessionEvent; seq: number };

/**
 * `session.pending {}` (T-213, Studio only): after Studio's page reloaded, this client's chats with a user turn
 * running or queued (`started_at` in ms), and the permission / question cards still waiting, oldest first,
 * as their events were sent (a countdown card with the seconds left). `seq`: the last event number sent;
 * the caller's events up to it are in this answer, later ones are newer. `plans` (T-214): plans shown and
 * not yet answered by a turn, a conversation rewind or a summary. `modes` (T-216): the work mode of each of
 * the caller's chats. `opened` (0.1.42): those the phone opened, which the page may not know. `background` (0.1.54): what runs
 * in the background of each chat that has or had some.
 */
export type SessionPendingResult = {
  seq: number;
  running: Array<{ session_id: string; started_at: number }>;
  cards: Array<{ session_id: string; event: Extract<SessionEvent, { type: "permission" | "question" }> }>;
  plans: Array<{ session_id: string; markdown: string }>;
  modes: Array<{ session_id: string; mode: SessionMode }>;
  opened: Array<{ session_id: string } & OpenedChat>;
  background: Array<{ session_id: string; background: ChatBackground }>;
  /** 0.1.83: AIs the phone picked that Studio has not taken yet. */
  phone_picks: PhonePick[];
  /** 0.1.68: child AIs that run, of each chat that has some. */
  children: Array<{ session_id: string; children: ChildAi[] }>;
};

/**
 * `session.cut_off {}` (0.1.50, T-359, Studio only): chats whose last turn was cut off when 5ilence went away (power, crash, quit),
 * at most 14 days ago, with nothing said since. Answers once the core has asked Claude's and Codex's own history whether the turn
 * was over after all. `text`: the user's message; `answers`: what the AI said to it. A next message goes on in the chat.
 */
export type CutOffResult = { chats: Array<{ session_id: string; at: string; cli: string; text: string; answers: string[] }> };

/**
 * `session.sync { since, known, session_id? }` (0.1.61, T-381, Studio only): the chats written since `since` (ms), or only
 * `session_id`, for the page to put right what it shows: it was loaded again in the middle of a rewind, or 5ilence went away before
 * the page's store was on the disk. Answers after a rewind or a fork under way. `records`: `user`, `assistant`, `turn_end` and
 * `rewind` (of the conversation: everything sent before its `ts`, past the messages above it, is gone). `opened`: only of a chat
 * not in `known`, which has a message in it.
 */
export type SessionSyncParams = { since?: number; known?: string[]; session_id?: string };
export type SessionSyncResult = {
  chats: Array<{ session_id: string; records: Array<{ type: string; ts: string; text?: string; images?: number; image_from?: number; stop?: string }>; running: boolean; opened?: OpenedChat & { archived: boolean } }>;
};

/** One line of `sessions/<session_id>/events.jsonl` (append-only, written by the core). */
export type LogRecord = {
  v: number;
  seq: number;
  ts: string;
  session_id: string;
} & LogBody;

export type LogBody =
  | { type: "session_start"; workspace: string; mode: SessionMode; model: string; permission: PermissionMode }
  | { type: "mode_changed"; mode: SessionMode }
  | { type: "model_changed"; model: string }
  | { type: "message"; message: unknown }
  | { type: "message_popped" }
  | { type: "messages_replaced"; messages: unknown[] }
  /** `token`, `thinking`, `terminal` and `diff` events are not persisted. */
  | { type: "event"; event: SessionEvent };

/** Row of `session.list` (`{ sessions: SessionSummary[] }`). */
export type SessionSummary = {
  session_id: string;
  workspace: string;
  mode: SessionMode;
  model: string;
  title: string;
  created_at: string;
  updated_at: string;
  turns: number;
};

export type SessionResumeParams = { session_id: string };

/**
 * Which message `session.rewind`, `rewind_preview`, `fork` and `summarize` mean (0.1.69, T-405). `shown`: every message of the user
 * on the client's screen, a summary as the number of messages it stands for; `pick`: place in it of the message meant.
 * `unsent`: the client knows the core never took it; `outside`: from a session made outside 5ilence. The core finds its own
 * messages among them; when more than one place fits, or none, the call fails ("message not found …") and nothing is changed.
 * Goes before `keep_user_turns` and `text`, which are all an older client sends.
 */
export type ShownMessages = { shown?: Array<{ text: string; unsent?: true; outside?: true } | { turns: number }>; pick?: number };

/**
 * `session.rewind` (0.1.16, T-103.11): go back to before a user message. `keep_user_turns` = user
 * messages kept before it; `text` = that message, to find it in Claude's session if counts drifted.
 * `conversation` (default true): cut the chat's history (the core's `chat.jsonl` and the CLI's own).
 * `code`: put back the files changed since then, from the core's per-turn git snapshots (every CLI,
 * shell commands included); `files` = the paths picked from `session.rewind_preview` (default: all
 * but `conflict`). Fails when the code cannot be rewound (`unavailable`).
 */
export type SessionRewindParams = {
  session_id: string;
  keep_user_turns: number;
  text?: string;
  conversation?: boolean;
  code?: boolean;
  files?: string[];
} & ShownMessages;
/**
 * `ok`; with `code`: files `restored` / `removed`, and `skipped` = preview paths left as they are. `ai_lost` (0.1.61, T-381): the
 * chat is cut, but its AI failed or did not answer in time (the reason): the next message starts a new session of it, with the
 * turns that stay. An error: nothing was cut.
 */
export type SessionRewindResult = { ok?: boolean; restored?: number; removed?: number; skipped?: string[]; ai_lost?: string };

/** `session.rewind_preview` (T-103.11): what a code rewind to before user message `keep_user_turns` would do. */
export type SessionRewindPreviewParams = { session_id: string; keep_user_turns: number } & ShownMessages;
/**
 * `restore`: changed by the AI's write/edit tools, put back. `remove`: made by the AI since then, deleted.
 * `conflict`: changed again after the AI (by hand, another chat): left alone unless picked.
 * `other`: changed only by commands (shell) or outside the AI's tools: put back by default.
 * `unavailable`: why the code cannot be rewound (not a git repo, snapshot pruned, turn older than T-103.11).
 */
export type SessionRewindPreviewResult = { restore: string[]; remove: string[]; conflict: string[]; other: string[]; unavailable?: string };

/** `session.rewind_undo` (T-103.11): put the files of the last code rewind back as they were before it (only until the next turn). */
export type SessionRewindUndoParams = { session_id: string };
export type SessionRewindUndoResult = { ok: true; restored: number; removed: number };
/**
 * `session.rewind_state` (T-121): `undo` = the last code rewind can still be undone (no turn and no undo
 * since), with what it did; `null` = nothing to undo. Works for a chat not reopened yet after a restart,
 * and so does `session.rewind_undo`.
 */
export type SessionRewindStateParams = { session_id: string };
export type SessionRewindStateResult = { undo: { restored: number; removed: number } | null };

/**
 * `session.search` (0.1.25, T-180): full-text search of the user's messages and the AI's replies in the
 * core's `chat.jsonl` (archived chats too). Whole phrase, case and accent insensitive, 2–200 chars.
 * `session_ids` = chats to search (default: every chat in the core's data folder). `limit` = most hits
 * (default 50, max 200), at most 3 per chat; `truncated` = the limit cut more hits off. Newest chat first.
 */
export type SessionSearchParams = { query: string; session_ids?: string[]; limit?: number };
/**
 * One match. `msg` = the user message number (0-based, as Studio counts them) of the turn it is in;
 * -1 when the record's turn has no user message. `before` / `match` / `after` = snippet around it,
 * whitespace collapsed. `ts` = when the record was written.
 */
export type SessionSearchHit = {
  session_id: string;
  msg: number;
  role: "user" | "assistant";
  before: string;
  match: string;
  after: string;
  ts: string;
};
export type SessionSearchResult = { hits: SessionSearchHit[]; truncated: boolean };

/**
 * `session.summarize` (0.1.23, T-103.13; like Claude CLI's rewind menu "Summarize from here / up to
 * here"): a fresh read-only session of the chat's AI summarizes the turns from user message
 * `keep_user_turns + 1` to the end (`range: "from"`) or before it (`"upto"`); `text` = that message.
 * The turns stay in the core's `chat.jsonl`; the AI's next turn starts a new session that gets the
 * summary in their place. Files are not touched. `instructions` = what the summary should focus on.
 * Fails (nothing changed) when a turn is running, the range is empty, or the summarizer fails.
 */
export type SessionSummarizeParams = { session_id: string; keep_user_turns: number; text?: string; range: "from" | "upto"; instructions?: string } & ShownMessages;
/** `from_turn`…`to_turn` = turns the summary replaces (widened to cover older summaries it overlaps). */
export type SessionSummarizeResult = { ok: true; summary: string; from_turn: number; to_turn: number };

/**
 * PRs a chat opened (0.1.26, T-101). The core links a PR to a chat when a `gh pr create` command (or an MCP
 * tool that creates a pull request) of that chat prints its github.com URL, then reads its state with `gh`
 * (no model call). Keyed by `url`: one PR can belong to several chats (`sessions`), as in ADR 0003.
 * `checked_at` missing = not read yet; `error` = the last read failed (the other fields are the last good read).
 */
export type PrState = "open" | "merged" | "closed";
/** Rolled up from the PR's checks: any failed → `fail`, else any running → `pending`, none at all → `none`. */
export type PrChecks = "pass" | "fail" | "pending" | "none";
export type PrInfo = {
  url: string;
  /** `owner/name`. */
  repo: string;
  number: number;
  title: string;
  state: PrState;
  draft: boolean;
  /** GitHub reports a merge conflict with the base branch. */
  conflict: boolean;
  checks: PrChecks;
  /** Names of the failed checks (0.1.47), only with `checks: "fail"`. Whoever wrote the workflow chose them: show as plain text. */
  failed_checks?: string[];
  additions: number;
  deletions: number;
  sessions: string[];
  /** ms */
  linked_at: number;
  checked_at?: number;
  error?: "gh_missing" | "gh_failed";
};
/** `pr.list` (local clients only): every linked PR; the caller then gets `pr.changed` `{ prs }` (whole list) on every change. */
export type PrListResult = { prs: PrInfo[] };

/**
 * Chats for the phone (0.1.39, T-327.1): a remote client gets chosen fields only, secrets masked; Studio gets the events and
 * records as they are. `needs_you`: a permission card, a question or a plan waits for an answer.
 */
export type ChatNow = "needs_you" | "running" | "queued" | "idle";
/** How the last turn ended. `stopped`: by the user, or the core went away in the middle of it. `failed`: an error, no quota left, or checks that failed (known while the chat stays open). */
/** `cut` (0.1.50, T-359): 5ilence went away in the middle of the turn; also `cut` of `session.history`. `outcome` is `stopped` then. */
export type ChatEnded = { at: string; outcome: "done" | "stopped" | "failed"; cut?: true };
/** A row of `session.list` for a remote client. `workspace`: the folder's name. `ended`: not while a turn runs. */
export type PhoneChat = {
  session_id: string;
  title: string;
  first_message?: string;
  workspace: string;
  backend: string;
  updated_at: string;
  archived: boolean;
  live: boolean;
  state: ChatNow;
  ended?: ChatEnded;
  /** Messages of the phone that did not go out, for another reason than Stop (0.1.45). */
  unsent?: number;
  prs: Array<Pick<PrInfo, "url" | "number" | "state" | "draft" | "checks">>;
};
/**
 * A `permission` event for a remote client; `input` holds what the call does, in the core's words, whichever CLI asks.
 * `folder`: where it runs, when that is a folder inside the chat's. `computer` (0.1.40, T-327.4): only Studio may allow it,
 * because `blocked` (hard block, countdown, Bypass), it changes a file (`edit`), the phone does not get all it does (`tool`),
 * it runs outside the chat's folder (`folder`), or its text is masked, holds unseen characters or is too long (`text`).
 * Of a write or an edit since 0.1.48 (T-327.7): what it changes is not known for sure (`edit`), its file runs by itself or says what is
 * installed (`runs`), the change is masked (`secret`), too `long`, or has characters that do not show (`hidden`). To allow one,
 * `session.permission` needs `shown: true`: the client says that it shows `change`; without it `data.code` is `app_old`.
 * `risk.code` (0.1.41, T-327.3): the first risk code; `reason` is Vietnamese, the client words it in English by this code.
 */
export type PhonePermission = { type: "permission"; request_id: string; name: string; input: { command?: string; path?: string; pattern?: string; glob?: string; url?: string; query?: string }; folder?: string; computer?: "blocked" | "edit" | "tool" | "folder" | "text" | "runs" | "secret" | "long" | "hidden"; change?: PhoneChange; reason: string; risk?: Pick<PermissionRisk, "level" | "impact"> & { code?: string }; edit_path?: string };
/** `patch`: the file's change as `git diff-tree -p` writes it, masked; missing when it is too long or the file's name says that it holds secrets. */
export type PhoneChange = { kind: "added" | "modified" | "deleted"; added: number; removed: number; patch?: string };
/**
 * A record of `session.history` for a remote client (0.1.48, T-327.7): what turn `turn` changed. `files`: the first 300 of `total`; `added`,
 * `removed`: lines, missing for turns of an older version. `why`, and `look` for all files: what the core found worth a look, by name and kind alone.
 */
export type PhoneLookWhy = "runs" | "packages" | "tests" | "deleted";
export type PhoneTurnFiles = {
  type: "turn_files"; turn: number; total: number; added?: number; removed?: number; look?: Partial<Record<PhoneLookWhy, number>>;
  files: Array<{ path: string; change: "added" | "modified" | "deleted"; added?: number; removed?: number; kind?: "symlink" | "mode"; why?: PhoneLookWhy }>;
};
/** `session.turn_diff { session_id, turn, index }` (0.1.48): one file of it. Same right as `session.history`. `gone`: not kept any more. */
export type TurnDiffResult = { diff: string; masked?: true } | { too_big: true } | { secret_file: true } | { gone: true };
/**
 * `session.new` (0.1.42, T-327.5; remote clients only): a chat in a project the user allowed, always in Auto, and its first
 * message. The same `request_id` is the same chat, and the message goes out once. `sent: false`: the chat is there, but the
 * message did not run; `code` says why. A remote `session.create` for a chat that is not open answers `not_open`; then
 * `session.history` still reads it, with `opens_as`, the permission mode a `session.prompt` from there opens it in.
 * `images` (0.1.45): data URLs, at most 4; `text` may be empty with them. A remote `session.prompt { session_id, text, images?, request_id? }`
 * while a turn runs waits in line: `{ ok, turn, waiting: true }`. The same `request_id` is the same message.
 */
export type PhoneNewChatParams = { project: string; text: string; images?: string[]; request_id: string };
export type PhoneNewChatResult = { session_id: string; sent: boolean; message?: string; code?: string };
/** `locked`: masking changed the question or an option. An answer names them by their text, so it must be given in Studio. */
export type PhoneQuestion = { type: "question"; request_id: string; questions: Question[]; locked?: true };
/**
 * `session.states`: every open chat and the cards that wait in them, also of chats the client is not attached to.
 * Since 0.1.40 (T-327.4) a remote client answers a card with `session.permission
 * { session_id, request_id, decision: "allow_once" | "deny" }`, nothing else; `deny` always works. Refused with `data.code`
 * `approve_off`, `card_computer` or `app_old`; `{ ok: false }`: the card is not there any more.
 */
/** `steps` (0.1.48): where the AI is in its list, as in the `steps` event; `text`: that step. */
export type PhoneStates = { chats: Array<{ session_id: string; state: ChatNow; ended?: ChatEnded; unsent?: number; steps?: { current: number; total: number; text: string } }>; cards: Array<{ session_id: string; event: PhonePermission | PhoneQuestion }> };
/**
 * `pr.attach { session_id, url }` (0.1.27, T-194; local clients only): the user attaches a PR opened outside the
 * chat. Refused, nothing stored: `invalid_url` (not one github.com PR link), `no_folder` (the chat's folder is gone),
 * `no_repo` (no GitHub remote there), `other_repo` (the PR's repo is none of `repos`, the folder's GitHub remotes),
 * `not_found` / `gh_missing` / `gh_failed` (gh could not read it). `already` = this chat had it.
 */
export type PrAttachParams = { session_id: string; url: string };
export type PrAttachReason = "invalid_url" | "no_folder" | "no_repo" | "other_repo" | "not_found" | "gh_missing" | "gh_failed";
export type PrAttachResult = { ok: true; pr: PrInfo; already?: true } | { ok: false; reason: PrAttachReason; repos?: string[] };
/**
 * `pr.detach { session_id, url }` (0.1.28, T-259; local clients only): take a PR (`url` = `PrInfo.url`) off one chat,
 * attached by hand or opened by the chat. Other chats keep it; a PR without a chat leaves the list. GitHub is not
 * touched. `detached: false` = the chat did not have it.
 */
export type PrDetachParams = { session_id: string; url: string };
export type PrDetachResult = { detached: boolean };

/**
 * `pr.refresh { session_id, url?, force? }` (0.1.47, T-351.1; local clients only): read the chat's open PRs now (one of them
 * with `url`), leaving alone those read in the last 30 seconds unless `force`. Answers `{}` once read; what it found comes
 * with `pr.changed`, which is also sent when only `checked_at` moved.
 */
export type PrRefreshParams = { session_id: string; url?: string; force?: boolean };

/**
 * `session.overview { session_id }` (0.1.49, T-351.2; local clients only): the block at the top of Studio's history column.
 * Also for a chat of an earlier run. After a turn it waits for what the turn made to be written down.
 */
export type SessionOverview = {
  /** `null`: the chat's folder is gone. */
  environment: ChatEnvironment | null;
  /** Those with `view` first, then the others, each newest first; at most 500 of either (`cut`: there are more). */
  outputs: { files: ChatOutput[]; cut?: true };
  connectors: ChatConnector[];
  /** Since 0.1.51 (T-351.3), and later as the event `background`. Missing: nothing ran in the background, or its CLI does not say (agy). */
  background?: ChatBackground;
};
/**
 * `session.changes { session_id, scope, workspace? }` (0.1.63, T-372.4; local clients only): the files the chat changed, in all (`chat`) or in
 * its last finished turn (`turn`), each compared once from before its first change to after its last. One that is back as it was
 * is not there. `cut`: over 500 written by the AI's tools (`by: "tool"`), or over 500 others. `no_git`: outside git nothing is known.
 * `workspace`: the chat's project, read when the chat's own folder is gone (a discarded worktree).
 */
export type ChatChanges = { root?: string; files: ChatChangedFile[]; cut?: true; no_git?: true };
/**
 * `path`: from the repository's top folder (`root`, spelled like the chat's folder), with `/`. `by: "other"`: a command, the user or another chat, while the AI worked.
 * `kept`: `mixed`: may hold changes made between the turns that changed it too; `part`: the first changes are not kept; `gone`: none is (then no line counts).
 */
export type ChatChangedFile = { path: string; change: "added" | "modified" | "deleted"; by: "tool" | "other"; added?: number; removed?: number; kind?: "symlink" | "mode"; kept?: "mixed" | "part" | "gone" };
/** `session.changed_file { session_id, scope, path, workspace? }` (0.1.63): both versions of one of them. */
export type ChangedFileResult = { before: string; after: string } | { binary: true } | { too_big: true } | { gone: true };
/** `name`: the folder's name, for a worktree its repository's. `branch`, or `commit` (short) without one; neither outside git. `worktree`: a linked git worktree. */
export type ChatEnvironment = { folder: string; name: string; branch?: string; commit?: string; worktree?: true };
/**
 * A file the AI made in the chat that is still there. `path`: relative to the chat's folder with `/`, absolute outside it.
 * `view`: made to be looked at (document, picture, page, table). `session.output_path { session_id, path }` gives
 * `{ path }`, the file on disk, only for one of these.
 */
export type ChatOutput = { path: string; view?: true };
/** An outside tool server (MCP), as the chat's CLI reports it. None: it has none, does not say, or does not run. */
export type ChatConnector = {
  name: string;
  status: "connected" | "connecting" | "needs_auth" | "failed";
  /** One of the user's shared servers (0.1.60, T-379.5): `connected` is then the way to the core, which reaches the server only for a call. */
  shared?: true;
};

/**
 * What the chat's AI started and did not wait for. `running`: known only while its CLI runs. The numbers count what ended since the
 * chat was opened in this core: by itself, with an error, or stopped (by the user, or by the AI).
 * `session.stop_background { session_id, id }` (local clients only) ends one of `running`: `{ ok }`, `false` when it no longer runs.
 */
export type ChatBackground = { running: BackgroundTask[]; finished: number; failed: number; stopped: number };
/** `title`: the AI's own words for it, else the command. `command`: the command line. `since`: when it started, ms. */
export type BackgroundTask = { id: string; kind: "command" | "agent" | "other"; title: string; command?: string; since: number };

/**
 * An AI the chat's AI gave a task with `delegate` (0.1.68, T-372.7), from the call to its answer; read only. `goal`: at most 500
 * characters. `since` in ms. It never has a permission card (0.1.84, T-416). Local clients only:
 * `session.child { session_id, id }` → `ChildAiResult`; `session.stop_child { session_id, id }` → `{ ok }`: ends it alone, the chat's AI
 * is told and goes on; `false` when it was over already.
 */
export type ChildAi = { id: string; cli: string; goal: string; since: number };
/** `stopped`: by the user, it alone or with its chat. `why`: of one that failed. */
export type ChildAiEnd = { id: string; how: "finished" | "stopped" | "failed"; why?: string };
/** A tool's output is cut at 4000 characters, the arguments of a call at about 12,000 in all, one piece of text at 100,000. */
export type ChildAiEvent = Extract<SessionEvent, { type: "token" | "thinking" | "tool_start" | "tool_end" }>;
/** `events`: what it did so far (`cut`: the oldest are gone); a `child_event` with a `seq` after this one is newer. `child: null`: it is over. */
export type ChildAiResult = { child: ChildAi | null; events: ChildAiEvent[]; cut?: true; seq: number };

/** `session.fork` (0.1.16): new live session with the source's history cut like rewind; `chat.jsonl` is copied up to the cut (T-103.11). Result `{ session_id, ai_lost? }`; `ai_lost` (0.1.61): as for `session.rewind`. */
export type SessionForkParams = { session_id: string; keep_user_turns?: number; text?: string } & ShownMessages;

/** `records` omit `messages_replaced`. Pending permissions and staged diffs are not restored. */
export type SessionResumeResult = {
  summary: SessionSummary;
  permission: PermissionMode;
  records: LogRecord[];
};

/** Codes the core sends: the adapter's `BackendErrorCode` (`backends/types.ts`) plus the session's own. */
export type ErrorCode =
  | "auth_required"
  /** The provider wants the account verified before the AI may answer (0.1.74, T-417). */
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
  /** The AI it is about: set on `quota_exhausted` (T-103.7), `auth_required`, `rate_limited`, `overloaded`, `backend_not_found` (T-253), `network` (0.1.32), `api_error` (0.1.33: the API refused the request), `verify_required`. */
  cli?: string;
  /** Of `verify_required`: whose login the AI ran on. `saved`: an account added in Settings, not the one of the terminal. */
  account?: { email?: string; saved?: true };
};


/** Effort levels, weakest first. `auto` = send nothing (model default). */
export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";
export type Effort = "auto" | EffortLevel;
/** `session.create` also takes `effort?: Effort`. */
export type SetEffortParams = { session_id: string; effort: Effort };
/** `session.set_style`: applies from the next turn. */
export type SetStyleParams = { session_id: string; style: ResponseStyle };

export type ModelInfo = {
  id: string;
  label?: string;
  api_model?: string;
  tier: string;
  context_window: number;
  tools: boolean;
  vision: boolean;
  /** Levels this model accepts; empty = no effort control. */
  efforts?: EffortLevel[];
  /** Level marked "Recommended"; "" when `efforts` is empty. */
  default_effort?: EffortLevel | "";
  /** Provider id the picker groups by (`company-gateway`, `claude-api`, `claude-cli`). */
  provider?: string;
  provider_label?: string;
  provider_kind?: ProviderKind;
  /** False when the source cannot run now (no key, CLI missing). */
  available?: boolean;
  unavailable_reason?: string;
  /** Hidden from the picker until switched on in Settings (costly models, e.g. Fable). */
  opt_in?: boolean;
};

export type ProviderKind = "openai_compat" | "claude_api" | "claude_cli";
/** Auto slot, weakest first. Auto picks it from the mode and the purpose of the call. */
export type AutoSlot = "small" | "strong" | "frontier";

// ---- Saved CLI accounts (T-227): local clients only; no call or event carries a token ----

/** One saved account; `active` = the CLI's login file holds it now. `broken`: the saved copy cannot be opened (log in again). */
export type AccountView = { id: string; label: string; email?: string; active: boolean; broken?: boolean };
/** A CLI's accounts. `supported: false` → `reason`; `busy` = chats using it now (a switch waits for 0); `unsaved` = logged in with an account not saved yet; `shared` = the CLI can also use the login it shares with the terminal (`accounts.switch` with id `"shared"`), `same` (0.1.88) = the one of `accounts` that is the same account, so with the same limits. */
export type CliAccounts = { cli: BuiltInCli; supported: boolean; reason?: string; accounts: AccountView[]; unsaved?: { email?: string }; shared?: { active: boolean; email?: string; signedOut?: boolean; same?: string }; busy: number; /** As in `AiInfo`, of the account in use (0.1.75). */ needsVerify?: true; login?: AccountsLogin };
/**
 * A sign-in under way; `url` = the page to sign in at. `verify` (0.1.76, T-421): the provider wants the account verified first, `link` = there is a page to
 * open for it, `opened` = the user did; the link itself is in no call or event of the renderer. `checking`: signed in and saved, the AI is asked whether it
 * answers. `expect`: the account it has to be.
 */
export type AccountsLogin = { login_id: string; url?: string; expect?: string; verify?: { link: boolean; opened: boolean; /** The login is saved already: going on asks the AI again, without the browser (0.1.77, T-422). */ saved?: true; /** The user went on after an earlier page, and the provider still refuses (0.1.81, T-425). */ still?: true }; checking?: true };
/** `accounts.list`: `available: false` when the core has no key (outside Studio, safeStorage unavailable). */
export type AccountsListResult = { available: boolean; clis: CliAccounts[] };
export type AccountsSwitchParams = { cli: BuiltInCli; id: string };
export type AccountsSwitchResult = { ok: true; account: AccountView };
export type AccountsRenameParams = { cli: BuiltInCli; id: string; label: string };
/**
 * `session.set_account` (0.1.85, T-418.2): this chat alone goes on with account `id` of `accounts.list` (or `"shared"`) for `cli`, by default the AI it is
 * with; only Claude and Codex. Other chats are not stopped. Refused with `data.code` `chat_busy` while it works, and `background` (`count` commands still run
 * in its background, and may end) unless `force`. Result `{ ok: true }`. Once chosen, `accounts.switch` does not change it for this chat.
 */
export type SessionSetAccountParams = { session_id: string; cli?: BuiltInCli; id: string; force?: boolean };
/** Forgets Studio's copy only; the CLI's own login is not touched. */
export type AccountsRemoveParams = { cli: BuiltInCli; id: string };
/** Starts the CLI's login in an empty temp folder; progress comes as `accounts.login` events. */
export type AccountsAddParams = { cli: BuiltInCli; /** Email of the account to sign in to again (0.1.76, agy only): another one is refused (`other_account`), and not saved. */ expect?: string };
export type AccountsAddResult = { login_id: string };
export type AccountsAddCancelParams = { cli: BuiltInCli; /** Only this sign-in, not one opened since (0.1.76). */ login_id?: string };
/** `accounts.verify_link` (0.1.76, T-421): the page of the `verify` step. Studio main asks, opens it (`https://accounts.google.com/` only) and tells the renderer `{ opened: true }`. Error `no_link`: there is none any more. */
export type AccountsVerifyLinkParams = { cli: BuiltInCli; login_id: string };
export type AccountsVerifyLinkResult = { url: string };
/** `accounts.verify_continue` (0.1.76, T-421): the user is done there; asks the AI again when the login is saved (0.1.77), else signs in once more, under the same `login_id`. */
export type AccountsVerifyContinueParams = { cli: BuiltInCli; login_id: string };
/**
 * `accounts.verify` (0.1.75, T-417), of the card of a `verify_required` error with its `account`, or of agy's `auth_required` with `{}` (agy counts as signed out until the account is verified): runs `agy` in a terminal of the chat, where it
 * shows the link; from there on as a run of `terminal.run`. One per chat: asked again, it is the one that runs. `other_account`: the
 * terminal is not signed in to that account, or it is one of Settings.
 */
export type AccountsVerifyParams = { cli: "agy"; account: { email?: string; saved?: true }; session_id: string; run_id: string; cols?: number; rows?: number };
export type AccountsVerifyResult = { state: "started"; run: TerminalRun } | { state: "no_folder" | "too_many" | "other_account" };
/** `accounts.verify_check` (0.1.75, T-417): asks the AI one short question outside every chat (some of its quota, up to 90 s). `ok`: it answered, `needsVerify` is gone (unless an AI process that started later was refused), and if it was there every chat opens the AI anew. */
export type AccountsVerifyCheckParams = { cli: "agy" };
export type AccountsVerifyCheckResult = { state: "ok" } | { state: "refused"; /** `verify`: still to be verified. `login`: signed out, as agy also says while its own screen waits for "Retry". */ why: "verify" | "login" | "quota" | "failed"; detail?: string };
/** `accounts.login` notification (Studio main forwards it to the renderer as `{ accounts_login }`). */
export type AccountsLoginEvent = { cli: BuiltInCli; login_id: string } & ({ status: "url"; url: string } | /** 0.1.76, as in `AccountsLogin`. */ { status: "verify"; link: boolean; opened: boolean; saved?: true; still?: true } | /** 0.1.76 */ { status: "checking"; account: AccountView } | { status: "done"; account: AccountView; /** Whether the AI answers on it (0.1.76, agy only); saved either way. */ check?: AccountsVerifyCheckResult } | { status: "failed"; reason: string; /** The CLI's own words, secrets masked. */ detail?: string });
/** Error `data.code` of a refused `accounts.*` call. */
export type AccountsErrorCode = "unavailable" | "unsupported" | "busy" | "switching" | "login_running" | "no_link" | "not_found" | "not_logged_in";

// ---- Shared MCP servers (T-379.1, 0.1.57; 0.1.60, T-379.5: `allowed`, `mcp.tools`, `mcp.check_cancel`, `mcp.revoke`, and `mcp.check` takes a `revision`): local clients only; no call or event carries a secret ----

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

// ---- Away jobs (T-280.3): local clients; what the phone gets is further down. One job at a time; the AI works in the Windows sandbox, the core runs the checks ----

/** The AI of an away job (0.1.37; before that always Claude; `agy`: 0.1.38). */
export type JobCli = BuiltInCli;
/** `needs_you`, `stopped`, `failed` and `interrupted` may still have a result, marked unfinished. */
export type JobState = "running" | "done" | "needs_you" | "stopped" | "failed" | "interrupted";
/** `waiting`: for the AI (`JobRecord.wait` says why); the job still runs. */
export type JobStep = "preparing" | "copying" | "working" | "waiting" | "checking" | "collecting" | "cleaning";
/** Why a job is over without being done, or paused. `question` (paused since 0.1.34): `detail` is the AI's question; `wall`, `sandbox`: `detail` names the parts. `network`, `overloaded` (0.1.31, paused): the AI was not back in the 8 hours a job may wait. */
export type JobReason = "question" | "no_report" | "too_many_rounds" | "nothing_changed" | "not_deliverable" | "checks_failed" | "time" | "disk" | "quota" | "auth" | "network" | "overloaded" | "ai_failed" | "wall" | "sandbox" | "repository" | "user" | "core_stopped" | "internal";
/** `met` is what the AI says; `JobChecks` is what the core saw. */
export type JobCriterion = { text: string; met: boolean; note?: string };
/** `symlink`: it is or was a link to somewhere else. `mode`: only its permissions differ. */
export type JobFileChange = { path: string; change: "added" | "modified" | "deleted"; added: number; removed: number; kind?: "symlink" | "mode" };
/** `unchecked`: no command ran, so nothing is proven. `changed`: files the checks themselves changed, not in the result. `stale`: the result is a later state of the files than the one checked. */
export type JobChecks = { state: "passed" | "failed" | "unchecked"; results: Array<{ command: string; ok: boolean; exit_code?: number | null; ms: number; output: string }>; changed: string[]; tree?: string; stale?: boolean };
/** One commit on `base` at `refs/silence/jobs/<id>` of the user's repository, on no branch until `job.branch` (`branch`). `ignored`: ignored files the checks may have used besides `node_modules`. `push` (0.1.34): what of it is on GitHub. `push_error` (0.1.36): why the last try ended early; with neither it nor `pushed`, `push` is a try the core died in. */
export type JobResult = { ref: string; commit: string; files: JobFileChange[]; finished: boolean; ignored: string[]; branch?: string; push?: JobPush; push_error?: JobPushProblemCode | "internal" };
/** `repo`: `owner/name`. Not `pushed`: a push that was tried. `pushed` without `pr`: the branch is there, its pull request is not yet; `job.push` once more opens it. */
export type JobPush = { repo: string; branch: string; base: string; pushed?: true; pr?: { url: string; number: number } };
/** `why` (0.1.31): no connection to the AI, or its servers are overloaded or do not answer; not there: its usage limit. `until`: when the AI says its limit is back; `retry_at`: when 5ilence tries again (the limit: every hour when the AI does not say; else every 15 minutes). ISO times. */
export type JobWait = { why?: "network" | "overloaded"; since: string; until?: string; retry_at: string };
/**
 * `in_sandbox`: its files could not be taken out yet; the next job tries again, `job.discard { leftovers_only: true }` lets go of them.
 * `paused` (0.1.30, always with `needs_you` and `in_sandbox`): the job can go on with `job.resume`; until then it keeps the sandbox and no other job starts.
 */
export type JobRecord = {
  v: 1; id: string; root: string; project: string; title: string; goal: string; criteria: JobCriterion[]; /** 0.1.37 */ cli: JobCli; model?: string; effort?: string; state: JobState; step: JobStep; created_at: string; ended_at?: string; base?: string; git_dir?: string;
  reason?: JobReason; detail?: string; summary?: string; checks?: JobChecks; result?: JobResult; in_sandbox?: boolean; wait?: JobWait; paused?: true; account?: string; refused: number; usage: { input: number; output: number; usd: number };
};
export type JobSummary = Omit<JobRecord, "goal" | "summary" | "checks" | "result"> & { checks?: JobChecks["state"]; result?: { ref: string; commit: string; finished: boolean; files: number }; /** Its files are being taken out of the sandbox right now. */ rescuing?: boolean; /** When the core removes the job and its result by itself. */ expires_at?: string };
export type JobEvent = { ts: string; kind: "step" | "message" | "say" | "tool" | "refused" | "check" | "problem"; text: string };
/** `ai_missing`, `ai_signed_out` (0.1.37): the program of the chosen AI is not on this PC, or it is not signed in inside the sandbox (Claude too since 0.1.52). A sign-in that runs out later pauses the job with `auth`. */
export type JobProblemCode = "sandbox_missing" | "sandbox_broken" | "git_missing" | "node_missing" | "not_git" | "no_commit" | "shallow" | "partial" | "submodules" | "lfs" | "git_failed" | "config_unapproved" | "config_changed" | "verify_broken" | "ai_missing" | "ai_signed_out" | "busy" | "work_kept";
/** `fix` (0.1.52, T-286): what the user can press for it in Studio: `sandbox.install` (put it up, go on with an installation that was cut off, repair it) or `sandbox.sign_in`. */
export type JobProblem = { code: JobProblemCode; message: string; fix?: "install" | "finish" | "repair" | "sign_in" };
/** `job.check { workspace, cli? }`: `cli` (0.1.37) = the AI the job would go to, default Claude; `uncommitted` = files whose changes stay behind; `checks` = where the check commands come from. */
export type JobCheckResult = { ready: boolean; problems: JobProblem[]; root?: string; git_dir?: string; base?: string; uncommitted: number; checks: "user" | "repo" | "none"; job?: string };
/** `job.start`: 1–5 criteria; `cli` (0.1.37), default Claude; `model` and `effort` are that AI's. Refused: error with `data.problems: JobProblem[]`. */
export type JobStartParams = { workspace: string; goal: string; criteria: string[]; title?: string; cli?: JobCli; model?: string; effort?: EffortLevel };
export type JobStartResult = { id: string };
/** `job.list`: newest first; the caller gets `job.changed` from then on. */
export type JobListResult = { jobs: JobSummary[] };
/** Why a file of a result should be read before taking it; judged by its path, not a complete list. */
export type JobWatchFile = { path: string; why: "runs" | "link" | "packages" | "tests" | "check_config" };
/** `job.get { id }`: `result.branch` only while that branch exists. `left_ms` (0.1.34): work time a paused job still has; going on does not start it anew. `rescuing` (0.1.35): its files are being taken out of the sandbox right now. `pushing` (0.1.36): its result is on its way to GitHub. */
export type JobGetResult = { job: JobRecord; events: JobEvent[]; watch: JobWatchFile[]; left_ms?: number; rescuing?: true; pushing?: true };
/** `job.diff { id, index }`: unified diff of `result.files[index]`; `too_big` over 400000 characters. The only safe way to read it: plain `git diff` may hand the AI's files to other programs. */
export type JobDiffParams = { id: string; index: number };
export type JobDiffResult = { diff: string } | { too_big: true };
/** `job.branch { id, name }`: a new branch at the result's commit; refuses a name that is taken, checks nothing out. */
export type JobBranchParams = { id: string; name: string };
export type JobBranchResult = { branch: string };
/** `job.stop { id }`: its files so far still come out. A paused job ends with it: `stopped`, and the sandbox is free. */
export type JobStopResult = { stopping: boolean };
/** `job.resume` (0.1.30): go on with a paused job in the same conversation. `answer` (0.1.34, at most 20000 characters): needed when `reason` is `question`, refused else. Refused: error with `data.problems`. */
export type JobResumeParams = { id: string; answer?: string };
export type JobResumeResult = { ok: true };
/** `phone_*` (0.1.36): only for the phone, what the user has to see in Studio first: own commits that go along, files that run by themselves, more files than it lists. */
export type JobPushProblemCode = "no_origin" | "not_github" | "gh_missing" | "gh_signed_out" | "no_access" | "offline" | "github_failed" | "empty_repository" | "branch_taken" | "nothing_new" | "too_many_commits" | "too_large" | "push_failed" | "changed" | "secrets" | "phone_unpushed" | "phone_runs" | "phone_files";
/** Where something that looks like a secret is, never what. No `file`: in the text of the commit; no `commit` either: in that of the pull request. */
export type JobPushSecret = { file?: string; line?: number; commit?: string; kind: string };
/**
 * `job.push_check { id }` (0.1.34): what `job.push` would send to GitHub, for a job that is over. Changes nothing. `unpushed`: commits of the user that go along because GitHub has them on no branch; `more`: how many commits the pull request shows as well, on GitHub but not in `base` (counted to 200);
 * `runs`: files of the result that run by themselves; `pushed`: only the pull request is missing. `token` only when `ready`.
 */
export type JobPushPlan = {
  ready: boolean; problem?: { code: JobPushProblemCode; message: string }; repo?: string; public?: boolean; branch?: string; base?: string;
  unpushed: Array<{ commit: string; title: string; date: string }>; more: number; runs: string[]; secrets: JobPushSecret[]; title: string; body: string; pushed?: true; token?: string;
};
/** `job.push`: pushes the result to a new branch and opens a draft pull request, when the plan is still the one of `token`; after a failure it goes on where it stopped. Answers with the finished `JobPush`. */
export type JobPushParams = { id: string; token: string };
export type JobDiscardParams = { id: string; leftovers_only?: boolean };
/** `kept_ref`: the project's folder is not there any more, so the result stays in its repository under this ref. */
export type JobDiscardResult = { ok: true; kept_ref?: string };
export type JobChangedEvent = { id: string; job: JobSummary } | { id: string; gone: true };

// Installing the sandbox and signing an AI in there (0.1.52, T-286). Local clients only, and only for a button the user pressed.
/** `step`: of an installation, as its program names it; not there while Windows asks for permission. `place`, `seen`: the drive it walks and the files seen. `url`: the sign-in page to open in the user's browser; the AI's program hears from the browser itself, no code comes back through here. */
export type SandboxSetupNow = { kind: "install" | "sign_in"; cli?: JobCli; started_at: string; step?: string; place?: string; seen?: number; url?: string };
export type SandboxSetupReason = "refused" | "other_account" | "interrupted" | "cancelled" | "timeout" | "no_link" | "sandbox" | "failed";
/** How the last one ended. `refused`: no to the Windows prompt. `other_account`: answered as another Windows user. `interrupted`: the installation stopped without a word; it can go on. `no_link`: the AI's program gave no page to open. */
export type SandboxSetupEnd = { kind: SandboxSetupNow["kind"]; cli?: JobCli; ok: boolean; at: string; reason?: SandboxSetupReason; detail?: string };
/** `sandbox.setup`, `sandbox.install`, `sandbox.sign_in { cli }`, and the notification `sandbox.changed`, which the caller of `sandbox.setup` gets from then on. `program`: what Windows will ask about; `null`: this copy of 5ilence cannot install. */
export type SandboxSetupState = { now: SandboxSetupNow | null; last: SandboxSetupEnd | null; program: string | null };
/** `sandbox.check`: what is wrong with the sandbox itself. */
export type SandboxCheckResult = { problem: JobProblem | null };
/** `sandbox.cancel`: calls a sign-in off; an installation cannot be. */
export type SandboxCancelResult = { cancelled: boolean };

// ---- Remote control: turning the phone's access on and pairing it (0.1.44, T-345): `remote.*`, local clients only ----

/** What the phone says it is; only for the words in Studio. */
export type PhoneKind = "iphone" | "ipad" | "android" | "other";
/** Tailscale on this computer. `starting`: on its way by itself; `approval`: the network's admin has to let this computer in; `https`: certificates are not allowed yet; `taken` / `public`: port 443 serves something else / is open to the internet; `not_served`: nothing leads to 5ilence yet. */
export type RemoteNetState = "missing" | "signed_out" | "approval" | "off" | "starting" | "https" | "taken" | "public" | "not_served" | "error" | "ready";
/**
 * `remote.status`; the caller gets `remote.changed` with the same from then on. `error`: why it is not listening. `address`: what the phone
 * opens. `net`: Tailscale; missing: not looked yet (`net_pending`), or this core does not look after it. `net.working`: doing what the user
 * just asked for; `net.phone`: a phone of the same user is in the network; `net.url`: where the user allows certificates.
 * `paired_at`, `device`: the phone that may connect. `pairing_until`: until then a phone may ask. `asking`: one that waits for Allow, with the number it shows.
 */
export type RemoteStatusResult = {
  enabled: boolean; listening: boolean; port: number; error?: string; address?: string; connected: boolean;
  net?: { state: RemoteNetState; working: boolean; phone: boolean; url?: string; error?: string }; net_pending?: true;
  paired_at?: number; device?: PhoneKind; pairing_until?: number;
  asking?: { id: string; number: number; device: PhoneKind; until: number };
  push: { on: boolean; error?: string };
};
/** `pairing`: let a phone ask, or stop that. `unpair`: throw the paired phone out. `connect`: bring Tailscale in order now; `enabled: true` does so too, and opens the pairing when no phone is paired. */
export type RemoteSetParams = { enabled?: boolean; pairing?: boolean; unpair?: true; connect?: true; open_tailscale?: true };
/** `id`: of `asking`; `answered: false`: that question was over. */
export type RemoteAnswerParams = { id: string; allow: boolean };
export type RemoteAnswerResult = RemoteStatusResult & { answered: boolean };

// ---- Who does handed-over work (0.1.71, T-413): `role.list`, `role.set`, local clients only ----

/** `review`: looks at a change when the user asks; `research`: finds something out. */
export type RoleId = "review" | "research";
/**
 * No `model` / `effort`: the default of that AI. `auto` (0.1.73, T-414), `research` only: the AI of a chat may hand reading to it without being
 * asked. Left out of `role.set` it stays as it was for the same AI, and is off for another.
 */
export type RolePick = { cli: CliId; model?: string; effort?: "low" | "medium" | "high" | "xhigh" | "max"; auto?: boolean };
/** A role without a pick: the AI of the chat, with the chat's model. `broken`: the table cannot be read, so no role has one until it can be or one is set. */
export type RoleListResult = { roles: Partial<Record<RoleId, RolePick>>; broken?: true };
/** `null`: the AI of the chat again. Answers with `RoleListResult`. */
export type RoleSetParams = { role: RoleId; pick: RolePick | null };

// ---- What the phone may do (0.1.35, T-280.7): `phone.settings`, `phone.set`, local clients only ----

/** `pin` (0.1.36): what the phone needs to push a result; `locked` after 5 wrong tries, until a new one is set or it is removed. */
export type PhonePinState = "none" | "set" | "locked";
/** `chats`: the phone may write in chats that are open in Studio; `approve` (0.1.40): and allow the steps they wait for. `broken`: the file cannot be read, so nothing is allowed until it can be or `reset`. */
export type PhoneSettingsResult = { projects: Array<{ id: string; name: string; folder: string }>; chats: boolean; approve: boolean; pin: PhonePinState; broken?: true };
/** `allow`: a folder of the project (one line for each repository); `remove`: the `id` of a line; `pin`: 6 to 12 digits, not `111111` or `123456`; `remove_pin` (T-319): forget it, its lock too. Answers with `PhoneSettingsResult`. */
export type PhoneSetParams = { chats?: boolean; approve?: boolean; allow?: string; remove?: string; reset?: true; pin?: string; remove_pin?: true };

// ---- Away jobs and notices on the phone (0.1.29, T-280.10): what a remote client gets from `job.list`, `job.get`, `job.diff`, `job.stop` ----
// Chosen fields, secrets masked as [REDACTED]. A remote client gets no `job.changed`: it asks again while it is on screen.

export type PhoneJobSummary = Pick<JobSummary, "id" | "project" | "title" | "cli" | "state" | "step" | "reason" | "created_at" | "ended_at" | "checks" | "in_sandbox" | "rescuing" | "wait" | "paused"> & { result?: { finished: boolean; files: number } };
export type PhoneJobListResult = { jobs: PhoneJobSummary[] };
/** `result.files`: the first 300 of `total`; the place in the list is the `index` of `job.diff`. */
export type PhoneJob = Pick<JobRecord, "id" | "project" | "title" | "goal" | "criteria" | "cli" | "model" | "effort" | "state" | "step" | "reason" | "detail" | "summary" | "created_at" | "ended_at" | "in_sandbox" | "refused" | "wait" | "paused"> & { checks?: Pick<JobChecks, "state" | "stale" | "results" | "changed">; result?: Pick<JobResult, "finished" | "files" | "ignored" | "branch" | "push" | "push_error"> & { total: number } };
/** `events`: the last 40, each cut at 1000 characters. `allowed` (0.1.35): its project may be used from the phone; without it `job.resume`, `job.push_check` and `job.push` are refused. */
export type PhoneJobGetResult = { job: PhoneJob; events: JobEvent[]; watch: JobWatchFile[]; allowed: boolean; left_ms?: number; rescuing?: true; pushing?: true };
/** `masked`: something in it is hidden, line for line. `secret_file`: a file such as `.env`, whose changes stay on the computer. */
export type PhoneJobDiffResult = { diff: string; masked?: true } | { too_big: true } | { secret_file: true };

/** `core.info` of a remote client (`chats`: 0.1.35; `approve`: 0.1.40), as in `PhoneSettingsResult`. */
export type PhoneCoreInfo = { version: string; chats: boolean; approve: boolean };
/** `job.projects` (0.1.35, remote): the projects the user allowed, and the model and effort a job there would get: those of the last one with Claude, and (`codex`, 0.1.37; `agy`, 0.1.38) with those. */
export type PhoneProjectsResult = { projects: Array<{ id: string; name: string; model?: string; effort?: string; codex?: { model?: string; effort?: string }; agy?: { model?: string; effort?: string } }> };
/** `job.check { project, cli? }` of a remote client (0.1.35; `cli`: 0.1.37). `start`: the commit a job would begin from; `on_github`: a hint, as of the last fetch. */
export type PhoneJobCheckResult = { ready: boolean; problems: JobProblemCode[]; uncommitted: number; checks: "user" | "repo" | "none"; job?: string; start?: { branch?: string; title: string; on_github: boolean } };
/** `job.start` of a remote client (0.1.35): the same `request_id` (hex and `-`, 8–64) with the same order is the same job, with another it is refused. `default_model`: not the model of the last job. `cli` (0.1.37): default Claude. */
export type PhoneJobStartParams = { project: string; goal: string; criteria: string[]; request_id: string; default_model?: true; cli?: JobCli };
/** `job.resume` of a remote client (0.1.35): `asked` = `ended_at` of the pause on the screen. */
export type PhoneJobResumeParams = { id: string; asked?: string; answer?: string };
/** `job.push_check` of a remote client (0.1.36). `title`, `body`: only when `ready`, word for word; all other texts are masked. `runs`: the first 300. */
export type PhonePushPlan = Pick<JobPushPlan, "ready" | "repo" | "public" | "branch" | "base" | "unpushed" | "more" | "runs" | "secrets" | "pushed" | "token"> & { problem?: JobPushProblemCode; title?: string; body?: string; pin: PhonePinState };
/** `job.push` of a remote client (0.1.36): the PIN every time, looked at before all else. */
export type PhonePushParams = { id: string; token: string; pin: string };
/** With `pin_wrong`, `data.left` says how many tries are left. */
export type PhonePinErrorCode = "pin_missing" | "pin_format" | "pin_wrong" | "pin_locked";
/** `data.code` of an error of `job.*`, `session.prompt` (`chats_off`) for a remote client (0.1.35). The message is for people who read logs; it names no folder. */
export type PhoneErrorCode = JobProblemCode | JobPushProblemCode | PhonePinErrorCode | "no_job" | "not_paused" | "answer_needed" | "not_asked" | "answer_secret" | "asked_changed" | "request_reused" | "folder_gone" | "not_allowed" | "chats_off" | "no_images" | "waiting_full" | "chat_bypass" | "chat_busy" | "limit_over" | "ai_unusable" | "reply_over" | "invalid" | "internal";

/** `push.status { endpoint? }`: `key` = the core's public key for `pushManager.subscribe`; `phone` = who gets the notices, seen from the caller; `gone` = its subscription is dead. */
export type PushStatusResult = { key: string; phone: "this" | "other" | "none" | "gone" };
/** `push.subscribe`: `PushSubscription.toJSON()`; takes the place of the phone before. Refused for hosts that are no browser's push service. */
export type PushSubscribeParams = { subscription: { endpoint: string; keys: { p256dh: string; auth: string } } };
/** `push.unsubscribe`, `push.test`. */
export type PushEndpointParams = { endpoint: string };
export type PushTestResult = { ok: true } | { ok: false; error: string };
