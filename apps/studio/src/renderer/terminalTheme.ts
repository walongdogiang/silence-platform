/** xterm colours from the theme tokens, so the light theme gets a light terminal. */
export function terminalTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    background: v("--workspace", "#191919"),
    foreground: v("--text-primary", "#efefef"),
    cursor: v("--accent", "#e5a05b"),
    selectionBackground: v("--surface-active", "#333333"),
  };
}
