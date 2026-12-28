// Per-turn undo points (port of agent/sandbox.rs snapshots). The workspace tree is committed with a
// temporary index under `refs/silence/snap/<chat>/<name>`, so the user's index, HEAD and branches
// are untouched. Backend-neutral: works whatever app edited the files.
// Names (T-103.11): `<turn>` = start of a turn, `<turn>-end` = end of it (after the check-and-fix
// rounds), `rewind-<n>` = the workspace just before a rewind wrote files (so it can be undone),
// `first-<turn>` = start of the oldest turn that was pruned: what a long chat is compared with (T-372.4).
import { execFile } from "node:child_process";
import { copyFile, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";
import { type ChangedFile, readChanges } from "./changes.js";

/** Turns whose start/end snapshots are kept. */
export const KEEP_SNAPSHOTS = 20;
/** `rewind-<n>` snapshots kept. */
export const KEEP_REWIND_SNAPSHOTS = 5;
const GIT_TIMEOUT_MS = 30_000;
const SAFE = /^[A-Za-z0-9._-]{1,128}$/;
const NAME = /^(\d+|\d+-end|rewind-\d+|first-\d+)$/;
/** Paths per git call (Windows command lines are short). */
const CHUNK = 100;

export type SnapshotName = number | `${number}-end` | `rewind-${number}` | `first-${number}`;
export type FileChange = "added" | "modified" | "deleted";

// Each git process costs ~80–100 ms to start on Windows, so a turn's snapshots keep the number of
// calls low (T-184): no separate `rev-parse --verify` before a command that fails on its own when
// the snapshot is missing, and refs are deleted in one `update-ref --stdin`.
function run(cwd: string, args: string[], env: Record<string, string> = {}, input?: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const child = execFile("git", args, { cwd, env: { ...process.env, ...env }, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      resolve({ ok: !err, out: (stdout ?? "").replace(/\s+$/, "") });
    });
    if (input !== undefined) {
      child.stdin?.on("error", () => {}); // git exiting early (EPIPE) shows up as a failed command, not a crash
      child.stdin?.end(input);
    }
  });
}

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string | null> {
  const r = await run(cwd, args, env);
  return r.ok ? r.out : null;
}

/** `<ref>^{tree}` of a snapshot, for commands that fail on their own when it is missing. */
const treeOf = (session: string, name: SnapshotName) => `${snapshotRef(session, name)}^{tree}`;

/** Full ref of a snapshot. Throws on a name that could escape `refs/silence/snap/<chat>/`. */
export function snapshotRef(session: string, name: SnapshotName | string): string {
  const n = String(name);
  if (!SAFE.test(session) || !NAME.test(n)) throw new Error("invalid snapshot name");
  return `refs/silence/snap/${session}/${n}`;
}

/** Repo top folder: snapshot paths are relative to it, not to the chat folder. `null` outside git. */
export async function repoTop(root: string): Promise<string | null> {
  return (await git(root, ["rev-parse", "--show-toplevel"])) || null;
}

/** The same folder in the spelling of `root` (git tells long names, links resolved): what the AI's paths and Studio's start with. `/` separated. */
export async function repoTopAs(root: string): Promise<string | null> {
  const up = await run(root, ["rev-parse", "--show-cdup"]);
  return up.ok ? path.resolve(root, up.out).split(path.sep).join("/") : null;
}

/**
 * Start the temporary index as a copy of the repo's own index, so `git add` re-hashes only files whose
 * stat changed instead of every file (T-178: ~550 ms → ~120 ms on 621 files). The copy's mtime is set
 * 2 s before the original's: git re-checks the content of entries not older than the index file
 * ("racy git"), so an earlier mtime only makes it check more, never less. Not seeded (start empty, as
 * before) when there is no index (fresh repo), the copy fails, or an entry is marked assume-unchanged or
 * skip-worktree: `git add` would trust those marks and miss edits to such files.
 */
async function seedIndex(root: string, gd: string, idx: string): Promise<void> {
  const src = path.join(gd, "index");
  try {
    const tags = await git(root, ["ls-files", "-v"]);
    if (tags === null || /^(?:[a-z]|S) /m.test(tags)) return;
    const st = await stat(src);
    await copyFile(src, idx);
    const t = new Date(st.mtimeMs - 2000);
    await utimes(idx, t, t);
  } catch {
    await rm(idx, { force: true });
  }
}

