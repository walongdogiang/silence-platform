// Which message a client means (T-405). It shows some the core has no record of (refused, stopped while they waited, sent outside
// 5ilence), so its count alone is off. It names all it shows and the one picked; the core lays its own messages beside them in every
// way that fits. All ways agree on the place, or nothing is cut.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import { typedPrompt, type TranscriptMessage } from "../metrics/metrics.js";
import type { ChatRecord } from "../store/chatLog.js";
import { OWN } from "./backfill.js";
import { activeSummaries } from "./delta.js";
import { saidIn } from "./images.js";
import { type CliCut, type CutPoint, keepOf, startsAlike, turnAfter } from "./rewind.js";

/** A message on the screen. `unsent`: the client knows that no AI got it; `outside`: from before the chat was in 5ilence. */
interface ShownMessage {
  text: string;
  unsent?: boolean;
  outside?: boolean;
}
/** A message, or a summary in the place of `turns` messages. */
export type Shown = ShownMessage | { turns: number };

export interface Screen {
  shown: Shown[];
  /** Place in `shown` of the first message to go. */
  pick: number;
}

/** What a client asked to cut, as the core counts. */
export interface AskedCut {
  /** Messages of the core that stay. */
  keep: number;
  /** Text of the first one to go. */
  text?: string;
  /** The core has messages, and none of them goes. */
  end?: boolean;
  /** Missing: a client that only counts. */
  known?: Known;
  /** With `known`: what the AI's own history loses; `null` = nothing. */
  cli?: CliCut | null;
}

/** The messages the AI of the chat should have: `older` ones the core has no record of, then those it has. */
interface Known {
  texts: string[];
  /** Places of those whose turn did not run to its end: stopped or failed, maybe before the AI got them. */
  unsure: Set<number>;
  older: number;
  /** Place of the first one to go; the length: none of them does. */
  at: number;
}

const notFound = () => new RpcFailure(ErrorCodes.InvalidParams, "message not found in the chat (the chat and the core disagree)");

function screenOf(p: Record<string, unknown>): Screen | undefined {
  if (p.shown === undefined) return undefined;
  const bad = () => new RpcFailure(ErrorCodes.InvalidParams, "shown must be the messages on the screen, and pick one of them");
  if (!Array.isArray(p.shown)) throw bad();
  const shown = p.shown.map((x: unknown): Shown => {
    const o = (x ?? {}) as Record<string, unknown>;
    if (typeof o.text === "string") return { text: o.text, ...(o.unsent === true ? { unsent: true } : {}), ...(o.outside === true ? { outside: true } : {}) };
    if (typeof o.turns === "number" && Number.isInteger(o.turns) && o.turns >= 0) return { turns: o.turns };
    throw bad();
  });
  const pick = p.pick;
  if (typeof pick !== "number" || !shown[pick] || "turns" in shown[pick]) throw bad();
  return { shown, pick };
}

/**
 * How many of `own` messages stand before place `pick`, for each way to find all of them in `shown`, in order. A summary may stand for
 * fewer messages than it says: it counts turn numbers, which can skip.
 */
function places(shown: Shown[], pick: number, own: number, same: (x: ShownMessage, j: number) => boolean): number[] {
  /** From `j` messages used up before `shown[i]`: how many can be after it. */
  const after = (i: number, j: number): number[] => {
    const x = shown[i]!;
    if (!("turns" in x)) return j < own && same(x, j) ? [j, j + 1] : [j];
    return Array.from({ length: Math.min(x.turns, own - j) + 1 }, (_, n) => j + n);
  };
  /** Messages the lines from `i` on can take at most: a way that leaves more behind is none. */
  const room = new Array<number>(shown.length + 1).fill(0);
  for (let i = shown.length - 1; i >= 0; i--) room[i] = room[i + 1]! + ("turns" in shown[i]! ? (shown[i] as { turns: number }).turns : 1);
  const steps: Array<Map<number, number[]>> = [];
  let at = new Set([0]);
  for (let i = 0; i < shown.length; i++) {
    const step = new Map([...at].map((j) => [j, after(i, j).filter((k) => own - k <= room[i + 1]!)]));
    steps.push(step);
    at = new Set([...step.values()].flat());
  }
  // Back from the end: only the ways that use up all of them.
  let good = new Set(at.has(own) ? [own] : []);
  for (let i = shown.length - 1; i >= pick; i--) good = new Set([...steps[i]!].flatMap(([j, to]) => (to.some((k) => good.has(k)) ? [j] : [])));
  return [...good];
}

