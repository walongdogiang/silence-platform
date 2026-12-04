import { describe, expect, it } from "vitest";
import { loadPaneByChat, PANE_BY_CHAT_MAX, paneFor, savePaneByChat, setPaneFor } from "./paneByChat";

describe("paneByChat", () => {
  it("a new chat starts with the pane closed on Terminal", () => {
    expect(paneFor({}, "new")).toEqual({ open: false, tab: "terminal" });
  });

  it("remembers open/closed and the tab per chat", () => {
    let m = setPaneFor({}, "a", { open: true, tab: "terminal" }, 1);
    m = setPaneFor(m, "b", { open: true, tab: "preview" }, 2);
    m = setPaneFor(m, "a", { open: false, tab: "terminal" }, 3);
    expect(paneFor(m, "a")).toEqual({ open: false, tab: "terminal" });
    expect(paneFor(m, "b")).toEqual({ open: true, tab: "preview" });
  });

  it("round-trips through storage and ignores bad data", () => {
    const m = setPaneFor({}, "a", { open: true, tab: "preview" }, 5);
    expect(loadPaneByChat(savePaneByChat(m))).toEqual(m);
    expect(loadPaneByChat("not json")).toEqual({});
    expect(loadPaneByChat("[1]")).toEqual({});
    expect(paneFor(loadPaneByChat('{"x":{"open":true,"tab":"weird"}}'), "x")).toEqual({ open: true, tab: "terminal" });
  });

  it("keeps the most recently changed chats only", () => {
    let m = {};
    for (let i = 0; i <= PANE_BY_CHAT_MAX; i++) m = setPaneFor(m, `c${i}`, { open: true, tab: "terminal" }, i);
    expect(Object.keys(m)).toHaveLength(PANE_BY_CHAT_MAX);
    expect(paneFor(m, "c0")).toEqual({ open: false, tab: "terminal" });
    expect(paneFor(m, `c${PANE_BY_CHAT_MAX}`).open).toBe(true);
  });

  it("an unchanged state keeps the same object (no extra save)", () => {
    const m = setPaneFor({}, "a", { open: true, tab: "terminal" }, 1);
    expect(setPaneFor(m, "a", { open: true, tab: "terminal" }, 2)).toBe(m);
  });
});
