// Rewind / fork points in a Claude transcript (T-032.3). The UI cuts a chat before its user message
// number `keep` (0-based, `text` = that message); Claude resumes "at" a transcript uuid, so the cut
// becomes: the prompt's own uuid (file checkpoint) and the uuid of the entry just before it.
import { typedPrompt, type TranscriptMessage } from "../metrics/metrics.js";

export interface CutPoint {
  /** Uuid of the dropped prompt: Claude's file checkpoint for that turn. */
  userUuid: string;
  /** Last entry kept (resume at it); absent when nothing is kept (cut before the first prompt). */
  beforeUuid?: string;
}

/**
 * Where to cut `messages` before prompt number `keep`. `text` (the UI's copy of that prompt) must
 * start the prompt Claude has, since the core may append context to what the user typed.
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
    if (text !== undefined && text.trim() && !typed.trim().startsWith(text.trim())) return null;
    const before = [...messages.slice(0, i)].reverse().find((m) => m.uuid)?.uuid;
    return { userUuid: uuid, ...(keep > 0 && before ? { beforeUuid: before } : {}) };
  }
  return null;
}
