// Rewind / fork points in a Claude transcript (T-032.3). The UI cuts a chat before its user message
// number `keep` (0-based, `text` = that message); Claude resumes "at" a transcript uuid, so the cut
// becomes: the prompt's own uuid (file checkpoint) and the uuid of the entry just before it.
// Also what a chat's own records say about a cut (rewind, fork, summarize).
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import { typedPrompt, type TranscriptMessage } from "../metrics/metrics.js";
import { startCliOf, type ChatRecord } from "../store/chatLog.js";
import { maskings } from "../store/redact.js";
import { saidIn } from "./images.js";

export interface CutPoint {
  /** Uuid of the dropped prompt: Claude's file checkpoint for that turn. */
  userUuid: string;
  /** Last entry kept (resume at it); absent when nothing is kept (cut before the first prompt). */
  beforeUuid?: string;
}

/**
 * `text` starts with `start`, whatever was masked in either of them: `chat.jsonl` is masked, by the patterns of the day
 * it was written (T-293); the client's copy and Claude's transcript are not.
 */
export function startsAlike(text: string, start: string): boolean {
  if (text.trim().startsWith(start.trim())) return true;
  if (!text.includes("[REDACTED]") && !start.includes("[REDACTED]")) return false; // nothing was masked: two messages
  const starts = maskings(start).map((s) => s.trim());
  return maskings(text).some((t) => starts.some((s) => t.trim().startsWith(s)));
}

/**
 * Where to cut `messages` before prompt number `keep`. `text` (the UI's copy of that prompt) must
 * start the prompt Claude has, since the core may append context to what the user typed.
 * `null` when no such prompt exists or the text does not match (the UI and Claude disagree).
 */
export function cutPoint(messages: TranscriptMessage[], keep: number, text?: string): CutPoint | null {
  if (!Number.isInteger(keep) || keep < 0) return null;
  let seen = 0;
  for (let i = 0; i < messages.length; i++) {
    const typed = typedPrompt(messages[i]!);
    if (typed === null) continue;
    if (seen++ < keep) continue;
    const uuid = messages[i]!.uuid;
    if (!uuid) return null;
    if (text !== undefined && text.trim() && !startsAlike(typed, text)) return null;
    const before = [...messages.slice(0, i)].reverse().find((m) => m.uuid)?.uuid;
    return { userUuid: uuid, ...(keep > 0 && before ? { beforeUuid: before } : {}) };
  }
  return null;
}

/** Where the chat's cut falls in its CLI's own history, which lacks the messages no AI got. */
export interface CliCut {
  /** Prompts the CLI keeps. */
  keep: number;
  /** First turn it loses. */
  turn: number;
  /** Text of that turn's message, to check against the CLI's. */
  text?: string;
}

/**
 * `keep` / `text` (the client's count and copy of the first message dropped, turn `from`) as the CLI sees them
 * (T-269). `null` = it loses nothing: only messages it never got are dropped. "mismatch" = the picked message is
 * one of those and `text` is not its text.
 */
export function cliCut(records: ChatRecord[], from: number, keep: number, text?: string): CliCut | null | "mismatch" {
  const users = records.flatMap((r) => (r.type === "user" ? [r] : []));
  const picked = users.find((r) => r.turn >= from);
  if (picked?.undelivered && text?.trim() && !startsAlike(saidIn(picked), text)) return "mismatch";
  const first = users.find((r) => r.turn >= from && !r.undelivered);
  if (picked && !first) return null;
  const unseen = users.filter((r) => r.turn < from && r.undelivered).length;
  return { keep: Math.max(0, keep - unseen), turn: first?.turn ?? from, text: first === picked ? text : first && saidIn(first) };
}

/**
 * The session `cli` is on now was compacted (T-344): where a turn of the chat is in its history can no longer be
 * told, so a rewind or a fork from a message starts a new session with the kept turns, as in a chat of several AIs.
 */
export function wasCompacted(records: ChatRecord[], cli: string): boolean {
  return records.filter((r) => (r.type === "link" || r.type === "compact") && r.cli === cli).at(-1)?.type === "compact";
}