/** The one place all ways agree on; null when they do not, or there is none. What the client says of a message is tried first, but it can be wrong. */
export function locate({ shown, pick }: Screen, own: number, same: (x: ShownMessage, j: number) => boolean, skip: (x: ShownMessage) => boolean): number | null {
  const stays = (x: Shown) => "turns" in x || !skip(x);
  const known = shown.filter(stays);
  const tries: Array<[Shown[], number]> = [
    [known, shown.slice(0, pick).filter(stays).length],
    [shown, pick],
  ];
  for (const [list, at] of tries) {
    const found = places(list, at, own, same);
    if (found.length) return found.length === 1 ? found[0]! : null;
  }
  return null;
}

/** Studio wrote the number of the phone's pictures below its text until 0.1.67. */
const said = (text: string) => text.replace(/\n\n\(\+\d+ [^\n]*\)$/, "").trim();

/** The same message; a message of images only is named by the first one, one from before the numbers by nothing. */
function sameRecord(r: Extract<ChatRecord, { type: "user" }>, shown: string): boolean {
  const own = saidIn(r).trim();
  const text = said(shown);
  if (!text) return !r.text.trim();
  if (own === text) return true;
  if (!r.text.trim()) return /^\[Image #\d+\]$/.test(text) && own.startsWith(text);
  return startsAlike(own, text) && startsAlike(text, own);
}

/** What `p` (`session.rewind`, `rewind_preview`, `fork`, `summarize`) cuts; refused when the core cannot tell which message is meant. */
export function askedCut(records: ChatRecord[], p: Record<string, unknown>): AskedCut {
  const screen = screenOf(p);
  if (!screen) return { keep: keepOf(p), ...(typeof p.text === "string" && p.text ? { text: p.text } : {}) };
  const { pick } = screen;
  const users = records.flatMap((r) => (r.type === "user" ? [r] : []));
  // A client counts the turn numbers a summary took; the core knows how many messages those are.
  const summaries = activeSummaries(records);
  const shown = screen.shown.map((x) => {
    const at = "turns" in x ? summaries.findIndex((r) => r.to_turn - r.from_turn + 1 === x.turns) : -1;
    if (at < 0) return x;
    const r = summaries.splice(0, at + 1).at(-1)!;
    return { turns: users.filter((u) => u.turn >= r.from_turn && u.turn <= r.to_turn).length };
  });
  const keep = locate({ shown, pick }, users.length, (x, j) => sameRecord(users[j]!, x.text), (x) => Boolean(x.unsent || x.outside));
  if (keep === null) throw notFound();
  // What stands above the first message of the core for certain: its AI may know it (a chat from outside, or from before `chat.jsonl`).
  const first = shown.findIndex((x) => "turns" in x || (!x.outside && !x.unsent && users[0] && sameRecord(users[0], x.text)));
  const above = shown.slice(0, first < 0 ? shown.length : first);
  const older = above.flatMap((x, i) => ("turns" in x || x.unsent ? [] : [{ text: said(x.text), i }]));
  const got = users.flatMap((r, i) => (r.undelivered ? [] : [{ text: saidIn(r), i, turn: r.turn }]));
  const at = keep === 0 && pick < above.length ? older.filter((x) => x.i < pick).length : older.length + got.filter((x) => x.i < keep).length;
  const ran = new Set(records.flatMap((r) => (r.type === "turn_end" && r.stop === "completed" ? [r.turn] : [])));
  const unsure = new Set(got.flatMap((x, n) => (ran.has(x.turn) ? [] : [older.length + n])));
  const own = Math.max(0, at - older.length);
  return {
    keep,
    cli: at < older.length + got.length ? { keep: own, turn: got[own]?.turn ?? turnAfter(records, keep) } : null,
    ...(keep < users.length ? { text: saidIn(users[keep]!) } : {}),
    ...(users.length && keep === users.length ? { end: true as const } : {}),
    known: { texts: [...older, ...got].map((x) => x.text), unsure, older: older.length, at },
  };
}

/** Skipping a message Claude should have, against one more of its own that nobody here sent. */
const LACKS = 1000;

/**
 * The entry of Claude's transcript that message `known.at` is, or null when that is not certain. The transcript can have more: notes
 * Claude writes itself ("[Request interrupted by user]"), prompts typed in a terminal, and at its end what the last rewind cut, which
 * stays until the next message. It can lack a message that was stopped before it went out. Of all ways to lay the two side by
 * side, those that leave out the least have to agree, whether Claude got the messages that are `unsure` or not.
 */
function entryOf(prompts: string[], known: Known): number | null {
  const place = placeOf(prompts, known, new Set());
  return place !== null && known.unsure.size && placeOf(prompts, known, known.unsure) !== place ? null : place;
}

/** `free`: messages that may be missing at no cost. */
function placeOf(prompts: string[], { texts, at }: Known, free: Set<number>): number | null {
  const lacks = (i: number) => (free.has(i) ? 0 : LACKS);
  const n = texts.length;
  const m = prompts.length;
  const same = texts.map((t) => prompts.map((p) => startsAlike(p, t)));
  const grid = () => Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  /** Least left out before `texts[i]`, `prompts[j]`, and from there on. */
  const before = grid();
  const after = grid();
  before[0]![0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i) before[i]![j] = Math.min(before[i]![j]!, before[i - 1]![j]! + lacks(i - 1));
      if (j) before[i]![j] = Math.min(before[i]![j]!, before[i]![j - 1]! + 1);
      if (i && j && same[i - 1]![j - 1]) before[i]![j] = Math.min(before[i]![j]!, before[i - 1]![j - 1]!);
    }
  }
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n) after[i]![j] = 0;
      else after[i]![j] = Math.min(after[i + 1]![j]! + lacks(i), j < m ? after[i]![j + 1]! + 1 : Infinity, j < m && same[i]![j] ? after[i + 1]![j + 1]! : Infinity);
    }
  }
  const least = after[0]![0]!;
  if (before[at]!.some((x, j) => x + after[at + 1]![j]! + lacks(at) === least)) return null; // it may not be there at all
  const places = prompts.flatMap((_, j) => (same[at]![j] && before[at]![j]! + after[at + 1]![j + 1]! === least ? [j] : []));
  return places.length === 1 ? places[0]! : null;
}

/**
 * Where to cut Claude's own transcript for what `askedCut` found. When that is not certain, Claude starts a new session, which is
 * told the turns that stay (as for an AI that cannot go back); refused when the core does not have all of them to tell.
 */
export function transcriptCut(messages: TranscriptMessage[], known: Known): CutPoint {
  const anew = { userUuid: "" };
  if (known.at === 0) return anew;
  const prompts = messages.flatMap((m, i) => {
    const text = typedPrompt(m);
    return text === null || OWN.some((o) => text.trimStart().startsWith(o)) ? [] : [{ i, text, uuid: m.uuid }];
  });
  const place = entryOf(prompts.map((x) => x.text), known);
  const entry = place === null ? undefined : prompts[place];
  const before = entry?.uuid ? messages.slice(0, entry.i).filter((m) => m.uuid).at(-1)?.uuid : undefined;
  if (entry?.uuid && before) return { userUuid: entry.uuid, beforeUuid: before };
  // Found as its very first one: nothing of it stays.
  if (known.older && !entry?.uuid) throw notFound();
  return anew;
}
