// A Claude session's own transcript (SDK `getSessionMessages`) as neutral history items (T-103.12):
// the core fills in `chat.jsonl` from it after it died mid-turn. Only the main conversation: entries of
// subagents (`parent_tool_use_id`) and text the harness injects as "user" are left out, but the core's "go on in the
// worktree": without it a turn cut off right after the move would look finished (T-359).
import { typedPrompt, type TranscriptMessage } from "../../metrics/metrics.js";
import { CONTINUE_TAG } from "../../sessions/split.js";
import type { HistoryItem } from "../types.js";
import { toToolCall } from "./toolMap.js";

type Block = { type?: string; text?: unknown; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown; is_error?: unknown };

const blocks = (message: unknown): Block[] => {
  const c = (message as { content?: unknown } | null)?.content;
  return Array.isArray(c) ? (c as Block[]) : [];
};

/** The core's "go on" message after a split (T-228), else null. */
function goOn(message: unknown): string | null {
  const c = (message as { content?: unknown } | null)?.content;
  const text = typeof c === "string" ? c : blocks(message).map((b) => (b.type === "text" ? String(b.text ?? "") : "")).join("");
  return text.trimStart().startsWith(CONTINUE_TAG) ? text : null;
}

/** History items of a Claude transcript, in order. `cwd` resolves tool paths as the live stream does. */
export function toHistory(messages: TranscriptMessage[], cwd: string): HistoryItem[] {
  // Tool results come later as "user" entries; a call with no result (cut off) counts as failed.
  const failed = new Map<string, boolean>();
  for (const m of messages) {
    if (m.type !== "user") continue;
    for (const b of blocks(m.message)) if (b.type === "tool_result" && typeof b.tool_use_id === "string") failed.set(b.tool_use_id, b.is_error === true);
  }
  const out: HistoryItem[] = [];
  for (const m of messages) {
    if (m.parent_tool_use_id) continue;
    if (m.type === "user") {
      const text = typedPrompt(m) ?? goOn(m.message);
      if (text !== null) out.push({ kind: "user", text, ...(m.uuid ? { ref: m.uuid } : {}) });
      continue;
    }
    if (m.type !== "assistant") continue;
    const msg = m.message as { id?: unknown; stop_reason?: unknown } | null;
    // Same id as the live `message` event: API message id, else the entry's uuid.
    const ref = String(msg?.id ?? m.uuid ?? "");
    const stop = typeof msg?.stop_reason === "string" ? msg.stop_reason : undefined;
    const text = blocks(m.message)
      .filter((b) => b.type === "text")
      .map((b) => String(b.text ?? ""))
      .join("\n");
    if (text.trim()) out.push({ kind: "assistant", text, ref, ...(stop ? { stop } : {}) });
    for (const b of blocks(m.message)) {
      if (b.type !== "tool_use" || typeof b.name !== "string") continue;
      const id = typeof b.id === "string" ? b.id : "";
      const input = b.input && typeof b.input === "object" ? (b.input as Record<string, unknown>) : {};
      const call = toToolCall({ toolName: b.name, input, toolUseId: id, cwd });
      out.push({ kind: "tool", name: call.name, args: call.args, ok: failed.get(id) === false, ref });
    }
  }
  return out;
}
