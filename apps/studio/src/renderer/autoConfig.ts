// Spend per chat (from `cost` events), shown in the composer's context report. The Auto model presets
// and the per-session budget cap that lived here went with the Rust Engine (T-034); the slot split stays
// so spend saved by earlier versions still loads.

/** Slots of the Engine-era Auto router; only used to split old spend records. */
export type AutoSlot = "small" | "strong" | "frontier";

export const AUTO_SLOTS: AutoSlot[] = ["frontier", "strong", "small"];

/** Spend of the current session split by Auto slot (from `cost` events). */
export type SlotSpend = { usd: number; baseline: number; bySlot: Record<AutoSlot, number> };

export const EMPTY_SPEND: SlotSpend = { usd: 0, baseline: 0, bySlot: { frontier: 0, strong: 0, small: 0 } };

export function addSpend(
  s: SlotSpend,
  ev: { usd: number; slot?: string; baseline_usd?: number },
): SlotSpend {
  const slot = AUTO_SLOTS.includes(ev.slot as AutoSlot) ? (ev.slot as AutoSlot) : null;
  return {
    usd: s.usd + ev.usd,
    baseline: s.baseline + (ev.baseline_usd && ev.baseline_usd > 0 ? ev.baseline_usd : ev.usd),
    bySlot: slot ? { ...s.bySlot, [slot]: s.bySlot[slot] + ev.usd } : s.bySlot,
  };
}

export function fmtUsd(v: number): string {
  if (v === 0) return "$0";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(2)}`;
}

const SPEND_KEY = "silence.auto.spend.v1";

function isSpend(v: unknown): v is SlotSpend {
  const s = v as SlotSpend;
  return Boolean(s) && typeof s.usd === "number" && typeof s.baseline === "number" && typeof s.bySlot === "object";
}

/** Spend per chat thread, shown in the context report (kept across restarts). */
export function loadSpend(): Record<string, SlotSpend> {
  try {
    const v = JSON.parse(localStorage.getItem(SPEND_KEY) ?? "{}") as Record<string, unknown>;
    const out: Record<string, SlotSpend> = {};
    for (const [k, x] of Object.entries(v ?? {})) if (isSpend(x)) out[k] = x;
    return out;
  } catch {
    return {};
  }
}

/** Keep the 200 most recent threads only (`keep` = live thread ids, newest first). */
export function saveSpend(all: Record<string, SlotSpend>, keep?: string[]) {
  try {
    const ids = keep ? keep.slice(0, 200) : Object.keys(all);
    const out: Record<string, SlotSpend> = {};
    for (const id of ids) if (all[id]) out[id] = all[id];
    localStorage.setItem(SPEND_KEY, JSON.stringify(out));
  } catch {
    /* storage blocked */
  }
}
