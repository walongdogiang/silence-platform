// Which message a client means (T-405). It shows some the core has no record of (refused, stopped while they waited, sent outside
// 5ilence), so its count alone is off. It names all it shows and the one picked; the core lays its own messages beside them in every
// way that fits. All ways agree on the place, or nothing is cut.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import { typedPrompt, type TranscriptMessage } from "../metrics/metrics.js";
import type { ChatRecord } from "../store/chatLog.js";
import { OWN } from "./backfill.js";
import { saidIn } from "./images.js";
import { keepOf, startsAlike, type CutPoint } from "./rewind.js";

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
  /** Missing: a client that only counts. */
  screen?: Screen;
  /** With `screen`: how many messages the AI of the chat should have. */
  got?: number;
  /** The core has none of the messages that go. */
  end?: boolean;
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
 * How many of `own` messages stand before place `pick`, for each way to find all of them in `shown`, in order. `loose`: a summary may
 * stand for fewer messages than it says (turn numbers can skip).
 */
function places(shown: Shown[], pick: number, own: number, same: (x: ShownMessage, j: number) => boolean, loose: boolean): number[] {
  /** From `j` messages used up before `shown[i]`: how many can be after it. */
  const after = (i: number, j: number): number[] => {
    const x = shown[i]!;
    if (!("turns" in x)) return j < own && same(x, j) ? [j, j + 1] : [j];
    const most = Math.min(x.turns, own - j);
    if (loose) return Array.from({ length: most + 1 }, (_, n) => j + n);
    return most === x.turns ? [j + most] : [];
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
  const tries: Array<[Shown[], number, boolean]> = [
    [known, shown.slice(0, pick).filter(stays).length, false],
    [shown, pick, false],
    [shown, pick, true],
  ];
  for (const [list, at, loose] of tries) {
    const found = places(list, at, own, same, loose);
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
  const users = records.flatMap((r) => (r.type === "user" ? [r] : []));
  const keep = locate(screen, users.length, (x, j) => sameRecord(users[j]!, x.text), (x) => Boolean(x.unsent || x.outside));
  if (keep === null) throw notFound();
  const got = users.filter((r) => !r.undelivered).length + screen.shown.filter((x) => "outside" in x && x.outside).length;
  return { keep, screen, got, ...(keep < users.length ? { text: saidIn(users[keep]!) } : { end: true }) };
}

/**
 * Where to cut Claude's own transcript for `screen`. It can lack messages the core has (stopped before they went out) and have some
 * the core lacks: from outside, and what the last rewind cut, which stays at its end until the next message. `got`: how many it has
 * without those. `end`: it has none of those that go. `null`: it cannot be told.
 */
export function screenCut(messages: TranscriptMessage[], screen: Screen, got = Infinity): (CutPoint & { end?: true }) | null {
  const prompts = messages.flatMap((m, i) => {
    const text = typedPrompt(m);
    return text === null || OWN.some((o) => text.trimStart().startsWith(o)) ? [] : [{ i, text, uuid: m.uuid }];
  });
  const find = (own: number) => locate(screen, own, (x, j) => startsAlike(prompts[j]!.text, said(x.text)), (x) => Boolean(x.unsent));
  let own = Math.min(got, prompts.length);
  let at = find(own);
  if (at === null) at = find((own = prompts.length));
  if (at === null) return null;
  const first = prompts[at];
  if (first && !first.uuid) return null;
  const before = messages.slice(0, first?.i).filter((m) => m.uuid).at(-1)?.uuid;
  return { userUuid: first?.uuid ?? "", ...(at > 0 && before ? { beforeUuid: before } : {}), ...(at < own ? {} : { end: true as const }) };
}
