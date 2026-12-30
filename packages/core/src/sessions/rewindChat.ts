// Rewind of a chat: `session.rewind_preview`, `rewind`, `rewind_undo`, `rewind_state`. What it needs of the session
// manager, which owns the chats, comes in as `RewindHost`.
import { ErrorCodes, RpcFailure } from "../api/jsonrpc.js";
import type { SessionHandle } from "../backends/types.js";
import type { AuditLog } from "../store/audit.js";
import type { ChatBody, ChatLog, ChatRecord } from "../store/chatLog.js";
import { CLOSE_MS, obj, str, whyFailed, within } from "./common.js";
import type { Session } from "./manager.js";
import { askedCut, type AskedCut } from "./locate.js";
import { checkImage, clisOf, cutInCli, lastSession, sessionStart, turnAfter, wasCompacted, type CutPoint } from "./rewind.js";
import { applyRewind, lastUndoable, previewRewind, undoRewind, type RewindApplied, type RewindPreview } from "./rewindCode.js";

/** A chat that is open (`s`), or one of an earlier run (`SessionManager.liveOrClosed`). */
export interface LiveOrClosed {
  s?: Session;
  id: string;
  cwd: string;
  records: () => Promise<ChatRecord[]>;
}

/** What `ChatRewind` needs of the session manager; each member is the manager's own of that name. */
export interface RewindHost {
  chats: ChatLog;
  audit: AuditLog;
  get(id: unknown): Session;
  liveOrClosed(id: unknown): Promise<LiveOrClosed>;
  chatRecords(s: Session): Promise<ChatRecord[]>;
  whileCutting<T>(s: Session, work: () => Promise<T>): Promise<T>;
  inTime<T>(s: Session, work: Promise<T>): Promise<T>;
  /** Read at each use: it can change while the manager lives. */
  cutMs(): number;
  mergeOver(s: { cwd: string }): Promise<void>;
  pump(): void;
  cutsItself(s: Session): boolean;
  stale(s: Session): boolean;
  reopenStale(s: Session, ms?: number): Promise<void>;
  backendIdOf(s: Session): Promise<string | undefined>;
  cutFor(s: Session, bid: string, cut: { keep: number; text?: string }, asked: AskedCut): Promise<CutPoint & { end?: true }>;
  startHandle(s: Session, resume?: { backendSessionId: string; fork: boolean; atMessageId?: string }, ms?: number): Promise<SessionHandle>;
  dropAi(s: Session): Promise<void>;
  denyPending(s: Session): void;
  chatNow(s: Session, body: ChatBody): Promise<void>;
  track(p: Promise<unknown>): void;
}

export class ChatRewind {
  constructor(private readonly m: RewindHost) {}

  /**
   * First turn a code rewind may restore (T-228): never before the turn the chat moved into its worktree.
   * Turns before it only read, and their snapshots are of the main checkout (with the user's uncommitted files).
   */
  private codeFrom(s: Session, dropped: number, records: ChatRecord[]): number {
    // A turn whose AI never started has no snapshot: the next one that ran starts from the same files (T-269).
    const from = records.flatMap((r) => (r.type === "user" && !r.undelivered && r.turn >= dropped ? [r.turn] : []))[0] ?? dropped;
    return s.splitTurn !== undefined && from < s.splitTurn ? s.splitTurn : from;
  }

  /**
   * `session.rewind_preview` (T-103.11): what a code rewind to before user message `keep_user_turns`
   * would do: files put back, removed, in conflict (changed after the AI), changed only by commands.
   */
  async preview(params: unknown): Promise<RewindPreview> {
    const p = obj(params);
    const s = this.m.get(p.session_id);
    const records = await this.m.chatRecords(s);
    const { keep } = askedCut(records, p);
    return previewRewind(s.cwd, s.id, this.codeFrom(s, turnAfter(records, keep), records), records);
  }

  /**
   * `session.rewind` (T-032.3, T-103.11): go back to before user message `keep_user_turns`.
   * `conversation` (default true): cut `chat.jsonl` there and the CLI's own history (Claude: reopen at
   * the entry before it; Codex: `thread/revert`; others: a new session). `code`: put back the files
   * turns from then on changed (core change record, every CLI), `files` = the paths picked (default:
   * all but conflicts). `skipped` = files left as they are.
   *
   * The chat is cut or it is not, and `chat.jsonl` says so in one step (T-381). What its AI has to do comes after that: an
   * AI that fails, or does not answer in time, loses its session (`ai_lost` = why), and the next message starts a new one
   * with the turns that stay.
   */
  async rewind(params: unknown): Promise<{ ok: true; restored?: number; removed?: number; skipped?: string[]; ai_lost?: string }> {
    const s = this.m.get(obj(params).session_id);
    return this.m.whileCutting(s, async () => {
      s.rewinding = true;
      try {
        await this.m.mergeOver(s);
        return await this.rewindInner(s, params);
      } finally {
        s.rewinding = false;
        this.m.pump();
      }
    });
  }

