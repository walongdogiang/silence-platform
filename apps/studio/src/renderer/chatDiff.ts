// The diff card belongs to the chat whose turn made it (T-142): deleting or leaving that chat
// must not show its card in the chat that comes up next.
import type { Diff } from "./models";

export type ChatDiff = { sessionId: string; diff: Diff };

/** The diff to show in the open chat `sessionId`: only one made in that chat. */
export function diffFor(d: ChatDiff | null, sessionId: string): Diff | null {
  return d && d.sessionId === sessionId ? d.diff : null;
}
