// Studio's file tree, file viewer and workspace images (roadmap 2.1b). Claude Code has no RPC for
// these (the desktop app draws them itself), so the core serves them. Same behaviour as the Rust
// Engine's `fs.*` (`Workspace::resolve`, `tree`, `read_raw`, `read_image`): nothing outside the
// workspace is readable, by `..`, an absolute path or a symlink.
import { execFile } from "node:child_process";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

export const TREE_MAX_DEFAULT = 400;
export const TREE_TRUNCATED = "...truncated...";
export const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/** Windows paths compare without case. */
function norm(p: string): string {
  return process.platform === "win32" ? p.toLowerCase() : p;
}

function inside(root: string, p: string): boolean {
  const rel = path.relative(norm(root), norm(p));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Real path of the deepest part of `p` that exists, with the missing rest appended. */
export async function realExistingPrefix(p: string): Promise<string> {
  const missing: string[] = [];
  let cur = p;
  for (;;) {
    try {
      const real = await realpath(cur);
      return missing.length ? path.join(real, ...missing.reverse()) : real;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return p;
      missing.push(path.basename(cur));
      cur = parent;
    }
  }
}

export async function workspaceRoot(workspace: string): Promise<string> {
  if (!workspace) throw new Error("workspace is required");
  return realpath(workspace);
}

/** Absolute real path of `rel` inside `root` (already real), or an error when it escapes. */
export async function resolveInside(root: string, rel: string): Promise<string> {
  const candidate = path.resolve(root, rel);
  const real = await realExistingPrefix(candidate);
  if (!inside(root, real)) {
    throw new Error(`path escapes workspace: ${real} (workspace root: ${root}). Use a path inside the workspace, relative to its root.`);
  }
  return real;
}

function toRel(root: string, p: string): string {
  return path.relative(root, p).split(path.sep).join("/");
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 30_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
  });
}

