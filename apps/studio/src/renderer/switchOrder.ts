// The AIs a chat can go on with when its own is out (T-415.2), the one with the most left first.
import { outNow, type QuotaMap } from "./quotaState";
import { ringOf, type UseMap } from "./quotaUse";
import type { AiInfo, AiLimits, CliId } from "./types";

/** What the core says of every AI, as the bar, the ring and the model menu read it. */
export function readLimits(limits: AiLimits): { quota: QuotaMap; use: UseMap } {
  const time = (x: { resets_at?: number }) => (x.resets_at !== undefined ? { resetsAt: x.resets_at } : {});
  const all = Object.entries(limits);
  return {
    quota: Object.fromEntries(all.flatMap(([cli, { out }]) => (out ? [[cli, { at: out.at, ...time(out) }]] : []))),
    use: Object.fromEntries(all.flatMap(([cli, { use }]) => (use ? [[cli, { at: use.at, used: use.used, ...time(use) }]] : []))),
  };
}

/** `left`: whole percent, missing = not known. `out`: nothing left, and until when if it said so. */
export type SwitchTo = { id: CliId; name: string; left?: number; out?: { resetsAt?: number } };

/** Most left first, then those nobody knows about, then those that are out, the next to reset first. Without those that cannot answer: not installed, to be verified, signed out, or a chat just failed to start on it. */
export function switchOrder(ais: readonly AiInfo[], from: CliId, limits: AiLimits, now: number): SwitchTo[] {
  const { quota, use } = readLimits(limits);
  const rank = (x: SwitchTo) => (x.out ? 2 : x.left === undefined ? 1 : 0);
  return ais
    .filter((a) => a.id !== from && a.installed && !a.needsVerify && !a.signedOut && (limits[a.id]?.not_ready_until ?? 0) <= now)
    .map(({ id, name }): SwitchTo => {
      const r = ringOf(use, id, outNow(quota, id, now), now);
      if (r.tone === "full") return { id, name, out: r.resetsAt !== undefined ? { resetsAt: r.resetsAt } : {} };
      return { id, name, ...(r.pct !== undefined ? { left: 100 - r.pct } : {}) };
    })
    .sort((a, b) => rank(a) - rank(b) || (b.left ?? 0) - (a.left ?? 0) || (a.out?.resetsAt ?? Infinity) - (b.out?.resetsAt ?? Infinity) || 0);
}
