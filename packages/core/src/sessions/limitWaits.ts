// Chats that stopped because their AI ran out of quota (T-415.1): when each goes on by itself, and why one does not. Kept on the
// disk, so that a chat also goes on after a restart. How a message goes out is in `manager.ts`; which AI is out is kept here too.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BackendEvent, UsageGroup } from "../backends/types.js";
import { QUOTA_HOLD_MS } from "../review/auto.js";
import { whyFailed } from "./common.js";
import { LimitTable, UsageReads } from "./limitTable.js";
import type { Session } from "./manager.js";

/** After the reset: the provider's clock and this one differ. */
const MARGIN_MS = 90_000;
/** A reset further away than this, or a start of 5ilence this much too late: the folder has changed too much to go on unasked. */
export const FAR_MS = 24 * 3600_000;
/** By the clock on the wall, a minute at a time: the PC may sleep. */
const LOOK_MS = 60_000;
/** Times in a row a chat goes on by itself and stops at the limit again; and those in which the AI did nothing at all. */
export const MAX_TRIES = 5;
export const MAX_EMPTY = 2;
const SAY = "Continue where you stopped.";
const SAY_MAX = 200;

/**
 * Why a chat waits for the user: the AI did not say when its limit resets · that is too far away · the chat is in Bypass · it stopped at
 * the limit too often · its message had pictures and no AI got it · the user said so · the AI runs on another account now · it could not
 * be opened (`why`).
 */
export type LimitOff = "unknown" | "far" | "bypass" | "tries" | "pictures" | "cancelled" | "account" | "failed";

/** Model and effort of the chat, as in `TurnPick`. */
type Choice = { model?: string; effort?: string };

export interface LimitWait {
  /** The turn that stopped: a newer one makes this worthless. */
  turn: number;
  cli: string;
  pick?: Choice;
  /** Order among the chats that wait for one AI. */
  since: number;
  resets_at?: number;
  at?: number;
  tries: number;
  empty: number;
  off?: LimitOff;
  why?: string;
  /** The AI the user picked meanwhile, without sending anything. */
  next?: string;
  /** The AI that was to go on and could not start. Studio still shows it, and says so again with every look at the chat: that picks nothing. */
  tried?: string;
  /** Its message is on its way: on the disk before the chat is opened, gone once the message is in the chat. */
  sending?: true;
}

/** What a client sees. `at`: it goes on by itself then. */
export type ShownLimitWait = { cli: string; resets_at?: number; at?: number; off?: LimitOff; why?: string };

export interface LimitClock {
  now(): number;
  /** Gives what cancels it. */
  after(ms: number, fn: () => void): () => void;
}
const CLOCK: LimitClock = {
  now: () => Date.now(),
  after: (ms, fn) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return () => clearTimeout(t);
  },
};

/** `later`: something else goes on, or there is no slot. `over`: the chat went on or is gone. */
export type LimitSent = "sent" | "later" | "over" | "bypass";

export interface LimitHost {
  dataDir: string;
  clock?: LimitClock;
  /** Tests: instead of `MARGIN_MS`. */
  marginMs?: number;
  /** Sends `say` in the chat, which it may have to open. `still` is asked right before, with no wait in between. */
  send(chat: string, w: Readonly<LimitWait>, say: string, still: () => boolean): Promise<LimitSent>;
  /** Tell the clients of the chat. */
  tell(chat: string, w: ShownLimitWait | null): void;
  /** Asks an AI how much it has left; undefined: it cannot be asked. */
  usage?(cli: string): Promise<UsageGroup[]> | undefined;
}

export interface TurnOver {
  /** It stopped at the limit, and nobody pressed Stop. */
  quota: boolean;
  turn: number;
  cli: string;
  pick?: Choice;
  /** Another AI, picked while the turn ran. */
  next?: string;
  bypass: boolean;
  /** Its message never reached the AI, and had pictures. */
  pictures: boolean;
  /** This was a turn 5ilence started here. */
  auto: boolean;
  /** It ended with an error. */
  failed?: boolean;
}

