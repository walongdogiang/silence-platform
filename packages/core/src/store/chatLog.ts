// Per-chat conversation store (`<dataDir>/chats/<id>/chat.jsonl`, ADR 0007 Decision 2): the one true
// copy of a 5ilence chat, in a neutral format, whatever CLI answered each turn. One writer: the core.
// Append-only (rewind, T-103.11, rewrites it whole). Tool calls are one summary line; no tool output,
// no image data, no attached context. Core-side records that are not the conversation (permission
// decisions, checks, quota) stay in `events.jsonl` (`eventLog.ts`) so a rewind cannot drop them.
import { undoneIn, undoneKey } from "./undone.js";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { ContextRow } from "../backends/types.js";
import { appendJsonl, readJsonl, rewriteJsonl } from "./jsonl.js";
import { hitsIn } from "../jobs/leaks.js";
import { redactValue } from "./redact.js";
import { type ChatEnded, CUT_OFF_MS, outcomeOf } from "./chatEnd.js";

export const CHAT_VERSION = 1;

/** Records from before 5ilence had more than one AI name none. Not the AI of new chats: that is `AiList.pick`. */
export const OLD_RECORD_CLI = "claude";

/** The AI a chat started with: whose turns those without `cli` are. */
export function startCliOf(records: readonly ChatRecord[]): string {
  const start = records.find((r) => r.type === "chat.start");
  return start?.type === "chat.start" ? start.backend : OLD_RECORD_CLI;
}

