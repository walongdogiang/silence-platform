/**
 * What the chat list shows (T-372.3, `docs/frontend/layout.md` → Danh sách chat): the chats of every folder, grouped by
 * project or by status, forks under their chat. Pure; `components/ChatHistoryPanel.tsx` draws it.
 */
import type { ChatDot, DotState } from "./attention";
import { folderKey } from "./chatFolder";
import { foldText } from "./chatSearch";
import type { MsgKey } from "./i18n";
import type { ChatThread } from "./models";

export type GroupBy = "project" | "status";
export type Show = "active" | "archived" | "external";

/** Chats a group shows before "Show n more": the first group has more, as the project the user works in. */
export const FIRST_LIMIT = 10;
export const GROUP_LIMIT = 4;

/** Most urgent first. */
const URGENT: DotState[] = ["waiting", "failed", "running", "done"];
type Status = DotState | "earlier";
export const STATUS_LABEL: Record<Status, MsgKey> = {
  waiting: "chats.needsYou",
  failed: "chats.failed",
  running: "chats.working",
  done: "chats.finished",
  earlier: "chats.earlier",
};

export type ChatRowData = {
  thread: ChatThread;
  /** A fork drawn under its chat. */
  child: boolean;
  /** Forks under this chat. */
  kids: number;
  folded: boolean;
  /** Folded: the most urgent of the chat and its forks. */
  dot?: ChatDot;
};

export type ChatGroup = {
  key: string;
  /** Name of the project; a status group has `status` instead. */
  name: string;
  status?: Status;
  /** Folder of the project. */
  path?: string;
  rows: ChatRowData[];
  folded: boolean;
  /** Folded: the most urgent dot inside. */
  dot?: ChatDot;
  /** Chats behind "Show n more". */
  more: number;
  /** All shown although there are more than the limit: "Show less". */
  long: boolean;
};

const parts = (p: string) => p.split(/[\\/]/).filter(Boolean);
export const folderName = (p: string): string => parts(p).pop() ?? p;

/** Name of each project by folder key: the folder's own name, with its parent when two have the same. */
export function projectNames(folders: string[]): Map<string, string> {
  const byKey = new Map(folders.map((f) => [folderKey(f), f]));
  const count = new Map<string, number>();
  for (const f of byKey.values()) {
    const n = folderName(f).toLowerCase();
    count.set(n, (count.get(n) ?? 0) + 1);
  }
  return new Map(
    [...byKey].map(([key, f]) => {
      const parent = parts(f).at(-2);
      return [key, count.get(folderName(f).toLowerCase())! > 1 && parent ? `${folderName(f)} (${parent})` : folderName(f)];
    }),
  );
}

/**
 * Order of the projects (folder keys): `top` first, the others as they were in `prev`, a new one before those. It does not
 * follow the chats' activity: a group must not move while the user aims at one of its rows.
 */
export function projectOrder(prev: string[], chats: { workspace: string; updatedAt: number }[], top: string): string[] {
  const newest = new Map<string, number>();
  for (const c of chats) {
    const k = folderKey(c.workspace);
    newest.set(k, Math.max(newest.get(k) ?? 0, c.updatedAt));
  }
  const first = top ? folderKey(top) : "";
  const kept = prev.filter((k) => newest.has(k) && k !== first);
  const fresh = [...newest.keys()].filter((k) => k !== first && !prev.includes(k)).sort((a, b) => newest.get(b)! - newest.get(a)!);
  return [...(first ? [first] : []), ...fresh, ...kept];
}

function mostUrgent(dots: (ChatDot | undefined)[]): ChatDot | undefined {
  let best: ChatDot | undefined;
  for (const d of dots) if (d && (!best || URGENT.indexOf(d.state) < URGENT.indexOf(best.state))) best = d;
  return best;
}

/** The chat a fork is drawn under: its topmost ancestor among `listed`. None left (deleted, archived, pinned fork): undefined. */
function rootOf(t: ChatThread, all: Map<string, ChatThread>, listed: Set<string>): string | undefined {
  if (t.pinned) return undefined;
  let root: string | undefined;
  const seen = new Set([t.id]);
  for (let at = t.forkedFromId; at && !seen.has(at); ) {
    seen.add(at);
    const p = all.get(at);
    if (!p) break;
    if (listed.has(at)) root = at;
    if (p.pinned) break;
    at = p.forkedFromId;
  }
  return root;
}

