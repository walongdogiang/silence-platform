// Commands the user runs from a card in an answer (T-394): each in a process of its own, not typed into the chat's shell, so a dev
// server there is not in the way and the exit code is known. The core keeps them, so a page that reloads still sees and stops them.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { killTree } from "../browser/electron.js";
import { redact } from "../store/redact.js";
import { plainTail } from "./plain.js";
import type { Pty, SpawnPty } from "./terminals.js";

/** At once in one chat. */
export const MAX_RUNNING = 4;
/** Kept per chat, the newest. */
export const MAX_RUNS = 20;
/** Characters of output kept per run. */
export const MAX_OUTPUT = 64 * 1024;
/** Lines of output on the card. */
export const TAIL = 3;
/** Lines the AI gets when the user asks it to fix a failed command. */
export const REPORT = 40;
/** A chat that closes, or a quit, waits this long for its commands to end. */
export const STOP_MS = 5000;

/** Part of the system prompt: how to write a command so that it gets a Run button. */
export const COMMANDS_HINT = [
  `When you give the user a command to run themselves, put it in a fenced code block of its own, tagged \`${process.platform === "win32" ? "powershell" : "bash"}\`, on one line, with no prompt sign and no comment: 5ilence shows a Run button on it.`,
  "Two commands to run one after the other are two blocks. It runs in this chat's folder: for another folder, name it in the command (`git -C <path> pull`).",
].join(" ");

export interface Run {
  run_id: string;
  command: string;
  cwd: string;
  /** Epoch ms. */
  started_at: number;
  /** Set once it ended. `stopped`: by the user or because the chat closed, so `code` says nothing. */
  ended?: { code: number; ms: number; stopped?: true };
  /** 5ilence's own command, for an account to verify (T-417): its screen has a link that is the account's, so the AI never gets it. */
  account?: true;
}
export type RunView = Run & { output: string; tail: string[] };

/** A program 5ilence starts itself, instead of a command line. */
export interface OwnProgram {
  run: { file: string; args: string[] };
  env: NodeJS.ProcessEnv;
  /** It is over, however it ended. */
  onEnd: () => void;
}

/** Answer of `terminal.run` (packages/protocol → `TerminalRunResult`). */
export type RunResult =
  | { state: "started"; run: Run }
  | { state: "ask"; ask: "first" | "always"; codes: string[] }
  | { state: "blocked"; codes: string[] }
  | { state: "moved"; cwd: string }
  | { state: "no_folder" | "too_many" };

export type RunEvent = { type: "terminal"; run_id: string; data: string; tail: string[] } | { type: "terminal_exit"; run_id: string; code: number; ms: number; stopped?: true };

interface Live extends Run {
  output: string;
  pty: Pty;
  stopped: boolean;
  over: Promise<void>;
}

/**
 * Program and arguments for one line. PowerShell: `$?` is read right after the line, as `$LASTEXITCODE` still holds the code of an
 * earlier program when a cmdlet fails after it (`pnpm build; Copy-Item missing x`), and one the user's profile ran would count too.
 * With `2>` PowerShell 5.1 also calls a program failed that only wrote to its error output. The error it notes for that one has a name of
 * its own, and only then an exit code of 0 counts as success.
 */
export function commandLine(command: string, platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  if (platform !== "win32") return { file: "bash", args: ["-lc", command] };
  const script = ["$global:LASTEXITCODE = $null", command, "$silenceOk = $?", `if ($silenceOk) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } elseif ($LASTEXITCODE -eq 0 -and "$($Error[0].FullyQualifiedErrorId)" -like 'NativeCommandError*') { exit 0 } else { exit 1 }`].join("\r\n");
  return { file: "powershell.exe", args: ["-NoLogo", "-Command", script] };
}

export class Runs {
  private readonly byChat = new Map<string, Map<string, Live>>();
  /** Chats whose commands are being ended: one started now would be forgotten and run on. */
  private readonly closing = new Set<string>();

  constructor(
    private readonly spawn: SpawnPty,
    private readonly kill: (pid: number) => Promise<void> = killTree,
  ) {}

