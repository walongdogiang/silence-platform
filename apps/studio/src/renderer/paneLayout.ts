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
/** Chat list, left column (`silence.shell.chatsWidth`). */
export const CHATS = { min: 180, max: 420, start: 220 };
/**
 * Saved by Studio before T-372, when the file tree was open by default (and written as open on every start) and the chat
 * list was on the right: nobody chose those, so the new columns have keys of their own.
 */
export const LEGACY_COLUMN_KEYS = ["silence.shell.explorer", "silence.shell.history"];
/** Details of the open chat, right column (`silence.shell.detailsWidth`). */
export const DETAILS = { min: 230, max: 440, start: 280 };

export function clampColumn(width: number, c: { min: number; max: number; start: number }): number {
  return Number.isFinite(width) ? Math.round(Math.min(c.max, Math.max(c.min, width))) : c.start;
}

/** A saved width; nothing saved = the default. */
export function loadColumn(raw: string | null, c: { min: number; max: number; start: number }): number {
  return clampColumn(raw ? Number(raw) : NaN, c);
}

/**
 * Whether the open pane would leave the chat narrower than `CHAT_MIN` with the chat list shown (T-220): only with the
 * file tree open too, in a narrow window. Then the list folds for as long as the pane is open; the user's own
 * show/hide choice is not touched.
 */
export function historySqueezed(w: { window: number; explorer: number; history: number; pane: number }): boolean {
  return w.window - w.explorer - w.history - Math.min(w.pane, PANE_MIN) < CHAT_MIN;
}

/** Whether the details column leaves the chat its `CHAT_MIN` next to the columns on the left. */
export function detailsFit(w: { window: number; explorer: number; history: number; details: number }): boolean {
  return w.window - w.explorer - w.history - w.details >= CHAT_MIN;
}

/**
 * Pane width actually shown: the saved width, narrowed so the chat keeps `CHAT_MIN` next to the columns that are
 * shown (T-220), never below `PANE_MIN`. Wider than that needs the pane's maximize button.
 */
export function fitPaneWidth(pane: number, w: { window: number; explorer: number; history: number }): number {
  return Math.max(PANE_MIN, Math.min(pane, w.window - w.explorer - w.history - CHAT_MIN));
}
