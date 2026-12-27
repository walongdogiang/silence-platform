// Per-session event log (`<dataDir>/sessions/<id>/events.jsonl`): what the core does around a chat
// (its folder and Claude session id, permission decisions, checks, quota reports, lessons). The chat
// itself (prompts, replies, one line per tool call, CLI links, dispatches) is `chats/<id>/chat.jsonl`
// (`chatLog.ts`, T-103.4); a rewind cuts that file, never this one. One writer: the core.
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { OLD_RECORD_CLI } from "./chatLog.js";
import { appendJsonl, readJsonl } from "./jsonl.js";
import { redactValue } from "./redact.js";

export const LOG_VERSION = 1;

/** What the core writes now. */
export type LogBody =
  /** `worktree`: the chat's worktree switch (T-228.2); missing in older logs = `off` (they never split mid-chat). */
  | { type: "session.start"; cwd: string; backend: string; model?: string; mode: string; title?: string; worktree?: WorktreeMode }
  /** The chat moved to another folder (its own worktree, T-228) at turn `turn`; `from` = the folder it left. */
  | { type: "session.move"; cwd: string; turn: number; from: string }
  /** `cli` = whose session it is (T-103.5); missing in older logs: `session.start.backend`. */
  | { type: "session.backend"; backendSessionId: string; cli?: string }
  | { type: "decision"; callId: string; tool: string; tier: string; codes: string[]; action: string; by: "policy" | "user" | "remembered" | "unattended" }
  /**
   * `ok` = nothing failed. `round` 0 = first check of a turn, then one per fix round (absent in logs before
   * T-032.6). `skipped` = how many of `commands` did not run (T-320; absent = none, or an older log).
   */
  | { type: "verify"; ok: boolean; commands: string[]; output?: string; round?: number; skipped?: number }
  /** Quota report of the backend: not in Claude's transcript. */
  | { type: "quota"; status: string; utilization?: number; window?: string; resetsAt?: number }
  | { type: "lesson"; text: string }
  /** The work mode and permission mode the chat is in from here on (T-327.5): what the phone reopens it with. */
  | { type: "session.modes"; mode: string; permission: string }
  | { type: "session.end"; reason: string };

/** A chat's worktree switch: split when it first writes (`auto`), at once (`on`), never (`off`). */
export type WorktreeMode = "auto" | "on" | "off";

/** The folder a chat works in now: its last `session.move`, else its `session.start` (T-228.2). */
export function currentCwd(recs: LogRecord[]): string | undefined {
  for (let i = recs.length - 1; i >= 0; i--) {
    const b = recs[i]!.body;
    if (b.type === "session.move" || b.type === "session.start") return b.cwd;
  }
  return undefined;
}

/** The last `session.move` of a chat, if it moved. */
export function lastMove(recs: LogRecord[]): Extract<LogBody, { type: "session.move" }> | undefined {
  for (let i = recs.length - 1; i >= 0; i--) {
    const b = recs[i]!.body;
    if (b.type === "session.move") return b;
  }
  return undefined;
}

/** The modes a chat was in last; `null` = nobody wrote them down (a chat from before T-327.5). */
export function lastModes(recs: LogRecord[]): { mode: string; permission: string } | null {
  for (let i = recs.length - 1; i >= 0; i--) {
    const b = recs[i]!.body;
    if (b.type === "session.modes") return { mode: b.mode, permission: b.permission };
  }
  return null;
}

/** Records of logs written before T-032.6 (a copy of the chat): still read, never written. */
export type LegacyBody = { type: "user"; text: string } | { type: "event"; event: Record<string, unknown> };

export interface LogRecord {
  v: number;
  seq: number;
  ts: string;
  session: string;
  body: LogBody | LegacyBody;
}

export interface SessionSummary {
  id: string;
  cwd: string;
  /** The user's folder; `cwd` may be the chat's own worktree of it. */
  project: string;
  backend: string;
  title?: string;
  startedAt: string;
  updatedAt: string;
  records: number;
  /** Its session of the AI `list` was asked about: title, rename, delete and metrics read that AI's own store. */
  backendSessionId?: string;
}

/** Latest session id of `cli` in a chat's event log (records without `cli` belong to the starting backend). */
export function backendSession(recs: LogRecord[], cli: string): string | undefined {
  const start = recs.find((r) => r.body.type === "session.start");
  const first = start?.body.type === "session.start" ? start.body.backend : OLD_RECORD_CLI;
  for (let i = recs.length - 1; i >= 0; i--) {
    const b = recs[i]!.body;
    if (b.type === "session.backend" && (b.cli ?? first) === cli) return b.backendSessionId;
  }
  return undefined;
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

export class EventLog {
  private readonly seqs = new Map<string, number>();

  constructor(readonly dataDir: string) {}

  file(session: string): string {
    if (!SAFE_ID.test(session)) throw new Error(`invalid session id: ${session}`);
    return path.join(this.dataDir, "sessions", session, "events.jsonl");
  }

  /** Append one record; strings are redacted. Returns the record as written. */
  async append(session: string, body: LogBody): Promise<LogRecord> {
    let seq = this.seqs.get(session);
    if (seq === undefined) seq = (await this.read(session)).at(-1)?.seq ?? 0;
    seq += 1;
    this.seqs.set(session, seq);
    const rec: LogRecord = { v: LOG_VERSION, seq, ts: new Date().toISOString(), session, body: redactValue(body) };
    await appendJsonl(this.file(session), rec);
    return rec;
  }

  read(session: string): Promise<LogRecord[]> {
    return readJsonl<LogRecord>(this.file(session));
  }

  /** Delete one chat's log folder (chat deleted or pruned, T-032.5). Missing = nothing to do. */
  async remove(session: string): Promise<void> {
    const dir = path.dirname(this.file(session));
    this.seqs.delete(session);
    await rm(dir, { recursive: true, force: true });
  }

  /** `cli`: whose session ids to look up. */
  async list(cli?: string): Promise<SessionSummary[]> {
    let ids: string[];
    try {
      ids = await readdir(path.join(this.dataDir, "sessions"));
    } catch {
      return [];
    }
    const out: SessionSummary[] = [];
    for (const id of ids.filter((x) => SAFE_ID.test(x))) {
      const recs = await this.read(id);
      const start = recs.find((r) => r.body.type === "session.start");
      if (!start || start.body.type !== "session.start") continue;
      const theirs = cli === undefined ? undefined : backendSession(recs, cli);
      out.push({
        id,
        cwd: currentCwd(recs) ?? start.body.cwd,
        project: lastMove(recs)?.from ?? start.body.cwd,
        backend: start.body.backend,
        ...(start.body.title ? { title: start.body.title } : {}),
        startedAt: start.ts,
        updatedAt: recs.at(-1)?.ts ?? start.ts,
        records: recs.length,
        ...(theirs ? { backendSessionId: theirs } : {}),
      });
    }
    return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }
}
