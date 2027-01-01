// A result on GitHub (T-280.6): a branch of its own and a draft pull request, only when the user says so. Looked at first
// (`planPush`: nothing is written anywhere), and looked at again right before the push, which refuses when it is not what
// the user saw. git pushes the finished commit out of the user's repository, `gh` talks to GitHub with the user's
// sign-in. Nothing here reads a file of the sandbox, and the AI has no part in it.
import { createHash } from "node:crypto";
import { firstPrUrl } from "../github/prs.js";
import { redact } from "../store/redact.js";
import { findLeaks, isSettings, secretFile, textOf } from "./leaks.js";
import { type Done, exitText, type Procs } from "./proc.js";
import type { JobRecord, JobResult } from "./types.js";
import { watchFiles } from "./watch.js";

export type PushProblemCode =
  | "no_origin"
  | "not_github"
  | "gh_missing"
  | "gh_signed_out"
  | "no_access"
  | "offline"
  | "github_failed"
  | "empty_repository"
  | "branch_taken"
  | "nothing_new"
  | "too_many_commits"
  | "too_large"
  | "push_failed"
  | "changed"
  | "secrets"
  /** Only for the phone (T-280.14): what the user has to see in Studio first. */
  | "phone_unpushed"
  | "phone_runs"
  | "phone_files";

export class PushError extends Error {
  constructor(
    readonly code: PushProblemCode,
    message: string,
  ) {
    super(message);
  }
}

/** What was done to get a result to GitHub, for the screen. What is there, `planPush` asks GitHub. */
export interface JobPush {
  /** `owner/name`. */
  repo: string;
  branch: string;
  /** The branch the pull request goes into. */
  base: string;
  pushed?: true;
  pr?: { url: string; number: number };
}

export interface PushSecret {
  /** Not there: it is in the text of the commit, or without one in that of the pull request. */
  file?: string;
  line?: number;
  commit?: string;
  kind: string;
}

export interface PushPlan {
  ready: boolean;
  problem?: { code: PushProblemCode; message: string };
  repo?: string;
  public?: boolean;
  branch?: string;
  base?: string;
  /** Commits of the user that GitHub does not have yet and that go along, newest first. */
  unpushed: Array<{ commit: string; title: string; date: string }>;
  /** Commits the pull request shows as well: they are on GitHub, but not in `base`. Counted to 200. */
  more: number;
  /** Files of the result that run by themselves. */
  runs: string[];
  /** Why it is not pushed. Where, never what. */
  secrets: PushSecret[];
  title: string;
  body: string;
  /** The branch is there already, only the pull request is missing. */
  pushed?: true;
  /** What the user saw; `push` wants it back. */
  token?: string;
}

export interface PushJob {
  procs: Procs;
  /** The user's repository. */
  repo: string;
  job: JobRecord & { result: JobResult; base: string };
  /** Tests: which GitHub repository a remote is, and smaller limits. */
  repoOf?: (url: string) => string | null;
  limits?: { bytes?: number; ms?: number };
  /** The phone asks (T-280.14). */
  phone?: true;
  /** Throws when the phone was thrown out since it asked for the push. */
  still?: () => void;
}

/** Files of a result the phone lists; what it cannot list it cannot push. */
export const PHONE_FILES = 300;

/** Notes about branches that are asked about: each is a request. */
const MAX_NOTES = 5;
/** More commits than this are not a job's work: the branch it started from is not on GitHub, or nobody fetched for long. */
const MAX_COMMITS = 200;
const MAX_BYTES = 100 * 1024 * 1024;
const SCAN_MS = 60_000;
const MAX_FOUND = 50;
const ASK_MS = 60_000;
const PUSH_MS = 10 * 60_000;
const SHA = /^[0-9a-f]{40,64}$/;

/** git on the user's repository. Not with replaced objects: what is looked at must be what goes out. */
const gitOf = (p: PushJob) => (args: string[], o: Parameters<Procs["git"]>[2] = {}) => p.procs.git(p.repo, args, { ...o, env: { GIT_NO_REPLACE_OBJECTS: "1" } });
const out = (r: Done) => r.stdout.toString("utf8");

