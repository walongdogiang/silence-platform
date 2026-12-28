// PRs a chat opened (T-101). The owner of a record is the PR (ADR 0003): chats only point at it, so a later
// PR watch / Auto-fix (T-009) can reuse this book. State is read with the user's `gh`; no model is called.
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { retry } from "../store/retry.js";

/** `PrInfo` / `PrState` / `PrChecks` of `packages/protocol` (the core keeps its own copy, like `SessionEvent`). */
export type PrState = "open" | "merged" | "closed";
export type PrChecks = "pass" | "fail" | "pending" | "none";
export type PrInfo = {
  url: string;
  repo: string;
  number: number;
  title: string;
  state: PrState;
  draft: boolean;
  conflict: boolean;
  checks: PrChecks;
  failed_checks?: string[];
  additions: number;
  deletions: number;
  sessions: string[];
  linked_at: number;
  checked_at?: number;
  error?: "gh_missing" | "gh_failed";
};

/** github.com PR URL; group 1 = owner, 2 = repo, 3 = number. */
const PR_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?!\w)/;
/** `gh pr create` anywhere in a shell command (`cd x && gh pr create …`, `gh.exe pr create`). */
const GH_PR_CREATE = /(?:^|[\s;&|(])gh(?:\.exe)?\s+pr\s+create\b/i;

/** Poll rhythm of `docs/pr-watch.md` → Monitor: busy (checks running, mergeability not known yet), idle, quiet. */
export const PR_POLL_MS = 60_000;
export const PR_IDLE_MS = 5 * 60_000;
export const PR_QUIET_MS = 15 * 60_000;
/** Unchanged this long → quiet rhythm. */
export const PR_QUIET_AFTER_MS = 24 * 3_600_000;
/** `refresh` leaves a PR alone that was read (or tried) this recently. */
export const PR_FRESH_MS = 30_000;
const GH_TIMEOUT_MS = 20_000;
const FIELDS = "number,title,state,isDraft,mergeable,statusCheckRollup,additions,deletions";
/** `attach` also asks for GitHub's own spelling of the link, the book's key (a pasted `Acme/App` is `acme/app`). */
const ATTACH_FIELDS = `${FIELDS},url`;

/** Canonical URL of the first PR link in `text`, or null. */
export function firstPrUrl(text: string): { url: string; repo: string; number: number } | null {
  const m = PR_URL.exec(text);
  if (!m) return null;
  const repo = `${m[1]}/${m[2]}`;
  const number = Number(m[3]);
  return { url: `https://github.com/${repo}/pull/${number}`, repo, number };
}

/**
 * A PR link the user pasted (T-194): the whole text must be one github.com PR link. `https://` may be left
 * out, `www.` and `http://` are accepted, a tab (`/files`), `?…` or `#…` after the number is dropped.
 */
export function parsePrInput(text: string): { url: string; repo: string; number: number } | null {
  let t = text.trim();
  if (!t || /\s/.test(t)) return null;
  t = t.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "https://github.com/");
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?:[/?#].*)?$/.test(t)) return null;
  return firstPrUrl(t);
}

/** `owner/repo` of every GitHub remote in `git remote -v` output (https, ssh, `git@github.com:`), first seen first. */
export function githubRepos(remotes: string): string[] {
  const out: string[] = [];
  for (const line of remotes.split(/\r?\n/)) {
    const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:\s|$)/i.exec(line);
    if (!m) continue;
    const repo = `${m[1]}/${m[2]}`;
    if (!out.some((r) => r.toLowerCase() === repo.toLowerCase())) out.push(repo);
  }
  return out;
}

/** GitHub repos of the folder's git remotes (`upstream` too, so a PR from a fork into the original counts); [] when not a repo. */
export function readGithubRepos(dir: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile("git", ["remote", "-v"], { cwd: dir, timeout: GH_TIMEOUT_MS, windowsHide: true }, (err, stdout) => resolve(err ? [] : githubRepos(stdout)));
  });
}

