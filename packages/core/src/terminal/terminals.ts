// Studio's terminal pane for core chats (roadmap 2.1b). Claude Code has no terminal RPC (the desktop
// app has its own), so the core runs one shell per chat with node-pty, in the chat's working folder
// (its own worktree when the chat was split off). Output streams as `session.event` `terminal`,
// the same shape the Rust Engine sent, so the renderer is unchanged.
import { createRequire } from "node:module";

export interface Pty {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(cb: (data: string) => void): void;
}

export interface PtyOptions {
  cwd: string;
  cols: number;
  rows: number;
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
  const p = pty.spawn(defaultShell(), [], {
    name: "xterm-256color",
    cwd: opts.cwd,
    cols: opts.cols,
    rows: opts.rows,
    env: process.env as Record<string, string>,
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
  };
};

type NodePty = typeof import("node-pty");
let nodePty: NodePty | undefined;
/** node-pty is CommonJS with a native addon: `require` it from this ES module. */
function loadNodePty(): NodePty {
  if (!nodePty) nodePty = createRequire(import.meta.url)("node-pty") as NodePty;
  return nodePty;
}

export class Terminals {
  private readonly byChat = new Map<string, Pty>();

  constructor(
    private readonly spawn: SpawnPty = nodePtySpawn,
  ) {}

  /**
   * Start (or restart) the chat's terminal. With `ifMissing`, a running terminal is kept (a chat
   * the renderer opens again, T-081). Returns whether a new shell was started.
   */
  start(sessionId: string, opts: PtyOptions, sink: TerminalSink, ifMissing = false): boolean {
    if (ifMissing && this.byChat.has(sessionId)) return false;
    this.stop(sessionId);
    const p = this.spawn(opts);
    this.byChat.set(sessionId, p);
    p.onData((data) => {
      if (this.byChat.get(sessionId) === p) sink(sessionId, data);
    });
    return true;
  }

  write(sessionId: string, data: string): void {
    this.get(sessionId).write(data);
  }

  /** Follow the pane's size so output wraps at its width (T-080). */
  resize(sessionId: string, cols: number, rows: number): void {
    this.get(sessionId).resize(cols, rows);
  }

  private get(sessionId: string): Pty {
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
    p.kill();
  }

  stopAll(): void {
    for (const id of [...this.byChat.keys()]) this.stop(id);
  }
}