/** Words of git and gh for the user: without a login in an address, without keys. */
export function clean(text: string): string {
  return redact(text.replace(/\/\/[^@/\s]+@/g, "//")).trim().slice(-600);
}
const why = (r: Done) => (r.timedOut ? "it took too long" : clean(r.stderr) || exitText(r.code));

/** `owner/name` when an address leads to github.com over https or ssh. */
export function githubRepo(url: string): string | null {
  const m = /^(?:https:\/\/(?:[^@/\s]*@)?(?:www\.)?github\.com(?::443)?\/|ssh:\/\/(?:[^@/\s]*@)?(?:ssh\.)?github\.com(?::\d+)?\/|(?:[\w.-]+@)?github\.com:\/?)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The one GitHub repository `origin` stands for, to fetch and to push. */
async function originOf(p: PushJob): Promise<string> {
  const git = gitOf(p);
  const [from, to] = await Promise.all([git(["remote", "get-url", "--all", "origin"]), git(["remote", "get-url", "--push", "--all", "origin"])]);
  const urls = (r: Done) => out(r).split("\n").map((l) => l.trim()).filter(Boolean);
  // 2 is git's own "no such remote"; anything else, such as a PC too busy to answer, says nothing about the project.
  const broken = [from, to].find((r) => r.code !== 0 && r.code !== 2);
  if (broken) throw new Error(`git could not be asked about this project: ${why(broken)}`);
  if (from.code === 2 || !urls(from).length) throw new PushError("no_origin", 'this project has no remote called "origin". Add one that leads to its repository on GitHub, then check again');
  const repos = new Set([...urls(from), ...urls(to)].map((u) => (p.repoOf ?? githubRepo)(u)?.toLowerCase()));
  if (repos.has(undefined)) throw new PushError("not_github", 'the remote "origin" of this project is not on github.com, and 5ilence can only push there');
  if (repos.size !== 1 || urls(to).length !== 1) throw new PushError("not_github", 'the remote "origin" of this project fetches from one place and pushes to another, which 5ilence does not do yet');
  return (p.repoOf ?? githubRepo)(urls(to)[0]!)!;
}

/** `gh api`: one plain request to GitHub, with the user's sign-in. */
async function api(p: PushJob, method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
  const r = await p.procs.gh(["api", "--hostname", "github.com", "--method", method, path, ...(body === undefined ? [] : ["--input", "-"])], { timeoutMs: ASK_MS, ...(body === undefined ? {} : { input: Buffer.from(JSON.stringify(body)) }) });
  if (r.code === 0) {
    try {
      return JSON.parse(out(r)) as unknown;
    } catch {
      throw new PushError("github_failed", "GitHub answered with something 5ilence does not understand");
    }
  }
  if (r.code === null && /ENOENT/.test(r.stderr)) throw new PushError("gh_missing", "the GitHub program (gh) is not installed. Get it from cli.github.com and sign in with `gh auth login`, then check again");
  if (r.code === 4 || /HTTP 401/.test(r.stderr)) throw new PushError("gh_signed_out", "the GitHub program (gh) is not signed in. Run `gh auth login` in a terminal, then check again");
  if (/HTTP 404/.test(r.stderr)) throw new PushError("no_access", "GitHub does not show this repository to the account gh is signed in with");
  if (r.timedOut || /error connecting|dial tcp|no such host|timeout/i.test(r.stderr)) throw new PushError("offline", "GitHub could not be reached. Check the connection and try again");
  let said = "";
  try {
    const e = JSON.parse(out(r)) as { message?: unknown; errors?: Array<{ message?: unknown }> };
    said = [e.message, ...(Array.isArray(e.errors) ? e.errors.map((x) => x?.message) : [])].filter((x) => typeof x === "string").join(": ");
  } catch {
    /* gh's own words then */
  }
  throw new PushError("github_failed", said || r.stderr.trim() ? `GitHub refused: ${said ? clean(said) : why(r)}` : `the GitHub program (gh) failed: ${why(r)}`);
}

interface There {
  repo: string;
  public: boolean;
  /** The default branch: where the pull request goes, and where nothing is ever pushed. */
  base: string;
  /** Branches on the server now. */
  heads: Map<string, string>;
}

async function lookAt(p: PushJob, name: string): Promise<There> {
  const [info, refs] = await Promise.all([api(p, "GET", `repos/${name}`) as Promise<Record<string, unknown>>, gitOf(p)(["ls-remote", "--heads", "origin"], { timeoutMs: ASK_MS, maxBytes: MAX_BYTES })]);
  const { full_name: repo, default_branch: base } = info;
  if (typeof repo !== "string" || !githubRepo(`https://github.com/${repo}`) || typeof base !== "string" || !base) throw new PushError("github_failed", "GitHub answered with something 5ilence does not understand");
  if (info.archived === true) throw new PushError("no_access", "this repository is archived on GitHub: nothing can be pushed there");
  if ((info.permissions as { push?: unknown } | undefined)?.push === false) throw new PushError("no_access", "the account gh is signed in with may not push to this repository");
  if (refs.code !== 0) throw new PushError("offline", `git could not reach the repository on GitHub: ${why(refs)}`);
  const heads = new Map<string, string>();
  for (const l of out(refs).split("\n")) {
    const m = /^([0-9a-f]{40,64})\trefs\/heads\/(.+)$/.exec(l.trim());
    if (m) heads.set(m[2]!, m[1]!);
  }
  if (!heads.has(base)) throw new PushError("empty_repository", `the repository on GitHub has no branch "${base}" yet: push your own work first`);
  return { repo, public: info.private !== true, base, heads };
}

/** A name nobody else uses, and that says nothing: a title can look like a key and be masked on the disk. */
export const pushBranch = (job: Pick<JobRecord, "id">): string => `job/${job.id}`;

interface Commit {
  id: string;
  parents: string[];
  date: string;
  message: string;
}

/**
 * Commits of this project that GitHub has, by its own word. Not the notes git keeps here (`refs/remotes/origin`): they are
 * as old as the last fetch, and what they point at may have been taken back since, or be of another repository when
 * `origin` was changed. So: where the branches are now, and older commits GitHub says are part of one.
 */
async function thereOf(p: PushJob, there: There): Promise<{ any: string[]; base: string[] }> {
  const { heads, base } = there;
  const refs = await gitOf(p)(["for-each-ref", "--contains", p.job.base, "--format=%(objectname) %(refname)", "refs/remotes/origin"], { maxBytes: MAX_BYTES });
  const main = await gitOf(p)(["rev-parse", "--verify", "-q", `refs/remotes/origin/${base}^{commit}`]);
  const notes = out(refs).split("\n").flatMap((l) => {
    const m = /^(\S+) refs\/remotes\/origin\/(.+)$/.exec(l.trim());
    return m && heads.has(m[2]!) ? [[m[1]!, m[2]!] as const] : [];
  });
  const ask = [[p.job.base, base] as const, ...(main.code === 0 ? [[out(main).trim(), base] as const] : []), ...notes.slice(0, MAX_NOTES)];
  const known = new Set(heads.values());
  const yes = await Promise.all(
    ask.filter(([c, to], n) => heads.get(to) !== c && ask.findIndex(([x, b]) => x === c && b === to) === n).map(async ([commit, branch]) => {
      const r = (await api(p, "GET", `repos/${there.repo}/compare/${commit}...${heads.get(branch)!}?per_page=1`).catch((e: unknown) => {
        if (e instanceof PushError && (e.code === "no_access" || e.code === "github_failed")) return null; // not known to be there
        throw e;
      })) as { behind_by?: unknown } | null;
      return r?.behind_by === 0 ? [{ commit, branch }] : [];
    }),
  );
  const proven = yes.flat();
  return { any: [...known, ...proven.map((x) => x.commit)], base: [heads.get(base)!, ...proven.filter((x) => x.branch === base).map((x) => x.commit)] };
}

/** Commits up to the result that are part of none of `not`, newest first. Those this PC does not know are left out. */
async function revList(p: PushJob, not: string[], max: number): Promise<Array<{ id: string; parents: string[] }>> {
  const r = await gitOf(p)(["rev-list", "--parents", "--ignore-missing", `--max-count=${max}`, "--stdin"], { input: Buffer.from([p.job.result.commit, ...not.map((c) => `^${c}`), ""].join("\n")), maxBytes: MAX_BYTES });
  if (r.code !== 0) throw new Error(`git rev-list: ${why(r)}`);
  return out(r).split("\n").flatMap((l) => {
    const [id, ...parents] = l.trim().split(" ");
    return id && SHA.test(id) ? [{ id, parents }] : [];
  });
}

/** What a push would send: every commit GitHub does not have, newest first. `more`: those it has, but not in the branch the pull request goes into. */
async function commitsOf(p: PushJob, there: There): Promise<{ commits: Commit[]; more: number }> {
  const on = await thereOf(p, there);
  const commits = await revList(p, on.any, MAX_COMMITS + 1);
  if (commits.length > MAX_COMMITS) throw new PushError("too_many_commits", `more than ${MAX_COMMITS} commits of this project are not on GitHub yet. Run \`git fetch\` or push your own branch first, then check again`);
  const more = Math.min(MAX_COMMITS, (await revList(p, on.base, MAX_COMMITS + commits.length)).length - commits.length);
  if (!commits.length) return { commits: [], more };
  const log = await gitOf(p)(["log", "--no-walk=unsorted", "--no-show-signature", "--encoding=UTF-8", "-z", "--format=%H%n%aI%n%B", "--stdin"], { input: Buffer.from(commits.map((c) => `${c.id}\n`).join("")), maxBytes: MAX_BYTES });
  const said = new Map(out(log).split("\0").map((x) => /^\n?([0-9a-f]+)\n(.*)\n([^]*)$/.exec(x)).flatMap((m) => (m ? [[m[1]!, { date: m[2]!, message: m[3]!.trim() }]] : [])));
  return {
    more,
    commits: commits.map((c) => {
      const x = said.get(c.id);
      if (!x) throw new Error(`git log: ${why(log)}`);
      return { ...c, ...x };
    }),
  };
}

interface Version {
  commit: Commit;
  /** As git has it: names need not be UTF-8, and two that are not may look the same. */
  name: string;
  blob: string;
  /** What the file was in each parent; none where it was not there. */
  before: string[];
  /** Files the same commit took away: a new one may be one of them under another name. */
  gone: Array<{ name: string; blob: string }>;
}

const NONE = /^0+$/;
const shown = (name: string): string => Buffer.from(name, "latin1").toString("utf8");

/** Every version of a file these commits bring along. */
async function versionsOf(p: PushJob, commits: Commit[]): Promise<Version[]> {
  // `-m`: a merge against each parent, so that what only the merge itself wrote is there too.
  const r = await gitOf(p)(["diff-tree", "--stdin", "-r", "-m", "--root", "--raw", "-z", "--no-renames", "--no-abbrev"], { input: Buffer.from(commits.map((c) => `${c.id}\n`).join("")), maxBytes: MAX_BYTES });
  if (r.code !== 0) throw new Error(`git diff-tree: ${why(r)}`);
  const found = new Map<string, Version & { seen: number }>();
  const byId = new Map(commits.map((c) => [c.id, c]));
  const gone = new Map(commits.map((c) => [c.id, [] as Version["gone"]]));
  let commit: Commit | undefined;
  const parts = r.stdout.toString("latin1").split("\0");
  for (let i = 0; i < parts.length; i++) {
    const raw = /^:\d+ (\d+) (\S+) (\S+) [A-Z]/.exec(parts[i]!);
    if (!raw) {
      commit = byId.get(parts[i]!.trim()) ?? commit;
      continue;
    }
    const name = parts[++i]!;
    const [, mode, old, blob] = raw;
    if (!commit) throw new Error("git diff-tree: no commit");
    if (NONE.test(blob!) && !raw[0].startsWith(":160000")) gone.get(commit.id)!.push({ name, blob: old! });
    if (mode === "160000" || NONE.test(blob!)) continue;
    const key = `${commit.id}:${name}`;
    const v = found.get(key) ?? { commit, name, blob: blob!, before: [], gone: gone.get(commit.id)!, seen: 0 };
    found.set(key, v);
    v.seen++;
    if (!NONE.test(old!)) v.before.push(old!);
  }
  // Fewer than there are parents: one of them has the very same file, and nothing in it is new.
  return [...found.values()].filter((v) => v.seen >= Math.max(1, v.commit.parents.length));
}

/** Contents of blobs, in one call. */
async function blobsOf(p: PushJob, ids: string[]): Promise<Map<string, Buffer>> {
  const found = new Map<string, Buffer>();
  if (!ids.length) return found;
  const r = await gitOf(p)(["cat-file", "--batch", "--buffer"], { input: Buffer.from(`${ids.join("\n")}\n`), maxBytes: p.limits?.bytes ?? MAX_BYTES, timeoutMs: 2 * 60_000 });
  if (r.tooBig) throw new PushError("too_large", `there is more than ${MAX_BYTES / 1024 / 1024} MB to push, too much to look for secrets in it`);
  for (let at = 0; at < r.stdout.length; ) {
    const end = r.stdout.indexOf(10, at);
    const head = /^([0-9a-f]+) \w+ (\d+)$/.exec(r.stdout.toString("latin1", at, end < 0 ? undefined : end));
    if (!head) break;
    found.set(head[1]!, r.stdout.subarray(end + 1, end + 1 + Number(head[2])));
    at = end + 2 + Number(head[2]);
  }
  if (r.code !== 0 || ids.some((b) => !found.has(b))) throw new Error(`git cat-file: ${why(r)}`);
  return found;
}

/**
 * Secrets in everything that would go out. Not new is one that the same look finds in the file as a parent had it, for a
 * new file in one the commit took away (it was moved): then it is on GitHub, or found there.
 */
async function secretsIn(p: PushJob, commits: Commit[], words: string): Promise<PushSecret[]> {
  const until = Date.now() + (p.limits?.ms ?? SCAN_MS);
  const known = new Map<string, Awaited<ReturnType<typeof findLeaks>>>();
  const look = async (id: string, text: () => string, settings: boolean) => {
    const key = `${id}:${settings}`;
    if (!known.has(key)) known.set(key, await findLeaks(text(), settings, until));
    const found = known.get(key);
    if (!found) throw new PushError("too_large", "there is too much to push to look for secrets in it");
    return found;
  };
  const out: PushSecret[] = [];
  const versions = await versionsOf(p, commits);
  const now = await blobsOf(p, [...new Set(versions.map((v) => v.blob))]);
  const earlier = (v: Version) => (v.before.length ? v.before.map((blob) => ({ name: v.name, blob })) : v.gone);
  const bad: Array<{ v: Version; found: Array<{ kind: string; line: number; value: string }> }> = [];
  for (const v of versions) {
    const file = shown(v.name);
    // Whatever is in it now: only the very same content, moved, is no news.
    if (secretFile(file) && !earlier(v).some((b) => b.blob === v.blob)) out.push({ file, commit: v.commit.id, kind: "file that holds secrets" });
    const found = await look(v.blob, () => textOf(now.get(v.blob)!), isSettings(file));
    if (found.length) bad.push({ v, found });
  }
  const then = await blobsOf(p, [...new Set(bad.flatMap(({ v }) => earlier(v).map((b) => b.blob)))]);
  for (const { v, found } of bad) {
    const file = shown(v.name);
    const old = new Set<string>();
    for (const b of earlier(v)) for (const l of await look(b.blob, () => textOf(then.get(b.blob)!), isSettings(shown(b.name)))) old.add(l.value);
    for (const l of found) if (!old.has(l.value)) out.push({ file, line: l.line, commit: v.commit.id, kind: l.kind });
    if (out.length >= MAX_FOUND) return out.slice(0, MAX_FOUND);
  }
  for (const c of commits) {
    const found = await look(c.id, () => c.message, true);
    for (const l of found) out.push({ commit: c.id, kind: l.kind });
    // The result's own words are masked before they become a commit. One made before that: what the screen shows is not what is in it.
    if (!found.length && c.id === p.job.result.commit && redact(c.message) !== c.message) out.push({ commit: c.id, kind: "password or key" });
  }
  if (!out.some((x) => x.file === undefined)) for (const l of await look("words", () => words, true)) out.push({ kind: l.kind });
  return out.slice(0, MAX_FOUND);
}

/** The parts of a package.json that run something. `undefined`: not to be read. */
function running(text: string): string | undefined {
  try {
    const { scripts, pnpm } = JSON.parse(text) as Record<string, unknown>;
    return JSON.stringify([scripts, pnpm]);
  } catch {
    return undefined;
  }
}

/** Files of the result that run by themselves: on GitHub as soon as they are there, on the user's PC once merged. */
async function runsOf(p: PushJob): Promise<string[]> {
  const { files, commit } = p.job.result;
  const runs = new Set(watchFiles(files).filter((w) => w.why === "runs" || w.why === "link").map((w) => w.path));
  const at = async (c: string, file: string) => {
    const r = await gitOf(p)(["cat-file", "blob", `${c}:${file}`]);
    return r.code === 0 ? r.stdout.toString("utf8") : "";
  };
  for (const { path, change } of files) {
    if (!/(^|\/)package\.json[. ]*$/i.test(path)) continue;
    const [was, is] = [running(change === "added" ? "{}" : await at(p.job.base, path)), running(change === "deleted" ? "{}" : await at(commit, path))];
    if (was === undefined || is === undefined || was !== is) runs.add(path);
  }
  return [...runs].sort();
}

/** Title and text of the pull request: the user's own words and what 5ilence saw. Nothing the AI wrote: it would be public, and could call people or close issues. */
function words(job: PushJob["job"]): { title: string; body: string } {
  const { checks } = job;
  const line = (s: string) => s.replace(/\s+/g, " ").trim();
  const ran = checks && checks.state !== "unchecked" && !checks.stale ? checks.results.map((c) => `- ${c.ok ? "passed" : "**failed**"}: \`${line(c.command).replaceAll("`", "'")}\``) : ["- Nothing was checked."];
  const body = [
    ...(job.result.finished ? [] : ["> This job ended before it was done.", ""]),
    job.goal.trim(),
    "",
    "**Done when** (what the AI says)",
    "",
    ...job.criteria.map((c) => `- [${c.met ? "x" : " "}] ${line(c.text)}`),
    "",
    "**Checks** (what 5ilence ran)",
    "",
    ...ran,
    "",
    `Written by an AI in an away job of 5ilence (${job.id}). Read it before you merge it.`,
  ].join("\n");
  // As the record on the disk and the commit have them: what is masked there is no text for others either.
  return { title: redact(line(job.title)), body: redact(body) };
}

/** What would be pushed, and what is in the way. Only looks. */
export async function planPush(p: PushJob): Promise<PushPlan> {
  const { result } = p.job;
  const { title, body } = words(p.job);
  const plan: PushPlan = { ready: false, unpushed: [], more: 0, runs: await runsOf(p), secrets: [], title, body };
  try {
    const there = await lookAt(p, await originOf(p));
    const { repo, base, heads } = there;
    const branch = pushBranch(p.job);
    Object.assign(plan, { repo, public: there.public, branch, base } satisfies Partial<PushPlan>);
    const has = heads.get(branch);
    if (branch.toLowerCase() === base.toLowerCase() || (has !== undefined && has !== result.commit)) throw new PushError("branch_taken", `the branch "${branch}" is already on GitHub with something else in it`);
    const above = [...heads.keys()].find((b) => b.toLowerCase() === "job");
    if (above) throw new PushError("branch_taken", `there is a branch "${above}" on GitHub, and next to it none can be called "${branch}"`);
    if (has) plan.pushed = true;
    // The branch is one of the live ones: then nothing is left to push.
    const { commits, more } = await commitsOf(p, there);
    if (!has && !commits.some((c) => c.id === result.commit)) {
      if ((await gitOf(p)(["cat-file", "-e", result.commit])).code !== 0) throw new Error("the commit with the result is not in the project any more");
      throw new PushError("nothing_new", "GitHub has this result already, in another branch");
    }
    plan.more = has ? 0 : more;
    plan.unpushed = commits.filter((c) => c.id !== result.commit).map((c) => ({ commit: c.id, title: c.message.split("\n")[0]!.slice(0, 300), date: c.date }));
    plan.secrets = await secretsIn(p, commits, `${title}\n${body}`);
    if (plan.secrets.length) throw new PushError("secrets", "there is something in it that looks like a password or key, so 5ilence does not push it");
    // Here, so that `push` refuses too: anybody who knows the plan can work out its token.
    if (p.phone) {
      if (plan.unpushed.length) throw new PushError("phone_unpushed", "commits of the user that are not on GitHub yet would go along. Push it in Studio, which shows them");
      if (plan.runs.length) throw new PushError("phone_runs", "it changes files that run by themselves. Read them and push it in Studio");
      if (result.files.length > PHONE_FILES) throw new PushError("phone_files", `it changes more than ${PHONE_FILES} files, more than the phone lists. Push it in Studio`);
    }
    plan.token = createHash("sha256")
      .update(JSON.stringify([repo, there.public, branch, base, has ?? null, commits.map((c) => c.id), plan.more, plan.runs, title, body]))
      .digest("hex");
    plan.ready = true;
  } catch (e) {
    if (!(e instanceof PushError)) throw e;
    plan.problem = { code: e.code, message: e.message };
  }
  return plan;
}

interface Pull {
  html_url?: unknown;
  head?: { ref?: unknown; repo?: { full_name?: unknown } | null };
}

/** The pull request of the branch: the one that is there, else a new draft. */
async function pullRequest(p: PushJob, { repo, branch, base }: JobPush, title: string, body: string): Promise<{ url: string; number: number }> {
  const known = (pr: unknown) => {
    const found = firstPrUrl(String((pr as Pull | null)?.html_url ?? ""));
    if (!found || found.repo.toLowerCase() !== repo.toLowerCase()) throw new PushError("github_failed", "GitHub answered with something 5ilence does not understand");
    return { url: found.url, number: found.number };
  };
  const find = async () => {
    const list = await api(p, "GET", `repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${repo.split("/")[0]!}:${branch}`)}`);
    // GitHub gives every pull request when it does not like the filter.
    const mine = (Array.isArray(list) ? (list as Pull[]) : []).find((x) => x?.head?.ref === branch && String(x.head.repo?.full_name).toLowerCase() === repo.toLowerCase());
    return mine && known(mine);
  };
  const there = await find();
  if (there) return there;
  try {
    return known(await api(p, "POST", `repos/${repo}/pulls`, { title, head: branch, base, body, draft: true }));
  } catch (e) {
    // The answer to an earlier try was lost, or came late.
    const late = await find().catch(() => undefined);
    if (late) return late;
    throw e;
  }
}

/**
 * Push the result and open its pull request, when `token` is that of the plan as it is now. `note` keeps every step: the
 * next try goes on from there.
 */
export async function pushResult(p: PushJob, token: string, note: (push: JobPush, commits: number) => void): Promise<JobPush> {
  const plan = await planPush(p);
  if (plan.problem) throw new PushError(plan.problem.code, plan.problem.message);
  if (plan.token !== token) throw new PushError("changed", "something changed since you looked at it. Look at it once more");
  let push: JobPush = { repo: plan.repo!, branch: plan.branch!, base: plan.base!, ...(plan.pushed ? { pushed: true } : {}) };
  const commits = plan.pushed ? 0 : plan.unpushed.length + 1;
  p.still?.(); // the last moment: what is on GitHub cannot be taken back
  note(push, commits);
  if (!push.pushed) {
    const r = await gitOf(p)(["-c", "remote.origin.mirror=false", "push", "--porcelain", "--no-follow-tags", "--no-signed", "--no-recurse-submodules", "origin", `${p.job.result.commit}:refs/heads/${push.branch}`], { timeoutMs: PUSH_MS });
    if (r.code !== 0) {
      const refused = [...out(r).split("\n").filter((l) => l.startsWith("!")).map((l) => l.split("\t").at(-1)!), ...r.stderr.split("\n").filter((l) => /^remote: \S/.test(l))];
      throw new PushError("push_failed", `the branch was not pushed: ${refused.length ? clean(refused.join("\n")) : why(r)}`);
    }
    push = { ...push, pushed: true };
    note(push, commits);
  }
  push = { ...push, pr: await pullRequest(p, push, plan.title, plan.body) };
  note(push, commits);
  return push;
}
