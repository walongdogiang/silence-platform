// Studio's terminal pane for core chats (roadmap 2.1b). Claude Code has no terminal RPC (the desktop
// app has its own), so the core runs one shell per chat with node-pty, in the chat's working folder
// (its own worktree when the chat was split off). Output streams as `session.event` `terminal`,
// the same shape the Rust Engine sent, so the renderer is unchanged.
import { createRequire } from "node:module";
import path from "node:path";

export interface Pty {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(cb: (data: string) => void): void;
  readonly pid: number;
  onExit(cb: (code: number) => void): void;
}

export interface PtyOptions {
  cwd: string;
  cols: number;
  rows: number;
  /** One command instead of a shell (`runs.ts`). */
  run?: { file: string; args: string[] };
  /** Instead of the core's own. */
  env?: NodeJS.ProcessEnv;
}

export type SpawnPty = (opts: PtyOptions) => Pty;

export type TerminalSink = (sessionId: string, data: string) => void;

/** Shell the Engine started: PowerShell on Windows, bash elsewhere. */
export function defaultShell(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "powershell.exe" : "bash";
}

/** Real pty, loaded on first use so the core still starts when the native module is missing. */
export const nodePtySpawn: SpawnPty = (opts) => {
  const pty = loadNodePty();
  const p = pty.spawn(opts.run?.file ?? defaultShell(), opts.run?.args ?? [], {
    name: "xterm-256color",
    cwd: opts.cwd,
    cols: opts.cols,
    rows: opts.rows,
    env: (opts.env ?? process.env) as Record<string, string>,
  });
  return {
    write: (d) => p.write(d),
    resize: (cols, rows) => {
      try {
        p.resize(cols, rows);
      } catch {
        // exited: nothing to resize
      }
    },
    kill: () => {
      try {
        p.kill();
      } catch {
        // already gone
      }
    },
    onData: (cb) => {
      p.onData(cb);
    },
    pid: p.pid,
    onExit: (cb) => {
      p.onExit(({ exitCode }) => cb(exitCode));
    },
  };
};

type NodePty = typeof import("node-pty");
let nodePty: NodePty | undefined;
/** node-pty is CommonJS with a native addon: `require` it from this ES module. */
function loadNodePty(): NodePty {
  if (!nodePty) nodePty = createRequire(import.meta.url)("node-pty") as NodePty;
  return nodePty;
}

/** What `start` did. `stale`: a terminal that ran commands was kept in a folder other than the chat's now (T-229). */
export interface TerminalStart {
  started: boolean;
  stale: boolean;
}

interface Live {
  pty: Pty;
  cwd: string;
  /** The user pressed Enter (or pasted lines) in it: something may be running, so it is never replaced for them. */
  used: boolean;
}

/** Same folder, ignoring a trailing slash and (on Windows) letter case. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

export class Terminals {
  private readonly byChat = new Map<string, Live>();

  constructor(
    private readonly spawn: SpawnPty = nodePtySpawn,
  ) {}

  /**
   * Start (or restart) the chat's terminal. With `ifMissing` (a chat the renderer opens again, T-081;
   * a chat that moved into its worktree, T-229) a running terminal is kept, unless it sits in another
   * folder than `opts.cwd` and nothing was run in it: that one is replaced, so `pnpm test` does not
   * run on the old checkout. One that ran commands stays (a dev server may be running) and comes back
   * as `stale`.
   */
  start(sessionId: string, opts: PtyOptions, sink: TerminalSink, ifMissing = false): TerminalStart {
    const cur = this.byChat.get(sessionId);
    if (ifMissing && cur) {
      if (samePath(cur.cwd, opts.cwd)) return { started: false, stale: false };
      if (cur.used) return { started: false, stale: true };
    }
    this.stop(sessionId);
    const pty = this.spawn(opts);
    const live: Live = { pty, cwd: opts.cwd, used: false };
    this.byChat.set(sessionId, live);
    pty.onData((data) => {
      if (this.byChat.get(sessionId) === live) sink(sessionId, data);
    });
    return { started: true, stale: false };
  }

  write(sessionId: string, data: string): void {
    const live = this.get(sessionId);
    // Keys alone do not run anything; an Enter does. xterm's own replies (cursor reports) have no Enter.
    if (/[\r\n]/.test(data)) live.used = true;
    live.pty.write(data);
  }

  /** Follow the pane's size so output wraps at its width (T-080). */
  resize(sessionId: string, cols: number, rows: number): void {
    this.get(sessionId).pty.resize(cols, rows);
  }

  private get(sessionId: string): Live {
    const p = this.byChat.get(sessionId);
    if (!p) throw new Error("no terminal");
    return p;
  }

  has(sessionId: string): boolean {
    return this.byChat.has(sessionId);
  }

  stop(sessionId: string): void {
    const p = this.byChat.get(sessionId);
    if (!p) return;
    this.byChat.delete(sessionId);
    p.pty.kill();
  }

  stopAll(): void {
    for (const id of [...this.byChat.keys()]) this.stop(id);
  }
}
