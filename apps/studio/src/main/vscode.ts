// "Open in VS Code" (T-165). No shell anywhere: on Windows `code.cmd` would need cmd.exe, where a
// file name with `&` or `%` becomes a command, so we start the `Code.exe` next to it with an args array.
import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type OpenResult = { ok: true } | { ok: false; message: string };

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The VS Code program behind `code` on PATH, or null. */
export function findVsCode(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === "win32";
  const raw = env.PATH ?? env.Path ?? "";
  for (const part of raw.split(win ? ";" : ":")) {
    const dir = part.replace(/^"|"$/g, "");
    // Relative entries and `node_modules/.bin` (added by `npm run`) can be planted by a repo.
    if (!path.isAbsolute(dir) || dir.split(/[\\/]/).includes("node_modules")) continue;
    if (win) {
      const exe = path.join(dir, "..", "Code.exe");
      if (isFile(path.join(dir, "code.cmd")) && isFile(exe)) return exe;
    } else {
      const bin = path.join(dir, "code");
      if (!isFile(bin)) continue;
      try {
        accessSync(bin, constants.X_OK);
        return bin;
      } catch {
        // not executable: keep looking
      }
    }
  }
  return null;
}

function inside(root: string, p: string): boolean {
  const rel = path.relative(root, p);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function fail(message: string): OpenResult {
  return { ok: false, message };
}

/** Folder + file as main may open them: `path` must exist and really be inside `root`. Throws on fs errors. */
async function resolveInside(root: string, p: string): Promise<string | null> {
  const full = path.resolve(root, p);
  return inside(await realpath(root), await realpath(full)) ? full : null;
}

/** The file is on disk inside `root`: "Open in VS Code" would find it (the permission card hides the button otherwise, T-219). */
export async function fileExists(req: unknown): Promise<boolean> {
  const r = (typeof req === "object" && req !== null ? req : {}) as { root?: unknown; path?: unknown };
  if (typeof r.root !== "string" || !path.isAbsolute(r.root) || typeof r.path !== "string" || !r.path) return false;
  try {
    const full = await resolveInside(path.resolve(r.root), r.path);
    return full !== null && (await stat(full)).isFile();
  } catch {
    return false;
  }
}

/**
 * Open `root` (no `path`), or one file inside it at `line`. `path` is relative to `root` or absolute;
 * either way its real location must be inside `root`. `req` comes from the renderer: check everything.
 */
export async function openInVsCode(req: unknown, exe: string | null): Promise<OpenResult> {
  if (!exe) return fail("VS Code was not found on PATH");
  const r = (typeof req === "object" && req !== null ? req : {}) as { root?: unknown; path?: unknown; line?: unknown };
  if (typeof r.root !== "string" || !path.isAbsolute(r.root)) return fail("no folder to open");
  if (r.path !== undefined && (typeof r.path !== "string" || !r.path)) return fail("invalid path");
  const root = path.resolve(r.root);
  let args: string[];
  try {
    const realRoot = await realpath(root);
    if (!(await stat(realRoot)).isDirectory()) return fail("not a folder");
    // A program that lives in the opened repo is the repo's, not the user's VS Code.
    if (inside(realRoot, await realpath(exe))) return fail("the `code` on PATH is inside this folder");
    if (r.path === undefined) args = [root];
    else {
      const full = await resolveInside(root, r.path);
      if (!full) return fail("the file is outside the folder");
      const line = typeof r.line === "number" && Number.isInteger(r.line) && r.line > 0 ? r.line : undefined;
      // The folder first, so the file opens in that project's window.
      args = line ? [root, "--goto", `${full}:${line}`] : [root, full];
    }
  } catch (e) {
    return fail((e as NodeJS.ErrnoException).code === "ENOENT" ? "the file is not on disk" : String((e as Error).message));
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VSCODE_DEV;
  return new Promise((resolve) => {
    try {
      // cwd outside the repo: Windows locks a process's cwd, which would block removing a worktree.
      // No `windowsHide`: it would hide the VS Code window itself.
      const child = spawn(exe, args, { cwd: os.homedir(), env, detached: true, stdio: "ignore" });
      child.once("error", (e) => resolve(fail(e.message)));
      child.once("spawn", () => {
        child.unref();
        resolve({ ok: true });
      });
    } catch (e) {
      resolve(fail((e as Error).message));
    }
  });
}

type Ipc = { handle(channel: string, listener: (event: { sender: unknown }, ...args: unknown[]) => unknown): void };

/** IPC for the renderer; only the main window may call. */
export function installVsCode(ipc: Ipc, mainContents: () => unknown): void {
  ipc.handle("silence-vscode-available", () => findVsCode() !== null);
  ipc.handle("silence-vscode-exists", (e, req) => e.sender === mainContents() && fileExists(req));
  ipc.handle("silence-vscode-open", (e, req) => (e.sender === mainContents() ? openInVsCode(req, findVsCode()) : fail("not allowed")));
}
