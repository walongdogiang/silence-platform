import { appendFileSync, existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ChatLog, TOOL_SUMMARY_MAX, toolSummary } from "./chatLog.js";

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

  it("state: folder, last turn, latest link per CLI", async () => {
    const log = new ChatLog(tmp());
    expect(await log.state("c1")).toEqual({ turns: 0, links: new Map(), started: false, archived: false });
    await log.append("c1", { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" });
    await log.append("c1", { type: "link", cli: "claude", session: "b-1" });
    await log.append("c1", { type: "user", turn: 1, text: "a" });
    await log.append("c1", { type: "user", turn: 2, text: "b" });
    await log.append("c1", { type: "link", cli: "codex", session: "t-1" });
    await log.append("c1", { type: "link", cli: "claude", session: "b-2" });
    const s = await log.state("c1");
    expect(s).toMatchObject({ cwd: "D:/x", backend: "claude", turns: 2, updatedAt: expect.any(String) });
    expect([...s.links]).toEqual([
      ["claude", "b-2"],
      ["codex", "t-1"],
    ]);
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
  it("names the tool and its main argument on one line, capped", () => {
    expect(toolSummary("edit", { path: "src/x.ts", old_string: "a" })).toBe("edit src/x.ts");
    expect(toolSummary("shell", { command: "npm test\n  -- core" })).toBe("shell npm test -- core");
    expect(toolSummary("search", { pattern: "foo" })).toBe("search foo");
    expect(toolSummary("other", {})).toBe("other");
    expect(toolSummary("shell", { command: "x".repeat(500) })).toHaveLength(TOOL_SUMMARY_MAX);
  });
});
