// Away jobs (T-280.3, docs/security/permissions.md → Việc vắng mặt): one at a time, Claude works in the sandbox, the core
// checks, the result is one commit at `refs/silence/jobs/<id>`. Not a chat: SessionManager runs git, snapshots, terminals
// and file reads in the chat's folder as the real user, and this folder belongs to the AI.
//
// The files of a job stay in the sandbox until they were taken out (`in_sandbox`). Whatever ends a job — done, stopped,
// out of time or quota, a broken wall, Studio closed, a power cut — they are collected first and the sandbox is emptied after.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { QueryFn } from "../backends/claude/index.js";
import type { BackendEvent, BackendHooks, Effort, StopReason } from "../backends/types.js";
import { loadRules, type RuleSet } from "../permissions/rules.js";
import { type RepoApprovals, scanRepoConfig } from "../repoConfig/review.js";
import { looksLikeSecret, projectName } from "../sessions/personal.js";
import type { AuditLog } from "../store/audit.js";
import { toolSummary } from "../store/chatLog.js";
import { MAX_FIX_ROUNDS, type VerifyConfig } from "../verify/verify.js";
import { decideAway } from "./awayPolicy.js";
import { awayVerify, REPO_VERIFY_FILE, runAwayChecks, VerifyBroken } from "./checks.js";
import { CLAUDE_HOSTS, openClaude, type AwayClaude } from "./claude.js";
import { Procs } from "./proc.js";
import { startProxy, type JobProxy, type ProxyEvent } from "./proxy.js";
import { assignment, AWAY_SYSTEM, fixChecks, goOn, NO_REPORT, notDeliverable, NOTHING_CHANGED, parseReport } from "./report.js";
import { branchExists, changedIn, type Checkpoint, createBranch, dropResult, fileAt, fileDiff, inspect, JobRepo, jobRef, RepoError, type RepoFacts } from "./repo.js";
import { findGitDir, findSandboxExe, Sandbox, SandboxError, sandboxRoot, sandboxUserDir } from "./sandbox.js";
import { JobStore } from "./store.js";
import { findTools, syncTools, type ToolSources } from "./tools.js";
import type { JobCheck, JobEvent, JobProblemCode, JobReason, JobRecord, JobState, JobStep, JobSummary } from "./types.js";
import { watchFiles, type WatchFile } from "./watch.js";

/** Turns the AI may ask for with "continue". */
export const MAX_CONTINUE = 10;
/** From the moment the AI works; getting ready has limits of its own. */
export const TOTAL_MS = 4 * 60 * 60_000;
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
  sandbox?: { command: string[]; root: string; gitDir: string; userDir: string; onStart?: (file: string, args: string[], cwd: string) => void };
  tools?: ToolSources;
  port?: number;
  queryFn?: QueryFn;
  totalMs?: number;
  /** A job is over, said once for each. */
  onEnd?: (state: Exclude<JobState, "running">) => void;
  /** This core may not touch the installed sandbox (a test or fake-AI core). */
  off?: boolean;
}

export interface StartJob {
  workspace: string;
  goal: string;
  criteria: string[];
  title?: string;
  model?: string;
  effort?: Effort;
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
}
class Ended extends Error {
  constructor(readonly end: End) {
    super(end.reason ?? end.state);
  }
}
const stopWith = (reason: JobReason, detail?: string): Ended => new Ended({ state: "needs_you", reason, ...(detail ? { detail } : {}) });

