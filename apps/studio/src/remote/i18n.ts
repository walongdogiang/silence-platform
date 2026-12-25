// The language of the phone app (T-327.3): what the user chose here, until then the phone's own. `t` reads it at each call; the
// app draws itself anew when it changes (`useLang` in `App.tsx`). Texts: `text.ts`, `studioText.ts`.
import { createElement, Fragment, type ReactNode, useSyncExternalStore } from "react";
import { riskText, type T, translate } from "../renderer/i18n";
import { longTime } from "../renderer/jobs";
import { type StudioKey, STUDIO_VI } from "./studioText";
import { TEXT } from "./text";

export type Lang = "en" | "vi";
export const LANGS: Record<Lang, string> = { en: "English", vi: "Tiếng Việt" };
type TextKey = keyof typeof TEXT;
/** Of the phone's texts and of those of Studio's that have a Vietnamese; another key of Studio's does not compile. */
export type Key = TextKey | StudioKey;
type Vars = Record<string, string | number>;

const KEY = "silence.remote.lang";
const listeners = new Set<() => void>();
let now: Lang | null = null;

function read(): Lang {
  try {
    const kept = localStorage.getItem(KEY);
    if (kept === "en" || kept === "vi") return kept;
  } catch {
    /* no storage: the phone's */
  }
  return typeof navigator !== "undefined" && /^vi\b/i.test(navigator.language ?? "") ? "vi" : "en";
}

export const lang = (): Lang => (now ??= read());

export function setLang(next: Lang): void {
  now = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* full: it lasts as long as the page */
  }
  showLang();
  for (const tell of listeners) tell();
}

export const showLang = (): void => void (document.documentElement.lang = lang());

export const useLang = (): Lang =>
  useSyncExternalStore((tell) => {
    listeners.add(tell);
    return () => listeners.delete(tell);
  }, lang);

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

/** For the code of Studio's that is used here (`TextContext`, `jobStatus`…): it may ask for any of its keys. */
export const studioT: T = (key, vars) => (lang() === "vi" && key in STUDIO_VI ? fill(STUDIO_VI[key as StudioKey], vars) : translate("en", key, vars));

export const t = (key: Key, vars?: Vars): string => (key in TEXT ? fill(TEXT[key as TextKey][lang() === "vi" ? 1 : 0], vars) : studioT(key as StudioKey, vars));

/** A sentence with something else than text in it. */
export function rich(key: Key, parts: Record<string, ReactNode>): ReactNode {
  return t(key)
    .split(/\{(\w+)\}/)
    .map((piece, i) => createElement(Fragment, { key: i }, i % 2 ? parts[piece] : piece));
}

/** `12m`, or `12 phút`. */
export function timeText(ms: number): string {
  const s = longTime(ms);
  return lang() === "vi" ? s.replace("h ", " giờ ").replace(/m$/, " phút").replace(/s$/, " giây") : s;
}

/** Why the core asks, by the code of the risk: its own words are Vietnamese. */
export const riskTitle = (code: string | undefined, said: string | undefined): string => (lang() === "en" && code && riskText(code)?.title) || said || "";
