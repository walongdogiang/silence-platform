// Accounts the provider wants verified before their AI may answer (T-417, docs/adapters/agy-acp.md): the mark on such an AI, and the
// terminal in which the user does it. In memory only: after a restart the next turn finds out again.
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type AiAccount, type Backend, type BackendHooks, type SessionHandle, type StartOptions, VerifyNeeded } from "../backends/types.js";
import { AGY_FILE_LOGIN } from "../backends/agy/account.js";
import type { PtyOptions } from "../terminal/terminals.js";
import { SHARED_WHO_MS } from "./slots.js";

interface Mark {
  account: AiAccount;
  /** Its place among the starts and marks of the AI, and when it was set. */
  n: number;
  at: number;
  /** The user opened the terminal for it. */
  opened?: true;
}

export interface VerifyHost {
  /** A mark came or went. */
  changed(cli: string): void;
  /** A new mark: the user may have to be told. `waits`: this very mark is still there, and they did nothing about it yet. */
  marked(cli: string, waits: () => boolean): void;
  /** Who the terminal is signed in as; missing: nobody can say. */
  who?(cli: string): Promise<{ email?: string }>;
  now?(): number;
}

export class VerifyMarks {
  private readonly marks = new Map<string, Mark>();
  /** Counts starts and changes: what a process says is of the login it read when it started. */
  private n = 0;
  private readonly cleared = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly o: VerifyHost) {
    this.now = o.now ?? Date.now;
  }

  get(cli: string): AiAccount | undefined {
    return this.marks.get(cli)?.account;
  }

  /**
   * The user opened the terminal for the mark. The answer is to be called when that terminal closes: the account may be verified now, but it
   * says nothing about a mark that came since, maybe of another account.
   */
  opened(cli: string): () => void {
    const m = this.marks.get(cli);
    if (!m) return () => undefined;
    m.opened = true;
    return () => {
      if (this.marks.get(cli) === m) this.clear(cli);
    };
  }

  /** The account may be another one now, or a verified one: processes from before say nothing about it any more. */
  clear(cli: string): void {
    this.cleared.set(cli, ++this.n);
    if (this.marks.delete(cli)) this.o.changed(cli);
  }

  /** The user may have signed in to another account in the terminal. What was asked before the mark is not taken for that. */
  async look(cli: string): Promise<void> {
    const m = this.marks.get(cli);
    if (!m || m.account.saved || !m.account.email || !this.o.who || this.now() - m.at <= SHARED_WHO_MS) return;
    const { email } = await this.o.who(cli).catch((): { email?: string } => ({}));
    if (email && email.toLowerCase() !== m.account.email.toLowerCase() && this.marks.get(cli) === m) this.clear(cli);
  }

  /** `b.start` of `cli`, watched. */
  async start(cli: string, b: Backend, opts: StartOptions, hooks: BackendHooks): Promise<SessionHandle> {
    const n = ++this.n;
    return this.seen(cli, n, () =>
      b.start(opts, {
        ...hooks,
        emit: (ev) => {
          hooks.emit(ev);
          if (ev.type === "error" && ev.code === "verify_required") this.mark(cli, n, ev.account ?? {});
          else if (ev.type === "turn.end" && ev.stop === "completed" && n > (this.marks.get(cli)?.n ?? Infinity)) this.clear(cli);
        },
      }),
    );
  }

  /** Any other call that starts a process of `cli`. */
  call<T>(cli: string, fn: () => Promise<T>): Promise<T> {
    return this.seen(cli, ++this.n, fn);
  }

  private async seen<T>(cli: string, n: number, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof VerifyNeeded) this.mark(cli, n, e.account);
      throw e;
    }
  }

  private mark(cli: string, n: number, account: AiAccount): void {
    if (n < (this.cleared.get(cli) ?? 0) || this.marks.has(cli)) return;
    const m: Mark = { account, n: ++this.n, at: this.now() };
    this.marks.set(cli, m);
    this.o.changed(cli);
    this.o.marked(cli, () => this.marks.get(cli) === m && !m.opened);
  }
}

/**
 * agy itself, which shows the link: a fixed command in a new empty folder, as agy runs what a repository's config says (T-326). On the
 * login of the terminal, never on a saved one.
 */
export function verifyTerminal(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Required<Pick<PtyOptions, "cwd" | "run" | "env">> & { done: () => Promise<void> } {
  const cwd = mkdtempSync(path.join(tmpdir(), "silence-agy-verify-"));
  const { [AGY_FILE_LOGIN]: _off, ...rest } = env;
  return {
    cwd,
    env: rest,
    run: platform === "win32" ? { file: "powershell.exe", args: ["-NoLogo", "-NoProfile", "-Command", "agy"] } : { file: "bash", args: ["--noprofile", "--norc", "-c", "agy"] },
    // The last program in it may still be on its way out.
    done: () => rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => undefined),
  };
}