/** Why `pr.attach` refused a link (`PrAttachResult` of `packages/protocol`). */
export type PrAttachReason = "invalid_url" | "no_folder" | "no_repo" | "other_repo" | "not_found" | "gh_missing" | "gh_failed";
export type PrAttachResult = { ok: true; pr: PrInfo; already?: true } | { ok: false; reason: PrAttachReason; repos?: string[] };
/** Answer of `pr.detach` (`packages/protocol`). */
export type PrDetachResult = { detached: boolean };

/** gh's answer for a PR or repo that does not exist (or that this account cannot see). */
const GH_NOT_FOUND = /could not resolve to a|not found|HTTP 404/i;

/**
 * The PR a finished shell call opened, or null. Only `gh pr create` counts: a `gh pr view` or a `gh pr list`
 * prints PRs this chat did not open. A failed `gh pr create` still counts when it prints a URL: "a pull
 * request for branch … already exists: <url>" means the chat works on that PR. A create run in the background
 * prints its URL elsewhere and is not seen.
 */
/** The shell command runs `gh pr create` (the manager keeps only these commands until the call ends). */
export function opensPr(command: unknown): command is string {
  return typeof command === "string" && GH_PR_CREATE.test(command);
}

export function createdPr(command: unknown, output: string): { url: string; repo: string; number: number } | null {
  return opensPr(command) ? firstPrUrl(output) : null;
}

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);

/** Most names of failed checks kept per PR, and the longest one. */
const FAILED_NAMES = 50;
const FAILED_NAME_CHARS = 80;

/**
 * Only the latest attempt of each job: "Re-run failed jobs" keeps the workflow run (its id is in `detailsUrl`) and
 * adds a check of the same name. Two runs of one workflow (push and pull_request) stay apart, so a red one is
 * never hidden by a green one. Anything without a run id, a name or a start time counts as it is.
 */
function latestAttempts(rollup: unknown[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const at = new Map<string, number>();
  for (const c of rollup) {
    if (typeof c !== "object" || c === null) continue;
    const r = c as Record<string, unknown>;
    const run = /\/actions\/runs\/(\d+)\//.exec(typeof r.detailsUrl === "string" ? r.detailsUrl : "")?.[1];
    const started = Date.parse(typeof r.startedAt === "string" ? r.startedAt : "");
    if (!run || typeof r.name !== "string" || !r.name || !Number.isFinite(started)) {
      out.push(r);
      continue;
    }
    const key = `${run}/${r.name}`;
    const i = at.get(key);
    if (i === undefined) {
      at.set(key, out.length);
      out.push(r);
    } else if (started > Date.parse(String(out[i]!.startedAt))) out[i] = r;
  }
  return out;
}

/** `statusCheckRollup` of `gh pr view --json` → one word, and the names of the failed checks. Check runs and commit statuses both count. */
export function readChecks(rollup: unknown): { checks: PrChecks; failed: string[] } {
  if (!Array.isArray(rollup) || rollup.length === 0) return { checks: "none", failed: [] };
  let pending = false;
  let fail = false;
  const failed: string[] = [];
  for (const r of latestAttempts(rollup)) {
    const conclusion = String(r.conclusion ?? "").toUpperCase();
    const state = String(r.state ?? "").toUpperCase();
    const status = String(r.status ?? "").toUpperCase();
    if (FAILED.has(conclusion) || FAILED.has(state)) {
      fail = true;
      const name = checkName(typeof r.name === "string" ? r.name : r.context);
      if (name && failed.length < FAILED_NAMES && !failed.includes(name)) failed.push(name);
    } else if (state === "PENDING" || state === "EXPECTED" || (status && status !== "COMPLETED")) pending = true;
  }
  return { checks: fail ? "fail" : pending ? "pending" : "pass", failed };
}

/** A check's name on one line: whoever wrote the workflow chose it. */
function checkName(v: unknown): string {
  return typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, FAILED_NAME_CHARS) : "";
}

export class GhError extends Error {
  constructor(message: string, readonly missing: boolean) {
    super(message);
  }
}

export type GhRun = (args: string[]) => Promise<string>;

