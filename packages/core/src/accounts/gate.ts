// Per-CLI gate for an account switch (T-227): while closed, every new call into the CLI's backend waits;
// `drain` waits until no call is half-way and every process the backend spawned has exited. A switch
// swaps the login file only then, so no CLI process can write an old token over the new one.
import type { Backend, BackendModel, HistoryItem, OneShotResult, SessionHandle } from "../backends/types.js";
import type { RpcProcess } from "../backends/shared/jsonRpc.js";
import { killTree } from "../browser/electron.js";
import type { VerifyMarks } from "./verify.js";

export interface GateTimings {
  /** How long `drain` waits for processes to end on their own before killing their tree. */
  graceMs: number;
  /** Extra wait after the last exit (Windows releases file handles a little later). */
  settleMs: number;
}

const DEFAULT_TIMINGS: GateTimings = { graceMs: 3000, settleMs: 300 };

export class CliGate {
  private closedUntil: Promise<void> | null = null;
  private release: (() => void) | null = null;
  private inflight = 0;
  private readonly live = new Map<RpcProcess, number | undefined>();
  /** Processes whose root (`cmd.exe` on Windows) has exited: its pid may be reused, never kill it. */
  private readonly exited = new Set<RpcProcess>();
  private changed: Array<() => void> = [];

  constructor(
    private readonly timings: GateTimings = DEFAULT_TIMINGS,
    private readonly kill: (pid: number) => Promise<void> = killTree,
  ) {}

  get isClosed(): boolean {
    return this.closedUntil !== null;
  }

  /** Processes still running (for tests and `drain`). */
  get running(): number {
    return this.live.size;
  }

  /**
   * Record each process `fn` spawns until it is gone. A real child process counts until `close` (all
   * its pipes shut): on Windows `codex.cmd` runs as `cmd.exe` → node → `codex.exe`, and `exit` fires
   * when `cmd.exe` ends while the others may still run. Its `kill()` becomes "wait `killAfterMs` for the
   * tree to end on its own (stdin is already closed), then kill the tree while `cmd.exe` still holds it":
   * killing `cmd.exe` alone would leave the others running with the old token.
   */
  wrapSpawn<A extends unknown[], P extends RpcProcess>(fn: (...a: A) => P, killAfterMs = 1500): (...a: A) => P {
    return (...a: A) => {
      const p = fn(...a);
      const pid = (p as { pid?: number }).pid;
      this.live.set(p, pid);
      let gone = false;
      let rootExited = false;
      const done = () => {
        gone = true;
        this.exited.delete(p);
        if (this.live.delete(p)) this.notify();
      };
      const child = "stdio" in (p as object);
      if (child)
        p.on("exit", () => {
          rootExited = true;
          if (!gone) this.exited.add(p);
        });
      p.on((child ? "close" : "exit") as "exit", done);
      p.on("error", done);
      if (child && process.platform === "win32" && pid) {
        const kill = this.kill;
        (p as { kill: () => unknown }).kill = () => {
          setTimeout(() => {
            if (!gone && !rootExited) void kill(pid).catch(() => undefined);
          }, killAfterMs).unref?.();
          return true;
        };
      }
      return p;
    };
  }

  /** Run `fn` once the gate is open; counted until it settles so `drain` waits for it. */
  async through<T>(fn: () => Promise<T>): Promise<T> {
    while (this.closedUntil) await this.closedUntil;
    this.inflight++;
    try {
      return await fn();
    } finally {
      this.inflight--;
      this.notify();
    }
  }

  close(): void {
    if (this.closedUntil) return;
    this.closedUntil = new Promise<void>((r) => (this.release = r));
  }

  open(): void {
    const r = this.release;
    this.closedUntil = null;
    this.release = null;
    r?.();
  }

  private notify(): void {
    const c = this.changed;
    this.changed = [];
    for (const f of c) f();
  }

  private idle(): boolean {
    return this.inflight === 0 && this.live.size === 0;
  }

  private until(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.idle()) return resolve(true);
      const timer = setTimeout(() => resolve(this.idle()), ms);
      const check = () => {
        if (this.idle()) {
          clearTimeout(timer);
          resolve(true);
        } else this.changed.push(check);
      };
      this.changed.push(check);
    });
  }

  /** Wait until no call is half-way (processes may still run), at most `graceMs`. */
  async calls(): Promise<void> {
    const until = Date.now() + this.timings.graceMs;
    while (this.inflight > 0 && Date.now() < until) {
      await new Promise<void>((r) => {
        const t = setTimeout(r, Math.max(1, until - Date.now()));
        this.changed.push(() => {
          clearTimeout(t);
          r();
        });
      });
    }
  }

  /**
   * Wait for every call and process to finish; processes still alive after `graceMs` get their whole
   * tree killed (`codex.cmd` runs through a shell on Windows: `kill()` stops only `cmd.exe`).
   * Throws when something is still running after that.
   */
  async drain(): Promise<void> {
    if (!(await this.until(this.timings.graceMs))) {
      for (const [p, pid] of this.live) if (pid && !this.exited.has(p)) await this.kill(pid).catch(() => undefined);
      if (!(await this.until(this.timings.graceMs))) throw new Error(`${this.live.size + this.inflight} CLI process(es) did not stop`);
    }
    if (this.timings.settleMs) await new Promise((r) => setTimeout(r, this.timings.settleMs));
  }
}

/** The same backend, each entry point passing through `gate`; `marks` hears which of them meet an account to verify (T-417). */
export function gatedBackend(b: Backend, gate: CliGate, marks?: VerifyMarks): Backend {
  const cli = b.info.id;
  // Inside the gate: a call that waited for an account switch runs on the new account.
  const through = <T>(fn: () => Promise<T>) => gate.through<T>(() => (marks ? marks.call(cli, fn) : fn()));
  const out: Backend = {
    ...(b.fallbackModels ? { fallbackModels: b.fallbackModels } : {}),
    info: b.info,
    start: (opts, hooks) => gate.through<SessionHandle>(() => (marks ? marks.start(cli, b, opts, hooks) : b.start(opts, hooks))),
  };
  if (b.oneShot) out.oneShot = (o) => through<OneShotResult>(() => b.oneShot!(o));
  if (b.history) out.history = (id: string, cwd: string) => through<HistoryItem[]>(() => b.history!(id, cwd));
  if (b.usage) out.usage = () => gate.through(() => b.usage!());
  // These start no process.
  if (b.catalog) out.catalog = (models) => b.catalog!(models);
  if (b.installed) out.installed = () => b.installed!();
  if (b.listModels) out.listModels = (account) => through<BackendModel[]>(() => b.listModels!(account));
  return out;
}