interface Turn {
  answer: string;
  stop: StopReason;
  error?: Extract<BackendEvent, { type: "error" }>;
}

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
  ai?: AwayClaude;
  last?: Checkpoint;
  timer?: ReturnType<typeof setTimeout>;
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
  private readonly records = new Map<string, JobRecord>();
  private run: Run | null = null;
  /** Something of this core holds the sandbox: a job, or the rescue of an earlier one. */
  private claimed = false;
  /** An order was given and its job has no record yet. */
  private starting = false;
  /** Jobs whose files are being taken out of the sandbox. */
  private readonly rescuing = new Set<string>();
  private quitting = false;
  private readonly watchers = new Set<(method: string, params?: unknown) => void>();
  private readonly writes = new Set<Promise<unknown>>();
  /** How the jobs ended that ran when the last core died by itself; for `onEnd`, once somebody can be told. */
  readonly cutOff: Array<Exclude<JobState, "running">> = [];

  constructor(private readonly o: JobsOptions) {
    this.store = new JobStore(o.dataDir);
    for (const r of this.store.load()) {
      // Nothing runs yet in this process: what was running ended with the last one.
      if (r.state === "running") {
        // Cut off while the sandbox was emptied, the job itself was done.
        Object.assign(r, { ended_at: new Date().toISOString(), ...(r.result?.finished ? { state: "done" } : { state: "interrupted", reason: "core_stopped" }) } satisfies Partial<JobRecord>);
        if (!r.closed) this.cutOff.push(r.state as Exclude<JobState, "running">);
        delete r.closed;
        this.store.save(r);
      }
      this.records.set(r.id, r);
    }
  }

  // ---- questions ---------------------------------------------------------------------------

  /** `notify` gets `job.changed` from now on. */
  list(notify?: (method: string, params?: unknown) => void): JobSummary[] {
    if (notify) this.watchers.add(notify);
    return [...this.records.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).map((r) => this.summary(r));
  }

  /** `watch`: files of the result to read before taking it. */
  async get(id: string): Promise<{ job: JobRecord; events: JobEvent[]; watch: WatchFile[] }> {
    const job = this.record(id);
    await this.settle();
    const events = await this.store.events(id, 300);
    if (!job.result) return { job, events, watch: [] };
    const watch = watchFiles(job.result.files);
    const { branch, ...result } = job.result;
    if (!branch) return { job, events, watch };
    const place = this.place();
    const repo = repoOf(job);
    const there = !("problem" in place) && repo !== null && (await branchExists(place.procs, repo, branch));
    return { job: there ? job : { ...job, result }, events, watch };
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

  private resultOf(id: string) {
    const job = this.record(id);
    if (!job.result) throw new Error("the job has no result");
    const place = this.place();
    if ("problem" in place) throw refuse(place.problem, place.message);
    const repo = repoOf(job);
    if (!repo) throw new Error(`the project's folder is not there any more: ${job.root}`);
    return { job, procs: place.procs, repo, result: job.result };
  }

  get running(): string | null {
    return this.run && !this.quitting ? this.run.rec.id : null;
  }

  /** Jobs that quitting would stop: the running one, or one that is about to start. */
  get active(): number {
    return !this.quitting && (this.run || this.starting) ? 1 : 0;
  }

  /** Can a job start here now, and if not, why. */
  async check(workspace: string): Promise<JobCheck> {
    const problems: JobCheck["problems"] = [];
    const add = (code: JobProblemCode, message: string) => problems.push({ code, message });
    const out: JobCheck = { ready: false, problems, uncommitted: 0, checks: "none" };
    if (this.claimed) {
      add("busy", this.run || !this.rescuing.size ? "another away job is running" : "5ilence is taking the files of an earlier job out of the sandbox");
      if (this.run) out.job = this.run.rec.id;
    }
    const place = this.place();
    if ("problem" in place) {
      add(place.problem, place.message);
      return out;
    }
    if (!this.o.sandbox && !existsSync(path.join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs", "node.exe"))) add("node_missing", "Node.js is not in Program Files, where the sandbox can read it");
    const status = await place.sandbox.status();
    if (status.state !== "ready") {
      add(status.state === "not_installed" ? "sandbox_missing" : "sandbox_broken", status.state === "incomplete" ? `the sandbox installation stopped at "${status.step}"` : (status.problems?.join("; ") ?? "the sandbox is not installed"));
    }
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
    out.ready = problems.length === 0;
    return out;
  }

  private async verifyOf(place: Place, facts: Pick<RepoFacts, "root" | "base">, dir: string): Promise<VerifyConfig | null> {
    return awayVerify(this.o.home, await projectName(facts.root), await fileAt(place.procs, facts.root, facts.base, REPO_VERIFY_FILE), dir);
  }

  // ---- orders ------------------------------------------------------------------------------

  /** Give a job. Resolves once it runs; what an earlier job left in the sandbox is taken out first. */
  async start(p: StartJob): Promise<{ id: string }> {
    if (this.claimed || this.quitting) throw refuse("busy", "another away job is running");
    this.claimed = true;
    this.starting = true;
    let proxy: JobProxy | undefined;
    try {
      const c = await this.check(p.workspace);
      const problems = c.problems.filter((x) => x.code !== "busy"); // the claim above is this one
      if (problems.length) throw new JobRefused(problems);
      const place = this.place() as Place;
      const root = c.root!;
      const project = await projectName(root);
      const now = new Date();
      const rec: JobRecord = {
        v: 1,
        id: `${now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}-${randomBytes(2).toString("hex")}`,
        root,
        ...(c.git_dir ? { git_dir: c.git_dir } : {}),
        project,
        title: (p.title?.trim() || p.goal.trim().split("\n")[0]!).slice(0, 100),
        goal: p.goal.trim(),
        criteria: p.criteria.map((text) => ({ text, met: false })),
        ...(p.model ? { model: p.model } : {}),
        ...(p.effort ? { effort: p.effort } : {}),
        state: "running",
        step: "preparing",
        created_at: now.toISOString(),
        refused: 0,
        usage: { input: 0, output: 0, usd: 0 },
      };
      const seen = new Set<string>();
      proxy = await this.acquire(place, (e) => {
        if (e.ok || seen.has(e.target) || seen.size > 40) return;
        seen.add(e.target);
        this.event(rec, "problem", `network: ${e.target}: ${e.why ?? "refused"}`);
      });
      await this.rescue(async () => {
        await place.sandbox.stop();
        await this.rescueKept(place);
      });
      const rules = await loadRules(this.o.home, project, root, this.o.claudeDir);
      const run = new Run(rec, place, proxy);
      run.repo = new JobRepo(place.procs, place.sandbox, this.store.dir(rec.id), root);
      this.records.set(rec.id, rec);
      this.run = run;
      this.audit(rec, "job.start", { root, title: rec.title, criteria: rec.criteria.length });
      this.save(rec);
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

  /** Stop a running job; its files so far still come out. */
  stop(id: string): { stopping: boolean } {
    this.record(id);
    const mine = this.run?.rec.id === id && !this.run.finishing;
    if (mine) this.run!.abort({ state: "stopped", reason: "user" });
    return { stopping: mine };
  }

  /**
   * Throw a job away: its result, its record, and its files when they are still in the sandbox. `leftoversOnly`: just
   * those files, when they cannot be taken out and block the next job. `kept_ref`: the project's folder is not there, so
   * the result stays in its repository under this name.
   */
  async discard(id: string, leftoversOnly = false): Promise<{ kept_ref?: string }> {
    const rec = this.record(id);
    if (this.run?.rec.id === id) throw refuse("busy", "the job is still running: stop it first");
    const place = this.place();
    let kept: string | undefined;
    if ("problem" in place) {
      if (rec.in_sandbox || rec.result) throw refuse(place.problem, place.message);
    } else {
      if (rec.in_sandbox) {
        await this.alone(place, async () => {
          await place.sandbox.stop();
          await place.sandbox.clean();
          rec.in_sandbox = false;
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

  /** At the start of the core: take out what a job cut off by a crash or a power cut left in the sandbox. */
  async recover(): Promise<void> {
    const place = this.place();
    if (this.claimed || "problem" in place || ![...this.records.values()].some((r) => r.in_sandbox)) return;
    try {
      await this.rescue(() =>
        this.alone(place, async () => {
          await place.sandbox.stop();
          await this.rescueKept(place);
          await place.sandbox.clean();
        }),
      );
    } catch (e) {
      // Kept in the sandbox; the next job tries again and says so.
      console.warn(`[core] away job: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Studio quits: end the processes at once. The files stay in the sandbox for `recover` at the next start. */
  async shutdown(): Promise<void> {
    this.quitting = true;
    if (this.run) {
      try {
        this.run.rec.closed = true;
        this.store.save(this.run.rec);
      } catch {
        /* the phone is told once too often then */
      }
      clearTimeout(this.run.timer);
      this.run.abort({ state: "interrupted", reason: "core_stopped" });
      this.run.place.procs.killAll();
      await this.run.proxy.close();
      this.unmark(this.run.place);
    }
    await this.settle();
  }

  // ---- the sandbox, one user at a time -----------------------------------------------------

  private place(): Place | { problem: JobProblemCode; message: string } {
    if (this.o.off) return { problem: "sandbox_missing", message: "away jobs are off in this core" };
    const t = this.o.sandbox;
    const exe = t ? t.command : [findSandboxExe()].filter((x): x is string => x !== null);
    if (!exe.length) return { problem: "sandbox_missing", message: "the sandbox is not installed" };
    const userDir = t?.userDir ?? sandboxUserDir();
    const gitDir = t?.gitDir ?? findGitDir(userDir);
    if (!gitDir) return { problem: "git_missing", message: "Git for Windows was not found" };
    const root = t?.root ?? sandboxRoot();
    const procs = new Procs({ sandbox: exe, gitDir, dataDir: this.o.dataDir, ...(t?.onStart ? { onStart: t.onStart } : {}) });
    return { procs, sandbox: new Sandbox(procs, root, gitDir), userDir };
  }

  private markFile = (place: Place) => path.join(place.userDir, "job.json");

  /**
   * Hold the sandbox for this core: the proxy's port, and a note with our process id where the sandbox cannot read or
   * write. A busy port whose note names a living core is another Studio's job, which `stop` would kill; otherwise some
   * process left in the sandbox listens there, and `stop` ends it.
   */
  private async acquire(place: Place, log: (e: ProxyEvent) => void = () => {}): Promise<JobProxy> {
    for (let again = true; ; again = false) {
      try {
        const proxy = await startProxy({ hosts: CLAUDE_HOSTS, log, ...(this.o.port !== undefined ? { port: this.o.port } : {}) });
        mkdirSync(place.userDir, { recursive: true });
        writeFileSync(this.markFile(place), JSON.stringify({ pid: process.pid }));
        return proxy;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
        if (!again || otherCoreAlive(this.markFile(place))) throw refuse("busy", "another 5ilence is running an away job, or another program uses port 47616");
        await place.sandbox.stop();
      }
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
  private async alone(place: Place, work: () => Promise<void>): Promise<void> {
    if (this.claimed) throw refuse("busy", "an away job is running");
    this.claimed = true;
    let proxy: JobProxy;
    try {
      proxy = await this.acquire(place);
    } catch (e) {
      this.claimed = false;
      throw e;
    }
    try {
      await work();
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
    for (const rec of this.records.values()) {
      if (!rec.in_sandbox) continue;
      const repo = new JobRepo(place.procs, place.sandbox, this.store.dir(rec.id), rec.root, rec.base ?? "");
      const kept = await this.takeOut(rec, repo);
      if (this.quitting) throw refuse("busy", "5ilence is closing");
      if (kept) throw refuse("work_kept", `files of the job "${rec.title}" are still in the sandbox and could not be taken out (${kept}). Try again, or discard that job.`);
      rec.in_sandbox = false;
      await repo.forget();
      this.save(rec);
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
    } catch (e) {
      kept ??= e instanceof Error ? e.message : String(e);
    }
    return kept;
  }

  private async deliver(rec: JobRecord, repo: JobRepo, c: Checkpoint, finished: boolean, ignored: string[] = []): Promise<void> {
    const note = finished ? "" : "\n\nUnfinished: the job ended before it was done.";
    const commit = await repo.deliver(rec.id, c, `${rec.title}\n\n${rec.goal.slice(0, 2000)}${note}\n\n5ilence-job: ${rec.id}\n`);
    rec.result = { ref: jobRef(rec.id), commit, files: c.files, finished, ignored };
    // Stopped after its last checks, the AI may have gone on: they say nothing about these files then.
    if (rec.checks && rec.checks.tree !== c.tree) rec.checks.stale = true;
    this.save(rec);
  }

  // ---- one job -----------------------------------------------------------------------------

  private async drive(run: Run, rules: RuleSet): Promise<void> {
    const { rec, place } = run;
    let end: End;
    try {
      await run.do(place.sandbox.clean());
      await run.do(syncTools(place.sandbox.tools, this.o.tools ?? findTools()));
      this.step(rec, "copying");
      rec.in_sandbox = true;
      this.save(rec);
      await run.do(run.repo.enter());
      rec.base = run.repo.base;
      const verify = await run.do(this.verifyOf(place, { root: rec.root, base: rec.base }, this.store.dir(rec.id)));
      end = await this.work(run, rules, verify);
    } catch (e) {
      end = this.endOf(run, e);
    }
    try {
      await this.finish(run, end);
    } catch (e) {
      // Never leave the sandbox claimed by a job that is over. Its files stay marked `in_sandbox` when they were not taken out.
      console.error(`[core] away job ${rec.id}: ${e instanceof Error ? e.stack : String(e)}`);
      await this.release(place, run.proxy).catch(() => {});
      this.claimed = false;
      this.run = null;
      Object.assign(rec, { state: "failed", reason: "internal", detail: e instanceof Error ? e.message : String(e), ended_at: new Date().toISOString() } satisfies Partial<JobRecord>);
      if (this.quitting) return;
      try {
        this.store.save(rec); // else the next start of the core ends it again
      } catch (x) {
        console.error(`[core] away job ${rec.id}: ${x instanceof Error ? x.message : String(x)}`);
      }
      this.tell(rec);
      this.ended(end.state === "stopped" ? "stopped" : "failed");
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
  private async work(run: Run, rules: RuleSet, verify: VerifyConfig | null): Promise<End> {
    const { rec, repo, place } = run;
    const criteria = rec.criteria.map((c) => c.text);
    const baseTree = await run.do(repo.baseTree());
    const say = await this.openAi(run, rules);
    run.timer = setTimeout(() => run.abort({ state: "needs_you", reason: "time" }), this.o.totalMs ?? TOTAL_MS);
    let message = assignment({ title: rec.title, goal: rec.goal, criteria, folder: place.sandbox.repo });
    let [continues, fixes, noReport, nothing] = [0, 0, false, false];
    /** Send the work back to the AI, at most `MAX_FIX_ROUNDS` times. */
    const back = (text: string, or: Ended) => {
      if (++fixes > MAX_FIX_ROUNDS) throw or;
      message = text;
    };
    for (;;) {
      this.step(rec, "working");
      const answer = await say(message);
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
      if (report.state === "stuck") throw stopWith("question", report.question ?? report.summary.slice(-2000));
      const open = report.criteria.filter((c) => !c.met);
      if (report.state === "continue" || open.length) {
        if (++continues > MAX_CONTINUE) throw stopWith("too_many_rounds");
        message = goOn(open);
        continue;
      }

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
        if (nothing) throw stopWith("nothing_changed");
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

  /** Start Claude; the returned function sends a message and gives its answer. */
  private async openAi(run: Run, rules: RuleSet): Promise<(text: string) => Promise<string>> {
    const { rec, place } = run;
    const scope = { workspace: place.sandbox.repo, roots: place.sandbox.roots(), rules };
    let answer = "";
    let error: Turn["error"];
    let turnEnd: ((t: Turn) => void) | null = null;
    const hooks: BackendHooks = {
      decide: async (call) => {
        if (run.ended || run.finishing) return { action: "deny", reason: "the job was stopped", interrupt: true };
        const a = decideAway(call, scope);
        const what = toolSummary(call.name, call.args);
        if (a.decision.action === "deny") {
          rec.refused++;
          this.event(rec, "refused", `${what}\n${a.decision.reason}`);
        } else this.event(rec, "tool", what);
        this.audit(rec, "job.decision", { tool: call.name, summary: what, codes: a.verdict.codes, action: a.decision.action });
        return a.decision;
      },
      emit: (e) => {
        if (e.type === "text.delta") answer += e.text;
        else if (e.type === "message" && e.role === "assistant") answer += "\n\n";
        else if (e.type === "error") {
          error = e;
          this.event(rec, "problem", `${e.code}: ${e.message}`);
        } else if (e.type === "usage") {
          rec.usage.input += e.inputTokens + e.cacheRead + e.cacheWrite;
          rec.usage.output += e.outputTokens;
          rec.usage.usd = e.usd; // Claude reports the session's total
        } else if (e.type === "turn.end") turnEnd?.({ answer, stop: e.stop, ...(error ? { error } : {}) });
      },
    };
    const ai = await run.do(
      openClaude({ sandbox: place.sandbox, sessionId: rec.id, env: run.proxy.env, hooks, systemAppend: this.system(), stopped: () => run.ended !== null, ...(rec.model ? { model: rec.model } : {}), ...(rec.effort ? { effort: rec.effort as Effort } : {}), ...(this.o.queryFn ? { queryFn: this.o.queryFn } : {}) }),
    );
    run.ai = ai;
    if (ai.account) rec.account = ai.account;

    return async (text) => {
      [answer, error] = ["", undefined];
      const end = new Promise<Turn>((r) => (turnEnd = r));
      await run.do(ai.handle.send({ text }));
      const t = await run.do(Promise.race([end, run.aborted.then(() => ({ answer: "", stop: "interrupted" }) as Turn)]));
      this.event(rec, "say", t.answer.trim().slice(-6000));
      this.save(rec);
      if (t.stop === "completed") return t.answer;
      if (t.stop === "quota" || t.error?.code === "quota_exhausted") throw stopWith("quota", t.answer.trim().slice(-500));
      if (t.error?.code === "auth_required") throw stopWith("auth", t.error.message);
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
    clearTimeout(run.timer);
    run.finishing = true;
    // Not awaited: closing Claude in an open turn waits for its answer, and its process ends right here.
    void run.ai?.handle.close().catch(() => {});
    place.procs.killAll();
    if (this.quitting) return; // the record still says "running": the next start of the core collects the files
    let kept: string | undefined;
    this.step(rec, "collecting");
    try {
      await place.sandbox.stop();
      if (rec.in_sandbox && !end.delivered) kept = await this.takeOut(rec, repo, run.last);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.event(rec, "problem", why);
      if (!end.delivered) kept = why;
    }
    if (this.quitting) return;
    if (!kept) {
      // Before the cleaning: cut off in the middle of it, the half-empty folder must not be collected over the result.
      rec.in_sandbox = false;
      this.step(rec, "cleaning");
      // A failure here loses nothing: the next job cleans before it starts, and does not start when it cannot.
      await place.sandbox.clean().catch((e: unknown) => this.event(rec, "problem", e instanceof Error ? e.message : String(e)));
      if (this.quitting) return;
      await repo.forget().catch(() => {});
    }
    this.audit(rec, "job.end", { state: end.state, reason: end.reason, commit: rec.result?.commit, checks: rec.checks?.state, refused: rec.refused });
    await this.settle();
    await this.release(place, run.proxy);
    this.run = null;
    // Last: whoever sees the job over may give the next one.
    Object.assign(rec, { state: end.state, ended_at: new Date().toISOString(), ...(end.reason ? { reason: end.reason } : {}), ...(end.detail ? { detail: end.detail.slice(0, 4000) } : {}) });
    this.save(rec);
    this.ended(end.state);
  }

  // ---- records -----------------------------------------------------------------------------

  private record(id: string): JobRecord {
    const r = this.records.get(id);
    if (!r) throw new Error("no such job");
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
    const { goal: _g, summary: _s, checks, result, ...rest } = r;
    return {
      ...rest,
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
