// A Codex thread's own history (`thread/read` with `includeTurns`) as neutral history items (T-123):
// the core fills in `chat.jsonl` from it after it died mid-turn. Items have the same shape and ids as
// the live `item/completed` (checked on 0.173.0), so tool calls map through the live `itemStart`.
import type { HistoryItem } from "../types.js";
import { withoutAlias } from "./sharedMcp.js";
import { itemEnd, itemStart } from "./toolMap.js";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Text the adapter sent itself, not the user: the note before a Plan prompt (`PLAN_TURN_NOTE`), why a file change was refused (`REFUSED_HEAD`). */
export type IsAdapterText = (text: string) => boolean;

/** History items of a thread's turns, in order. A completed turn ends with `stop: "end_turn"`. */
export function toCodexHistory(turns: unknown, isAdapterText: IsAdapterText = () => false): HistoryItem[] {
  const out: HistoryItem[] = [];
  for (const turn of Array.isArray(turns) ? (turns as Array<Record<string, unknown>>) : []) {
    let lastAnswer: (HistoryItem & { kind: "assistant" }) | undefined;
    let lastWasAnswer = false;
    const items = Array.isArray(turn.items) ? (turn.items as Array<Record<string, unknown>>) : [];
    for (const item of items) {
      const id = str(item.id);
      if (item.type === "userMessage") {
        const content = Array.isArray(item.content) ? (item.content as Array<Record<string, unknown>>) : [];
        const text = content
          .filter((c) => c.type === "text" && !isAdapterText(str(c.text)))
          .map((c) => str(c.text))
          .join("\n");
        // Nothing but the adapter's own text: not a message of the user (T-274).
        if (content.length && content.every((c) => c.type === "text" && isAdapterText(str(c.text)))) continue;
        out.push({ kind: "user", text, ...(id ? { ref: id } : {}) });
        lastWasAnswer = false;
        continue;
      }
      if (item.type === "agentMessage") {
        if (!str(item.text).trim()) continue;
        lastAnswer = { kind: "assistant", text: str(item.text), ref: id };
        out.push(lastAnswer);
        lastWasAnswer = true;
        continue;
      }
      if (item.type === "dynamicToolCall") {
        // Core tools (`delegate`) and the adapter's `submit_plan`, as the live `tool.start` names them.
        const args = item.arguments && typeof item.arguments === "object" ? (item.arguments as Record<string, unknown>) : {};
        out.push({ kind: "tool", name: str(item.tool), args: str(item.tool) === "submit_plan" ? { markdown: str(args.markdown) } : args, ok: item.success !== false && str(item.status) !== "failed", ref: id });
        lastWasAnswer = false;
        continue;
      }
      const start = itemStart(withoutAlias(item));
      if (!start) continue;
      const end = itemEnd(item);
      out.push({ kind: "tool", name: start.name, args: start.args, ok: end?.ok ?? false, ref: id, ...(end?.untrusted ? { untrusted: true as const } : {}) });
      lastWasAnswer = false;
    }
    if (str(turn.status) === "completed" && lastAnswer && lastWasAnswer) lastAnswer.stop = "end_turn";
  }
  return out;
}