/** Tree of the workspace now (tracked + untracked, not ignored), via a temporary index. `null` outside git. */
async function worktreeTree(root: string, tag: string, gitDir?: string, signal?: AbortSignal): Promise<string | null> {
  const gd = gitDir ?? (await git(root, ["rev-parse", "--absolute-git-dir"]));
  if (!gd) return null;
  const idx = path.join(gd, `silence-${tag}-${process.pid}-${Date.now()}.idx`);
  try {
    await seedIndex(root, gd, idx);
    if (signal?.aborted) return null;
    // A split index would make the copy share the repo's `sharedindex.*` file: write it whole instead.
    // No fsmonitor: its marks in the copy belong to the repo's index; plain stat checks are always right.
    const cfg = ["-c", "core.splitIndex=false", "-c", "core.fsmonitor=false"];
    if ((await git(root, [...cfg, "add", "-A", "--", "."], { GIT_INDEX_FILE: idx })) === null || signal?.aborted) return null;
    return (await git(root, ["write-tree"], { GIT_INDEX_FILE: idx })) || null;
  } finally {
    await rm(idx, { force: true });
  }
}

/**
 * Snapshot the workspace; returns the ref name, or null when it is not a git repo (nothing to undo). `signal` stops it
 * between two git calls (null then, no ref): a git that runs is left to end, killing it could leave a lock in the repo.
 */
export async function takeSnapshot(root: string, session: string, name: SnapshotName, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;
  const full = snapshotRef(session, name);
  // Git dir and HEAD in one call. An unborn HEAD (no commit yet) exits 1 but still prints the git dir;
  // outside git nothing is printed.
  const [gd, parent] = (await run(root, ["rev-parse", "--absolute-git-dir", "--verify", "-q", "HEAD"])).out.split(/\r?\n/);
  if (!gd || signal?.aborted) return null;
  const tree = await worktreeTree(root, "snap", gd, signal);
  if (!tree || signal?.aborted) return null;
  const env = {
    GIT_AUTHOR_NAME: "5ilence",
    GIT_AUTHOR_EMAIL: "snapshot@5ilence.local",
    GIT_COMMITTER_NAME: "5ilence",
    GIT_COMMITTER_EMAIL: "snapshot@5ilence.local",
  };
  const commit = await git(root, ["commit-tree", tree, "-m", "5ilence snapshot", ...(parent ? ["-p", parent] : [])], env);
  if (!commit || signal?.aborted) return null;
  if ((await git(root, ["update-ref", full, commit])) === null) return null;
  // `<n>-end` adds no turn (pruning goes by turn, start and end together): only the next send would
  // wait for it (T-178).
  if (!String(name).endsWith("-end") && !signal?.aborted) await pruneSnapshots(root, session, typeof name === "number" ? name : undefined);
  return full;
}

async function snapshotNames(root: string, session: string): Promise<string[]> {
  const prefix = `refs/silence/snap/${session}/`;
  const out = (await git(root, ["for-each-ref", "--format=%(refname)", prefix])) ?? "";
  return out
    .split("\n")
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.slice(prefix.length))
    .filter((n) => NAME.test(n));
}

/** Turns that have a start snapshot, oldest first. */
export async function listSnapshots(root: string, session: string): Promise<number[]> {
  return (await snapshotNames(root, session))
    .filter((n) => /^\d+$/.test(n))
    .map(Number)
    .sort((a, b) => a - b);
}

/** `rewind-<n>` numbers, oldest first. */
export async function listRewindSnapshots(root: string, session: string): Promise<number[]> {
  return (await snapshotNames(root, session))
    .filter((n) => n.startsWith("rewind-"))
    .map((n) => Number(n.slice("rewind-".length)))
    .sort((a, b) => a - b);
}

/** The snapshots turns can be compared by: their starts by turn (a pruned first one by its `first-<turn>`), and the turns with an end. */
export async function keptSnapshots(root: string, session: string): Promise<{ starts: Map<number, SnapshotName>; ends: Set<number> }> {
  const names = await snapshotNames(root, session);
  const num = (re: RegExp) => names.flatMap((n) => (re.exec(n) ? [Number(re.exec(n)![1])] : []));
  return {
    starts: new Map<number, SnapshotName>([...num(/^first-(\d+)$/).map((n) => [n, `first-${n}`] as const), ...num(/^(\d+)$/).map((n) => [n, n] as const)]),
    ends: new Set(num(/^(\d+)-end$/)),
  };
}

