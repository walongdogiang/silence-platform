import { isPlanningVerb } from "./chatMeta";
import type { ChatLine } from "./models";

export type StepsLine = Extract<ChatLine, { kind: "steps" }>;

/**
 * The AI's new list of steps (`steps` event, T-348): one line per turn. It goes last, not where the old one was, so that the text
 * before and after the update stays two paragraphs (a `token` joins a `token` right before it, T-126). As with any tool call, the
 * thinking or planning that led to it is over.
 */
export function putSteps(lines: ChatLine[], list: { steps: string[]; current: number }): ChatLine[] {
  const from = lines.map((l) => l.kind).lastIndexOf("user") + 1;
  const kept = lines.filter((l, i) => i < from || l.kind !== "steps");
  const last = kept.at(-1);
  if (last?.kind === "narrate" && (isPlanningVerb(last.verb ?? last.text) || /^Thinking$/i.test(last.verb ?? ""))) kept.pop();
  return [...kept, { kind: "steps", steps: list.steps, current: list.current }];
}
