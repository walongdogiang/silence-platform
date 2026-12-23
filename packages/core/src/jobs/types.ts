// Records of away jobs (T-280.3), as stored and as sent to Studio. Copy for clients: packages/protocol → "Away jobs".
import type { CheckResult } from "../verify/verify.js";
import type { FileChange } from "./repo.js";

/** `needs_you`, `stopped`, `failed` and `interrupted` may still have a result, marked unfinished. */
export type JobState = "running" | "done" | "needs_you" | "stopped" | "failed" | "interrupted";
export type JobStep = "preparing" | "copying" | "working" | "checking" | "collecting" | "cleaning";

/** Why a job ended without being done, or could not start. */
export type JobReason =
  | "question" // the AI is stuck and asks
  | "no_report" // it did not say how far it is, twice
  | "too_many_rounds"
  | "nothing_changed" // it said done, twice, with an unchanged folder
  | "not_deliverable" // it left something git cannot take
  | "checks_failed"
  | "time"
  | "quota"
  | "auth"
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
}

export interface JobRecord {
  v: 1;
  id: string;
  /** Top folder of the user's checkout. */
  root: string;
  project: string;
  title: string;
  goal: string;
  criteria: JobCriterion[];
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
  /** Account Claude worked with. */
  account?: string;
  refused: number;
  usage: { input: number; output: number; usd: number };
}

/** A job in a list and in `job.changed`. */
export type JobSummary = Omit<JobRecord, "goal" | "summary" | "checks" | "result"> & {
  checks?: JobChecks["state"];
  result?: Pick<JobResult, "ref" | "commit" | "finished"> & { files: number };
  /** The core is taking its files out of the sandbox right now. */
  rescuing?: boolean;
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
  | "busy"
  /** Files of an earlier job are still in the sandbox and could not be taken out: `job.discard` throws them away. */
  | "work_kept";

export interface JobCheck {
  ready: boolean;
  problems: Array<{ code: JobProblemCode; message: string }>;
  root?: string;
  git_dir?: string;
  base?: string;
  /** Files whose changes would stay behind. */
  uncommitted: number;
  /** Where the check commands come from. */
  checks: "user" | "repo" | "none";
  /** The job that is running, or whose files are still in the sandbox. */
  job?: string;
}