/** What a chat that stopped at its limit goes on with; `next`: the user picked another AI while the turn ran. */
export function goesOnWith(s: Pick<Session, "defaults" | "shownBefore" | "askedPick" | "backend" | "pick">, cli: string): Pick<TurnOver, "pick" | "next"> {
  const [now, before] = [s.defaults, s.shownBefore];
  if (now?.cli === cli && now.pick && now.pick !== before?.pick) return { pick: now.pick };
  return { pick: s.askedPick ?? (cli === s.backend ? s.pick : {}), ...(now?.cli && now.cli !== cli && now.cli !== before?.cli ? { next: now.cli } : {}) };
}

type Stored = { auto: boolean; say: string; waits: Record<string, LimitWait> };

export class LimitWaits {
  private auto = true;
  private say = SAY;
  private readonly waits = new Map<string, LimitWait>();
  /** Calls on their way that may start a turn in the chat or cut it: it does not go on by itself meanwhile. */
  private readonly busy = new Map<string, number>();
  /** AIs that are out → until when, a guess where the AI does not say (T-133). */
  private readonly out = new Map<string, number>();
  /** When the limit of an AI resets, only as the AI said it. */
  private readonly resets = new Map<string, number>();
  /** AI → the chat that went on first and has no answer yet: the others wait for it. */
  private readonly first = new Map<string, string>();
  /** AIs that answered since their reset. */
  private readonly open = new Set<string>();
  /** Chats whose AI did something in the turn that runs. */
  private readonly worked = new Set<string>();
  /** The last wait of a chat that a newer message ended: back when the AI of that message could not even start. */
  private readonly before = new Map<string, LimitWait>();
  readonly table: LimitTable;
  private readonly usage: UsageReads;
  private readonly streak = new Map<string, { tries: number; empty: number }>();
  private readonly clock: LimitClock;
  private readonly margin: number;
  private readonly file: string;
  private writing: Promise<void> = Promise.resolve();
  private cancel: (() => void) | undefined;
  private started = false;
  private stopped = false;

  constructor(private readonly o: LimitHost) {
    this.clock = o.clock ?? CLOCK;
    this.margin = o.marginMs ?? MARGIN_MS;
    this.file = path.join(o.dataDir, "limit-waits.json");
    const now = () => this.clock.now();
    this.table = new LimitTable(o.dataDir, now);
    this.usage = new UsageReads(this.table, {
      read: (cli) => (this.stopped ? undefined : o.usage?.(cli)),
      now,
      out: (cli, resetsAt, since) => this.note(cli, { type: "quota", status: "exhausted", resetsAt }, undefined, since),
      back: (cli) => this.back(cli),
    });
    this.load();
  }

  private load(): void {
    try {
      const v = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Stored> | null;
      this.auto = v?.auto !== false;
      if (typeof v?.say === "string" && v.say.trim()) this.say = v.say;
      for (const [chat, w] of Object.entries(v?.waits ?? {})) {
        if (typeof w?.cli === "string" && typeof w.turn === "number" && typeof w.since === "number") this.waits.set(chat, { ...w, tries: w.tries || 0, empty: w.empty || 0 });
      }
    } catch {
      /* none yet, or broken: the chats keep their button through a message */
    }
    // It died on the way: `send` sees by the last turn of the chat whether the message is in it.
    for (const w of this.waits.values()) delete w.sending;
  }

