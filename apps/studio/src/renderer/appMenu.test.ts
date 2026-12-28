import { describe, expect, it } from "vitest";
import {
  buildMenus,
  nextNeedingYou,
  SHORTCUTS,
  shortcutFor,
  shortcutLabel,
  shortcutRows,
  stepTab,
  type MenuCmd,
  type MenuEntry,
  type MenuState,
} from "./appMenu";
import type { AttentionRow } from "./attention";
import { MSG_KEYS } from "./i18n";
import type { ChatThread } from "./models";

const state = (over: Partial<MenuState> = {}): MenuState => ({
  hasWorkspace: true,
  hasTabs: true,
  canCycleTabs: true,
  vscode: true,
  fileShown: true,
  changesShown: false,
  filesShown: true,
  chatShown: true,
  agentsShown: true,
  detailsShown: true,
  canToggleDetails: true,
  panelOpen: false,
  previewOpen: false,
  needingYou: false,
  canStop: false,
  mode: "agent",
  ...over,
});
const entries = (s: MenuState) => buildMenus(s).flatMap((m) => m.items.filter((l): l is MenuEntry => l !== "sep"));
const find = (s: MenuState, cmd: MenuCmd) => entries(s).find((e) => e.cmd === cmd);
const key = (code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  code,
  ctrlKey: Boolean(mods.ctrl),
  shiftKey: Boolean(mods.shift),
  altKey: Boolean(mods.alt),
});

describe("buildMenus (T-217)", () => {
  it("has File, View, Go, Chat, Help and no editing menus", () => {
    expect(buildMenus(state()).map((m) => m.id)).toEqual(["file", "view", "go", "chat", "help"]);
  });

  it("every label is a real string key, every item a command", () => {
    for (const m of buildMenus(state({ metrics: { open: false }, evals: { open: false } }))) {
      expect(MSG_KEYS).toContain(m.label);
      for (const l of m.items) if (l !== "sep") expect(MSG_KEYS).toContain(l.label);
    }
  });

  it("shows on each item the first key of its shortcut", () => {
    for (const e of entries(state())) expect(e.keys).toBe(shortcutLabel(e.cmd));
    expect(find(state(), "closeTab")?.keys).toBe("Ctrl+W");
    expect(find(state(), "settings")?.keys).toBe("Ctrl+,");
    expect(find(state(), "terminal")?.keys).toBe("Ctrl+`");
    expect(find(state(), "nextNeedingYou")?.keys).toBe("F8");
  });

  it("no separator at the ends or twice in a row", () => {
    for (const s of [state(), state({ vscode: false })]) {
      for (const m of buildMenus(s)) {
        expect(m.items[0]).not.toBe("sep");
        expect(m.items[m.items.length - 1]).not.toBe("sep");
        m.items.forEach((l, i) => i > 0 && l === "sep" && expect(m.items[i - 1]).not.toBe("sep"));
      }
    }
  });

  it("hides the VS Code items when VS Code is not found; greys the file item with no file shown", () => {
    expect(find(state({ vscode: false }), "openFileInVsCode")).toBeUndefined();
    expect(find(state({ vscode: false }), "openFolderInVsCode")).toBeUndefined();
    expect(find(state({ fileShown: false }), "openFileInVsCode")?.disabled).toBe(true);
  });

  it("ticks what is on, greys what cannot run", () => {
    const s = state({ panelOpen: true, mode: "plan", canStop: false, needingYou: false, canCycleTabs: false });
    expect(find(s, "togglePanel")?.checked).toBe(true);
    expect(find(s, "toggleFiles")?.checked).toBe(true);
    expect(find(s, "modePlan")?.checked).toBe(true);
    expect(find(s, "modeAgent")?.checked).toBe(false);
    expect(find(s, "stop")?.disabled).toBe(true);
    expect(find(s, "nextNeedingYou")?.disabled).toBe(true);
    expect(find(s, "nextTab")?.disabled).toBe(true);
    // The chat list stays when the chat area is hidden; the details need a chat with a message (T-372.1).
    expect(find(state({ chatShown: false }), "toggleAgents")).toMatchObject({ checked: true });
    expect(find(state({ canToggleDetails: false, detailsShown: false }), "toggleDetails")).toMatchObject({ disabled: true, checked: false });
  });

  it("Metrics and Evals only when they exist", () => {
    expect(find(state(), "toggleMetrics")).toBeUndefined();
    expect(find(state({ metrics: { open: true } }), "toggleMetrics")?.checked).toBe(true);
    expect(find(state(), "toggleEvals")).toBeUndefined();
  });
});

