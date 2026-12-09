import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ChatSearch, fold, plainText, searchParams, snippet } from "./chatSearch.js";
import { createCore } from "../core.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "core-chatsearch-"));

let seq = 0;
function write(dir: string, id: string, recs: Record<string, unknown>[], ts = "2026-12-01T00:00:00.000Z") {
  const d = path.join(dir, "chats", id);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "chat.jsonl"), recs.map((r) => JSON.stringify({ v: 1, seq: ++seq, ts, ...r }) + "\n").join(""));
}

const start = { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" };

describe("chat search (T-180)", () => {
  it("folds case and accents, đ included", () => {
    expect(fold("Sửa LỖI đường")).toBe("sua loi duong");
    expect(fold("Hello")).toBe("hello");
  });

  it("finds a phrase in user messages and AI replies, accent and case insensitive, with its message number", async () => {
    const dir = tmp();
    write(dir, "c1", [
      start,
      { type: "user", turn: 1, text: "Fix the login page" },
      { type: "assistant", turn: 1, cli: "claude", text: "Done." },
      { type: "tool", turn: 1, cli: "claude", name: "edit", summary: "edit sửa lỗi.ts", ok: true },
      // Turn numbers can skip (T-147): the message number is the position, not the turn.
      { type: "user", turn: 5, text: "Còn một chỗ nữa" },
      { type: "assistant", turn: 5, cli: "claude", text: "Mình đã **sửa lỗi** đăng nhập ở `auth.ts`." },
    ]);
    const s = new ChatSearch(dir);
    const r = await s.search("SUA LOI");
    expect(r).toEqual({
      // The reply's Markdown symbols are not in the snippet (it reads like the chat).
      hits: [{ session_id: "c1", msg: 1, role: "assistant", before: "Mình đã ", match: "sửa lỗi", after: " đăng nhập ở auth.ts.", ts: "2026-12-01T00:00:00.000Z" }],
      truncated: false,
    });
    expect((await s.search("login page")).hits[0]).toMatchObject({ msg: 0, role: "user", match: "login page" });
    // Tool summaries and too-short queries are not searched.
    expect((await s.search("lỗi.ts")).hits).toEqual([]);
    expect((await s.search("a")).hits).toEqual([]);
  });

  it("skips broken lines and missing or bad chat ids, and only searches the chats asked for", async () => {
    const dir = tmp();
    write(dir, "c1", [start, { type: "user", turn: 1, text: "needle one" }]);
    appendFileSync(path.join(dir, "chats", "c1", "chat.jsonl"), "{not json\n" + JSON.stringify({ v: 1, seq: 9, ts: "x", type: "user", turn: 2, text: "needle two" }) + "\n{\"torn");
    write(dir, "c2", [start, { type: "user", turn: 1, text: "needle three" }]);
    const s = new ChatSearch(dir);
    expect((await s.search("needle", ["c1", "gone", "../x"])).hits.map((h) => h.match + h.after)).toEqual(["needle one", "needle two"]);
    expect((await s.search("needle")).hits).toHaveLength(3);
  });

  it("caps hits per chat and in total, newest chat first", async () => {
    const dir = tmp();
    const many = Array.from({ length: 5 }, (_, i) => ({ type: "user", turn: i + 1, text: `word ${i}` }));
    write(dir, "old", [start, ...many], "2026-01-01T00:00:00.000Z");
    write(dir, "new", [start, ...many], "2026-12-01T00:00:00.000Z");
    const s = new ChatSearch(dir);
    const all = await s.search("word");
    expect(all.truncated).toBe(false);
    expect(all.hits.map((h) => `${h.session_id}:${h.msg}`)).toEqual(["new:0", "new:1", "new:2", "old:0", "old:1", "old:2"]);
    const cut = await s.search("word", undefined, 4);
    expect(cut.truncated).toBe(true);
    expect(cut.hits).toHaveLength(4);
  });

  it("re-reads a chat only after its file changed", async () => {
    const dir = tmp();
    write(dir, "c1", [start, { type: "user", turn: 1, text: "alpha" }]);
    const s = new ChatSearch(dir);
    expect((await s.search("beta")).hits).toEqual([]);
    appendFileSync(path.join(dir, "chats", "c1", "chat.jsonl"), JSON.stringify({ v: 1, seq: 3, ts: "2026-12-02T00:00:00.000Z", type: "assistant", turn: 1, cli: "claude", text: "beta" }) + "\n");
    expect((await s.search("beta")).hits).toMatchObject([{ msg: 0, role: "assistant" }]);
  });

  it("reads AI replies without Markdown symbols; snake_case and a * b stay", () => {
    expect(plainText("## Title\n- **Bold** and *it* and _em_ and ~~old~~\n> quoted `code` [link](http://x) ![img](a.png)\n```ts\nconst a_b = 2 * 3;\n```\n1. done")).toBe(
      "Title\nBold and it and em and old\nquoted code link img\nconst a_b = 2 * 3;\ndone",
    );
    expect(plainText("snake_case_name and 2 * 3 * 4")).toBe("snake_case_name and 2 * 3 * 4");
  });

  it("does not match the reply's Markdown symbols, and the user's message stays as typed", async () => {
    const dir = tmp();
    write(dir, "c1", [start, { type: "user", turn: 1, text: "what is **x**" }, { type: "assistant", turn: 1, cli: "claude", text: "It is **green**." }]);
    const s = new ChatSearch(dir);
    expect((await s.search("**green")).hits).toEqual([]);
    expect((await s.search("**x**")).hits).toMatchObject([{ role: "user", match: "**x**" }]);
    expect((await s.search("is green")).hits).toMatchObject([{ role: "assistant", before: "It ", match: "is green", after: "." }]);
  });

  it("cuts long snippets at word edges and collapses whitespace", () => {
    const text = `${"lorem ".repeat(30)}the\n\n  target   word ${"ipsum ".repeat(40)}`;
    const at = text.indexOf("target");
    const s = snippet(text, at, at + 6);
    expect(s.before.startsWith("…lorem")).toBe(true);
    expect(s.before.endsWith("the ")).toBe(true);
    expect(s.match).toBe("target");
    expect(s.after.startsWith(" word ipsum")).toBe(true);
    expect(s.after.endsWith("ipsum…")).toBe(true);
  });

  it("checks params; the RPC is registered on the core", async () => {
    expect(() => searchParams({})).toThrow(/query/);
    expect(() => searchParams({ query: "x".repeat(201) })).toThrow(/200/);
    expect(searchParams({ query: "ab", session_ids: ["a", 1], limit: 5 })).toEqual({ query: "ab", ids: ["a"], limit: 5 });
    const dir = tmp();
    write(dir, "c1", [start, { type: "user", turn: 1, text: "hello world" }]);
    const server = createCore({ host: "test", dataDir: dir, home: dir, sessions: { backends: {} } });
    const ctx = { notify: () => {} };
    const res = await server.dispatch({ jsonrpc: "2.0", id: 1, method: "session.search", params: { query: "World" } }, ctx);
    await expect(server.dispatch({ jsonrpc: "2.0", id: 2, method: "session.search", params: {} }, ctx)).resolves.toMatchObject({ error: { message: "query is required" } });
    expect(res).toMatchObject({ result: { hits: [{ session_id: "c1", match: "world" }], truncated: false } });
  });
});