export const chatKey = (id: string) => `c:${id}`;

/** The status the open chat was opened with: opening it puts its dot out, and its row must not jump to another group for that. */
export type Held = { id: string; state?: DotState };

export function holdStatus(prev: Held | undefined, activeId: string, before: Record<string, ChatDot>, dots: Record<string, ChatDot>): Held {
  const now = dots[activeId]?.state;
  const state = now ?? (prev?.id === activeId ? prev.state : before[activeId]?.state);
  return { id: activeId, ...(state ? { state } : {}) };
}

export type ListInput = {
  threads: ChatThread[];
  by: GroupBy;
  /** Archived chats instead of the others. */
  archived: boolean;
  dots: Record<string, ChatDot>;
  activeId: string;
  /** The open folder: listed even without a chat. */
  workspace: string;
  order: string[];
  /** Folded groups and chats: group key, `chatKey(id)`. */
  folded: ReadonlySet<string>;
  /** Groups shown in full. */
  long: ReadonlySet<string>;
  held?: Held;
};

/** A chat with its forks. */
type Family = { root: ChatThread; kids: ChatThread[] };

function drawGroup(o: ListInput, families: Family[], limit: number, head: Pick<ChatGroup, "key" | "name" | "status" | "path">): ChatGroup {
  const at = (f: Family) => Math.max(f.root.updatedAt, ...f.kids.map((k) => k.updatedAt));
  const sorted = [...families].sort((a, b) => Number(Boolean(b.root.pinned)) - Number(Boolean(a.root.pinned)) || at(b) - at(a));
  // The first ones, and never behind "Show n more": what is open or has something to tell. Those among the first take a
  // place of it, so opening a chat (which puts its dot out) moves no row.
  const stays = (f: Family) => [f.root, ...f.kids].some((t) => t.id === o.activeId || o.dots[t.id]);
  const short = sorted.filter((f, i) => i < limit || f.root.pinned || stays(f));
  const long = o.long.has(head.key);
  const folded = o.folded.has(head.key);
  const rows = folded
    ? []
    : (long ? sorted : short).flatMap(({ root, kids }): ChatRowData[] => {
        const shut = kids.length > 0 && o.folded.has(chatKey(root.id));
        const dot = shut ? mostUrgent([root, ...kids].map((t) => o.dots[t.id])) : o.dots[root.id];
        return [
          { thread: root, child: false, kids: kids.length, folded: shut, dot },
          ...(shut ? [] : [...kids].sort((a, b) => b.updatedAt - a.updatedAt).map((t) => ({ thread: t, child: true, kids: 0, folded: false, dot: o.dots[t.id] }))),
        ];
      });
  const over = sorted.length - short.length;
  return {
    ...head,
    rows,
    folded,
    dot: folded ? mostUrgent(families.flatMap((f) => [f.root, ...f.kids]).map((t) => o.dots[t.id])) : undefined,
    more: folded || long ? 0 : over,
    long: !folded && long && over > 0,
  };
}

/** Has this chat ever had a message? See `ChatHistoryPanel.tsx::chatStarted`. */
const started = (t: ChatThread) => Boolean(t.started) || t.lines.length > 0;

