import { appendFileSync, existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ChatLog, loggedSummary, TOOL_SUMMARY_MAX, toolSummary } from "./chatLog.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "core-chatlog-"));

describe("ChatLog", () => {
  it("keeps call order and seq for appends started together, redacts, and survives a restart", async () => {
    const dir = tmp();
    const log = new ChatLog(dir);
    expect(log.file("c1")).toBe(path.join(dir, "chats", "c1", "chat.jsonl"));
    await Promise.all([
      log.append("c1", { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" }),
      log.append("c1", { type: "user", turn: 1, text: "dùng api_key=abcdefgh1234 nhé" }),
      log.append("c1", { type: "assistant", turn: 1, cli: "claude", text: "ok", ref: "m1" }),
    ]);
    const again = new ChatLog(dir);
    await again.append("c1", { type: "turn_end", turn: 1, stop: "completed" });
    const recs = await again.read("c1");
    expect(recs.map((r) => [r.seq, r.type])).toEqual([
      [1, "chat.start"],
      [2, "user"],
      [3, "assistant"],
      [4, "turn_end"],
    ]);
    expect(recs[0]).toMatchObject({ v: 1, ts: expect.any(String) });
    expect(JSON.stringify(recs)).not.toContain("abcdefgh1234");
  });

  it("skips a torn last line and rejects unsafe chat ids", async () => {
    const dir = tmp();
    const log = new ChatLog(dir);
    await log.append("c1", { type: "user", turn: 1, text: "a" });
    appendFileSync(log.file("c1"), '{"v":1,"seq":2,"ty');
    expect(await log.read("c1")).toHaveLength(1);
    expect(() => log.file("../x")).toThrow(/invalid chat id/);
    expect(await log.read("none")).toEqual([]);
  });

  it("state: the first line of the first message that has text (T-191)", async () => {
    const log = new ChatLog(tmp());
    await log.append("c1", { type: "chat.start", cwd: "D:/x", backend: "codex", mode: "agent" });
    expect((await log.state("c1")).first).toBeUndefined();
    await log.append("c1", { type: "user", turn: 1, text: "  " });
    await log.append("c1", { type: "user", turn: 2, text: "\n Fix the login \nmore" });
    await log.append("c1", { type: "user", turn: 3, text: "later" });
    expect((await log.state("c1")).first).toBe("Fix the login");
  });

  it("state: folder, last turn, latest link per CLI", async () => {
    const log = new ChatLog(tmp());
    expect(await log.state("c1")).toEqual({ turns: 0, links: new Map(), started: false, archived: false, tainted: false });
    await log.append("c1", { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    await log.append("c1", { type: "link", cli: "claude", session: "b-1" });
    await log.append("c1", { type: "user", turn: 1, text: "a" });
    await log.append("c1", { type: "user", turn: 2, text: "b" });
    await log.append("c1", { type: "link", cli: "codex", session: "t-1" });
    await log.append("c1", { type: "link", cli: "claude", session: "b-2" });
    const s = await log.state("c1");
    expect(s).toMatchObject({ cwd: "D:/x", backend: "claude", cli: "claude", turns: 2, updatedAt: expect.any(String) });
    expect([...s.links]).toEqual([
      ["claude", "b-2"],
      ["codex", "t-1"],
    ]);
  });

  it("state: how the last turn ended, also when the core went away in the middle of it (T-327.1)", async () => {
    const log = new ChatLog(tmp());
    const ended = async (now?: number) => (await log.state("c", now)).ended;
    const outcome = async () => (await ended())?.outcome;
    const later = Date.now() + 15 * 24 * 60 * 60_000;
    await log.append("c", { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    expect(await outcome()).toBeUndefined();
    await log.append("c", { type: "user", turn: 1, text: "a" });
    expect(await ended()).toMatchObject({ outcome: "stopped", cut: true });
    await log.append("c", { type: "assistant", turn: 1, cli: "claude", text: "ok" });
    expect(await ended(), "answered in part (T-359)").toMatchObject({ outcome: "stopped", cut: true });
    expect(await ended(later), "maybe a chat older than `turn_end`").toEqual({ at: expect.any(String) as string, outcome: "done" });
    for (const [turn, end, is] of [[1, { stop: "completed" }, "done"], [2, { stop: "completed", checks: "failed" }, "failed"], [3, { stop: "interrupted", checks: "failed" }, "stopped"], [4, { stop: "quota" }, "failed"], [5, { stop: "end_turn" }, "done"], [6, { stop: "lost" }, "stopped"]] as const) {
      if (turn > 1) await log.append("c", { type: "user", turn, text: "b" });
      await log.append("c", { type: "turn_end", turn, ...end });
      expect(await outcome(), JSON.stringify(end)).toBe(is);
      expect((await ended())?.cut, JSON.stringify(end)).toBe(end.stop === "lost" ? true : undefined);
      expect((await ended(later))?.cut).toBeUndefined();
    }
  });

  it("state: cli is the CLI of the last user turn, else the starting backend (T-103.5)", async () => {
    const log = new ChatLog(tmp());
    await log.append("c1", { type: "chat.start", cwd: "D:/x", backend: "codex", mode: "agent" });
    await log.append("c1", { type: "user", turn: 1, text: "a" });
    expect((await log.state("c1")).cli).toBe("codex");
    await log.append("c1", { type: "user", turn: 2, text: "b", cli: "agy" });
    await log.append("c1", { type: "user", turn: 3, text: "c", cli: "claude" });
    expect(await log.state("c1")).toMatchObject({ backend: "codex", cli: "claude", turns: 3 });
  });

  it("state: a user title wins over a later CLI title; the last archived record counts; remove deletes the folder", async () => {
    const log = new ChatLog(tmp());
    await log.append("c1", { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    await log.append("c1", { type: "title", text: "Tên Claude", by: "cli" });
    expect(await log.state("c1")).toMatchObject({ started: true, title: "Tên Claude", titleBy: "cli", archived: false, startedAt: expect.any(String) });
    await log.append("c1", { type: "title", text: "Sửa login", by: "user" });
    await log.append("c1", { type: "title", text: "Tên khác", by: "cli" });
    await log.append("c1", { type: "archived", value: true });
    expect(await log.state("c1")).toMatchObject({ title: "Sửa login", titleBy: "user", archived: true });
    await log.append("c1", { type: "archived", value: false });
    await log.append("c1", { type: "title", text: "Đổi lần hai", by: "user" });
    expect(await log.state("c1")).toMatchObject({ title: "Đổi lần hai", archived: false });
    await log.remove("c1");
    expect(existsSync(path.dirname(log.file("c1")))).toBe(false);
    await log.remove("c1"); // missing: no error
  });
});

describe("toolSummary", () => {
  it("in the chat file it leaves out what holds a key the masks do not know (T-379.2)", () => {
    const hook = "https://hooks.slack.com/services/" + "T0AAAAAAA/B0BBBBBBB/abcDEF123456";
    expect(loggedSummary("web_fetch", { url: hook })).toBe("web_fetch");
    expect(loggedSummary("mcp__a__b", { path: `/x?${hook}` })).toBe("mcp__a__b");
    expect(loggedSummary("web_fetch", { url: "https://a.org/x" })).toBe("web_fetch https://a.org/x");
    expect(loggedSummary("shell", { command: `curl ${hook}` })).toBe(`shell curl ${hook}`);
  });

  it("names the tool and its main argument on one line, capped", () => {
    expect(toolSummary("edit", { path: "src/x.ts", old_string: "a" })).toBe("edit src/x.ts");
    expect(toolSummary("shell", { command: "npm test\n  -- core" })).toBe("shell npm test -- core");
    expect(toolSummary("search", { pattern: "foo" })).toBe("search foo");
    expect(toolSummary("other", {})).toBe("other");
    expect(toolSummary("edit", { paths: ["a.ts", "b.ts"] })).toBe("edit a.ts, b.ts");
    expect(toolSummary("shell", { command: "x".repeat(500) })).toHaveLength(TOOL_SUMMARY_MAX);
  });
});

describe("ChatLog rewind and fork (T-103.11)", () => {
  async function twoTurns(log: ChatLog, chat: string) {
    await log.append(chat, { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    await log.append(chat, { type: "link", cli: "claude", session: "cs1" });
    for (const turn of [1, 2]) {
      await log.append(chat, { type: "user", turn, text: `q${turn}` });
      await log.append(chat, { type: "assistant", turn, cli: "claude", text: `a${turn}` });
      await log.append(chat, { type: "turn_files", turn, files: [{ path: `f${turn}.txt`, change: "added", by: "tool" }] });
      await log.append(chat, { type: "turn_end", turn, stop: "completed" });
    }
  }

  it("cuts before a turn, keeps name and archive flag, and seq goes on", async () => {
    const log = new ChatLog(tmp());
    await twoTurns(log, "c");
    await log.append("c", { type: "title", text: "Tên", by: "user" });
    const kept = await log.truncate("c", 2);
    expect(kept.map((r) => r.type)).toEqual(["chat.start", "link", "user", "assistant", "turn_files", "turn_end", "title"]);
    const rec = await log.append("c", { type: "rewind", to_turn: 2, code: false, conversation: true });
    expect(rec.seq).toBe(Math.max(...kept.map((r) => r.seq)) + 1);
    const st = await log.state("c");
    expect(st.turns).toBe(1);
    expect(st.title).toBe("Tên");
  });

  it("cut before the first turn keeps only the chat start; an append started together still lands after it", async () => {
    const log = new ChatLog(tmp());
    await twoTurns(log, "c");
    const [kept] = await Promise.all([log.truncate("c", 1), log.append("c", { type: "rewind", to_turn: 1, code: false, conversation: true })]);
    expect(kept.map((r) => r.type)).toEqual(["chat.start", "link"]);
    const all = await log.read("c");
    expect(all.map((r) => r.type)).toEqual(["chat.start", "link", "rewind"]);
    expect(new Set(all.map((r) => r.seq)).size).toBe(3);
  });

  it("a fork made while a turn runs is not taken for one that was cut off (T-359)", async () => {
    const log = new ChatLog(tmp());
    await log.append("a", { type: "user", turn: 1, text: "go" });
    await log.append("a", { type: "assistant", turn: 1, cli: "claude", text: "Looking." });
    expect(await log.copyConversation("a", "b")).toBe(1);
    expect((await log.state("b")).ended).toEqual({ at: expect.any(String) as string, outcome: "stopped" });
    expect((await log.state("a")).open).toBe(true);
  });

  it("fork copies the conversation up to the cut, the source is unchanged", async () => {
    const log = new ChatLog(tmp());
    await twoTurns(log, "src");
    const before = await log.read("src");
    await log.append("dst", { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    expect(await log.copyConversation("src", "dst", 2)).toBe(1);
    const dst = await log.read("dst");
    expect(dst.map((r) => r.type)).toEqual(["chat.start", "user", "assistant", "turn_files", "turn_end"]);
    expect(dst.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(await log.read("src")).toEqual(before);
    expect(await log.copyConversation("src", "all")).toBe(2);
  });
});