  private async rewindInner(s: Session, params: unknown): Promise<{ ok: true; restored?: number; removed?: number; skipped?: string[]; ai_lost?: string }> {
    const p = obj(params);
    if (s.running || s.starting || s.queued) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    const code = p.code === true;
    const conversation = p.conversation !== false;
    if (!code && !conversation) throw new RpcFailure(ErrorCodes.InvalidParams, "nothing to rewind: code and conversation are both off");
    const files = Array.isArray(p.files) ? p.files.filter((f): f is string => typeof f === "string") : undefined;
    const records = await this.m.inTime(s, this.m.chatRecords(s));
    // Before anything is touched: refused when it cannot be told which message is meant (T-405).
    const asked = askedCut(records, p);
    const { keep, screen, text } = asked;
    if (conversation && !screen) checkImage(records, keep, text, this.m.cutsItself(s));
    const from = turnAfter(records, keep);
    // What the CLI's own history loses; `null` = nothing (only messages it never got are dropped, T-269), so it is
    // not touched and need not be able to start.
    const cut = conversation ? cutInCli(records, from, keep, text, !screen && this.m.cutsItself(s)) : null;
    // Turns taken by more than one CLI (T-103.5): Claude's transcript has only its own turns (and their
    // context), so it cannot be cut by turn count; its new session gets the kept turns from `chat.jsonl`.
    const multi = clisOf(records).size > 1 || wasCompacted(records, s.backend) || sessionStart(records, s.backend) > 0;
    const own = this.m.cutsItself(s) && !multi;
    // Only messages that the core never got go, and no AI has them: the screen alone drops them. Not in a chat from before
    // `chat.jsonl`, where the core has none at all but the AI may: that one starts anew.
    if (asked.end && !code && !own && records.some((r) => r.type === "user")) return { ok: true };
    let lost: string | undefined;
    // A handle closed by an account switch is reopened first: the cut below must not reach a closed one (T-227).
    if (cut && this.m.stale(s)) {
      await this.m.reopenStale(s, this.m.cutMs()).catch((e: unknown) => {
        lost = whyFailed(e);
      });
    }
    // As the links say it, not the event log, which also has a session whose turns were all cut.
    const bid = s.backendSessionId ?? lastSession(records, s.backend) ?? (await this.m.inTime(s, this.m.backendIdOf(s)));

    // Claude: find the cut in its transcript before touching anything (throws when the chat and Claude disagree).
    const point = cut && bid && own && (screen || keep > 0) ? await this.m.inTime(s, this.m.cutFor(s, bid, cut, asked)) : null;
    if (asked.end && !code && own && (!point || point.end)) return { ok: true };
    // Code next: a refusal leaves the conversation as it was.
    let applied: RewindApplied | null = null;
    let preview: RewindPreview | null = null;
    if (code) {
      preview = await previewRewind(s.cwd, s.id, this.codeFrom(s, from, records), records);
      if (preview.unavailable) throw new RpcFailure(ErrorCodes.InvalidRequest, `cannot rewind the code: ${preview.unavailable}`);
      if (!preview.unavailable) applied = await applyRewind(s.cwd, s.id, this.codeFrom(s, from, records), preview, files);
    }
    const all = preview ? [...preview.restore, ...preview.remove, ...preview.other, ...preview.conflict] : [];
    const skipped = applied ? all.filter((f) => !applied!.files.includes(f)) : all;
    // Turned back by hand or by an earlier rewind: nothing to write, but it is as it was there all the same.
    // Also when only the conversation goes: Studio offers no code then, for there is nothing to put back.
    const codeTurn = this.codeFrom(s, from, records);
    const seen = preview ?? (records.some((r) => r.type === "rewind" && (r.code || r.same || r.undone)) ? await previewRewind(s.cwd, s.id, codeTurn, records).catch(() => null) : null);
    const differ = seen ? [...seen.restore, ...seen.remove, ...seen.other, ...seen.conflict] : [];
    const same = seen && !seen.unavailable ? [...new Set(records.flatMap((r) => (r.type === "turn_files" && r.turn >= codeTurn ? r.files.map((f) => f.path) : [])))].filter((f) => !differ.includes(f)) : [];
    const counts = applied ? { restored: applied.restored, removed: applied.removed } : {};
    const said: ChatBody = {
      type: "rewind",
      to_turn: from,
      code: Boolean(applied),
      conversation,
      ...(applied ? { snap: applied.snap, files: applied.files, ...counts } : {}),
      ...(code ? { skipped: skipped.length } : {}),
      ...(same.length ? { same } : {}),
      ...(codeTurn !== from ? { code_turn: codeTurn } : {}),
    };

    if (!conversation || !records.some((r) => r.type === "chat.start")) await this.m.chatNow(s, said);
    else {
      // Each CLI whose session saw a dropped turn loses it: its next turn starts a new one (ADR 0007 Decision 2). The chat's
      // own gets its link back below, once it is cut too.
      const gone = new Set([...clisOf(records, from)].filter((cli) => cli !== s.backend));
      if (cut) gone.add(s.backend);
      // Claude goes on in the same session: its link may be among what is cut.
      const link: ChatBody[] = bid && point?.beforeUuid ? [{ type: "link", cli: s.backend, session: bid }] : [];
      const then: ChatBody[] = [...link, ...[...gone].map((cli) => ({ type: "link" as const, cli, session: "" })), said];
      if (cut) await this.m.chats.truncate(s.id, from, then);
      else await this.m.chats.dropUndelivered(s.id, from, then);
      // Taint read in a dropped turn is gone from the conversation; one read before stays (T-162).
      s.tainted = await this.m.chats.state(s.id).then((x) => x.tainted, () => s.tainted);
    }
    if (conversation) {
      s.plan = undefined;
      s.offer = undefined;
      s.measured.clear();
      s.turn = from - 1;
      if (bid && cut) {
        this.m.denyPending(s);
        for (const m of s.mcps) m.stop();
        // Codex id of the first turn dropped that it took, read before the cut.
        const ref = records.find((r) => r.type === "turn_end" && r.turn === cut.turn && r.ref);
        // Going back to before its first turn would leave it with nothing, not with the turns that stay.
        const more = records.slice(sessionStart(records, s.backend)).some((r) => r.type === "user" && !r.undelivered && r.turn < cut.turn);
        const turnRef = ref?.type === "turn_end" && cut.keep > 0 && more && !s.fresh && !wasCompacted(records, s.backend) ? ref.ref : undefined;
        lost ??= await this.cutAi(s, bid, turnRef, point?.beforeUuid).then(
          () => undefined,
          (e: unknown) => whyFailed(e),
        );
        if (lost) await this.m.dropAi(s);
      }
    }
    this.m.track(
      this.m.audit.append({
        session: s.id,
        kind: "session.rewind",
        detail: { keep_user_turns: keep, conversation, code, ...counts, ...(code ? { skipped: skipped.length, ...(preview?.unavailable ? { unavailable: preview.unavailable } : {}) } : {}), ...(lost ? { ai_lost: lost } : {}) },
      }),
    );
    return { ok: true, ...(code ? { ...counts, restored: applied?.restored ?? 0, removed: applied?.removed ?? 0, skipped } : {}), ...(lost && bid ? { ai_lost: lost } : {}) };
  }

