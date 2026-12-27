// Fill in `chat.jsonl` after the core died mid-turn (T-103.12, ADR 0007 Decision 5). On reopen, the
// last turn may have no `turn_end`: the CLI went on writing its own history, the core did not. The
// missing answers and tool calls are copied from that history (`Backend.history`), the turn's changed
// files are worked out from its start snapshot, and the turn is closed. Handed-off work (`dispatch`)
// with no `dispatch_end` is closed as failed. Append only; every record written here has `backfilled`.
import path from "node:path";
import type { Backend, HistoryItem } from "../backends/types.js";
import { hasSnapshot } from "../git/snapshot.js";
import { loggedSummary, toolPaths, toolSummary, type ChatBody, type ChatLog, type ChatRecord } from "../store/chatLog.js";
import { maskings } from "../store/redact.js";
import { promptText } from "./promptText.js";
import { CONTINUE_TAG } from "./split.js";
import { turnFiles, type SnapshotFn } from "./turnFiles.js";

export const LOST_DISPATCH = "lost: the core restarted";

export interface BackfillPlan {
  /** The unfinished turn (none: nothing to close). */
  turn?: number;
  /** Answers and tool calls to append to that turn, then `dispatch_end` of dead hand-offs. */
  records: ChatBody[];
  /** `stop` of the `turn_end` to write. */
  stop: string;
  checks?: "failed";
  /** Paths the AI wrote/edited in that turn (from its tool records, old and new), as written. */
  edited: string[];
}

const isEdit = (name: string) => name === "edit" || name === "write";
/** Starts of the messages the core itself sends in the middle of a turn (`fixPrompt`, `writerPrompt`, `splitContinueText`): no prompt of the user. */
const OWN = ["[5ilence verify]", "[Automatic review", CONTINUE_TAG];
/** How long reading a CLI's history may take before the turn is closed without it. */
export const HISTORY_TIMEOUT_MS = 30_000;

/**
 * What to append, from the chat's records and the CLI's history (`null` = the CLI cannot read it).
 * Pure. Only the last user turn is looked at; an older turn with no `turn_end`, or one no AI got (T-269), is left alone.
 */
export function planBackfill(records: ChatRecord[], history: HistoryItem[] | null, cli: string): BackfillPlan {
  const ended = new Set(records.filter((r) => r.type === "dispatch_end").map((r) => (r as { id: string }).id));
  const dead: ChatBody[] = records
    .filter((r): r is ChatRecord & { type: "dispatch" } => r.type === "dispatch" && !ended.has(r.id))
    .map((r) => ({ type: "dispatch_end", id: r.id, ok: false, ms: 0, summary: LOST_DISPATCH, backfilled: true }));

  const userRec = [...records].reverse().find((r) => r.type === "user") as (ChatRecord & { type: "user" }) | undefined;
  const turn = userRec?.turn;
  if (turn === undefined || userRec!.undelivered || records.some((r) => r.type === "turn_end" && r.turn === turn)) return { records: dead, stop: "lost", edited: [] };

  // Its end is known, only its files are not (T-359).
  const over = records.find((r) => r.type === "turn_stop" && r.turn === turn);
  const known = over?.type === "turn_stop" ? over : undefined;
  const written = records.filter((r): r is ChatRecord & ({ type: "assistant" } | { type: "tool" }) => (r.type === "assistant" || r.type === "tool") && r.turn === turn);
  const edited = written.filter((r) => r.type === "tool" && isEdit(r.name)).flatMap((r) => (r as { paths?: string[] }).paths ?? [(r as { summary: string }).summary.replace(/^\S+\s/, "")]);
  // By text too: agy's history numbers its messages anew in every session.
  const old = (h: HistoryItem) => h.kind === "assistant" && records.some((r) => r.type === "assistant" && r.turn < turn && r.ref === h.ref && maskings(h.text).some((t) => t.trim() === r.text.trim()));
  const items = history ? itemsOfTurn(history, written, promptText(userRec!.text, userRec!.images ?? 0), old) : null;
  const checks = known?.checks ? { checks: known.checks } : {};
  if (!items) return { turn, records: dead, stop: known?.stop ?? "lost", ...checks, edited };

  // Skip what the core already wrote: records appear in the history's order, except that tool calls
  // of one message may finish in another order, so a tool matches any written tool of the same
  // summary in the run of tool records at the head of what is left.
  // The records are masked, the history is not.
  const left = [...written];
  const out: ChatBody[] = [];
  let tainted = records.some((r) => r.type === "taint");
  for (const it of items) {
    if (it.kind === "assistant") {
      const w = left[0];
      // Same id, or same text when the CLI's history has other ids than its live stream (agy).
      if (w?.type === "assistant" && (w.ref === it.ref || maskings(it.text).some((t) => t.trim() === w.text.trim()))) left.shift();
      else out.push({ type: "assistant", turn, cli, text: it.text, ref: it.ref, backfilled: true });
      continue;
    }
    if (it.kind !== "tool") continue;
    if (it.untrusted && !tainted) {
      tainted = true;
      out.push({ type: "taint", turn, source: it.name });
    }
    if (isEdit(it.name)) edited.push(...toolPaths(it.args)); // written already too: its summary may be cut short or masked
    const summary = loggedSummary(it.name, it.args);
    // Before T-353 the summary of a Codex patch had no file in it.
    const same = [summary, ...maskings(toolSummary(it.name, it.args)), ...(Array.isArray(it.args.paths) ? [it.name] : [])];
    let j = 0;
    while (j < left.length && left[j]!.type === "tool" && !same.includes((left[j] as { summary: string }).summary)) j++;
    if (j < left.length && left[j]!.type === "tool") {
      left.splice(j, 1);
      continue;
    }
    out.push({ type: "tool", turn, cli, name: it.name, summary, ok: it.ok, backfilled: true });
  }
  const last = items.at(-1);
  const held = records.some((r) => r.type === "turn_moves" && r.turn === turn) && !history!.some((h) => h.kind === "user" && h.text.trimStart().startsWith(CONTINUE_TAG));
  const stop = known?.stop ?? (last?.kind === "assistant" && last.stop === "end_turn" && !held ? "end_turn" : "lost");
  return { turn, records: [...out, ...dead], stop, ...checks, edited: [...new Set(edited)] };
}

