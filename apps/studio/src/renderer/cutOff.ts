// Chats whose last turn was cut off when 5ilence went away (T-359), as the core tells them (`session.cut_off`).
import type { ChatLine } from "./models";
import type { CutOffChat } from "./types";

const bare = (s: string) => s.replace(/\s+/g, "");
/** In place of a secret in what the core wrote down; the screen has it in full. */
export const MASK = "[REDACTED]";
/** What the core masks looks so (`packages/core/src/store/redact.ts`), roughly: a key block, a name and its value, a long word or one with a digit. */
export const SECRET = /-----BEGIN |[:=]\s*\S{8}|bearer\s+\S|(?=\S*\d)\S{8}|\S{16}/i;

/** Is `text` the beginning of `answer` (`bare`)? */
function begins(text: string, answer: string): boolean {
  const tail = bare(text);
  const [first, ...parts] = answer.split(MASK) as [string, ...string[]];
  if (!parts.length || tail.length <= first.length) return first.startsWith(tail);
  if (!tail.startsWith(first)) return false;
  let at = first.length;
  for (const part of parts) {
    const i = part ? tail.indexOf(part, at) : -1;
    if (i >= 0) {
      at = i + part.length;
      continue;
    }
    // It stops in what is behind the secret, or in the secret: a word with a sign or a digit in it, or any sentence would do.
    const rest = tail.slice(at);
    for (let n = Math.min(part.length, rest.length - 1); n > 2; n--) if (rest.endsWith(part.slice(0, n))) return true;
    return /[:=\d]/.test(rest) && !/[.!?]$/.test(rest);
  }
  return at === tail.length;
}

/** `text` up to where `answer` begins in its last words (all of it, or a part that was cut), else null. */
function beforeCut(text: string, answer: string): string | null {
  for (let i = 0; i < text.length; i++) {
    // Studio joins messages that follow each other: an answer begins at the start or after the end of a sentence.
    if (i > 0 && !/[.!?:)\]`*\n]/.test(text[i - 1]!)) continue;
    const tail = text.slice(i);
    // Marks alone (the end of a bold sentence) are not the start of anything.
    if (/[\p{L}\p{N}]/u.test(tail) && begins(tail, answer)) return text.slice(0, i + tail.search(/\S/));
  }
  return null;
}

/** Lines that close a turn on the screen: what is filled in goes before them. */
const END: ReadonlySet<ChatLine["kind"]> = new Set(["error", "worked"]);

/** Is `answer` in `text`? */
function has(text: string, answer: string): boolean {
  const parts = answer.split(MASK).map(bare);
  // Nothing but a secret.
  if (parts.every((part) => !part)) return text.includes(MASK) || SECRET.test(text);
  const said = bare(text);
  let at = 0;
  for (const part of parts) {
    const i = said.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  return true;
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
    const said = next.slice(at + 1).flatMap((l) => (l.kind === "token" ? [l.text] : [])).join("\n");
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
