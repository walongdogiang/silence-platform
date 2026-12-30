import { isPlanningVerb } from "./chatMeta";
import type { ChatLine } from "./models";
import type { StepsView, StepWork } from "./types";

export type StepsLine = Extract<ChatLine, { kind: "steps" }>;

/**
 * The AI's new list of steps (`steps` event, T-348): one line per turn. It goes last, not where the old one was, so that the text
 * before and after the update stays two paragraphs (a `token` joins a `token` right before it, T-126). As with any tool call, the
 * thinking or planning that led to it is over.
 * With `clock` only the times are new (T-396): the list stays in its place, as this comes in the middle of a word, and after the error
 * of a turn that failed, which has to stay last (`attention.ts`).
 */
export function putSteps(lines: ChatLine[], { steps, current, intro, work, clock }: StepsView & { clock?: true }): ChatLine[] {
  const line: StepsLine = { kind: "steps", steps, current, ...(intro ? { intro } : {}), ...(work ? { work } : {}) };
  const from = lines.map((l) => l.kind).lastIndexOf("user") + 1;
  if (clock) {
    const at = lines.findIndex((l, i) => i >= from && l.kind === "steps");
    return at < 0 ? [...lines.slice(0, from), line, ...lines.slice(from)] : lines.map((l, i) => (i === at ? line : l));
  }
  const kept = lines.filter((l, i) => i < from || l.kind !== "steps");
  const last = kept.at(-1);
  if (last?.kind === "narrate" && (isPlanningVerb(last.verb ?? last.text) || /^Thinking$/i.test(last.verb ?? ""))) kept.pop();
  return [...kept, line];
}

/** The list of the turn the chat is in, if its AI sent one. */
export function stepsOfTurn(lines: ChatLine[]): StepsLine | undefined {
  for (let i = lines.length - 1; i >= 0 && lines[i]!.kind !== "user"; i--) {
    const l = lines[i]!;
    if (l.kind === "steps") return l;
  }
  return undefined;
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
