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
async function realExistingPrefix(p: string): Promise<string> {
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
