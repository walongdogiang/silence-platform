// The reviewers of one chat (T-133): 0–3 AIs, each with one of its own models (never "Default") and an
// optional effort. A chat keeps its list on its `ChatThread`; a new chat copies Settings →
// AI roles → "Reviews changes by itself" (empty by default: no review). Sent as `reviewers` on every `session.prompt`.
import { isAiId } from "./ais";
import { isEffort } from "./effort";
import type { ReviewerPick } from "./types";

export const MAX_REVIEWERS = 3;

/** A stored list with bad rows dropped: no AI, no model or "auto", the same AI + model twice; at most 3. An AI that is gone stays. */
export function normalizeReviewers(raw: unknown): ReviewerPick[] {
  if (!Array.isArray(raw)) return [];
  const out: ReviewerPick[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r !== "object" || !isAiId(r.cli)) continue;
    const model = typeof r.model === "string" ? r.model.trim() : "";
    if (!model || model === "auto" || out.some((x) => x.cli === r.cli && x.model === model)) continue;
    out.push({ cli: r.cli, model, ...(isEffort(r.effort) && r.effort !== "auto" ? { effort: r.effort } : {}) });
    if (out.length === MAX_REVIEWERS) break;
  }
  return out;
}

const partial = new WeakSet<object>();
/** The core gave its fixed list, because the AI has not told its own yet: a model that is not in it may still be offered. */
export function markPartial<L extends object>(list: L): L {
  partial.add(list);
  return list;
}

/**
 * True when the AI's model list has loaded (not empty) and a saved reviewer's model is not in it: the AI
 * dropped that model, so the review would fail. An unloaded or empty list says nothing (T-187).
 */
export function isStaleModel(offered: ReadonlyArray<{ id: string }> | undefined, model: string): boolean {
  return !!offered?.length && !partial.has(offered) && !offered.some((m) => m.id === model);
}

/** The chat's list; a chat saved before T-133 has none (no review). */
export function threadReviewers(t: { reviewers?: unknown } | undefined): ReviewerPick[] {
  return normalizeReviewers(t?.reviewers);
}

/** Add `r` at the end (ignored when the list is full or already has that AI + model). */
export function addReviewer(list: ReviewerPick[], r: ReviewerPick): ReviewerPick[] {
  return normalizeReviewers([...list, r]);
}

/** Replace row `i` (a duplicate of another row is dropped). */
export function setReviewer(list: ReviewerPick[], i: number, r: ReviewerPick): ReviewerPick[] {
  return normalizeReviewers(list.map((x, j) => (j === i ? r : x)));
}

export function removeReviewer(list: ReviewerPick[], i: number): ReviewerPick[] {
  return list.filter((_, j) => j !== i);
}