export type ChatBody =
  | { type: "chat.start"; cwd: string; backend: string; mode: string; model?: string }
  /**
   * A user message as typed; `images` = how many, `image_from` = the number of the first one in the chat (T-372.16; missing in older chats), `context_chars` = size of the attached context.
   * `cli` = the CLI that took this turn (T-103.5; missing in older chats: `chat.start.backend`);
   * `model` / `effort` = what that CLI was told to use (T-132; missing = its default);
   * `delta_chars` = size of the turns of other CLIs sent with it (`sessions/delta.ts`);
   * `undelivered` = `cli` could not start, so no AI got it (T-269): kept because the client shows it and counts it
   * (rewind, fork, summary), left out of everything an AI is sent.
   */
  | { type: "user"; turn: number; text: string; cli?: string; model?: string; effort?: string; images?: number; image_from?: number; context_chars?: number; delta_chars?: number; undelivered?: true; /** Sent by 5ilence itself when a usage limit reset (T-415.1). */ auto?: true; /** The phone's `request_id` (T-327.6). */ request?: string; /** Not typed: a button under the answer with this offer (T-390). */ reply_to?: string }
  /** `ref` = the CLI's own id of that message. */
  | { type: "assistant"; turn: number; cli: string; text: string; ref?: string; backfilled?: boolean; /** The CLI's words for an error Studio shows as a card (T-381). */ notice?: true }
  /** One line per tool call, e.g. `edit src/x.ts`, `shell npm test`. `paths`: the files of an edit whose summary does not hold them all (T-353). */
  | { type: "tool"; turn: number; cli: string; name: string; summary: string; ok: boolean; paths?: string[]; backfilled?: boolean }
  /** `ref` = the CLI's own id of the turn (Codex `turn.id`, used to cut its thread on rewind); `checks` = the last checks found something wrong (T-327.1); `replies` = the buttons under its answer (T-390). */
  | { type: "turn_end"; turn: number; stop: string; ref?: string; checks?: "failed"; replies?: { id: string; items: string[] }; backfilled?: boolean }
  /**
   * The turn came to its end as 5ilence quit, too late to work out its files (T-359): it stays open for `backfill`, which
   * then writes the `turn_end` with this `stop`. Without it the turn would look cut off.
   */
  | { type: "turn_stop"; turn: number; stop: string; checks?: "failed" }
  /**
   * The first change of the turn was held back: the chat moves into its own worktree and goes on there (T-228). The CLI ends
   * its own turn for it, so without the "go on" message in its history the turn is not over (T-359).
   */
  | { type: "turn_moves"; turn: number }
  /**
   * Files that changed during the turn (start vs end git snapshot, T-103.11). `by: tool` = the AI
   * wrote it with a write/edit tool this turn; `other` = shell command, another chat, or a hand edit.
   * `root` = the repo top the paths count from (T-351.2; missing in older chats).
   */
  | { type: "turn_files"; turn: number; root?: string; files: TurnFile[]; backfilled?: boolean }
  /**
   * The AI was let to write a file where there was none (T-351.2; `path` absolute): what it made without git, ignored by
   * git or outside the folder, which `turn_files` cannot tell. The write may still have failed: look whether it is there.
   */
  | { type: "new_file"; turn: number; path: string }
  /**
   * A rewind to before turn `to_turn`. `conversation` = records from that turn on were cut;
   * `code` = files were put back (`snap` = snapshot taken just before, `files` = paths written or
   * removed, so `rewind_undo` can put them back).
   * `code_turn` = files are as at the start of this turn, when it is not `to_turn` (no AI got that message, T-269).
   * `same` = files turns from there on had changed that were already as they had been. `undone` = with `conversation`: the
   * changes of the turns that stay which code rewinds had taken back, before and after this one; the records of the earlier
   * ones may have been cut (`undone.ts`).
   */
  | { type: "rewind"; to_turn: number; code: boolean; conversation: boolean; snap?: string; files?: string[]; restored?: number; removed?: number; skipped?: number; same?: string[]; code_turn?: number; undone?: { before: Array<[turn: number, path: string]>; after: Array<[turn: number, path: string]> } }
  /**
   * Turns `from_turn`…`to_turn` summarized (T-103.13, like Claude CLI's "Summarize from here / up to
   * here"): the records of those turns stay in the file, but the conversation sent to a CLI uses `text`
   * in their place (`sessions/delta.ts`). `cli` = the CLI that wrote it; `instructions` = what the user asked it to focus on.
   */
  | { type: "summary"; from_turn: number; to_turn: number; cli: string; text: string; instructions?: string }
  /** The files of the last code rewind were put back as they were before it. */
  | { type: "rewind_undo"; snap: string }
  /**
   * The chat took in outside content in turn `turn` (T-162): web or MCP output, another AI's answer, a
   * page with outside data. Written once; the chat stays tainted while a record is kept (rewind cuts it).
   * `source` = neutral name of the tool that brought it.
   */
  | { type: "taint"; turn: number; source: string }
  /**
   * The chat's session in one CLI (ADR 0007 Decision 2); a later link of the same CLI replaces it.
   * `session: ""` = the CLI lost it (a rewind cut turns it took, T-103.5): its next turn starts a new one.
   */
  /** `told`: the turns before it were copied from another chat, and `session` only hears of them in its first message (T-381). */
  | { type: "link"; cli: string; session: string; told?: true }
  /** The account `cli` runs on in this chat from here on (T-418.2): an id of `accounts.list`, no email. `moved`: what the AI had cached is lost, as it was on another one. Not in a fork's copy. */
  | { type: "account"; cli: string; id: string; moved?: true }
  /**
   * How full the session of `cli` was after turn `turn` (T-343); a later `link` of that CLI makes it void.
   * `base` = tokens of the CLI's own prompt and tools (`sessions/contextMeter.ts`); `rows` = Claude's categories.
   */
  | { type: "context"; turn: number; cli: string; used: number; window: number; model: string; base?: number; rows?: ContextRow[] }
  /** The cache of the session of `cli` after turn `turn` (T-387, `sessions/cacheMeter.ts`); void like `context`. */
  | { type: "cache"; turn: number; cli: string; at: number; read: number; total: number; model: string; ran?: string; ttl_ms?: number }
  /** The session of `cli` was compacted by that CLI itself (T-344) after turn `turn`: its earlier `context` is void, all but `base`. */
  | { type: "compact"; turn: number; cli: string }
  /** `delegate` handed work to a new session of another AI (ADR 0007 Decision 5); `dispatch_end` closes it. */
  | { type: "dispatch"; id: string; cli: string; permission: string; goal: string; /** T-413; `model`: only one the user picked. */ role?: string; model?: string; /** The AI of the chat started it on its own (T-414). */ asked?: "self" }
  | { type: "dispatch_end"; id: string; ok: boolean; ms: number; summary?: string; backfilled?: boolean; /** By the user, it alone or with its chat (T-372.7). */ stopped?: true }
  /**
   * Automatic review of turn `turn` (T-103.8, T-133): `writer` = the chat's CLI, `reviewers` = each AI +
   * model that was asked, and how it went (`ok: false` with `reason`: unavailable, quota, daily_limit,
   * stopped, timeout, the CLI's error; or no json block, `raw` cut); `findings` merged, each with `by`.
   * `ok` = at least one usable answer. `setting` = the user's setting. Reviews made before T-133 have one
   * `reviewer` (`cross` = another company) and a top-level `reason` / `raw` instead of `reviewers`.
   */
  | { type: "review"; id: string; turn: number; writer: string; reviewers?: ReviewRun[]; reviewer?: string; cross?: boolean; setting: string; ok: boolean; reason?: string; findings: ReviewFinding[]; raw?: string }
  /** What the writer did with finding `n` (1-based); `tampered` = the kept test is not the reviewer's own. */
  | { type: "review_decision"; id: string; n: number; decision: "accepted" | "rejected" | "unknown"; reason?: string; test?: "red" | "green" | "none"; tampered?: boolean }
  /** The user marked finding `n` of review `id` right or wrong. */
  | { type: "review_feedback"; id: string; n: number; verdict: "right" | "wrong" }
  /** Chat name (T-103.10). `user` (renamed) wins over `cli` (the name the CLI gave it); later wins within a kind. */
  | { type: "title"; text: string; by: "user" | "cli" }
  | { type: "archived"; value: boolean }
  /** The chat was made before `chat.jsonl` and its start was copied from `from` on the first write (T-103.10). */
  | { type: "imported"; from: "events" };