  /** The chat's AI forgets what was cut: Codex goes back to before its turn `turnRef`, Claude goes on from its message `at`, any other starts anew. */
  private async cutAi(s: Session, bid: string, turnRef: string | undefined, at: string | undefined): Promise<void> {
    if (s.handle.revertTo && turnRef) {
      await this.m.inTime(s, s.handle.revertTo(turnRef));
      await this.m.chatNow(s, { type: "link", cli: s.backend, session: bid });
      return;
    }
    await within(s.handle.close(), CLOSE_MS);
    s.backendSessionId = undefined;
    // Written again when the AI is ready. Until then a restart starts a new session: the old one still has what was cut.
    s.linked = undefined;
    s.handle = await this.m.startHandle(s, at ? { backendSessionId: bid, fork: false, atMessageId: at } : undefined, this.m.cutMs());
  }

  /** `session.rewind_undo` (T-103.11): put the files of the last code rewind back as they were before it. */
  async undo(params: unknown): Promise<{ ok: true; restored: number; removed: number }> {
    const c = await this.m.liveOrClosed(obj(params).session_id);
    const s = c.s;
    if (!s) return this.undoNow(c);
    return this.m.whileCutting(s, async () => {
      // Busy, so that no merge takes in files that are half put back (T-372.6).
      s.rewinding = true;
      try {
        return await this.undoNow(c);
      } finally {
        s.rewinding = false;
        this.m.pump();
      }
    });
  }

  private async undoNow(c: LiveOrClosed): Promise<{ ok: true; restored: number; removed: number }> {
    await this.m.mergeOver(c);
    if (c.s && (c.s.running || c.s.queued)) throw new RpcFailure(ErrorCodes.InvalidRequest, "a turn is running");
    const last = lastUndoable(await c.records());
    if (!last) throw new RpcFailure(ErrorCodes.InvalidRequest, "no code rewind to undo (a turn ran since, or it was undone)");
    const r = await undoRewind(c.cwd, c.id, last.snap, last.files);
    if (c.s) await this.m.chatNow(c.s, { type: "rewind_undo", snap: last.snap });
    else await this.m.chats.append(c.id, { type: "rewind_undo", snap: last.snap });
    this.m.track(this.m.audit.append({ session: c.id, kind: "session.rewind_undo", detail: { snap: last.snap, ...r } }));
    return { ok: true, ...r };
  }

  /**
   * `session.rewind_state` (T-121): whether "Undo rewind" still works for this chat and what the rewind
   * did, so Studio shows the button again when the chat is opened (also after the app restarted).
   */
  async state(params: unknown): Promise<{ undo: { restored: number; removed: number } | null }> {
    const c = await this.m.liveOrClosed(obj(params).session_id);
    const last = lastUndoable(await c.records());
    return { undo: last ? { restored: last.restored, removed: last.removed } : null };
  }
}
