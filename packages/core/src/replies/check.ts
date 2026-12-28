// What may stand on a button under the AI's answer (T-390).
import { phoneText } from "../jobs/phone.js";
import { unseen } from "../permissions/approval.js";
import { MAX_REPLIES, MAX_REPLY_CHARS } from "./replies.js";

/** The replies as shown and sent, or what is wrong with the call (told to the AI). */
export function checkReplies(args: Record<string, unknown>): string[] | string {
  if (!Array.isArray(args.replies) || args.replies.some((x) => typeof x !== "string")) return "`replies` must be a list of short texts.";
  const items = (args.replies as string[]).map((x) => x.trim().replace(/ {2,}/g, " "));
  if (!items.length || items.some((x) => !x)) return `Send 1 to ${MAX_REPLIES} replies, none of them empty.`;
  if (items.length > MAX_REPLIES) return `At most ${MAX_REPLIES} replies: keep the likely ones.`;
  if (new Set(items.map((x) => x.toLowerCase())).size < items.length) return "Two replies are the same.";
  for (const x of items) {
    if (/[\n\r\t]/.test(x) || unseen(x)) return "A reply must be one line of plain text without hidden characters.";
    if ([...x].length > MAX_REPLY_CHARS) return `"${x.slice(0, 30)}…" is too long: at most ${MAX_REPLY_CHARS} characters. The options are explained in your answer.`;
    // The CLIs take these for a command, a file or a skill to load, not for words.
    if (/^[/!#]/.test(x) || /(^|\s)(@\S|\$[a-z_])/i.test(x)) return `"${x}" would not be read as plain words: no reply may start with / ! or #, or hold @name or $name.`;
    // The phone would show, and send, something else.
    if (phoneText(x) !== x) return "A reply looks like it holds a secret.";
  }
  return items;
}
