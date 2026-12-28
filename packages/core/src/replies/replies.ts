// Buttons under the AI's answer (T-390): short replies the AI offers when its answer leaves the user something to choose. One core
// tool for every CLI; an AI without it, or that does not call it, has no buttons. A click sends the words shown, as the user's message.
// Types only are imported here: the adapters take their words from this file, and what `check.ts` needs leads back to them.
import type { CoreTool } from "../backends/types.js";
import type { ChatRecord } from "../store/chatLog.js";

export const REPLIES_TOOL = "suggest_replies";
export const MAX_REPLIES = 4;
/** What is shown is what is sent, so a longer one is refused, not cut. */
export const MAX_REPLY_CHARS = 60;

/** What stands under the last answer. `id`: which answer a click belongs to. */
export interface Offer {
  id: string;
  items: string[];
}

/** Why a sub-agent may not offer any. */
export const REPLIES_MAIN_ONLY = "Only the main agent talks to the user. Put the choice in your report instead.";

/** Part of the system prompt: when to use the tool. A Codex chat opened before the tool existed is resumed without it. */
export const REPLIES_HINT = [
  "If you have the `suggest_replies` tool: before every final answer, also a short one or one without any other tool call, check whether it ends with a question to the user, offers options or needs their go-ahead.",
  "If it does, your next action is one `suggest_replies` call, and only then you write the answer. If it leaves nothing for the user to decide, do not call it.",
  "Give it 1 to 4 short replies in the user's language, the one you recommend first, such as the name of each option. 5ilence shows them as buttons under the answer, and a click sends the button's words as the user's next message.",
  "The answer still asks the question and names the options in full, because the buttons may not be shown; it does not mention the buttons.",
  "When you cannot finish without an answer, use your question tool instead, not both.",
].join(" ");

/**
 * For a CLI that forgets the hint by the time it answers, said again with each message (Codex, measured 2026-12-28: 2 of 8 choices
 * without it, 18 of 18 with it). No "if you have the tool": with those words it was 8 of 12.
 */
export const REPLIES_NOTE = "If your final answer to this message ends with a question, offers options or needs the user's go-ahead, call `suggest_replies` right before you write it.";

/** Added to a message the core sends in the middle of a turn, when it made the buttons go. */
export const REPLIES_AGAIN = "\n\nThe replies you offered with `suggest_replies` are no longer shown: call it again before your final answer if the user still has something to choose.";

export function repliesTool(offer: (args: Record<string, unknown>) => string[] | string): CoreTool {
  return {
    name: REPLIES_TOOL,
    description:
      "Call this right before a final answer that ends with a question, offers options or needs the user's go-ahead: it puts short replies as buttons under that answer. A click sends the button's words as the user's next message. " +
      "Nothing is run or approved by this tool, and you get no answer from it: end your turn with your answer. A second call replaces the first.",
    params: {
      replies: {
        type: "string[]",
        required: true,
        description: `1 to ${MAX_REPLIES} replies in the user's words and language, the recommended one first, e.g. "Merge it", "Not yet". One line each, at most ${MAX_REPLY_CHARS} characters, no numbering.`,
      },
    },
    run: async (args) => {
      const r = offer(args);
      return typeof r === "string" ? { text: r, isError: true } : { text: "They will be shown under your answer. Now write it, with the question and the options in full." };
    },
  };
}

/** What stands under the last answer of a chat, from its records. A message no AI got (T-269) changes nothing; what the AI said by itself after the turn does. */
export function offerIn(chat: ChatRecord[]): Offer | null {
  const unsent = new Set(chat.flatMap((r) => (r.type === "user" && r.undelivered ? [r.turn] : [])));
  for (let i = chat.length - 1; i >= 0; i--) {
    const r = chat[i]!;
    if ((r.type !== "turn_end" && r.type !== "user" && r.type !== "assistant") || unsent.has(r.turn)) continue;
    return (r.type === "turn_end" && r.replies) || null;
  }
  return null;
}
