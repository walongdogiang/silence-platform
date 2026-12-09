// Full-text search of the core's chats (`session.search`, T-180): the user's messages and the AI's
// replies in `chats/<id>/chat.jsonl`, archived chats included. Whole phrase, case and accent
// insensitive ("sua loi" finds "Sửa lỗi"). Each chat's messages are cached by file mtime + size, so a
// search re-reads only chats that changed since the last one. Broken lines and unreadable files are
// skipped: search never fails because one chat is damaged.
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ChatRecord } from "./chatLog.js";

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 200;
export const SEARCH_LIMIT_DEFAULT = 50;
export const SEARCH_LIMIT_MAX = 200;
/** Most hits from one chat, so one long chat cannot fill the list. */
export const SEARCH_PER_CHAT = 3;
/** Snippet context around the match (before / after), in characters. */
const CTX_BEFORE = 60;
const CTX_AFTER = 120;
/** Files read at once on a cold cache. */
const READ_PARALLEL = 8;

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;
const MARKS = /\p{M}/gu;
const ASCII = /^[\x00-\x7f]*$/;

export interface SearchHit {
  session_id: string;
  /** User message number (0-based, as Studio counts them) of the record's turn; -1 = none. */
  msg: number;
  role: "user" | "assistant";
  before: string;
  match: string;
  after: string;
  ts: string;
}

interface Message {
  msg: number;
  role: "user" | "assistant";
  text: string;
  /** `fold(text)`. */
  folded: string;
  ts: string;
}

interface Cached {
  mtimeMs: number;
  size: number;
  messages: Message[];
  /** Last record's time: chats with newer activity come first. */
  last: string;
}

/** One character (code point) folded: lower case, accents dropped, `đ` → `d`. */
function foldChar(ch: string): string {
  if (ch.length === 1 && ch.charCodeAt(0) < 0x80) return ch.toLowerCase();
  return ch.normalize("NFD").replace(MARKS, "").toLowerCase().replace(/đ/g, "d");
}

/** Text folded for matching (same per-character rule as `foldMap`, so positions line up). */
export function fold(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase();
  let out = "";
  for (const ch of text) out += foldChar(ch);
  return out;
}

/** `starts[i]` = index in `text` of the character that folded char `i` came from; one extra entry = `text.length`. */
function foldMap(text: string): number[] {
  const starts: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = foldChar(ch);
    for (let k = 0; k < f.length; k++) starts.push(i);
    i += ch.length;
  }
  starts.push(text.length);
  return starts;
}

const squash = (s: string) => s.replace(/\s+/g, " ");

/** Snippet around `text[start, end)`: whitespace collapsed, cut at word edges, `…` where cut. */
export function snippet(text: string, start: number, end: number): { before: string; match: string; after: string } {
  let from = Math.max(0, start - CTX_BEFORE);
  if (from > 0) {
    const sp = text.slice(from, start).search(/\s/);
    if (sp >= 0 && from + sp < start) from += sp + 1;
  }
  let to = Math.min(text.length, end + CTX_AFTER);
  if (to < text.length) {
    const sp = text.slice(end, to).search(/\s\S*$/);
    if (sp > 0) to = end + sp;
  }
  const before = squash(text.slice(from, start)).trimStart();
  const after = squash(text.slice(end, to)).trimEnd();
  return { before: (from > 0 ? "…" : "") + before, match: squash(text.slice(start, end)), after: after + (to < text.length ? "…" : "") };
}

/** Records of one chat file; broken lines (torn write, bad edit) are skipped. */
function parse(data: string): ChatRecord[] {
  const out: ChatRecord[] = [];
  for (const line of data.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as ChatRecord;
      if (r && typeof r === "object" && typeof r.type === "string") out.push(r);
    } catch {
      /* skipped */
    }
  }
  return out;
}

/**
 * An AI reply as the chat shows it, without Markdown symbols (`**bold**` → `bold`, `[a](url)` → `a`,
 * fences, headings, quotes, list markers). Snippets then read like the chat, and a search for `**`
 * does not match formatting. `snake_case` and `a * b` are left alone.
 */