export function chatGroups(o: ListInput): ChatGroup[] {
  // A chat with no message yet is not in the list (as Claude); one rewound to empty is (T-156).
  const listed = o.threads.filter((t) => started(t) && Boolean(t.archived) === o.archived);
  if (o.by === "status") {
    const of = (t: ChatThread): Status => {
      const now = o.dots[t.id]?.state;
      if (now) return now;
      const was = o.held?.id === t.id ? o.held.state : undefined;
      // It ran or waited, and is through with it.
      return was === "running" || was === "waiting" ? "done" : (was ?? "earlier");
    };
    return ([...URGENT, "earlier"] as Status[]).flatMap((s) => {
      const chats = listed.filter((t) => of(t) === s);
      return chats.length ? [drawGroup(o, chats.map((root) => ({ root, kids: [] })), FIRST_LIMIT, { key: `s:${s}`, name: "", status: s })] : [];
    });
  }
  const all = new Map(o.threads.map((t) => [t.id, t]));
  const folders = new Map<string, { path: string; chats: ChatThread[] }>();
  if (o.workspace && !o.archived) folders.set(folderKey(o.workspace), { path: o.workspace, chats: [] });
  for (const t of listed) {
    const key = folderKey(t.workspace);
    const f = folders.get(key) ?? { path: t.workspace, chats: [] };
    f.chats.push(t);
    folders.set(key, f);
  }
  const names = projectNames(o.threads.map((t) => t.workspace).concat(o.workspace || []));
  const place = (k: string) => (o.order.includes(k) ? o.order.indexOf(k) : o.order.length);
  return [...folders.keys()]
    .sort((a, b) => place(a) - place(b))
    .map((key, i) => {
      const { path, chats } = folders.get(key)!;
      const ids = new Set(chats.map((t) => t.id));
      const families = new Map<string, Family>();
      const roots = new Map(chats.map((t) => [t.id, rootOf(t, all, ids)]));
      for (const t of chats) if (!roots.get(t.id)) families.set(t.id, { root: t, kids: [] });
      for (const t of chats) {
        const root = roots.get(t.id);
        if (root) families.get(root)?.kids.push(t);
      }
      return drawGroup(o, [...families.values()], i === 0 ? FIRST_LIMIT : GROUP_LIMIT, { key: `p:${key}`, name: names.get(key) ?? folderName(path), path });
    });
}

/** What has to be unfolded for the row of chat `id` to be seen: its group, and the chat it is a fork of. */
export function foldsOver(o: ListInput, id: string): string[] {
  for (const g of chatGroups({ ...o, activeId: id, folded: new Set() })) {
    const at = g.rows.findIndex((r) => r.thread.id === id);
    if (at < 0) continue;
    const root = g.rows[at]!.child ? g.rows.slice(0, at).reverse().find((r) => !r.child) : undefined;
    return [g.key, ...(root ? [chatKey(root.thread.id)] : [])];
  }
  return [];
}

/** Chats whose name or last words have the text of the Search box, in every project, newest first; archived ones apart. */
export function findChats(threads: ChatThread[], text: string, title: (t: ChatThread) => string): { active: ChatThread[]; archived: ChatThread[] } {
  const q = foldText(text.trim());
  const hits = threads.filter((t) => started(t) && (foldText(title(t)).includes(q) || foldText(t.preview).includes(q))).sort((a, b) => b.updatedAt - a.updatedAt);
  return { active: hits.filter((t) => !t.archived), archived: hits.filter((t) => t.archived) };
}

/** How the list was left (`silence.shell.chatList`). What it shows is not kept: a start always shows the active chats. */
export const LIST_KEY = "silence.shell.chatList";
/** Most folded entries kept: those of chats that are gone leave by themselves. */
const FOLDED_MAX = 300;

export function loadList(raw: string | null): { by: GroupBy; folded: string[] } {
  try {
    const v = (raw ? JSON.parse(raw) : {}) as { by?: unknown; folded?: unknown };
    return { by: v.by === "status" ? "status" : "project", folded: Array.isArray(v.folded) ? v.folded.filter((x): x is string => typeof x === "string").slice(-FOLDED_MAX) : [] };
  } catch {
    return { by: "project", folded: [] };
  }
}

/** "3 minutes ago" for the info card (the list itself has no time): the text and its number. */
export function ago(ts: number, now: number): [MsgKey, number] {
  const min = Math.floor(Math.max(0, now - ts) / 60_000);
  if (min < 1) return ["chats.ago.now", 0];
  if (min < 60) return [min === 1 ? "chats.ago.minute" : "chats.ago.minutes", min];
  const h = Math.floor(min / 60);
  if (h < 24) return [h === 1 ? "chats.ago.hour" : "chats.ago.hours", h];
  const d = Math.floor(h / 24);
  return [d === 1 ? "chats.ago.day" : "chats.ago.days", d];
}
