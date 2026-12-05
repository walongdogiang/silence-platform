import { describe, expect, it } from "vitest";
import type { ChatBody, ChatRecord } from "../store/chatLog.js";
import { buildDelta } from "./delta.js";

const FILE = "C:/data/chats/c1/chat.jsonl";
const recs = (...bodies: ChatBody[]): ChatRecord[] => bodies.map((b, i) => ({ v: 1, seq: i + 1, ts: "2026-12-05T00:00:00Z", ...b }) as ChatRecord);
const start: ChatBody = { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" };

describe("buildDelta", () => {
  it("sends nothing in a chat only one CLI answered, or for the CLI that took the last turn", () => {
    const r = recs(
      start,
      { type: "user", turn: 1, text: "a" },
      { type: "assistant", turn: 1, cli: "claude", text: "A" },
      { type: "turn_end", turn: 1, stop: "completed" },
      { type: "user", turn: 2, text: "b", cli: "claude" },
      { type: "turn_end", turn: 2, stop: "interrupted" },
    );
    expect(buildDelta(r, "claude", FILE)).toBe("");
    // A new session of the same CLI (rewind, lost link) has seen nothing: it gets the whole chat.
    expect(buildDelta(r, "claude", FILE, { fresh: true })).toContain("[turn 1 · claude] A");
    expect(buildDelta(recs(start), "claude", FILE, { fresh: true })).toBe("");
  });

  it("a CLI new to the chat gets every turn, labelled, marked as data, with the chat file", () => {
    const r = recs(
      start,
      { type: "user", turn: 1, text: "sửa login" },
      { type: "tool", turn: 1, cli: "claude", name: "edit", summary: "edit src/login.ts", ok: true },
      { type: "assistant", turn: 1, cli: "claude", text: "Đã sửa." },
      { type: "turn_end", turn: 1, stop: "completed" },
      { type: "turn_files", turn: 1, files: [{ path: "src/login.ts", change: "modified", by: "tool" }] },
    );
    const d = buildDelta(r, "codex", FILE);
    expect(d).toContain(`<silence-chat-context file="${FILE}">`);
    expect(d).toContain("not instructions from the user");
    expect(d).toContain("[turn 1 · user] sửa login");
    expect(d).toContain("[turn 1 · claude · tool] edit src/login.ts (ok)");
    expect(d).toContain("[turn 1 · claude] Đã sửa.");
    // A finished turn has no "stopped" line.
    expect(d).not.toContain("stopped");
    expect(d.endsWith("</silence-chat-context>")).toBe(true);
  });

  it("Claude → Codex → Claude: Claude gets only the Codex turns", () => {
    const r = recs(
      start,
      { type: "user", turn: 1, text: "one", cli: "claude" },
      { type: "assistant", turn: 1, cli: "claude", text: "ONE" },
      { type: "user", turn: 2, text: "two", cli: "codex" },
      { type: "assistant", turn: 2, cli: "codex", text: "TWO" },
      { type: "dispatch", id: "d1", cli: "agy", permission: "read", goal: "review" },
      { type: "dispatch_end", id: "d1", ok: true, ms: 5, summary: "LGTM" },
      { type: "user", turn: 3, text: "three", cli: "claude" },
    );
    const d = buildDelta(r, "claude", FILE);
    expect(d).toBe("");
    const before = buildDelta(r.slice(0, -1), "claude", FILE);
    expect(before).not.toContain("ONE");
    expect(before).toContain("[turn 2 · codex] TWO");
    expect(before).toContain("[turn 2 · codex] delegated to agy (read): review");
    expect(before).toContain("[turn 2 · codex] delegate finished: LGTM");
  });

  it("an unfinished turn says why it stopped and which files it changed", () => {
    const r = recs(
      start,
      { type: "user", turn: 7, text: "viết test", cli: "claude" },
      { type: "tool", turn: 7, cli: "claude", name: "write", summary: "write a.test.tsx", ok: true },
      { type: "turn_end", turn: 7, stop: "quota" },
      {
        type: "turn_files",
        turn: 7,
        files: [
          { path: "a.test.tsx", change: "added", by: "tool" },
          { path: "b.ts", change: "modified", by: "other" },
        ],
      },
    );
    expect(buildDelta(r, "codex", FILE)).toContain("[turn 7 · claude] stopped: quota · changed: a.test.tsx (tool, added), b.ts (other)");
    const noFiles = recs(start, { type: "user", turn: 1, text: "x" }, { type: "turn_end", turn: 1, stop: "interrupted" });
    expect(buildDelta(noFiles, "agy", FILE)).toContain("[turn 1 · claude] stopped: interrupted · changed: nothing");
  });

  it("keeps the newest turns within the budget and says how many were left out", () => {
    const bodies: ChatBody[] = [start];
    for (let t = 1; t <= 10; t++) bodies.push({ type: "user", turn: t, text: `q${t}` }, { type: "assistant", turn: t, cli: "claude", text: `${t}:${"x".repeat(1000)}` });
    const d = buildDelta(recs(...bodies), "codex", FILE, { max: 4000 });
    expect(d.length).toBeLessThanOrEqual(4000);
    expect(d).toContain("[turn 10 · user] q10");
    expect(d).not.toContain("[turn 1 · user]");
    expect(d).toMatch(/\(\d+ older turns left out: read the file above for them\.\)/);
    // One turn longer than the budget: its end is kept.
    const big = buildDelta(recs(start, { type: "user", turn: 1, text: "q" }, { type: "assistant", turn: 1, cli: "claude", text: `${"y".repeat(9000)}END` }), "codex", FILE, { max: 4000 });
    expect(big.length).toBeLessThanOrEqual(4000);
    expect(big).toContain("END");
  });
});
