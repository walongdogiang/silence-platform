/** Key info from Electron's `before-input-event` (only the fields we read). */
export type KeyInput = { type: string; control: boolean; shift: boolean; alt: boolean; meta: boolean; code: string };

/** App shortcuts that must still work while the Preview page has focus (the view swallows keys otherwise). */
export function forwardedShortcut(input: KeyInput): boolean {
  if (input.type !== "keyDown" || input.meta) return false;
  const { control: c, shift: s, alt: a, code } = input;
  if (c && !s && !a && code === "KeyJ") return true; // toggle pane column
  if (c && !s && !a && code === "KeyB") return true; // chat list
  if (c && s && !a && code === "KeyB") return true; // Preview tab
  if (c && !s && a && code === "KeyU") return true; // details of the open chat
  if (c && s && !a && code === "KeyD") return true; // Changes tab
  if (c && s && !a && code === "KeyF") return true; // Files tab
  // Title bar menu keys that do not belong to the page (T-217). Ctrl+W / Ctrl+Tab / Ctrl+O stay with the page.
  if (c && !s && !a && code === "KeyN") return true; // new chat
  if (c && !s && !a && code === "Comma") return true; // Settings
  if (!c && !s && !a && code === "F8") return true; // next chat needing you
  return false;
}
