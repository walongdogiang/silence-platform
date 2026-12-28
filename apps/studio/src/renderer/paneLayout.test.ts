import { describe, expect, it } from "vitest";
import { CHAT_MIN, CHATS, clampColumn, DETAILS, fitDetails, fitPaneWidth, leftColumn, loadColumn, PANE_MIN, roomForDetails } from "./paneLayout";

const chats = CHATS.start;

describe("side columns (T-372.1)", () => {
  it("a saved width is kept within the column's limits; nothing or nonsense = the default", () => {
    expect(loadColumn(null, CHATS)).toBe(220);
    expect(loadColumn("abc", DETAILS)).toBe(280);
    expect(loadColumn("300.6", CHATS)).toBe(301);
    expect(clampColumn(20, CHATS)).toBe(CHATS.min);
    expect(clampColumn(9999, DETAILS)).toBe(DETAILS.max);
  });

  it("the details leave the chat its room: narrowed first, gone only when they would be too narrow", () => {
    expect(1366 - chats - fitDetails(280, 1366, chats)).toBeGreaterThanOrEqual(860);
    expect(fitDetails(280, 1100, chats)).toBe(280);
    // 1004px: the smallest window, one step zoomed in.
    expect(fitDetails(440, 1004, chats)).toBe(364);
    expect(fitDetails(280, 860, chats)).toBe(0);
  });
});

describe("leftColumn: what is left of the chat never leaves it under CHAT_MIN", () => {
  it("shows the saved width when there is room, a wide one narrowed in a small window", () => {
    expect(leftColumn({ window: 1100, chats, pane: true })).toEqual({ chats, fits: true });
    expect(leftColumn({ window: 1100, chats: 0, pane: true })).toEqual({ chats: 0, fits: true });
    expect(leftColumn({ window: 1100, chats: CHATS.max, pane: true })).toEqual({ chats: 320, fits: true });
    for (const window of [1004, 1100, 1366]) for (const c of [0, 180, 420]) expect(window - leftColumn({ window, chats: c, pane: false }).chats).toBeGreaterThanOrEqual(CHAT_MIN);
  });

  // T-220: opening the pane at 1366px left the chat ~290px wide and hid the model button.
  it("says when it cannot fit: the pane in the smallest window, zoomed in", () => {
    expect(leftColumn({ window: 880, chats, pane: true }).fits).toBe(false);
    expect(leftColumn({ window: 1366, chats: CHATS.max, pane: true }).fits).toBe(true);
  });

  it("uses a chat minimum that fits the settings row", () => {
    expect(CHAT_MIN).toBe(420);
  });
});

describe("fitPaneWidth", () => {
  it("narrows the pane so the chat keeps CHAT_MIN, down to PANE_MIN", () => {
    expect(fitPaneWidth(520, { window: 1366, chats })).toBe(520);
    // 1100 − 220 − 420 = 460: the saved 520 shows as 460.
    expect(fitPaneWidth(520, { window: 1100, chats })).toBe(460);
    expect(fitPaneWidth(520, { window: 880, chats })).toBe(PANE_MIN);
  });
});

describe("roomForDetails (T-372.2): what closes when the details are asked for", () => {
  const ask = (window: number, c = chats) => roomForDetails({ window, chats: c, details: 280 });
  it("only what has to: nothing, then the width of the chat list; null when nothing helps", () => {
    expect(ask(1100)).toBe(chats);
    expect(ask(1000, 420)).toBe(CHATS.start);
    expect(ask(840)).toBe(CHATS.min);
    expect(ask(785)).toBeNull();
    // A chat list hidden by the user is room as well.
    expect(ask(785, 0)).toBe(0);
  });
  it("what it gives always fits", () => {
    for (let window = 600; window <= 1600; window += 10)
      for (const c of [0, 180, 420]) {
        const r = ask(window, c);
        if (r !== null) expect(fitDetails(280, window, leftColumn({ window, chats: r, pane: false }).chats)).toBeGreaterThanOrEqual(DETAILS.min);
      }
  });
});
