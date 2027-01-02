// How much of its usage limit each AI has left, for Studio and the phone (T-415.2): one table for the whole app, as the limit belongs to
// the account and not to a chat; a row for each account (T-418.3). Kept on the disk. When a chat goes on by itself is in `limitWaits.ts`, which feeds this.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BackendEvent, LimitWindow, UsageGroup } from "../backends/types.js";
import { QUOTA_HOLD_MS } from "../review/auto.js";
import { whyFailed } from "./common.js";
import { AccountsInUse, keyOf, type OnOrCli, UNNAMED } from "./inUse.js";

type Quota = Extract<BackendEvent, { type: "quota" }>;

/** Same shape as in packages/protocol. Times in ms. `used`: 0 to 1, as last said (`at`, `resets_at`). `out`: the AI said that it is out. */
export interface AiLimit {
  use?: { at: number; used: number; resets_at?: number };
  out?: { at: number; resets_at?: number };
  /** Until when it is taken as not usable: a chat could not start on it. */
  not_ready_until?: number;
}
export type AiLimits = Record<string, AiLimit>;

/** One of the limits of an account, as last said (T-438). Only told to an AI that asks: when a chat goes on by itself is decided by `AiLimit` alone. */
export interface WindowSeen {
  name: string;
  used: number;
  at: number;
  resets_at?: number;
}

/** As long as side runs leave such an AI out (`sideRuns.ts`). */
export const NOT_READY_MS = 5 * 60_000;
/** An AI that is asked how much it has left is not asked again for this long. */
export const FRESH_MS = 5 * 60_000;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const time = (v: unknown) => (num(v) ? { resets_at: v } : {});

/** By AI, then by account. */
type Rows = Record<string, Record<string, AiLimit>>;

const read = (r: AiLimit | null | undefined): AiLimit | undefined => {
  const use = num(r?.use?.at) && num(r.use.used) ? { use: { at: r.use.at, used: r.use.used, ...time(r.use.resets_at) } } : {};
  const out = num(r?.out?.at) ? { out: { at: r.out.at, ...time(r.out.resets_at) } } : {};
  return use.use || out.out ? { ...use, ...out } : undefined;
};

/** A number that does not say when the limit resets is believed this long, as in Studio's `quotaUse.ts`. */
export const USE_MS = 5 * 3600_000;

/** What still holds of an account that was not in use, so that no turn said anything new of it. */
export function stillHolds({ use, out, not_ready_until }: AiLimit, now: number): AiLimit {
  return {
    ...(use && now < (use.resets_at ?? use.at + USE_MS) ? { use } : {}),
    ...(out && now < (out.resets_at ?? out.at + QUOTA_HOLD_MS) ? { out } : {}),
    ...(not_ready_until !== undefined && now < not_ready_until ? { not_ready_until } : {}),
  };
}

export class LimitTable {
  private readonly rows = new Map<string, Map<string, AiLimit>>();
  /** By `AccountsInUse.key`, then by the name of the limit. */
  private readonly seen = new Map<string, Map<string, WindowSeen>>();
  private readonly file: string;
  private writing: Promise<void> = Promise.resolve();
  /** Somebody looks at it. */
  changed: () => void = () => {};

  constructor(dataDir: string, private readonly now: () => number, private readonly inUse = new AccountsInUse()) {
    this.file = path.join(dataDir, "limits.json");
    try {
      const v = JSON.parse(readFileSync(this.file, "utf8")) as { v?: unknown; rows?: Rows; windows?: Record<string, unknown> } | Record<string, AiLimit | null> | null;
      // Before T-418.3 there was one row for each AI: that of the account it was on.
      const rows: Rows = v?.v === 2 ? ((v as { rows?: Rows }).rows ?? {}) : Object.fromEntries(Object.entries((v ?? {}) as Record<string, AiLimit>).map(([cli, r]) => [cli, { [UNNAMED]: r }]));
      for (const [cli, all] of Object.entries(rows)) {
        for (const [id, r] of Object.entries(all ?? {})) {
          const row = read(r);
          if (row) this.put({ cli, account: id }, row);
        }
      }
      for (const [key, all] of Object.entries((v?.v === 2 && (v as { windows?: Record<string, unknown> }).windows) || {})) {
        const good = (Array.isArray(all) ? (all as Array<Partial<WindowSeen> | null>) : []).flatMap((w) => (typeof w?.name === "string" && num(w.used) && num(w.at) ? [{ name: w.name, used: w.used, at: w.at, ...time(w.resets_at) }] : []));
        if (good.length) this.seen.set(key, new Map(good.map((w) => [w.name, w])));
      }
    } catch {
      /* none yet, or broken: the next reports fill it */
    }
  }

  private put(x: OnOrCli, row: AiLimit | undefined): void {
    const { cli, account } = this.inUse.on(x);
    const all = this.rows.get(cli) ?? new Map<string, AiLimit>();
    if (row) all.set(account, row);
    else all.delete(account);
    if (all.size) this.rows.set(cli, all);
    else this.rows.delete(cli);
  }

