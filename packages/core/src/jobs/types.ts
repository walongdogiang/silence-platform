// Records of away jobs (T-280.3), as stored and as sent to Studio. Copy for clients: packages/protocol → "Away jobs".
import type { JobCli } from "./ai.js";
import type { CheckResult } from "../verify/verify.js";
import type { JobPush, PushProblemCode } from "./publish.js";
import type { FileChange } from "./repo.js";

/** `needs_you`, `stopped`, `failed` and `interrupted` may still have a result, marked unfinished. */
export type JobState = "running" | "done" | "needs_you" | "stopped" | "failed" | "interrupted";
export type JobStep = "preparing" | "copying" | "working" | "waiting" | "checking" | "collecting" | "cleaning";

/** Why a job ended without being done, or could not start. */
export type JobReason =
  | "question" // the AI is stuck and asks; paused until the user answers (T-280.6)
  | "no_report" // it did not say how far it is, twice
  | "too_many_rounds"
  | "nothing_changed" // it said done, twice, with an unchanged folder
  | "not_deliverable" // it left something git cannot take
  | "checks_failed"
  | "time"
  | "disk"
  | "quota"
  | "auth"
  | "network" // the AI could not be reached for as long as the job may wait
  | "overloaded" // nor did its servers answer
  | "ai_failed"
  | "wall"
  | "sandbox"
  | "repository"
  | "user"
  | "core_stopped"
  | "internal";

export interface JobCriterion {
  text: string;
  /** What the AI says; the checks are the core's. */
  met: boolean;
  note?: string;
}

export interface JobChecks {
  /** `unchecked`: no command ran, so nothing is proven. */
  state: "passed" | "failed" | "unchecked";
  results: CheckResult[];
  /** Files the checks themselves changed; they are not in the result. */
  changed: string[];
  /** Tree the checks ran on. */
  tree?: string;
  /** The result holds a later state of the files than the one the checks saw. */
  stale?: boolean;
}

export interface JobResult {
  ref: string;
  commit: string;
  files: FileChange[];
  /** False: what was there when the job ended early. */
  finished: boolean;
  /** Ignored files in the AI's folder besides `node_modules`: checks may have used them, the commit has not. */
  ignored: string[];
  /** Branch the user made from it. */
  branch?: string;
  /** What of it is on GitHub (T-280.6). */
  push?: JobPush;
  /** Why the last try to get it there ended early (T-280.14). Without it and without `pushed`, `push` is a try the core died in. */
  push_error?: PushProblemCode | "internal";
}

/** The job waits for its AI (`step: "waiting"`). */
export interface JobWait {
  /** Not there: the AI's usage limit is reached (T-280.4). Else no connection, or overloaded servers (T-280.11). */
  why?: "network" | "overloaded";
  since: string;
  /** When the AI says the limit is back. */
  until?: string;
  /** When 5ilence tries again. */
  retry_at: string;
}

export interface JobAnswer {
  question: string;
  answer: string;
}

/** What the core keeps to take a job up again (T-280.4). The phone does not get it. */
interface JobMemory {
  /** The order of the phone that began it (T-280.7): sent again, it is this job. `hash`: of what was ordered. */
  request?: { id: string; hash: string };
  /** The AI's conversation, in the sandbox home. */
  session?: string;
  /** Time the AI and the checks used, and time spent waiting for it, over all restarts. */
  worked_ms?: number;
  waited_ms?: number;
  /** `worked_ms` when the AI began to owe an answer. When none comes, the time since then was waiting (T-280.11). */
  asked_ms?: number;
  /** Restarts of the core it went on after by itself. */
  restarts?: number;
  /** How it ends, known while its files are still being collected: cut off there, it does not go on. */
  ending?: { state: Exclude<JobState, "running">; reason?: JobReason; detail?: string; paused?: true };
  /** The files of a paused job are in its result already. */
  collected?: true;
  /** The sandbox could not be emptied after it. */
  uncleaned?: true;
  /** What the AI asked so far, with the user's answers (T-280.6). */
  answers?: JobAnswer[];
  /** The AI may not have the last answer yet: it is said again with every message, until a turn ended after it. */
  unsent?: true;
}

