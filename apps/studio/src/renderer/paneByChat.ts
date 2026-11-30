// The right pane column (Terminal, Output, Preview…) open/closed and its tab, remembered per chat
// like Claude desktop (T-099). Width and maximize stay per window (`paneLayout.ts`).
import type { PanelTab } from "./components/SidePanel";

export const PANE_BY_CHAT_KEY = "silence.shell.paneByChat";
/** Chats remembered; the least recently changed ones are forgotten first. */
export const PANE_BY_CHAT_MAX = 200;
/** Window-wide keys before T-099, removed on load. */
export const LEGACY_PANE_KEYS = ["silence.shell.panel", "silence.shell.panelTab"];

export interface PaneState {
  open: boolean;
  tab: PanelTab;
}

export type PaneByChat = Record<string, PaneState & { at: number }>;

const TABS: readonly PanelTab[] = ["terminal", "output", "problems", "debug", "ports", "preview", "browser"];

/** A chat with nothing saved (a new chat): pane closed, on Terminal. */
export const PANE_DEFAULT_STATE: PaneState = { open: false, tab: "terminal" };

export function loadPaneByChat(raw: string | null): PaneByChat {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: PaneByChat = {};
    for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
      const s = v as { open?: unknown; tab?: unknown; at?: unknown };
      if (typeof s !== "object" || s === null) continue;
      out[id] = {
        open: s.open === true,
        tab: TABS.includes(s.tab as PanelTab) ? (s.tab as PanelTab) : "terminal",
        at: typeof s.at === "number" ? s.at : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function savePaneByChat(m: PaneByChat): string {
  return JSON.stringify(m);
}

/** `chatId` "" = no chat open (empty hub). */
export function paneFor(m: PaneByChat, chatId: string): PaneState {
  const s = m[chatId];
  return s ? { open: s.open, tab: s.tab } : PANE_DEFAULT_STATE;
}

export function setPaneFor(m: PaneByChat, chatId: string, s: PaneState, now = Date.now()): PaneByChat {
  const cur = m[chatId];
  if (cur && cur.open === s.open && cur.tab === s.tab) return m;
  const next: PaneByChat = { ...m, [chatId]: { open: s.open, tab: s.tab, at: now } };
  const ids = Object.keys(next);
  if (ids.length <= PANE_BY_CHAT_MAX) return next;
  ids.sort((a, b) => next[a]!.at - next[b]!.at);
  for (const id of ids.slice(0, ids.length - PANE_BY_CHAT_MAX)) delete next[id];
  return next;
}
