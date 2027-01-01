// Away jobs (T-280.3, docs/security/permissions.md → Việc vắng mặt): one at a time, an AI (Claude, Codex, agy) works in the sandbox, the core
// checks, the result is one commit at `refs/silence/jobs/<id>`. Not a chat: SessionManager runs git, snapshots, terminals
// and file reads in the chat's folder as the real user, and this folder belongs to the AI.
//
// The files of a job stay in the sandbox until they were taken out (`in_sandbox`). Whatever ends a job — done, stopped,
// out of time, a broken wall, a power cut — they are collected first and the sandbox is emptied after.
//
// Nights without anybody (T-280.4). Out of quota, without a network or with an overloaded AI (T-280.11), the job waits
// (`wait`) and goes on in the same conversation. Cut off by a restart, it goes on by itself once (`takeUp`). What needs the
// user first — the AI asks something (T-280.6), what it waited for did not come back, the sign-in is over, a second
// restart — pauses the job: its files are collected, but they and the conversation stay in the sandbox, and `resume` goes
// on. So a paused job keeps the sandbox, and no other starts.
//
// Out to GitHub a result goes only by `push`, for the user (T-280.6, `publish.ts`).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import type { Socket } from "node:net";
import path from "node:path";
import { RpcFailure } from "../api/jsonrpc.js";
import type { QueryFn } from "../backends/claude/index.js";
import type { BackendEvent, BackendHooks, Effort, StopReason } from "../backends/types.js";
import { loadRules, type RuleSet } from "../permissions/rules.js";
import { type RepoApprovals, scanRepoConfig } from "../repoConfig/review.js";
import { unwrapShell } from "../risk/unwrap.js";
import { looksLikeSecret, projectName } from "../sessions/personal.js";
import type { AuditLog } from "../store/audit.js";
import { loggedSummary } from "../store/chatLog.js";
import { redact, redactValue } from "../store/redact.js";
import { MAX_FIX_ROUNDS, type VerifyConfig } from "../verify/verify.js";
import { decideAway } from "./awayPolicy.js";
import { awayVerify, REPO_VERIFY_FILE, runAwayChecks, VerifyBroken } from "./checks.js";
import { AGY_HOSTS, AGY_TOOLS, agySignedIn, type AwayAgyOptions, openAgy } from "./agy.js";
import { AI_NAME, type AwayAi, type AwayAiOptions, isConversation, type JobCli, NoConversation } from "./ai.js";
import { CLAUDE_HOSTS, claudeExe, claudeSignedIn, openClaude } from "./claude.js";
import { type AwayCodexOptions, CODEX_HOSTS, codexSignedIn, openCodex } from "./codex.js";
import { PackageStore } from "./packageStore.js";
import { Procs } from "./proc.js";
import { type JobPush, planPush, PushError, type PushJob, type PushPlan, pushResult } from "./publish.js";
import { startProxy, type JobProxy, type ProxyEvent } from "./proxy.js";
import { type Again, assignment, AWAY_SYSTEM, backAgain, fixChecks, goOn, NO_REPORT, notDeliverable, NOTHING_CHANGED, parseReport, STILL_RUNNING } from "./report.js";
import { branchExists, changedIn, type Checkpoint, createBranch, dropResult, fileAt, fileDiff, inspect, JobRepo, jobRef, RepoError, type RepoFacts, startPoint } from "./repo.js";
import { findGitDir, findInstaller, Sandbox, SandboxError, sandboxRoot, sandboxUserDir } from "./sandbox.js";
import { SandboxSetup, type SetupHost } from "./setup.js";
import { JobStore, readRecord } from "./store.js";
import { agyExe, codexExe, findTools, syncTools, type ToolSources } from "./tools.js";
import type { JobAnswer, JobCheck, JobEvent, JobProblem, JobProblemCode, JobReason, JobRecord, JobStartPoint, JobState, JobStep, JobSummary, JobWait } from "./types.js";
import { watchFiles, type WatchFile } from "./watch.js";

/** Turns the AI may ask for with "continue". */
export const MAX_CONTINUE = 10;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Work of the AI and the checks, over all restarts; getting ready has limits of its own, and waiting does not count. */
export const TOTAL_MS = 4 * HOUR;
/** Waiting for the AI, all waits together: its usage limit, and outages with the tries that failed. */
export const WAIT_MS = 8 * HOUR;
/** Between two tries when the AI does not say when its limit is back. */
export const RETRY_MS = HOUR;
/** The same after an outage: the AI itself tried for a while each time. */
export const OUTAGE_RETRY_MS = 15 * MINUTE;
/** Past `TOTAL_MS`, how long an AI that owes an answer may still take: it may be an outage, which is known only at the end. */
const OWED_MS = 2 * HOUR;
/** Its clock is not ours. */
const RESET_MARGIN_MS = MINUTE;
/** What a job may put into the sandbox. */
export const DISK_MAX = 20 * 1024 ** 3;
/** Less than this on the drive ends the job too, whoever filled it. */
export const DISK_LOW = 2 * 1024 ** 3;
/** What the proxy opens for a job, by the AI it was given to. */
const HOSTS: Record<JobCli, readonly string[]> = { claude: CLAUDE_HOSTS, codex: CODEX_HOSTS, agy: AGY_HOSTS };
/** At night one failure of a busy PC, while a job goes on, must not leave it waiting until the morning. */
const TRIES = 3;
const TRY_AGAIN_MS = 5 * MINUTE;
/** A job that is over goes with its result after this long. */
export const KEEP_MS = 14 * 24 * HOUR;
const SWEEP_MS = 6 * HOUR;
/** Characters of one file's diff; more is not something to read on a screen. */
const DIFF_MAX = 400_000;

export interface JobsOptions {
  dataDir: string;
  /** `~/.silence`. */
  home: string;
  approvals: RepoApprovals;
  audit: AuditLog;
  /** Claude's own settings folder of the real user, for their permission rules. */
  claudeDir?: string;
  /** Tests: a stand-in for the installed sandbox program. There is no setting or variable for this on purpose. */
  sandbox?: { command: string[]; root: string; gitDir: string; userDir: string; /** Look for the program as in real life: in `root`, else here. */ others?: string[]; onStart?: (file: string, args: string[], cwd: string) => void };
  tools?: ToolSources;
  port?: number;
  queryFn?: QueryFn;
  codexTalk?: AwayCodexOptions["talkTo"];
  agyTalk?: Pick<AwayAgyOptions, "talkTo" | "pollMs">;
  /** Tests: the proxy's connections out, to cut them. */
  connect?: (host: string) => Socket;
  /** Tests: the proxy's downloads. */
  fetchFn?: typeof fetch;
  /** Tests: time as jobs see it. */
  clock?: Clock;
  /** Tests: free bytes on the sandbox's drive. */
  diskFree?: () => Promise<number>;
  /** A job is over, said once for each. */
  onEnd?: (state: Exclude<JobState, "running">) => void;
  /** Tests: a stand-in for `gh`, and what counts as a repository on GitHub. */
  github?: { gh: string[]; repoOf: (url: string) => string | null; limits?: PushJob["limits"] };
  /** Tests: how long a sign-in in the sandbox may take, and how an installation is followed. */
  setupLimits?: SetupHost["limits"];
  /** This core may not touch the installed sandbox (a test or fake-AI core). */
  off?: boolean;
}

