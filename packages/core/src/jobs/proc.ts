// Every process of an away job starts here (T-280.3). Three doors only: `silence-sandbox.exe`, git on a repository of the
// user or of the core, and `gh` for a pull request the user asked for (T-280.6). Nothing the AI wrote is ever a program, a folder to start in, or git's repository here.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";

export interface Done {
  /** `null`: killed (time limit, too much output, job stopped). */
  code: number | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
  tooBig: boolean;
}

export interface CollectOptions {
  timeoutMs: number;
  /** Bytes for its stdin, then end. Without it stdin stays open: under `run --serve` the command then ends with this process. */
  input?: Buffer | (() => Readable);
  /** More stdout than this ends it (default 64 MB). */
  maxBytes?: number;
}

/** How a program ended that gave no reason. The numbers from 0xC0000000 on are not its own: Windows stopped it, or could not start it (0xC0000142). */
export const exitText = (code: number | null): string => (code === null ? "it was ended" : code >= 0xc0000000 ? `Windows stopped it or could not start it (0x${code.toString(16).toUpperCase()})` : `exit ${code}`);

const STDERR_TAIL = 16 * 1024;
const READ_MS = 5000;

/** Wait for a process, with a time limit. Never rejects. */
export function collect(child: ChildProcess, o: CollectOptions): Promise<Done> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let [timedOut, tooBig, settled] = [false, false, false];
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin?.destroy();
      resolve({ code: timedOut || tooBig ? null : code, stdout: Buffer.concat(out), stderr, timedOut, tooBig });
    };
    const tooLate = () => {
      timedOut = true;
      child.kill();
    };
    // After a time in which this process could do nothing, the timer comes first, before the news that the program ended
    // long ago: look at that news, and give what it wrote a moment to arrive.
    let timer = setTimeout(() => setImmediate(() => {
      if (settled) return;
      if (child.exitCode === null && child.signalCode === null) tooLate();
      else timer = setTimeout(tooLate, READ_MS);
    }), o.timeoutMs);
    child.stdout?.on("data", (d: Buffer) => {
      if (tooBig) return;
      size += d.length;
      if (size > (o.maxBytes ?? 64 * 1024 * 1024)) {
        tooBig = true;
        child.kill();
      } else out.push(d);
    });
    child.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-STDERR_TAIL)));
    child.stdin?.on("error", () => {}); // it may end before reading everything: its exit code tells
    child.on("error", (e) => {
      stderr += e.message;
      done(null);
    });
    child.on("close", (code) => done(code));
    if (Buffer.isBuffer(o.input)) child.stdin?.end(o.input);
    else if (o.input) {
      const from = o.input();
      from.on("error", (e: Error) => {
        stderr += e.message;
        child.kill();
      });
      if (child.stdin) from.pipe(child.stdin);
    }
  });
}

/** What the launcher needs of the core's environment. The rest stays here: the sandbox lets `NPM_CONFIG_*` and `GIT_CONFIG_*` of its caller through, and those can hold a login. */
const LAUNCHER_ENV = [
  "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATH", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "USERNAME", "USERDOMAIN", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA",
  "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
].map((n) => n.toUpperCase());

export function launcherEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(from).filter(([k, v]) => v !== undefined && LAUNCHER_ENV.includes(k.toUpperCase())));
}

/** Variables that point git at another repository, index or program. */
const GIT_ELSEWHERE = /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|EXTERNAL_DIFF|PAGER|EDITOR|SSH|SSH_COMMAND|ASKPASS)$/i;

export interface ProcsOptions {
  /** `silence-sandbox.exe` (tests: node and the fake one). */
  sandbox: string[];
  /** Git's folder (`cmd\git.exe` in it). */
  gitDir: string;
  /** A folder of the core: where the launcher starts, and the empty hooks folder. */
  dataDir: string;
  /** Tests: a stand-in for `gh`. */
  gh?: string[];
  /** Tests: sees every start. */
  onStart?: (file: string, args: string[], cwd: string) => void;
  env?: NodeJS.ProcessEnv;
}

export class Procs {
  private readonly live = new Set<ChildProcess>();
  private readonly noHooks: string;

  constructor(private readonly o: ProcsOptions) {
    this.noHooks = path.join(o.dataDir, "no-hooks");
    mkdirSync(this.noHooks, { recursive: true });
  }

  private open(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
    this.o.onStart?.(file, args, cwd);
    const child = spawn(file, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false });
    this.live.add(child);
    const gone = () => this.live.delete(child);
    child.on("close", gone);
    child.on("error", gone);
    return child;
  }

  /** `silence-sandbox.exe <args>`. Killing it ends everything it started: Windows closes its job. */
  sandbox(args: string[]): ChildProcess {
    const [exe, ...first] = this.o.sandbox;
    return this.open(exe!, [...first, ...args], this.o.dataDir, launcherEnv(this.o.env));
  }

  /** git in `repo`, a repository of the user or the core, with no hook, no background work and no lock of its own accord. */
  git(repo: string, args: string[], o: Partial<CollectOptions> & { env?: Record<string, string> } = {}): Promise<Done> {
    const env = Object.fromEntries(Object.entries(this.o.env ?? process.env).filter(([k]) => !GIT_ELSEWHERE.test(k)));
    const config = [`core.hooksPath=${this.noHooks}`, "core.fsmonitor=false", "gc.auto=0", "maintenance.auto=false", "core.longpaths=true"].flatMap((c) => ["-c", c]);
    const child = this.open(path.join(this.o.gitDir, "cmd", process.platform === "win32" ? "git.exe" : "git"), [...config, ...args], repo, { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", ...o.env });
    return collect(child, { timeoutMs: o.timeoutMs ?? 60_000, input: o.input ?? Buffer.alloc(0), ...(o.maxBytes ? { maxBytes: o.maxBytes } : {}) });
  }

  /** The user's `gh`, with their sign-in. It starts in a folder of the core, where no repository tells it anything, and never asks. */
  gh(args: string[], o: Partial<CollectOptions> = {}): Promise<Done> {
    const [exe, ...first] = this.o.gh ?? ["gh"];
    const child = this.open(exe!, [...first, ...args], this.o.dataDir, { ...(this.o.env ?? process.env), GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" });
    return collect(child, { timeoutMs: o.timeoutMs ?? 60_000, input: o.input ?? Buffer.alloc(0) });
  }

  /** End everything this job runs now. */
  killAll(): void {
    for (const c of this.live) c.kill();
  }
}
