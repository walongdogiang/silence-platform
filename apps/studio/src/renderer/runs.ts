// Commands the user runs from a card in an answer (T-394). The state lives here, not in the card: Markdown draws its blocks anew when a
// turn ends or the language changes, and a chat in the background goes on. The core has the runs too, for a page that reloads.
import { createContext } from "react";

export interface RunEnd {
  code: number;
  ms: number;
  stopped?: true;
}
export interface CommandRun {
  run_id: string;
  command: string;
  cwd: string;
  started_at: number;
  ended?: RunEnd;
  output: string;
  tail: string[];
}

/** What a card shows. `idle`: nothing but the command. */
export type CardState =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "ask"; ask: "first" | "always"; codes: string[] }
  | { kind: "blocked"; codes: string[] }
  | { kind: "note"; note: "moved" | "no_folder" | "too_many" | "other_account" | "failed"; detail?: string }
  | { kind: "run"; run: CommandRun };

type Answer =
  | { state: "started"; run: Omit<CommandRun, "output" | "tail"> }
  | { state: "ask"; ask: "first" | "always"; codes: string[] }
  | { state: "blocked"; codes: string[] }
  | { state: "moved"; cwd: string }
  | { state: "no_folder" | "too_many" | "other_account" };

export type Rpc = (method: string, params: unknown) => Promise<unknown>;

const IDLE: CardState = { kind: "idle" };
/** As much as the core keeps. */
const MAX_OUTPUT = 64 * 1024;
const MAX_RUNS = 20;
/** Between a card and its runs in a run id. */
const AT = "~";

/** A card: its chat, and the place of its block (`<turn>:<offset>`), so the same command in two answers is two cards. */
export interface CardId {
  chat: string;
  block: string;
}

/** One per chat: its error cards are about the same account. */
export const verifyCard = (chat: string): CardId => ({ chat, block: "verify" });

/** Whether the AI answers again, as the core found out by asking it. `bad`: `why` as in `accounts.verify_check`. */
export type VerifyState = { kind: "checking" } | { kind: "ok" } | { kind: "bad"; why: "verify" | "login" | "quota" | "failed"; detail?: string };

export class CommandRuns {
  private readonly checks = new Map<string, VerifyState>();
  /** The AI whose account the terminal of a chat is for. */
  private readonly verifying = new Map<string, string>();
  private readonly cards = new Map<string, CardState>();
  private readonly byChat = new Map<string, Map<string, CommandRun>>();
  private readonly lists = new Map<string, CommandRun[]>();
  private readonly loaded = new Set<string>();
  private readonly seen = new Set<() => void>();

  constructor(
    private readonly rpc: Rpc,
    private readonly now = Date.now,
  ) {}

  readonly subscribe = (cb: () => void): (() => void) => {
    this.seen.add(cb);
    return () => this.seen.delete(cb);
  };

  /** The same object until it changes, as `useSyncExternalStore` wants. */
  card({ chat, block }: CardId): CardState {
    return this.cards.get(`${chat} ${block}`) ?? IDLE;
  }

  /** The runs of a chat, oldest first. */
  list(chat: string): CommandRun[] {
    return this.lists.get(chat) ?? NONE;
  }

  /** `confirmed`: the reasons the user read on the card. */
  async run(id: CardId, command: string, cwd: string | undefined, confirmed?: string[]): Promise<void> {
    await this.start(id, "terminal.run", { command, ...(cwd ? { cwd } : {}), ...(confirmed ? { confirmed } : {}) });
  }

  /** `agy` itself, where the user verifies the account of an error card (T-417). The run to show. */
  async verify(chat: string, cli: string, account: object): Promise<string | undefined> {
    const id = verifyCard(chat);
    this.verifying.set(chat, cli);
    // What comes of this click is what the card has to say now.
    this.checks.delete(chat);
    await this.start(id, "accounts.verify", { cli, account });
    const s = this.card(id);
    return s.kind === "run" ? s.run.run_id : undefined;
  }

