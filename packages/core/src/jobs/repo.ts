// The code of an away job, into the sandbox and out of it (T-280.3). It travels as git bundles through stdin and
// stdout; no path inside the sandbox is ever opened here. What comes out is hostile: it goes into a repository of the
// core first (`work.git`), and the user's repository is written once, when it receives the finished commit.
import { createReadStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Done, Procs } from "./proc.js";
import type { Sandbox } from "./sandbox.js";
import type { JobStartPoint } from "./types.js";

/** The repository cannot be used, or what came out of the sandbox cannot be taken. `message` is for the user or the AI. */
export class RepoError extends Error {
  constructor(
    readonly code: "not_git" | "no_commit" | "shallow" | "partial" | "submodules" | "lfs" | "git_failed" | "rejected",
    message: string,
  ) {
    super(message);
  }
}

export interface RepoFacts {
  /** Top folder of the checkout. */
  root: string;
  base: string;
  /** Files with changes that are not in the commit the job starts from. */
  uncommitted: number;
  /** The repository itself: still there when `root` was a worktree that is gone. */
  gitDir: string;
}

export interface FileChange {
  path: string;
  change: "added" | "modified" | "deleted";
  added: number;
  removed: number;
  /** `symlink`: it is or was a link to somewhere else. `mode`: only its permissions differ. */
  kind?: "symlink" | "mode";
}

export interface Checkpoint {
  commit: string;
  tree: string;
  files: FileChange[];
}

const BIG = 200 * 1024 * 1024;
const LONG = 10 * 60_000;
/** Long enough for `git add` on a big folder; hostile filters in the clone may also try to hang here. */
const OUT_MS = 5 * 60_000;
const OUT_REF = "refs/silence/out";
const FETCH = ["fetch", "-q", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance"];
const QUIET = ["-c", "fetch.prune=false", "-c", "fetch.pruneTags=false", "-c", "fetch.writeCommitGraph=false"];
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function jobRef(id: string): string {
  if (!SAFE_ID.test(id)) throw new Error("invalid job id");
  return `refs/silence/jobs/${id}`;
}

const why = (r: Done) => (r.timedOut ? "it took too long" : r.tooBig ? "too much output" : r.stderr.trim().slice(-600) || `exit ${r.code}`);
const text = (r: Done) => r.stdout.toString("utf8").trim();

/** Look at the user's repository; throws `RepoError` when a job cannot start from it. Only reads. */
export async function inspect(procs: Procs, folder: string): Promise<RepoFacts> {
  const top = await procs.git(folder, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0 || !text(top)) throw new RepoError("not_git", "this folder is not in a git repository");
  const root = path.resolve(text(top));
  const [head, shallow, partial, links, lfs, status, common] = await Promise.all([
    procs.git(root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]),
    procs.git(root, ["rev-parse", "--is-shallow-repository"]),
    procs.git(root, ["config", "--get-regexp", "^(extensions\\.partialclone|remote\\..*\\.promisor)$"]),
    procs.git(root, ["ls-files", "-s", "-z"], { maxBytes: BIG }),
    procs.git(root, ["grep", "-l", "-e", "filter=lfs", "HEAD", "--", ".gitattributes", "*/.gitattributes"]),
    procs.git(root, ["status", "--porcelain", "-z", "--untracked-files=all"], { maxBytes: BIG }),
    procs.git(root, ["rev-parse", "--git-common-dir"]),
  ]);
  if (head.code !== 0) throw new RepoError("no_commit", "the repository has no commit yet");
  if (text(shallow) === "true") throw new RepoError("shallow", "the repository is a shallow clone; run `git fetch --unshallow` first");
  if (text(partial)) throw new RepoError("partial", "the repository is a partial clone; away jobs need all of its files");
  if (links.stdout.toString("utf8").split("\0").some((l) => l.startsWith("160000 "))) throw new RepoError("submodules", "repositories with submodules are not supported yet");
  if (lfs.code === 0) throw new RepoError("lfs", "repositories with Git LFS are not supported yet");
  // With -z a rename is two entries, the second without a status.
  const uncommitted = status.stdout.toString("utf8").split("\0").filter((l) => /^[ MTADRCU?!]{2} /.test(l)).length;
  return { root, base: text(head), uncommitted, gitDir: path.resolve(root, text(common)) };
}