export interface JobRecord extends JobMemory {
  v: 1;
  id: string;
  /** Top folder of the user's checkout. */
  root: string;
  project: string;
  title: string;
  goal: string;
  criteria: JobCriterion[];
  cli: JobCli;
  model?: string;
  effort?: string;
  state: JobState;
  step: JobStep;
  created_at: string;
  ended_at?: string;
  /** Commit the job started from. */
  base?: string;
  /** The repository `root` belongs to, which outlives a worktree. */
  git_dir?: string;
  reason?: JobReason;
  wait?: JobWait;
  /** A `needs_you` job that can go on (`job.resume`; with an answer when `reason` is `question`). Its files and conversation keep the sandbox: no other job starts. */
  paused?: true;
  /** More on `reason`: the question, the parts of the wall, git's words. */
  detail?: string;
  /** The AI's last words, without its report block. */
  summary?: string;
  checks?: JobChecks;
  result?: JobResult;
  /** Its files are still in the sandbox: they are taken out before the sandbox is emptied, or thrown away with `job.discard`. */
  in_sandbox?: boolean;
  /** Only on the disk: Studio was closed while it ran, so its end is no news (T-280.10). */
  closed?: true;
  /** Account the AI worked with. */
  account?: string;
  refused: number;
  usage: { input: number; output: number; usd: number };
}

/** Where a new job would begin, for somebody who does not see the checkout (T-280.7). */
export interface JobStartPoint {
  /** Not there: no branch is checked out. */
  branch?: string;
  title: string;
  /** A branch of `origin` had it at the last fetch. A hint: GitHub is not asked. */
  on_github: boolean;
}

/** A job in a list and in `job.changed`. */
export type JobSummary = Omit<JobRecord, "goal" | "summary" | "checks" | "result" | keyof JobMemory> & {
  checks?: JobChecks["state"];
  result?: Pick<JobResult, "ref" | "commit" | "finished"> & { files: number };
  /** The core is taking its files out of the sandbox right now. */
  rescuing?: boolean;
  /** When the core removes the job and its result by itself. */
  expires_at?: string;
};

export interface JobEvent {
  ts: string;
  kind: "step" | "message" | "say" | "tool" | "refused" | "check" | "problem";
  text: string;
}

export type JobProblemCode =
  | "sandbox_missing"
  | "sandbox_broken"
  | "git_missing"
  | "node_missing"
  | "not_git"
  | "no_commit"
  | "shallow"
  | "partial"
  | "submodules"
  | "lfs"
  | "git_failed"
  | "config_unapproved"
  | "config_changed"
  | "verify_broken"
  /** The program of the chosen AI is neither on this PC nor in the sandbox (Codex, agy). */
  | "ai_missing"
  /** The chosen AI is not signed in inside the sandbox (asked before a job; when a sign-in runs out later, the job pauses with `auth`). */
  | "ai_signed_out"
  | "busy"
  /** Files of an earlier job are still in the sandbox and could not be taken out: `job.discard` throws them away. */
  | "work_kept";

/** What the user can press for a problem (T-286): put the sandbox up, go on with an installation that was cut off, repair it, sign the AI in. */
export type JobFix = "install" | "finish" | "repair" | "sign_in";
export interface JobProblem {
  code: JobProblemCode;
  message: string;
  fix?: JobFix;
}

/** What Studio does to the sandbox right now, for the user who pressed a button (T-286). */
export interface SetupNow {
  kind: "install" | "sign_in";
  /** Whose sign-in. */
  cli?: JobCli;
  started_at: string;
  /** Of an installation, as its program names it. Not there: Windows still asks for permission. */
  step?: string;
  /** The drive or folder it walks, and how many files it saw there. */
  place?: string;
  seen?: number;
  /** The sign-in page, for the user's browser. Only Studio gets it; it is in no log. */
  url?: string;
}
/** `refused`: no to the Windows prompt. `other_account`: yes, but as another Windows user. `interrupted`: it stopped without a word. `no_link`: the AI's program gave no page to open. */
export type SetupReason = "refused" | "other_account" | "interrupted" | "cancelled" | "timeout" | "no_link" | "sandbox" | "failed";
export interface SetupEnd {
  kind: SetupNow["kind"];
  cli?: JobCli;
  ok: boolean;
  at: string;
  reason?: SetupReason;
  detail?: string;
}
export interface SetupState {
  now: SetupNow | null;
  last: SetupEnd | null;
  /** The program Windows will ask about; `null`: this copy of 5ilence has none. */
  program: string | null;
}

export interface JobCheck {
  ready: boolean;
  problems: JobProblem[];
  root?: string;
  git_dir?: string;
  base?: string;
  /** Files whose changes would stay behind. */
  uncommitted: number;
  /** Where the check commands come from. */
  checks: "user" | "repo" | "none";
  /** The job that is running, or a paused one that keeps the sandbox. */
  job?: string;
}
