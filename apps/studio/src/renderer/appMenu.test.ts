import { describe, expect, it } from "vitest";
import { CMD_LABEL, commandsFor, MORE, nextNeedingYou, SHORTCUTS, shortcutFor, shortcutRows, stepChat, type CommandState, type MenuCmd } from "./appMenu";
import type { AttentionRow } from "./attention";
import { MSG_KEYS } from "./i18n";
import type { ChatThread } from "./models";

const state = (over: Partial<CommandState> = {}): CommandState => ({
  hasWorkspace: true,
  canStep: true,
  vscode: true,
  fileShown: true,
  toolShown: true,
  canToggleDetails: true,
  coreOn: true,
  needingYou: true,
  canStop: true,
  mode: "agent",
  ...over,
});
const key = (code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  code,
  ctrlKey: Boolean(mods.ctrl),
  shiftKey: Boolean(mods.shift),
  altKey: Boolean(mods.alt),
});

describe("commandsFor: there are no menus, so Ctrl+K has to have every command (T-372.5)", () => {
  it("each command is found there when it does something; Search itself is what is open", () => {
    const seen = new Set<MenuCmd>([...commandsFor(state()), ...commandsFor(state({ mode: "plan" }))]);
    expect((Object.keys(CMD_LABEL) as MenuCmd[]).filter((c) => !seen.has(c))).toEqual(["quickOpen"]);
  });

  it("one that would do nothing now is left out", () => {
    const without = (over: Partial<CommandState>) => {
      const now = commandsFor(state(over));
      return commandsFor(state()).filter((c) => !now.includes(c));
    };
    expect(without({ hasWorkspace: false })).toEqual(["newChat", "openFolderInVsCode"]);
    expect(without({ canStep: false })).toEqual(["nextChat", "prevChat"]);
    expect(without({ vscode: false })).toEqual(["openFolderInVsCode", "openFileInVsCode"]);
    expect(without({ fileShown: false })).toEqual(["openFileInVsCode"]);
    expect(without({ toolShown: false })).toEqual(["closeTool"]);
    expect(without({ canToggleDetails: false })).toEqual(["toggleDetails"]);
    expect(without({ coreOn: false })).toEqual(["toggleJobs", "toggleMetrics", "phone"]);
    expect(without({ needingYou: false })).toEqual(["nextNeedingYou"]);
    expect(without({ canStop: false })).toEqual(["stop"]);
    expect(commandsFor(state())).not.toContain("modeAgent");
  });

  it("every command has a name, and More only holds commands", () => {
    for (const k of Object.values(CMD_LABEL)) expect(MSG_KEYS).toContain(k);
    for (const x of MORE) if (x !== "-") expect(CMD_LABEL[x]).toBeTruthy();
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
    expect(shortcutFor(key("KeyW", { ctrl: true }))).toBe("closeTool");
    expect(shortcutFor(key("F4", { ctrl: true }))).toBe("closeTool");
    expect(shortcutFor(key("Comma", { ctrl: true }))).toBe("settings");
    expect(shortcutFor(key("Backquote", { ctrl: true }))).toBe("terminal");
    expect(shortcutFor(key("Tab", { ctrl: true }))).toBe("nextChat");
    expect(shortcutFor(key("Tab", { ctrl: true, shift: true }))).toBe("prevChat");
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

  it("Settings → Shortcuts lists every shortcut with all its keys", () => {
    const rows = shortcutRows();
    expect(rows.map((r) => r.cmd)).toEqual(Object.keys(SHORTCUTS));
    expect(rows.find((r) => r.cmd === "closeTool")?.keys).toEqual([["Ctrl", "W"], ["Ctrl", "F4"]]);
    for (const r of rows) expect(MSG_KEYS).toContain(r.label);
  });
});

describe("stepChat", () => {
  const ids = ["a", "b", "c"];
  it("next is the chat below, previous the one above, wrapping", () => {
    expect(stepChat(ids, "a", 1)).toBe("b");
    expect(stepChat(ids, "c", 1)).toBe("a");
    expect(stepChat(ids, "a", -1)).toBe("c");
    expect(stepChat(ids, "b", -1)).toBe("a");
  });
  it("from a chat that is not listed (a new one): the first, or the last", () => {
    expect(stepChat(ids, "", 1)).toBe("a");
    expect(stepChat(ids, "", -1)).toBe("c");
  });
  it("nowhere to go with one or no chat", () => {
    expect(stepChat(["a"], "a", 1)).toBeNull();
    expect(stepChat([], "", 1)).toBeNull();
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
