import { describe, expect, it } from "vitest";
import { CHAT_MIN, CHATS, clampColumn, DETAILS, fitDetails, fitPaneWidth, leftColumns, loadColumn, PANE_MIN, roomForDetails } from "./paneLayout";

const chats = CHATS.start;
const files = 240;

describe("side columns (T-372.1)", () => {
  it("a saved width is kept within the column's limits; nothing or nonsense = the default", () => {
    expect(loadColumn(null, CHATS)).toBe(220);
    expect(loadColumn("abc", DETAILS)).toBe(280);
    expect(loadColumn("300.6", CHATS)).toBe(301);
    expect(clampColumn(20, CHATS)).toBe(CHATS.min);
    expect(clampColumn(9999, DETAILS)).toBe(DETAILS.max);
  });

  it("the details leave the chat its room: narrowed first, gone only when they would be too narrow", () => {
    expect(1366 - chats - fitDetails(280, 1366, { files: 0, chats })).toBeGreaterThanOrEqual(860);
    expect(fitDetails(280, 1100, { files: 0, chats })).toBe(280);
    expect(fitDetails(280, 1366, { files, chats })).toBe(280);
    // 1004px: the smallest window, one step zoomed in.
    expect(fitDetails(440, 1004, { files: 0, chats })).toBe(364);
    expect(fitDetails(280, 1100, { files, chats })).toBe(0);
  });
});

describe("leftColumns: what is left of the chat never leaves it under CHAT_MIN", () => {
  it("shows the saved widths when there is room", () => {
    expect(leftColumns({ window: 1366, files, chats, pane: true })).toEqual({ files, chats, fits: true });
    expect(leftColumns({ window: 1100, files: 0, chats, pane: true })).toEqual({ files: 0, chats, fits: true });
    expect(leftColumns({ window: 1100, files: 0, chats: 0, pane: false })).toEqual({ files: 0, chats: 0, fits: true });
  });

  it("columns made wide in a large window are narrowed in a small one, the file tree first", () => {
    expect(leftColumns({ window: 1100, files: 480, chats: CHATS.max, pane: false })).toEqual({ files: 260, chats: 420, fits: true });
    for (const window of [1004, 1100, 1366])
      for (const f of [0, 180, 480])
        for (const c of [0, 180, 420]) {
          const l = leftColumns({ window, files: f, chats: c, pane: false });
          expect(window - l.files - l.chats).toBeGreaterThanOrEqual(CHAT_MIN);
        }
  });

  // T-220: opening the pane at 1366px left the chat ~290px wide and hid the model button.
  it("says when it cannot fit: the pane and the file tree in a small window", () => {
    expect(leftColumns({ window: 1100, files, chats, pane: true }).fits).toBe(false);
    expect(leftColumns({ window: 1366, files: 480, chats: CHATS.max, pane: true }).fits).toBe(true);
  });

  it("uses a chat minimum that fits the settings row", () => {
    expect(CHAT_MIN).toBe(420);
  });
});

describe("fitPaneWidth", () => {
  it("narrows the pane so the chat keeps CHAT_MIN, down to PANE_MIN", () => {
    expect(fitPaneWidth(520, { window: 1366, explorer: 0, history: chats })).toBe(520);
    // 1100 − 220 − 420 = 460: the saved 520 shows as 460.
    expect(fitPaneWidth(520, { window: 1100, explorer: 0, history: chats })).toBe(460);
    expect(fitPaneWidth(520, { window: 1100, explorer: files, history: chats })).toBe(PANE_MIN);
  });
});

describe("roomForDetails (T-372.2): what closes when the details are asked for", () => {
  const ask = (window: number, over: Partial<{ files: number; chats: number; details: number }> = {}) => roomForDetails({ window, files: 0, chats, details: 280, ...over });
  it("only what has to: nothing, the file tree, then the width of the chat list", () => {
    expect(ask(1366, { files })).toEqual({ files, chats });
    expect(ask(1100, { files })).toEqual({ files: 0, chats });
    expect(ask(1000, { chats: 420 })).toEqual({ files: 0, chats: CHATS.start });
    expect(ask(840)).toEqual({ files: 0, chats: CHATS.min });
  });
  it("null when nothing helps, so nothing closes for it", () => {
    expect(ask(785, { files })).toBeNull();
    // A chat list hidden by the user is room as well.
    expect(ask(785, { chats: 0 })).toEqual({ files: 0, chats: 0 });
  });
  it("what it gives always fits", () => {
    for (let window = 600; window <= 1600; window += 10)
      for (const f of [0, 180, 480]) for (const c of [0, 180, 420]) {
        const r = ask(window, { files: f, chats: c });
        if (r) expect(fitDetails(280, window, leftColumns({ window, ...r, pane: false }))).toBeGreaterThanOrEqual(DETAILS.min);
      }
  });
});
