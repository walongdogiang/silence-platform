// The right pane column (the tools: Changes, Preview, Terminal, Files…) open/closed and its tabs, remembered per chat
// like Claude desktop (T-099, T-372.4). Width and maximize stay per window (`paneLayout.ts`).

/** `home`: the list of tools. `browser`: only while the AI uses one, so it is never a remembered tab. `output`: opened by Show logs. */
export type PaneTab = "home" | "changes" | "preview" | "terminal" | "files" | "output" | "browser";
/** A tab the user opened and can close. */
export type OwnTab = Exclude<PaneTab, "home" | "browser">;

export const PANE_BY_CHAT_KEY = "silence.shell.paneByChat";
/** Chats remembered; the least recently changed ones are forgotten first. */
export const PANE_BY_CHAT_MAX = 200;
/** Window-wide keys before T-099, removed on load. */
export const LEGACY_PANE_KEYS = ["silence.shell.panel", "silence.shell.panelTab"];

export interface PaneState {
  open: boolean;
  tab: PaneTab;
  /** Open tabs, left to right. */
  tabs: OwnTab[];
}

export type PaneByChat = Record<string, PaneState & { at: number }>;

const OWN: readonly string[] = ["changes", "preview", "terminal", "files", "output"] satisfies OwnTab[];
const isOwn = (t: unknown): t is OwnTab => typeof t === "string" && OWN.includes(t);

/** A chat with nothing saved (a new chat): pane closed, on the list of tools. */
export const PANE_DEFAULT_STATE: PaneState = { open: false, tab: "home", tabs: [] };

export function loadPaneByChat(raw: string | null): PaneByChat {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: PaneByChat = {};
    for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
      const s = v as { open?: unknown; tab?: unknown; tabs?: unknown; at?: unknown };
      if (typeof s !== "object" || s === null) continue;
      const open = s.open === true;
      // Saved before T-372.4 there is only the tab: one that was on screen stays, the others were nobody's choice.
      const tabs = Array.isArray(s.tabs) ? [...new Set(s.tabs.filter(isOwn))] : open && (s.tab === "terminal" || s.tab === "preview") ? [s.tab as OwnTab] : [];
      out[id] = { open, tab: isOwn(s.tab) && tabs.includes(s.tab) ? s.tab : "home", tabs, at: typeof s.at === "number" ? s.at : 0 };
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
  return s ? { open: s.open, tab: s.tab, tabs: s.tabs } : PANE_DEFAULT_STATE;
}

export function setPaneFor(m: PaneByChat, chatId: string, s: PaneState, now = Date.now()): PaneByChat {
  const cur = m[chatId];
  if (cur && cur.open === s.open && cur.tab === s.tab && cur.tabs.join() === s.tabs.join()) return m;
  const next: PaneByChat = { ...m, [chatId]: { open: s.open, tab: s.tab, tabs: s.tabs, at: now } };
  const ids = Object.keys(next);
  if (ids.length <= PANE_BY_CHAT_MAX) return next;
  ids.sort((a, b) => next[a]!.at - next[b]!.at);
  for (const id of ids.slice(0, ids.length - PANE_BY_CHAT_MAX)) delete next[id];
  return next;
}

/** Show `tab`, opening the pane; a new one comes last. */
export function showTab(s: PaneState, tab: PaneTab): PaneState {
  return { open: true, tab, tabs: isOwn(tab) && !s.tabs.includes(tab) ? [...s.tabs, tab] : s.tabs };
}

/** Close `tab`; from the one on screen to its neighbour (right, else left), the last one to the list of tools. */
export function closeTab(s: PaneState, tab: OwnTab): PaneState {
  const i = s.tabs.indexOf(tab);
  if (i < 0) return s;
  const tabs = s.tabs.filter((t) => t !== tab);
  return { ...s, tabs, tab: s.tab === tab ? (tabs[i] ?? tabs[i - 1] ?? "home") : s.tab };
}

/** Key or button of one tool: show it, or close the pane when it is on screen already. */
export function toggleTab(s: PaneState, tab: PaneTab): PaneState {
  return s.open && s.tab === tab ? { ...s, open: false } : showTab(s, tab);
}
