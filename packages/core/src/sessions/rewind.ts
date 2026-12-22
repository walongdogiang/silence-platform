// Rewind / fork points in a Claude transcript (T-032.3). The UI cuts a chat before its user message
// number `keep` (0-based, `text` = that message); Claude resumes "at" a transcript uuid, so the cut
// becomes: the prompt's own uuid (file checkpoint) and the uuid of the entry just before it.
import { typedPrompt, type TranscriptMessage } from "../metrics/metrics.js";
import type { ChatRecord } from "../store/chatLog.js";
import { redact } from "../store/redact.js";

export interface CutPoint {
  /** Uuid of the dropped prompt: Claude's file checkpoint for that turn. */
  userUuid: string;
  /** Last entry kept (resume at it); absent when nothing is kept (cut before the first prompt). */
  beforeUuid?: string;
}

/**
 * Where to cut `messages` before prompt number `keep`. `text` (the UI's copy of that prompt) must
 * start the prompt Claude has, since the core may append context to what the user typed; the chat's own copy is redacted.
 * `null` when no such prompt exists or the text does not match (the UI and Claude disagree).
 */
export function cutPoint(messages: TranscriptMessage[], keep: number, text?: string): CutPoint | null {
  if (!Number.isInteger(keep) || keep < 0) return null;
  let seen = 0;
  for (let i = 0; i < messages.length; i++) {
    const typed = typedPrompt(messages[i]!);
    if (typed === null) continue;
    if (seen++ < keep) continue;
    const uuid = messages[i]!.uuid;
    if (!uuid) return null;
    if (text !== undefined && text.trim() && !typed.trim().startsWith(text.trim()) && !redact(typed).trim().startsWith(redact(text).trim())) return null;
    const before = [...messages.slice(0, i)].reverse().find((m) => m.uuid)?.uuid;
    return { userUuid: uuid, ...(keep > 0 && before ? { beforeUuid: before } : {}) };
  }
  return null;
}

/** Where the chat's cut falls in its CLI's own history, which lacks the messages no AI got. */
export interface CliCut {
  /** Prompts the CLI keeps. */
  keep: number;
  /** First turn it loses. */
  turn: number;
  /** Text of that turn's message, to check against the CLI's. */
  text?: string;
}

/**
 * `keep` / `text` (the client's count and copy of the first message dropped, turn `from`) as the CLI sees them
 * (T-269). `null` = it loses nothing: only messages it never got are dropped. "mismatch" = the picked message is
 * one of those and `text` is not its text.
 */
export function cliCut(records: ChatRecord[], from: number, keep: number, text?: string): CliCut | null | "mismatch" {
  const users = records.flatMap((r) => (r.type === "user" ? [r] : []));
  const picked = users.find((r) => r.turn >= from);
  // `chat.jsonl` is redacted (an old record maybe by fewer patterns), the client's copy is not.
  if (picked?.undelivered && text?.trim() && !redact(picked.text).trim().startsWith(redact(text).trim())) return "mismatch";
  const first = users.find((r) => r.turn >= from && !r.undelivered);
  if (picked && !first) return null;
  const unseen = users.filter((r) => r.turn < from && r.undelivered).length;
  return { keep: Math.max(0, keep - unseen), turn: first?.turn ?? from, text: first === picked ? text : first?.text };
}
