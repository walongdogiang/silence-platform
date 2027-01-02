// Small helpers shared by the worktree files: run git, and compare paths the way the disk spells them.
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";

export function git(cwd: string, args: string[], timeoutMs = 60_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const out = err ? `${stdout}${stderr}` : stdout;
      // A name in a `-z` list may start or end with a space.
      resolve({ ok: !err, out: !err && args.includes("-z") ? out : out.trim() });
    });
  });
}

export async function realPath(p: string): Promise<string> {
  try {
    return await realpath(p);
  } catch {
    return path.resolve(p);
  }
}

/** `child` is `parent` or inside it (case-insensitive on Windows). */
export function isInside(parent: string, child: string): boolean {
  const n = (x: string) => (process.platform === "win32" ? path.resolve(x).toLowerCase() : path.resolve(x));
  const rel = path.relative(n(parent), n(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Commit `a` is in the history of `b`. False also when git cannot tell. */
export const isAncestor = async (cwd: string, a: string, b: string): Promise<boolean> => (await git(cwd, ["merge-base", "--is-ancestor", a, b])).ok;
