// Git worktrees for parallel chats (roadmap 1.11). A chat that would share a checkout with another
// running chat gets its own worktree on branch `silence/<name>`, in `.5ilence/worktrees/<name>` of the main checkout
// (`place.ts`, T-435.1; before: `%LOCALAPPDATA%/silence/worktrees/<project>/<name>`). The merge card brings the work back.
import { cp, mkdir, readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { redact } from "../store/redact.js";
import { generateCommitMessage, type CommitMessageOptions } from "./commitMessage.js";
import { git, isAncestor, isInside, realPath } from "./git.js";
import { giveBack, isNested, mainCheckout, nestedPlace, takeName, WORKTREES_DIR } from "./place.js";

export { isInside } from "./git.js";

export interface WorktreeInfo {
  /** Checkout the chat works in. */
  path: string;
  branch: string;
  /** Branch of the main checkout when the worktree was made (where "merge" goes). */
  base: string;
  /**
   * What the merge card compares against: the base's HEAD when the worktree was made, then the
   * branch tip of the last successful merge (that work is in `base` already, so it is not shown again).
   */
  baseSha: string;
  /** Main checkout (repo root). */
  root: string;
  /** Why the chat was split off (shown to the user). */
  reason: WorktreeReason;
  /** The commit it started from, only when that was not in `base` then: others' work, neither counted nor merged as the chat's. */
  start?: string;
}

/** `write`: split when the AI first changed something (T-228); `other_running` / `dirty`: the old Auto, kept for older chats. */
export type WorktreeReason = "forced" | "write" | "other_running" | "dirty";

export interface FileChange {
  path: string;
  added: number;
  removed: number;
  /** Untracked new file. */
  isNew?: boolean;
}

/** `SILENCE_WORKTREES` or `%LOCALAPPDATA%/silence/worktrees` (outside every repo): the place of older worktrees, and of those that cannot be in the repo. */
export function worktreeBase(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SILENCE_WORKTREES) return env.SILENCE_WORKTREES;
  return path.join(env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share"), "silence", "worktrees");
}

/** Top of the git checkout that contains `dir`, or null outside git. */
export async function repoRoot(dir: string): Promise<string | null> {
  const r = await git(dir, ["rev-parse", "--show-toplevel"]);
  return r.ok && r.out ? path.resolve(r.out) : null;
}

/**
 * `dir` below the top of its checkout as git sees it (`""` at the top). `path.relative(repoRoot(dir), dir)`
 * is wrong when `dir` is spelled differently from git's root (junction, 8.3 short name): T-082.
 */
export async function repoPrefix(dir: string): Promise<string> {
  const r = await git(dir, ["rev-parse", "--show-prefix"]);
  return r.ok ? r.out.replace(/\/+$/, "") : "";
}

/** The checkout has uncommitted changes (tracked or untracked). */
export async function isDirty(root: string): Promise<boolean> {
  const r = await git(root, ["status", "--porcelain"]);
  return r.ok && r.out.length > 0;
}

/** Uncommitted paths of a checkout (`git status --porcelain`), as git prints them. */
export async function dirtyFiles(root: string): Promise<string[]> {
  const r = await git(root, ["status", "--porcelain", "--untracked-files=all"]);
  // `git` trims the output, so the first line may have lost its leading space: strip the status letters by pattern.
  return r.ok ? r.out.split("\n").filter(Boolean).map((l) => l.replace(/^[ MTADRCU?!]{1,2}\s+/, "").replace(/^"|"$/g, "")) : [];
}

/**
 * A chat in `dir` can split into its own worktree (T-228): a git checkout with a commit, and not a worktree
 * itself (a chat opened in a worktree the user made stays there).
 */
export async function canSplitAt(dir: string): Promise<boolean> {
  if (!(await git(dir, ["rev-parse", "--verify", "-q", "HEAD"])).ok) return false;
  // Both spelled by git itself: comparing with a path built from `dir` fails on 8.3 / junction spellings (CI runner).
  const r = await git(dir, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
  if (!r.ok) return false;
  const [gitDir, common] = r.out.split(/\r?\n/);
  if (!gitDir || !common) return false;
  return isInside(common, gitDir) && isInside(gitDir, common);
}

/** Where `dir` is in git (T-351.2); null outside a repository. */
export interface Checkout {
  /** Missing: no branch is checked out. */
  branch?: string;
  /** Short id, only without a branch. */
  commit?: string;
  /** A linked worktree, whoever made it. */
  linked: boolean;
  /** Name of the main checkout's folder, only for a linked worktree. */
  repo?: string;
  /** `dir` inside the checkout, "" for its top. */
  prefix: string;
}

export async function checkoutOf(dir: string): Promise<Checkout | null> {
  const [at, head] = await Promise.all([git(dir, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--show-prefix"]), git(dir, ["symbolic-ref", "--short", "-q", "HEAD"])]);
  const [gitDir, common, prefix = ""] = at.ok ? at.out.split(/\r?\n/) : [];
  if (!gitDir || !common) return null;
  const linked = !(isInside(common, gitDir) && isInside(gitDir, common));
  const commit = head.ok ? null : await git(dir, ["rev-parse", "--short", "HEAD"]);
  return {
    ...(head.ok ? { branch: head.out } : commit?.ok ? { commit: commit.out } : {}),
    linked,
    ...(linked ? { repo: path.basename(path.basename(common) === ".git" ? path.dirname(common) : common) } : {}),
    prefix: prefix.replace(/\/+$/, ""),
  };
}

/** `20261122-0931-a1b2` — sortable, short, unique enough per repo. */
export function worktreeName(now = new Date(), rand = Math.random().toString(16).slice(2, 6)): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}-${rand}`;
}

export interface NewWorktree {
  /** Folder name, already fit for one (`slugName`); a number is added when it is taken. Without one: date and time. */
  name?: string;
  /** Branch to make instead of `silence/<name>`. */
  branch?: string;
  /** Commit or branch to start from instead of HEAD. */
  from?: string;
  /** A worktree was at this path before: a chat of then must not find itself in the new one. */
  used?: (dir: string) => boolean;
}

/** New worktree + branch from the main checkout's HEAD (its commits, not its uncommitted edits). `base`: a folder of its own for worktrees (tests). */
export async function createWorktree(root: string, project: string, reason: WorktreeReason, base = process.env.SILENCE_WORKTREES, o: NewWorktree = {}): Promise<WorktreeInfo> {
  const head = await git(root, ["rev-parse", "HEAD"]);
  if (!head.ok) throw new Error("the repository has no commit yet; a worktree needs one");
  const from = o.from === undefined ? head : await git(root, ["rev-parse", "--verify", "-q", "--end-of-options", `${o.from}^{commit}`]);
  if (!from.ok || !from.out) throw new Error(`there is no commit ${o.from}`);
  const taken = (branch: string) => git(root, ["show-ref", "--verify", "-q", `refs/heads/${branch}`]).then((r) => r.ok);
  if (o.branch !== undefined) {
    if (o.branch.startsWith("-") || !(await git(root, ["check-ref-format", "--branch", o.branch])).ok) throw new Error(`${o.branch} is not a branch name`);
    if (await taken(o.branch)) throw new Error(`there is a branch ${o.branch} already`);
  }
  const main = base ? null : await mainCheckout(root);
  const parent = (main && (await nestedPlace(main))) ?? path.join(base || worktreeBase(), project);
  await mkdir(parent, { recursive: true });
  // The core knows its worktrees from the audit log, which masks what looks like a secret: such a name would be lost.
  const safe = o.name && redact(path.join(parent, o.name)) === path.join(parent, o.name) ? o.name : worktreeName();
  const cur = await git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  for (let n = 1; ; ) {
    const got = await takeName(parent, safe, async (name) => !o.used?.(path.join(parent, name)) && (o.branch !== undefined || !(await taken(`silence/${name}`))), n);
    const dir = path.join(parent, got.name);
    const branch = o.branch ?? `silence/${got.name}`;
    const add = await git(root, ["worktree", "add", "-q", "-b", branch, dir, from.out]);
    if (!add.ok) {
      await giveBack(dir);
      // Another chat took the branch just now, or git still lists a worktree that somebody deleted there.
      if (o.branch === undefined && /already (?:exists|registered)/.test(add.out) && got.n < 1000) {
        n = got.n + 1;
        continue;
      }
      throw new Error(`git worktree add failed: ${add.out.slice(0, 300)}`);
    }
    await copyIncluded(root, dir);
    const outside = o.from !== undefined && !(await isAncestor(root, from.out, head.out));
    // Spelled as git reports it later (`parent` may be an 8.3 name or a junction), so paths compare equal (T-195).
    return { path: await realPath(dir), branch, base: cur.ok ? cur.out : "HEAD", baseSha: from.out, root, reason, ...(outside ? { start: from.out } : {}) };
  }
}

/** One line of `.worktreeinclude` (gitignore syntax). */
interface IncludeRule {
  re: RegExp;
  negate: boolean;
  dirOnly: boolean;
  /** Has a slash before its end: matched from the repo root, not at any depth. */
  anchored: boolean;
  /** Anchored pattern without a slash-free prefix: the folder it starts in (`config/*.json` → `config/`), else "". */
  prefix: string;
}

function globToRegex(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 1);
      if (end > i) {
        out += `[${glob.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
        i = end;
      } else out += "\\[";
    } else out += c.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  return out;
}

/** Parse `.worktreeinclude` text: blank lines and `#` comments skipped; `!` negates; `/` at the end = folders only. */
export function parseInclude(text: string): IncludeRule[] {
  const rules: IncludeRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let p = raw.replace(/\s+$/, "");
    if (!p || p.startsWith("#")) continue;
    const negate = p.startsWith("!");
    if (negate) p = p.slice(1);
    const dirOnly = p.endsWith("/");
    if (dirOnly) p = p.replace(/\/+$/, "");
    const anchored = p.includes("/");
    p = p.replace(/^\//, "");
    if (!p) continue;
    const lit = /^[^*?[]*/.exec(p)![0];
    const prefix = anchored && lit.includes("/") ? lit.slice(0, lit.lastIndexOf("/") + 1) : "";
    rules.push({ re: new RegExp(`^${globToRegex(p)}$`), negate, dirOnly, anchored, prefix });
  }
  return rules;
}

/** `rel` (repo-relative, `/`-separated) is included: the last rule that matches it or a folder above it wins. */
export function isIncluded(rules: IncludeRule[], rel: string, isDir: boolean): boolean {
  const parts = rel.split("/");
  let included = false;
  for (const r of rules) {
    let hit = false;
    for (let i = 1; i <= parts.length && !hit; i++) {
      const dir = i < parts.length || isDir;
      if (r.dirOnly && !dir) continue;
      const sub = parts.slice(0, i).join("/");
      hit = r.anchored ? r.re.test(sub) : r.re.test(parts[i - 1]!);
    }
    if (hit) included = !r.negate;
  }
  return included;
}

async function walk(root: string, rel: string, out: string[]): Promise<void> {
  for (const e of await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
    const r = `${rel}${e.name}`;
    if (e.isDirectory()) await walk(root, `${r}/`, out);
    else out.push(r);
  }
}

/**
 * Copy into the new worktree the gitignored files `.worktreeinclude` names (like Claude Code: `.env`, local
 * config). Ignored entries come from git with ignored folders folded into one line, so `node_modules` is never
 * walked; a folded folder is opened only when an anchored pattern points inside it. Never fails the worktree.
 */
export async function copyIncluded(root: string, dir: string): Promise<string[]> {
  const text = await readFile(path.join(root, ".worktreeinclude"), "utf8").catch(() => null);
  if (text === null) return [];
  const rules = parseInclude(text);
  if (!rules.some((r) => !r.negate)) return [];
  const ls = await git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"]);
  if (!ls.ok) return [];
  const copied: string[] = [];
  const copy = async (rel: string) => {
    try {
      await cp(path.join(root, rel), path.join(dir, rel), { recursive: true, force: false, errorOnExist: false });
      copied.push(rel);
    } catch {
      // one unreadable file never stops the worktree
    }
  };
  for (const entry of ls.out.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const isDir = entry.endsWith("/");
    const rel = entry.replace(/\/+$/, "");
    // `*` must not copy the worktrees of other chats into this one.
    if (`${WORKTREES_DIR}/`.startsWith(`${rel}/`) || rel.startsWith(`${WORKTREES_DIR}/`)) continue;
    if (isIncluded(rules, rel, isDir)) {
      await copy(rel);
      continue;
    }
    if (!isDir || !rules.some((r) => !r.negate && r.prefix && (r.prefix.startsWith(entry) || entry.startsWith(r.prefix)))) continue;
    const files: string[] = [];
    await walk(root, entry, files);
    for (const f of files) if (isIncluded(rules, f, false)) await copy(f);
  }
  return copied;
}

/** Lines of a new (untracked) file, as `git diff` would count them; 0 for binary or unreadable files. */
export async function newFileLines(file: string): Promise<number> {
  try {
    const buf = await readFile(file);
    if (buf.length === 0 || buf.includes(0)) return 0;
    const text = buf.toString("utf8");
    return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  } catch {
    return 0;
  }
}

/** What the worktree changed since it was made: committed and uncommitted, new files included. */
export async function worktreeChanges(w: WorktreeInfo): Promise<{ files: FileChange[]; commits: number }> {
  // Another chat in the same worktree (a fork) may have merged since (T-166): count from what the base has now.
  const since = await splitPoint(w);
  if (since) w.baseSha = since;
  const files: FileChange[] = [];
  const numstat = await git(w.path, ["diff", "--numstat", "--no-renames", w.baseSha]);
  for (const line of numstat.ok ? numstat.out.split("\n") : []) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (m) files.push({ path: m[3]!, added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  const untracked = await git(w.path, ["ls-files", "--others", "--exclude-standard"]);
  for (const f of untracked.ok ? untracked.out.split("\n").filter(Boolean) : []) {
    files.push({ path: f, added: await newFileLines(path.join(w.path, f)), removed: 0, isNew: true });
  }
  const ahead = await git(w.path, ["rev-list", "--count", `${w.baseSha}..HEAD`]);
  return { files, commits: ahead.ok ? Number(ahead.out) || 0 : 0 };
}

/** Files with a conflict nobody resolved yet, in the checkout at `dir`. Null when git cannot tell. */
async function unmerged(dir: string): Promise<string[] | null> {
  const r = await git(dir, ["diff", "--name-only", "--diff-filter=U", "-z"]);
  return r.ok ? r.out.split("\0").filter(Boolean) : null;
}

/** The same, for showing: none when git cannot tell. */
export const unmergedFiles = async (dir: string): Promise<string[]> => (await unmerged(dir)) ?? [];

/** The commit a merge under way in `dir` takes in. */
async function mergeHead(dir: string): Promise<string | null> {
  const r = await git(dir, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
  return r.ok && r.out ? r.out : null;
}

/** Staged files, also those git takes for binary (`-diff`), that got a whole set of conflict markers since `from`: a heading underlined with `=======` is none. Null when git cannot tell. */
async function markedFiles(dir: string, from: string): Promise<string[] | null> {
  const some = await git(dir, ["diff", "--cached", "--name-only", "--no-renames", "--text", "-z", "-G^<<<<<<< ", from]);
  if (!some.ok) return null;
  const found: string[] = [];
  for (const f of some.out.split("\0").filter(Boolean)) {
    const d = await git(dir, ["diff", "--cached", "--no-renames", "--text", "--no-color", "--no-ext-diff", "-U0", from, "--", `:(literal,top)${f}`]);
    if (!d.ok) return null;
    let at = 0;
    for (const l of d.out.split("\n")) {
      if (l.startsWith("+<<<<<<< ")) at = 1;
      else if (at === 1 && l.trimEnd() === "+=======") at = 2;
      else if (at === 2 && l.startsWith("+>>>>>>> ")) {
        found.push(f);
        break;
      }
    }
  }
  return found;
}

/** Why nothing may be merged into the main checkout now: it is in the middle of a merge that is not ours, and `--abort` would lose it. */
async function rootBusy(root: string): Promise<string | null> {
  const files = await unmerged(root);
  if (files && !files.length && !(await mergeHead(root))) return null;
  return `the main checkout (${root}) is in the middle of another merge. Finish it there, or drop it with \`git merge --abort\`, then merge again`;
}

export interface MergeResult {
  ok: boolean;
  /** Merge commit on the base branch. */
  commit?: string;
  /** Files in conflict: of this merge (aborted, nothing changed), or not resolved yet in the worktree. */
  conflicts?: string[];
  /** Files that would bring conflict markers into the base branch; only those named in `allowMarkers` go in. */
  markers?: string[];
  message?: string;
}

/**
 * Commit what is left in the worktree, then merge its branch into the branch checked out in the main
 * checkout. A conflict aborts the merge and lists the files; the main checkout is left as it was. So is a merge
 * that was under way in either of them (T-372.6).
 */
export async function mergeWorktree(w: WorktreeInfo, title: string, ai?: CommitMessageOptions, o: { allowMarkers?: string[]; stop?: () => boolean } = {}): Promise<MergeResult> {
  // The agent may have switched the worktree to another branch (T-166): its work is not on `w.branch`,
  // and merging that would report success with nothing merged.
  const on = await git(w.path, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (!on.ok || on.out !== w.branch) {
    const where = on.ok && on.out ? `on ${on.out}` : "not on a branch";
    return { ok: false, message: `the worktree is ${where}, not ${w.branch}; switch it back to ${w.branch} to merge` };
  }
  if (w.start && !(await isAncestor(w.root, w.start, w.base))) {
    return { ok: false, message: `this worktree started from commit ${w.start.slice(0, 8)}, which is not in ${w.base} yet: merging would bring in that work too. Bring ${w.base} up to date with it first, then merge again` };
  }
  const busy = await rootBusy(w.root);
  if (busy) return { ok: false, message: busy };
  // Before `add`, which takes a file full of conflict markers for a resolved one.
  const open = await unmerged(w.path);
  if (!open) return { ok: false, message: "git could not read the worktree; nothing was changed" };
  if (open.length) return { ok: false, conflicts: open, message: "the worktree has conflicts that are not resolved yet; nothing was changed" };
  const taking = await mergeHead(w.path);
  // One file git cannot take in, and it takes in none: what is committed already must not go in as if it were all.
  const all = await git(w.path, ["add", "-A"]);
  if (!all.ok) return { ok: false, message: `git could not take in every file of the worktree; nothing was merged: ${all.out.slice(-300)}` };
  const from = taking ?? (await splitPoint(w));
  const marked = from ? await markedFiles(w.path, from) : null;
  if (!marked) return { ok: false, message: "git could not compare the worktree with its base; nothing was merged" };
  const markers = marked.filter((f) => !o.allowMarkers?.includes(f));
  if (markers.length) return { ok: false, markers, message: "conflict markers are still in these files; nothing was merged" };
  const staged = await git(w.path, ["diff", "--cached", "--quiet"]);
  // A merge resolved to what the branch had stages nothing, and still has to be concluded.
  if (!staged.ok || taking) {
    // T-174: a Conventional Commits message from the diff when a model call is given; else (or on any failure) the old one.
    let message: string | null = null;
    if (ai) {
      // Secret-looking files are left out of the diff on top of the per-line redaction.
      const skip = [":(exclude)*.env", ":(exclude).env*", ":(exclude)*.pem", ":(exclude)*.key", ":(exclude)*id_rsa*", ":(exclude)*secret*", ":(exclude)*credential*"];
      const stat = await git(w.path, ["diff", "--cached", "--stat", "--no-color", "--", ".", ...skip]);
      const diff = await git(w.path, ["diff", "--cached", "--no-color", "-U1", "--", ".", ...skip]);
      if (stat.ok && diff.ok) message = await generateCommitMessage(title, stat.out, diff.out, ai);
    }
    const c = await git(w.path, ["commit", "-q", "-m", message ?? `5ilence: ${title.slice(0, 72) || "chat changes"}`]);
    if (!c.ok) return { ok: false, message: `commit in the worktree failed: ${c.out.slice(0, 300)}` };
  }
  const cur = await git(w.root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (cur.ok && cur.out !== w.base) return { ok: false, message: `the main checkout is on ${cur.out}, not ${w.base}; switch back to ${w.base} to merge` };
  // The commit that was looked at, not the branch: that may get another one meanwhile.
  const tip = await git(w.path, ["rev-parse", "HEAD"]);
  if (!tip.ok || !tip.out) return { ok: false, message: "git could not read the worktree's last commit; nothing was merged" };
  const pending = await git(w.root, ["rev-list", "--count", `${w.base}..${tip.out}`]);
  if (pending.ok && pending.out === "0") return { ok: false, message: `nothing to merge: ${w.base} already has everything on ${w.branch}` };
  // Again: the commit message may have taken a while.
  const late = await rootBusy(w.root);
  if (late) return { ok: false, message: late };
  // A merge cut off by the end of the core would leave the main checkout half merged.
  if (o.stop?.()) return { ok: false, message: "5ilence is quitting; nothing was merged" };
  const merge = await git(w.root, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${w.branch} (5ilence chat)`, tip.out]);
  if (merge.ok) {
    // Everything up to the merged tip is in the base now: the card counts only what comes after.
    w.baseSha = tip.out;
    return { ok: true, commit: (await git(w.root, ["rev-parse", "--short", "HEAD"])).out };
  }
  // Only a merge of our own commit is ours to abort.
  if ((await mergeHead(w.root)) === tip.out) {
    const conflicts = await unmergedFiles(w.root);
    const undone = await git(w.root, ["merge", "--abort"]);
    if (!undone.ok) return { ok: false, message: `the merge stopped and could not be undone; run \`git merge --abort\` in ${w.root}: ${undone.out.slice(0, 300)}` };
    if (!conflicts.length) return { ok: false, message: merge.out.slice(0, 400) || "git merge failed" };
    return { ok: false, conflicts, message: "merge conflict; nothing was changed" };
  }
  return { ok: false, message: merge.out.slice(0, 400) || "git merge failed" };
}

/** A 5ilence worktree found from a chat's folder (the chat itself may be gone). */
export interface FoundWorktree {
  path: string;
  branch: string;
  /** Main checkout (where `git worktree remove` runs). */
  root: string;
}

/** Why a deleted chat's worktree was kept: uncommitted files, commits on no other branch, or another chat works there. */
export type KeepReason = "dirty" | "unmerged" | "shared";

/** What the audit log says of a worktree that was made and not removed since. */
export interface WorktreeRecord {
  branch?: string;
  base?: string;
  reason?: WorktreeReason;
  start?: string;
}

/**
 * The worktree 5ilence made that `cwd` is in (T-146), not the main checkout: under `base` on a `silence/` branch, or in
 * `.5ilence/worktrees` with a record (`known`) of this folder on this branch. Null for anything else, so a checkout 5ilence did
 * not make is never touched.
 */
export async function findWorktree(cwd: string, known: (path: string) => Promise<WorktreeRecord | null>, base = worktreeBase()): Promise<FoundWorktree | null> {
  try {
    await stat(cwd);
  } catch {
    return null;
  }
  const top = await repoRoot(cwd);
  if (!top) return null;
  const [rb, rt] = [await realPath(base), await realPath(top)];
  const inBase = isInside(rb, rt) && !isInside(rt, rb);
  if (!inBase && path.basename(path.dirname(rt)) !== path.basename(WORKTREES_DIR)) return null;
  const br = await git(top, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (!br.ok || !br.out) return null;
  const common = await git(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common.ok || !common.out) return null;
  const root = path.dirname(path.resolve(common.out));
  if (isInside(top, root)) return null; // the main checkout itself
  const old = inBase && br.out.startsWith("silence/");
  if (!old && !((await isNested(root, top)) && (await known(top).catch(() => null))?.branch === br.out)) return null;
  return { path: top, branch: br.out, root };
}

/**
 * Remove a worktree and its branch only when nothing would be lost (T-146): no uncommitted file
 * (ignored ones do not count) and no commit that is on no other branch. `git worktree remove` runs
 * without `--force`, so git refuses again if the folder changed in between.
 */
export async function removeIfDone(w: FoundWorktree): Promise<{ removed: true } | { removed: false; reason: Exclude<KeepReason, "shared"> | "failed"; message?: string }> {
  const st = await git(w.path, ["status", "--porcelain"]);
  if (!st.ok) return { removed: false, reason: "failed", message: st.out.slice(0, 300) };
  if (st.out) return { removed: false, reason: "dirty" };
  const only = await git(w.path, ["rev-list", "--count", "HEAD", "--not", `--exclude=${w.branch}`, "--branches", "--remotes"]);
  // Anything but a plain count means we could not tell: keep it.
  if (!only.ok || !/^\d+$/.test(only.out)) return { removed: false, reason: "failed", message: only.out.slice(0, 300) };
  if (Number(only.out) > 0) return { removed: false, reason: "unmerged" };
  const rm = await git(w.root, ["worktree", "remove", w.path]);
  if (!rm.ok) return { removed: false, reason: "failed", message: rm.out.slice(0, 300) };
  await git(w.root, ["branch", "-D", w.branch]);
  return { removed: true };
}

/**
 * Last commit of the worktree's branch that is in its base: the split point, or the branch tip of the
 * last merge (`--no-ff` makes it an ancestor of the base). Null when git cannot tell.
 */
async function mergeBase(w: Pick<WorktreeInfo, "root" | "base" | "branch">): Promise<string | null> {
  const r = await git(w.root, ["merge-base", w.base, w.branch]);
  return r.ok && r.out ? r.out : null;
}

/** Where the chat's own work begins: `mergeBase`, or `start` until the base has that. */
async function splitPoint(w: Pick<WorktreeInfo, "root" | "base" | "branch" | "start">): Promise<string | null> {
  const since = await mergeBase(w);
  return w.start && (!since || (await isAncestor(w.root, since, w.start))) ? w.start : since;
}

/**
 * The worktree of a chat that is not new (T-166): reopened after a restart, or forked from a chat that
 * worked in it. `known` gives the base and reason recorded when the worktree was made; without it the
 * base is the branch of the main checkout now.
 */
export async function restoreWorktree(cwd: string, known: (path: string) => Promise<WorktreeRecord | null>, base = worktreeBase()): Promise<WorktreeInfo | null> {
  const found = await findWorktree(cwd, known, base);
  if (!found) return null;
  const rec = await known(found.path).catch(() => null);
  let b = rec?.base;
  if (!b) {
    const cur = await git(found.root, ["symbolic-ref", "--short", "-q", "HEAD"]);
    if (!cur.ok || !cur.out) return null;
    b = cur.out;
  }
  const start = rec?.start ? { start: rec.start } : {};
  const sha = await splitPoint({ root: found.root, base: b, branch: found.branch, ...start });
  if (!sha) return null;
  return { path: found.path, branch: found.branch, base: b, baseSha: sha, root: found.root, reason: rec?.reason ?? "forced", ...start };
}

/** Remove the worktree folder and its branch (the work in it is lost). */
export async function discardWorktree(w: WorktreeInfo): Promise<void> {
  const rm = await git(w.root, ["worktree", "remove", "--force", w.path]);
  if (!rm.ok) throw new Error(`git worktree remove failed: ${rm.out.slice(0, 300)}`);
  await git(w.root, ["branch", "-D", w.branch]);
}
