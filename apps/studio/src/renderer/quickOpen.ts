import { foldText } from "./chatSearch";
import { chatStarted } from "./components/ChatHistoryPanel";
import type { MsgKey } from "./i18n";
import type { ChatThread } from "./models";

/**
 * Ctrl+K quick open (T-224, `docs/frontend/layout.md` → Quick open): the chats of the open folder and a
 * few commands, filtered by the typed text. Pure; `components/QuickOpen.tsx` draws it.
 */

/** Chats listed while the box is empty. */
export const QUICK_EMPTY_LIMIT = 8;
/** Most chats listed for a typed query. */
export const QUICK_LIMIT = 50;

export type QuickChat = { id: string; title: string; archived: boolean };

/**
 * Chats of `workspace` that have had a message (the same set as the history), newest first. Empty
 * `query`: the latest 8, the open chat last so Enter jumps to another chat. Otherwise every chat whose
 * shown title or preview contains the query, ignoring case and accents ("cua so" finds "Cửa sổ").
 */
export function quickChats(
  threads: ChatThread[],
  workspace: string,
  activeId: string,
  query: string,
  title: (t: ChatThread) => string,
): QuickChat[] {
  const q = foldText(query.trim());
  const rows = threads
    .filter((t) => t.workspace === workspace && chatStarted(t))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const hits = q ? rows.filter((t) => foldText(title(t)).includes(q) || foldText(t.preview).includes(q)) : rows;
  const top = hits.slice(0, q ? QUICK_LIMIT : QUICK_EMPTY_LIMIT);
  const ordered = q ? top : [...top.filter((t) => t.id !== activeId), ...top.filter((t) => t.id === activeId)];
  return ordered.map((t) => ({ id: t.id, title: title(t), archived: Boolean(t.archived) }));
}

export type QuickCmd = "newChat" | "settings" | "terminal" | "preview";
export type QuickCommand = { cmd: QuickCmd; label: string };

const COMMANDS: { cmd: QuickCmd; label: MsgKey }[] = [
  { cmd: "newChat", label: "menu.newChat" },
  { cmd: "settings", label: "menu.settings" },
  { cmd: "terminal", label: "panel.terminal" },
  { cmd: "preview", label: "shell.previewMenu" },
];

/** Commands whose name contains the query (all of them when it is empty). New Chat needs an open folder. */
export function quickCommands(query: string, hasWorkspace: boolean, label: (k: MsgKey) => string): QuickCommand[] {
  const q = foldText(query.trim());
  return COMMANDS.filter((c) => c.cmd !== "newChat" || hasWorkspace)
    .map((c) => ({ cmd: c.cmd, label: label(c.label) }))
    .filter((c) => !q || foldText(c.label).includes(q));
}