  /** What the check of this chat's card said; missing: none since the last error. */
  checked(chat: string): VerifyState | undefined {
    return this.checks.get(chat);
  }

  /** Asks the AI itself (T-417): on Check, and by itself once the terminal of Verify closes. The last one asked counts: an earlier one may be from before the user was done. */
  async check(chat: string, cli: string): Promise<void> {
    const mine: VerifyState = { kind: "checking" };
    const tell = (s: VerifyState) => {
      this.checks.set(chat, s);
      this.tell();
    };
    tell(mine);
    const said = await this.rpc("accounts.verify_check", { cli }).then(
      (a): VerifyState => {
        const r = a as { state: "ok" } | { state: "refused"; why: "verify" | "login" | "quota" | "failed"; detail?: string };
        return r.state === "ok" ? { kind: "ok" } : { kind: "bad", why: r.why, ...(r.detail ? { detail: r.detail } : {}) };
      },
      (e: unknown): VerifyState => ({ kind: "bad", why: "failed", detail: e instanceof Error ? e.message : String(e) }),
    );
    if (this.checks.get(chat) === mine) tell(said);
  }

  private async checkAfter(chat: string, run_id: string): Promise<void> {
    // From before the page reloaded: the core knows what it ran, which is the AI's own command.
    if (!this.verifying.has(chat)) await this.load(chat);
    const cli = this.verifying.get(chat) ?? this.byChat.get(chat)?.get(run_id)?.command;
    if (cli) await this.check(chat, cli);
  }

  /** A turn failed: what an earlier check found is not about that. */
  failed(chat: string): void {
    const id = verifyCard(chat);
    if (this.card(id).kind === "note") this.set(id, IDLE);
    if (this.checks.delete(chat)) this.tell();
  }

  private async start(id: CardId, method: string, params: object): Promise<void> {
    const was = this.card(id);
    if (was.kind === "starting" || (was.kind === "run" && !was.run.ended)) return;
    this.set(id, { kind: "starting" });
    const run_id = `${id.block}${AT}${this.now()}`;
    try {
      const a = (await this.rpc(method, { session_id: id.chat, run_id, ...params })) as Answer;
      if (a.state === "started") {
        // Its first output can come before the answer.
        const early = this.byChat.get(id.chat)?.get(run_id);
        this.put(id.chat, { output: "", tail: [], ...early, ...a.run, ...(early?.ended ? { ended: early.ended } : {}) });
      } else if (a.state === "ask") this.set(id, { kind: "ask", ask: a.ask, codes: a.codes });
      else if (a.state === "blocked") this.set(id, { kind: "blocked", codes: a.codes });
      else this.set(id, { kind: "note", note: a.state, ...(a.state === "moved" ? { detail: a.cwd } : {}) });
    } catch (e) {
      this.set(id, { kind: "note", note: "failed", detail: e instanceof Error ? e.message : String(e) });
    }
  }

  cancel(id: CardId): void {
    this.set(id, IDLE);
  }

  async stop(id: CardId): Promise<void> {
    const s = this.card(id);
    if (s.kind === "run" && !s.run.ended) await this.rpc("terminal.run_stop", { session_id: id.chat, run_id: s.run.run_id }).catch(() => undefined);
  }

  output(chat: string, run_id: string, data: string, tail: string[] = []): void {
    const was = this.byChat.get(chat)?.get(run_id) ?? { run_id, command: "", cwd: "", started_at: this.now(), output: "", tail: [] };
    this.put(chat, { ...was, output: (was.output + data).slice(-MAX_OUTPUT), tail });
  }

  exit(chat: string, run_id: string, ended: RunEnd): void {
    const was = this.byChat.get(chat)?.get(run_id) ?? { run_id, command: "", cwd: "", started_at: this.now(), output: "", tail: [] };
    this.put(chat, { ...was, ended });
    // Stopped: the chat is going away, as the card itself has no Stop.
    if (run_id.startsWith(`${verifyCard(chat).block}${AT}`) && !ended.stopped) void this.checkAfter(chat, run_id);
  }

