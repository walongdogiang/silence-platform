// Starts the command of an AI the user added, in the chat's folder, and ends it with everything it started (T-367.5).
//
// The folder is a repository somebody else may have written, and Windows looks for programs there first: `foo` would run the repo's
// `foo.cmd`, and an npm shim that calls `node` the repo's `node.cmd` (measured 2026-12-27). So the program is found in `PATH` alone and
// started by its full path, and `cmd.exe` is told not to look in the current folder.
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import { killTree } from "../../browser/electron.js";
import { HOST_PREFIXES, HOST_VARS, USER_VARS } from "../claude/env.js";
import type { RpcProcess } from "../shared/jsonRpc.js";

const WIN = process.platform === "win32";
/** What `cmd.exe` and Windows itself can start. */
const RUNS = [".com", ".exe", ".bat", ".cmd"];
/** How long an ended tree may take to be gone. */
const GONE_MS = 2_000;

export interface AcpProcess {
  proc: RpcProcess;
  /** Ends the process and all it started; done when it is gone. Before its stdin is closed: once the root is gone, nobody finds the rest. */
  stop(): Promise<void>;
}

const folders = (env: NodeJS.ProcessEnv): string[] => {
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  // `.` or an empty entry is the repository.
  return ((key && env[key]) || "").split(path.delimiter).map((d) => d.replace(/^"(.*)"$/, "$1")).filter((d) => path.isAbsolute(d) && (!WIN || /^[A-Za-z]:|^[\\/]{2}/.test(d)));
};

const canRun = async (file: string): Promise<boolean> => {
  try {
    if (!(await stat(file)).isFile()) return false;
    if (!WIN) await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The full path of the program `command`; undefined when it is not there, or is written from the current folder (`./foo`). */
export async function findProgram(command: string, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const full = path.isAbsolute(command);
  if (!command.trim() || (!full && /[\\/]/.test(command)) || (WIN && full && !/^[A-Za-z]:|^[\\/]{2}/.test(command))) return undefined;
  const names = !WIN || RUNS.includes(path.extname(command).toLowerCase()) ? [command] : RUNS.map((e) => command + e);
  for (const dir of full ? [""] : folders(env)) for (const name of names) if (await canRun(path.join(dir, name))) return path.join(dir, name);
  return undefined;
}

/** The environment of a terminal, API keys the user set there included, without what the app 5ilence was started from set for its own children. */
export function acpEnv(from: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(from)) {
    const name = k.toUpperCase();
    if (v === undefined || name === "NODEFAULTCURRENTDIRECTORYINEXEPATH") continue;
    if (!USER_VARS.includes(name) && (HOST_VARS.includes(name) || HOST_PREFIXES.some((p) => name.startsWith(p)))) continue;
    out[k] = name === "PATH" ? folders(from).join(path.delimiter) : v;
  }
  // For `cmd.exe` and all below it: a program is not looked for in the current folder.
  if (WIN) out.NoDefaultCurrentDirectoryInExePath = "1";
  return out;
}

/** `cmd.exe` puts variables into a line whatever the quotes, and a quote ends them: such an argument could become a command. */
const UNSAFE = /["%\r\n]/;

/** Starts `program` (from `findProgram`) with `args` in `cwd`. `own`: variables given for this program, passed whatever their name. */
export function startProgram(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, own: Record<string, string> = {}): AcpProcess {
  const script = WIN && /\.(?:cmd|bat)$/i.test(program);
  if (script && [program, ...args].some((a) => UNSAFE.test(a))) throw new Error(`cannot start ${path.basename(program)}: its command has a quote, a % or a line break, which cmd.exe would act on`);
  const options = { cwd, env: { ...acpEnv(env), ...own }, stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], windowsHide: true, detached: !WIN }; // its own group there, for `killTree`
  // Quotes keep `&`, `|`, `<`, `>`, `^` and blanks as text; a backslash before the last quote would take it along.
  const quoted = (a: string) => `"${a.replace(/\\+$/, "$&$&")}"`;
  const child = script
    ? spawn(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/d", "/s", "/v:off", "/c", `"${[program, ...args].map(quoted).join(" ")}"`], { ...options, windowsVerbatimArguments: true })
    : spawn(program, args, options);
  let over = false;
  const gone = new Promise<void>((resolve) => {
    const end = () => ((over = true), resolve());
    child.on("exit", end);
    child.on("error", end);
  });
  // A write into a process that just ended is told by `exit`.
  child.stdin.on("error", () => {});
  return {
    proc: child,
    async stop() {
      // Its id may be another program's by now.
      if (over || child.pid === undefined) return;
      await killTree(child.pid);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([gone, new Promise((r) => (timer = setTimeout(r, GONE_MS)))]);
      clearTimeout(timer);
    },
  };
}
