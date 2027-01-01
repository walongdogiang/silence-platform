import { describe, expect, it } from "vitest";
import type { ChatBody, ChatRecord } from "../store/chatLog.js";
import { LOST_DISPATCH } from "./backfill.js";
import { activeSummaries, buildDelta, cutOffNote, limitNote, lostWorkNote, summaryInput } from "./delta.js";

const FILE = "C:/data/chats/c1/chat.jsonl";
const recs = (...bodies: ChatBody[]): ChatRecord[] => bodies.map((b, i) => ({ v: 1, seq: i + 1, ts: "2026-12-05T00:00:00Z", ...b }) as ChatRecord);
const start: ChatBody = { type: "chat.start", cwd: "D:/x", backend: "claude", mode: "agent" };

describe("limitNote (T-415.1)", () => {
  const at = Date.parse("2026-12-05T00:00:00Z");
  const note = (...b: ChatBody[]) => limitNote(recs(start, ...b), at);
  const user = (turn: number, more: object = {}): ChatBody => ({ type: "user", turn, text: `q${turn}`, ...more }) as ChatBody;
  const answer = (turn: number, notice?: true): ChatBody => ({ type: "assistant", turn, cli: "claude", text: "ok", ...(notice ? { notice } : {}) });
  const end = (turn: number, stop = "quota"): ChatBody => ({ type: "turn_end", turn, stop });
  it("after a turn that stopped at the limit, with the user's words when no AI answered them", () => {
    expect(note(user(1), answer(1), end(1))).toContain("check first whether it was done");
    expect(note(user(1), answer(1), end(1))).not.toContain("q1");
    expect(note(user(1), answer(1, true), end(1)), "a limit notice is no answer").toContain("from the user:\nq1");
    expect(note(user(1), answer(1), end(1, "completed"))).toBe("");
    expect(note(user(1), answer(1), end(1), user(2), answer(2), end(2, "completed"))).toBe("");
    expect(note()).toBe("");
  });
  it("walks past what 5ilence sent itself, and past a turn that failed before the AI did anything", () => {
    const text = note(user(1), end(1), user(2, { auto: true, undelivered: true }), end(2), user(3, { auto: true }), end(3));
    expect(text).toContain("from the user:\nq1");
    expect(text).not.toMatch(/q2|q3/);
    expect(note(user(1), end(1), user(2), end(2, "error"))).toContain("from the user:\nq1");
    expect(note(user(1), answer(1), end(1), user(2, { auto: true }), end(2)), "the AI had begun").not.toContain("Not answered yet");
  });
  it("a turn 5ilence sent itself and that was cut off: the note has the user's words", () => {
    const cut = cutOffNote(recs(start, user(1), end(1), user(2, { auto: true }), end(2, "lost")), at);
    expect(cut).toContain("turn:\nq1");
    expect(cut).not.toContain("q2");
  });
});

describe("cutOffNote (T-359)", () => {
  const cut: ChatBody = { type: "turn_end", turn: 1, stop: "lost", backfilled: true };
  const at = Date.parse("2026-12-05T00:00:00Z");
  const note = (rs: ChatRecord[], days = 1) => cutOffNote(rs, at + days * 86_400_000);
  const user = (turn: number): ChatBody => ({ type: "user", turn, text: `q${turn}` });
  const answer = (turn: number): ChatBody => ({ type: "assistant", turn, cli: "claude", text: "ok" });
  it("after a turn that was cut off, also past a message no AI got; not after any other end or a later turn", () => {
    expect(note(recs(start, user(1), answer(1), cut))).toContain("check first whether it was done");
    expect(note(recs(start, user(1), cut, { type: "user", turn: 2, text: "x", undelivered: true }, { type: "turn_end", turn: 2, stop: "error" }))).not.toBe("");
    for (const stop of ["completed", "end_turn", "interrupted", "error"]) expect(note(recs(start, user(1), { type: "turn_end", turn: 1, stop })), stop).toBe("");
    expect(note(recs(start, user(1), cut, user(2), { type: "turn_end", turn: 2, stop: "completed" }))).toBe("");
    expect(note([])).toBe("");
    expect(note(recs(start, user(1), answer(1), cut), 15), "long ago").toBe("");
    // Continue, stopped before the AI got it: the next message carries the note.
    expect(note(recs(start, user(1), answer(1), cut, user(2), { type: "turn_end", turn: 2, stop: "interrupted" }))).not.toBe("");
    expect(note(recs(start, user(1), answer(1), cut, user(2), answer(2), { type: "turn_end", turn: 2, stop: "interrupted" }))).toBe("");
    // The AI may never have got a message it did not answer.
    expect(note(recs(start, user(1), cut))).toContain("turn:\nq1");
    expect(note(recs(start, user(1), answer(1), cut))).not.toContain("q1");
  });
});

