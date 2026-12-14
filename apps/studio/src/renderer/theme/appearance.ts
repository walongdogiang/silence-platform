import { DEFAULT_LANG, isLang, type Lang } from "../i18n";
export type ThemeMode = "dark" | "light" | "auto";
export type PaletteId = "espresso" | "graphite" | "forest" | "ocean" | "plum";
export type AccentId = "copper" | "blue" | "teal" | "green" | "violet" | "rose";
export type DensityId = "compact" | "default" | "spacious";
export type WallpaperId = "none" | "mountains" | "aurora" | "forest" | "desert" | "ocean";

export type Appearance = {
  version: 1;
  theme: ThemeMode;
  palette: PaletteId;
  accent: AccentId;
  density: DensityId;
  wallpaper: WallpaperId;
  blur: boolean;
  reduceMotion: boolean;
  /** UI language (`i18n.ts`); English only since T-117, an old saved "vi" reads back as "en". */
  lang: Lang;
};

export const DEFAULT_APPEARANCE: Appearance = {
  version: 1,
  theme: "dark",
  palette: "espresso",
  accent: "copper",
  density: "default",
  wallpaper: "mountains",
  blur: false,
  reduceMotion: false,
  lang: DEFAULT_LANG,
};

const KEY = "silence.appearance.v2";

export const ACCENTS: Record<AccentId, { accent: string; hover: string; soft: string; muted: string }> = {
  copper: { accent: "#E5A05B", hover: "#F0B273", soft: "#F0D4B0", muted: "rgba(229, 160, 91, 0.12)" },
  blue: { accent: "#6EA4D8", hover: "#86B6E4", soft: "#B7D4F2", muted: "#35516E" },
  teal: { accent: "#5FB8A8", hover: "#74C8B8", soft: "#A9DDD4", muted: "#2F5E56" },
  green: { accent: "#6BB57A", hover: "#7FC48C", soft: "#B4DDBB", muted: "#355C3E" },
  violet: { accent: "#A48BCC", hover: "#B59DD8", soft: "#D3C4EA", muted: "#52446C" },
  rose: { accent: "#C97A8A", hover: "#D5909D", soft: "#E8B8C1", muted: "#6A3D47" },
};

/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio between two `#rrggbb` colours (1–21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * Darkest background text sits on in any light palette (`tokens.css`: plum `--sidebar-bg`). Accent text
 * that clears 4.5:1 here clears it on every light background; `contrast.test.ts` checks the whole list.
 */
export const LIGHT_DARKEST_BG = "#e4dae8";

/**
 * Colour for text drawn in the accent (`--accent-text`, T-221). Dark themes: the accent itself. Light:
 * the accent mixed with black in small steps until it reaches 4.5:1 (WCAG AA) on `LIGHT_DARKEST_BG`.
 */
export function accentTextFor(accent: string, theme: "dark" | "light"): string {
  const hex = accent.toLowerCase();
  if (theme === "dark") return hex;
  const h = hex.replace("#", "");
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  for (let k = 1; k <= 100; k += 1) {
    const f = 1 - k / 100;
    const out = `#${rgb.map((v) => Math.round(v * f).toString(16).padStart(2, "0")).join("")}`;
    if (contrast(out, LIGHT_DARKEST_BG) >= 4.5) return out;
  }
  return "#000000";
}

function resolvedTheme(mode: ThemeMode): "dark" | "light" {
  if (mode !== "auto") return mode;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<Appearance>;
    const merged = { ...DEFAULT_APPEARANCE, ...parsed, version: 1 as const };
    return isLang(merged.lang) ? merged : { ...merged, lang: DEFAULT_LANG };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(next: Appearance) {
  localStorage.setItem(KEY, JSON.stringify(next));
}

export function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  const theme = resolvedTheme(a.theme);
  root.dataset.theme = theme;
  root.dataset.palette = a.palette;
  root.dataset.density = a.density;
  root.dataset.wallpaper = a.wallpaper;
  root.dataset.blur = a.blur ? "on" : "off";
  root.dataset.motion = a.reduceMotion ? "reduce" : "full";
  root.lang = a.lang;
  const acc = ACCENTS[a.accent];
  root.style.setProperty("--accent", acc.accent);
  root.style.setProperty("--accent-hover", acc.hover);
  root.style.setProperty("--accent-soft", acc.soft);
  root.style.setProperty("--accent-muted", acc.muted);
  // Text in the accent colour: readable on light backgrounds too. `--accent-soft` is only ever a text
  // colour, and the pale soft tint is unreadable on light, so light themes use the same dark text.
  const text = accentTextFor(acc.accent, theme);
  root.style.setProperty("--accent-text", text);
  if (theme === "light") root.style.setProperty("--accent-soft", text);
}
