// Accounts the provider wants verified before their AI may answer (T-417, docs/adapters/agy-acp.md): the mark on such an AI, and the
// terminal in which the user does it. In memory only: after a restart the next turn finds out again.
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type AiAccount, type Backend, type BackendHooks, type SessionHandle, type StartOptions, VerifyNeeded } from "../backends/types.js";
import { AGY_FILE_LOGIN } from "../backends/agy/account.js";
import type { PtyOptions } from "../terminal/terminals.js";

interface Mark {
  account: AiAccount;
  /** The start of the process that met it, and when it was set, both counted by `VerifyMarks.n`. */
  from: number;
  n: number;
  /** The user is at it already. */
  tried?: true;
}

export interface VerifyHost {
  /** A mark came, went or is of another account now. */
  changed(cli: string): void;
  /** A new mark, or one of another account: every process open now has a login that is refused. `waits`: this very mark is still there, and the user did nothing about it yet. */
  marked(cli: string, waits: () => boolean): void;
}

const same = (a: AiAccount, b: AiAccount) => a.saved === b.saved && (!a.email || !b.email || a.email.toLowerCase() === b.email.toLowerCase());

/** Only the AI itself says that an account is fine: a turn that worked, or the check. What the terminal shows is no proof. */
export class VerifyMarks {
  private readonly marks = new Map<string, Mark>();
  /** Counts starts and changes: what a process says is of the login it read when it started. */
  private n = 0;
  private readonly cleared = new Map<string, number>();
  private readonly attended = new Map<string, Set<object>>();

  constructor(private readonly o: VerifyHost) {}

  get(cli: string): AiAccount | undefined {
    return this.marks.get(cli)?.account;
  }

  /** The user has the terminal open, or waits for a check, until the answer is called: they need not be told of a mark that is there or comes meanwhile. */
  attend(cli: string): () => void {
    const m = this.marks.get(cli);
    if (m) m.tried = true;
    const me = {};
    const here = this.attended.get(cli) ?? new Set<object>();
    this.attended.set(cli, here.add(me));
    return () => void here.delete(me);
  }

  /**
   * The account answers, or another one is in use: processes from before `since` say nothing about it any more. The one whose turn worked
   * stays open and may be refused later, so it is not among them.
   */
  clear(cli: string, since = ++this.n): void {
    this.cleared.set(cli, since);
    if (this.marks.delete(cli)) this.o.changed(cli);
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
          else if (ev.type === "turn.end" && ev.stop === "completed" && n > (this.marks.get(cli)?.n ?? Infinity)) this.clear(cli, n);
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

  /** The process that started last knows the login of now, whichever of them speaks last. */
  private mark(cli: string, from: number, account: AiAccount): void {
    const was = this.marks.get(cli);
    if (from < (this.cleared.get(cli) ?? 0) || (was && from < was.from)) return;
    if (was && same(was.account, account)) {
      // Refused again: only a process from after this one can say that it is over.
      if (from > was.n) was.n = ++this.n;
      was.from = from;
      return;
    }
    const m: Mark = { account, from, n: ++this.n, ...(this.attended.get(cli)?.size ? { tried: true as const } : {}) };
    this.marks.set(cli, m);
    this.o.changed(cli);
    this.o.marked(cli, () => this.marks.get(cli) === m && !m.tried);
  }
}

/** One at a time. Who asks while one runs gets its answer if that is `ok`; if not, one more is asked: things may have changed since the first began. */
export function oneCheck(run: () => Promise<VerifyCheck>): () => Promise<VerifyCheck> {
  let now: Promise<VerifyCheck> | undefined;
  let next: Promise<VerifyCheck> | undefined;
  const check = (): Promise<VerifyCheck> => {
    if (!now) return (now = run().finally(() => (now = undefined)));
    return (next ??= now.then((r) => {
      next = undefined;
      return r.state === "ok" ? r : check();
    }));
  };
  return check;
}

/** What `accounts.verify_check` says; `why` of a failure as `SessionManager.askOnce` names it. */
export type VerifyCheck = { state: "ok" } | { state: "refused"; why: "verify" | "login" | "quota" | "failed"; detail?: string };

/** Google may let agy open a session and refuse its first question, so only an answer counts. */
export const CHECK = { system: "Answer with one word.", prompt: "Reply with: ok", timeoutMs: 90_000 };

export async function checkAnswers(ask: () => Promise<unknown>): Promise<VerifyCheck> {
  try {
    await ask();
    return { state: "ok" };
  } catch (e) {
    const why = (e as { data?: { code?: unknown } }).data?.code;
    if (why === "verify" || why === "login" || why === "quota") return { state: "refused", why };
    return { state: "refused", why: "failed", detail: e instanceof Error ? e.message : String(e) };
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
