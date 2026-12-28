// Studio keeps its own copy of each chat, with more in it than the core has (steps, diffs, cards). It falls behind when the page is
// loaded again in the middle of a rewind, and when 5ilence goes away before Chromium wrote the page's store to the disk
// (it takes its time: more than 16 s, measured). The core's `chat.jsonl` is right in both: here the copy is put right by it (T-381).
import { withMissing } from "./cutOff";
import type { ChatLine } from "./models";
import { linesOfRecords } from "./openedChat";
import type { ChatRecordLite } from "./types";

const SAVED_KEY = "silence.chat.savedAt";
const REMOVED_KEY = "silence.chat.removed";
/** What the core wrote this long before the last save is looked at too: a save has what the page knew then, not all the core did. */
const MARGIN_MS = 5 * 60_000;
const REMOVED_MAX = 100;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* no room: the next start asks for more than it needs */
  }
};

/** The chat list was saved, and holds all the core had: written with it, so both reach the disk or neither does. */
export const markSaved = (now: number): void => write(SAVED_KEY, String(now));

/**
 * Ask the core for what it wrote since then (ms). A list without the mark was saved by a build from before it: nothing is known to
 * be missing. No list at all: it never reached the disk.
 */
export function savedSince(hasList: boolean, now: number): number {
  const at = Number(read(SAVED_KEY));
  if (at > 0) return Math.max(0, at - MARGIN_MS);
  if (hasList) return now;
  // This page soon saves a list, before the core answered: should it never answer, the next start still has to ask for all.
  markSaved(1);
  return 0;
}

