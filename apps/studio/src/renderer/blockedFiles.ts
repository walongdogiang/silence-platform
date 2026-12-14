/** Files the agent was refused writing in one turn (T-218, `file_blocked`). */
import type { ChatLine } from "./models";

export type BlockedFile = Extract<ChatLine, { kind: "blocked_file" }>;

const key = (p: string) => p.split("\\").join("/").toLowerCase();

/** Adds `b` to the turn's list: one entry per file, the latest refusal wins and moves to the end. */
export function addBlocked(list: BlockedFile[] | undefined, b: BlockedFile): BlockedFile[] {
  return [...(list ?? []).filter((x) => key(x.path) !== key(b.path)), b];
}

/** First line of the core's reason, at most 140 characters. */
export function blockedReason(reason: string): string {
  const first = reason.split(/\r?\n/).find((l) => l.trim())?.trim() ?? "";
  return first.length > 140 ? `${first.slice(0, 139)}…` : first;
}
