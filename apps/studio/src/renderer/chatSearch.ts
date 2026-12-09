// Full-text search of the chats' messages (T-180): the core's `session.search` answers, matched to the
// history's threads, and where to scroll once a hit's chat is open.
import type { ChatLine, ChatThread } from "./models";

/** Copy of `SessionSearchHit` in `packages/protocol` (Studio does not import it yet). */
export type SearchHit = {
  session_id: string;
  /** User message number (0-based) of the hit's turn; -1 = none. */
  msg: number;
  role: "user" | "assistant";
  before: string;
  match: string;
  after: string;
  ts: string;
};
export type SearchResult = { hits: SearchHit[]; truncated: boolean };

/** Shortest query searched in messages (the core refuses shorter ones too). */
export const MSG_SEARCH_MIN = 2;
export const MSG_SEARCH_MAX = 200;
export const MSG_SEARCH_LIMIT = 50;
/** Wait after the last key before asking the core. */
export const MSG_SEARCH_DEBOUNCE_MS = 250;

/** The query sent to the core, or "" when it is too short to search messages. */
export function messageQuery(q: string): string {
  const t = q.trim().replace(/\s+/g, " ");
  return t.length >= MSG_SEARCH_MIN ? t.slice(0, MSG_SEARCH_MAX) : "";
}

/** Chats of `workspace` that can have messages, by core session id (archived included). */
export function searchScope(threads: ChatThread[], workspace: string): Map<string, ChatThread> {
  const out = new Map<string, ChatThread>();
  // Started = has had a message (`ChatHistoryPanel.chatStarted`): chats not sent yet have nothing to find.
  for (const t of threads) if (t.workspace === workspace && t.sessionId && (t.started || t.lines.length > 0)) out.set(t.sessionId, t);
  return out;
}

/** Hits with the thread they open; hits of chats no longer in the history are dropped. */
export function hitRows(hits: SearchHit[], scope: Map<string, ChatThread>): { hit: SearchHit; thread: ChatThread }[] {
  return hits.flatMap((hit) => {
    const thread = scope.get(hit.session_id);
    return thread ? [{ hit, thread }] : [];
  });
}

const MARKS = /\p{M}/gu;

/** Lower case, accents dropped, `đ` → `d` (same rule as the core's search). */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(MARKS, "").toLowerCase().replace(/đ/g, "d");
}

/** Index in `lines` of user message number `msg` (0-based); -1 when there is none. */
export function userLineAt(lines: ChatLine[], msg: number): number {
  if (msg < 0) return -1;
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== "user") continue;
    if (n === msg) return i;
    n++;
  }
  return -1;
}

/** Where a clicked hit scrolls: chat `threadId`, user message `msg`, the phrase to find in it. */
export type Reveal = { threadId: string; msg: number; role: "user" | "assistant"; query: string; nonce: number };
