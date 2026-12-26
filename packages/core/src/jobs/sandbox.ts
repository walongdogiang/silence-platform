// `silence-sandbox.exe` as an away job uses it (T-280.3; the program: native/sandbox, ADR 0008). There is no other way to
// run something of the job: when the wall is not whole the job stops, nothing falls back to the user's own account.
import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collect, type CollectOptions, type Done, exitText, type Procs } from "./proc.js";

/** Exit codes of `run` (native/sandbox/src/spec.rs). */
export const WALL_FAILED = 23526;
export const RUNNER_FAILED = 23525;

export class SandboxError extends Error {
  constructor(
    /** `wall`: not whole, nothing was started. `sandbox`: the program itself failed. */
    readonly code: "wall" | "sandbox",
    readonly details: string[],
  ) {
    super(code === "wall" ? `the sandbox wall is not whole: ${details.join("; ")}` : `the sandbox failed: ${details.join("; ")}`);
  }
}

/** The sandbox's own failure in the end of a process, or `null`: a command inside can exit with the same numbers. */
export function sandboxFailure(code: number | null, stderr: string): SandboxError | null {
  if (code !== WALL_FAILED && code !== RUNNER_FAILED) return null;
  const lines = stderr.split(/\r?\n/).filter((l) => /^silence-(sandbox|sbx-runner):/.test(l));
  if (!lines.length) return null;
  const details = lines.map((l) => l.replace(/^silence-(sandbox|sbx-runner): (wall: )?/, ""));
  return new SandboxError(code === WALL_FAILED ? "wall" : "sandbox", details);
}

export interface SandboxStatus {
  state: "not_installed" | "incomplete" | "broken" | "ready";
  step?: string;
  problems?: string[];
}

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string>;
  /** End it when its stdin closes, so also when this process dies. */
  serve?: boolean;
}

export const sandboxRoot = (env: NodeJS.ProcessEnv = process.env): string => path.join(env.ProgramData ?? "C:\\ProgramData", "silence-sbx");
/** The sandbox's own record and lock files: only the user can read them. */
export const sandboxUserDir = (env: NodeJS.ProcessEnv = process.env): string => path.join(env.LOCALAPPDATA ?? ".", "silence", "sandbox");