  /** Null: `MAX_RUNNING` run already. */
  start(sessionId: string, runId: string, command: string, opts: { cwd: string; cols: number; rows: number }, sink: (ev: RunEvent) => void, own?: OwnProgram): Run | null {
    if (this.closing.has(sessionId)) throw new Error("this chat is being closed");
    const runs = this.byChat.get(sessionId) ?? new Map<string, Live>();
    if (runs.has(runId)) throw new Error("this run is known already");
    if ([...runs.values()].filter((r) => !r.ended).length >= MAX_RUNNING) return null;
    const pty = this.spawn({ ...opts, ...(own ? { run: own.run, env: own.env } : { run: commandLine(command) }) });
    let over: () => void = () => undefined;
    const run: Live = { run_id: runId, command, cwd: opts.cwd, started_at: Date.now(), ...(own ? { account: true as const } : {}), output: "", pty, stopped: false, over: new Promise((r) => (over = r)) };
    runs.set(runId, run);
    this.byChat.set(sessionId, runs);
    for (const [id, old] of runs) {
      if (runs.size <= MAX_RUNS) break;
      if (old.ended) runs.delete(id);
    }
    pty.onData((data) => {
      run.output = (run.output + data).slice(-MAX_OUTPUT);
      sink({ type: "terminal", run_id: runId, data, tail: plainTail(run.output, TAIL) });
    });
    pty.onExit((code) => {
      if (run.ended) return;
      const stopped = run.stopped ? { stopped: true as const } : {};
      run.ended = { code, ms: Date.now() - run.started_at, ...stopped };
      sink({ type: "terminal_exit", run_id: runId, code, ms: run.ended.ms, ...stopped });
      over();
      own?.onEnd();
    });
    return view(run);
  }

  /** The program of 5ilence that runs in this chat now. */
  own(sessionId: string): Run | undefined {
    const run = [...(this.byChat.get(sessionId)?.values() ?? [])].find((r) => r.account && !r.ended);
    return run && view(run);
  }

  list(sessionId: string): RunView[] {
    return [...(this.byChat.get(sessionId)?.values() ?? [])].map((r) => ({ ...view(r), output: r.output, tail: plainTail(r.output, TAIL) }));
  }

  /** What the AI is told of a run: the end of its output, secrets masked. */
  report(sessionId: string, runId: string): string {
    const run = this.get(sessionId, runId);
    if (run.account) throw new Error("what this run shows is not for the AI");
    return redact(plainTail(run.output, REPORT).join("\n"));
  }

  write(sessionId: string, runId: string, data: string): void {
    const run = this.get(sessionId, runId);
    if (!run.ended) run.pty.write(data);
  }

  resize(sessionId: string, runId: string, cols: number, rows: number): void {
    const run = this.get(sessionId, runId);
    if (!run.ended) run.pty.resize(cols, rows);
  }

  /** Ends the command and everything it started; `pty.kill` alone left a running `node` for about 35 s (measured). Done when it is over, or after `STOP_MS`. */
  async stop(sessionId: string, runId: string): Promise<void> {
    await this.end(this.get(sessionId, runId));
  }

  /** The chat is closed: its commands end and are forgotten. */
  async close(sessionId: string): Promise<void> {
    const runs = [...(this.byChat.get(sessionId)?.values() ?? [])];
    this.closing.add(sessionId);
    try {
      await Promise.all(runs.map((r) => this.end(r)));
      this.byChat.delete(sessionId);
    } finally {
      this.closing.delete(sessionId);
    }
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.byChat.keys()].map((id) => this.close(id)));
  }

  get running(): number {
    return [...this.byChat.values()].reduce((n, runs) => n + [...runs.values()].filter((r) => !r.ended).length, 0);
  }

  /** Never after its exit: Windows gives the pid to another program. */
  private async end(run: Live): Promise<void> {
    if (run.ended) return;
    run.stopped = true;
    let late: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all([this.kill(run.pty.pid), run.over]), new Promise((r) => (late = setTimeout(r, STOP_MS)))]);
    clearTimeout(late);
  }

  private get(sessionId: string, runId: string): Live {
    const run = this.byChat.get(sessionId)?.get(runId);
    if (!run) throw new Error("no such run");
    return run;
  }
}

const view = ({ run_id, command, cwd, started_at, ended, account }: Live): Run => ({ run_id, command, cwd, started_at, ...(ended ? { ended } : {}), ...(account ? { account } : {}) });

/** Commands the user let run once, per project (its main checkout): `first` of `judgeRun` does not ask for them again. Hashes only, as a command can hold a secret. */
export class KnownCommands {
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly dataDir: string) {}

  async has(project: string, command: string): Promise<boolean> {
    await this.last;
    return (await this.read()).includes(key(project, command));
  }

  add(project: string, command: string): Promise<void> {
    const next = this.last.then(async () => {
      const all = await this.read();
      const k = key(project, command);
      if (all.includes(k)) return;
      await mkdir(this.dataDir, { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify([...all, k].slice(-2000)));
      await rename(tmp, this.file);
    });
    this.last = next.catch(() => undefined);
    return next;
  }

  private get file(): string {
    return path.join(this.dataDir, "run-commands.json");
  }

  /** Missing or broken: nothing is known, so it asks. */
  private async read(): Promise<string[]> {
    try {
      const v: unknown = JSON.parse(await readFile(this.file, "utf8"));
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
}

const key = (project: string, command: string) =>
  createHash("sha256").update(`${process.platform === "win32" ? path.resolve(project).toLowerCase() : path.resolve(project)}\n${command.trim()}`).digest("hex");