/**
 * Keep the newest KEEP_SNAPSHOTS turns (start and end go together), KEEP_REWIND_SNAPSHOTS rewinds, and the start of the
 * oldest turn as `first-<turn>`. `turn`: the one that starts now; what is left of it and of later ones is of turns a rewind cut
 * away, and must not push out the new ones.
 */
async function pruneSnapshots(root: string, session: string, turn?: number): Promise<void> {
  const names = await snapshotNames(root, session);
  const cutAway = (n: string) => turn !== undefined && (/^\d+$/.test(n) ? Number(n) > turn : /^\d+-end$/.test(n) ? Number.parseInt(n, 10) >= turn : n.startsWith("first-") && Number(n.slice(6)) >= turn);
  const stale = names.filter(cutAway);
  const turns = [...new Set(names.filter((n) => /^\d+(-end)?$/.test(n) && !cutAway(n)).map((n) => Number.parseInt(n, 10)))].sort((a, b) => a - b);
  const dropTurns = new Set(turns.slice(0, Math.max(0, turns.length - KEEP_SNAPSHOTS)));
  const rewinds = names.filter((n) => n.startsWith("rewind-")).sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)));
  const drop = [
    ...names.filter((n) => /^\d+(-end)?$/.test(n) && dropTurns.has(Number.parseInt(n, 10))),
    ...rewinds.slice(0, Math.max(0, rewinds.length - KEEP_REWIND_SNAPSHOTS)),
  ];
  const oldest = turns.find((t) => names.includes(`${t}`));
  const first = !names.some((n) => n.startsWith("first-") && !cutAway(n)) && oldest !== undefined && dropTurns.has(oldest) ? oldest : undefined;
  await deleteRefs(root, session, [...drop, ...stale], first);
}

/**
 * Delete snapshot refs; returns how many went. One transaction (a ref already gone does not fail it);
 * if it fails anyway (a ref locked by another git), one by one as before T-184, so the rest still go.
 * `first`: the turn whose start is kept as `first-<turn>`, in the same transaction.
 */
async function deleteRefs(root: string, session: string, names: string[], first?: number): Promise<number> {
  if (!names.length) return 0;
  const keep = first === undefined ? "" : `update ${snapshotRef(session, `first-${first}`)} ${snapshotRef(session, first)}\n`;
  if ((await run(root, ["update-ref", "--stdin"], {}, keep + names.map((n) => `delete ${snapshotRef(session, n)}\n`).join(""))).ok) return names.length;
  if (first !== undefined) await git(root, ["update-ref", snapshotRef(session, `first-${first}`), snapshotRef(session, first)]);
  let n = 0;
  for (const name of names) if ((await git(root, ["update-ref", "-d", snapshotRef(session, name)])) !== null) n++;
  return n;
}

/**
 * Remove every snapshot of a chat (T-149: the chat is deleted). Returns how many refs went; 0 outside
 * git or when the folder is gone. Refs live in the repo's common git dir, so any folder of the repo works.
 */
export async function deleteSnapshots(root: string, session: string): Promise<number> {
  if (!SAFE.test(session)) return 0;
  return deleteRefs(root, session, await snapshotNames(root, session));
}

/** Remove one snapshot of a chat (T-228: a turn split into a worktree takes its start snapshot again there). */
export async function dropSnapshot(root: string, session: string, name: SnapshotName): Promise<void> {
  if (!SAFE.test(session)) return;
  await deleteRefs(root, session, [snapshotRef(session, name)]);
}

/** Whether the snapshot exists. */
export async function hasSnapshot(root: string, session: string, name: SnapshotName): Promise<boolean> {
  return (await git(root, ["rev-parse", "-q", "--verify", `${snapshotRef(session, name)}^{commit}`])) !== null;
}

/** Put tracked and untracked files back as they were at the snapshot (new files are left in place). */
export async function restoreSnapshot(root: string, session: string, name: SnapshotName): Promise<void> {
  const full = snapshotRef(session, name);
  if ((await git(root, ["rev-parse", "-q", "--verify", full])) === null) throw new Error(`no snapshot for turn ${name}`);
  if ((await git(root, ["restore", "--source", full, "--worktree", "--", "."])) === null) throw new Error("git restore failed");
}

/**
 * Files that differ between two snapshots; `to` absent = the workspace now. `/` separated, relative
 * to the repo root, no renames (a move is a delete and an add). `null` when a snapshot is missing or
 * this is not a git repo.
 */
