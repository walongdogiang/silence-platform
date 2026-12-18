import { describe, expect, it } from "vitest";
import { CHAT_MIN, fitPaneWidth, historySqueezed, PANE_MIN } from "./paneLayout";

// T-220: opening the pane at 1366px left the chat ~290px wide and hid the model button.
describe("historySqueezed", () => {
  it("folds the chat history bar when the pane would leave the chat too narrow", () => {
    // 1366 − Explorer 240 − Agents 310 − pane 520 = 296 < CHAT_MIN.
    expect(historySqueezed({ window: 1366, explorer: 240, history: 310, pane: 520 })).toBe(true);
    expect(historySqueezed({ window: 1100, explorer: 240, history: 240, pane: 360 })).toBe(true);
  });

  it("keeps it when there is room, or when nothing would squeeze the chat", () => {
    expect(historySqueezed({ window: 1920, explorer: 240, history: 310, pane: 520 })).toBe(false);
    expect(historySqueezed({ window: 1366, explorer: 0, history: 310, pane: 520 })).toBe(false);
    // Folding would not help: the chat is short of room even without the chat history bar.
    expect(historySqueezed({ window: 900, explorer: 240, history: 240, pane: 520 })).toBe(true);
  });

  it("uses a chat minimum that fits the settings row", () => {
    expect(CHAT_MIN).toBe(420);
  });
});

describe("fitPaneWidth", () => {
  it("narrows the pane so the chat keeps CHAT_MIN, down to PANE_MIN", () => {
    // 1100 − Explorer 240 − 420 = 440: the saved 520 shows as 440.
    expect(fitPaneWidth(520, { window: 1100, explorer: 240, history: 0 })).toBe(440);
    expect(fitPaneWidth(520, { window: 1366, explorer: 240, history: 0 })).toBe(520);
    expect(fitPaneWidth(520, { window: 1100, explorer: 240, history: 240 })).toBe(PANE_MIN);
  });
});
