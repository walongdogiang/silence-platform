import { useLayoutEffect, useRef, type MutableRefObject } from "react";
import type { ChatLine } from "./models";

/**
 * Numbers of the images of a chat (T-372.16). They run on through all its messages, and the AI is told the same ones; the core
 * keeps them (`sessions/images.ts`). The draft names its own images by the numbers they will have, from `nextImage` on.
 */
type UserLine = Extract<ChatLine, { kind: "user" }>;
/** Of a message the core never got: its images take no numbers. */
export const NO_NUMBERS = 0;

const label = (n: number) => `[Image #${n}]`;
const mapNumbers = (text: string, to: (n: number) => number | null): string =>
  text.replace(/( ?)\[Image #(\d+)\]/g, (all, space: string, n: string) => {
    const next = to(Number(n));
    return next === null ? "" : next === Number(n) ? all : `${space}${label(next)}`;
  });

export const imageCountOf = (l: UserLine): number => Math.max(l.images?.length ?? 0, l.imageIds?.length ?? 0, l.imageCount ?? 0);

/** The number the next image of the chat gets. Lines from before the numbers count too, though their AI was told none. */
export function nextImage(lines: readonly ChatLine[]): number {
  let next = 1;
  for (const l of lines) {
    if (l.kind === "summary") next = Math.max(next, l.imageNext ?? 1);
    else if (l.kind === "user" && l.imageFrom !== NO_NUMBERS) {
      const n = imageCountOf(l);
      if (n) next = Math.max(next, (l.imageFrom ?? next) + n);
    }
  }
  return next;
}

/** `text` with the numbers of its own `count` images, from `from` on, moved to begin at `to`. */
export const renumber = (text: string, from: number, count: number, to: number): string => (from === to ? text : mapNumbers(text, (n) => (n >= from && n < from + count ? n - from + to : n)));

/** `text` names one of its own `count` images, which begin at `from`. */
export const namesOwn = (text: string, from: number, count: number): boolean => [...text.matchAll(/\[Image #(\d+)\]/g)].some((m) => Number(m[1]) >= from && Number(m[1]) < from + count);

/** `text` once image `n` of the draft is taken out; `last` = the draft's last number. */
export const withoutImage = (text: string, n: number, last: number): string => mapNumbers(text, (x) => (x === n ? null : x > n && x <= last ? x - 1 : x));

/** `text` with image `n` named at `at`, and where the caret goes. */
export function withImage(text: string, n: number, at: number): { text: string; caret: number } {
  const [before, after] = [text.slice(0, at), text.slice(at)];
  const put = `${before && !/\s$/.test(before) ? " " : ""}${label(n)}${/^\s/.test(after) ? "" : " "}`;
  return { text: before + put + after, caret: at + put.length };
}

/** A click on a number: named where the caret of the box is, and the user goes on typing there. */
export function mentionImage(n: number, text: string, onText: (v: string) => void): void {
  const box = document.querySelector<HTMLTextAreaElement>(".composer textarea");
  const r = withImage(text, n, box?.selectionEnd ?? text.length);
  onText(r.text);
  requestAnimationFrame(() => {
    box?.focus();
    box?.setSelectionRange(r.caret, r.caret);
  });
}

export interface Draft {
  text: string;
  images: string[];
  /** Number of its first image. */
  from: number;
}
export const NO_DRAFT: Draft = { text: "", images: [], from: 1 };

/**
 * A message back in the box (rewind, fork, retry), its images numbered from `to` on, and what the box held below it. Images that are
 * gone, or came back without some of them, are not named any more: their numbers go to the next ones the user adds.
 */
export function backInBox(said: Pick<UserLine, "text" | "images" | "imageIds" | "imageCount" | "imageFrom">, draft: Draft, to: number): Draft {
  const images = said.images ?? [];
  const count = imageCountOf({ kind: "user", ...said });
  const own = (n: number) => said.imageFrom && n >= said.imageFrom && n < said.imageFrom + count;
  const text = mapNumbers(said.text, (n) => (own(n) ? (images.length === count ? n - said.imageFrom! + to : null) : n));
  const more = draft.images.filter((x) => !images.includes(x));
  const kept = mapNumbers(draft.text, (n) => {
    // Of a message that goes from the chat: this one's are in the box now, those after it are nowhere, and their numbers are given again.
    if (n >= to && n < draft.from) return own(n) && images.length === count ? n - said.imageFrom! + to : null;
    const x = draft.images[n - draft.from];
    if (n < draft.from || x === undefined) return n;
    const at = images.indexOf(x);
    return to + (at >= 0 ? at : images.length + more.indexOf(x));
  }).trim();
  return { text: !kept || kept === text.trim() ? text : `${text}\n\n${kept}`, images: [...images, ...more], from: to };
}

/** The images of the message just sent got other numbers (`images_numbered`): `lines` with them. */
export function numbered(lines: ChatLine[], text: string, from: number): ChatLine[] {
  const at = lines.map((l) => l.kind).lastIndexOf("user");
  return lines.map((l, i) => (i === at && l.kind === "user" ? { ...l, text, imageFrom: from } : l));
}

/** The core was busy and has no record of `said`: its numbers go to another message. */
export const unnumbered = (lines: ChatLine[], said: ChatLine): ChatLine[] => lines.map((l) => (l === said || (l.kind === "user" && said.kind === "user" && l.at === said.at && l.text === said.text) ? { ...l, imageFrom: NO_NUMBERS } as ChatLine : l));

/** Keeps the numbers in the draft right when the chat's next one changes, e.g. as a message of the phone goes out. The ref: the number they begin at. */
export function useDraftNumbers(next: number, count: number, setText: (fn: (text: string) => string) => void): MutableRefObject<number> {
  const from = useRef(next);
  useLayoutEffect(() => {
    const was = from.current;
    from.current = next;
    if (was !== next && count) setText((text) => renumber(text, was, count, next));
  });
  return from;
}

/**
 * The message of a turn that failed, for a box without a text; `had`: the images added there meanwhile, which stand after its own. It
 * stays in the chat with its numbers, so its images get the next ones; `kept`: the core has no record of it, and they are free.
 */
export function againOf(t: { prompt: string; images?: string[]; imageFrom?: number }, had: string[] = [], kept = false): Draft {
  const from = t.imageFrom ?? 1;
  return backInBox({ text: t.prompt, images: t.images, imageFrom: from }, { text: "", images: had, from }, kept ? from : from + (t.images?.length ?? 0));
}