// `backfilled: true` (T-103.12): written when the chat was reopened after the core died mid-turn, from
// the CLI's own history (or, without one, only closing the turn); not seen live.

/** One reviewer of a review (T-133). */
export interface ReviewRun {
  cli: string;
  model: string;
  ok: boolean;
  reason?: string;
  raw?: string;
}

/** A reviewer's finding (`review/auto.ts` `Finding`). */
export interface ReviewFinding {
  level: "bug" | "risk";
  file: string;
  line?: number;
  scenario: string;
  confidence?: string;
  test?: { file: string; code: string; command: string };
  /** The reviewer that found it (T-133). */
  by?: { cli: string; model: string };
}

export interface TurnFile {
  path: string;
  change: "added" | "modified" | "deleted";
  by: "tool" | "other";
  /** Lines (T-327.7; missing in older chats). */
  added?: number;
  removed?: number;
  kind?: "symlink" | "mode";
  /** Added, but from a commit of before the turn (a pull, another branch, put back): nobody made it here (T-351.2). */
  pulled?: true;
  /** In a fork: a code rewind of the source had taken it back (T-372.4). Marked, not left out: the phone asks for a file by its place. */
  undone?: true;
}

export type ChatRecord = { v: number; seq: number; ts: string } & ChatBody;

export interface ChatState {
  cwd?: string;
  backend?: string;
  /** CLI of the last user turn it got (T-103.5), else `backend`: the CLI a reopened chat goes on with. */
  cli?: string;
  /** Last user turn number (0 = none yet). */
  turns: number;
  /** First line of the first user message. */
  first?: string;
  /** Latest session per CLI. */
  links: Map<string, string>;
  /** Account per CLI, of those the user chose one for (T-418.2); missing: none. */
  accounts?: Map<string, string>;
  /** Has a `chat.start` record (false: a chat made before `chat.jsonl`, or none at all). */
  started: boolean;
  title?: string;
  titleBy?: "user" | "cli";
  archived: boolean;
  /** Has a kept `taint` record (T-162): shell commands keep asking in this chat. */
  tainted: boolean;
  startedAt?: string;
  updatedAt?: string;
  /** How the last user turn ended (T-327.1); missing: no turn yet. */
  ended?: ChatEnded;
  /** The last user turn has no `turn_end`: it runs, or the core went away in the middle of it. */
  open?: true;
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;
/** Longest tool summary kept. */
export const TOOL_SUMMARY_MAX = 200;

export class ChatLog {
  /** Last seq per chat; a promise so appends started together (before the first read ends) still count up. */
  private readonly seqs = new Map<string, Promise<number>>();