/**
 * History items of the unfinished turn, after its prompt and up to the next typed prompt (a prompt
 * typed outside 5ilence is not imported). The prompt: the one just before the first message the core
 * already wrote, found by id; else (no answer written yet, or the history has other ids, as agy's) the
 * last whose text contains the turn's text (agy's first prompt carries 5ilence's instructions before
 * it). Null when it cannot be found, or when an answer of an earlier turn (`old`) comes after it: the same words sent
 * before ("continue", an image alone), this time cut off before the CLI wrote them down.
 */
function itemsOfTurn(history: HistoryItem[], written: Array<{ type: string; ref?: string }>, text: string, old: (h: HistoryItem) => boolean): HistoryItem[] | null {
  // The first message of a session is the user's, also when it says to go on in another folder (a new session after a split).
  const first = history.findIndex((h) => h.kind === "user");
  const typed = (h: HistoryItem, k: number) => h.kind === "user" && (k === first || !OWN.some((x) => h.text.trimStart().startsWith(x)));
  const firstRef = written.find((r) => r.type === "assistant" && r.ref)?.ref;
  let start = -1;
  if (firstRef) {
    const at = history.findIndex((h) => h.kind !== "user" && h.ref === firstRef);
    if (at >= 0) for (let k = at - 1; k >= 0 && start < 0; k--) if (typed(history[k]!, k)) start = k;
  }
  if (start < 0) {
    const want = text.trim();
    for (let k = history.length - 1; k >= 0 && start < 0; k--) {
      const h = history[k]!;
      if (h.kind === "user" && typed(h, k) && want && maskings(h.text).some((t) => t.includes(want))) start = k;
    }
  }
  if (start < 0 || history.slice(start + 1).some(old)) return null;
  const next = history.findIndex((h, k) => k > start && typed(h, k));
  return history.slice(start + 1, next < 0 ? undefined : next);
}

export interface BackfillOptions {
  chats: ChatLog;
  chat: string;
  /** Folder the chat works in (tool paths resolve against it). */
  cwd: string;
  /** The chat's CLI and its session there (`link`); no session or no `history` = nothing to read. */
  cli: string;
  backend?: Backend;
  session?: string;
  snapshot?: SnapshotFn;
}

/** The CLI's history, or null when reading it fails or takes too long: the turn is then closed as lost. */
export async function readHistory(read: NonNullable<Backend["history"]>, session: string, cwd: string): Promise<HistoryItem[] | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), HISTORY_TIMEOUT_MS)));
  try {
    return await Promise.race([read(session, cwd), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Fill in and close the chat's unfinished turn, close dead hand-offs. Returns the records written. */
export async function backfill(o: BackfillOptions): Promise<number> {
  const records = await o.chats.read(o.chat);
  const hasOpen = (() => {
    const u = [...records].reverse().find((r) => r.type === "user") as { turn: number } | undefined;
    return u !== undefined && !records.some((r) => r.type === "turn_end" && r.turn === u.turn);
  })();
  const history = hasOpen && o.session && o.backend?.history ? await readHistory(o.backend.history.bind(o.backend), o.session, o.cwd) : null;
  const plan = planBackfill(records, history, o.cli);
  let n = 0;
  const put = async (b: ChatBody) => {
    await o.chats.append(o.chat, b);
    n++;
  };
  for (const r of plan.records) await put(r);
  if (plan.turn === undefined) return n;
  if (await hasSnapshot(o.cwd, o.chat, plan.turn)) {
    const changed = await turnFiles(o.cwd, o.chat, plan.turn, plan.edited.map((p) => path.resolve(o.cwd, p)), o.snapshot).catch(() => null);
    if (changed) await put({ type: "turn_files", turn: plan.turn, ...changed, backfilled: true });
  }
  await put({ type: "turn_end", turn: plan.turn, stop: plan.stop, ...(plan.checks ? { checks: plan.checks } : {}), backfilled: true });
  return n;
}
