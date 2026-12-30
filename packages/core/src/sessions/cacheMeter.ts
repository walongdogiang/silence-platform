// What the prompt cache of an AI's session holds (T-387): from its last model call, kept per CLI in `chat.jsonl`.
// Shown and warned about only; nothing here asks a model.
import type { BackendEvent } from "../backends/types.js";
import type { ChatRecord } from "../store/chatLog.js";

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

export type CacheMeasure = Omit<CacheState, "lost"> & { turn: number; cli: string };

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
    else if (r.type === "cache") {
      const { turn, at, read, total, model, ran, ttl_ms } = r;
      const ttl = ttl_ms ?? out?.ttl_ms;
      out = { turn, cli, at, read, total, model, ...(ran ? { ran } : {}), ...(ttl ? { ttl_ms: ttl } : {}) };
    }
  }
  return out;
}

/** The record of it for `chat.jsonl`. */
export const cacheRecord = (m: CacheMeasure) => ({ type: "cache" as const, ...m });

/** As clients get it: `{ cache }` or nothing. `switched`: when the account of that CLI last changed (another account cannot read the cache). */
export function shownCache(m: CacheMeasure | NoCache | undefined, switched = 0): { cache?: CacheState } {
  if (m?.turn === undefined) return {};
  const { turn: _turn, cli: _cli, ...cache } = m;
  return { cache: { ...cache, ...(m.at <= switched ? { lost: "account" as const } : {}) } };
}
