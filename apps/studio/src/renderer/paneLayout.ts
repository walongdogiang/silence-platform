/** Pane column width (`silence.shell.paneWidth`): default, limits, storage. */
export const PANE_DEFAULT = 520;
export const PANE_MIN = 360;
/** At most this share of the window, so the chat never disappears while resizing. */
export const PANE_MAX_SHARE = 0.7;

export function clampPaneWidth(width: number, windowWidth: number): number {
  const max = Math.max(PANE_MIN, Math.floor(windowWidth * PANE_MAX_SHARE));
  if (!Number.isFinite(width)) return PANE_DEFAULT;
  return Math.round(Math.min(max, Math.max(PANE_MIN, width)));
}

export function loadPaneWidth(raw: string | null, windowWidth: number): number {
  const n = raw ? Number(raw) : NaN;
  return clampPaneWidth(Number.isFinite(n) ? n : PANE_DEFAULT, windowWidth);
}

/** Narrowest chat column that still fits the settings row under the input box (T-220). */
export const CHAT_MIN = 420;
/** Width of the chat history bar (`--context-w` in styles.css: 310px, 240px at 1280px and below). */
export function historyWidth(windowWidth: number): number {
  return windowWidth <= 1280 ? 240 : 310;
}

/**
 * Whether the open pane would leave the chat narrower than `CHAT_MIN` with the chat history bar shown (T-220).
 * Then the bar folds for as long as the pane is open; the user's own show/hide choice is not touched.
 */
export function historySqueezed(w: { window: number; explorer: number; history: number; pane: number }): boolean {
  return w.window - w.explorer - w.history - w.pane < CHAT_MIN;
}

/**
 * Pane width actually shown: the saved width, narrowed so the chat keeps `CHAT_MIN` next to the columns that are
 * shown (T-220), never below `PANE_MIN`. Wider than that needs the pane's maximize button.
 */
export function fitPaneWidth(pane: number, w: { window: number; explorer: number; history: number }): number {
  return Math.max(PANE_MIN, Math.min(pane, w.window - w.explorer - w.history - CHAT_MIN));
}
