import { describe, expect, it } from "vitest";
import { CHAT_MIN, CHATS, clampColumn, DETAILS, detailsFit, fitPaneWidth, historySqueezed, loadColumn, PANE_DEFAULT, PANE_MIN } from "./paneLayout";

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

  it("the details leave the chat its room at both window sizes, and give way to the file tree in a small one", () => {
    expect(1366 - chats - DETAILS.start).toBeGreaterThanOrEqual(860);
    expect(detailsFit({ window: 1100, explorer: 0, history: chats, details: DETAILS.start })).toBe(true);
    expect(detailsFit({ window: 1366, explorer: files, history: chats, details: DETAILS.start })).toBe(true);
    expect(detailsFit({ window: 1100, explorer: files, history: chats, details: DETAILS.start })).toBe(false);
  });
});

// T-220: opening the pane at 1366px left the chat ~290px wide and hid the model button.
describe("historySqueezed", () => {
  it("the chat list stays next to the pane, also in the smallest window and with a wide pane", () => {
    expect(historySqueezed({ window: 1366, explorer: 0, history: chats, pane: PANE_DEFAULT })).toBe(false);
    expect(historySqueezed({ window: 1100, explorer: 0, history: chats, pane: PANE_DEFAULT })).toBe(false);
    // The pane gives way first (`fitPaneWidth`).
    expect(historySqueezed({ window: 1366, explorer: files, history: chats, pane: 900 })).toBe(false);
  });

  it("folds only when the file tree and the narrowest pane leave the chat too little", () => {
    expect(historySqueezed({ window: 1100, explorer: files, history: chats, pane: PANE_DEFAULT })).toBe(true);
    expect(historySqueezed({ window: 1366, explorer: 480, history: CHATS.max, pane: PANE_DEFAULT })).toBe(true);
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