/** Files git sees under `root` (tracked + untracked, not ignored), relative to `root`; null outside a repo. */
async function gitFiles(root: string): Promise<string[] | null> {
  const inRepo = await git(root, ["rev-parse", "--is-inside-work-tree"]);
  if (inRepo?.trim() !== "true") return null;
  const out = await git(root, ["-c", "core.quotepath=off", "ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (out === null) return null;
  return out.split("\0").filter(Boolean);
}

/** Every path with its parent folders, in walk order (folder before its children), deduplicated. */
function withFolders(files: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of [...files].sort()) {
    const parts = f.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join("/");
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
  }
  return out;
}

const WALK_SKIP = new Set([".git", "node_modules"]);

async function walk(root: string, max: number): Promise<string[]> {
  const out: string[] = [];
  const queue = [root];
  while (queue.length && out.length <= max) {
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (WALK_SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      out.push(toRel(root, full));
      if (e.isDirectory()) queue.push(full);
    }
  }
  return out;
}

/** Newline-separated paths (folders and files, `/` separators), cut at `max` like the Engine. */
export async function tree(workspace: string, max = TREE_MAX_DEFAULT): Promise<string> {
  const root = await workspaceRoot(workspace);
  const files = await gitFiles(root);
  const all = files ? withFolders(files) : await walk(root, max);
  if (all.length <= max) return all.join("\n");
  return [...all.slice(0, max), TREE_TRUNCATED].join("\n");
}

/** Paths of `rels` (relative to `root`, folders ending in `/`) that git ignores; null outside a repo. */
function gitIgnored(root: string, rels: string[]): Promise<Set<string> | null> {
  return new Promise((resolve) => {
    if (rels.length === 0) return resolve(new Set());
    const child = execFile(
      "git",
      ["-c", "core.quotepath=off", "check-ignore", "-z", "--stdin"],
      { cwd: root, timeout: 30_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        // Exit 1 = nothing ignored; 128 = not a repo (or git failed).
        const code = err ? (err as { code?: unknown }).code : 0;
        if (code !== 0 && code !== 1) return resolve(null);
        resolve(new Set(String(stdout).split("\0").filter(Boolean)));
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(rels.join("\0") + "\0");
  });
}

export type ListEntry = { name: string; dir: boolean };

const listCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * One folder of the workspace, one level (`fs.list`, T-085): folders first, then files, by name.
 * Inside a git repo, gitignored entries and `.git` are left out; outside one, `.git` and
 * `node_modules` (like `tree`). A symlink counts as a folder when it points at one; listing a
 * folder outside the workspace (by `..`, an absolute path or a symlink) is an error.
 */
export async function list(workspace: string, rel: string): Promise<ListEntry[]> {
  const root = await workspaceRoot(workspace);
  const dir = await resolveInside(root, rel || ".");
  const dirents = await readdir(dir, { withFileTypes: true });
  const entries: ListEntry[] = [];
  for (const d of dirents) {
    if (d.name === ".git") continue;
    let isDir = d.isDirectory();
    if (d.isSymbolicLink()) {
      try {
        isDir = (await stat(path.join(dir, d.name))).isDirectory();
      } catch {
        isDir = false; // broken link
      }
    }
    entries.push({ name: d.name, dir: isDir });
  }
  const relOf = (e: ListEntry) => toRel(root, path.join(dir, e.name)) + (e.dir ? "/" : "");
  const ignored = await gitIgnored(root, entries.map(relOf));
  const kept = ignored ? entries.filter((e) => !ignored.has(relOf(e))) : entries.filter((e) => !WALK_SKIP.has(e.name));
  return kept.sort((a, b) => (a.dir === b.dir ? listCollator.compare(a.name, b.name) : a.dir ? -1 : 1));
}

export type GitFileStatus = "M" | "A" | "U" | "D";

/** Two-letter porcelain code → the Explorer's one letter (VS Code style). */
export function gitLetter(xy: string): GitFileStatus {
  const x = xy[0];
  const y = xy[1];
  if (xy === "??") return "U";
  // Unmerged: DD AU UD UA DU AA UU.
  if (x === "U" || y === "U" || xy === "AA" || xy === "DD") return "M";
  if (x === "D" || y === "D") return "D";
  if (x === "A" || x === "R" || x === "C") return "A";
  return "M";
}

/**
 * Changed files of the workspace (`fs.git_status`, T-086): workspace-relative paths with `/` and a
 * letter, from one `git status`. Read-only and without optional locks, so a chat running git at the
 * same time is not blocked. Outside a git repo (or when git fails) → `[]`.
 */
export async function gitStatus(workspace: string): Promise<{ path: string; status: GitFileStatus }[]> {
  const root = await workspaceRoot(workspace);
  const prefix = await git(root, ["rev-parse", "--show-prefix"]);
  if (prefix === null) return [];
  const pre = prefix.trim();
  const out = await git(root, ["--no-optional-locks", "-c", "core.quotepath=off", "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (out === null) return [];
  const parts = out.split("\0");
  const files: { path: string; status: GitFileStatus }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i] ?? "";
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    const p = rec.slice(3);
    // A rename or copy is followed by its old path.
    if (xy[0] === "R" || xy[0] === "C") i++;
    if (xy === "!!" || !p.startsWith(pre)) continue;
    files.push({ path: p.slice(pre.length), status: gitLetter(xy) });
  }
  return files;
}

export async function read(workspace: string, rel: string): Promise<string> {
  const root = await workspaceRoot(workspace);
  return readFile(await resolveInside(root, rel), "utf8");
}

export interface ImageFile {
  path: string;
  mime: string;
  bytes: number;
  data_url: string;
}

export function imageMime(rel: string): string | undefined {
  return IMAGE_MIME[path.extname(rel).toLowerCase()];
}

export async function readImage(workspace: string, rel: string): Promise<ImageFile> {
  const mime = imageMime(rel);
  if (!mime) throw new Error(`not an image file (png, jpg, gif, webp, svg): ${rel}`);
  const root = await workspaceRoot(workspace);
  const full = await resolveInside(root, rel);
  const meta = await stat(full);
  if (!meta.isFile()) throw new Error(`not a file: ${toRel(root, full)}`);
  if (meta.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error(`image is ${Math.floor(meta.size / 1024)} KB, larger than the ${MAX_IMAGE_FILE_BYTES / 1024 / 1024} MB limit`);
  }
  const raw = await readFile(full);
  return { path: toRel(root, full), mime, bytes: raw.length, data_url: `data:${mime};base64,${raw.toString("base64")}` };
}
