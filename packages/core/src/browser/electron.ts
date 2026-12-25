// The project's Electron app for the agent (T-152.3): which binary, which environment, and the
// clean-up of apps a killed core left open. Launching itself is in `playwright.ts`.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

/** Folder name prefix of an app's temporary data; the clean-up only touches processes naming it. */
export const APP_DIR_PREFIX = "silence-app-";

/**
 * The Electron binary of the project: `node_modules/electron` found from `entry` up to `root`.
 * `path.txt` is read, never `require`d (no project code runs in the core), and must name a file
 * inside the package's `dist/` (a rewritten `path.txt` cannot point at another program).
 * The nearest package wins, as in Node. Electron ≥ 42 downloads its binary on first use, not at
 * install (T-201): a package without `path.txt` gets an error naming the download command, which
 * the agent runs through the permission gate; the core itself never downloads.
 */
export function findElectron(entry: string, root: string): string {
  const top = path.resolve(root);
  let dir = isFile(entry) ? path.dirname(entry) : path.resolve(entry);
  for (;;) {
    const pkg = path.join(dir, "node_modules", "electron");
    const txt = path.join(pkg, "path.txt");
    if (existsSync(txt)) {
      const dist = path.join(pkg, "dist");
      const exe = path.resolve(dist, readFileSync(txt, "utf8").trim());
      const rel = path.relative(dist, exe);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`${txt} does not name a file inside ${dist}.`);
      if (!existsSync(exe)) throw new Error(`Electron is installed but its binary is missing (${exe}). ${downloadHint(pkg)}`);
      return exe;
    }
    if (existsSync(path.join(pkg, "package.json"))) throw new Error(`Electron is installed in ${pkg} but its binary is not downloaded yet (Electron 42 and later download it on first use). ${downloadHint(pkg)}`);
    if (samePath(dir, top) || !within(dir, top)) break;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error("This project has no Electron installed (node_modules/electron not found from the app folder up to the workspace). Install the project's dependencies first; 5ilence does not download Electron.");
}

/** The command that downloads the binary of the package at `pkg` (absolute path, so no npx lookup on the registry). */
function downloadHint(pkg: string): string {
  return `Download it with: node "${path.join(pkg, "install.js")}" — then open the app again.`;
}

/**
 * Environment of the app: the core's own, minus 5ilence's and Electron's variables (`SILENCE_*`
 * would point a 5ilence under test at the real chat data; `ELECTRON_RUN_AS_NODE` would start Node
 * instead of the app), with the per-user data folders moved into `dataDir`.
 */
export function appEnv(base: NodeJS.ProcessEnv, dataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || /^(SILENCE_|ELECTRON_)/i.test(k)) continue;
    env[k] = v;
  }
  const sub = (n: string) => path.join(dataDir, n);
  for (const k of Object.keys(env)) if (/^(APPDATA|LOCALAPPDATA|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME|XDG_STATE_HOME)$/i.test(k)) delete env[k];
  Object.assign(env, {
    APPDATA: sub("appdata"),
    LOCALAPPDATA: sub("localappdata"),
    XDG_CONFIG_HOME: sub("config"),
    XDG_DATA_HOME: sub("data"),
    XDG_CACHE_HOME: sub("cache"),
    XDG_STATE_HOME: sub("state"),
    // A 5ilence Studio under test must leave the user's Tailscale alone (T-345).
    SILENCE_TAILSCALE: "off",
  });
  return env;
}

/** Folders `appEnv` points at; they must exist before the app starts. */
export const APP_DATA_SUBDIRS = ["profile", "appdata", "localappdata", "config", "data", "cache", "state"];

export type Proc = { pid: number; cmd: string };

/** Processes whose command line names a folder of `appsDir` (an app this core started), never `self`. */
export function orphansOf(procs: Proc[], appsDir: string, self = process.pid): number[] {
  const needle = slash(path.join(appsDir, APP_DIR_PREFIX));
  return procs.filter((p) => p.pid !== self && slash(p.cmd).includes(needle)).map((p) => p.pid);
}

/**
 * At core start: apps a killed core left open (their window stays on screen) are stopped and
 * their data folders removed. Only processes naming this core's `appsDir` are touched.
 */
export async function cleanOrphanApps(appsDir: string): Promise<number> {
  if (!existsSync(appsDir) || readdirSync(appsDir).length === 0) return 0;
  const pids = orphansOf(await listProcs(), appsDir);
  for (const pid of pids) await killTree(pid);
  for (const d of readdirSync(appsDir)) if (d.startsWith(APP_DIR_PREFIX)) removeDir(path.join(appsDir, d));
  return pids.length;
}

/** Stop a process and its children (Windows: the `cmd /c` wrapper Playwright uses, then Electron). */
export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === "win32") execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
    else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          /* gone */
        }
      }
      resolve();
    }
  });
}

/** Remove a temporary folder; Electron may hold files a moment after it exits, so it is retried. */
export function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* left for the next clean-up */
  }
}

function listProcs(): Promise<Proc[]> {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      const ps = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }";
      execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, out) => resolve(err ? [] : parse(out, "\t")));
    } else execFile("ps", ["-eo", "pid=,args="], { maxBuffer: 32 * 1024 * 1024 }, (err, out) => resolve(err ? [] : parse(out, " ")));
  });
}

function parse(out: string, sep: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of out.split(/\r?\n/)) {
    const t = line.trim();
    const i = t.indexOf(sep);
    const pid = Number(t.slice(0, i));
    if (i > 0 && Number.isInteger(pid)) procs.push({ pid, cmd: t.slice(i + 1) });
  }
  return procs;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function slash(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase();
}

function samePath(a: string, b: string): boolean {
  return slash(path.resolve(a)) === slash(path.resolve(b));
}

/** `p` is `root` or inside it (case-insensitive, like Windows). */
export function within(p: string, root: string): boolean {
  const rel = path.relative(slash(path.resolve(root)), slash(path.resolve(p)));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
