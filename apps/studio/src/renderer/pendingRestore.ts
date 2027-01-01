// T-213: after Studio's page reloads (Ctrl+R, or main reloads it after a crash) the renderer asks the core
// again (`session.pending`) for the turns still running, the cards still waiting and the plans not yet answered
// (T-214). Events that came in while that call was out are compared by the core's event number (`seq`): one the answer already counts
// (seq ≤ the answer's) changes nothing, a newer one wins over the answer.

import type { SessionMode } from "./modes";
import type { ChatBackground, LimitWait, WaitingMessage } from "./types";

/** `session.pending` answer (core `SessionManager.pending`). */
export interface PendingSnapshot {
  /** Each chat's work mode (T-216); missing from an older core. */
  modes?: Array<{ session_id: string; mode: SessionMode }>;
  seq: number;
  running: Array<{ session_id: string; started_at: number }>;
  cards: Array<{ session_id: string; event: { type: string; request_id: string } }>;
  /** Plans shown and not yet answered (T-214); missing from an older core. */
  plans?: Array<{ session_id: string; markdown: string }>;
  /** What the phone sent and has not gone out (T-327.6), also in chats that are not open in the core. */
  waiting?: Array<{ session_id: string; messages: WaitingMessage[] }>;
  /** Chats that stopped at a usage limit (T-415.1), also those that are not open in the core; missing from an older core. */
  limit_waits?: Array<{ session_id: string; wait: LimitWait }>;
  /** AIs the phone picked that this page has not taken (T-415.5); missing from an older core. */
  phone_picks?: Array<{ session_id: string; cli: string; request: string }>;
  /** What runs in the background (T-351.5); missing from an older core. */
  background?: Array<{ session_id: string; background: ChatBackground }>;
}

/** The background tasks of the answer, but not of a chat that told newer ones while the call was out. */
export function restoreBackground(snap: Pick<PendingSnapshot, "seq" | "background">, live: LiveMark[]): NonNullable<PendingSnapshot["background"]> {
  return (snap.background ?? []).filter((b) => !live.some((m) => m.type === "background" && m.session_id === b.session_id && m.seq > snap.seq));
}

/** The waiting messages of every chat: the answer's, but `now` for a chat that sent newer ones while the call was out. */
export function restoreWaiting(snap: Pick<PendingSnapshot, "seq" | "waiting">, live: LiveMark[], now: Record<string, WaitingMessage[]>): Record<string, WaitingMessage[]> {
  const newer = new Set(live.flatMap((m) => (m.type === "waiting" && m.seq > snap.seq ? [m.session_id] : [])));
  const out = Object.fromEntries((snap.waiting ?? []).map((w) => [w.session_id, w.messages]));
  for (const id of newer) out[id] = now[id] ?? [];
  return out;
}

/** The same for the chats that wait for a usage limit. */
export function restoreLimits(snap: Pick<PendingSnapshot, "seq" | "limit_waits">, live: LiveMark[], now: Record<string, LimitWait>): Record<string, LimitWait> {
  const newer = new Set(live.flatMap((m) => (m.type === "limit_wait" && m.seq > snap.seq ? [m.session_id] : [])));
  const out = Object.fromEntries((snap.limit_waits ?? []).flatMap((w) => (newer.has(w.session_id) ? [] : [[w.session_id, w.wait]])));
  for (const id of newer) if (now[id]) out[id] = now[id];
  return out;
}

/** A live event seen while the call was out: what matters to tell whether it is newer than the answer. */
export interface LiveMark {
  seq: number;
  session_id: string;
  type: string;
  request_id?: string;
}

export interface RestoreView {
  /** Studio has this chat (in its chat list); the others are not drawn. */
  known: (sid: string) => boolean;
  /** A run is already shown for this chat. */
  hasRun: (sid: string) => boolean;
  /** A card of this kind is already shown for this chat (Studio shows one of each per chat). */
  hasCard: (sid: string, kind: "permission" | "question") => boolean;
  /** A plan card is already shown for this chat. */
  hasPlan: (sid: string) => boolean;
}

export interface RestorePlan<C> {
  runs: Array<{ session_id: string; started_at: number }>;
  /** Oldest waiting card of each kind per chat that shows none, in the order the core asked them. */
  cards: C[];
  plans: Array<{ session_id: string; markdown: string }>;
  modes: NonNullable<PendingSnapshot["modes"]>;
}

/**
 * `withRuns`: restore running turns, plan cards and chat modes too. Only when the page has just loaded: later Studio may have
 * ended a run on purpose (an `error` ends it here while the core's turn goes on to `done`), and must not bring it
 * back; and a page that stayed up never lost a plan card.
 * A live event without a number (main's own error notice) counts as newer.
 */
export function restorePlan<C extends PendingSnapshot["cards"][number]>(snap: { seq: number; running: PendingSnapshot["running"]; cards: C[]; plans?: PendingSnapshot["plans"]; modes?: PendingSnapshot["modes"] }, live: LiveMark[], view: RestoreView, withRuns = true): RestorePlan<C> {
  const newer = live.filter((m) => m.seq > snap.seq);
  // A turn that ended after the answer was taken: neither its run nor its cards are still there.
  const ended = new Set(newer.filter((m) => m.type === "done").map((m) => m.session_id));
  // An error does not end the core's turn (only `done` does), but Studio ends the run on it: keep the cards.
  const errored = new Set(newer.filter((m) => m.type === "error").map((m) => m.session_id));
  const closed = new Set(newer.filter((m) => (m.type === "permission_expired" || m.type === "question_resolved") && m.request_id).map((m) => m.request_id!));
  const runs = withRuns ? snap.running.filter((r) => view.known(r.session_id) && !ended.has(r.session_id) && !errored.has(r.session_id) && !view.hasRun(r.session_id)) : [];
  const picked = new Set<string>();
  const cards: C[] = [];
  for (const c of snap.cards) {
    const kind = c.event.type === "permission" ? "permission" : c.event.type === "question" ? "question" : null;
    if (!kind || !view.known(c.session_id) || ended.has(c.session_id) || closed.has(c.event.request_id)) continue;
    const key = `${c.session_id}\u0000${kind}`;
    if (picked.has(key) || view.hasCard(c.session_id, kind)) continue;
    picked.add(key);
    cards.push(c);
  }
  // A newer plan is shown by its own event; a newer turn from the phone, or one this page just sent, answered the plan.
  const replaced = new Set(newer.filter((m) => m.type === "plan" || m.type === "user_prompt").map((m) => m.session_id));
  const plans = withRuns ? (snap.plans ?? []).filter((p) => view.known(p.session_id) && !replaced.has(p.session_id) && !view.hasPlan(p.session_id) && !view.hasRun(p.session_id)) : [];
  // A newer `mode_changed` has already set the selector.
  const switched = new Set(newer.filter((m) => m.type === "mode_changed").map((m) => m.session_id));
  const modes = withRuns ? (snap.modes ?? []).filter((m) => view.known(m.session_id) && !switched.has(m.session_id)) : [];
  return { runs, cards, plans, modes };
}
