// Per-chat conversation store (`<dataDir>/chats/<id>/chat.jsonl`, ADR 0007 Decision 2): the one true
// copy of a 5ilence chat, in a neutral format, whatever CLI answered each turn. One writer: the core.
// Append-only (rewind, T-103.11, rewrites it whole). Tool calls are one summary line; no tool output,
// no image data, no attached context. Core-side records that are not the conversation (permission
// decisions, checks, quota) stay in `events.jsonl` (`eventLog.ts`) so a rewind cannot drop them.
import { rm } from "node:fs/promises";
import path from "node:path";
import { appendJsonl, readJsonl } from "./jsonl.js";
import { redactValue } from "./redact.js";

export const CHAT_VERSION = 1;

export type ChatBody =
  | { type: "chat.start"; cwd: string; backend: string; mode: string; model?: string }
  /** A user message as typed; `images` = how many, `context_chars` = size of the attached context. */
  | { type: "user"; turn: number; text: string; images?: number; context_chars?: number }
  /** `ref` = the CLI's own id of that message. */
  | { type: "assistant"; turn: number; cli: string; text: string; ref?: string }
  /** One line per tool call, e.g. `edit src/x.ts`, `shell npm test`. */
  | { type: "tool"; turn: number; cli: string; name: string; summary: string; ok: boolean }
  | { type: "turn_end"; turn: number; stop: string }
  /** The chat's session in one CLI (ADR 0007 Decision 2); a later link of the same CLI replaces it. */
  | { type: "link"; cli: string; session: string }
  /** `delegate` handed work to a new session of another AI (ADR 0007 Decision 5); `dispatch_end` closes it. */
  | { type: "dispatch"; id: string; cli: string; permission: string; goal: string }
  | { type: "dispatch_end"; id: string; ok: boolean; ms: number; summary?: string }
  /** Chat name (T-103.10). `user` (renamed) wins over `cli` (the name the CLI gave it); later wins within a kind. */
  | { type: "title"; text: string; by: "user" | "cli" }
  | { type: "archived"; value: boolean }
  /** The chat was made before `chat.jsonl` and its start was copied from `from` on the first write (T-103.10). */
  | { type: "imported"; from: "events" };

export type ChatRecord = { v: number; seq: number; ts: string } & ChatBody;

export interface ChatState {
  cwd?: string;
  backend?: string;
  /** Last user turn number (0 = none yet). */
  turns: number;
  /** Latest session per CLI. */
  links: Map<string, string>;
  /** Has a `chat.start` record (false: a chat made before `chat.jsonl`, or none at all). */
  started: boolean;
  title?: string;
  titleBy?: "user" | "cli";
  archived: boolean;
  startedAt?: string;
  updatedAt?: string;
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
  async state(chat: string): Promise<ChatState> {
    const out: ChatState = { turns: 0, links: new Map(), started: false, archived: false };
    for (const r of await this.read(chat)) {
      out.updatedAt = r.ts;
      if (r.type === "chat.start") {
        out.started = true;
        out.startedAt = r.ts;
        out.cwd = r.cwd;
        out.backend = r.backend;
      } else if (r.type === "user" && r.turn > out.turns) out.turns = r.turn;
      else if (r.type === "link") out.links.set(r.cli, r.session);
      else if (r.type === "title" && r.text && (r.by === "user" || out.titleBy !== "user")) {
        out.title = r.text;
        out.titleBy = r.by;
      } else if (r.type === "archived") out.archived = r.value;
    }
    return out;
  }

  /** Delete a chat's folder (chat deleted or pruned). Missing = nothing to do. */
  async remove(chat: string): Promise<void> {
    const file = this.file(chat);
    this.seqs.delete(chat);
    await rm(path.dirname(file), { recursive: true, force: true });
  }
}

/** One-line summary of a tool call from its neutral name and arguments (`edit src/x.ts`). */
export function toolSummary(name: string, args: Record<string, unknown> | undefined): string {
  const a = args ?? {};
  const main = ["path", "command", "pattern", "url", "query", "description"].map((k) => a[k]).find((v): v is string => typeof v === "string" && v.trim() !== "");
  const line = (main ? `${name} ${main}` : name).replace(/\s+/g, " ").trim();
  return line.length > TOOL_SUMMARY_MAX ? `${line.slice(0, TOOL_SUMMARY_MAX - 1)}…` : line;
}