  constructor(readonly dataDir: string) {}

  file(chat: string): string {
    if (!SAFE_ID.test(chat)) throw new Error(`invalid chat id: ${chat}`);
    return path.join(this.dataDir, "chats", chat, "chat.jsonl");
  }

  /** Append one record; strings are redacted. Records appear in call order. Returns the record as written. */
  append(chat: string, body: ChatBody): Promise<ChatRecord> {
    const file = this.file(chat);
    const prev = this.seqs.get(chat) ?? this.read(chat).then((r) => r.at(-1)?.seq ?? 0);
    const seq = prev.catch(() => 0).then((n) => n + 1);
    this.seqs.set(chat, seq);
    // `appendJsonl` queues by file at call time; take the seq first, then queue in the same order.
    return seq.then(async (n) => {
      const rec = { v: CHAT_VERSION, seq: n, ts: new Date().toISOString(), ...redactValue(body) } as ChatRecord;
      await appendJsonl(file, rec);
      return rec;
    });
  }

  read(chat: string): Promise<ChatRecord[]> {
    return readJsonl<ChatRecord>(this.file(chat));
  }

  /** Folder, backend, turn count, CLI links, name and archive flag of a chat; empty state when it has no file. */
  async state(chat: string, now = Date.now()): Promise<ChatState> {
    const recent = (at: string) => now - Date.parse(at) < CUT_OFF_MS;
    const out: ChatState = { turns: 0, links: new Map(), started: false, archived: false, tainted: false };
    const open = { turn: -1, at: "", answered: false, stop: undefined as ChatEnded["outcome"] | undefined };
    for (const r of await this.read(chat)) {
      out.updatedAt = r.ts;
      if (r.type === "chat.start") {
        out.started = true;
        out.startedAt = r.ts;
        out.cwd = r.cwd;
        out.backend = r.backend;
        out.cli ??= r.backend;
      } else if (r.type === "user") {
        if (r.turn > out.turns) out.turns = r.turn;
        Object.assign(open, { turn: r.turn, at: r.ts, answered: false, stop: undefined });
        out.first ||= r.text.trim().split("\n")[0]!.trim();
        if (r.cli && !r.undelivered) out.cli = r.cli;
      }
      else if (r.type === "assistant" && open.turn === r.turn) Object.assign(open, { ...(r.backfilled ? {} : { at: r.ts }), answered: true });
      else if (r.type === "turn_stop" && open.turn === r.turn) Object.assign(open, { at: r.ts, stop: outcomeOf(r.stop, r.checks === "failed") });
      else if (r.type === "turn_end" && open.turn === r.turn) {
        // `lost`: closed when the chat was opened again; it was cut off when its last words were written.
        const lost = r.stop === "lost";
        out.ended = { at: lost ? open.at : r.ts, outcome: outcomeOf(r.stop, r.checks === "failed"), ...(lost && recent(open.at) ? { cut: true as const } : {}) };
        open.turn = -1;
      }
      else if (r.type === "link") {
        if (r.session) out.links.set(r.cli, r.session);
        else out.links.delete(r.cli);
      }
      else if (r.type === "account") (out.accounts ??= new Map()).set(r.cli, r.id);
      else if (r.type === "title" && r.text && (r.by === "user" || out.titleBy !== "user")) {
        out.title = r.text;
        out.titleBy = r.by;
      } else if (r.type === "archived") out.archived = r.value;
      else if (r.type === "taint") out.tainted = true;
    }
    // No `turn_end`: the core went away in the middle of it, or the chat is older than that record.
    if (open.turn >= 0) {
      out.open = true;
      if (open.stop) out.ended = { at: open.at, outcome: open.stop };
      else out.ended = recent(open.at) ? { at: open.at, outcome: "stopped", cut: true } : { at: open.at, outcome: open.answered ? "done" : "stopped" };
    }
    return out;
  }