/** The user's `gh`, as an exe with an argument array (no shell), never prompting. */
export const runGh: GhRun = (args) =>
  new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      { timeout: GH_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" } },
      (err, stdout) => {
        if (!err) return resolve(stdout);
        const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
        reject(new GhError(missing ? "gh is not installed" : err.message, missing));
      },
    );
  });

type View = Pick<PrInfo, "title" | "state" | "draft" | "conflict" | "checks" | "failed_checks" | "additions" | "deletions">;

/** Parsed `gh pr view --json` → the fields this book keeps (+ `unknown`: GitHub has not computed mergeability yet); null when it is not a PR object. */
export function parseView(raw: string): (View & { unknown: boolean }) | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || typeof v.number !== "number") return null;
  const st = String(v.state ?? "").toUpperCase();
  const state: PrState = st === "MERGED" ? "merged" : st === "CLOSED" ? "closed" : "open";
  const { checks, failed } = readChecks(v.statusCheckRollup);
  return {
    title: typeof v.title === "string" ? v.title : "",
    state,
    draft: v.isDraft === true,
    conflict: String(v.mergeable ?? "").toUpperCase() === "CONFLICTING",
    checks,
    ...(failed.length ? { failed_checks: failed } : {}),
    additions: typeof v.additions === "number" ? v.additions : 0,
    deletions: typeof v.deletions === "number" ? v.deletions : 0,
    unknown: String(v.mergeable ?? "").toUpperCase() === "UNKNOWN",
  };
}

const VIEW_KEYS = ["title", "state", "draft", "conflict", "checks", "additions", "deletions"] as const;

/**
 * Put a read into the record; true = something the user sees changed. GitHub answers "unknown" for a while after a
 * push or a merge into the base: an open PR keeps its last known conflict then, so the word does not blink.
 */
function apply(pr: PrInfo, view: View & { unknown: boolean }): boolean {
  const next: View = { ...view, conflict: view.unknown && view.state === "open" ? pr.conflict : view.conflict };
  const changed = VIEW_KEYS.some((k) => pr[k] !== next[k]) || (pr.failed_checks ?? []).join("\n") !== (next.failed_checks ?? []).join("\n");
  for (const k of VIEW_KEYS) (pr as Record<string, unknown>)[k] = next[k];
  if (next.failed_checks) pr.failed_checks = next.failed_checks;
  else delete pr.failed_checks;
  return changed;
}

export interface PrWatchOptions {
  /** `prs.json` in the core data folder. */
  file: string;
  gh?: GhRun;
  /** Timer tick (default `PR_POLL_MS`); each tick reads the open PRs that are due. */
  pollMs?: number;
  now?: () => number;
}

type Notify = (method: string, params?: unknown) => void;

/**
 * The book of linked PRs. Reads: right after a link, when a turn of a chat with an open PR ends, and open PRs
 * on the `docs/pr-watch.md` rhythm (60 s busy, 5 min idle, 15 min after a day unchanged) once a client
 * listens (`subscribe`; Studio main does it on every core start). Also when the user looks at the chat (`refresh`),
 * and when another PR of the same repo was merged: that may have put them in conflict. Merged and closed PRs are
 * not read again.
 * One read at a time; a tick that finds a read running skips its turn.
 */
export class PrWatch {
  private prs = new Map<string, PrInfo>();
  private readonly ready: Promise<void>;
  private readonly listeners = new Set<Notify>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private queue: string[] = [];
  private draining: Promise<void> | null = null;
  /** When each open PR is due (ms); missing = now. Not saved: a new core reads every open PR once. */
  private due = new Map<string, number>();
  /** Since when each PR's read has not changed (quiet rhythm). */
  private stableSince = new Map<string, number>();
  /** When each PR was last read or tried (`refresh`). */
  private tried = new Map<string, number>();
  private saving: Promise<void> = Promise.resolve();
  private readonly gh: GhRun;
  private readonly now: () => number;

