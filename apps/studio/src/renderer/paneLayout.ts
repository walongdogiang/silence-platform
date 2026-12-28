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
 * Saved by Studio before T-372, when the file tree was a column open by default and the chat list was on the right, and
 * (`files`, `explorerWidth`) before the tree became a tab of the pane (T-372.4).
 */
export const LEGACY_COLUMN_KEYS = ["silence.shell.explorer", "silence.shell.history", "silence.shell.files", "silence.shell.explorerWidth"];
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
 * The chat list as it is shown: the saved width (0 = closed), narrowed so the chat keeps `CHAT_MIN`. The saved width is not
 * touched. `fits` false: even at its narrowest the chat has too little (the pane, in a small window zoomed in); then the
 * list folds while the pane is open (T-220).
 */
export function leftColumn(w: { window: number; chats: number; pane: boolean }): { chats: number; fits: boolean } {
  const room = w.window - CHAT_MIN - (w.pane ? PANE_MIN : 0);
  const chats = w.chats && Math.min(w.chats, Math.max(CHATS.min, room));
  return { chats, fits: chats <= room };
}

/** The details column as it is shown next to a chat list `chats` wide: narrowed so the chat keeps `CHAT_MIN`, 0 = no room for it. */
export function fitDetails(details: number, window: number, chats: number): number {
  const room = window - chats - CHAT_MIN;
  return room < DETAILS.min ? 0 : Math.min(details, room);
}

/**
 * What gives way when the details are asked for by hand: the pane always, then a chat list made wide. The width of the
 * list to keep (0 = closed), or null when nothing helps: then nothing may close for it (T-372.2).
 */
export function roomForDetails(w: { window: number; chats: number; details: number }): number | null {
  for (const chats of [w.chats, Math.min(w.chats, CHATS.start), Math.min(w.chats, CHATS.min)])
    if (fitDetails(w.details, w.window, leftColumn({ window: w.window, chats, pane: false }).chats)) return chats;
  return null;
}

/**
 * Pane width actually shown: the saved width, narrowed so the chat keeps `CHAT_MIN` next to the chat list as it is
 * shown (T-220), never below `PANE_MIN`. Wider than that needs the pane's maximize button.
 */
export function fitPaneWidth(pane: number, w: { window: number; chats: number }): number {
  return Math.max(PANE_MIN, Math.min(pane, w.window - w.chats - CHAT_MIN));
}
