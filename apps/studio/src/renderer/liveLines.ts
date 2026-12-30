/**
 * What an AI does, as it comes from the core, made into lines of a conversation: for the chats (`App.tsx`) and for a child AI
 * (`components/ChildAiView.tsx`, T-372.7).
 */
import { isPlanningVerb, narrateFromLine, narrateToPast, narrateToolLive, parseNarrateLegacy } from "./chatMeta";
import type { ChatLine } from "./models";
import { withoutOffer } from "./replies";
import { appendThinkingText, sealThoughtMs } from "./turnMeta";
import type { ChildAiEvent } from "./types";

/** `thoughtAt`: when the thought that is being written began, 0 = none; kept here. The result is for a state setter, and pure. */
export function liveLine(ev: ChildAiEvent, tr: { thoughtAt: number }): (lines: ChatLine[]) => ChatLine[] {
  if (ev.type === "tool_end") return (xs) => [...xs, { kind: "tool", name: ev.name, output: ev.output }];
  if (ev.type === "thinking") {
    const started = (tr.thoughtAt ||= Date.now());
    return (xs) => appendThinkingText(xs, ev.text, started);
  }
  const thought = tr.thoughtAt;
  tr.thoughtAt = 0;
  if (ev.type === "token")
    return (xs) => {
      const base = thought ? sealThoughtMs(withoutOffer(xs), thought) : withoutOffer(xs);
      const last = base[base.length - 1];
      if (last?.kind === "token") return [...base.slice(0, -1), { kind: "token", text: last.text + ev.text }];
      return [...base, { kind: "token", text: ev.text }];
    };
  const step = { ...narrateToolLive(ev.name, ev.input), at: Date.now() };
  return (xs) => {
    const next = thought ? [...sealThoughtMs(xs, thought)] : [...xs];
    const last = next[next.length - 1];
    if (last?.kind === "narrate" && (isPlanningVerb(last.verb ?? last.text) || /^Thinking$/i.test(last.verb ?? ""))) {
      next[next.length - 1] = { kind: "narrate", ...step };
      return next;
    }
    if (last?.kind === "narrate") {
      const prev = last.verb ? narrateFromLine(last) : parseNarrateLegacy(last.text ?? "");
      if (!isPlanningVerb(prev.verb) && !/^Thought$/i.test(prev.verb) && !/^Thinking$/i.test(prev.verb)) next[next.length - 1] = { kind: "narrate", ...narrateToPast(prev) };
    }
    next.push({ kind: "narrate", ...step });
    return next;
  };
}