  constructor(private readonly o: PrWatchOptions) {
    this.gh = o.gh ?? runGh;
    this.now = o.now ?? Date.now;
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.o.file, "utf8")) as { prs?: unknown };
      for (const p of Array.isArray(raw.prs) ? raw.prs : []) {
        const pr = clean(p);
        if (pr) this.prs.set(pr.url, pr);
      }
    } catch {
      /* no file yet, or unreadable: start empty */
    }
  }

  async list(): Promise<PrInfo[]> {
    await this.ready;
    return [...this.prs.values()].map((p) => ({ ...p, sessions: [...p.sessions] }));
  }

  /** A client wants `pr.changed`; open PRs are read now and then every `pollMs`. */
  async subscribe(notify: Notify): Promise<PrInfo[]> {
    await this.ready;
    this.listeners.add(notify);
    if (!this.timer) {
      this.timer = setInterval(() => void this.poll(), this.o.pollMs ?? PR_POLL_MS);
      this.timer.unref?.();
    }
    // After the answer has gone out: what this read finds must not reach the client before the older list.
    setTimeout(() => void this.poll(), 0).unref?.();
    return this.list();
  }

  /** A chat got a new id (reopen failed, the thread moved to a new session): its PRs follow it. */
  async rename(from: string, to: string): Promise<void> {
    await this.ready;
    let any = false;
    for (const p of this.prs.values()) {
      const i = p.sessions.indexOf(from);
      if (i < 0) continue;
      any = true;
      if (p.sessions.includes(to)) p.sessions.splice(i, 1);
      else p.sessions[i] = to;
    }
    if (any) this.changed();
  }

  /** Link `url` to a chat (`createdPr` found it) and read it. */
  async link(sessionId: string, found: { url: string; repo: string; number: number }): Promise<void> {
    await this.ready;
    const had = this.prs.get(found.url);
    if (had) {
      if (!had.sessions.includes(sessionId)) had.sessions.push(sessionId);
      // A chat that runs `gh pr create` again on a closed PR may have reopened it.
      if (had.state !== "merged") had.state = "open";
      this.due.delete(found.url);
    } else {
      this.prs.set(found.url, {
        url: found.url,
        repo: found.repo,
        number: found.number,
        title: "",
        state: "open",
        draft: false,
        conflict: false,
        checks: "none",
        additions: 0,
        deletions: 0,
        sessions: [sessionId],
        linked_at: this.now(),
      });
    }
    this.changed();
    await this.read([found.url]);
  }

  /**
   * The user attached `found` to a chat by hand (T-194; the caller checked the link and the repo). Unlike
   * `link`, the PR is read first and only a PR gh can read enters the book: a mistyped number never shows a
   * badge. Already linked to this chat: nothing is read.
   */
  async attach(sessionId: string, found: { url: string; repo: string; number: number }): Promise<PrAttachResult> {
    await this.ready;
    const had = this.prs.get(found.url);
    if (had?.sessions.includes(sessionId)) return { ok: true, pr: { ...had, sessions: [...had.sessions] }, already: true };
    let raw: string;
    try {
      raw = await this.gh(["pr", "view", found.url, "--json", ATTACH_FIELDS]);
    } catch (e) {
      if (e instanceof GhError && e.missing) return { ok: false, reason: "gh_missing" };
      return { ok: false, reason: GH_NOT_FOUND.test(e instanceof Error ? e.message : String(e)) ? "not_found" : "gh_failed" };
    }
    const view = parseView(raw);
    if (!view) return { ok: false, reason: "gh_failed" };
    const key = canonicalUrl(raw) ?? found;
    const now = this.now();
    // Merged into a record a drain may be reading right now: its other chats stay.
    let pr = this.prs.get(key.url);
    if (pr?.sessions.includes(sessionId)) return { ok: true, pr: { ...pr, sessions: [...pr.sessions] }, already: true };
    if (pr) pr.sessions.push(sessionId);
    else {
      pr = { url: key.url, repo: key.repo, number: key.number, title: "", state: "open", draft: false, conflict: false, checks: "none", additions: 0, deletions: 0, sessions: [sessionId], linked_at: now };
      this.prs.set(key.url, pr);
    }
    apply(pr, view);
    pr.checked_at = now;
    this.tried.set(pr.url, now);
    delete pr.error;
    this.schedule(pr, view.unknown, true, now);
    this.changed();
    return { ok: true, pr: { ...pr, sessions: [...pr.sessions] } };
  }

  /** A turn of this chat ended: its open PRs may have been pushed to or merged. */
  async turnEnded(sessionId: string): Promise<void> {
    await this.ready;
    const urls = [...this.prs.values()].filter((p) => p.state === "open" && p.sessions.includes(sessionId)).map((p) => p.url);
    if (urls.length) await this.read(urls);
  }

  /**
   * The user looks at this chat (opened it, came back to the window), or asked for a fresh read of one PR
   * (`force`): read its open PRs, except those read within `PR_FRESH_MS`. Resolves when they are read.
   */
  async refresh(sessionId: string, o: { url?: string; force?: boolean } = {}): Promise<void> {
    await this.ready;
    const now = this.now();
    const urls = [...this.prs.values()]
      .filter((p) => p.state === "open" && p.sessions.includes(sessionId) && (!o.url || p.url === o.url))
      .filter((p) => o.force || now - (this.tried.get(p.url) ?? -Infinity) >= PR_FRESH_MS)
      .map((p) => p.url);
    if (urls.length) await this.read(urls);
  }

  /** Chats deleted for good: unlink them; a PR no chat points at leaves the book. */
  async forget(sessionIds: string[]): Promise<void> {
    await this.ready;
    if (!sessionIds.length) return;
    const gone = new Set(sessionIds);
    let any = false;
    for (const p of this.prs.values()) if (this.unlink(p, gone)) any = true;
    if (any) this.changed();
  }

  /**
   * The user took a PR off one chat (T-259), whoever linked it. Only this book changes, never GitHub; other
   * chats keep the PR. The chat gets it back by `attach`, or by running `gh pr create` for it again.
   */
  async detach(sessionId: string, url: string): Promise<PrDetachResult> {
    await this.ready;
    const pr = this.prs.get(url);
    if (!pr || !this.unlink(pr, new Set([sessionId]))) return { detached: false };
    this.changed();
    return { detached: true };
  }

  /** Take chats off a PR; without any chat left it leaves the book. False = none of them had it. */
  private unlink(p: PrInfo, gone: Set<string>): boolean {
    const keep = p.sessions.filter((s) => !gone.has(s));
    if (keep.length === p.sessions.length) return false;
    p.sessions = keep;
    if (!keep.length) {
      this.prs.delete(p.url);
      this.due.delete(p.url);
      this.stableSince.delete(p.url);
      this.tried.delete(p.url);
    }
    return true;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  /** Wait for reads and writes started so far (tests). */
  async settle(): Promise<void> {
    while (this.draining) await this.draining;
    await this.saving;
  }

  private async poll(): Promise<void> {
    if (this.draining || !this.listeners.size) return;
    const now = this.now();
    const open = [...this.prs.values()].filter((p) => p.state === "open" && (this.due.get(p.url) ?? 0) <= now).map((p) => p.url);
    if (open.length) await this.read(open);
  }

  /** Next read of an open PR after a read at `now`. */
  private schedule(pr: PrInfo, unknown: boolean, changed: boolean, now: number): void {
    if (changed || !this.stableSince.has(pr.url)) this.stableSince.set(pr.url, now);
    const busy = unknown || pr.checks === "pending" || pr.error !== undefined;
    const quiet = now - (this.stableSince.get(pr.url) ?? now) >= PR_QUIET_AFTER_MS;
    this.due.set(pr.url, now + (busy ? PR_POLL_MS : quiet ? PR_QUIET_MS : PR_IDLE_MS) - 1000);
  }

  private read(urls: string[]): Promise<void> {
    for (const u of urls) if (!this.queue.includes(u)) this.queue.push(u);
    if (!this.draining) {
      this.draining = this.drain().finally(() => {
        this.draining = null;
      });
    }
    return this.draining;
  }

  private async drain(): Promise<void> {
    while (this.queue.length) {
      const url = this.queue.shift()!;
      const pr = this.prs.get(url);
      if (!pr) continue;
      this.tried.set(url, this.now());
      try {
        const view = parseView(await this.gh(["pr", "view", url, "--json", FIELDS]));
        if (this.prs.get(url) !== pr) continue; // unlinked while reading (and maybe linked again: that record has its own read)
        if (!view) {
          this.fail(pr, "gh_failed");
          continue;
        }
        const merged = pr.state === "open" && view.state === "merged";
        const changed = [apply(pr, view), pr.error !== undefined, pr.checked_at === undefined].includes(true);
        pr.checked_at = this.now();
        delete pr.error;
        this.schedule(pr, view.unknown, changed, pr.checked_at);
        if (changed) this.changed();
        else this.tell(); // only `checked_at` moved
        if (merged) {
          const repo = pr.repo.toLowerCase();
          for (const p of this.prs.values()) if (p.state === "open" && p.repo.toLowerCase() === repo && !this.queue.includes(p.url)) this.queue.push(p.url);
        }
      } catch (e) {
        if (this.prs.get(url) !== pr) continue;
        this.fail(pr, e instanceof GhError && e.missing ? "gh_missing" : "gh_failed");
      }
    }
  }

  private fail(pr: PrInfo, error: NonNullable<PrInfo["error"]>): void {
    const was = pr.error;
    pr.error = error;
    this.schedule(pr, false, false, this.now());
    if (was !== error) this.changed();
  }

  private changed(): void {
    this.save();
    this.tell();
  }

  private tell(): void {
    const prs = [...this.prs.values()].map((p) => ({ ...p, sessions: [...p.sessions] }));
    for (const n of this.listeners) {
      try {
        n("pr.changed", { prs });
      } catch {
        this.listeners.delete(n);
      }
    }
  }

  private save(): void {
    const body = JSON.stringify({ v: 1, prs: [...this.prs.values()] }, null, 2) + "\n";
    this.saving = this.saving
      .then(async () => {
        await mkdir(path.dirname(this.o.file), { recursive: true });
        const tmp = `${this.o.file}.${process.pid}.tmp`;
        await writeFile(tmp, body);
        await retry(() => rename(tmp, this.o.file));
      })
      .catch(() => undefined);
  }
}