  private save(): Promise<void> {
    const text = JSON.stringify({ auto: this.auto, say: this.say, waits: Object.fromEntries(this.waits) } satisfies Stored);
    const run = this.writing
      .catch(() => undefined)
      .then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        await writeFile(`${this.file}.tmp`, text, "utf8");
        await rename(`${this.file}.tmp`, this.file);
      });
    this.writing = run;
    run.catch((e: unknown) => console.warn(`[core] limit-waits.json: ${whyFailed(e)}`));
    return run;
  }

  /** Everything written so far is on the disk. */
  settle(): Promise<void> {
    return Promise.all([this.writing.catch(() => undefined), this.table.settle()]).then(() => undefined);
  }

  /** From now on chats go on by themselves: the core is up. */
  start(): void {
    this.started = true;
    // 5ilence may have ended before the AI said until when.
    for (const w of this.waits.values()) if (w.off === "unknown") this.usage.ranOut(w.cli, w.pick?.model);
    this.look();
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
  }

  // ---- which AI is out ----

  /** A report of an AI's limit, of any chat or side run. `since`: only what is known since then, asked again. */
  note(cli: string, ev: Extract<BackendEvent, { type: "quota" }>, model?: string, since?: number): void {
    const now = this.clock.now();
    this.table.report(cli, ev, since);
    if (ev.status === "exhausted") {
      const known = typeof ev.resetsAt === "number" && ev.resetsAt > now ? ev.resetsAt : undefined;
      this.out.set(cli, known ?? now + QUOTA_HOLD_MS);
      this.open.delete(cli);
      if (known === undefined) return this.usage.ranOut(cli, model);
      this.resets.set(cli, known);
      // Codex may say it only after the turn is over.
      for (const [chat, w] of this.waits) if (w.cli === cli && w.off === "unknown") this.plan(chat, w, known);
    } else if (ev.status === "ok") this.free(cli);
  }

  /** It has quota: a turn that began at `since` ended well, or it said so when asked. */
  back(cli: string, since?: number): void {
    this.table.worked(cli, since);
    this.free(cli);
  }

  /** For somebody who looks at the numbers: an AI that can be asked is, when its number is old. */
  fresh(clis: Iterable<string>): void {
    this.usage.look(clis);
  }

  private free(cli: string): void {
    this.out.delete(cli);
    this.resets.delete(cli);
  }

  /** It runs on another account: what was known is about the old one, and its chats go on when the user says so. */
  account(cli: string): void {
    this.table.forget(cli);
    this.usage.switched(cli);
    this.free(cli);
    this.open.delete(cli);
    this.each((w) => w.cli === cli, "account");
  }

  until(cli: string): number | undefined {
    return this.out.get(cli);
  }

  isOut(cli: string): boolean {
    const until = this.out.get(cli);
    if (until !== undefined && until <= this.clock.now()) this.out.delete(cli);
    return this.out.has(cli);
  }

  // ---- the chats ----

  /** The AI said or did something of its own, not only that it is out. */
  answered(chat: string): void {
    if (this.worked.has(chat)) return;
    this.worked.add(chat);
    for (const [cli, c] of this.first) {
      if (c !== chat) continue;
      this.first.delete(cli);
      this.open.add(cli);
      this.look();
    }
  }

  ended(chat: string, t: TurnOver): void {
    const worked = this.worked.delete(chat);
    this.leave(chat);
    const before = t.auto ? this.streak.get(chat) : undefined;
    this.streak.delete(chat);
    const old = this.waits.get(chat) ?? this.before.get(chat);
    // Another AI that was out from the start: the chat's own opens again as planned.
    if (t.quota && !worked && old && old.cli !== t.cli && old.turn < t.turn && !old.off && old.at !== undefined) this.giveBack(chat, old, t.turn, t.cli);
    else if (t.quota) {
      const [tries, empty] = [t.auto ? (before?.tries ?? 0) + 1 : 0, t.auto && !worked ? (before?.empty ?? 0) + 1 : 0];
      const w: LimitWait = { turn: t.turn, cli: t.cli, ...(t.pick ? { pick: t.pick } : {}), ...(t.next ? { next: t.next } : {}), since: this.clock.now(), tries, empty };
      this.waits.set(chat, w);
      const resets = this.resets.get(t.cli);
      if (t.bypass) w.off = "bypass";
      else if (t.pictures) w.off = "pictures";
      else if (tries >= MAX_TRIES || empty >= MAX_EMPTY) w.off = "tries";
      this.plan(chat, w, resets);
      // The limit is not open after all, for none of them.
      for (const [id, x] of this.waits) if (id !== chat && x.cli === t.cli && !x.off && !x.sending && (x.at ?? 0) <= (w.resets_at ?? this.clock.now()) + this.margin) this.plan(id, x, resets);
    } else {
      this.moved(chat, t.turn, t.auto);
      if (t.failed && !worked) this.fell(chat, t.turn, t.cli);
    }
    this.before.delete(chat);
    if (this.started) this.usage.look([t.cli]);
    this.look();
  }

  /** `cli` did nothing in turn `turn`. A chat that was to go on with it after another AI ran out waits for that one again. */
  fell(chat: string, turn: number, cli: string): void {
    const w = this.waits.get(chat) ?? this.before.get(chat);
    if (!w || w.cli === cli || w.turn >= turn) return;
    this.table.notReady(cli);
    this.giveBack(chat, w, turn, cli);
    this.look();
  }

  private giveBack(chat: string, w: LimitWait, turn: number, tried: string): void {
    this.before.delete(chat);
    w.turn = turn;
    w.tried = tried;
    delete w.next;
    delete w.sending;
    this.waits.set(chat, w);
    this.changed(chat);
  }

  private leave(chat: string): void {
    for (const [cli, c] of this.first) if (c === chat) this.first.delete(cli);
  }

  /** The chat was closed, and its turn may never say that it ended: nobody waits for it any more. */
  closed(chat: string): void {
    this.worked.delete(chat);
    this.leave(chat);
    this.look();
  }

  private plan(chat: string, w: LimitWait, resets: number | undefined): void {
    const now = this.clock.now();
    const known = resets !== undefined && resets > now ? resets : undefined;
    delete w.at;
    delete w.resets_at;
    if (known !== undefined) w.resets_at = known;
    if (w.off === "unknown") delete w.off;
    if (!w.off) {
      if (known === undefined) w.off = "unknown";
      else if (known - now > FAR_MS) w.off = "far";
      else w.at = known + this.margin;
    }
    this.changed(chat);
  }

  /** `call` may start a turn in the chat, or cut it: nothing goes out next to it. What it did ends the wait, or not (`moved`, `drop`). */
  async during<T>(chat: string, call: () => T | Promise<T>): Promise<T> {
    this.busy.set(chat, (this.busy.get(chat) ?? 0) + 1);
    try {
      return await call();
    } finally {
      const n = this.busy.get(chat)! - 1;
      if (n) this.busy.set(chat, n);
      else this.busy.delete(chat);
      this.look();
    }
  }

  /** Not by itself any more; the button stays. False: it does not wait. */
  off(chat: string): boolean {
    const w = this.waits.get(chat);
    if (!w) return false;
    this.setOff(chat, w, "cancelled");
    return true;
  }

  offAll(): void {
    this.each((w) => !w.off, "cancelled");
  }

  /** The chat is deleted, archived or cut. */
  drop(chat: string): void {
    this.streak.delete(chat);
    this.before.delete(chat);
    this.remove(chat);
  }

  /** What the chat's next message would run on, set without sending one. */
  picked(chat: string, cli: string | undefined, pick: Choice | null): void {
    const w = this.waits.get(chat);
    if (!w) return;
    const before = JSON.stringify(w);
    if (cli === w.cli) delete w.next;
    else if (cli && cli !== w.tried) {
      w.next = cli;
      delete w.tried;
    }
    if (pick && !w.next) w.pick = pick;
    if (JSON.stringify(w) === before) return;
    this.changed(chat);
    this.look();
  }

  /** The switch in Settings, and what is said in the user's language. */
  setAuto(on: boolean, say?: string): void {
    const words = say?.trim().slice(0, SAY_MAX) || this.say;
    if (on === this.auto && words === this.say) return;
    const turned = on !== this.auto;
    this.auto = on;
    this.say = words;
    void this.save().catch(() => undefined);
    if (turned) for (const chat of this.waits.keys()) this.o.tell(chat, this.shown(chat)!);
    this.look();
  }

  shown(chat: string): ShownLimitWait | undefined {
    const w = this.waits.get(chat);
    if (!w) return undefined;
    return { cli: w.cli, ...(w.resets_at !== undefined ? { resets_at: w.resets_at } : {}), ...(this.scheduled(w) ? { at: w.at! } : {}), ...(w.off ? { off: w.off } : {}), ...(w.why ? { why: w.why } : {}) };
  }

  all(): Array<{ session_id: string; wait: ShownLimitWait }> {
    return [...this.waits.keys()].map((session_id) => ({ session_id, wait: this.shown(session_id)! }));
  }

  /** It goes on by itself, now or later. */
  goesOn(chat: string): boolean {
    const w = this.waits.get(chat);
    return w !== undefined && this.scheduled(w);
  }

  private scheduled(w: LimitWait): boolean {
    return this.auto && !w.off && !w.next && w.at !== undefined;
  }

  private setOff(chat: string, w: LimitWait, off: LimitOff, why?: string): void {
    w.off = off;
    delete w.at;
    if (off === "account") delete w.resets_at; // the old one's
    if (why) w.why = why;
    else delete w.why;
    this.changed(chat);
  }

  private each(which: (w: LimitWait) => boolean, off: LimitOff): void {
    for (const [chat, w] of this.waits) if (which(w)) this.setOff(chat, w, off);
  }

  private changed(chat: string): void {
    void this.save().catch(() => undefined);
    this.o.tell(chat, this.shown(chat) ?? null);
  }

  // ---- when ----

  /** Sends what is due, and comes back for the rest. */
  look(): void {
    this.cancel?.();
    this.cancel = undefined;
    if (!this.started || this.stopped) return;
    const now = this.clock.now();
    const waiting = [...this.waits].filter(([, w]) => this.scheduled(w) && !w.sending).sort(([, a], [, b]) => a.since - b.since);
    let next = Infinity;
    for (const [chat, w] of waiting) {
      if (w.at! > now) next = Math.min(next, w.at! - now);
      else if (now - w.at! > FAR_MS) this.setOff(chat, w, "far");
      else {
        next = Math.min(next, LOOK_MS);
        if (this.busy.has(chat) || this.first.has(w.cli)) continue;
        if (!this.open.has(w.cli)) this.first.set(w.cli, chat);
        void this.go(chat, w);
      }
    }
    if (next < Infinity) this.cancel = this.clock.after(Math.min(next, LOOK_MS), () => this.look());
  }

  private async go(chat: string, w: LimitWait): Promise<void> {
    w.sending = true;
    let r: LimitSent | undefined;
    try {
      await this.save();
      r = await this.o.send(chat, w, this.say, () => {
        const still = !this.stopped && this.waits.get(chat) === w && this.scheduled(w) && !this.busy.has(chat);
        if (still) this.streak.set(chat, { tries: w.tries, empty: w.empty });
        return still;
      });
    } catch (e) {
      if (this.waits.get(chat) === w && !w.off) this.setOff(chat, w, "failed", whyFailed(e));
    }
    delete w.sending;
    // An answer or the end of the turn makes room for the next; without a turn nothing else does.
    if (r !== "sent" && this.first.get(w.cli) === chat) this.first.delete(w.cli);
    if (this.stopped) return;
    if (this.waits.get(chat) === w) {
      if (r === "sent" || r === "over") this.remove(chat);
      else if (r === "bypass") this.setOff(chat, w, "bypass");
      else void this.save().catch(() => undefined);
    }
    // One that has to wait is tried again in a minute, not at once.
    if (r === "later") {
      this.cancel?.();
      this.cancel = this.clock.after(LOOK_MS, () => this.look());
    } else this.look();
  }

  /** Turn `turn` is in the chat: the wait of an older one is over. How often in a row it went on by itself counts on only when this one is `auto`. */
  moved(chat: string, turn: number, auto = false): void {
    if (!auto) this.streak.delete(chat);
    const w = this.waits.get(chat);
    if ((w?.turn ?? turn) >= turn) return;
    this.before.set(chat, w!);
    this.remove(chat);
  }

  private remove(chat: string): void {
    if (this.waits.delete(chat)) this.changed(chat);
  }
}
