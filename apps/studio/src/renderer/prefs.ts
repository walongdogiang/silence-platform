import { DEFAULT_CHAT_PICK, normalizePick, type ChatPick } from "./chatPick";
import { normalizeReviewers } from "./reviewers";
import type { ReviewerPick } from "./types";

/**
 * Studio preferences that are not appearance: chat view, code/terminal fonts, notifications,
 * startup. Stored in `silence.prefs.v1`; every field falls back to its default on bad data.
 */
export type TranscriptView = "compact" | "thinking" | "verbose";
export type ResponseStyle = "default" | "concise" | "explanatory";
/** Days to keep chat history; 0 = forever. */
export type RetentionDays = 0 | 90 | 30 | 7;
/**
 * When the chat's reviewers review a turn after its checks (T-103.8): turns that change a lot, or every
 * edit turn. No "off": a chat without reviewers is not reviewed (T-133).
 */
export type AutoReview = "large" | "every";

export type Prefs = {
  version: 1;
  transcript: TranscriptView;
  responseStyle: ResponseStyle;
  /** A start opens the last chat; off = a new one and what happened since (T-372.15). Not `restoreSession`: that one was saved as on for everybody. */
  openLastChat: boolean;
  /** Closing the window keeps Studio running in the tray (T-007); off = closing quits. */
  closeToTray: boolean;
  codeFont: string;
  codeFontSize: number;
  notifyPermission: boolean;
  notifyDone: boolean;
  flashTaskbar: boolean;
  keepAwake: boolean;
  retentionDays: RetentionDays;
  /** Turns running at once across chats (TS core, roadmap 1.11); more wait in line. */
  maxConcurrent: number;
  /** A chat that stopped at a usage limit goes on by itself when it resets (T-415.1). The core keeps a copy. */
  autoContinue: boolean;
  autoReview: AutoReview;
  /** Reviewers a new chat starts with (T-133); empty = new chats are not reviewed. */
  newChatReviewers: ReviewerPick[];
  /** AI · model · effort a new chat starts on (T-132). */
  newChatPick: ChatPick;
};

export const DEFAULT_CODE_FONT = "Cascadia Code, Consolas, monospace";
export const CODE_FONT_SIZES = [12, 13, 14, 15] as const;
export const TRANSCRIPT_VIEWS: TranscriptView[] = ["compact", "thinking", "verbose"];
export const RESPONSE_STYLES: ResponseStyle[] = ["default", "concise", "explanatory"];
export const RETENTION_DAYS: RetentionDays[] = [0, 90, 30, 7];
export const MAX_CONCURRENT = [1, 2, 3, 4] as const;
export const AUTO_REVIEWS: AutoReview[] = ["large", "every"];

export const DEFAULT_PREFS: Prefs = {
  version: 1,
  transcript: "compact",
  responseStyle: "default",
  openLastChat: false,
  closeToTray: true,
  codeFont: DEFAULT_CODE_FONT,
  codeFontSize: 13,
  notifyPermission: true,
  notifyDone: true,
  flashTaskbar: true,
  keepAwake: false,
  retentionDays: 0,
  maxConcurrent: 2,
  autoContinue: true,
  autoReview: "large",
  newChatReviewers: [],
  newChatPick: DEFAULT_CHAT_PICK,
};

const KEY = "silence.prefs.v1";
const MAX_FONT_LEN = 200;

function pick<V>(v: unknown, allowed: readonly V[], fallback: V): V {
  return allowed.includes(v as V) ? (v as V) : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

/** Keep only valid fields; anything else gets its default. */
export function normalizePrefs(raw: unknown): Prefs {
  const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_PREFS;
  const font = typeof p.codeFont === "string" ? p.codeFont.trim().slice(0, MAX_FONT_LEN) : "";
  return {
    version: 1,
    transcript: pick(p.transcript, TRANSCRIPT_VIEWS, d.transcript),
    responseStyle: pick(p.responseStyle, RESPONSE_STYLES, d.responseStyle),
    openLastChat: bool(p.openLastChat, d.openLastChat),
    closeToTray: bool(p.closeToTray, d.closeToTray),
    codeFont: font || d.codeFont,
    codeFontSize: pick(p.codeFontSize, CODE_FONT_SIZES as readonly number[], d.codeFontSize),
    notifyPermission: bool(p.notifyPermission, d.notifyPermission),
    notifyDone: bool(p.notifyDone, d.notifyDone),
    flashTaskbar: bool(p.flashTaskbar, d.flashTaskbar),
    keepAwake: bool(p.keepAwake, d.keepAwake),
    retentionDays: pick(p.retentionDays, RETENTION_DAYS, d.retentionDays),
    autoContinue: bool(p.autoContinue, d.autoContinue),
    maxConcurrent: pick(p.maxConcurrent, MAX_CONCURRENT as readonly number[], d.maxConcurrent),
    autoReview: pick(p.autoReview, AUTO_REVIEWS, d.autoReview),
    newChatReviewers: normalizeReviewers(p.newChatReviewers),
    newChatPick: p.newChatPick === undefined ? { ...d.newChatPick } : normalizePick(p.newChatPick),
  };
}

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? normalizePrefs(JSON.parse(raw)) : { ...DEFAULT_PREFS };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(next: Prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: preferences last for this run only */
  }
}


/**
 * Which parts of an agent turn start open, per Settings → Chat → default view.
 * compact = today's behaviour (open while live, thought opens once it has text);
 * thinking = the turn and its thought stay open; verbose = everything open, tool output too.
 * The user can still fold any block by hand.
 */
export function transcriptOpen(
  view: TranscriptView,
  s: { live: boolean; thoughtHasBody: boolean; thinkingLive: boolean; hasSteps: boolean; hasThought: boolean },
) {
  const thought = s.thoughtHasBody || s.thinkingLive;
  if (view === "verbose") return { meta: true, thought: true, explored: s.hasSteps, tools: true };
  if (view === "thinking") return { meta: s.live || s.hasThought, thought, explored: s.live && s.hasSteps, tools: false };
  return { meta: s.live, thought, explored: s.live && s.hasSteps, tools: false };
}