export async function diffFiles(root: string, session: string, from: SnapshotName, to?: SnapshotName): Promise<Array<{ path: string; change: FileChange }> | null> {
  const a = treeOf(session, from);
  const b = to === undefined ? await worktreeTree(root, "diff") : treeOf(session, to);
  if (!b) return null;
  // A missing snapshot makes diff-tree fail → null.
  const out = await git(root, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", a, b]);
  if (out === null) return null;
  const parts = out.split("\0").filter((x) => x !== "");
  const files: Array<{ path: string; change: FileChange }> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const st = parts[i]!;
    files.push({ path: parts[i + 1]!, change: st === "A" ? "added" : st === "D" ? "deleted" : "modified" });
  }
  return files;
}

/** The files that differ between two snapshots, with line counts; reads what is in them. `only`: these paths (from the repo root). `null` when that failed. */
export async function changedFiles(root: string, session: string, from: SnapshotName, to: SnapshotName, only?: string[]): Promise<ChangedFile[] | null> {
  const paths = only && only.length <= CHUNK ? ["--", ...only.map((p) => `:(top,literal)${p}`)] : [];
  const out = await git(root, ["diff-tree", "-r", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--raw", "--numstat", treeOf(session, from), treeOf(session, to), ...paths]);
  if (out === null) return null;
  const wanted = only && new Set(only);
  return readChanges(out).files.filter((f) => !wanted || wanted.has(f.path));
}

/** Commits looked through at most by `broughtIn`; the newest come first. */
const LOG_MAX = 5000;

/**
 * Files of the last commit at the end of the turn that no commit made in the turn added (paths from the repo root). One
 * of them that is new in the turn came from what was committed before: a pull, a merge, another branch, a file put back.
 * When a commit was made is its committer date: a file made and committed in the turn stays the AI's, also after a rebase.
 */
export async function broughtIn(root: string, session: string, turn: number): Promise<Set<string>> {
  // A snapshot commit has HEAD as its parent (none: no commit yet), and says when it was taken.
  const heads = (await git(root, ["show", "-s", "--format=%ct %P", snapshotRef(session, turn), snapshotRef(session, `${turn}-end`)]))?.split("\n").map((l) => l.trim().split(" "));
  const [start, from] = heads?.[0] ?? [];
  const to = heads?.[1]?.[1];
  if (!start || !to) return new Set();
  const [tree, log] = await Promise.all([
    git(root, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", to]),
    from === to ? "" : git(root, ["log", "-z", `--max-count=${LOG_MAX}`, "--no-renames", "--diff-filter=A", "--name-only", "--format=%x01%ct%x02", from ? `${from}..${to}` : to]),
  ]);
  if (tree === null || log === null) return new Set();
  const old = new Set(tree.split("\0").filter(Boolean));
  let inTurn = false;
  for (const part of log.split("\0")) {
    const m = /^\s*\x01(\d+)\x02/.exec(part);
    if (m) inTurn = Number(m[1]) >= Number(start);
    const file = (m ? part.slice(m[0].length) : part).replace(/^\n+/, "");
    if (file && inTurn) old.delete(file);
  }
  return old;
}

/** Unified diff of one file (path from the repo root) between two snapshots. `too_big`: longer than `maxChars`. `null` when a snapshot is missing. */
export function fileDiff(root: string, session: string, from: SnapshotName, to: SnapshotName, file: string, maxChars: number): Promise<string | "too_big" | null> {
  // The chat may work in a folder of the repo. A path also matches what lies below it: `a` that became the folder `a/`.
  const only = [`:(top,literal)${file}`, `:(top,exclude,literal)${file}/`];
  const args = ["-c", "diff.suppressBlankEmpty=false", "diff-tree", "-r", "-p", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", treeOf(session, from), treeOf(session, to), "--", ...only];
  return whole(root, args, maxChars);
}

/** Text of one file (path from the repo root) in a snapshot; `null`: it is not there. */
export function fileAt(root: string, session: string, name: SnapshotName, file: string, maxChars: number): Promise<string | "too_big" | null> {
  return whole(root, ["cat-file", "blob", `${snapshotRef(session, name)}:${file}`], maxChars);
}

/** Not `run`, which cuts blank lines at the end: every line counts here. */
function whole(root: string, args: string[], maxChars: number): Promise<string | "too_big" | null> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd: root, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * maxChars }, (err, out) => {
      if (err) resolve((err as NodeJS.ErrnoException).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "too_big" : null);
      else resolve(out.length > maxChars ? "too_big" : out);
    });
  });
}