/** The installed program: the newest copy in `bin`, which the sandbox account can only read. */
export function findSandboxExe(root = sandboxRoot()): string | null {
  try {
    const all = readdirSync(path.join(root, "bin")).filter((f) => /^silence-sandbox-[\d-]+\.exe$/.test(f)).map((f) => path.join(root, "bin", f));
    return all.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * The program that puts the sandbox up or repairs it (T-286): the installed one, else the one that came with Studio, else the
 * one built in this repository. In this order: the user lets it work as administrator, and a build is what an AI in a chat
 * about 5ilence can write most easily. `null`: this copy of 5ilence has none.
 */
export function findInstaller(root = sandboxRoot(), others = [
  path.join((process as { resourcesPath?: string }).resourcesPath ?? "", "silence-sandbox.exe"),
  fileURLToPath(new URL("../../../../native/sandbox/target/release/silence-sandbox.exe", import.meta.url)),
]): string | null {
  return findSandboxExe(root) ?? others.find((f) => path.isAbsolute(f) && existsSync(f)) ?? null;
}

/** Folders the sandbox was told to keep readable (Git, on a drive that is closed to it): a repair must name them again. */
export function readableDirs(userDir = sandboxUserDir()): string[] {
  try {
    const { readable } = JSON.parse(readFileSync(path.join(userDir, "state.json"), "utf8")) as { readable?: unknown };
    return Array.isArray(readable) ? readable.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return []; // not installed
  }
}

/** Git's folder: the one the sandbox was told to keep readable, else the one on PATH. */
export function findGitDir(userDir = sandboxUserDir(), env: NodeJS.ProcessEnv = process.env): string | null {
  const isGit = (d: string) => {
    try {
      return statSync(path.join(d, "cmd", "git.exe")).isFile();
    } catch {
      return false;
    }
  };
  const hit = readableDirs(userDir).find(isGit);
  if (hit) return hit;
  const dirs = (Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "").split(path.delimiter).filter(Boolean);
  // `<git>\cmd` or `<git>\mingw64\bin`.
  return dirs.flatMap((d) => [path.dirname(d), path.dirname(path.dirname(d))]).find(isGit) ?? null;
}

export class Sandbox {
  /** Paths as text for the sandbox. `home` and `tmp` belong to the AI: never open them from here. */
  readonly tmp: string;
  readonly home: string;
  readonly tools: string;
  /** The job's folder and its clone. */
  readonly job: string;
  readonly repo: string;

  constructor(
    private readonly procs: Procs,
    readonly root: string,
    readonly gitDir: string,
  ) {
    [this.tmp, this.home, this.tools] = [path.join(root, "tmp"), path.join(root, "home"), path.join(root, "tools")];
    this.job = path.join(this.tmp, "job");
    this.repo = path.join(this.job, "repo");
  }

  get bash(): string {
    return path.join(this.gitDir, "bin", "bash.exe");
  }

  /** Folders a job may name: what the wall lets it write, and what it lets it read. */
  roots(env: NodeJS.ProcessEnv = process.env): string[] {
    return [this.home, this.tmp, this.tools, this.gitDir, env.SystemRoot, env.ProgramFiles, env["ProgramFiles(x86)"]].filter((d): d is string => Boolean(d));
  }

  async status(): Promise<SandboxStatus> {
    const r = await collect(this.procs.sandbox(["status"]), { timeoutMs: 60_000, input: Buffer.alloc(0) });
    try {
      return JSON.parse(r.stdout.toString("utf8")) as SandboxStatus;
    } catch {
      return { state: "broken", problems: [r.stderr.trim() || "the sandbox program did not answer"] };
    }
  }

  /** End every process of the sandbox account. */
  async stop(): Promise<void> {
    await this.maintenance("stop", 60_000);
  }

  /** Empty its home and temp folder; the AI sign-ins stay. */
  async clean(): Promise<void> {
    await this.maintenance("clean", 330_000);
  }

  /** Bytes in its home and temp folder, counted inside (T-280.4); `null`: they could not be counted. */
  async size(): Promise<number | null> {
    const dirs = [this.home, this.tmp].map((d) => d.replaceAll("\\", "/"));
    const r = await collect(this.start([this.bash, "-c", 'du -skc "$1" "$2" 2>/dev/null | tail -n 1', "size", ...dirs], { serve: true }), { timeoutMs: 10 * 60_000 });
    const kb = /^(\d+)\s/.exec(r.stdout.toString("utf8"))?.[1];
    return kb === undefined ? null : Number(kb) * 1024;
  }

  private async maintenance(what: "stop" | "clean", timeoutMs: number): Promise<void> {
    const r = await collect(this.procs.sandbox([what]), { timeoutMs, input: Buffer.alloc(0) });
    if (r.code !== 0) throw new SandboxError("sandbox", [`${what}: ${(r.timedOut ? "no answer in time" : r.stderr.trim() || r.stdout.toString("utf8").trim() || exitText(r.code)).slice(0, 600)}`]);
  }

  /** Start a command behind the wall. */
  start(command: string[], o: RunOptions = {}): ChildProcess {
    const env = { CLAUDE_CODE_GIT_BASH_PATH: this.bash, ...o.env };
    const paths = [path.join(this.gitDir, "cmd"), path.join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs"), path.join(this.tools, "bin")].join(";");
    return this.procs.sandbox(["run", ...(o.serve ? ["--serve"] : []), "--cwd", o.cwd ?? this.tmp, "--path", paths, ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), "--", ...command]);
  }

  /** Run a command to its end. The sandbox's own failure is tried once more (a slow PC can fail the self-test), then thrown. */
  async run(command: string[], o: RunOptions & CollectOptions): Promise<Done> {
    for (let again = true; ; again = false) {
      const r = await collect(this.start(command, o), o);
      const failure = sandboxFailure(r.code, r.stderr);
      if (!failure) return r;
      if (!again) throw failure;
    }
  }
}
