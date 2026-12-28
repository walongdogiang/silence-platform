import type { AttentionRow } from "./attention";
import type { MsgKey } from "./i18n";
import type { SessionMode } from "./modes";

/**
 * Title bar menus (T-217, `docs/frontend/layout.md` → Menu). Studio is not a code editor: the agent
 * writes the code, the user watches chats and fixes by hand only the files the agent may not touch
 * (in VS Code). So the menus keep what Studio does and drop VS Code's editing commands.
 * One table of shortcuts feeds the menus, App's key handler and Settings → Shortcuts.
 */

export type MenuCmd =
  | "newChat"
  | "openFolder"
  | "closeTab"
  | "closeAllTabs"
  | "openFileInVsCode"
  | "openFolderInVsCode"
  | "settings"
  | "closeWindow"
  | "quit"
  | "toggleChanges"
  | "toggleFiles"
  | "toggleChat"
  | "toggleAgents"
  | "toggleDetails"
  | "togglePanel"
  | "terminal"
  | "output"
  | "togglePreview"
  | "toggleJobs"
  | "toggleMetrics"
  | "toggleEvals"
  | "nextTab"
  | "prevTab"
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

export type MenuId = "file" | "view" | "go" | "chat" | "help";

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

/** Every shortcut a menu item shows. Order = order in Settings → Shortcuts. */
export const SHORTCUTS: Partial<Record<MenuCmd, Shortcut>> = {
  newChat: { combos: [ctrl("KeyN")] },
  openFolder: { combos: [ctrl("KeyO")] },
  closeTab: { combos: [ctrl("KeyW"), ctrl("F4")] },
  settings: { combos: [ctrl("Comma")] },
  closeWindow: { combos: [{ alt: true, code: "F4" }], native: true },
  toggleAgents: { combos: [ctrl("KeyB")] },
  toggleDetails: { combos: [ctrl("KeyU", { alt: true })], inTerminal: true },
  toggleChanges: { combos: [ctrl("KeyD", { shift: true })], inTerminal: true },
  toggleFiles: { combos: [ctrl("KeyF", { shift: true })] },
  togglePanel: { combos: [ctrl("KeyJ")], inTerminal: true },
  terminal: { combos: [ctrl("Backquote")] },
  togglePreview: { combos: [ctrl("KeyB", { shift: true })], inTerminal: true },
  nextTab: { combos: [ctrl("Tab")] },
  prevTab: { combos: [ctrl("Tab", { shift: true })] },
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

/** "Ctrl+W" — the first combo, as the menu shows it. */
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

/** Ctrl+Tab / Ctrl+Shift+Tab: the tab to the right (+1) or left (−1), wrapping. Null = nowhere to go. */
export function stepTab(ids: string[], activeId: string, dir: 1 | -1): string | null {
  const n = ids.length;
  if (!n) return null;
  const i = ids.indexOf(activeId);
  if (i < 0) return ids[0];
  if (n < 2) return null;
  return ids[(i + dir + n) % n];
}

/**
 * F8: the next chat waiting for the user (approval, question, plan), in the attention chip's order,
 * after the open one and wrapping. Null when no other chat waits.
 */
export function nextNeedingYou(rows: AttentionRow[], activeId: string): string | null {
  const ids = rows.filter((r) => r.att.state === "waiting").map((r) => r.thread.id);
  const i = ids.indexOf(activeId);
  if (i < 0) return ids[0] ?? null;
  return ids.length > 1 ? ids[(i + 1) % ids.length] : null;
}

export type MenuEntry = { cmd: MenuCmd; label: MsgKey; keys?: string; checked?: boolean; disabled?: boolean };
export type MenuLine = MenuEntry | "sep";
export type AppMenu = { id: MenuId; label: MsgKey; items: MenuLine[] };

export type MenuState = {
  hasWorkspace: boolean;
  hasTabs: boolean;
  /** At least two tabs: Ctrl+Tab has somewhere to go. */
  canCycleTabs: boolean;
  /** Main found VS Code on PATH. */
  vscode: boolean;
  /** The file view shows a file (or diff) that VS Code can open. */
  fileShown: boolean;
  changesShown: boolean;
  filesShown: boolean;
  chatShown: boolean;
  /** The chat list, left column. */
  agentsShown: boolean;
  detailsShown: boolean;
  /** A chat with a message is open, and there is room for its details. */
  canToggleDetails: boolean;
  panelOpen: boolean;
  previewOpen: boolean;
  /** Away jobs page (T-280.9). Absent: the TS core is not running. */
  jobs?: { open: boolean };
  /** Absent: the TS core is not running. */
  metrics?: { open: boolean };
  /** Absent: not a dev checkout. */
  evals?: { open: boolean };
  needingYou: boolean;
  canStop: boolean;
  mode: SessionMode;
};

/** Drops separators at the ends and doubled ones (items hidden for this state leave gaps). */
function tidy(lines: (MenuLine | null)[]): MenuLine[] {
  const out: MenuLine[] = [];
  for (const l of lines) {
    if (!l) continue;
    if (l === "sep" && (!out.length || out[out.length - 1] === "sep")) continue;
    out.push(l);
  }
  while (out[out.length - 1] === "sep") out.pop();
  return out;
}

/** Menu label of every command. */
export const CMD_LABEL: Record<MenuCmd, MsgKey> = {
  newChat: "menu.newChat",
  openFolder: "menu.openFolder",
  closeTab: "menu.closeTab",
  closeAllTabs: "menu.closeAllTabs",
  openFileInVsCode: "menu.openFileInVsCode",
  openFolderInVsCode: "menu.openFolderInVsCode",
  settings: "menu.settings",
  closeWindow: "menu.closeWindow",
  quit: "menu.quitApp",
  toggleChanges: "panel.changes",
  toggleFiles: "panel.files",
  toggleChat: "menu.chatWorkspace",
  toggleAgents: "menu.agentsSidebar",
  toggleDetails: "menu.details",
  togglePanel: "menu.panel",
  terminal: "panel.terminal",
  output: "panel.output",
  togglePreview: "shell.previewMenu",
  toggleJobs: "menu.jobs",
  toggleMetrics: "metrics.title",
  toggleEvals: "evals.menu",
  nextTab: "menu.nextTab",
  prevTab: "menu.prevTab",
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

function item(cmd: MenuCmd, extra: Partial<MenuEntry> = {}): MenuEntry {
  const keys = shortcutLabel(cmd);
  return { cmd, label: CMD_LABEL[cmd], ...(keys ? { keys } : {}), ...extra };
}

export function buildMenus(s: MenuState): AppMenu[] {
  return [
    {
      id: "file",
      label: "menu.file",
      items: tidy([
        item("newChat", { disabled: !s.hasWorkspace }),
        item("openFolder"),
        "sep",
        item("closeTab", { disabled: !s.hasTabs }),
        item("closeAllTabs", { disabled: !s.hasTabs }),
        "sep",
        s.vscode ? item("openFileInVsCode", { disabled: !s.fileShown }) : null,
        s.vscode ? item("openFolderInVsCode", { disabled: !s.hasWorkspace }) : null,
        "sep",
        item("settings"),
        "sep",
        item("closeWindow"),
        item("quit"),
      ]),
    },
    {
      id: "view",
      label: "menu.view",
      items: tidy([
        item("toggleAgents", { checked: s.agentsShown }),
        item("toggleChat", { checked: s.chatShown }),
        item("toggleDetails", { checked: s.detailsShown, disabled: !s.canToggleDetails }),
        item("togglePanel", { checked: s.panelOpen }),
        "sep",
        item("toggleChanges", { checked: s.changesShown }),
        item("togglePreview", { checked: s.previewOpen }),
        item("terminal"),
        item("toggleFiles", { checked: s.filesShown }),
        item("output"),
        "sep",
        s.jobs ? item("toggleJobs", { checked: s.jobs.open }) : null,
        s.metrics ? item("toggleMetrics", { checked: s.metrics.open }) : null,
        s.evals ? item("toggleEvals", { checked: s.evals.open }) : null,
      ]),
    },
    {
      id: "go",
      label: "menu.go",
      items: tidy([
        item("quickOpen", { disabled: !s.hasWorkspace }),
        "sep",
        item("nextTab", { disabled: !s.canCycleTabs }),
        item("prevTab", { disabled: !s.canCycleTabs }),
        "sep",
        item("nextNeedingYou", { disabled: !s.needingYou }),
      ]),
    },
    {
      id: "chat",
      label: "menu.chat",
      items: tidy([
        item("stop", { disabled: !s.canStop }),
        "sep",
        item("modeAgent", { checked: s.mode === "agent" }),
        item("modePlan", { checked: s.mode === "plan" }),
        item("modeAsk", { checked: s.mode === "ask" }),
      ]),
    },
    {
      id: "help",
      label: "menu.help",
      items: tidy([
        item("shortcuts"),
        item("logs"),
        item("dataFolder"),
        "sep",
        item("reload"),
        item("devTools"),
        "sep",
        item("about"),
      ]),
    },
  ];
}