  /** Of each AI, on the account in use. */
  all(): AiLimits {
    return Object.fromEntries([...this.rows.keys()].flatMap((cli) => (this.rows.get(cli)!.has(this.inUse.of(cli)) ? [[cli, this.get(cli)]] : [])));
  }

  /** Of every account something is known of, and which one each of those AIs is on. */
  byAccount(): { accounts: Rows; in_use: Record<string, string> } {
    return { accounts: Object.fromEntries([...this.rows].map(([cli, all]) => [cli, Object.fromEntries(all)])), in_use: Object.fromEntries([...this.rows.keys()].map((cli) => [cli, this.inUse.of(cli)])) };
  }

  get(x: OnOrCli): AiLimit {
    const { cli, account } = this.inUse.on(x);
    return this.rows.get(cli)?.get(account) ?? {};
  }

  /** Every limit that was told of it, also those that have reset since. */
  windows(x: OnOrCli): WindowSeen[] {
    return [...(this.seen.get(this.inUse.key(x))?.values() ?? [])];
  }

  /** A report may name only some of the limits: the others stay as they were. */
  private see(x: OnOrCli, windows: readonly LimitWindow[] | undefined): void {
    if (!windows?.length) return;
    const key = this.inUse.key(x);
    const all = this.seen.get(key) ?? new Map<string, WindowSeen>();
    for (const w of windows) if (num(w.used)) all.set(w.name, { name: w.name, used: Math.min(1, Math.max(0, w.used)), at: this.now(), ...time(w.resetsAt) });
    this.seen.set(key, all);
    this.save();
  }

  private set(x: OnOrCli, row: AiLimit): void {
    const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as AiLimit;
    if (JSON.stringify(clean) === JSON.stringify(this.get(x))) return;
    this.put(x, Object.keys(clean).length ? clean : undefined);
    this.save();
    this.changed();
  }

  private save(): void {
    // What a chat found out a moment ago says nothing after a restart.
    const text = JSON.stringify({ v: 2, rows: Object.fromEntries([...this.rows].map(([cli, all]) => [cli, Object.fromEntries([...all].map(([id, { not_ready_until: _n, ...r }]) => [id, r]))])), ...(this.seen.size ? { windows: Object.fromEntries([...this.seen].map(([key, all]) => [key, [...all.values()]])) } : {}) });
    this.writing = this.writing
      .then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        await writeFile(`${this.file}.tmp`, text, "utf8");
        await rename(`${this.file}.tmp`, this.file);
      })
      .catch((e: unknown) => console.warn(`[core] limits.json: ${whyFailed(e)}`));
  }

  /** Everything so far is on the disk. */
  settle(): Promise<void> {
    return this.writing;
  }

  /** A report of the AI. One without a number says that the old number no longer holds, not what the new one is. `since`: when it was first said to be out. */
  report(x: OnOrCli, ev: Quota, since?: number): void {
    if (this.inUse.former(x)) return;
    const at = this.now();
    this.see(x, ev.windows);
    this.set(x, {
      ...this.get(x),
      use: num(ev.utilization) ? { at, used: Math.min(1, Math.max(0, ev.utilization)), ...time(ev.resetsAt) } : undefined,
      out: ev.status === "exhausted" ? { at: since ?? at, ...time(ev.resetsAt) } : undefined,
    });
  }

  /** How much it has used, asked for; undefined: no number holds. */
  used(x: OnOrCli, now: { used: number; resetsAt?: number } | undefined, windows?: readonly LimitWindow[]): void {
    this.see(x, windows);
    this.set(x, { ...this.get(x), use: now && { at: this.now(), used: now.used, ...time(now.resetsAt) } });
  }

  /** A turn of it that began at `since` ended well: it has quota, unless it said otherwise during that turn, in whichever chat. */
  worked(x: OnOrCli, since?: number): void {
    if (this.inUse.former(x)) return;
    const { use, out } = this.get(x);
    const old = (y?: { at: number }) => y !== undefined && (since === undefined || y.at < since);
    const key = this.inUse.key(x);
    const over = [...(this.seen.get(key)?.values() ?? [])].filter((w) => w.used === 1 && old(w));
    for (const w of over) this.seen.get(key)!.delete(w.name);
    if (over.length) this.save();
    this.set(x, { ...(use && !(use.used === 1 && old(use)) ? { use } : {}), ...(out && !old(out) ? { out } : {}) });
  }

  /** Nothing is known of that account any more. */
  forget(x: OnOrCli): void {
    if (this.seen.delete(this.inUse.key(x))) this.save();
    this.set(x, {});
  }

  /** It is in use from now on: what was said of it long ago may be over, and whoever signed in to it again can use it. */
  taken(x: OnOrCli): void {
    const { not_ready_until: _n, ...row } = stillHolds(this.get(x), this.now());
    this.set(x, row);
  }

  /** The account of what an older version kept is known now. */
  named(cli: string): void {
    const before = this.seen.get(keyOf(cli, UNNAMED));
    if (before) {
      this.seen.delete(keyOf(cli, UNNAMED));
      this.seen.set(this.inUse.key(cli), new Map([...before, ...(this.seen.get(this.inUse.key(cli)) ?? [])]));
      this.save();
    }
    const all = this.rows.get(cli);
    const old = all?.get(UNNAMED);
    if (!old) return;
    all!.delete(UNNAMED);
    this.set(cli, { ...old, ...this.get(cli) });
  }

  /** A chat could not start on it. */
  notReady(x: OnOrCli): void {
    if (this.inUse.former(x)) return;
    this.set(x, { ...this.get(x), not_ready_until: this.now() + NOT_READY_MS });
  }
}

