import { isPlanningVerb } from "./chatMeta";
import type { ChatLine } from "./models";
import type { StepsView, StepWork } from "./types";

export type StepsLine = Extract<ChatLine, { kind: "steps" }>;

/**
 * The AI's new list of steps (`steps` event, T-348): one line per turn. It goes last, not where the old one was, so that the text
 * before and after the update stays two paragraphs (a `token` joins a `token` right before it, T-126). As with any tool call, the
 * thinking or planning that led to it is over. The same list again, with its last times at the end of a turn that failed, stays above
 * the error: what comes last tells how the turn ended (`attention.ts`).
 */
export function putSteps(lines: ChatLine[], { steps, current, intro, work }: StepsView): ChatLine[] {
  const from = lines.map((l) => l.kind).lastIndexOf("user") + 1;
  const kept = lines.filter((l, i) => i < from || l.kind !== "steps");
  const last = kept.at(-1);
  if (last?.kind === "narrate" && (isPlanningVerb(last.verb ?? last.text) || /^Thinking$/i.test(last.verb ?? ""))) kept.pop();
  const line: StepsLine = { kind: "steps", steps, current, ...(intro ? { intro } : {}), ...(work ? { work } : {}) };
  const was = lines.slice(from).find((l): l is StepsLine => l.kind === "steps");
  const same = was?.current === current && was.steps.length === steps.length && was.steps.every((s, i) => s === steps[i]);
  return same && last?.kind === "error" ? [...kept.slice(0, -1), line, last] : [...kept, line];
}

/** `40s`, `6m`, `1h 5m`: how long a step took. */
export function stepTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
}

/** Time of a step at `now`. */
export const workMs = (w: StepWork | null | undefined, now: number): number => (w ? w.ms + (w.since === undefined ? 0 : Math.max(0, now - w.since)) : 0);