/**
 * What the workspace changed since the turn's start snapshot (tracked and untracked, new files
 * included): line counts per file and the unified diff, cut at `maxChars`. Paths are relative to the
 * repo root. `null` when there is no snapshot (not a git repo, or the snapshot failed). Used by the
 * automatic review (T-103.8) so a review sees only this turn, not everything uncommitted.
 */
export async function turnDiff(root: string, session: string, turn: number, maxChars: number): Promise<{ files: Array<{ path: string; added: number; removed: number }>; diff: string; cut: boolean } | null> {
  // Tree id resolved once: both diff-tree calls below must compare the same snapshot.
  const a = await git(root, ["rev-parse", "-q", "--verify", treeOf(session, turn)]);
  if (!a) return null;
  const b = await worktreeTree(root, "review");
  if (!b) return null;
  const stat = await git(root, ["diff-tree", "-r", "-z", "--no-renames", "--numstat", a, b]);
  const patch = await git(root, ["diff-tree", "-r", "-p", "--no-renames", "--no-color", "--no-ext-diff", a, b]);
  if (stat === null || patch === null) return null;
  const files: Array<{ path: string; added: number; removed: number }> = [];
  for (const rec of stat.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(rec);
    if (m) files.push({ path: m[3]!, added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  const cut = patch.length > maxChars;
  return { files, diff: cut ? patch.slice(0, maxChars) : patch, cut };
}

/**
 * Files that differ between the turn's snapshot and the workspace now (tracked and untracked).
 * `null` when there is no snapshot (not a git repo, or the snapshot failed).
 */
export async function changedSince(root: string, session: string, turn: number): Promise<string[] | null> {
  const d = await diffFiles(root, session, turn);
  return d ? d.map((f) => f.path) : null;
}

/**
 * Blob id of each path in a snapshot, or in the workspace now (`name` absent). A path missing there
 * has no entry. `null` when the snapshot is missing or this is not a git repo.
 */
export async function blobsAt(root: string, session: string, paths: string[], name?: SnapshotName): Promise<Map<string, string> | null> {
  const top = await repoTop(root);
  return top ? blobsIn(root, top, session, paths, name) : null;
}

async function blobsIn(root: string, top: string, session: string, paths: string[], name?: SnapshotName): Promise<Map<string, string> | null> {
  // With paths, ls-tree fails on a missing snapshot; without any, check that it exists.
  const tree = name === undefined ? await worktreeTree(root, "blobs") : paths.length ? treeOf(session, name) : await git(root, ["rev-parse", "-q", "--verify", treeOf(session, name)]);
  if (!tree) return null;
  const out = new Map<string, string>();
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK).map((p) => `:(literal)${p}`);
    const ls = await git(top, ["ls-tree", "-r", "-z", "--full-name", tree, "--", ...chunk]);
    if (ls === null) return null;
    for (const line of ls.split("\0")) {
      const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
      if (m) out.set(m[2]!, m[1]!);
    }
  }
  return out;
}

/**
 * Write `paths` back as they are in the snapshot: present there → its content (`git restore
 * --worktree`, the index is not touched); absent there → deleted. Returns how many were written and removed.
 */
export async function restorePaths(root: string, session: string, name: SnapshotName, paths: string[]): Promise<{ restored: string[]; removed: string[] }> {
  const top = await repoTop(root);
  if (!top) throw new Error("not a git repo");
  const at = await blobsIn(root, top, session, paths, name);
  if (!at) throw new Error(`no snapshot ${name}`);
  const full = snapshotRef(session, name);
  const restored = paths.filter((p) => at.has(p));
  const removed = paths.filter((p) => !at.has(p));
  for (let i = 0; i < restored.length; i += CHUNK) {
    const chunk = restored.slice(i, i + CHUNK).map((p) => `:(literal)${p}`);
    if ((await git(top, ["restore", "--source", full, "--worktree", "--", ...chunk])) === null) throw new Error("git restore failed");
  }
  const base = path.resolve(top);
  for (const p of removed) {
    const abs = path.resolve(base, p);
    if (abs !== base && abs.startsWith(base + path.sep)) await rm(abs, { force: true });
  }
  return { restored, removed };
}