/** What `HEAD` is, in words. */
export async function startPoint(procs: Procs, root: string): Promise<JobStartPoint> {
  const [branch, title, there] = await Promise.all([
    procs.git(root, ["symbolic-ref", "--short", "-q", "HEAD"]),
    procs.git(root, ["log", "-1", "--no-show-signature", "--encoding=UTF-8", "--format=%s"]),
    procs.git(root, ["for-each-ref", "--contains", "HEAD", "--count=1", "--format=%(refname)", "refs/remotes/origin"]),
  ]);
  return { ...(branch.code === 0 && text(branch) ? { branch: text(branch) } : {}), title: text(title).slice(0, 200), on_github: there.code === 0 && text(there) !== "" };
}

/** Tracked files under `paths` differ from the last commit. */
export async function changedIn(procs: Procs, root: string, paths: string[]): Promise<boolean> {
  return (await procs.git(root, ["diff", "--quiet", "--no-ext-diff", "--no-textconv", "HEAD", "--", ...paths])).code !== 0;
}

/** A file as the starting commit has it; `null` when it has none. */
export async function fileAt(procs: Procs, root: string, commit: string, file: string): Promise<string | null> {
  const r = await procs.git(root, ["cat-file", "blob", `${commit}:${file}`]);
  return r.code === 0 ? r.stdout.toString("utf8") : null;
}

/** Runs in Git Bash behind the wall. `$1` = the starting commit, `$3` = the job. */
const ENTER = [
  "set -e",
  "mkdir job",
  "cat > job/in.bundle",
  "git init -q -b work job/repo",
  "cd job/repo",
  'echo "$3" > .git/5ilence-job',
  'git config core.autocrlf "$2"',
  "git config user.name 5ilence",
  "git config user.email job@5ilence.local",
  "git fetch -q --no-tags ../in.bundle HEAD",
  "git reset -q --hard FETCH_HEAD",
  "rm ../in.bundle",
  "git rev-parse HEAD",
].join("\n");

// An index of its own, filled from the starting commit: the AI's index stays as it is, a tracked file that .gitignore
// also names is not dropped, and line endings are judged against the committed file.
const LEAVE = [
  "set -e",
  "cd job/repo",
  // A paused job keeps its folder for days (T-280.4): never take one job's files for another's. `$3`: a job of a version that did not write its name.
  'if [ "$(cat .git/5ilence-job 2>/dev/null)" != "$2" ] && { [ -e .git/5ilence-job ] || [ -z "$3" ]; }; then echo "the sandbox does not hold the files of this job" >&2; exit 1; fi',
  'export GIT_INDEX_FILE="$PWD/../out.idx"',
  // Locks too: git killed in the middle of an earlier checkpoint leaves them, and no later one would work.
  `rm -f "$GIT_INDEX_FILE" "$GIT_INDEX_FILE.lock" .git/${OUT_REF}.lock`,
  'git read-tree "$1"',
  "git -c core.hooksPath=/dev/null -c core.fsmonitor=false add -A",
  "t=$(git write-tree)",
  'c=$(git commit-tree "$t" -p "$1" -m job)',
  `git update-ref ${OUT_REF} "$c"`,
  `git bundle create -q - ${OUT_REF} "^$1"`,
].join("\n");
const AUTHOR = { GIT_AUTHOR_NAME: "5ilence", GIT_AUTHOR_EMAIL: "job@5ilence.local", GIT_COMMITTER_NAME: "5ilence", GIT_COMMITTER_EMAIL: "job@5ilence.local" };

export class JobRepo {
  readonly work: string;
  private round = 0;