/** The account with the most left among `ids`: one with a number first, then those nobody knows about. Not one that is out or could not be used just now. */
export function mostLeft<T extends { id: string }>(list: readonly T[], rows: Record<string, AiLimit>, now: number): (T & { left?: number }) | undefined {
  const all = list.flatMap((a) => {
    const { use, out, not_ready_until } = stillHolds(rows[a.id] ?? {}, now);
    return out || not_ready_until !== undefined || (use && use.used >= 1) ? [] : [{ ...a, ...(use ? { left: Math.round((1 - use.used) * 100) } : {}) }];
  });
  return all.sort((a, b) => (b.left ?? -1) - (a.left ?? -1))[0];
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The group a model counts in; undefined: nobody can say. */
export function groupOf(groups: readonly UsageGroup[], model: string | undefined): UsageGroup | undefined {
  if (groups.length === 1) return groups[0];
  const m = plain(model ?? "");
  const found = m ? groups.filter((g) => g.models.some((x) => plain(x) && m.startsWith(plain(x)))) : [];
  return found.length === 1 ? found[0] : undefined;
}

export interface UsageHost {
  /** Asks the AI itself; undefined: it cannot be asked. */
  read(cli: string): Promise<UsageGroup[]> | undefined;
  now(): number;
  /** What it ran out of opens again then. `since`: when it said that it is out. */
  out(cli: string, resetsAt: number, since: number): void;
}

/**
 * Asks an AI that does not say by itself how much it has left (agy). That it is out, or not any more, only its own turns say: this gives
 * the number, and the time of the reset where the turn named none. What comes back for an account that is no longer in use is dropped.
 */
export class UsageReads {
  private readonly last = new Map<string, number>();
  private readonly account = new Map<string, number>();
  private readonly running = new Map<string, { again?: { model?: string }; done?: Promise<void> }>();

  constructor(private readonly table: LimitTable, private readonly o: UsageHost) {}

  /** For somebody who looks at the numbers. */
  look(clis: Iterable<string>): void {
    for (const cli of clis) if (!this.running.has(cli) && this.o.now() - (this.last.get(cli) ?? -Infinity) >= FRESH_MS) this.ask(cli);
  }

  /** As `look`, and waits for the answers. */
  async looked(clis: readonly string[]): Promise<void> {
    this.look(clis);
    await Promise.all(clis.map((cli) => this.running.get(cli)?.done));
  }

  /** It just said that it is out, and not until when. What was asked before that does not know it yet. */
  ranOut(cli: string, model?: string): void {
    const now = this.running.get(cli);
    const why = model ? { model } : {};
    if (now) now.again = why;
    else this.ask(cli, why);
  }

  switched(cli: string): void {
    this.account.set(cli, (this.account.get(cli) ?? 0) + 1);
    this.last.delete(cli);
    this.running.delete(cli);
  }

  private ask(cli: string, out?: { model?: string }): void {
    const reading = this.o.read(cli);
    if (!reading) return;
    const [account, run] = [this.account.get(cli), {} as { again?: { model?: string }; done?: Promise<void> }];
    this.last.set(cli, this.o.now());
    this.running.set(cli, run);
    run.done = reading
      .then(
        (groups) => {
          if (this.account.get(cli) === account && !run.again) this.apply(cli, groups, out);
        },
        (e: unknown) => console.warn(`[core] usage of ${cli}: ${whyFailed(e)}`), // not known, as before
      )
      .finally(() => {
        if (this.running.get(cli) !== run) return;
        this.running.delete(cli);
        if (run.again) this.ask(cli, run.again);
      });
  }

  private apply(cli: string, groups: UsageGroup[], ranOut: { model?: string } | undefined): void {
    const [most] = [...groups].sort((a, b) => b.used - a.used || (b.resetsAt ?? 0) - (a.resetsAt ?? 0));
    if (!most) return;
    const gone = groups.filter((g) => g.used >= 1);
    const all = gone.length === groups.length;
    const { out } = this.table.get(cli);
    if (out && out.resets_at === undefined) {
      // A busy minute of one model is no reason to lock the AI for the days another one needs.
      const mine = all ? most : ranOut && gone.find((g) => g === groupOf(groups, ranOut.model));
      if (mine?.resetsAt !== undefined && mine.resetsAt > this.o.now()) this.o.out(cli, mine.resetsAt, out.at);
    }
    // Some models have none left and others do: no one number is true of the AI.
    this.table.used(cli, gone.length && !all ? undefined : most, groups);
  }
}
