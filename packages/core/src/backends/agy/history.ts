// An agy session's own history, as `session/load` replays it (T-123), in neutral history items: the core
// fills in `chat.jsonl` from it after it died mid-turn. Checked on agy 1.5.25: the replay is
// `user_message_chunk`, `agent_message_chunk` and one `tool_call` per call with its final status, with no
// message ids and no stop reason. Text is cut into messages as the live stream does (`flushMessage`), so
// the core matches an answer it already wrote by its text; ids here are only `history:<n>`.
import type { HistoryItem } from "../types.js";
import type { AcpToolCall } from "./acp.js";
import { shown } from "./toolMap.js";

/** Start of the prompt the adapter sends itself after refused calls: part of the same turn, not a typed prompt. */
export const DENIED_PROMPT_HEAD = "5ilence refused these calls:";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** History items of replayed `session/update` payloads (`update` objects), in order. */
export function toAgyHistory(updates: Array<Record<string, unknown>>): HistoryItem[] {
  const out: HistoryItem[] = [];
  let n = 0;
  let answer = "";
  let prompt: string | null = null;
  const calls = new Map<string, HistoryItem & { kind: "tool" }>();
  const flushAnswer = () => {
    if (answer.trim()) out.push({ kind: "assistant", text: answer, ref: `history:${++n}` });
    answer = "";
  };
  const flushPrompt = () => {
    if (prompt !== null && !prompt.startsWith(DENIED_PROMPT_HEAD)) out.push({ kind: "user", text: prompt });
    prompt = null;
  };
  for (const u of updates) {
    const text = (u.content as { type?: string; text?: string } | undefined)?.type === "text" ? str((u.content as { text?: string }).text) : "";
    switch (u.sessionUpdate) {
      case "user_message_chunk":
        flushAnswer();
        prompt = (prompt ?? "") + text;
        break;
      case "agent_message_chunk":
        flushPrompt();
        answer += text;
        break;
      case "tool_call":
      case "tool_call_update": {
        const t = u as AcpToolCall;
        const id = str(t.toolCallId);
        if (!id || !t.kind) break;
        flushPrompt();
        flushAnswer();
        const done = t.status === "completed" || t.status === "failed";
        // One item per call; a later update of the same call only settles whether it worked.
        const prev = calls.get(id);
        if (prev) {
          if (done) prev.ok = t.status === "completed";
          break;
        }
        const s = shown(t);
        const item = { kind: "tool" as const, name: s.name, args: s.args, ok: t.status === "completed", ref: `history:${id}` };
        calls.set(id, item);
        out.push(item);
        break;
      }
      default:
        break; // thoughts, plans, commands, session info: not part of the chat
    }
  }
  flushPrompt();
  flushAnswer();
  return out;
}