describe("lostWorkNote (T-122)", () => {
  const user = (turn: number, cli = "claude"): ChatBody => ({ type: "user", turn, text: `q${turn}`, cli });
  const answer = (turn: number, cli = "claude"): ChatBody => ({ type: "assistant", turn, cli, text: "ok" });
  const given = (id: string, cli: string, goal: string): ChatBody => ({ type: "dispatch", id, cli, permission: "read", goal });
  const died = (id: string): ChatBody => ({ type: "dispatch_end", id, ok: false, ms: 0, summary: LOST_DISPATCH, backfilled: true });
  const cutOff: ChatBody[] = [start, user(1), answer(1), given("d1", "codex", "review\n  a.ts"), given("d2", "agy", "plan tests"), { type: "dispatch_end", id: "d2", ok: true, ms: 5, summary: "done" }, died("d1"), { type: "turn_end", turn: 1, stop: "lost", backfilled: true }];

  it("names the lost work only, for the AI that handed it off", () => {
    const n = lostWorkNote(recs(...cutOff), "claude");
    expect(n).toContain("- turn 1, delegated to codex (read): review a.ts");
    expect(n).toContain("no result will come");
    expect(n).not.toContain("plan tests");
    expect(lostWorkNote(recs(...cutOff), "codex")).toBe("");
  });

  it("nothing lost (finished, failed live, or no hand-off): no note", () => {
    expect(lostWorkNote(recs(start, user(1), answer(1)), "claude")).toBe("");
    expect(lostWorkNote(recs(start, user(1), given("d1", "codex", "g"), { type: "dispatch_end", id: "d1", ok: false, ms: 5, summary: "quota" }), "claude")).toBe("");
  });

  it("told once: gone after a later turn that AI answered; a turn with no answer, or another AI's, does not count", () => {
    expect(lostWorkNote(recs(...cutOff, user(2), answer(2)), "claude")).toBe("");
    expect(lostWorkNote(recs(...cutOff, user(2), { type: "turn_end", turn: 2, stop: "interrupted" }), "claude")).toContain("review a.ts");
    expect(lostWorkNote(recs(...cutOff, user(2, "codex"), answer(2, "codex")), "claude")).toContain("review a.ts");
  });

  it("the delta of another AI says which work was lost", () => {
    const d = buildDelta(recs(...cutOff), "codex", FILE);
    expect(d).toContain("[turn 1 · claude] lost when 5ilence restarted, no result will come: delegated to codex (read): review a.ts");
    expect(d).toContain("[turn 1 · claude] delegate finished: done");
  });
});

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

  it("says that a turn had images the new AI was not sent (T-332)", () => {
    const turn = (images?: number) => recs(start, { type: "user", turn: 1, text: "xem ảnh", ...(images ? { images } : {}) }, { type: "assistant", turn: 1, cli: "claude", text: "ok" }, { type: "turn_end", turn: 1, stop: "completed" });
    expect(buildDelta(turn(2), "codex", FILE)).toMatch(/\[turn 1 · user\] xem ảnh \(with 2 images? .*not sent/);
    expect(buildDelta(turn(), "codex", FILE)).not.toContain("not sent");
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

describe("summaries (T-103.13)", () => {
  const turn = (t: number, cli = "claude"): ChatBody[] => [
    { type: "user", turn: t, text: `q${t}`, cli },
    { type: "assistant", turn: t, cli, text: `A${t}` },
    { type: "turn_end", turn: t, stop: "completed" },
  ];

  it("summary up to here: the covered turns are sent as the summary, later turns verbatim", () => {
    const r = recs(start, ...turn(1), ...turn(2), ...turn(3), { type: "summary", from_turn: 1, to_turn: 2, cli: "claude", text: "SUM12" });
    const d = buildDelta(r, "claude", FILE, { fresh: true });
    expect(d).toContain("[turns 1–2 · summary by claude; the original turns are in the file above] SUM12");
    expect(d).not.toContain("q1");
    expect(d).not.toContain("A2");
    expect(d).toContain("[turn 3 · user] q3");
    expect(d.indexOf("SUM12")).toBeLessThan(d.indexOf("q3"));
  });

  it("summary from here: the tail is the summary; turns after it come after it", () => {
    const r = recs(start, ...turn(1), ...turn(2), ...turn(3), { type: "summary", from_turn: 2, to_turn: 3, cli: "codex", text: "SUM23" }, ...turn(4));
    const d = buildDelta(r, "codex", FILE, { fresh: true });
    expect(d).toContain("[turn 1 · user] q1");
    expect(d).toContain("summary by codex; the original turns are in the file above] SUM23");
    expect(d).not.toContain("q2");
    expect(d.indexOf("SUM23")).toBeLessThan(d.indexOf("q4"));
  });

  it("a later summary replaces an older one it covers", () => {
    const r = recs(
      start,
      ...turn(1),
      ...turn(2),
      { type: "summary", from_turn: 1, to_turn: 2, cli: "claude", text: "OLD" },
      ...turn(3),
      { type: "summary", from_turn: 1, to_turn: 3, cli: "claude", text: "NEW" },
    );
    expect(activeSummaries(r).map((s) => s.text)).toEqual(["NEW"]);
    const d = buildDelta(r, "claude", FILE, { fresh: true });
    expect(d).toContain("NEW");
    expect(d).not.toContain("OLD");
  });

  it("the summary is kept even when the budget drops older turns", () => {
    const bodies: ChatBody[] = [start, ...turn(1), { type: "summary", from_turn: 1, to_turn: 1, cli: "claude", text: "SUMMARY" }];
    for (let t = 2; t <= 10; t++) bodies.push({ type: "user", turn: t, text: `q${t}` }, { type: "assistant", turn: t, cli: "claude", text: `${t}:${"x".repeat(1000)}` });
    const d = buildDelta(recs(...bodies), "codex", FILE, { max: 4000 });
    expect(d.length).toBeLessThanOrEqual(4000);
    expect(d).toContain("SUMMARY");
    expect(d).toContain("[turn 10 · user] q10");
    expect(d).toMatch(/older turns left out/);
  });

  it("a session that saw the summarized turns only gets turns after them", () => {
    const r = recs(start, ...turn(1), ...turn(2), { type: "summary", from_turn: 1, to_turn: 1, cli: "claude", text: "S" }, ...turn(3, "codex"));
    const d = buildDelta(r, "claude", FILE);
    expect(d).not.toContain("summary by");
    expect(d).toContain("[turn 3 · codex] A3");
  });

  it("summaryInput: only the chosen turns, an older summary inside them as its text", () => {
    const r = recs(start, ...turn(1), ...turn(2), { type: "summary", from_turn: 1, to_turn: 1, cli: "claude", text: "S1" }, ...turn(3), ...turn(4));
    const s = summaryInput(r, 1, 3, FILE);
    expect(s).toContain("Turns 1–3 of a chat, to summarize");
    expect(s).toContain("S1");
    expect(s).toContain("[turn 3 · user] q3");
    expect(s).not.toContain("q4");
    expect(summaryInput(r, 9, 9, FILE)).toBe("");
  });
});