  /**
   * Cut the conversation before user turn `turn` (rewind, T-103.11): drops the `user` record of that
   * turn and every record after it, except chat name, archive flag and accounts. Returns the records kept.
   * The rewind among `then` gets what code rewinds had taken back (`undone`), for their records may be dropped here.
   * Seq goes on from the highest kept one. `then`: records written in the same step, so that the file never has the cut
   * without what says so, whenever the core goes away (T-381).
   */
  truncate(chat: string, turn: number, then: ChatBody[] = []): Promise<ChatRecord[]> {
    const cutAt = (recs: ChatRecord[]) => recs.findIndex((r) => r.type === "user" && r.turn >= turn);
    const withUndone = (recs: ChatRecord[]) => {
      const cut = cutAt(recs);
      if (cut < 0) return then;
      const left = recs.slice(0, cut);
      return then.map((b) => {
        if (b.type !== "rewind") return b;
        const of = (gone: ReadonlySet<string>) => left.flatMap((r) => (r.type === "turn_files" ? r.files.filter((f) => gone.has(undoneKey(r.turn, f.path))).map((f): [number, string] => [r.turn, f.path]) : []));
        const undone = { before: of(undoneIn(recs)), after: of(undoneIn([...recs, { v: CHAT_VERSION, seq: 0, ts: "", ...b }])) };
        return undone.before.length || undone.after.length || undoneIn(left).size ? { ...b, undone } : b;
      });
    };
    return this.rewrite(chat, withUndone, (recs) => {
      const cut = cutAt(recs);
      if (cut < 0) return recs;
      return [...recs.slice(0, cut), ...recs.slice(cut).filter((r) => r.type === "title" || r.type === "archived" || r.type === "account")];
    });
  }

  private async rewrite(chat: string, then: (recs: ChatRecord[]) => ChatBody[], edit: (recs: ChatRecord[]) => ChatRecord[]): Promise<ChatRecord[]> {
    const file = this.file(chat);
    await this.seqs.get(chat)?.catch(() => 0);
    const kept = rewriteJsonl<ChatRecord>(file, (recs) => {
      const left = edit(recs);
      const last = Math.max(0, ...left.map((x) => x.seq));
      const ts = new Date().toISOString();
      return [...left, ...then(recs).map((body, i) => ({ v: CHAT_VERSION, seq: last + 1 + i, ts, ...redactValue(body) }) as ChatRecord)];
    });
    this.seqs.set(
      chat,
      kept.then((r) => Math.max(0, ...r.map((x) => x.seq))),
    );
    return kept;
  }

  /** Chats whose file was written since `since` (ms), newest first. */
  async changed(since: number): Promise<string[]> {
    const ids = await readdir(path.join(this.dataDir, "chats")).catch(() => [] as string[]);
    const files = await Promise.all(ids.filter((id) => SAFE_ID.test(id)).map(async (id) => ({ id, at: await stat(this.file(id)).then((x) => x.mtimeMs, () => -1) })));
    return files.filter((f) => f.at >= 0 && f.at >= since).sort((a, b) => b.at - a.at).map((f) => f.id);
  }

