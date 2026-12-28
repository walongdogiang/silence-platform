/**
 * Characters that show nothing or reorder the text around them (control, zero-width, bidirectional, blank
 * letters, tags, variation selectors, a return inside a line): code can read differently from what runs. Zero-width joiners and
 * U+FE0F stay: emoji and some scripts need them.
 */
export const HIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\u2800\u3164\ufe00-\ufe0e\ufeff\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]|\r(?!$)/u;
export const HIDDEN_SPLIT = new RegExp(`(${HIDDEN.source})`, "u");

/** How many hidden characters a line has. */
export const hiddenIn = (text: string): number => (HIDDEN.test(text) ? (text.split(HIDDEN_SPLIT).length - 1) / 2 : 0);
