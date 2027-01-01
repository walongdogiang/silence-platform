// What the prompt cache of an AI's session holds (T-387): from its last model call, kept per CLI in `chat.jsonl`.
// Shown and warned about only; nothing here asks a model.
import type { BackendEvent } from "../backends/types.js";
import type { ChatRecord } from "../store/chatLog.js";
import { keyOf, TERMINAL } from "./inUse.js";

/** Copy of `CacheState` in packages/protocol. */
export interface CacheState {
  at: number;
  ttl_ms?: number;
  read: number;
  total: number;
  model: string;
  ran?: string;
  lost?: "account";
}

/** `moved`: the chat went to another account since (T-418.2). */
export type CacheMeasure = Omit<CacheState, "lost"> & { turn: number; cli: string; moved?: true };

/** A new session of `cli` holds nothing of the chat yet, whatever `chat.jsonl` still has of its last one. */
export type NoCache = { cli: string; turn?: undefined; ttl_ms?: undefined };

/** A model call as a measurement. A call that wrote nothing does not say how long the cache lives: as before then. */
export function measureCache(ev: Extract<BackendEvent, { type: "cache" }>, at: { turn: number; cli: string; model?: string }, before?: CacheMeasure | NoCache): CacheMeasure {
  const ttl = ev.ttlMs ?? (before?.cli === at.cli ? before.ttl_ms : undefined);
  return { turn: at.turn, cli: at.cli, at: Date.now(), read: ev.read, total: ev.total, model: at.model ?? "", ...(ev.ran ? { ran: ev.ran } : {}), ...(ttl ? { ttl_ms: ttl } : {}) };
}

/** The last measurement of `cli` that is still about its current session. */
export function latestCache(records: ChatRecord[], cli: string): CacheMeasure | undefined {
  let out: CacheMeasure | undefined;
  for (const r of records) {
    if (!("cli" in r) || r.cli !== cli) continue;
    if (r.type === "link" || r.type === "compact") out = undefined;
    else if (r.type === "account") {
      if (out && r.moved) out = { ...out, moved: true };
    } else if (r.type === "cache") {
      const { turn, at, read, total, model, ran, ttl_ms } = r;
      const ttl = ttl_ms ?? out?.ttl_ms;
      out = { turn, cli, at, read, total, model, ...(ran ? { ran } : {}), ...(ttl ? { ttl_ms: ttl } : {}) };
    }
  }
  return out;
}

/** The record of it for `chat.jsonl`. */
export const cacheRecord = (m: CacheMeasure) => ({ type: "cache" as const, ...m });

/** Which account each CLI was on, and (`keyOf` with `TERMINAL`) who the terminal was, since 5ilence started: another account cannot read the cache. In memory only; an account nobody could name is like no other. */
export class AccountTimes {
  private readonly changes = new Map<string, Array<{ at: number; from?: string; to?: string }>>();

  /** `at`: when it was still `from` for sure, if the change is only noticed now. */
  changed(cli: string, from?: string, to?: string, at = Date.now()): void {
    this.changes.set(cli, [...(this.changes.get(cli) ?? []), { at, ...(from ? { from } : {}), ...(to ? { to } : {}) }]);
  }

  /** Is `cli` on another account now than it was at `at`? */
  lost(cli: string, at: number): boolean {
    const since = (this.changes.get(cli) ?? []).filter((c) => c.at >= at);
    const from = since[0]?.from;
    return since.length > 0 && (from === undefined || from !== since.at(-1)!.to);
  }
}

/** The account the chat chose for `cli`, as its records say. */
export const chosenOf = (records: ChatRecord[], cli: string): string | undefined => records.flatMap((r) => (r.type === "account" && r.cli === cli ? [r.id] : [])).at(-1);

/** As clients get it: `{ cache }` or nothing. `own`: the account the chat chose; without one it goes by the account in use. */
export function shownCache(m: CacheMeasure | NoCache | undefined, accounts?: AccountTimes, own?: string): { cache?: CacheState } {
  if (m?.turn === undefined) return {};
  const { turn: _turn, cli: _cli, moved, ...cache } = m;
  return { cache: { ...cache, ...(moved || ((own === undefined || own === TERMINAL) && accounts?.lost(own === undefined ? m.cli : keyOf(m.cli, TERMINAL), m.at)) ? { lost: "account" as const } : {}) } };
}
