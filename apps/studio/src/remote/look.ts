// Light or dark (T-327.2): what the user chose here, until then what the phone is set to.
export type Look = "light" | "dark";
const KEY = "silence.remote.look";
/** `--bg` of styles.css: the bar above the page has the page's colour (T-310). */
export const PAGE: Record<Look, string> = { dark: "#151515", light: "#ffffff" };

const phone = () => window.matchMedia("(prefers-color-scheme: light)");

export function look(): Look {
  const kept = localStorage.getItem(KEY);
  return kept === "light" || kept === "dark" ? kept : phone().matches ? "light" : "dark";
}

export function showLook(): void {
  const now = look();
  document.documentElement.dataset.look = now;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PAGE[now]);
}

export function setLook(next: Look): void {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* full: it lasts as long as the page */
  }
  showLook();
}

/** Told when the phone goes over to its other look; answers with how to stop. */
export function onPhoneLook(then: () => void): () => void {
  const m = phone();
  m.addEventListener("change", then);
  return () => m.removeEventListener("change", then);
}

/** Before the first paint, and from then on with the phone. */
export function startLook(): void {
  showLook();
  onPhoneLook(showLook);
}
