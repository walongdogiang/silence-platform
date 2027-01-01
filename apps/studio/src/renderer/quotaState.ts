// Which AI is out of quota, for the whole app (T-103.7, ADR 0007 Decision 8). Quota belongs to the account,
// not to a chat: a chat that finds Claude out tells every other chat. The core keeps it (`ai.limits`, T-415.2).

/** One AI that reported it is out: when (ms) and, when the CLI said, when its limit resets (ms). */
export type QuotaOut = { at: number; resetsAt?: number };
export type QuotaMap = Record<string, QuotaOut>;

/** The AI's entry while it is still out (past its reset time it is not). */
export function outNow(map: QuotaMap, cli: string, now: number): QuotaOut | undefined {
  const q = map[cli];
  return q && !(q.resetsAt !== undefined && q.resetsAt <= now) ? q : undefined;
}

/** Earliest reset still ahead: when the bar must be drawn again. */
export function nextReset(map: QuotaMap, now: number): number | undefined {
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
