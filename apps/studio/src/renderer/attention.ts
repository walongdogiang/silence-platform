import type { QuestionReq } from "./components/QuestionCard";
import type { ChatThread, Perm } from "./models";
import type { RunMeter } from "./runStatus";

/**
 * Which chats need the user, for the titlebar chip and the history dots (T-177, `docs/frontend/status.md`
 * → Attention board). Pure: built from the per-session state App already keeps for every chat.
 */
export type AttentionState = "waiting" | "running" | "new";
/** What the chat waits on; only a question carries text (`reason`). */
export type WaitKind = "perm" | "question" | "plan";
/** `cut`: new because its turn was cut off when 5ilence went away (T-359). */
export type ChatAttention = { state: AttentionState; kind?: WaitKind; reason?: string; cut?: true };

/** A permission card with a countdown: the core refuses on its own at `expiresAt` and sends no event. */
export type PendingPerm = Perm & { expiresAt?: number };

export type AttentionInput = {
  threads: ChatThread[];
  workspace: string;
  activeId: string;
  /** Keyed by session id. */
  runs: Record<string, RunMeter>;
  perms: Record<string, PendingPerm>;
  questions: Record<string, QuestionReq>;
  /** Plan cards waiting for Approve, by session id. */
  plans: Record<string, string>;
  /** Chats whose last turn was cut off, by session id. */
  cuts?: Record<string, unknown>;
  now: number;
};

export type AttentionRow = { thread: ChatThread; att: ChatAttention };

export type AttentionSummary = {
  /** By thread id, threads of the open workspace only; a chat with nothing to show has no entry. */
  byId: Record<string, ChatAttention>;
  counts: Record<AttentionState, number>;
  /** Popover rows: waiting → running → new, newest first, at most `MAX_ROWS`. */
  rows: AttentionRow[];
  /** Chats waiting in other folders (not clickable: switching folders is out of scope). */
  waitingElsewhere: number;
};

/** The chip has one mark for all chats that wait: `?` when each of them asks a question, else `!` (T-329). */
export function onlyQuestions(byId: AttentionSummary["byId"]): boolean {
  const waiting = Object.values(byId).filter((a) => a.state === "waiting");
  return waiting.length > 0 && waiting.every((a) => a.kind === "question");
}

export const MAX_ROWS = 8;
const RANK: Record<AttentionState, number> = { waiting: 0, running: 1, new: 2 };

export function attentionOf(t: ChatThread, inp: AttentionInput): ChatAttention | null {
  const sid = t.sessionId;
  const run = sid ? inp.runs[sid] : undefined;
  const stopping = Boolean(run?.stopping);
  if (sid && !stopping) {
    const p = inp.perms[sid];
    if (p && (p.expiresAt === undefined || p.expiresAt > inp.now)) return { state: "waiting", kind: "perm" };
    const q = inp.questions[sid];
    if (q) return { state: "waiting", kind: "question", reason: q.questions[0]?.question || undefined };
  }
  if (sid && !run && inp.plans[sid] != null) return { state: "waiting", kind: "plan" };
  if (run) return { state: "running" };
  if (t.unread && !t.archived && t.id !== inp.activeId) return { state: "new", ...(sid && inp.cuts?.[sid] ? { cut: true as const } : {}) };
  return null;
}

export function chatAttention(inp: AttentionInput): AttentionSummary {
  const byId: Record<string, ChatAttention> = {};
  const counts: Record<AttentionState, number> = { waiting: 0, running: 0, new: 0 };
  const rows: AttentionRow[] = [];
  let waitingElsewhere = 0;
  for (const t of inp.threads) {
    const att = attentionOf(t, inp);
    if (!att) continue;
    if (t.workspace !== inp.workspace) {
      if (att.state === "waiting") waitingElsewhere++;
      continue;
    }
    byId[t.id] = att;
    counts[att.state]++;
    rows.push({ thread: t, att });
  }
  rows.sort((a, b) => RANK[a.att.state] - RANK[b.att.state] || b.thread.updatedAt - a.thread.updatedAt);
  return { byId, counts, rows: rows.slice(0, MAX_ROWS), waitingElsewhere };
}
