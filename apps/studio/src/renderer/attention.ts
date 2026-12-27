import { folderName } from "./chatList";
import type { QuestionReq } from "./components/QuestionCard";
import type { MsgKey } from "./i18n";
import type { ChatLine, ChatThread, Perm } from "./models";
import { prsNeedYou } from "./prBadge";
import type { RunMeter } from "./runStatus";
import type { PrInfo } from "./types";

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
  /** The open folder: rows of other projects say which one they are of. */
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

/** `project`: name of the project, for a chat of another one than the open. */
export type AttentionRow = { thread: ChatThread; att: ChatAttention; project?: string };

export type AttentionSummary = {
  /** By thread id, chats of every project (T-372.3); a chat with nothing to show has no entry. */
  byId: Record<string, ChatAttention>;
  counts: Record<AttentionState, number>;
  /** Waiting → running → new, newest first. The chip lists the first `MAX_ROWS`; F8 goes through all that wait. */
  rows: AttentionRow[];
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
  for (const t of inp.threads) {
    const att = attentionOf(t, inp);
    if (!att) continue;
    byId[t.id] = att;
    counts[att.state]++;
    rows.push({ thread: t, att, ...(t.workspace === inp.workspace ? {} : { project: folderName(t.workspace) }) });
  }
  rows.sort((a, b) => RANK[a.att.state] - RANK[b.att.state] || b.thread.updatedAt - a.thread.updatedAt);
  return { byId, counts, rows };
}

/** What the dot of a chat says (T-372.2). When several are true the first one counts: waiting, failed, running, done. */
export type DotState = "waiting" | "failed" | "running" | "done";
export type ChatDot = { state: DotState; label: MsgKey };

const WAIT_LABEL: Record<WaitKind, MsgKey> = { perm: "history.waiting", question: "history.waitingQuestion", plan: "history.waitingPlan" };

/** How the last turn went wrong: it ended with an error, or its last checks failed. */
function badEnd(lines: ChatLine[]): MsgKey | null {
  if (lines[lines.length - 1]?.kind === "error") return "history.failed";
  for (let i = lines.length - 1; i >= 0 && lines[i]!.kind !== "user"; i--) {
    const l = lines[i]!;
    if (l.kind === "verify") return l.ok ? null : "history.failedChecks";
  }
  return null;
}

/**
 * The dot of one chat. A PR with a conflict or failed CI stays red until it is put right; everything else that ended
 * (done, error, cut off) is told once: opening the chat takes it away.
 */
export function dotOf(t: ChatThread, inp: AttentionInput, prs?: PrInfo[]): ChatDot | null {
  const att = attentionOf(t, inp);
  if (att?.state === "waiting") return { state: "waiting", label: WAIT_LABEL[att.kind!] };
  if (prs && !t.archived && prsNeedYou(prs)) return { state: "failed", label: "changes.needsYou" };
  if (att?.state === "running") return { state: "running", label: "history.running" };
  // The open chat and an archived one are not news, but "Mark as unread" has to show on them too.
  if (!att) return t.unread ? { state: "done", label: "history.unread" } : null;
  const bad = att.cut ? "cut.row" : badEnd(t.lines);
  return bad ? { state: "failed", label: bad } : { state: "done", label: "history.done" };
}

/** Dots of every chat, by thread id: the chat list and the chip's list draw these, nobody builds their own. */
export function chatDots(inp: AttentionInput, prs: Record<string, PrInfo[]>): Record<string, ChatDot> {
  const out: Record<string, ChatDot> = {};
  for (const t of inp.threads) {
    const dot = dotOf(t, inp, prs[t.id]);
    if (dot) out[t.id] = dot;
  }
  return out;
}
