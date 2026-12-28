// Chats whose last turn was cut off when 5ilence went away (T-359), as the core tells them (`session.cut_off`).
import type { ChatLine } from "./models";
import type { CutOffChat } from "./types";

const bare = (s: string) => s.replace(/\s+/g, "");
/** `text` up to where `answer` begins in its last words (all of it, or a part that was cut), else null. */
function beforeCut(text: string, answer: string): string | null {
  for (let i = 0; i < text.length; i++) {
    // Studio joins messages that follow each other: an answer begins at the start or after the end of a sentence.
    if (i > 0 && !/[.!?:)\]`*\n]/.test(text[i - 1]!)) continue;
    const tail = bare(text.slice(i));
    // Marks alone (the end of a bold sentence) are not the start of anything.
    if (/[\p{L}\p{N}]/u.test(tail) && answer.startsWith(tail)) return text.slice(0, i);
  }
  return null;
}

/** Lines that close a turn on the screen: what is filled in goes before them. */
const END: ReadonlySet<ChatLine["kind"]> = new Set(["error", "worked"]);

/** Is `answer` in `said`? Where the core masked a secret, the screen has it in full. */
function has(said: string, answer: string): boolean {
  let at = 0;
  for (const part of answer.split("[REDACTED]").map(bare)) {
    const i = said.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  return at > 0;
}

/**
 * `lines` with what the AI said in the turn that was cut off and Studio had not saved. Steps the user saw stay as they are.
 * Calling it again changes nothing; the same array comes back when nothing is missing.
 */
export function withMissing(lines: ChatLine[], cut: Pick<CutOffChat, "text" | "answers">): ChatLine[] {
  const at = lines.map((l) => l.kind).lastIndexOf("user");
  const asked = lines[at];
  // Another message than the core has: its text was masked there, or Studio was cut off before it saved it. Do not guess.
  if (asked?.kind !== "user" || bare(asked.text) !== bare(cut.text)) return lines;
  const next = [...lines];
  let changed = false;
  for (const answer of cut.answers) {
    const said = bare(next.slice(at + 1).map((l) => (l.kind === "token" ? l.text : "")).join(""));
    if (!bare(answer) || has(said, answer)) continue;
    changed = true;
    let end = next.length;
    while (end > at + 1 && END.has(next[end - 1]!.kind)) end--;
    const last = next[end - 1];
    if (last?.kind === "token") {
      const before = beforeCut(last.text, bare(answer));
      next[end - 1] = { kind: "token", text: before === null ? `${last.text}\n\n${answer}` : before + answer };
    } else next.splice(end, 0, { kind: "token", text: answer });
  }
  return changed ? next : lines;
}