function removed(): string[] {
  try {
    const v = JSON.parse(read(REMOVED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
/** The user deleted this chat; the core deletes it once it cannot be undone any more, which a quit may prevent. */
export const markRemoved = (sid: string): void => write(REMOVED_KEY, JSON.stringify([...removed().filter((x) => x !== sid), sid].slice(-REMOVED_MAX)));
/** It is back: Undo, or the phone wrote to it. */
export const unmarkRemoved = (sid: string): void => {
  const all = removed();
  if (all.includes(sid)) write(REMOVED_KEY, JSON.stringify(all.filter((x) => x !== sid)));
};
export const wasRemoved = (sid: string): boolean => removed().includes(sid);

const bare = (s: string) => s.replace(/\s+/g, "");
const MASK = "[REDACTED]";
/** What the core masks looks so (`packages/core/src/store/redact.ts`), roughly: a key block, a name and its value, a long word or one with a digit. */
const SECRET = /-----BEGIN |[:=]\s*\S{8}|bearer\s+\S|(?=\S*\d)\S{8}|\S{16}/i;

/** `shown` is the message the core has, where secrets may be masked. Studio writes the number of pictures of the phone's below its text. */
function sameMessage(r: ChatRecordLite, shown: string): boolean {
  // No RegExp made of the text: V8 throws at a long one (a pasted log).
  const parts = bare(r.text ?? "").split(MASK);
  const said = bare(shown);
  // All of it is masked: then it is a key, by itself or behind its name, not just any message.
  if (parts.length > 1 && parts.every((part) => !part)) return SECRET.test(shown);
  const first = parts.shift()!;
  if (!said.startsWith(first)) return false;
  const last = parts.pop();
  if (last === undefined) return Boolean(r.images) || said.length === first.length;
  let at = first.length;
  for (const part of parts) {
    const i = said.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  return r.images ? said.includes(last, at) : said.length - last.length >= at && said.endsWith(last);
}

/** One message of the user with all that follows it, or a summary, which stands for `turns` messages. */
interface Block {
  lines: ChatLine[];
  turns: number;
  at: number;
}

function blocksOf(lines: ChatLine[]): { head: ChatLine[]; blocks: Block[] } {
  const head: ChatLine[] = [];
  const blocks: Block[] = [];
  for (const l of lines) {
    if (l.kind === "user") blocks.push({ lines: [l], turns: 1, at: l.at ?? 0 });
    else if (l.kind === "summary") blocks.push({ lines: [l], turns: l.turns, at: l.at });
    else (blocks.at(-1)?.lines ?? head).push(l);
  }
  return { head, blocks };
}

interface Turn {
  user: ChatRecordLite;
  records: ChatRecordLite[];
}

/** How badly a block of the page goes with a turn of the same text; Infinity: not at all. */
function misfit({ lines }: Block, turn: Turn): number {
  const has = (kind: ChatLine["kind"]) => lines.some((l) => l.kind === kind);
  const stop = turn.records.find((r) => r.type === "turn_end")?.stop;
  if (!has("error")) return has("worked") && (stop === "error" || stop === "quota") ? 1 : 0;
  // It was refused as it was sent. The core has no answer to that one, at most the message, as one that failed.
  if (!has("worked") && !has("token")) return stop === "completed" ? Infinity : !stop || stop === "error" ? 0 : 1;
  // An error may stand below an answered turn too, but then the answer is there as well.
  return stop === "completed" && !has("token") ? 1 : 0;
}

/**
 * How many of `blocks` stand for the first `n` of `turns`; null when they are not the same messages. One that ended in an error may
 * never have reached the core, and may have been sent again with the same text: of all the ways to put the two side by side, the
 * one that fits best. The clock does not help, as a fork writes its turns down anew. `took`: the last of the blocks is the last of
 * the turns, not one the core never got.
 */
function match(blocks: Block[], turns: Turn[], n: number): { blocks: number; turns: number; took: boolean } | null {
  let best: { blocks: number; turns: number; took: boolean; cost: number } | null = null;
  /** Turns used up by the blocks so far -> how badly it fits. */
  let ways = new Map([[0, { cost: 0, took: false }]]);
  for (let b = 0; ways.size; b++) {
    const next: typeof ways = new Map();
    const add = (t: number, cost: number, took: boolean) => void (t <= n && cost < (next.get(t)?.cost ?? Infinity) && next.set(t, { cost, took }));
    for (const [t, { cost, took }] of ways) {
      if (b === blocks.length || t === n) {
        if (!best || cost < best.cost || (cost === best.cost && t > best.turns)) best = { blocks: b, turns: t, took, cost };
        continue;
      }
      const block = blocks[b]!;
      const first = block.lines[0]!;
      if (first.kind !== "user") {
        add(t + block.turns, cost, true);
        continue;
      }
      if (sameMessage(turns[t]!.user, first.text)) add(t + 1, cost + misfit(block, turns[t]!), true);
      // Taken for one the core never got; hardly when the AI worked on it.
      if (block.lines.some((l) => l.kind === "error")) add(t, cost + (block.lines.some((l) => l.kind === "worked") ? 2 : 1), false);
    }
    ways = next;
  }
  return best;
}

/** The turn went no further than the error. */
const FAILED: ReadonlySet<string> = new Set(["error", "quota", "lost"]);
const CLOSED: ReadonlySet<ChatLine["kind"]> = new Set(["worked", "error"]);

/**
 * `shown` put right by the core's `records`: without what a rewind cut, with the messages it lacks at its end. `asked`: when the
 * core was asked (ms); what the user sent since is not in its answer. The same array when nothing is to be done, and when
 * the messages are not those of the core (a chat from before `chat.jsonl`, or from outside): nothing is guessed. `running`: what
 * the AI says in its last turn comes by itself.
 */
export function syncLines(shown: ChatLine[], records: ChatRecordLite[], asked: number, running = false): ChatLine[] {
  const turns: Turn[] = [];
  const cuts: Array<{ keep: number; at: number }> = [];
  for (const r of records) {
    if (r.type === "user") {
      if (Date.parse(r.ts ?? "") >= asked) break; // the page heard of it as it went out
      turns.push({ user: r, records: [r] });
    } else if (r.type === "rewind") cuts.push({ keep: turns.length, at: Date.parse(r.ts ?? "") || 0 });
    else turns.at(-1)?.records.push(r);
  }
  const { head, blocks: all } = blocksOf(shown);
  const later = all.findIndex((b) => b.at >= asked);
  const fresh = later < 0 ? [] : all.slice(later);
  let blocks = later < 0 ? all : all.slice(0, later);
  let changed = false;

  for (const { keep, at } of cuts) {
    const kept = match(blocks, turns, keep);
    if (!kept) return shown;
    if (kept.turns < keep) continue;
    // Sent before the rewind, and past what it kept: it cut them.
    const left = blocks.filter((b, i) => i < kept.blocks || b.at >= at);
    if (left.length < blocks.length) changed = true;
    blocks = left;
  }
  const put = (): ChatLine[] => [...head, ...[...blocks, ...fresh].flatMap((b) => b.lines)];

  const known = match(blocks, turns, turns.length);
  // Messages the core does not have after those it has: nothing of its own is missing at the end.
  if (!known || known.blocks < blocks.length) return changed ? put() : shown;

  const last = blocks.at(-1);
  const turn = known.took ? turns[known.turns - 1] : undefined;
  const goesOn = running && known.turns === turns.length;
  // Also below an error that was saved when the AI had not got past it yet.
  const wentOn = last?.lines.some((l) => l.kind === "error") && turn?.records.some((r) => r.type === "turn_end" && !FAILED.has(r.stop ?? ""));
  if (!goesOn && last?.lines[0]?.kind === "user" && turn && (wentOn || !last.lines.some((l) => CLOSED.has(l.kind)))) {
    const text = last.lines[0].text;
    const answers = turn.records.flatMap((r) => (r.type === "assistant" && r.text && !r.notice ? [r.text] : []));
    let lines = withMissing(last.lines, { text, answers });
    const end = turn.records.find((r) => r.type === "turn_end");
    const worked = end && end.stop !== "lost" ? linesOfRecords(turn.records).find((l) => l.kind === "worked") : undefined;
    if (worked && !lines.some((l) => l.kind === "worked")) lines = [...lines, worked];
    if (lines !== last.lines) {
      changed = true;
      blocks = [...blocks.slice(0, -1), { ...last, lines }];
    }
  }
  const missing = linesOfRecords(turns.slice(known.turns).flatMap((t) => t.records));
  if (!missing.length) return changed ? put() : shown;
  return [...head, ...blocks.flatMap((b) => b.lines), ...missing, ...fresh.flatMap((b) => b.lines)];
}
