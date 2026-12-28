// Which AI is out of quota, for the whole app (T-103.7, ADR 0007 Decision 8). Quota belongs to the account,
// not to a chat: a chat that finds Claude out tells every other chat. Kept in localStorage across restarts.

/** One AI that reported it is out: when (ms) and, when the CLI said, when its limit resets (ms). */
export type QuotaOut = { at: number; resetsAt?: number };
export type QuotaMap = Record<string, QuotaOut>;

const KEY = "silence.quota";

/** A `quota` event from the core: `exhausted` marks the AI out, `ok` / `warning` clears it. */
export function applyQuota(map: QuotaMap, ev: { cli: string; status: string; resets_at?: number }, now: number): QuotaMap {
  if (ev.status === "exhausted") return { ...map, [ev.cli]: { at: now, ...(typeof ev.resets_at === "number" ? { resetsAt: ev.resets_at } : {}) } };
  if (!map[ev.cli]) return map;
  const { [ev.cli]: _gone, ...rest } = map;
  return rest;
}

/**
 * A turn of this AI ended normally: it has quota again (agy sends no quota reports at all). A report that
 * came during that turn (`at` after `turnStart`) stands: Codex may hit 100% on a turn it still completes.
 * `turnStart` 0 = unknown: clear.
 */
export function clearOnTurn<M extends Record<string, { at: number }>>(map: M, cli: string, stop: string, turnStart: number): M {
  const q = map[cli];
  if (stop !== "completed" || !q || (turnStart && q.at >= turnStart)) return map;
  return clearCli(map, cli);
}

/** The AI runs on another account now: what was reported for the old one no longer holds (T-227.2). */
export function clearCli<M extends Record<string, unknown>>(map: M, cli: string): M {
  if (!map[cli]) return map;
  const { [cli]: _gone, ...rest } = map;
  return rest as M;
}

/** The AI's entry while it is still out (past its reset time it is not). */
export function outNow(map: QuotaMap, cli: string, now: number): QuotaOut | undefined {
  const q = map[cli];
  return q && !(q.resetsAt !== undefined && q.resetsAt <= now) ? q : undefined;
}

/** Earliest reset still ahead: when the bar must be drawn again. */
export function nextReset(map: Record<string, { resetsAt?: number }>, now: number): number | undefined {
  const ahead = Object.values(map)
    .map((q) => q.resetsAt)
    .filter((t): t is number => t !== undefined && t > now);
  return ahead.length ? Math.min(...ahead) : undefined;
}

/** "3:00 PM", or "Tue 9:00 AM" when the reset is more than a day away (a weekly limit). */
export function resetLabel(resetsAt: number, now: number, locale?: string): string {
  const d = new Date(resetsAt);
  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return resetsAt - now > 24 * 3600_000 ? `${d.toLocaleDateString(locale, { weekday: "short" })} ${time}` : time;
}

export function loadQuota(): QuotaMap {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    if (!v || typeof v !== "object") return {};
    const out: QuotaMap = {};
    for (const [cli, q] of Object.entries(v as Record<string, Partial<QuotaOut>>)) {
      if (typeof q?.at === "number") out[cli] = { at: q.at, ...(typeof q.resetsAt === "number" ? { resetsAt: q.resetsAt } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveQuota(map: QuotaMap): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    /* storage full or off: the bar only lasts until the app closes */
  }
}
