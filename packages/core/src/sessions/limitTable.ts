// How much of its usage limit each AI has left, for Studio and the phone (T-415.2): one table for the whole app, as the limit belongs to
// the account and not to a chat. Kept on the disk. When a chat goes on by itself is in `limitWaits.ts`, which feeds this.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BackendEvent, UsageGroup } from "../backends/types.js";
import { whyFailed } from "./common.js";

type Quota = Extract<BackendEvent, { type: "quota" }>;

/** Same shape as in packages/protocol. Times in ms. `used`: 0 to 1, as last said (`at`, `resets_at`). `out`: the AI said that it is out. */
export interface AiLimit {
  use?: { at: number; used: number; resets_at?: number };
  out?: { at: number; resets_at?: number };
  /** Until when it is taken as not usable: a chat could not start on it. */
  not_ready_until?: number;
}
export type AiLimits = Record<string, AiLimit>;

/** As long as side runs leave such an AI out (`sideRuns.ts`). */
export const NOT_READY_MS = 5 * 60_000;
/** An AI that is asked how much it has left is not asked again for this long. */
export const FRESH_MS = 5 * 60_000;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const time = (v: unknown) => (num(v) ? { resets_at: v } : {});

export class LimitTable {
  private readonly rows = new Map<string, AiLimit>();
  private readonly file: string;
  private writing: Promise<void> = Promise.resolve();
  /** Somebody looks at it. */
  changed: () => void = () => {};

  constructor(dataDir: string, private readonly now: () => number) {
    this.file = path.join(dataDir, "limits.json");
    try {
      const v = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, AiLimit | null> | null;
      for (const [cli, r] of Object.entries(v ?? {})) {
        const use = num(r?.use?.at) && num(r.use.used) ? { use: { at: r.use.at, used: r.use.used, ...time(r.use.resets_at) } } : {};
        const out = num(r?.out?.at) ? { out: { at: r.out.at, ...time(r.out.resets_at) } } : {};
        if (use.use || out.out) this.rows.set(cli, { ...use, ...out });
      }
    } catch {
      /* none yet, or broken: the next reports fill it */
    }
  }

  all(): AiLimits {
    return Object.fromEntries(this.rows);
  }

  get(cli: string): AiLimit {
    return this.rows.get(cli) ?? {};
  }

  private set(cli: string, row: AiLimit): void {
    const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as AiLimit;
    if (JSON.stringify(clean) === JSON.stringify(this.get(cli))) return;
    if (Object.keys(clean).length) this.rows.set(cli, clean);
    else this.rows.delete(cli);
    this.save();
    this.changed();
  }

  private save(): void {
    // What a chat found out a moment ago says nothing after a restart.
    const text = JSON.stringify(Object.fromEntries([...this.rows].map(([cli, { not_ready_until: _n, ...r }]) => [cli, r])));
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
  report(cli: string, ev: Quota, since?: number): void {
    const at = this.now();
    this.set(cli, {
      ...this.get(cli),
      use: num(ev.utilization) ? { at, used: Math.min(1, Math.max(0, ev.utilization)), ...time(ev.resetsAt) } : undefined,
      out: ev.status === "exhausted" ? { at: since ?? at, ...time(ev.resetsAt) } : undefined,
    });
  }

  /** How much it has used, asked for: whether it is out is another matter. */
  used(cli: string, used: number, resetsAt?: number): void {
    this.set(cli, { ...this.get(cli), use: { at: this.now(), used, ...time(resetsAt) } });
  }

  notOut(cli: string): void {
    this.set(cli, { ...this.get(cli), out: undefined });
  }

  /** A turn of it that began at `since` ended well: it has quota, unless it said otherwise during that turn, in whichever chat. */
  worked(cli: string, since?: number): void {
    const { use, out } = this.get(cli);
    const old = (x?: { at: number }) => x !== undefined && (since === undefined || x.at < since);
    this.set(cli, { ...(use && !(use.used === 1 && old(use)) ? { use } : {}), ...(out && !old(out) ? { out } : {}) });
  }

  /** It runs on another account. */
  forget(cli: string): void {
    this.set(cli, {});
  }

  /** A chat could not start on it. */
  notReady(cli: string): void {
    this.set(cli, { ...this.get(cli), not_ready_until: this.now() + NOT_READY_MS });
  }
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
  /** All of its limits are used up, or the one of the model that just ran out is: until when, if it said so. */
  out(cli: string, resetsAt: number | undefined, since?: number): void;
  /** It has quota again. */
  back(cli: string): void;
}

/** Asks an AI that does not say by itself how much it has left (agy). What comes back for an account that is no longer in use is dropped. */
export class UsageReads {
  private readonly last = new Map<string, number>();
  private readonly account = new Map<string, number>();
  private readonly running = new Map<string, { again?: { model?: string } }>();

  constructor(private readonly table: LimitTable, private readonly o: UsageHost) {}

  /** For somebody who looks at the numbers. */
  look(clis: Iterable<string>): void {
    for (const cli of clis) if (!this.running.has(cli) && this.o.now() - (this.last.get(cli) ?? -Infinity) >= FRESH_MS) this.ask(cli);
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
    const [account, run] = [this.account.get(cli), {} as { again?: { model?: string } }];
    this.last.set(cli, this.o.now());
    this.running.set(cli, run);
    void reading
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
    const gone = groups.filter((g) => g.used >= 1);
    const most = [...groups].sort((a, b) => b.used - a.used)[0];
    if (!most) return;
    const all = gone.length === groups.length;
    const resets = gone.flatMap((g) => g.resetsAt ?? []);
    const { out } = this.table.get(cli);
    if (all) this.out(cli, resets.length ? Math.max(...resets) : undefined);
    // A busy minute of one model is no reason to lock the AI for the days another one needs.
    else if (ranOut) {
      const mine = groupOf(groups, ranOut.model);
      if (mine && mine.used >= 1) this.out(cli, mine.resetsAt);
    } else if (!gone.length && out && this.o.now() - out.at >= FRESH_MS) this.o.back(cli);
    this.table.used(cli, most.used, most.resetsAt);
  }

  private out(cli: string, resetsAt: number | undefined): void {
    // No news for somebody who closed the bar: Studio shows it again for a later `at`.
    if (resetsAt === undefined || resetsAt > this.o.now()) this.o.out(cli, resetsAt, this.table.get(cli).out?.at);
  }
}
