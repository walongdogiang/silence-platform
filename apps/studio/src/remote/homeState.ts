// What the home screen shows (T-327.2): the cards that wait for the user, and one list of chats and background jobs.
import { formatAgo } from "../renderer/components/MessageTime";
import { DEFAULT_LANG, translator } from "../renderer/i18n";
import { jobStatus } from "../renderer/jobs";
import { type ChatItem, chatName, type PermissionReq, type QuestionReq } from "./chatState";
import type { PhoneJobSummary } from "./jobTypes";

const t = translator(DEFAULT_LANG);
export const UNTITLED = "Untitled chat";

/** Copies of `ChatNow`, `ChatEnded`, `PhoneStates` of `packages/protocol`, explained there. */
export type ChatNow = "needs_you" | "running" | "queued" | "idle";
export type ChatEnded = { at: string; outcome: "done" | "stopped" | "failed" };
export type States = {
  chats: Array<{ session_id: string; state: ChatNow; ended?: ChatEnded }>;
  cards: Array<{ session_id: string; event: ({ type: "question" } & QuestionReq) | ({ type: "permission" } & PermissionReq) }>;
};

/** `new`: it is over and the user has not looked at it here. */
export type Dot = "wait" | "run" | "new" | "failed" | "stopped" | "none";

export type Row = {
  key: string;
  kind: "chat" | "job";
  id: string;
  title: string;
  /** A few words: what it does now or how it ended, and when. */
  line: string;
  dot: Dot;
  at: number;
  prs: NonNullable<ChatItem["prs"]>;
  chat?: ChatItem;
};

/** When the user last looked at each chat or job on this phone; `since`: the first time the app was open, so that old ones are not all new. */
export type Seen = { since: number; at: Record<string, number> };
const SEEN = "silence.remote.seen";
const KEPT = 300;

export function loadSeen(store: Pick<Storage, "getItem" | "setItem">, now: number): Seen {
  try {
    const s = JSON.parse(store.getItem(SEEN) ?? "null") as Seen | null;
    if (typeof s?.since === "number" && s.at && typeof s.at === "object") return s;
  } catch {
    /* begins again */
  }
  return saveSeen(store, { since: now, at: {} });
}

function saveSeen(store: Pick<Storage, "setItem">, seen: Seen): Seen {
  try {
    store.setItem(SEEN, JSON.stringify(seen));
  } catch {
    /* full: remembered until the page ends */
  }
  return seen;
}

export function markSeen(store: Pick<Storage, "setItem">, seen: Seen, key: string, at: number): Seen {
  const all = Object.entries({ ...seen.at, [key]: Math.max(at, seen.at[key] ?? 0) }).sort((a, b) => b[1] - a[1]);
  return saveSeen(store, { since: seen.since, at: Object.fromEntries(all.slice(0, KEPT)) });
}

const isNew = (seen: Seen, key: string, at: number) => at > (seen.at[key] ?? seen.since);
const OVER = { done: "new", failed: "failed", stopped: "stopped" } as const;
const SAID = { done: "Done", failed: "Failed", stopped: "Stopped" } as const;
const ago = (at: number, now: number) => formatAgo(at, now, "en-US", t);

function chatRow(c: ChatItem, live: States["chats"][number] | undefined, seen: Seen, now: number): Row {
  const key = `chat:${c.session_id}`;
  const state = live?.state ?? c.state ?? "idle";
  const ended = live?.ended ?? c.ended;
  const at = Date.parse(ended?.at ?? c.updated_at);
  const row = { key, kind: "chat" as const, id: c.session_id, title: chatName(c) ?? UNTITLED, at, prs: c.prs ?? [], chat: c };
  if (state === "needs_you") return { ...row, dot: "wait", line: "Waiting for you" };
  if (state === "running") return { ...row, dot: "run", line: "Working" };
  if (state === "queued") return { ...row, dot: "run", line: "Waiting for a free slot" };
  const fresh = ended !== undefined && isNew(seen, key, at);
  return { ...row, dot: fresh ? OVER[ended.outcome] : "none", line: [...(fresh ? [SAID[ended.outcome]] : []), ago(at, now)].join(" · ") };
}

function jobRow(j: PhoneJobSummary, seen: Seen, now: number): Row {
  const key = `job:${j.id}`;
  const at = Date.parse(j.ended_at ?? j.created_at);
  const row = { key, kind: "job" as const, id: j.id, title: j.title, at, prs: [] };
  if (j.state === "running") return { ...row, dot: "run", line: `Background · ${jobStatus(j, t)}` };
  const dot: Dot = j.paused ? "wait" : !isNew(seen, key, at) ? "none" : j.state === "done" ? "new" : j.state === "stopped" ? "stopped" : "failed";
  return { ...row, dot, line: `Background · ${jobStatus(j, t)} · ${ago(at, now)}` };
}

const RANK: Record<Dot, number> = { wait: 0, run: 1, new: 2, failed: 2, stopped: 2, none: 2 };

/** Those that wait or run first, then the latest. Chats that are not open on the computer are apart: they cannot be used from here. */
export function homeRows(chats: ChatItem[], jobs: PhoneJobSummary[], states: States | null, seen: Seen, now: number): Row[] {
  const live = new Map(states?.chats.map((c) => [c.session_id, c]));
  return [...chats.filter((c) => c.live).map((c) => chatRow(c, live.get(c.session_id), seen, now)), ...jobs.map((j) => jobRow(j, seen, now))].sort((a, b) => RANK[a.dot] - RANK[b.dot] || b.at - a.at);
}

/** Something waits for the user. `plan`: a plan of a chat, which only Studio can take. */
export type Need =
  | { key: string; kind: "question"; row: Row; req: QuestionReq }
  | { key: string; kind: "permission"; row: Row; req: PermissionReq }
  | { key: string; kind: "plan"; row: Row }
  | { key: string; kind: "job"; row: Row };

export function homeNeeds(rows: Row[], states: States | null, gone: ReadonlySet<string>): Need[] {
  const cards = states?.cards ?? [];
  const of = new Map(rows.map((r) => [r.key, r]));
  const out: Need[] = [];
  for (const { session_id, event } of cards) {
    const row = of.get(`chat:${session_id}`);
    if (!row || gone.has(event.request_id)) continue;
    if (event.type === "question") out.push({ key: event.request_id, kind: "question", row, req: event });
    else out.push({ key: event.request_id, kind: "permission", row, req: event });
  }
  const carded = new Set(cards.map((c) => c.session_id));
  for (const row of rows) if (row.dot === "wait" && !(row.kind === "chat" && carded.has(row.id))) out.push(row.kind === "job" ? { key: row.key, kind: "job", row } : { key: row.key, kind: "plan", row });
  return out;
}

/** Changes when a chat began, ended or was opened or closed: then the list with names and pull requests is read again. */
export const statesMark = (s: States): string => s.chats.map((c) => `${c.session_id} ${c.state} ${c.ended?.at ?? ""}`).sort().join("\n");