  /**
   * Remove the messages no AI got from turn `turn` on (T-269), nothing else: links, summaries and taint written
   * after them belong to turns that stay. `then`: as for `truncate`.
   */
  async dropUndelivered(chat: string, turn: number, then: ChatBody[] = []): Promise<void> {
    await this.rewrite(chat, () => then, (recs) => {
      const gone = new Set(recs.flatMap((r) => (r.type === "user" && r.undelivered && r.turn >= turn ? [r.turn] : [])));
      return recs.filter((r) => !((r.type === "user" || r.type === "turn_end") && gone.has(r.turn)));
    });
  }

  /**
   * Copy the conversation of `from` (before user turn `beforeTurn`, or all of it) to the end of `to`
   * (fork, T-103.11; summaries too, T-103.13). Chat start, CLI links, name, archive flag and rewind records stay with `from`;
   * what a code rewind took back is marked in the copied `turn_files`.
   * Returns the last turn copied (0 = none).
   */
  async copyConversation(from: string, to: string, beforeTurn?: number): Promise<number> {
    const recs = await this.read(from);
    const cut = beforeTurn === undefined ? -1 : recs.findIndex((r) => r.type === "user" && r.turn >= beforeTurn);
    const keep = (cut < 0 ? recs : recs.slice(0, cut)).filter((r) =>
      ["user", "assistant", "tool", "turn_end", "turn_files", "new_file", "dispatch", "dispatch_end", "summary", "taint", "compact"].includes(r.type),
    );
    let last = 0;
    const gone = undoneIn(recs);
    for (const r of keep.map((x) => (x.type === "turn_files" ? { ...x, files: x.files.map((f) => (gone.has(undoneKey(x.turn, f.path)) ? { ...f, undone: true as const } : f)) } : x))) {
      const { v: _v, seq: _s, ts: _t, ...body } = r;
      await this.append(to, body as ChatBody);
      if (r.type === "user") last = Math.max(last, r.turn);
    }
    // Forked while its last turn ran: the copy stops there, and nothing was cut off (T-359).
    if (last && !keep.some((r) => r.type === "turn_end" && r.turn === last)) await this.append(to, { type: "turn_end", turn: last, stop: "interrupted" });
    return last;
  }

  /** Delete a chat's folder (chat deleted or pruned). Missing = nothing to do. */
  async remove(chat: string): Promise<void> {
    const file = this.file(chat);
    this.seqs.delete(chat);
    await rm(path.dirname(file), { recursive: true, force: true });
  }
}

/** Files of an edit/write call: `path`, or `paths` of a Codex patch over several files. */
export function toolPaths(args: Record<string, unknown>): string[] {
  const all = typeof args.path === "string" ? [args.path] : Array.isArray(args.paths) ? args.paths : [];
  return all.filter((p): p is string => typeof p === "string" && p !== "");
}

/**
 * `toolSummary` for the chat file. A key in it is masked there, but not every kind (a webhook address, T-379.2): then the name alone. Not for
 * a command: people look for it, and its keys are masked by the names around them.
 */
export function loggedSummary(name: string, args: Record<string, unknown> | undefined): string {
  const main = name === "shell" ? undefined : mainArg(args ?? {});
  return main && hitsIn(main.slice(0, 4096), true).length ? name : toolSummary(name, args);
}

const mainArg = (a: Record<string, unknown>) => [toolPaths(a).join(", "), ...["command", "pattern", "url", "query", "description"].map((k) => a[k])].find((v): v is string => typeof v === "string" && v.trim() !== "");

/** One-line summary of a tool call from its neutral name and arguments (`edit src/x.ts`). */
export function toolSummary(name: string, args: Record<string, unknown> | undefined): string {
  const main = mainArg(args ?? {});
  const line = (main ? `${name} ${main}` : name).replace(/\s+/g, " ").trim();
  return line.length > TOOL_SUMMARY_MAX ? `${line.slice(0, TOOL_SUMMARY_MAX - 1)}…` : line;
}
