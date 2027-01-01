// What `session.history` gives of a chat: its last records, for a client that draws it.
import { PHONE_FILES } from "../jobs/publish.js";
import type { ChatRecord } from "../store/chatLog.js";

/** `session.history` (T-015): conversation records only, the last 200 by default (at most 1000)… */
export const HISTORY_TYPES: ReadonlySet<string> = new Set(["user", "assistant", "tool", "turn_end"]);
const HISTORY_DEFAULT_RECORDS = 200;
const HISTORY_MAX_RECORDS = 1000;
/** …and at most ~1 MiB of JSON, far below the 8 MiB a remote client may lag behind (api/remote.ts). */
const HISTORY_MAX_CHARS = 1024 * 1024;

/** The last records for a client that draws the chat. A message no AI got is not shown: the phone that sent it keeps the text in its box (T-269). */
/** `phone`: also the files each turn changed (T-327.7), of which it gets the first `PHONE_FILES`. */
export function shownRecords(chat: ChatRecord[], max?: unknown, phone = false): ChatRecord[] {
  const limit = typeof max === "number" && max >= 1 ? Math.min(Math.floor(max), HISTORY_MAX_RECORDS) : HISTORY_DEFAULT_RECORDS;
  const unsent = new Set(chat.flatMap((r) => (r.type === "user" && r.undelivered ? [r.turn] : [])));
  const all = chat.filter((r) => (HISTORY_TYPES.has(r.type) || (phone && r.type === "turn_files")) && !("turn" in r && unsent.has(r.turn)));
  const records: ChatRecord[] = [];
  let bytes = 0;
  for (let i = all.length - 1; i >= 0 && records.length < limit; i--) {
    const r = all[i]!;
    bytes += JSON.stringify(r.type === "turn_files" ? r.files.slice(0, PHONE_FILES) : r).length;
    if (bytes > HISTORY_MAX_CHARS && records.length) break;
    records.push(all[i]!);
  }
  return records.reverse();
}
