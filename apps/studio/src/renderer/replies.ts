// Buttons under the last answer (T-390, docs/frontend/chat.md → Nút trả lời nhanh): what the AI offered as the user's next message.
import { isPlanningVerb } from "./chatMeta";
import type { ChatLine } from "./models";
import type { ReplyOffer } from "./types";

/** The core refused a click: another message was there first, or the chat was rewound. Its words start with the code, as no other part of the error reaches the page. */
export const isReplyOver = (message: string): boolean => /\breply_over\b/.test(message);

/** What the last turn offers. Nothing below it: a message that failed, or a summary, ended that. */
export function offerOf(lines: ChatLine[]): ReplyOffer | undefined {
  const from = lines.map((l) => l.kind === "user" || l.kind === "summary").lastIndexOf(true);
  const turn = lines.slice(from + 1);
  const worked = turn.find((l) => l.kind === "worked");
  return worked?.kind === "worked" && !turn.some((l) => l.kind === "error") ? worked.replies : undefined;
}

/** The AI said more after its turn (Claude, when a background command ends): the buttons were about the answer before. */
export function withoutOffer(lines: ChatLine[]): ChatLine[] {
  for (let i = lines.length - 1; i >= 0 && lines[i]!.kind !== "user"; i--) {
    const l = lines[i]!;
    if (l.kind !== "worked" || !l.replies) continue;
    const { replies: _over, ...rest } = l;
    return [...lines.slice(0, i), rest, ...lines.slice(i + 1)];
  }
  return lines;
}

/**
 * The refused click leaves nothing: without the message drawn for it (`said`; the core counts the messages it has, so one more here would
 * move a later rewind) and without the buttons. What came in meanwhile stays.
 */
export function withoutClick(lines: ChatLine[], said: ChatLine, replyTo: string): ChatLine[] {
  const at = lines.indexOf(said);
  return lines
    .filter((l, i) => l !== said && !(at >= 0 && i === at + 1 && l.kind === "narrate" && isPlanningVerb(l.verb ?? l.text ?? "")))
    .map((l) => {
      if (l.kind !== "worked" || l.replies?.id !== replyTo) return l;
      const { replies: _over, ...rest } = l;
      return rest;
    });
}
