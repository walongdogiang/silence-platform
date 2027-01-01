// How much of its limit each AI has used (T-372.15), for the ring at the foot of the chat list. Apart from `quotaState.ts`:
// there every entry means "out", here most mean "still has some".
import type { QuotaOut } from "./quotaState";

/** The last report of one AI that had a number. `used`: 0 to 1. Times in ms. */
export type QuotaUse = { at: number; used: number; resetsAt?: number };
export type UseMap = Record<string, QuotaUse>;

/** The colours of the ring and of the model menu change at these percents: blue, yellow, red. */
const WARN = 75;
const HIGH = 90;
/** A report that does not say when the limit resets is believed this long: the shortest limit there is. */
const NO_RESET_MS = 5 * 3600_000;

/** Until when a report holds. */
const holdsUntil = (u: QuotaUse) => u.resetsAt ?? u.at + NO_RESET_MS;

/** The next moment a number goes out of date: when the ring has to be drawn again. */
export function nextExpiry(map: UseMap, now: number): number | undefined {
  const ahead = Object.values(map).map(holdsUntil).filter((t) => t > now);
  return ahead.length ? Math.min(...ahead) : undefined;
}

export type Ring = {
  /** Whole percent; missing = not known. */
  pct?: number;
  /** "" = nothing known; "full" = out. */
  tone: "" | "ok" | "warn" | "high" | "full";
  resetsAt?: number;
};

/** What the ring of one AI shows. `out`: its entry of `quotaState.ts` while it is out. No report yet, or one from before the reset: empty. */
export function ringOf(map: UseMap, cli: string, out: QuotaOut | undefined, now: number): Ring {
  const u = map[cli];
  const holds = u && now < holdsUntil(u) ? u : undefined;
  if (out || holds?.used === 1) {
    const resetsAt = out?.resetsAt ?? holds?.resetsAt;
    return { ...(holds?.used === 1 ? { pct: 100 } : {}), tone: "full", ...(resetsAt !== undefined ? { resetsAt } : {}) };
  }
  if (!holds) return { tone: "" };
  // 99.6% is not all of it.
  const pct = Math.min(99, Math.round(holds.used * 100));
  return { pct, tone: pct >= HIGH ? "high" : pct >= WARN ? "warn" : "ok", ...(holds.resetsAt !== undefined ? { resetsAt: holds.resetsAt } : {}) };
}
