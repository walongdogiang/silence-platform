import { projectNames } from "./chatList";
import { folderKey } from "./chatFolder";
import { foldText } from "./chatSearch";
import { chatStarted } from "./components/ChatHistoryPanel";
import { CMD_LABEL, type MenuCmd } from "./appMenu";
import type { ExternalItem } from "./components/ExternalSessionView";
import type { MsgKey } from "./i18n";
import type { ChatThread } from "./models";

/**
 * Search (Ctrl+K; T-224, T-372.15; `docs/frontend/layout.md` → Quick open): the chats of every project, the commands, and
 * the sessions of Claude desktop / terminal, filtered by the typed text. What is said in the chats comes from the core
 * (`useMessageSearch.ts`). Pure; `components/QuickOpen.tsx` draws it.
 */

/** Chats listed while the box is empty. */
export const QUICK_EMPTY_LIMIT = 8;
/** Most chats, or sessions from elsewhere, listed for a typed query. */
export const QUICK_LIMIT = 50;

export type QuickChat = { id: string; title: string; project: string; archived: boolean };

/**
 * Chats that have had a message (the same set as the history), newest first. Empty `query`: the latest 8, the open chat last
 * so Enter jumps to another chat. Otherwise every chat whose shown title or preview contains the query, ignoring case and
 * accents ("cua so" finds "Cửa sổ").
 */
export function quickChats(threads: ChatThread[], activeId: string, query: string, title: (t: ChatThread) => string): QuickChat[] {
  const q = foldText(query.trim());
  const rows = threads.filter(chatStarted).sort((a, b) => b.updatedAt - a.updatedAt);
  const hits = q ? rows.filter((t) => foldText(title(t)).includes(q) || foldText(t.preview).includes(q)) : rows.filter((t) => !t.archived);
  const top = hits.slice(0, q ? QUICK_LIMIT : QUICK_EMPTY_LIMIT);
  const ordered = q ? top : [...top.filter((t) => t.id !== activeId), ...top.filter((t) => t.id === activeId)];
  const names = projectNames(threads.map((t) => t.workspace));
  return ordered.map((t) => ({ id: t.id, title: title(t), project: names.get(folderKey(t.workspace)) ?? "", archived: Boolean(t.archived) }));
}

/** Sessions of Claude desktop / terminal with the query in their name or folder; none while nothing is typed. */
export function quickExternal(items: ExternalItem[], query: string): ExternalItem[] {
  const q = foldText(query.trim());
  return q ? items.filter((x) => foldText(`${x.title} ${x.workspace}`).includes(q)).slice(0, QUICK_LIMIT) : [];
}

/**
 * The highlighted row, which goes by its key: a group that comes late must not change what Enter runs. No `key` yet = the first
 * row. A key that is not there: nothing while more may come (`late`; -1), else the first row.
 */
export function rowOf(keys: string[], key: string | null, late: boolean): number {
  const at = key === null ? 0 : keys.indexOf(key);
  if (at >= 0 && at < keys.length) return at;
  return late || !keys.length ? -1 : 0;
}

export type QuickCommand = { cmd: MenuCmd; label: string };

/** Listed while the box is empty; the others come up by name. */
const USUAL: MenuCmd[] = ["newChat", "settings", "terminal", "togglePreview"];

/** Commands whose name contains the query. `can`: those that do something now (`appMenu.ts::commandsFor`). */
export function quickCommands(query: string, can: MenuCmd[], label: (k: MsgKey) => string): QuickCommand[] {
  const q = foldText(query.trim());
  return (q ? can : USUAL.filter((c) => can.includes(c))).map((cmd) => ({ cmd, label: label(CMD_LABEL[cmd]) })).filter((c) => !q || foldText(c.label).includes(q));
}
