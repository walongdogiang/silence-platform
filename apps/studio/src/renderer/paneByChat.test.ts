import { describe, expect, it } from "vitest";
import { closeTab, loadPaneByChat, PANE_BY_CHAT_MAX, PANE_DEFAULT_STATE, paneFor, type PaneState, savePaneByChat, setPaneFor, showTab, toggleTab } from "./paneByChat";

const on = (tab: PaneState["tab"], tabs: PaneState["tabs"]): PaneState => ({ open: true, tab, tabs });

describe("paneByChat", () => {
  it("a new chat starts with the pane closed, on the list of tools", () => {
    expect(paneFor({}, "new")).toEqual({ open: false, tab: "home", tabs: [] });
  });

  it("remembers open/closed and the tabs per chat, through storage", () => {
    let m = setPaneFor({}, "a", on("terminal", ["changes", "terminal"]), 1);
    m = setPaneFor(m, "b", on("preview", ["preview"]), 2);
    m = setPaneFor(m, "a", { ...paneFor(m, "a"), open: false }, 3);
    expect(paneFor(m, "a")).toEqual({ open: false, tab: "terminal", tabs: ["changes", "terminal"] });
    expect(loadPaneByChat(savePaneByChat(m))).toEqual(m);
  });

  it("ignores bad data; a tab that is not there any more is the list of tools", () => {
    expect(loadPaneByChat("not json")).toEqual({});
    expect(loadPaneByChat("[1]")).toEqual({});
    expect(paneFor(loadPaneByChat('{"x":{"open":true,"tab":"weird","tabs":["weird","files","files"]}}'), "x")).toEqual(on("home", ["files"]));
    expect(paneFor(loadPaneByChat('{"x":{"open":true,"tab":"browser","tabs":["changes"]}}'), "x")).toEqual(on("home", ["changes"]));
  });

  it("saved before T-372.4: Terminal and Preview on screen become a tab, all else the list of tools", () => {
    const old = (open: boolean, tab: string) => paneFor(loadPaneByChat(JSON.stringify({ x: { open, tab, at: 1 } })), "x");
    expect(old(true, "terminal")).toEqual(on("terminal", ["terminal"]));
    expect(old(true, "preview")).toEqual(on("preview", ["preview"]));
    expect(old(true, "output")).toEqual(on("home", []));
    expect(old(true, "browser")).toEqual(on("home", []));
    expect(old(false, "terminal")).toEqual(PANE_DEFAULT_STATE);
  });

  it("keeps the most recently changed chats only", () => {
    let m = {};
    for (let i = 0; i <= PANE_BY_CHAT_MAX; i++) m = setPaneFor(m, `c${i}`, on("home", []), i);
    expect(Object.keys(m)).toHaveLength(PANE_BY_CHAT_MAX);
    expect(paneFor(m, "c0").open).toBe(false);
    expect(paneFor(m, `c${PANE_BY_CHAT_MAX}`).open).toBe(true);
  });

  it("an unchanged state keeps the same object (no extra save)", () => {
    const m = setPaneFor({}, "a", on("files", ["files"]), 1);
    expect(setPaneFor(m, "a", on("files", ["files"]), 2)).toBe(m);
  });

  it("opens each tool once, closes to the neighbour, and a second press closes the pane", () => {
    let s = showTab(showTab(PANE_DEFAULT_STATE, "changes"), "files");
    s = showTab(showTab(s, "terminal"), "files");
    expect(s).toEqual(on("files", ["changes", "files", "terminal"]));
    expect(closeTab(s, "changes")).toEqual(on("files", ["files", "terminal"]));
    s = closeTab(s, "files");
    expect(s).toEqual(on("terminal", ["changes", "terminal"]));
    s = closeTab(s, "terminal");
    expect(s.tab).toBe("changes");
    expect(closeTab(s, "changes")).toEqual(on("home", []));
    expect(showTab(s, "browser").tabs).toEqual(["changes"]);
    expect(toggleTab(s, "changes")).toEqual({ ...s, open: false });
    expect(toggleTab(s, "preview")).toEqual(on("preview", ["changes", "preview"]));
  });
});
