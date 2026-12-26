// Auto-archive (T-351.4): a chat whose switch is on goes to Archived once all its PRs are merged or closed. Studio decides,
// because only it knows which chats are pinned and what is typed in the open one; the core has the last word on whether
// the chat is finished (`session.archive` with `if_idle`).
import { useEffect, useRef, useState } from "react";
import type { ChatThread } from "./models";
import type { PrInfo } from "./types";

/** The core said a chat is not finished: it is asked again this much later (nothing tells when a background command ends). */
export const RETRY_MS = 30_000;

const LOOK_MS = 2_000;

/**
 * The user is in the middle of something in the open chat: a dialog or a menu, whoever drew it, or typing somewhere. The
 * terminal is one for all chats, so the rest of a command would go to the shell of the next chat. The box of the chat
 * itself counts only with a draft in it, which App knows.
 */
export function inUse(): boolean {
  if (Date.now() < pickingUntil) return true;
  if (document.querySelector('[aria-modal="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return true;
  const el = document.hasFocus() ? document.activeElement : null;
  return Boolean(el?.matches("input, textarea, [contenteditable='true']") && !el.closest(".composer"));
}

/** A chat's name is being typed: it would go with the row or the tab. */
export const renaming = (): boolean => Boolean(document.activeElement?.closest(".chat-tab-rename, .history-rename"));

/** Windows' own file picker is no part of the page: from its click until the files were read (some time after `change`). */
let pickingUntil = 0;
const READ_MS = 3_000;
function onPick(e: Event): void {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.type !== "file") return;
  pickingUntil = e.type === "click" ? Infinity : Date.now() + (e.type === "change" ? READ_MS : 0);
}

type AutoThread = Pick<ChatThread, "id" | "sessionId" | "archived" | "pinned" | "autoArchive">;

export interface AutoArchiveView {
  threads: AutoThread[];
  /** By thread id (`prsByThread`). */
  prs: Record<string, PrInfo[]>;
  /** Not now: it runs, waits for the user, or the user has something open in it. */
  held: (id: string) => boolean;
}

export interface AutoArchiveStep {
  /** Threads to archive now. */
  archive: AutoThread[];
  /** New `autoArchive.done` of threads. */
  done: Record<string, string[]>;
}

/**
 * `done` holds the PRs a chat was already archived for, so a chat the user opened again stays until it has another PR.
 * PRs that end while the chat is pinned or archived count as done too: unpinning or opening it must not make it go away.
 */
export function autoArchiveStep(v: AutoArchiveView): AutoArchiveStep {
  const out: AutoArchiveStep = { archive: [], done: {} };
  for (const t of v.threads) {
    if (!t.autoArchive) continue;
    const prs = v.prs[t.id] ?? [];
    if (!prs.length) continue;
    const done = t.autoArchive.done;
    if (prs.some((p) => p.state === "open")) {
      // One that was opened again ends once more.
      const kept = done.filter((url) => !prs.some((p) => p.url === url && p.state === "open"));
      if (kept.length < done.length) out.done[t.id] = kept;
    } else if (prs.every((p) => done.includes(p.url))) continue;
    else if (t.archived || t.pinned) out.done[t.id] = prs.map((p) => p.url);
    else if (!v.held(t.id)) out.archive.push(t);
  }
  return out;
}

export interface AutoArchiveDeps {
  /** What is true now; read again after each answer of the core. */
  view: () => AutoArchiveView;
  /** `session.archive`; `busy` = the core left it alone. `archived: false` takes it back. */
  ask: (sessionId: string, archived: boolean) => Promise<{ busy?: boolean }>;
  /** Move the thread to Archived in Studio. */
  archive: (id: string) => void;
  setDone: (id: string, done: string[]) => void;
  /** Call `look` again (after `ms`). */
  again: (ms: number) => void;
  onError: (e: unknown) => void;
  now?: () => number;
}

/** One chat at a time: archiving one changes the tabs and the open chat, which the next must see. */
export function autoArchiver(d: AutoArchiveDeps) {
  const now = d.now ?? Date.now;
  /** Thread id → when it may be asked for again. */
  const later = new Map<string, number>();
  let going = false;
  return {
    async look(): Promise<void> {
      if (going) return;
      const step = autoArchiveStep(d.view());
      for (const [id, done] of Object.entries(step.done)) d.setDone(id, done);
      const t = step.archive.find((x) => (later.get(x.id) ?? 0) <= now());
      if (!t) return;
      going = true;
      let retry = false;
      try {
        if ((await d.ask(t.sessionId, true)).busy) {
          retry = true;
        } else {
          later.delete(t.id);
          const v = d.view();
          if (autoArchiveStep(v).archive.some((x) => x.id === t.id)) d.archive(t.id);
          // Something was sent, typed or switched while the core answered. Archived by hand meanwhile: it stays so.
          else if (!v.threads.some((x) => x.id === t.id && x.archived)) await d.ask(t.sessionId, false);
        }
      } catch (e) {
        retry = true;
        d.onError(e);
      }
      going = false;
      if (retry) {
        later.set(t.id, now() + RETRY_MS);
        d.again(RETRY_MS);
      }
      d.again(0); // the next chat
    },
  };
}

/** Looks after every render: PRs, runs, cards, pins and the composer all count. A look at chats without the switch costs nothing. */
export function useAutoArchive(o: AutoArchiveView & Omit<AutoArchiveDeps, "view" | "again" | "now"> & { on: boolean }): void {
  const ref = useRef(o);
  ref.current = o;
  const [, setTick] = useState(0);
  const [archiver] = useState(() =>
    autoArchiver({
      view: () => (ref.current.on ? ref.current : { threads: [], prs: {}, held: () => true }),
      ask: (sid, archived) => ref.current.ask(sid, archived),
      archive: (id) => ref.current.archive(id),
      setDone: (id, done) => ref.current.setDone(id, done),
      again: (ms) => void window.setTimeout(() => setTick((n) => n + 1), ms + (ms ? 50 : 0)),
      onError: (e) => ref.current.onError(e),
    }),
  );
  useEffect(() => void archiver.look());
  useEffect(() => {
    const types = ["click", "change", "cancel"];
    for (const x of types) document.addEventListener(x, onPick, true);
    return () => types.forEach((x) => document.removeEventListener(x, onPick, true));
  }, []);
  // What `inUse` and `renaming` see can end without a render here.
  useEffect(() => {
    const id = window.setInterval(() => void archiver.look(), LOOK_MS);
    return () => window.clearInterval(id);
  }, [archiver]);
}