/** GitHub's own link of the PR in a `gh pr view --json url` answer, or null. */
function canonicalUrl(raw: string): { url: string; repo: string; number: number } | null {
  try {
    const url = (JSON.parse(raw) as { url?: unknown }).url;
    return typeof url === "string" ? parsePrInput(url) : null;
  } catch {
    return null;
  }
}

/** A record read back from `prs.json`, or null when it is not one. */
function clean(p: unknown): PrInfo | null {
  if (typeof p !== "object" || p === null) return null;
  const r = p as Record<string, unknown>;
  const found = typeof r.url === "string" ? firstPrUrl(r.url) : null;
  if (!found || found.url !== r.url) return null;
  const sessions = Array.isArray(r.sessions) ? r.sessions.filter((s): s is string => typeof s === "string" && s !== "") : [];
  if (!sessions.length) return null;
  const state: PrState = r.state === "merged" || r.state === "closed" ? r.state : "open";
  const failed = Array.isArray(r.failed_checks) ? r.failed_checks.map(checkName).filter(Boolean).slice(0, FAILED_NAMES) : [];
  const checks: PrChecks = r.checks === "pass" || r.checks === "fail" || r.checks === "pending" ? r.checks : "none";
  return {
    url: found.url,
    repo: found.repo,
    number: found.number,
    title: typeof r.title === "string" ? r.title : "",
    state,
    draft: r.draft === true,
    conflict: r.conflict === true,
    checks,
    ...(checks === "fail" && failed.length ? { failed_checks: failed } : {}),
    additions: typeof r.additions === "number" ? r.additions : 0,
    deletions: typeof r.deletions === "number" ? r.deletions : 0,
    sessions: [...new Set(sessions)],
    linked_at: typeof r.linked_at === "number" ? r.linked_at : 0,
    ...(typeof r.checked_at === "number" ? { checked_at: r.checked_at } : {}),
  };
}