/** `after` returns how to call it off. */
export interface Clock {
  now(): number;
  after(ms: number, fn: () => void): () => void;
}
const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  after(ms, fn) {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

export interface StartJob {
  workspace: string;
  goal: string;
  criteria: string[];
  title?: string;
  /** Default Claude. */
  cli?: JobCli;
  model?: string;
  effort?: Effort;
}

/** An order of the phone (T-280.7). */
/** Throws when the phone was thrown out since it asked. Called right before what it asked for begins, with no wait in between. */
export type StillIn = () => void;

export interface PhoneOrder extends StartJob {
  /** The same for the same order sent twice. Hex, so that no mask of the logs takes it for a key. */
  request_id: string;
  /** What the order says, as far as it decides which job it is. */
  same: unknown[];
  still: StillIn;
}

export type JobErrorCode = "no_job" | "not_paused" | "answer_needed" | "not_asked" | "answer_secret" | "asked_changed" | "request_reused" | "folder_gone";
/** An order that makes no sense as things are. */
export class JobError extends Error {
  constructor(
    readonly code: JobErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** A job cannot start (or be thrown away) now; `problems` says why. */
export class JobRefused extends Error {
  constructor(readonly problems: JobCheck["problems"]) {
    super(problems.map((p) => p.message).join("; "));
  }
}
const refuse = (code: JobProblemCode, message: string) => new JobRefused([{ code, message }]);

interface End {
  state: Exclude<JobState, "running">;
  reason?: JobReason;
  detail?: string;
  /** The finished result is in the user's repository already. */
  delivered?: boolean;
  /** It can go on later: files and conversation stay in the sandbox. */
  pause?: boolean;
}
class Ended extends Error {
  constructor(readonly end: End) {
    super(end.reason ?? end.state);
  }
}
const stopWith = (reason: JobReason, detail?: string): Ended => new Ended({ state: "needs_you", reason, ...(detail ? { detail } : {}) });
const pauseWith = (reason: JobReason, detail?: string): Ended => new Ended({ state: "needs_you", reason, pause: true, ...(detail ? { detail } : {}) });

interface Turn {
  answer: string;
  stop: StopReason;
  error?: Extract<BackendEvent, { type: "error" }>;
  outage?: JobWait["why"];
}
/** Instead of an answer: the usage limit is reached, or (`why`) the AI is not to be had. */
interface Limit {
  why?: JobWait["why"];
  /** Epoch ms, when the AI says so. */
  resetsAt?: number;
}
type Say = (text: string) => Promise<string | Limit>;

interface Place {
  procs: Procs;
  sandbox: Sandbox;
  userDir: string;
}

/** One running job. */
class Run {
  ended: Ended | null = null;
  /** Its processes are over; what runs now is the core collecting. */
  finishing = false;
  repo!: JobRepo;
  /** The AI, while it is open. */
  ai?: AwayAi;
  say?: Say;
  last?: Checkpoint;
  /** The code was copied in by this run: before a conversation begins, nothing in the sandbox is the AI's. */
  fresh = false;
  /** The conversation is gone, a new one has to be told everything. */
  anew = false;
  /** How often to try what can fail on a busy PC. A new job fails at once, and so does one the user waits for. */
  tries = 1;
  /** Set while the time counts as work: stop that, or bring `worked_ms` up to now. */
  stopWork?: () => void;
  noteWork?: () => void;
  /** Commands of the AI that run now, but no subagents: those need its servers themselves. */
  readonly commands = new Set<string>();
  /** Bytes in the sandbox when they were counted last, and the free ones on the drive then. */
  disk?: { used: number; free: number };
  measuring = false;
  private left!: () => void;
  /** Nothing of it runs any more, and the sandbox is free. */
  readonly over = new Promise<void>((r) => (this.left = r));
  private cut!: () => void;
  readonly aborted = new Promise<void>((r) => (this.cut = r));

  constructor(
    readonly rec: JobRecord,
    readonly place: Place,
    readonly proxy: JobProxy,
  ) {}

  /** End the job from outside: everything it runs is killed, and every step after sees why. */
  abort(end: End): void {
    if (this.ended || this.finishing) return;
    this.ended = new Ended(end);
    this.cut();
    this.place.procs.killAll();
  }

  leave(): void {
    this.left();
  }

  /** The result of a step, unless the job ended meanwhile. */
  async do<T>(step: Promise<T>): Promise<T> {
    try {
      const r = await step;
      if (this.ended) throw this.ended;
      return r;
    } catch (e) {
      throw this.ended ?? e;
    }
  }
}

export class Jobs {
  private readonly store: JobStore;
  private readonly packages: PackageStore;
  private readonly records = new Map<string, JobRecord>();
  private run: Run | null = null;
  /** Something of this core holds the sandbox: a job, or the rescue of an earlier one. */
  private claimed = false;
  /** An order was given and its job has no record yet. */
  private starting = false;
  /** Jobs whose files are being taken out of the sandbox. */
  private readonly rescuing = new Set<string>();
  /** Jobs whose result is on its way to GitHub, and those that are being thrown away. */
  private readonly pushing = new Set<string>();
  private readonly discarding = new Set<string>();
  /** Looks at what a push would send, for the phone. */
  private readonly looks = new Map<string, Promise<PushPlan>>();
  private lastLook: Promise<unknown> = Promise.resolve();
  /** Orders of the phone that are being carried out. */
  private readonly orders = new Map<string, { hash: string; done: Promise<{ id: string }> }>();
  private quitting = false;
  private readonly watchers = new Set<(method: string, params?: unknown) => void>();
  private readonly writes = new Set<Promise<unknown>>();
  /** How the jobs ended that ran when the last core died by itself; for `onEnd`, once somebody can be told. */
  readonly cutOff: Array<Exclude<JobState, "running">> = [];
  private readonly clock: Clock;
  private cancelSweep?: () => void;
  /** An AI is being asked for in the sandbox, whether it is signed in: one answer for all who ask meanwhile. */
  private readonly asking = new Map<JobCli, Promise<JobCheck["problems"]>>();
  /** Installing the sandbox and signing AIs in there, for the user (T-286). */
  readonly setup: SandboxSetup;

  constructor(private readonly o: JobsOptions) {
    this.clock = o.clock ?? REAL_CLOCK;
    const at = (p: Place | { problem: JobProblemCode; message: string }): Place => {
      if ("problem" in p) throw refuse(p.problem, p.message);
      return p;
    };
    this.setup = new SandboxSetup({
      alone: (place, work, hosts) => this.alone(place, work, hosts),
      place: () => at(this.place()),
      program: () => this.program(),
      userDir: () => (o.off ? "" : (o.sandbox?.userDir ?? sandboxUserDir())),
      tools: () => o.tools ?? findTools(),
      audit: o.audit,
      ...(o.setupLimits ? { limits: o.setupLimits } : {}),
    });
    this.store = new JobStore(o.dataDir);
    this.packages = new PackageStore(path.join(o.dataDir, "packages"));
    for (const r of this.store.load()) {
      this.records.set(r.id, r);
      if (r.state === "running") this.cutShort(r);
    }
  }

  /** Nothing runs yet in this process: a job that was running was cut off with the last one. */
  private cutShort(r: JobRecord): void {
    const { closed } = r;
    delete r.closed;
    // Not without the sandbox; not with a text that was masked on the way to the disk and that no conversation knows; one at a time.
    const can = !this.o.off && !(!r.session && masked(r)) && ![...this.records.values()].some((x) => x !== r && (x.state === "running" || x.paused));
    if (!r.result?.finished && !r.ending && !r.restarts && can && !("problem" in this.place())) {
      r.restarts = 1; // it stays "running": `recover` takes it up
    } else {
      // An end that was decided stays, whatever was still being collected.
      const end: NonNullable<JobRecord["ending"]> = r.result?.finished ? { state: "done" } : (r.ending ?? { state: "needs_you", reason: "core_stopped", paused: true });
      this.close(r, end.paused && !can ? { state: "interrupted", reason: end.reason } : end);
      // The result is out and checked. What is in the sandbox is what the checks left there: not to be collected over it.
      if (r.result?.finished) Object.assign(r, { in_sandbox: false, uncleaned: true } satisfies Partial<JobRecord>);
      if (!closed && r.state !== "stopped") this.cutOff.push(r.state as Exclude<JobState, "running">);
    }
    this.saveQuietly(r); // a full disk must not keep the core, and every chat with it, from starting
  }

  private saveQuietly(r: JobRecord): void {
    try {
      this.store.save(r);
    } catch (e) {
      console.warn(`[core] away job ${r.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The record of a job that is over, or paused. */
  private close(rec: JobRecord, end: NonNullable<JobRecord["ending"]>): void {
    for (const k of ["ending", "reason", "detail", "paused", "wait"] as const) delete rec[k];
    Object.assign(rec, end, { ended_at: this.iso() });
  }

  private iso(at = this.clock.now()): string {
    return new Date(at).toISOString();
  }

  /** The job that waits for the user and keeps the sandbox. */
  private held(): JobRecord | undefined {
    return [...this.records.values()].find((r) => r.paused);
  }

  // ---- questions ---------------------------------------------------------------------------

  /** `notify` gets `job.changed` from now on. */
  list(notify?: (method: string, params?: unknown) => void): JobSummary[] {
    if (notify) this.watchers.add(notify);
    return [...this.records.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).map((r) => this.summary(r));
  }

  /** `watch`: files of the result to read before taking it. `left_ms`: work time a paused job still has. `rescuing`: its files are being taken out. `pushing`: its result is on its way to GitHub. */
  async get(id: string): Promise<{ job: JobRecord; events: JobEvent[]; watch: WatchFile[]; left_ms?: number; rescuing?: true; pushing?: true }> {
    const job = this.record(id);
    await this.settle();
    const events = await this.store.events(id, 300);
    // Going on does not start the hours anew: the user should know when few are left.
    const left = { ...(job.paused ? { left_ms: Math.max(0, TOTAL_MS - (job.worked_ms ?? 0)) } : {}), ...(this.rescuing.has(id) ? { rescuing: true as const } : {}), ...(this.pushing.has(id) ? { pushing: true as const } : {}) };
    if (!job.result) return { job, events, watch: [], ...left };
    const watch = watchFiles(job.result.files);
    const { branch, ...result } = job.result;
    if (!branch) return { job, events, watch, ...left };
    const place = this.place();
    const repo = repoOf(job);
    const there = !("problem" in place) && repo !== null && (await branchExists(place.procs, repo, branch));
    return { job: there ? job : { ...job, result }, events, watch, ...left };
  }

  /** The changes of one file of a result (`index` in `result.files`); `null`: too long to show. */
  async diff(id: string, index: number): Promise<string | null> {
    const { job, procs, repo, result } = this.resultOf(id);
    const file = result.files[index];
    if (!file || !job.base) throw new Error("no such file in the result");
    return fileDiff(procs, repo, job.base, result.commit, file.path, DIFF_MAX);
  }

  /** Take a result: a new branch at its commit. Nothing is checked out. */
  async branch(id: string, name: string): Promise<{ branch: string }> {
    if (this.run?.rec.id === id) throw refuse("busy", "the job is still running");
    const { job, procs, repo, result } = this.resultOf(id);
    await createBranch(procs, repo, name, result.commit);
    result.branch = name;
    this.audit(job, "job.branch", { branch: name, commit: result.commit });
    this.save(job);
    return { branch: name };
  }

  /**
   * What `push` would send to GitHub, and what is in the way (T-280.6). Changes nothing. The phone needs no PIN for it, so
   * its calls at the same time are one look, and those for other jobs wait: each may read 100 MB. Studio always gets a new one.
   */
  async pushCheck(id: string, o: { phone?: true } = {}): Promise<PushPlan> {
    const p = this.pushJob(id);
    if (!o.phone) return planPush(p);
    const running = this.looks.get(id);
    if (running) return running;
    const look = this.lastLook.then(() => planPush({ ...p, phone: true })).finally(() => this.looks.delete(id));
    this.looks.set(id, look);
    this.lastLook = look.catch(() => undefined);
    return look;
  }

  /** Push the result to a branch of its own and open a draft pull request. `token`: of the plan the user said yes to. */
  async push(id: string, token: string, still?: StillIn): Promise<JobPush> {
    const p: PushJob = { ...this.pushJob(id), ...(still ? { phone: true, still } : {}) };
    const { job } = p;
    if (job.result.push?.pr) return job.result.push;
    if (this.pushing.has(id)) throw refuse("busy", "this result is being pushed already");
    this.pushing.add(id);
    try {
      if (job.result.push_error) {
        delete job.result.push_error;
        this.save(job);
      }
      return await pushResult(p, token, (push, commits) => {
        const step = push.pr ? "pull_request" : push.pushed ? "pushed" : "start";
        job.result.push = push;
        this.audit(job, "job.push", { step, repo: push.repo, branch: push.branch, commit: job.result.commit, commits, ...(push.pr ? { url: push.pr.url } : {}) });
        this.event(job, "message", push.pr ? `draft pull request: ${push.pr.url}` : push.pushed ? `on GitHub: ${push.repo}, branch ${push.branch}` : `pushing to ${push.repo}, branch ${push.branch}`);
        this.save(job);
      });
    } catch (e) {
      if (e instanceof RpcFailure) throw e; // `still`: nothing was tried
      const why = e instanceof Error ? e.message : String(e);
      job.result.push_error = e instanceof PushError ? e.code : "internal";
      this.saveQuietly(job);
      this.audit(job, "job.push", { step: "failed", code: job.result.push_error, error: why });
      this.event(job, "problem", `${job.result.push?.pushed ? "no pull request yet" : "not pushed"}: ${why}`);
      throw e;
    } finally {
      this.pushing.delete(id);
    }
  }

  private pushJob(id: string): PushJob {
    const { job, procs, repo } = this.resultOf(id);
    // Its result can still become another one.
    if (job.state === "running" || job.paused || job.in_sandbox || this.discarding.has(id)) throw refuse("busy", "this job is not over yet, so its result can still change");
    return { procs, repo, job: job as PushJob["job"], ...(this.o.github ? { repoOf: this.o.github.repoOf, limits: this.o.github.limits } : {}) };
  }

  private resultOf(id: string) {
    const job = this.record(id);
    if (!job.result) throw new Error("the job has no result");
    const place = this.place();
    if ("problem" in place) throw refuse(place.problem, place.message);
    const repo = repoOf(job);
    if (!repo) throw new JobError("folder_gone", `the project's folder is not there any more: ${job.root}`);
    return { job, procs: place.procs, repo, result: job.result };
  }

  /** The newest job of a project: what its model and effort were. */
  latest(mine: (job: JobRecord) => boolean): JobRecord | undefined {
    return [...this.records.values()].filter(mine).reduce<JobRecord | undefined>((a, b) => (!a || b.created_at > a.created_at ? b : a), undefined);
  }

  /** Is this a job of such a project. */
  is(id: string, mine: (job: JobRecord) => boolean): boolean {
    return mine(this.record(id));
  }

  get running(): string | null {
    return this.run && !this.quitting ? this.run.rec.id : null;
  }

  /** Jobs that quitting would stop: the running one, or one that is about to start. */
  get active(): number {
    return !this.quitting && (this.run || this.starting) ? 1 : 0;
  }

  /** Can a job with this AI start here now, and if not, why. */
  check(workspace: string, cli: JobCli = "claude"): Promise<JobCheck> {
    return this.look(workspace, cli, false);
  }

  /** `mine`: asked by the job that holds the sandbox now. */
  private async look(workspace: string, cli: JobCli, mine: boolean): Promise<JobCheck> {
    const problems: JobCheck["problems"] = [];
    const add = (code: JobProblemCode, message: string) => problems.push({ code, message });
    const out: JobCheck = { ready: false, problems, uncommitted: 0, checks: "none" };
    const setup = this.o.off ? null : this.setup.busy();
    if (setup) {
      add("busy", setup);
      return out;
    }
    if (this.claimed) {
      add("busy", this.run || !this.rescuing.size ? "another away job is running" : "5ilence is taking the files of an earlier job out of the sandbox");
      if (this.run) out.job = this.run.rec.id;
    } else {
      // Nothing else matters until then, and the form asks again every few seconds.
      const place = this.place();
      const held = this.held();
      const other = held || "problem" in place ? null : this.heldElsewhere(place);
      if (held) out.job = held.id;
      if (held || other) {
        add("busy", held ? heldBy(held) : other!);
        return out;
      }
    }
    const place = this.place();
    const wall = await this.wall(place);
    if ("problem" in place) {
      problems.push(wall!);
      return out;
    }
    if (!this.o.sandbox && !existsSync(path.join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs", "node.exe"))) add("node_missing", "Node.js is not in Program Files, where the sandbox can read it");
    if (wall) problems.push(wall);
    try {
      const facts = await inspect(place.procs, workspace);
      Object.assign(out, { root: facts.root, base: facts.base, uncommitted: facts.uncommitted, git_dir: facts.gitDir });
      const review = await scanRepoConfig(facts.root);
      if (!(await this.o.approvals.isApproved(facts.root, review.hash)) && !(await this.o.approvals.isApproved(workspace, review.hash))) {
        add("config_unapproved", "the project's Claude configuration (hooks, MCP servers, commands) was not approved yet: open a chat in this project and approve it");
      }
      if (await changedIn(place.procs, facts.root, [".claude", ".mcp.json"])) add("config_changed", "the project's Claude configuration has uncommitted changes: commit or undo them first");
      out.checks = (await this.verifyOf(place, facts, path.join(this.o.dataDir, "jobs", "check")))?.source ?? "none";
    } catch (e) {
      if (e instanceof RepoError) add(e.code === "rejected" ? "git_failed" : e.code, e.message);
      else if (e instanceof VerifyBroken) add("verify_broken", `the check commands cannot be read: ${e.message}`);
      else throw e;
    }
    // Last, and only while nothing else is wrong: it starts a program in the sandbox, which no job may be using.
    // Claude is asked for the form only (T-286): an order goes on as it always did, and pauses (`auth`) when it is signed out.
    if (!problems.some((p) => p.code !== "busy") && (mine ? cli !== "claude" : !this.claimed)) {
      const asked = this.asking.get(cli) ?? this.aiProblems(place, cli).finally(() => this.asking.delete(cli));
      this.asking.set(cli, asked);
      problems.push(...(await asked));
    }
    out.ready = problems.length === 0;
    return out;
  }

  /** What is wrong with the sandbox itself, for Studio's page of a paused job; `null`: nothing, or it is being seen to. */
  async sandboxProblem(): Promise<JobProblem | null> {
    return this.o.off || this.setup.busy() ? null : this.wall(this.place());
  }

  private async wall(place: Place | { problem: JobProblemCode; message: string }): Promise<JobProblem | null> {
    if ("problem" in place) return { code: place.problem, message: place.message };
    const { state, step, problems } = await place.sandbox.status();
    if (state === "ready") return null;
    return {
      code: state === "not_installed" ? "sandbox_missing" : "sandbox_broken",
      message: state === "incomplete" ? `the sandbox installation stopped at "${step}"` : (problems?.join("; ") ?? "the sandbox is not installed"),
      fix: state === "not_installed" ? "install" : state === "incomplete" ? "finish" : "repair",
    };
  }

  /** Why this AI could not work in the sandbox. A sign-in that was taken back shows only when the job runs, and pauses it (`auth`). */
  private async aiProblems(place: Place, cli: JobCli): Promise<JobCheck["problems"]> {
    const { tools } = place.sandbox;
    const [exe, install, signedIn] = {
      claude: [claudeExe(tools), "it comes with 5ilence: run pnpm install", claudeSignedIn] as const,
      codex: [codexExe(tools), "npm i -g @openai/codex", codexSignedIn] as const,
      agy: [agyExe(tools), "see antigravity.google", agySignedIn] as const,
    }[cli];
    try {
      if (!existsSync(exe)) {
        if (!(this.o.tools ?? findTools())[cli]) return [{ code: "ai_missing", message: `${AI_NAME[cli]} is not installed on this PC: ${install}` }];
        await syncTools(tools, this.o.tools ?? findTools(), cli);
      }
      return (await signedIn(place.sandbox)) ? [] : [{ code: "ai_signed_out", message: `${AI_NAME[cli]} is not signed in inside the sandbox, which has a sign-in of its own`, fix: "sign_in" }];
    } catch (e) {
      return [{ code: "sandbox_broken", message: e instanceof Error ? e.message : String(e) }];
    }
  }

  /** Where a job in this folder would begin; `null`: nobody can say. */
  async startPoint(workspace: string): Promise<JobStartPoint | null> {
    const place = this.place();
    return "problem" in place ? null : startPoint(place.procs, workspace).catch(() => null);
  }

  private async verifyOf(place: Place, facts: Pick<RepoFacts, "root" | "base">, dir: string): Promise<VerifyConfig | null> {
    return awayVerify(this.o.home, await projectName(facts.root), await fileAt(place.procs, facts.root, facts.base, REPO_VERIFY_FILE), dir);
  }

  // ---- orders ------------------------------------------------------------------------------

  /**
   * An order of the phone (T-280.7), whose connection may be cut before it hears the answer. Sent again it is the same job,
   * while the first is still on its way, when the job is over, and after a restart. The same id for another order is refused:
   * the user would wait for a job that never started.
   */
  async startOnce({ request_id, same, still, ...p }: PhoneOrder): Promise<{ id: string }> {
    // Of the masked texts, each by itself (a mask can reach to the next space): no hash of a password on the disk.
    const hash = createHash("sha256").update(JSON.stringify(redactValue(same))).digest("hex");
    const check = (h: string) => {
      if (h !== hash) throw new JobError("request_reused", "this order was sent before with other words");
    };
    const now = this.orders.get(request_id);
    if (now) {
      check(now.hash);
      return now.done;
    }
    const known = [...this.records.values()].find((r) => r.request?.id === request_id);
    if (known) {
      check(known.request!.hash);
      return { id: known.id };
    }
    const done = this.start(p, { id: request_id, hash }, still);
    this.orders.set(request_id, { hash, done });
    try {
      return await done;
    } finally {
      this.orders.delete(request_id);
    }
  }

  /** Give a job. Resolves once it runs; what an earlier job left in the sandbox is taken out first. */
  async start(p: StartJob, request?: JobRecord["request"], still?: StillIn): Promise<{ id: string }> {
    const setup = this.setup.busy(); // one that was found again claims nothing
    if (setup || this.claimed || this.quitting) throw refuse("busy", setup ?? "another away job is running");
    if (this.held()) throw refuse("busy", heldBy(this.held()!));
    this.claimed = true;
    this.starting = true;
    let proxy: JobProxy | undefined;
    try {
      const cli = p.cli ?? "claude";
      const c = await this.look(p.workspace, cli, true);
      const problems = c.problems.filter((x) => x.code !== "busy"); // the claim above is this one
      if (problems.length) throw new JobRefused(problems);
      const place = this.place() as Place;
      const root = c.root!;
      const project = await projectName(root);
      const now = new Date(this.clock.now());
      const rec: JobRecord = {
        v: 1,
        id: `${now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}-${randomBytes(2).toString("hex")}`,
        root,
        ...(c.git_dir ? { git_dir: c.git_dir } : {}),
        project,
        title: (p.title?.trim() || p.goal.trim().split("\n")[0]!).slice(0, 100),
        goal: p.goal.trim(),
        criteria: p.criteria.map((text) => ({ text, met: false })),
        cli,
        ...(p.model ? { model: p.model } : {}),
        ...(p.effort ? { effort: p.effort } : {}),
        state: "running",
        step: "preparing",
        created_at: now.toISOString(),
        refused: 0,
        usage: { input: 0, output: 0, usd: 0 },
        ...(request ? { request } : {}),
      };
      proxy = await this.acquire(place, HOSTS[cli], this.networkLog(rec));
      await this.rescue(async () => {
        await place.sandbox.stop();
        await this.rescueKept(place);
      });
      const rules = await loadRules(this.o.home, project, root, this.o.claudeDir);
      still?.();
      const run = new Run(rec, place, proxy);
      run.repo = this.repo(place, rec);
      this.save(rec); // first: when it cannot be written, there is no job
      this.records.set(rec.id, rec);
      this.run = run;
      this.audit(rec, "job.start", { root, title: rec.title, cli, criteria: rec.criteria.length, ...(request ? { by: "phone" } : {}) });
      if (request) this.event(rec, "message", "given from the phone");
      void this.drive(run, rules);
      return { id: rec.id };
    } catch (e) {
      if (proxy) {
        const place = this.place();
        if (!("problem" in place)) this.unmark(place);
        await proxy.close();
      }
      this.claimed = false;
      if (e instanceof SandboxError) throw refuse("sandbox_broken", e.message);
      throw e;
    } finally {
      this.starting = false;
    }
  }

  /**
   * Go on with a paused job, in the conversation it had; one that asks needs an answer. Resolves once it runs. `phone.asked`:
   * when the pause began that the phone shows; a later one asks something else.
   */
  async resume(id: string, answer?: string, phone?: { asked: unknown; still: StillIn }): Promise<void> {
    const rec = this.record(id);
    if (!rec.paused) throw new JobError("not_paused", "this job cannot go on");
    if (phone && phone.asked !== rec.ended_at) throw new JobError("asked_changed", "the job went on since, and stopped again");
    const asks = rec.reason === "question";
    if (asks && !answer?.trim()) throw new JobError("answer_needed", "the AI waits for an answer to its question");
    if (!asks && answer !== undefined) throw new JobError("not_asked", "this job did not ask anything");
    // On the disk only its mask would stand, and a job that goes on alone at night could not say it again.
    if (answer !== undefined && redact(answer) !== answer) throw new JobError("answer_secret", `this answer holds something that looks like a password or key, which 5ilence does not store. Say it in other words: ${redact(answer).slice(0, 500)}`);
    const setup = this.setup.busy();
    if (setup || this.claimed || this.quitting) throw refuse("busy", setup ?? "5ilence is busy with an away job: try again in a moment");
    this.claimed = true;
    this.starting = true;
    try {
      const place = this.place();
      if ("problem" in place) throw refuse(place.problem, place.message);
      const why = asks ? "answer" : rec.reason === "network" || rec.reason === "overloaded" ? "outage" : rec.reason === "quota" || rec.reason === "auth" ? rec.reason : "restart";
      await this.takeUp(rec, place, why, true, asks ? { question: rec.detail ?? "", answer: answer!.trim() } : undefined, phone?.still);
    } catch (e) {
      this.claimed = false;
      if (e instanceof SandboxError) throw refuse("sandbox_broken", e.message);
      throw e;
    } finally {
      this.starting = false;
    }
  }

  /**
   * Hold the sandbox for a job of before and let it go on. `byUser`: what it may wait, and how often it goes on by itself,
   * starts anew. The time it worked does not.
   */
  private async takeUp(rec: JobRecord, place: Place, why: Again, byUser: boolean, answer?: JobAnswer, phone?: StillIn): Promise<void> {
    if (!existsSync(path.join(rec.root, ".git"))) throw refuse("not_git", `the project's folder is not there any more: ${rec.root}`);
    if (!rec.session) {
      // Cut off before the AI began: as good as a new job, so it must be able to start like one.
      const problems = (await this.look(rec.root, rec.cli, true)).problems.filter((x) => x.code !== "busy");
      if (problems.length) throw new JobRefused(problems);
    }
    const rules = await loadRules(this.o.home, rec.project, rec.root, this.o.claudeDir);
    const before = { ...rec };
    const run = new Run(rec, place, await this.acquire(place, HOSTS[rec.cli], this.networkLog(rec)));
    try {
      if (this.quitting) throw refuse("busy", "5ilence is closing");
      phone?.();
    } catch (e) {
      await this.release(place, run.proxy);
      throw e;
    }
    run.repo = this.repo(place, rec);
    if (!byUser) run.tries = TRIES;
    for (const k of ["paused", "reason", "detail", "ended_at", "collected"] as const) delete rec[k];
    noWork(rec); // cut off in the middle of an answer
    if (byUser) for (const k of ["restarts", "waited_ms", "wait"] as const) delete rec[k];
    // Whatever it does from here on has to come out again.
    Object.assign(rec, { state: "running", step: "preparing", ...(rec.session ? { in_sandbox: true } : {}), ...(answer ? { answers: [...(rec.answers ?? []), answer], unsent: true } : {}) } satisfies Partial<JobRecord>);
    try {
      this.save(rec);
    } catch (e) {
      for (const k of ["answers", "unsent"] as const) delete rec[k];
      Object.assign(rec, before); // a full disk: as it was
      await this.release(place, run.proxy);
      throw e;
    }
    this.run = run;
    this.audit(rec, "job.resume", { why, by: phone ? "phone" : byUser ? "user" : "core" });
    const from = phone ? " from the phone" : "";
    this.event(rec, "message", answer ? `the user answered${from}: ${answer.answer}` : byUser ? `going on: the user said so${from}` : "going on after a restart");
    void this.drive(run, rules, why);
  }

  /** Results go into the repository even when the worktree the job came from is gone. */
  private repo = (place: Place, rec: JobRecord) => new JobRepo(place.procs, place.sandbox, this.store.dir(rec.id), repoOf(rec) ?? rec.root, rec.base ?? "", !rec.session);

  /** Hosts the proxy refuses, each named once. */
  private networkLog(rec: JobRecord): (e: ProxyEvent) => void {
    const seen = new Set<string>();
    return (e) => {
      if (e.ok || seen.has(e.target) || seen.size > 40) return;
      seen.add(e.target);
      this.event(rec, "problem", `network: ${e.target}: ${e.why ?? "refused"}`);
    };
  }

  /** Stop a running job, or end a paused one; its files so far still come out. */
  async stop(id: string): Promise<{ stopping: boolean }> {
    const rec = this.record(id);
    if (rec.paused) {
      const place = this.place();
      if ("problem" in place) throw refuse(place.problem, place.message);
      await this.rescue(() =>
        this.alone(place, async () => {
          await place.sandbox.stop();
          await this.rescueOne(place, rec, { state: "stopped", reason: "user" });
          this.audit(rec, "job.end", { state: "stopped", reason: "user", commit: rec.result?.commit });
          await this.clean(place).catch((e: unknown) => this.event(rec, "problem", e instanceof Error ? e.message : String(e)));
        }),
      );
      return { stopping: true };
    }
    const mine = this.run?.rec.id === id && !this.run.finishing;
    if (mine) {
      this.run!.abort({ state: "stopped", reason: "user" });
      // Studio may be closed before its files are collected: it must not go on by itself then.
      rec.ending = ending(this.run!.ended!.end);
      this.saveQuietly(rec);
    } else if (rec.state === "running" && this.run?.rec.id !== id) throw refuse("busy", "the job is just being taken up again: try again in a moment");
    return { stopping: mine };
  }

  /**
   * Throw a job away: its result, its record, and its files when they are still in the sandbox. `leftoversOnly`: just
   * those files, when they cannot be taken out and block the next job. `kept_ref`: the project's folder is not there, so
   * the result stays in its repository under this name.
   */
  async discard(id: string, leftoversOnly = false): Promise<{ kept_ref?: string }> {
    if (this.pushing.has(id)) throw refuse("busy", "its result is on its way to GitHub: try again in a moment");
    this.discarding.add(id);
    try {
      return await this.throwAway(id, leftoversOnly);
    } finally {
      this.discarding.delete(id);
    }
  }

  private async throwAway(id: string, leftoversOnly: boolean): Promise<{ kept_ref?: string }> {
    const rec = this.record(id);
    if (this.run?.rec.id === id) {
      // One that only waits for the usage limit has nothing to interrupt.
      if (!rec.wait) throw refuse("busy", "the job is still running: stop it first");
      const { over } = this.run;
      this.run.abort({ state: "stopped", reason: "user" });
      await over;
    } else if (rec.state === "running") throw refuse("busy", "the job is just being taken up again: stop it first");
    const place = this.place();
    let kept: string | undefined;
    if ("problem" in place) {
      if (rec.in_sandbox || rec.result) throw refuse(place.problem, place.message);
    } else {
      if (rec.in_sandbox || rec.paused || rec.uncleaned) {
        await this.alone(place, async () => {
          await place.sandbox.stop();
          // First: a sandbox emptied halfway is nothing to go on with, or to collect.
          delete rec.paused;
          Object.assign(rec, { in_sandbox: false, uncleaned: true } satisfies Partial<JobRecord>);
          this.save(rec);
          await this.clean(place);
        });
      }
      if (rec.result && !leftoversOnly) {
        const repo = repoOf(rec);
        if (repo) await dropResult(place.procs, repo, id);
        else kept = rec.result.ref;
      }
    }
    if (leftoversOnly) {
      this.save(rec);
      return {};
    }
    await this.settle();
    await this.store.remove(id);
    this.records.delete(id);
    this.audit(rec, "job.discard", kept ? { kept_ref: kept } : {});
    this.tell(rec, true);
    return kept ? { kept_ref: kept } : {};
  }

  /**
   * At the start of the core: go on with the job a restart cut off, or take out what one left in the sandbox. Old jobs go,
   * now and every few hours.
   */
  async recover(): Promise<void> {
    await this.pickUp();
    void this.sweep();
  }

  private async pickUp(): Promise<void> {
    const place = this.place();
    if (this.claimed || "problem" in place) return;
    const all = [...this.records.values()];
    const cut = all.find((r) => r.state === "running");
    if (cut) return this.goOnAlone(cut, place);
    const held = this.held();
    if (held ? held.collected || !held.in_sandbox : !all.some((r) => r.in_sandbox || r.uncleaned)) return;
    try {
      await this.rescue(() =>
        this.alone(place, async () => {
          await place.sandbox.stop();
          // A paused job keeps its place there: only a copy of its files comes out.
          if (held) return this.collect(held, this.repo(place, held));
          await this.rescueKept(place);
          await this.clean(place);
        }),
      );
    } catch (e) {
      // Kept in the sandbox; the next job tries again and says so.
      console.warn(`[core] away job: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The first restart of a job: it goes on by itself. When it cannot, it waits for the user, and nothing was lost. */
  private async goOnAlone(rec: JobRecord, place: Place): Promise<void> {
    this.claimed = true;
    this.starting = true;
    try {
      await this.takeUp(rec, place, "restart", false);
    } catch (e) {
      this.claimed = false;
      if (this.quitting) return;
      this.close(rec, { state: "needs_you", reason: "core_stopped", detail: e instanceof Error ? e.message : String(e), paused: true });
      this.audit(rec, "job.end", { state: rec.state, reason: rec.reason });
      this.save(rec);
      this.ended("needs_you");
    } finally {
      this.starting = false;
    }
  }

  /** Throw away jobs that ended long ago, with their results. Never one that can go on or still has files in the sandbox. */
  private async sweep(): Promise<void> {
    this.cancelSweep?.();
    if (this.quitting) return;
    this.cancelSweep = this.clock.after(SWEEP_MS, () => void this.sweep());
    for (const r of [...this.records.values()]) {
      const at = expires(r);
      if (at === null || at > this.clock.now()) continue;
      // A drive that is not plugged in: the result would stay there for ever, and nobody would know.
      if (r.result && !repoOf(r)) continue;
      try {
        await this.discard(r.id);
      } catch (e) {
        console.warn(`[core] away job ${r.id} stays: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /** Studio quits: end the processes at once. Files and conversation stay in the sandbox for `recover` at the next start. */
  async shutdown(): Promise<void> {
    this.quitting = true;
    this.cancelSweep?.();
    this.setup.shutdown();
    if (this.run) {
      this.run.stopWork?.();
      try {
        this.run.rec.closed = true;
        this.store.save(this.run.rec);
      } catch {
        /* the phone is told once too often then */
      }
      this.run.abort({ state: "interrupted", reason: "core_stopped" });
      this.run.place.procs.killAll();
      await this.run.proxy.close();
      this.unmark(this.run.place);
    }
    for (const r of this.records.values()) {
      // About to be taken up when Studio quit: that was not its one restart.
      if (r.state !== "running" || r === this.run?.rec) continue;
      delete r.restarts;
      r.closed = true;
      this.saveQuietly(r);
    }
    await this.settle();
  }

  // ---- the sandbox, one user at a time -----------------------------------------------------

  /**
   * The sandbox's program: the installed one, else the one that installs it. An installation puts none into `bin`, the first
   * start of anything in the sandbox does: until then the other one says how the sandbox is, and runs it.
   */
  private program(): string | null {
    const t = this.o.sandbox;
    if (this.o.off) return null;
    return t && !t.others ? t.command[0]! : findInstaller(t?.root, t?.others);
  }

  private place(): Place | { problem: JobProblemCode; message: string } {
    if (this.o.off) return { problem: "sandbox_missing", message: "away jobs are off in this core" };
    const t = this.o.sandbox;
    const program = this.program();
    if (!program) return { problem: "sandbox_missing", message: "the sandbox is not installed" };
    const exe = t ? t.command : [program];
    const userDir = t?.userDir ?? sandboxUserDir();
    const gitDir = t?.gitDir ?? findGitDir(userDir);
    if (!gitDir) return { problem: "git_missing", message: "Git for Windows was not found" };
    const root = t?.root ?? sandboxRoot();
    const procs = new Procs({ sandbox: exe, gitDir, dataDir: this.o.dataDir, ...(t?.onStart ? { onStart: t.onStart } : {}), ...(this.o.github ? { gh: this.o.github.gh } : {}) });
    return { procs, sandbox: new Sandbox(procs, root, gitDir), userDir };
  }

  private markFile = (place: Place) => path.join(place.userDir, "job.json");

  /**
   * Hold the sandbox for this core: the proxy's port, and a note with our process id where the sandbox cannot read or
   * write. A busy port whose note names a living core is another Studio's job, which `stop` would kill; otherwise some
   * process left in the sandbox listens there, and `stop` ends it.
   */
  private async acquire(place: Place, hosts: readonly string[], log: (e: ProxyEvent) => void = () => {}): Promise<JobProxy> {
    await Promise.allSettled(this.asking.values()); // what comes now ends and empties everything in the sandbox
    for (let again = true; ; again = false) {
      try {
        const proxy = await startProxy({ hosts, log, store: this.packages, ...(this.o.fetchFn ? { fetchFn: this.o.fetchFn } : {}), ...(this.o.port !== undefined ? { port: this.o.port } : {}), ...(this.o.connect ? { connect: this.o.connect } : {}) });
        const other = this.heldElsewhere(place);
        if (other) {
          await proxy.close();
          throw refuse("busy", other);
        }
        try {
          mkdirSync(place.userDir, { recursive: true });
          writeFileSync(this.markFile(place), JSON.stringify({ pid: process.pid }));
        } catch (e) {
          await proxy.close();
          throw e;
        }
        return proxy;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
        if (!again || otherCoreAlive(this.markFile(place))) throw refuse("busy", "another 5ilence is running an away job, or another program uses port 47616");
        await place.sandbox.stop();
      }
    }
  }

  private noteFile = (place: Place) => path.join(place.userDir, "held.json");

  /**
   * Whose files are in the sandbox, for a second Studio with other data (T-280.4): a paused job, or one that a restart cut
   * off, holds no port, and the other one would empty the sandbox. Gone once it was emptied.
   */
  private note(place: Place, rec: JobRecord): void {
    mkdirSync(place.userDir, { recursive: true });
    writeFileSync(this.noteFile(place), JSON.stringify({ dataDir: path.resolve(this.o.dataDir), id: rec.id }), { flush: true });
  }

  /** Why the sandbox is not free although nobody listens: a job of another Studio on this PC needs what is in it. */
  private heldElsewhere(place: Place): string | null {
    try {
      const { dataDir, id } = JSON.parse(readFileSync(this.noteFile(place), "utf8")) as { dataDir?: unknown; id?: unknown };
      if (typeof dataDir !== "string" || typeof id !== "string" || samePath(dataDir, this.o.dataDir)) return null;
      const r = readRecord(dataDir, id);
      return r && (r.state === "running" || r.paused || r.in_sandbox) ? `the job "${r.title}" of another 5ilence on this PC (its data: ${dataDir}) keeps the sandbox: finish it there first` : null;
    } catch {
      return null; // no note
    }
  }

  private unmark(place: Place): void {
    try {
      rmSync(this.markFile(place), { force: true });
    } catch {
      /* it names a process that ends: worthless soon */
    }
  }

  private async release(place: Place, proxy: JobProxy): Promise<void> {
    this.unmark(place);
    await proxy.close();
    this.claimed = false;
  }

  /** Something short that needs the sandbox while no job runs. */
  private async alone(place: Place, work: (proxy: JobProxy) => Promise<void>, hosts: readonly string[] = []): Promise<void> {
    const setup = this.setup.busy();
    if (setup || this.claimed) throw refuse("busy", setup ?? "an away job is running");
    this.claimed = true;
    let proxy: JobProxy;
    try {
      proxy = await this.acquire(place, hosts);
    } catch (e) {
      this.claimed = false;
      throw e;
    }
    try {
      await work(proxy);
    } finally {
      await this.release(place, proxy);
    }
  }

  /** While `work` runs, the jobs with files in the sandbox are shown as being taken care of. */
  private async rescue(work: () => Promise<void>): Promise<void> {
    const mine = [...this.records.values()].filter((r) => r.in_sandbox);
    for (const r of mine) this.rescuing.add(r.id);
    for (const r of mine) this.tell(r);
    try {
      await work();
    } finally {
      for (const r of mine) this.rescuing.delete(r.id);
      for (const r of mine) this.tell(r);
    }
  }

  /** Take out what earlier jobs left in the sandbox; refuses when it cannot, nothing is deleted then. */
  private async rescueKept(place: Place): Promise<void> {
    for (const rec of this.records.values()) if (rec.in_sandbox) await this.rescueOne(place, rec);
  }

  /** `end`: a paused job is over with this. */
  private async rescueOne(place: Place, rec: JobRecord, end?: NonNullable<JobRecord["ending"]>): Promise<void> {
    const repo = this.repo(place, rec);
    const kept = rec.collected || !rec.in_sandbox ? undefined : await this.takeOut(rec, repo);
    if (this.quitting) throw refuse("busy", "5ilence is closing");
    if (kept) throw refuse("work_kept", `files of the job "${rec.title}" are still in the sandbox and could not be taken out (${kept}). Try again, or discard that job.`);
    Object.assign(rec, { in_sandbox: false, uncleaned: true } satisfies Partial<JobRecord>);
    if (end) this.close(rec, end); // in the same write: a paused job without its files could neither go on nor end
    this.save(rec); // before the core's own copy goes: without it nothing could be collected again
    await repo.forget().catch((e: unknown) => console.warn(`[core] away job ${rec.id}: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** A copy of the files of a paused job, as its unfinished result. */
  private async collect(rec: JobRecord, repo: JobRepo, last?: Checkpoint): Promise<void> {
    if ((await this.takeOut(rec, repo, last)) !== undefined || this.quitting) return;
    rec.collected = true;
    this.save(rec);
  }

  /** Empty the sandbox, and note that nothing of any job is left in it. */
  private async clean(place: Place): Promise<void> {
    await place.sandbox.clean();
    // It is empty: a note or a record that cannot be written now is no reason to call that a failure.
    try {
      rmSync(this.noteFile(place), { force: true });
    } catch (e) {
      console.warn(`[core] away job: ${e instanceof Error ? e.message : String(e)}`);
    }
    for (const r of this.records.values()) {
      if (!r.uncleaned) continue;
      delete r.uncleaned;
      this.saveQuietly(r);
    }
  }

  /** Bring the files out as an unfinished result. Returns why they had to stay, when they had to. */
  private async takeOut(rec: JobRecord, repo: JobRepo, last?: Checkpoint): Promise<string | undefined> {
    if (!repo.base) return undefined; // cut off while the code went in: there is nothing of the AI yet
    let kept: string | undefined;
    let c = last;
    try {
      c = await repo.checkpoint();
    } catch (e) {
      kept = e instanceof Error ? e.message : String(e);
      this.event(rec, "problem", `could not take the files out: ${kept}`);
    }
    try {
      if (c && c.tree !== (await repo.baseTree())) await this.deliver(rec, repo, c, false);
      else if (c && !kept && rec.result && !rec.result.finished) {
        // Brought out after an earlier break; the AI has undone all of it since.
        await repo.withdraw(rec.id);
        delete rec.result;
        this.save(rec);
      }
    } catch (e) {
      kept ??= e instanceof Error ? e.message : String(e);
    }
    return kept;
  }

  private async deliver(rec: JobRecord, repo: JobRepo, c: Checkpoint, finished: boolean, ignored: string[] = []): Promise<void> {
    const note = finished ? "" : "\n\nUnfinished: the job ended before it was done.";
    const commit = await repo.deliver(rec.id, c, redact(`${rec.title}\n\n${rec.goal.slice(0, 2000)}${note}\n\n5ilence-job: ${rec.id}\n`)); // others read it once it is pushed
    rec.result = { ref: jobRef(rec.id), commit, files: c.files, finished, ignored };
    // Stopped after its last checks, the AI may have gone on: they say nothing about these files then.
    if (rec.checks && rec.checks.tree !== c.tree) rec.checks.stale = true;
    this.save(rec);
  }

  // ---- one job -----------------------------------------------------------------------------

  /** `why`: it was cut off, and goes on where it was. */
  private async drive(run: Run, rules: RuleSet, why?: Again): Promise<void> {
    const { rec, place } = run;
    let end: End;
    try {
      if (why) {
        await this.patiently(run, () => run.do(place.sandbox.stop()));
        if (rec.in_sandbox) {
          // First of all: whatever becomes of going on, this much is safe.
          this.step(rec, "collecting");
          const kept = await run.do(this.takeOut(rec, run.repo));
          // Files but no conversation: a job of a version that did not note it.
          if (!rec.session && (rec.result || kept)) throw new Ended({ state: "interrupted", reason: "core_stopped" });
        }
        if (!rec.session) {
          await run.repo.forget();
          run.repo.base = "";
          delete rec.base;
        }
      }
      if (rec.session) this.note(place, rec);
      if (!rec.session) await run.do(this.clean(place));
      await this.patiently(run, () => run.do(syncTools(place.sandbox.tools, this.o.tools ?? findTools(), rec.cli)));
      if (!rec.session) {
        this.step(rec, "copying");
        this.note(place, rec);
        rec.in_sandbox = true;
        run.fresh = true;
        this.save(rec);
        await run.do(run.repo.enter());
        rec.base = run.repo.base;
      }
      const verify = await run.do(this.verifyOf(place, { root: rec.root, base: rec.base! }, this.store.dir(rec.id)));
      end = await this.work(run, rules, verify, rec.session ? why : undefined);
    } catch (e) {
      end = this.endOf(run, e);
      // The conversation could not be opened again: it is still there, and so is the user's chance to try again.
      if (!run.ended && !(e instanceof Ended) && !run.ai && rec.session) end = { ...end, state: "needs_you", pause: true };
    }
    try {
      await this.finish(run, end);
    } catch (e) {
      // Never leave the sandbox claimed by a job that is over. Its files stay marked `in_sandbox` when they were not taken out.
      console.error(`[core] away job ${rec.id}: ${e instanceof Error ? e.stack : String(e)}`);
      await this.release(place, run.proxy).catch(() => {});
      this.claimed = false;
      this.run = null;
      run.leave();
      if (this.quitting) return;
      const detail = e instanceof Error ? e.message : String(e);
      // A full disk while it was being paused: what it can go on with is still in the sandbox.
      this.close(rec, end.pause && rec.session ? { ...ending(end), detail: end.detail ?? detail } : { state: "failed", reason: "internal", detail });
      try {
        this.store.save(rec); // else the next start of the core ends it again
      } catch (x) {
        console.error(`[core] away job ${rec.id}: ${x instanceof Error ? x.message : String(x)}`);
      }
      this.tell(rec);
      this.ended(end.state === "stopped" ? "stopped" : (rec.state as Exclude<JobState, "running">));
    }
  }

  private ended(state: Exclude<JobState, "running">): void {
    try {
      this.o.onEnd?.(state);
    } catch (e) {
      console.error(`[core] away job: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private endOf(run: Run, e: unknown): End {
    if (run.ended) return run.ended.end;
    if (e instanceof Ended) return e.end;
    if (e instanceof SandboxError) return { state: "failed", reason: e.code, detail: e.details.join("\n") };
    if (e instanceof RepoError) return { state: "failed", reason: "repository", detail: e.message };
    if (e instanceof VerifyBroken) return { state: "failed", reason: "repository", detail: e.message };
    return { state: "failed", reason: "internal", detail: e instanceof Error ? e.message : String(e) };
  }

  /** Talk with the AI until the job is done; every other end is thrown. */
  private async work(run: Run, rules: RuleSet, verify: VerifyConfig | null, again?: Again): Promise<End> {
    const { rec, repo, place } = run;
    const criteria = rec.criteria.map((c) => c.text);
    const baseTree = await run.do(repo.baseTree());
    let message = again ? backAgain(again, AI_NAME[rec.cli], unsent(rec)) : assignment(this.task(run));
    // Without a change after an answer, the job needs none: it is not asked about once more.
    let [continues, fixes, noReport, nothing, busy] = [0, 0, false, again === "answer", false];
    /** Send the work back to the AI, at most `MAX_FIX_ROUNDS` times. */
    const back = (text: string, or: Ended) => {
      if (++fixes > MAX_FIX_ROUNDS) throw or;
      message = text;
    };
    for (;;) {
      const answer = await this.talk(run, rules, message);
      const report = parseReport(answer, criteria);
      if (!report) {
        rec.summary = answer.trim().slice(-4000);
        if (noReport) throw stopWith("no_report");
        noReport = true;
        message = NO_REPORT;
        continue;
      }
      noReport = false;
      Object.assign(rec, { criteria: report.criteria, summary: report.summary.slice(-4000) });
      this.save(rec);
      if (report.state === "stuck") throw pauseWith("question", report.question ?? report.summary.slice(-2000));
      const open = report.criteria.filter((c) => !c.met);
      if (report.state === "continue" || open.length) {
        if (++continues > MAX_CONTINUE) throw stopWith("too_many_rounds");
        message = goOn(open);
        continue;
      }

      // A command of Codex or agy goes on when its turn is over: what it writes later would be missing.
      if (run.commands.size && !busy) {
        busy = true;
        message = STILL_RUNNING;
        continue;
      }
      if (busy) {
        await this.closeAi(run);
        this.startWork(run); // the checks count, too
      }
      busy = false;

      this.step(rec, "collecting");
      let c: Checkpoint;
      try {
        c = await run.do(repo.checkpoint());
      } catch (e) {
        if (!(e instanceof RepoError) || e.code !== "rejected") throw e;
        this.event(rec, "problem", e.message);
        back(notDeliverable(e.message), stopWith("not_deliverable", e.message));
        continue;
      }
      run.last = c;
      if (c.tree === baseTree) {
        if (nothing) throw stopWith("nothing_changed", report.summary.slice(-2000));
        nothing = true;
        message = NOTHING_CHANGED;
        continue;
      }

      this.step(rec, "checking");
      const results = await run.do(
        runAwayChecks(verify, c.files.map((f) => f.path), place.sandbox, run.proxy.env, (r) => this.event(rec, "check", `${r.ok ? "passed" : "failed"} (${Math.round(r.ms / 1000)}s): ${r.command}${r.ok ? "" : `\n${r.output.slice(-1500)}`}`)),
      );
      const failed = results.filter((r) => !r.ok);
      rec.checks = { state: failed.length ? "failed" : results.length ? "passed" : "unchecked", results, changed: [], tree: c.tree };
      this.save(rec);
      if (failed.length) {
        back(fixChecks(failed, fixes + 1), stopWith("checks_failed", failed.map((r) => r.command).join("; ")));
        continue;
      }
      // The checkpoint from before the checks is what goes out. What the checks changed is named, not checked again:
      // a check that writes a file every time would never end.
      if (results.length) rec.checks.changed = await run.do(repo.checkpoint().then((after) => repo.between(c, after), () => []));
      await this.deliver(rec, repo, c, true, await run.do(repo.ignored()));
      return { state: "done", delivered: true };
    }
  }

  private task = ({ rec, place }: Run) => ({ title: rec.title, goal: rec.goal, criteria: rec.criteria.map((c) => c.text), folder: place.sandbox.repo });

  /** Send a message and give the answer. Out of quota or in an outage, the job waits and then goes on in the same conversation. */
  private async talk(run: Run, rules: RuleSet, message: string): Promise<string> {
    const { rec } = run;
    for (;;) {
      if (rec.wait) await this.waitOut(run, rec.wait);
      run.say ??= await this.patiently(run, () => this.openAi(run, rules));
      this.step(rec, "working");
      this.startWork(run);
      const said = await run.say(run.anew ? assignment({ ...this.task(run), begun: true, ...(rec.answers ? { answers: rec.answers } : {}) }) : message);
      run.anew = false;
      if (typeof said === "string") {
        delete rec.unsent; // on the disk with the next step; until then it would only be said twice
        return said;
      }
      await this.closeAi(run); // counts the last minutes, so the time is put right only after it
      if (said.why) noWork(rec);
      rec.wait = this.nextTry(rec, said);
      // Without a conversation (agy failed the look at a new version, before it was told anything) the message still has to be said.
      if (rec.session) message = backAgain(said.why ? "outage" : "quota", AI_NAME[rec.cli], unsent(rec));
    }
  }

  /** Try again after some minutes, for a job that goes on at night: nobody is there to press Continue. */
  private async patiently<T>(run: Run, what: () => Promise<T>): Promise<T> {
    for (let n = 1; ; n++) {
      try {
        return await what();
      } catch (e) {
        if (run.ended || e instanceof Ended || n >= run.tries) throw e;
        this.event(run.rec, "problem", `could not go on, trying again in ${TRY_AGAIN_MS / MINUTE} minutes: ${e instanceof Error ? e.message : String(e)}`);
        this.step(run.rec, "preparing");
        await this.nap(run, TRY_AGAIN_MS);
      }
    }
  }

  private async nap(run: Run, ms: number): Promise<void> {
    let cancel = () => {};
    const over = new Promise<void>((r) => (cancel = this.clock.after(ms, r)));
    await run.do(Promise.race([over, run.aborted])).finally(() => cancel());
  }

  /** When to ask the AI again; pauses the job when it has waited long enough. */
  private nextTry(rec: JobRecord, { why, resetsAt }: Limit): JobWait {
    const now = this.clock.now();
    const last = now + WAIT_MS - (rec.waited_ms ?? 0);
    if (last <= now) throw pauseWith(why ?? "quota");
    // Known, but later than this job may wait: the limit can still be lifted before (extra usage, another plan).
    const known = resetsAt !== undefined && resetsAt > now;
    const at = known && resetsAt + RESET_MARGIN_MS <= last ? resetsAt + RESET_MARGIN_MS : Math.min(now + (why ? OUTAGE_RETRY_MS : RETRY_MS), last);
    return { ...(why ? { why } : {}), since: this.iso(now), ...(known ? { until: this.iso(resetsAt) } : {}), retry_at: this.iso(at) };
  }

  private async waitOut(run: Run, wait: JobWait): Promise<void> {
    const { rec } = run;
    const [since, at] = [Date.parse(wait.since), Date.parse(wait.retry_at)];
    this.step(rec, "waiting");
    // By the clock on the wall, a minute at a time: the PC may sleep all the same.
    for (let now; (now = this.clock.now()) < at; ) await this.nap(run, Math.min(MINUTE, at - now));
    rec.waited_ms = (rec.waited_ms ?? 0) + Math.max(0, at - since);
    delete rec.wait;
    this.step(rec, "preparing");
  }

  /** End the AI but not the job: nothing of it runs while it waits. */
  private async closeAi(run: Run): Promise<void> {
    const { ai, rec, place } = run;
    run.ai = run.say = undefined;
    run.stopWork?.();
    void ai?.handle.close().catch(() => {});
    await run.do(Promise.resolve(ai?.failure())); // by itself, for some seconds: it still writes the conversation down
    place.procs.killAll();
    await run.do(place.sandbox.stop().catch((e: unknown) => this.event(rec, "problem", e instanceof Error ? e.message : String(e))));
  }

  /** The AI owes an answer from now on: after a message, and after its last command that ran. */
  private ask(run: Run): void {
    run.noteWork?.();
    run.rec.asked_ms = run.rec.worked_ms ?? 0;
  }

  /** From here on the time counts. Every minute it is noted, for a power cut, and the disk is looked at. */
  private startWork(run: Run): void {
    if (run.stopWork) return;
    const { rec } = run;
    let last = this.clock.now();
    let cancel = () => {};
    const note = () => {
      const now = this.clock.now();
      // Not the hours the PC slept.
      rec.worked_ms = (rec.worked_ms ?? 0) + Math.max(0, Math.min(now - last, 2 * MINUTE));
      last = now;
    };
    const max = () => TOTAL_MS + (rec.asked_ms === undefined ? 0 : OWED_MS);
    const next = () => (cancel = this.clock.after(Math.min(MINUTE, Math.max(0, max() - (rec.worked_ms ?? 0))), tick));
    const tick = () => {
      note();
      if (rec.worked_ms! >= max()) return run.abort({ state: "needs_you", reason: "time" });
      next();
      try {
        this.store.save(rec);
      } catch (e) {
        console.warn(`[core] away job ${rec.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
      this.watchDisk(run).catch((e: unknown) => console.warn(`[core] away job ${rec.id}: ${e instanceof Error ? e.message : String(e)}`));
    };
    next();
    run.noteWork = note;
    run.stopWork = () => {
      cancel();
      note();
      run.stopWork = run.noteWork = undefined;
    };
  }

  /**
   * End the job when it filled the disk. Counting takes a while and happens inside the sandbox (these folders are the
   * AI's), so only when the free space of the drive says that the job may have got there.
   */
  private async watchDisk(run: Run): Promise<void> {
    if (run.measuring) return;
    run.measuring = true;
    try {
      const { sandbox } = run.place;
      const measure = this.o.diskFree ?? (() => freeOn(sandbox.root));
      let free = await measure();
      if (free < DISK_LOW && samePath(path.parse(path.resolve(this.packages.dir)).root, path.parse(sandbox.root).root)) {
        // Kept packages save time, they may not end a job.
        await this.packages.release(DISK_LOW);
        delete run.disk; // its count of the free space is not true any more
        free = await measure();
      }
      if (free < DISK_LOW) return run.abort({ state: "needs_you", reason: "disk", detail: `the drive of the sandbox has less than ${DISK_LOW / 1024 ** 3} GB free` });
      if (!run.stopWork || (run.disk && run.disk.used + run.disk.free - free < DISK_MAX)) return;
      const counted = await sandbox.size();
      if (counted === null && !run.stopWork) return; // ended with everything else of the job
      // Not to be counted: once more when the drive lost as much again.
      const used = counted ?? 0;
      run.disk = { used, free };
      if (used >= DISK_MAX) run.abort({ state: "needs_you", reason: "disk", detail: `it used ${Math.round(used / 1024 ** 3)} of ${DISK_MAX / 1024 ** 3} GB` });
    } finally {
      run.measuring = false;
    }
  }

  /** Start the AI, in the conversation of before when there is one; when it does not have that any more, in a new one. */
  private async openAi(run: Run, rules: RuleSet): Promise<Say> {
    try {
      const say = await this.converse(run, rules);
      run.tries = TRIES;
      return say;
    } catch (e) {
      if (!(e instanceof NoConversation) || run.ended) throw e;
      const ai = AI_NAME[run.rec.cli];
      if (masked(run.rec)) throw new Ended({ state: "interrupted", reason: "core_stopped", detail: `${ai} does not have its conversation any more, and the text of the job held a password or key that 5ilence does not store: give the job again.` });
      this.event(run.rec, "problem", `${ai} does not have its conversation any more: a new one goes on with the files`);
      run.anew = true;
      return this.openAi(run, rules);
    }
  }

  private async converse(run: Run, rules: RuleSet): Promise<Say> {
    const { rec, place } = run;
    const scope = { workspace: place.sandbox.repo, roots: place.sandbox.roots(), rules, ...(rec.cli === "agy" ? { tools: AGY_TOOLS } : {}) };
    // Whole messages, not the text as it streams: after a cut Claude streams the same text again.
    let answer: string[] = [];
    let error: Turn["error"];
    let resetsAt: number | undefined;
    const usd = rec.usage.usd;
    let turnEnd: ((t: Turn) => void) | null = null;
    const hooks: BackendHooks = {
      decide: async (call) => {
        if (run.ended || run.finishing) return { action: "deny", reason: "the job was stopped", interrupt: true };
        const a = decideAway(call, scope);
        const full = loggedSummary(call.name, call.args);
        // Codex puts every command into a call of PowerShell: people read what is in it.
        const what = rec.cli === "codex" && typeof call.args.command === "string" ? loggedSummary(call.name, { command: unwrapShell(call.args.command) }) : full;
        if (a.decision.action === "deny") {
          rec.refused++;
          this.event(rec, "refused", `${what}\n${a.decision.reason}`);
        } else this.event(rec, "tool", what);
        this.audit(rec, "job.decision", { tool: call.name, summary: full, codes: a.verdict.codes, action: a.decision.action });
        return a.decision;
      },
      emit: (e) => {
        if (e.type === "message" && e.role === "assistant") {
          const text = textOf(e.content);
          if (text.trim()) answer.push(text);
        } else if (e.type === "tool.start") {
          if (e.name === "task") return;
          run.commands.add(e.callId);
          run.noteWork?.();
          delete rec.asked_ms;
        } else if (e.type === "tool.end") {
          if (run.commands.delete(e.callId) && !run.commands.size && turnEnd) this.ask(run);
        } else if (e.type === "error") {
          error = e;
          this.event(rec, "problem", `${e.code}: ${e.message}`);
        } else if (e.type === "usage") {
          rec.usage.input += e.inputTokens + e.cacheRead + e.cacheWrite;
          rec.usage.output += e.outputTokens;
          rec.usage.usd = usd + e.usd; // Claude reports the total since its start, the others nothing
        } else if (e.type === "quota") {
          if (e.status === "exhausted") resetsAt = e.resetsAt;
        } else if (e.type === "ready") {
          // Before anything else of the turn: without it, nothing the AI did could go on.
          if (!isConversation(e.backendSessionId) || rec.session === e.backendSessionId) return;
          rec.session = e.backendSessionId;
          this.save(rec);
        } else if (e.type === "turn.end") {
          const end = turnEnd;
          turnEnd = null; // a command that ends later is no reason to wait for an answer
          end?.({ answer: answer.join("\n\n"), stop: e.stop, ...(error ? { error } : {}), ...(e.outage ? { outage: e.outage } : {}) });
        }
      },
    };
    const o: AwayAiOptions = {
      sandbox: place.sandbox,
      sessionId: rec.id,
      env: run.proxy.env,
      hooks,
      systemAppend: this.system(),
      stopped: () => run.ended !== null,
      ...(rec.session && !run.anew ? { resume: rec.session } : {}),
      ...(rec.model ? { model: rec.model } : {}),
      ...(rec.effort ? { effort: rec.effort as Effort } : {}),
    };
    const ai = await run.do(rec.cli === "agy" ? openAgy({ ...o, ...this.o.agyTalk }) : rec.cli === "codex" ? openCodex({ ...o, ...(this.o.codexTalk ? { talkTo: this.o.codexTalk } : {}) }) : openClaude({ ...o, ...(this.o.queryFn ? { queryFn: this.o.queryFn } : {}) }));
    run.ai = ai;
    run.commands.clear();
    if (ai.account) rec.account = ai.account;

    return async (text) => {
      [answer, error, resetsAt] = [[], undefined, undefined];
      const end = new Promise<Turn>((r) => (turnEnd = r));
      if (rec.cli === "claude") run.commands.clear(); // those of the others go on from one turn to the next
      this.ask(run);
      await run.do(ai.handle.send({ text }));
      const t = await run.do(Promise.race([end, run.aborted.then(() => ({ answer: "", stop: "interrupted" }) as Turn)]));
      const spent = t.stop === "quota" || t.error?.code === "quota_exhausted";
      const why = spent ? undefined : t.outage;
      if (!why) delete rec.asked_ms;
      const refused = t.error?.code === "api_error"; // its words are in the `problem` already
      if (!(why || refused) || t.answer.trim()) this.event(rec, "say", t.answer.trim().slice(-6000));
      this.save(rec);
      // First: Claude calls a turn that ended on its limit a finished one. `rate_limited` is one only when it ended the turn:
      // Claude's own tries were not enough then.
      const limit = spent || why !== undefined || (t.stop !== "completed" && t.error?.code === "rate_limited");
      // It said all it had to say before that: nothing to wait for.
      if (limit && parseReport(t.answer, [])) {
        run.noteWork?.();
        noWork(rec);
        return t.answer;
      }
      if (limit) return why ? { why } : resetsAt === undefined ? {} : { resetsAt };
      if (t.stop === "completed") return t.answer;
      // The API refused the request (T-307): an answer without a report, so the job asks once more.
      if (refused) return [t.answer, t.error!.message].filter((s) => s.trim()).join("\n\n");
      if (t.error?.code === "auth_required") throw pauseWith("auth"); // not the adapter's words: they send the user to their own AI, not to the one in the sandbox
      const failure = t.error?.code === "backend_crashed" ? await ai.failure() : null;
      if (run.ended) throw run.ended;
      if (failure) throw failure;
      throw new Ended({ state: "failed", reason: "ai_failed", detail: t.error ? `${t.error.code}: ${t.error.message}` : `the turn ended with "${t.stop}"` });
    };
  }

  /** The rules of an away job, then the user's profile unless it holds a secret. */
  private system(): string {
    let profile = "";
    try {
      profile = readFileSync(path.join(this.o.home, "profile.md"), "utf8").trim().slice(0, 64 * 1024);
    } catch {
      /* none */
    }
    return profile && !looksLikeSecret(profile) ? `${AWAY_SYSTEM}\n\nThe user's profile (the rules of the away job win over it):\n\n${profile}` : AWAY_SYSTEM;
  }

  private async finish(run: Run, end: End): Promise<void> {
    const { rec, place, repo } = run;
    run.stopWork?.();
    run.finishing = true;
    // Not awaited: closing the AI in an open turn waits for its answer, and its process ends right here.
    void run.ai?.handle.close().catch(() => {});
    if (end.pause) await run.ai?.failure(); // some seconds to write down the conversation that is to go on
    place.procs.killAll();
    if (this.quitting) return; // the record still says "running": the next start of the core goes on, or collects the files
    let kept: string | undefined;
    const pause = end.pause === true && rec.session !== undefined;
    const how = ending({ ...end, pause });
    rec.ending = how;
    delete rec.wait;
    this.step(rec, "collecting");
    try {
      await place.sandbox.stop();
      if (pause) await this.collect(rec, repo, run.last);
      else if (rec.in_sandbox && !end.delivered && !(run.fresh && !rec.session)) kept = await this.takeOut(rec, repo, run.last);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.event(rec, "problem", why);
      if (!end.delivered) kept = why;
    }
    if (this.quitting) return;
    if (!kept && !pause) {
      // Before the cleaning: cut off in the middle of it, the half-empty folder must not be collected over the result.
      rec.in_sandbox = false;
      rec.uncleaned = true;
      this.step(rec, "cleaning");
      // A failure here loses nothing: the next job cleans before it starts, and does not start when it cannot. What is
      // left goes at the next start of the core, or with this job.
      await this.clean(place).catch((e: unknown) => this.event(rec, "problem", e instanceof Error ? e.message : String(e)));
      if (this.quitting) return;
      await repo.forget().catch(() => {});
    }
    this.audit(rec, "job.end", { state: end.state, reason: end.reason, commit: rec.result?.commit, checks: rec.checks?.state, refused: rec.refused });
    await this.settle();
    await this.release(place, run.proxy);
    this.run = null;
    // Last: whoever sees the job over may give the next one.
    this.close(rec, how);
    this.save(rec);
    run.leave();
    this.ended(end.state);
  }

  // ---- records -----------------------------------------------------------------------------

  private record(id: string): JobRecord {
    const r = this.records.get(id);
    if (!r) throw new JobError("no_job", "no such job");
    return r;
  }

  private step(rec: JobRecord, step: JobStep): void {
    if (rec.step !== step) this.event(rec, "step", step);
    rec.step = step;
    this.save(rec);
  }

  private save(rec: JobRecord): void {
    this.store.save(rec);
    this.tell(rec);
  }

  private tell(rec: JobRecord, gone = false): void {
    for (const w of this.watchers) {
      try {
        w("job.changed", gone ? { id: rec.id, gone: true } : { id: rec.id, job: this.summary(rec) });
      } catch {
        this.watchers.delete(w);
      }
    }
  }

  private summary(r: JobRecord): JobSummary {
    const { goal: _g, summary: _s, checks, result, session: _1, worked_ms: _2, waited_ms: _3, asked_ms: _8, restarts: _4, ending: _5, collected: _6, uncleaned: _7, answers: _9, unsent: _10, request: _11, ...rest } = r;
    const gone = expires(r);
    return {
      ...rest,
      ...(gone === null ? {} : { expires_at: this.iso(gone) }),
      ...(checks ? { checks: checks.state } : {}),
      ...(result ? { result: { ref: result.ref, commit: result.commit, finished: result.finished, files: result.files.length } } : {}),
      ...(this.rescuing.has(r.id) ? { rescuing: true } : {}),
    };
  }

  private event(rec: JobRecord, kind: JobEvent["kind"], text: string): void {
    this.track(this.store.log(rec.id, { kind, text }));
  }

  private audit(rec: JobRecord, kind: string, detail: Record<string, unknown>): void {
    this.track(this.o.audit.append({ session: rec.id, kind, detail }));
  }

  private track(p: Promise<unknown>): void {
    const done = p.catch((e: unknown) => console.warn(`[core] away job log: ${e instanceof Error ? e.message : String(e)}`)).finally(() => this.writes.delete(done));
    this.writes.add(done);
  }

  private async settle(): Promise<void> {
    while (this.writes.size) await Promise.all(this.writes);
  }
}

/** An end as the record keeps it. */
const ending = (e: End): NonNullable<JobRecord["ending"]> => ({ state: e.state, ...(e.reason ? { reason: e.reason } : {}), ...(e.detail ? { detail: e.detail.slice(0, 4000) } : {}), ...(e.pause ? { paused: true } : {}) });

/** The time since the AI was asked was waiting, not work: no answer came. */
function noWork(rec: JobRecord): void {
  if (rec.asked_ms === undefined) return;
  rec.waited_ms = (rec.waited_ms ?? 0) + Math.max(0, (rec.worked_ms ?? 0) - rec.asked_ms);
  rec.worked_ms = rec.asked_ms;
  delete rec.asked_ms;
}

/** The text of a message, without its tool calls and thoughts. */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return (content as Array<{ type?: unknown; text?: unknown }>).map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).join("");
}

/** Its text came from the disk, where passwords and keys are masked: no good for a conversation that never saw it. */
const masked = (r: JobRecord) => JSON.stringify([r.goal, r.criteria, r.answers?.map((a) => a.answer)]).includes("[REDACTED]");

/** The answer the AI may not have yet. */
const unsent = (r: JobRecord) => (r.unsent ? r.answers?.at(-1) : undefined);

/** When a job goes by itself; `null`: it runs, can go on, or still has files in the sandbox. */
function expires(r: JobRecord): number | null {
  return r.state === "running" || r.paused || r.in_sandbox || !r.ended_at ? null : Date.parse(r.ended_at) + KEEP_MS;
}

const heldBy = (r: JobRecord) => `the job "${r.title}" waits for you and keeps the sandbox: continue it, end it or discard it first`;

const samePath = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Free bytes on the drive of a folder; the folder itself is not opened. */
async function freeOn(folder: string): Promise<number> {
  const s = await statfs(path.parse(folder).root);
  return s.bavail * s.bsize;
}

/** Where the refs of a job are: its checkout, else the repository of a worktree that is gone. */
function repoOf(rec: JobRecord): string | null {
  if (existsSync(path.join(rec.root, ".git"))) return rec.root;
  return rec.git_dir && existsSync(path.join(rec.git_dir, "HEAD")) ? rec.git_dir : null;
}

/** The note names a core that still runs, and it is not this one. */
function otherCoreAlive(file: string): boolean {
  try {
    const { pid } = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown };
    if (typeof pid !== "number" || pid === process.pid) return false;
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