export function plainText(md: string): string {
  return md
    .split("\n")
    .filter((l) => !/^\s*(```|~~~)/.test(l))
    .map((l) => l.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, ""))
    .join("\n")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, "$1$2")
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, "$1");
}

/** User and AI messages of a chat, each with the user message number of its turn (like `turnAfter`). */
export function messagesOf(records: ChatRecord[]): Message[] {
  const turns = [...new Set(records.flatMap((r) => (r.type === "user" && typeof r.turn === "number" ? [r.turn] : [])))].sort((a, b) => a - b);
  const index = new Map(turns.map((t, i) => [t, i]));
  const out: Message[] = [];
  for (const r of records) {
    if ((r.type !== "user" && r.type !== "assistant") || typeof r.text !== "string" || !r.text.trim()) continue;
    // The user's own message stays as typed; the AI's reply is Markdown, searched as it reads.
    const text = r.type === "assistant" ? plainText(r.text) : r.text;
    if (!text.trim()) continue;
    out.push({ msg: index.get(r.turn) ?? -1, role: r.type, text, folded: fold(text), ts: typeof r.ts === "string" ? r.ts : "" });
  }
  return out;
}

export class ChatSearch {
  private readonly cache = new Map<string, Cached>();

  constructor(readonly dataDir: string) {}

  private file(id: string): string {
    return path.join(this.dataDir, "chats", id, "chat.jsonl");
  }

  /** Every chat id that has a folder. */
  private async allIds(): Promise<string[]> {
    try {
      return (await readdir(path.join(this.dataDir, "chats"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return [];
    }
  }

  /** A chat's messages, from cache when the file did not change; `null` = no file or unreadable. */
  private async load(id: string): Promise<Cached | null> {
    const file = this.file(id);
    try {
      const st = await stat(file);
      const hit = this.cache.get(id);
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;
      const records = parse(await readFile(file, "utf8"));
      const entry: Cached = { mtimeMs: st.mtimeMs, size: st.size, messages: messagesOf(records), last: records.at(-1)?.ts ?? "" };
      this.cache.set(id, entry);
      return entry;
    } catch {
      this.cache.delete(id);
      return null;
    }
  }

  async search(query: string, ids?: string[], limit = SEARCH_LIMIT_DEFAULT): Promise<{ hits: SearchHit[]; truncated: boolean }> {
    const needle = fold(squash(query.trim()));
    if (needle.length < SEARCH_MIN) return { hits: [], truncated: false };
    const max = Math.min(SEARCH_LIMIT_MAX, Math.max(1, Math.floor(limit)));
    const list = [...new Set(ids ?? (await this.allIds()))].filter((id) => SAFE_ID.test(id));
    const chats: { id: string; c: Cached }[] = [];
    for (let i = 0; i < list.length; i += READ_PARALLEL) {
      const part = list.slice(i, i + READ_PARALLEL);
      const got = await Promise.all(part.map((id) => this.load(id)));
      got.forEach((c, k) => {
        const id = part[k];
        if (c && id) chats.push({ id, c });
      });
    }
    chats.sort((a, b) => (a.c.last < b.c.last ? 1 : a.c.last > b.c.last ? -1 : 0));
    const hits: SearchHit[] = [];
    let truncated = false;
    for (const { id, c } of chats) {
      if (truncated) break;
      let n = 0;
      for (const m of c.messages) {
        const at = m.folded.indexOf(needle);
        if (at < 0) continue;
        // `truncated` = the total limit cut hits off; the per-chat cap only keeps one chat from filling the list.
        if (hits.length >= max) {
          truncated = true;
          break;
        }
        if (n >= SEARCH_PER_CHAT) break;
        const map = foldMap(m.text);
        const start = map[at] ?? 0;
        const end = map[at + needle.length] ?? m.text.length;
        hits.push({ session_id: id, msg: m.msg, role: m.role, ...snippet(m.text, start, Math.max(end, start + 1)), ts: m.ts });
        n++;
      }
    }
    return { hits, truncated };
  }
}

/** `session.search` params checked; throws a message for bad input. */
export function searchParams(p: Record<string, unknown>): { query: string; ids?: string[]; limit?: number } {
  if (typeof p.query !== "string") throw new Error("query is required");
  if (p.query.length > SEARCH_MAX) throw new Error(`query is longer than ${SEARCH_MAX} characters`);
  const ids = Array.isArray(p.session_ids) ? p.session_ids.filter((x): x is string => typeof x === "string") : undefined;
  return { query: p.query, ...(ids ? { ids } : {}), ...(typeof p.limit === "number" && Number.isFinite(p.limit) ? { limit: p.limit } : {}) };
}