  constructor(
    private readonly procs: Procs,
    private readonly sandbox: Sandbox,
    /** The job's folder in the core's data. */
    private readonly dir: string,
    readonly root: string,
    /** The commit the job starts from; empty until `enter`. */
    public base = "",
    /** It may be from before its folder in the sandbox had a name. */
    private readonly unnamed = false,
  ) {
    this.work = path.join(dir, "work.git");
  }

  private get id(): string {
    return path.basename(this.dir);
  }

  private async git(repo: string, args: string[], o: Parameters<Procs["git"]>[2] = {}): Promise<string> {
    const r = await this.procs.git(repo, args, o);
    if (r.code !== 0) throw new RepoError("git_failed", `git ${args.find((a) => !a.startsWith("-") && !a.includes("="))}: ${why(r)}`);
    return text(r);
  }

  /** Copy the last commit into the core's own repository and into the sandbox. */
  async enter(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, "base.bundle");
    try {
      await this.git(this.root, ["bundle", "create", "-q", file, "HEAD"], { timeoutMs: LONG });
      // From the bundle, not from the repository again: HEAD may have moved meanwhile.
      const base = /^([0-9a-f]{40,64}) HEAD$/m.exec(await this.git(this.root, ["bundle", "list-heads", file]))?.[1];
      if (!base) throw new RepoError("git_failed", "the bundle of the repository has no HEAD");
      this.base = base;
      await this.git(this.dir, ["init", "-q", "--bare", this.work]);
      await this.git(this.work, [...FETCH, file, "HEAD:refs/heads/base"], { timeoutMs: LONG });
      const crlf = text(await this.procs.git(this.root, ["config", "--get", "core.autocrlf"])) || "false";
      const r = await this.sandbox.run([this.sandbox.bash, "-c", ENTER, "enter", base, crlf, this.id], { timeoutMs: LONG, input: () => createReadStream(file) });
      if (r.code !== 0 || text(r).split("\n").at(-1) !== base) throw new RepoError("git_failed", `the copy in the sandbox failed: ${why(r)}`);
    } finally {
      await rm(file, { force: true });
    }
  }

  /**
   * Take the clone's files as they are now, as one commit on the starting commit. `RepoError("rejected")`: the AI left
   * something that cannot be delivered, the message says what.
   */
  async checkpoint(): Promise<Checkpoint> {
    const r = await this.sandbox.run([this.sandbox.bash, "-c", LEAVE, "leave", this.base, this.id, this.unnamed ? "old" : ""], { timeoutMs: OUT_MS, maxBytes: BIG, serve: true, env: AUTHOR });
    if (r.tooBig) throw new RepoError("rejected", "the changes are larger than 200 MB. Remove build output or data files from the folder, or list them in .gitignore.");
    if (r.code !== 0) throw new RepoError("rejected", `git could not collect the changes in this folder: ${why(r)}`);
    const file = path.join(this.dir, "out.bundle");
    const ref = `refs/heads/out-${++this.round}`;
    await unlock(this.work, ref);
    try {
      await writeFile(file, r.stdout);
      const heads = await this.procs.git(this.work, ["bundle", "list-heads", file]);
      if (heads.code !== 0 || !new RegExp(`^[0-9a-f]{40,64} ${OUT_REF}$`).test(text(heads))) throw new RepoError("rejected", "what came out of the sandbox is not the expected commit");
      const got = await this.procs.git(this.work, ["-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true", ...FETCH, file, `+${OUT_REF}:${ref}`], { timeoutMs: OUT_MS });
      if (got.code !== 0) throw new RepoError("rejected", `git refused the changes: ${why(got)}`);
    } finally {
      await rm(file, { force: true });
    }
    // Commit, tree and parents in one call: each git process costs ~100 ms on Windows.
    const [commit, tree, ...parents] = (await this.git(this.work, ["log", "-1", "--no-show-signature", "--format=%H %T %P", ref])).split(" ");
    if (parents.length !== 1 || parents[0] !== this.base) throw new RepoError("rejected", "what came out of the sandbox does not start from the job's commit");
    const { files, repositories } = await changes(this.procs, this.work, this.base, commit!);
    if (repositories[0]) throw new RepoError("rejected", `${repositories[0]} is a git repository of its own inside this folder. Delete its .git folder, or the whole folder if it is only test data.`);
    return { commit: commit!, tree: tree!, files };
  }

  /** Files that differ between two checkpoints. */
  async between(a: Checkpoint, b: Checkpoint): Promise<string[]> {
    return a.tree === b.tree ? [] : (await changes(this.procs, this.work, a.commit, b.commit)).files.map((f) => f.path);
  }

  /** Ignored files the AI's folder has besides `node_modules`, as it names them (at most 50). For the user to read only. */
  async ignored(): Promise<string[]> {
    const r = await this.sandbox.run([this.sandbox.bash, "-c", "cd job/repo && git ls-files -o -i --exclude-standard --directory -z"], { timeoutMs: 60_000, serve: true });
    const names = r.code === 0 ? r.stdout.toString("utf8").split("\0") : [];
    return names.filter((n) => n && !/(^|\/)node_modules\/?$/.test(n)).slice(0, 50).map((n) => n.slice(0, 300));
  }

  /** Tree of the starting commit: a checkpoint with the same one changed nothing. */
  baseTree(): Promise<string> {
    return this.git(this.work, ["rev-parse", `${this.base}^{tree}`]);
  }

  /** Put the checkpoint into the user's repository as one commit of theirs at `refs/silence/jobs/<id>`: the only write there. */
  async deliver(id: string, c: Checkpoint, message: string): Promise<string> {
    const ref = jobRef(id);
    const user = text(await this.procs.git(this.root, ["config", "--get-regexp", "^user\\.(name|email)$"]));
    // The last value counts, as for git itself.
    const who = (key: string, or: string) => [...user.matchAll(new RegExp(`^${key} (.+)$`, "gm"))].at(-1)?.[1]?.trim() || or;
    const [name, email] = [who("user\\.name", AUTHOR.GIT_AUTHOR_NAME), who("user\\.email", AUTHOR.GIT_AUTHOR_EMAIL)];
    const commit = await this.git(this.work, ["commit-tree", c.tree, "-p", this.base, "-F", "-"], {
      input: Buffer.from(message),
      env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email },
    });
    await unlock(this.work, "refs/heads/final");
    await unlock(path.resolve(this.root, await this.git(this.root, ["rev-parse", "--git-common-dir"])), ref);
    await this.git(this.work, ["update-ref", "refs/heads/final", commit]);
    await this.git(this.root, [...QUIET, ...FETCH, this.work, `+refs/heads/final:${ref}`], { timeoutMs: LONG });
    if ((await this.git(this.root, ["rev-parse", "--verify", ref])) !== commit) throw new RepoError("git_failed", "the result did not arrive in the repository");
    return commit;
  }

  /** Take back an unfinished result: the AI undid what was in it. */
  async withdraw(id: string): Promise<void> {
    await dropResult(this.procs, this.root, id);
  }

  /** The core's own copy is not needed any more. */
  async forget(): Promise<void> {
    await rm(this.work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/**
 * Git that was killed while it wrote this ref left its lock, and would refuse the ref for ever. Only for refs nobody else
 * writes: the core that holds the sandbox is the only one at them.
 */
async function unlock(gitDir: string, ref: string): Promise<void> {
  await rm(path.join(gitDir, `${ref}.lock`), { force: true });
}

/** What changed between two commits, with line counts, and which entries are repositories of their own. Never runs a filter or a converter on the files. */
async function changes(procs: Procs, repo: string, from: string, to: string): Promise<{ files: FileChange[]; repositories: string[] }> {
  const r = await procs.git(repo, ["diff-tree", "-r", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--raw", "--numstat", from, to], { maxBytes: BIG });
  if (r.code !== 0) throw new RepoError("git_failed", `git diff-tree: ${why(r)}`);
  const files = new Map<string, FileChange>();
  const repositories: string[] = [];
  const parts = r.stdout.toString("utf8").split("\0");
  for (let i = 0; i < parts.length; i++) {
    // First ":<old mode> <new mode> <old id> <new id> <status>" and the path, then "<added>\t<removed>\t<path>".
    const raw = /^:(\d+) (\d+) (\S+) (\S+) ([A-Z])/.exec(parts[i]!);
    if (raw) {
      const p = parts[++i]!;
      const [, was, is, a, b, how] = raw;
      if (is === "160000") repositories.push(p);
      const kind = was === "120000" || is === "120000" ? "symlink" : a === b ? "mode" : undefined;
      files.set(p, { path: p, change: how === "A" ? "added" : how === "D" ? "deleted" : "modified", added: 0, removed: 0, ...(kind ? { kind } : {}) });
      continue;
    }
    const n = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(parts[i]!);
    const f = n && files.get(n[3]!);
    if (f) [f.added, f.removed] = [Number(n[1]) || 0, Number(n[2]) || 0];
  }
  return { files: [...files.values()], repositories };
}

/**
 * Unified diff of one file of a delivered result; `null` when it is longer than `maxChars`. One file at a time: in the
 * diff of a whole result git writes two parts for a file that became a link, so parts cannot be matched to names by order.
 */
export async function fileDiff(procs: Procs, repo: string, from: string, to: string, file: string, maxChars: number): Promise<string | null> {
  // A path also matches what lies below it: `a` that became the folder `a/`.
  const only = [`:(literal)${file}`, `:(exclude,literal)${file}/`];
  const r = await procs.git(repo, ["-c", "diff.suppressBlankEmpty=false", "diff-tree", "-r", "-p", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", from, to, "--", ...only], { maxBytes: 4 * maxChars });
  if (r.tooBig) return null;
  if (r.code !== 0) throw new RepoError("git_failed", `the changes cannot be read: ${why(r)}`);
  const all = r.stdout.toString("utf8");
  return all.length > maxChars ? null : all;
}

export async function branchExists(procs: Procs, repo: string, name: string): Promise<boolean> {
  return (await procs.git(repo, ["rev-parse", "--verify", "-q", `refs/heads/${name}`])).code === 0;
}

/** A new branch at `commit`. Changes no file, moves no existing branch, runs no hook. */
export async function createBranch(procs: Procs, repo: string, name: string, commit: string): Promise<void> {
  const ok = name.length <= 200 && !name.includes("@{") ? await procs.git(repo, ["check-ref-format", "--branch", name]) : null;
  if (!ok || ok.code !== 0 || text(ok) !== name) throw new RepoError("rejected", `"${name}" is not a valid branch name`);
  // Compared here, without case: on Windows `Main` is the same file as `main`, and git does not notice when `main` is packed.
  const mine = name.toLowerCase();
  const there = await procs.git(repo, ["for-each-ref", "--format=%(refname)", "refs/heads"], { maxBytes: BIG });
  if (there.code !== 0) throw new RepoError("git_failed", `the branches cannot be read: ${why(there)}`);
  for (const ref of there.stdout.toString("utf8").split("\n")) {
    const other = ref.trim().replace(/^refs\/heads\//, "");
    const o = other.toLowerCase();
    if (o && (o === mine || o.startsWith(`${mine}/`) || mine.startsWith(`${o}/`))) throw new RepoError("rejected", `the branch "${other}" is already there: choose another name`);
  }
  // The empty old value: only when no such branch exists.
  const r = await procs.git(repo, ["update-ref", "-m", "5ilence: result of an away job", `refs/heads/${name}`, commit, ""]);
  if (r.code !== 0) throw new RepoError("git_failed", `the branch could not be made: ${why(r)}`);
}

/** Delete a job's result from the user's repository. */
export async function dropResult(procs: Procs, root: string, id: string): Promise<void> {
  const r = await procs.git(root, ["update-ref", "-d", jobRef(id)]);
  if (r.code !== 0) throw new RepoError("git_failed", why(r));
}
