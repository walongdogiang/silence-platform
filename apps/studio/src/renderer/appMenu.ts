import type { AttentionRow } from "./attention";
import type { MsgKey } from "./i18n";
import type { SessionMode } from "./modes";

/**
 * Every command of the app and its keys (T-217, T-372.5; `docs/frontend/layout.md` → Lệnh). There are no menus: a command has a
 * button, or stands in More, and all of them are found by name in Ctrl+K. Studio is not a code editor (the agent writes the code), so
 * there are no editing commands. One table of shortcuts feeds App's key handler, the tooltips, Ctrl+K and Settings → Shortcuts.
 */

export type MenuCmd =
  | "newChat"
  | "openFolder"
  | "closeTool"
  | "openFileInVsCode"
  | "openFolderInVsCode"
  | "settings"
  | "closeWindow"
  | "quit"
  | "toggleChanges"
  | "toggleFiles"
  | "toggleAgents"
  | "toggleDetails"
  | "togglePanel"
  | "terminal"
  | "togglePreview"
  | "toggleJobs"
  | "toggleMetrics"
  | "phone"
  | "nextChat"
  | "prevChat"
  | "nextNeedingYou"
  | "quickOpen"
  | "stop"
  | "modeAgent"
  | "modePlan"
  | "modeAsk"
  | "shortcuts"
  | "logs"
  | "dataFolder"
  | "reload"
  | "devTools"
  | "about";

/** One key combination. `code` is `KeyboardEvent.code` (keys replayed from Preview carry no `key`). */
export type Combo = { ctrl?: boolean; shift?: boolean; alt?: boolean; code: string };

type Shortcut = {
  combos: Combo[];
  /** Handled outside the renderer (Electron's hidden app menu, Windows): shown, never matched. */
  native?: boolean;
  /** Also while the terminal has focus (only the keys that worked there before T-217). */
  inTerminal?: boolean;
  /** Matched in the capture phase, before the focused control (the model search box keeps every key to itself). */
  capture?: boolean;
};

const ctrl = (code: string, more: Omit<Combo, "code" | "ctrl"> = {}): Combo => ({ ctrl: true, code, ...more });

/** Every shortcut of a command. Order = order in Settings → Shortcuts. */
export const SHORTCUTS: Partial<Record<MenuCmd, Shortcut>> = {
  newChat: { combos: [ctrl("KeyN")] },
  openFolder: { combos: [ctrl("KeyO")] },
  closeTool: { combos: [ctrl("KeyW"), ctrl("F4")] },
  settings: { combos: [ctrl("Comma")] },
  closeWindow: { combos: [{ alt: true, code: "F4" }], native: true },
  toggleAgents: { combos: [ctrl("KeyB")] },
  toggleDetails: { combos: [ctrl("KeyU", { alt: true })], inTerminal: true },
  toggleChanges: { combos: [ctrl("KeyD", { shift: true })], inTerminal: true },
  toggleFiles: { combos: [ctrl("KeyF", { shift: true })] },
  togglePanel: { combos: [ctrl("KeyJ")], inTerminal: true },
  terminal: { combos: [ctrl("Backquote")] },
  togglePreview: { combos: [ctrl("KeyB", { shift: true })], inTerminal: true },
  nextChat: { combos: [ctrl("Tab")] },
  prevChat: { combos: [ctrl("Tab", { shift: true })] },
  nextNeedingYou: { combos: [{ code: "F8" }] },
  quickOpen: { combos: [ctrl("KeyK")], capture: true },
  reload: { combos: [ctrl("KeyR")], native: true },
  devTools: { combos: [ctrl("KeyI", { shift: true })], native: true },
};

const KEY_NAME: Record<string, string> = { Comma: ",", Backquote: "`", Tab: "Tab" };

export function comboKeys(c: Combo): string[] {
  const key = KEY_NAME[c.code] ?? c.code.replace(/^Key|^Digit/, "");
  return [...(c.ctrl ? ["Ctrl"] : []), ...(c.shift ? ["Shift"] : []), ...(c.alt ? ["Alt"] : []), key];
}

/** "Ctrl+W" — the first combo, as it is shown beside a command. */
export function shortcutLabel(cmd: MenuCmd): string | undefined {
  const c = SHORTCUTS[cmd]?.combos[0];
  return c ? comboKeys(c).join("+") : undefined;
}

/** Keys one box or view handles itself (find in a file, picture viewer and editor, Preview): shown in tooltips, never matched here. */
export const LOCAL_KEYS = {
  find: "Ctrl+F",
  findNext: "Enter",
  findPrev: "Shift+Enter",
  close: "Esc",
  undo: "Ctrl+Z",
  redo: "Ctrl+Y",
  previewDevTools: "F12",
} as const;

/** A tooltip with the key that does the same, "Hide chats (Ctrl+B)"; the tooltip layer draws the key apart. Never type a key into `i18n.ts`. */
export function withKeys(label: string, key: MenuCmd | keyof typeof LOCAL_KEYS): string {
  const keys = key in LOCAL_KEYS ? LOCAL_KEYS[key as keyof typeof LOCAL_KEYS] : shortcutLabel(key as MenuCmd);
  return keys ? `${label} (${keys})` : label;
}

export type KeyLike = { code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey?: boolean };

/**
 * The command a key press runs, or null. `inTerminal`: focus is in the xterm (the shell keeps most keys).
 * `capture`: the capture-phase pass, which only runs the shortcuts marked `capture`.
 */