/** The session `cli` is on by the chat's own links, or was on last, when it was let go of and none came after it. */
export const lastSession = (records: ChatRecord[], cli: string): string | undefined =>
  records.flatMap((r) => (r.type === "link" && r.cli === cli && r.session ? [r.session] : [])).at(-1);

/**
 * Where in `records` the session `cli` is on now begins; 0 = it got every turn that went to this CLI. Later when it took the place of
 * another one (T-381): the turns before are only told in its first message, so none of them can be found in its history.
 */
export function sessionStart(records: ChatRecord[], cli: string): number {
  const now = lastSession(records, cli);
  if (!now) return 0;
  const links = records.flatMap((r, at) => (r.type === "link" && r.cli === cli ? [{ at, session: r.session, told: r.told }] : []));
  const told = links.filter((l) => l.told && l.session === now).at(-1);
  if (told) return told.at;
  const first = links.find((l) => l.session === now)!.at;
  // The first of the chat, or a copy of the session of the chat it was forked from: that has the turns.
  if (links[0]!.at === first) return 0;
  // Claude tells its session only once it has the message: that one is its own.
  let start = first;
  for (let at = first - 1; at >= 0 && records[at]!.type !== "turn_end"; at--) if (records[at]!.type === "user") start = at;
  return clisOf(records.slice(0, start)).has(cli) ? start : 0;
}

/**
 * CLIs that took the user turns of a chat from turn `from` on (records without `cli`: the starting backend);
 * one that could not start took none (T-269).
 */
export function clisOf(records: ChatRecord[], from = 1): Set<string> {
  const first = startCliOf(records);
  return new Set(records.flatMap((r) => (r.type === "user" && !r.undelivered && r.turn >= from ? [r.cli ?? first] : [])));
}

/**
 * Turn of user message number `keep + 1` (`keep` = messages kept, as Studio counts them) in `chat.jsonl`
 * (T-147). Turn numbers can skip: a chat reopened after its whole conversation was cut goes on from its
 * old snapshots, so the message count is not the turn. Past the last message: the turn after it.
 */
export function turnAfter(records: ChatRecord[], keep: number): number {
  const turns = [...new Set(records.flatMap((r) => (r.type === "user" ? [r.turn] : [])))].sort((a, b) => a - b);
  return turns[keep] ?? Math.max(keep, turns.at(-1) ?? 0) + 1;
}

/** `cliCut` for the chat's CLI; refused when the picked message is one no AI got and `text` is not its text. `cutsItself`: `cutFor` finds the place. */
export function cutInCli(records: ChatRecord[], from: number, keep: number, text: string | undefined, cutsItself: boolean): CliCut | null {
  const cut = cliCut(records, from, keep, text);
  if (cut !== "mismatch") return cut;
  // The CLI's transcript still tells whether the client is right.
  if (cutsItself && clisOf(records).size <= 1) return { keep, turn: from, text };
  throw new RpcFailure(ErrorCodes.InvalidParams, "message not found in the chat (the chat and the core disagree)");
}

/**
 * A message of images only is named by the number of its first one (T-372.16). Refused when the message at `keep` is another: the
 * client counts one the core never got. `cutsItself`, one AI alone: its transcript tells (`cutPoint`), also of a chat from outside.
 */
export function checkImage(records: ChatRecord[], keep: number, text: string | undefined, cutsItself: boolean): void {
  if (!text || !/^\[Image #\d+\]$/.test(text) || (cutsItself && clisOf(records).size <= 1)) return;
  const picked = records.find((r) => r.type === "user" && r.turn === turnAfter(records, keep));
  if (picked?.type === "user" && startsAlike(saidIn(picked), text)) return;
  throw new RpcFailure(ErrorCodes.InvalidParams, "message not found in the chat (the chat and the core disagree)");
}

/** `keep_user_turns` (user messages kept); the first turn a rewind drops is `turnAfter(records, keep)`. */
export function keepOf(p: Record<string, unknown>): number {
  const keep = p.keep_user_turns;
  if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 0) throw new RpcFailure(ErrorCodes.InvalidParams, "keep_user_turns must be a whole number");
  return keep;
}