  /** What the core has for a chat that is opened: runs from before the page loaded. */
  async load(chat: string): Promise<void> {
    if (this.loaded.has(chat)) return;
    this.loaded.add(chat);
    const { runs } = (await this.rpc("terminal.runs", { session_id: chat }).catch(() => ({ runs: [] }))) as { runs?: CommandRun[] };
    for (const r of runs ?? []) if (!this.byChat.get(chat)?.get(r.run_id)?.command) this.put(chat, r);
  }

  /** The core went away, and what it ran with it. The next one knows none of these. */
  coreGone(): void {
    this.loaded.clear();
    this.checks.clear();
    for (const [chat, runs] of this.byChat) for (const r of [...runs.values()]) if (!r.ended) this.put(chat, { ...r, ended: { code: -1, ms: this.now() - r.started_at, stopped: true } });
    for (const [k, s] of this.cards) if (s.kind === "starting") this.cards.set(k, IDLE);
    this.tell();
  }

  /** The chat is deleted. */
  drop(chat: string): void {
    this.byChat.delete(chat);
    this.lists.delete(chat);
    this.loaded.delete(chat);
    this.checks.delete(chat);
    this.verifying.delete(chat);
    for (const k of [...this.cards.keys()]) if (k.startsWith(`${chat} `)) this.cards.delete(k);
    this.tell();
  }

  private put(chat: string, run: CommandRun): void {
    const runs = this.byChat.get(chat) ?? new Map<string, CommandRun>();
    this.byChat.set(chat, runs.set(run.run_id, run));
    for (const [id, old] of runs) {
      if (runs.size <= MAX_RUNS) break;
      if (old.ended && id !== run.run_id) runs.delete(id);
    }
    this.lists.set(chat, [...runs.values()].filter((r) => r.command));
    const block = run.run_id.slice(0, run.run_id.lastIndexOf(AT));
    const shown = this.cards.get(`${chat} ${block}`);
    // An older run of the card may still say something.
    if (run.command && !(shown?.kind === "run" && madeAt(shown.run) > madeAt(run))) this.cards.set(`${chat} ${block}`, { kind: "run", run });
    this.tell();
  }

  private set({ chat, block }: CardId, s: CardState): void {
    this.cards.set(`${chat} ${block}`, s);
    this.tell();
  }

  private tell(): void {
    for (const cb of this.seen) cb();
  }
}

const NONE: CommandRun[] = [];
const madeAt = (r: CommandRun) => Number(r.run_id.slice(r.run_id.lastIndexOf(AT) + 1));

/** What the cards need of the app; missing: a command can only be copied. */
export interface CommandActions {
  runs: CommandRuns;
  /** Folder of the open chat. */
  folder?: string;
  onShow: (run_id: string) => void;
  /** Puts the failed command into the input box, for the user to send. */
  onFix: (run: CommandRun) => void;
  /** Opens Settings → Accounts on a sign-in to this account of `cli` (T-421). */
  onSignIn: (cli: string, email?: string) => void;
}
export const CommandContext = createContext<CommandActions | null>(null);

/** The message of "Ask the AI to fix it". `output` null: the core that ran it is gone, and with it the text with secrets masked. The fence is longer than any in the output, so nothing in there ends it. */
export function fixMessage(run: Pick<CommandRun, "command" | "ended">, output: string | null): string {
  const head = [`This command failed (exit code ${run.ended?.code ?? "unknown"}). Find out why and fix it:`, "", `\`${run.command}\``, ""];
  if (output === null) return [...head, "Its output was not kept."].join("\n");
  const fence = "`".repeat(Math.max(3, ...[...output.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [...head, "Its output:", `${fence}text`, output || "(none)", fence].join("\n");
}