export function shortcutFor(e: KeyLike, inTerminal = false, capture = false): MenuCmd | null {
  if (e.metaKey) return null;
  for (const [cmd, s] of Object.entries(SHORTCUTS) as [MenuCmd, Shortcut][]) {
    if (s.native || Boolean(s.capture) !== capture || (inTerminal && !s.inTerminal)) continue;
    const hit = s.combos.some(
      (c) => c.code === e.code && Boolean(c.ctrl) === e.ctrlKey && Boolean(c.shift) === e.shiftKey && Boolean(c.alt) === e.altKey,
    );
    if (hit) return cmd;
  }
  return null;
}

/** Ctrl+Tab / Ctrl+Shift+Tab: the chat below (+1) or above (−1) in the list, wrapping. An open chat that is not listed (a new one): the first or the last. Null = nowhere to go. */
export function stepChat(ids: string[], activeId: string, dir: 1 | -1): string | null {
  const n = ids.length;
  if (!n) return null;
  const i = ids.indexOf(activeId);
  if (i < 0) return ids[dir > 0 ? 0 : n - 1]!;
  if (n < 2) return null;
  return ids[(i + dir + n) % n]!;
}

/**
 * F8: the next chat waiting for the user (approval, question, plan), in the order of `attention.ts`,
 * after the open one and wrapping. Null when no other chat waits.
 */
export function nextNeedingYou(rows: AttentionRow[], activeId: string): string | null {
  const ids = rows.filter((r) => r.att.state === "waiting").map((r) => r.thread.id);
  const i = ids.indexOf(activeId);
  if (i < 0) return ids[0] ?? null;
  return ids.length > 1 ? ids[(i + 1) % ids.length] : null;
}

/** Name of every command. */
export const CMD_LABEL: Record<MenuCmd, MsgKey> = {
  newChat: "menu.newChat",
  openFolder: "menu.openFolder",
  closeTool: "menu.closeTool",
  openFileInVsCode: "menu.openFileInVsCode",
  openFolderInVsCode: "menu.openFolderInVsCode",
  settings: "menu.settings",
  closeWindow: "menu.closeWindow",
  quit: "menu.quitApp",
  toggleChanges: "panel.changes",
  toggleFiles: "panel.files",
  toggleAgents: "menu.agentsSidebar",
  toggleDetails: "menu.details",
  togglePanel: "menu.panel",
  terminal: "panel.terminal",
  togglePreview: "shell.previewMenu",
  toggleJobs: "menu.jobs",
  toggleMetrics: "menu.usage",
  phone: "menu.phone",
  nextChat: "menu.nextChat",
  prevChat: "menu.prevChat",
  nextNeedingYou: "menu.nextNeedingYou",
  quickOpen: "menu.quickOpen",
  stop: "menu.stop",
  modeAgent: "menu.modeAgent",
  modePlan: "menu.modePlan",
  modeAsk: "menu.modeAsk",
  shortcuts: "menu.shortcuts",
  logs: "menu.logs",
  dataFolder: "menu.dataFolder",
  reload: "menu.reload",
  devTools: "menu.devTools",
  about: "menu.about",
};

/** Settings → Shortcuts rows: label + every combo, in `SHORTCUTS` order. */
export function shortcutRows(): { cmd: MenuCmd; label: MsgKey; keys: string[][] }[] {
  return (Object.entries(SHORTCUTS) as [MenuCmd, Shortcut][]).map(([cmd, s]) => ({
    cmd,
    label: CMD_LABEL[cmd],
    keys: s.combos.map(comboKeys),
  }));
}

/** What decides which commands make sense now. */
export type CommandState = {
  hasWorkspace: boolean;
  /** The chat list has another chat to go to. */
  canStep: boolean;
  /** Main found VS Code on PATH. */
  vscode: boolean;
  /** The file view shows a file (or diff) that VS Code can open. */
  fileShown: boolean;
  /** A tool of the pane is on screen: Ctrl+W closes it. */
  toolShown: boolean;
  /** A chat with a message is open, and there is room for its details. */
  canToggleDetails: boolean;
  /** Away jobs and Usage need the core. */
  coreOn: boolean;
  needingYou: boolean;
  canStop: boolean;
  mode: SessionMode;
};

/** Order in Ctrl+K: what is used most first. */
const ORDER: MenuCmd[] = [
  "newChat", "openFolder", "settings", "nextNeedingYou", "nextChat", "prevChat", "stop",
  "toggleChanges", "togglePreview", "terminal", "toggleFiles", "togglePanel", "closeTool", "toggleAgents", "toggleDetails",
  "toggleJobs", "toggleMetrics", "phone", "modeAgent", "modePlan", "modeAsk",
  "openFolderInVsCode", "openFileInVsCode", "shortcuts", "logs", "dataFolder", "reload", "devTools", "about", "closeWindow", "quit",
];

/** The commands that do something now, for Ctrl+K: one that would do nothing is left out. */
export function commandsFor(s: CommandState): MenuCmd[] {
  const off: Partial<Record<MenuCmd, boolean>> = {
    newChat: !s.hasWorkspace,
    nextChat: !s.canStep,
    prevChat: !s.canStep,
    nextNeedingYou: !s.needingYou,
    stop: !s.canStop,
    closeTool: !s.toolShown,
    toggleDetails: !s.canToggleDetails,
    toggleJobs: !s.coreOn,
    toggleMetrics: !s.coreOn,
    phone: !s.coreOn,
    modeAgent: s.mode === "agent",
    modePlan: s.mode === "plan",
    modeAsk: s.mode === "ask",
    openFolderInVsCode: !s.vscode || !s.hasWorkspace,
    openFileInVsCode: !s.vscode || !s.fileShown,
  };
  return ORDER.filter((c) => !off[c]);
}

/** The commands of the More menu, "-" = a line between them. */
export const MORE: (MenuCmd | "-")[] = ["openFolder", "phone", "toggleMetrics", "-", "shortcuts", "logs", "dataFolder", "-", "quit"];