describe("shortcutFor", () => {
  it("Ctrl+K opens quick open in the capture pass only, never from the terminal (T-224)", () => {
    expect(shortcutFor(key("KeyK", { ctrl: true }), false, true)).toBe("quickOpen");
    expect(shortcutFor(key("KeyK", { ctrl: true }))).toBeNull();
    expect(shortcutFor(key("KeyK", { ctrl: true }), true, true)).toBeNull();
    expect(shortcutFor(key("KeyN", { ctrl: true }), false, true)).toBeNull();
    expect(Object.entries(SHORTCUTS).filter(([, s]) => s?.capture).map(([c]) => c)).toEqual(["quickOpen"]);
  });

  it("maps each key by code (keys replayed from Preview have no `key`)", () => {
    expect(shortcutFor(key("KeyN", { ctrl: true }))).toBe("newChat");
    expect(shortcutFor(key("KeyO", { ctrl: true }))).toBe("openFolder");
    expect(shortcutFor(key("KeyW", { ctrl: true }))).toBe("closeTab");
    expect(shortcutFor(key("F4", { ctrl: true }))).toBe("closeTab");
    expect(shortcutFor(key("Comma", { ctrl: true }))).toBe("settings");
    expect(shortcutFor(key("Backquote", { ctrl: true }))).toBe("terminal");
    expect(shortcutFor(key("Tab", { ctrl: true }))).toBe("nextTab");
    expect(shortcutFor(key("Tab", { ctrl: true, shift: true }))).toBe("prevTab");
    expect(shortcutFor(key("F8"))).toBe("nextNeedingYou");
    expect(shortcutFor(key("KeyB", { ctrl: true }))).toBe("toggleAgents");
    expect(shortcutFor(key("KeyF", { ctrl: true, shift: true }))).toBe("toggleFiles");
    expect(shortcutFor(key("KeyB", { ctrl: true, shift: true }))).toBe("togglePreview");
    expect(shortcutFor(key("KeyJ", { ctrl: true }))).toBe("togglePanel");
    expect(shortcutFor(key("KeyU", { ctrl: true, alt: true }))).toBe("toggleDetails");
  });

  it("needs the exact modifiers", () => {
    expect(shortcutFor(key("KeyN"))).toBeNull();
    expect(shortcutFor(key("KeyN", { ctrl: true, shift: true }))).toBeNull();
    expect(shortcutFor(key("F8", { shift: true }))).toBeNull();
    expect(shortcutFor({ ...key("KeyN", { ctrl: true }), metaKey: true })).toBeNull();
  });

  it("leaves native keys to Electron / Windows", () => {
    expect(shortcutFor(key("KeyR", { ctrl: true }))).toBeNull();
    expect(shortcutFor(key("KeyI", { ctrl: true, shift: true }))).toBeNull();
    expect(shortcutFor(key("F4", { alt: true }))).toBeNull();
  });

  it("in the terminal only the pane keys that worked there before; Ctrl+W, Ctrl+B stay with the shell", () => {
    expect(shortcutFor(key("KeyW", { ctrl: true }), true)).toBeNull();
    expect(shortcutFor(key("KeyB", { ctrl: true }), true)).toBeNull();
    expect(shortcutFor(key("KeyN", { ctrl: true }), true)).toBeNull();
    expect(shortcutFor(key("KeyJ", { ctrl: true }), true)).toBe("togglePanel");
    expect(shortcutFor(key("KeyU", { ctrl: true, alt: true }), true)).toBe("toggleDetails");
  });

  it("no two commands share a key", () => {
    const seen = new Set<string>();
    for (const s of Object.values(SHORTCUTS)) {
      for (const c of s!.combos) {
        const id = `${c.ctrl}${c.shift}${c.alt}${c.code}`;
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
    }
  });

  it("Settings → Shortcuts lists every menu shortcut with all its keys", () => {
    const rows = shortcutRows();
    expect(rows.map((r) => r.cmd)).toEqual(Object.keys(SHORTCUTS));
    expect(rows.find((r) => r.cmd === "closeTab")?.keys).toEqual([["Ctrl", "W"], ["Ctrl", "F4"]]);
    for (const r of rows) expect(MSG_KEYS).toContain(r.label);
  });
});

describe("stepTab", () => {
  const ids = ["a", "b", "c"];
  it("next is the tab to the right, previous to the left, wrapping", () => {
    expect(stepTab(ids, "a", 1)).toBe("b");
    expect(stepTab(ids, "c", 1)).toBe("a");
    expect(stepTab(ids, "a", -1)).toBe("c");
    expect(stepTab(ids, "b", -1)).toBe("a");
  });
  it("nowhere to go with one or no tab; no open tab → the first", () => {
    expect(stepTab(["a"], "a", 1)).toBeNull();
    expect(stepTab([], "", 1)).toBeNull();
    expect(stepTab(ids, "", 1)).toBe("a");
  });
});

describe("nextNeedingYou", () => {
  const row = (id: string, state: "waiting" | "running" | "new"): AttentionRow => ({
    thread: { id } as ChatThread,
    att: { state },
  });
  const rows = [row("w1", "waiting"), row("w2", "waiting"), row("r", "running"), row("n", "new")];
  it("goes to the next waiting chat after the open one, wrapping, skipping running and new", () => {
    expect(nextNeedingYou(rows, "r")).toBe("w1");
    expect(nextNeedingYou(rows, "w1")).toBe("w2");
    expect(nextNeedingYou(rows, "w2")).toBe("w1");
  });
  it("null when nothing else waits", () => {
    expect(nextNeedingYou([row("w1", "waiting"), row("r", "running")], "w1")).toBeNull();
    expect(nextNeedingYou([row("r", "running")], "")).toBeNull();
  });
});
