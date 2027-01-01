// The phone picked another AI for a chat that stopped at a usage limit (T-415.5): the chat's pick here follows it.
import type { PendingSnapshot, LiveMark } from "./pendingRestore";
import type { ChatThread } from "./models";

export type PhonePick = { session_id: string; cli: string; request: string };

/** As its turn ran: on that AI's own default, not on what Settings has for it. */
export function withPhonePick(threads: ChatThread[], p: PhonePick): ChatThread[] {
  return threads.map((x) => (x.sessionId === p.session_id ? { ...x, cli: p.cli, model: "auto", effort: "auto" } : x));
}

/** The picks of the answer, but not of a chat that told a newer one while the call was out. */
export function restorePicks(snap: Pick<PendingSnapshot, "seq" | "phone_picks">, live: LiveMark[]): PhonePick[] {
  return (snap.phone_picks ?? []).filter((p) => !live.some((m) => m.type === "phone_pick" && m.session_id === p.session_id && m.seq > snap.seq));
}
