import { describe, expect, it } from "vitest";
import { knowsAll, linesOfRecords, openedPick, openedThread } from "./openedChat";
import { DEFAULT_CHAT_PICK } from "./chatPick";

const ts = (s: number) => new Date(1_700_000_000_000 + s * 1000).toISOString();

describe("a chat the phone opened (T-327.5)", () => {
  it("has one line for each message of the user, which rewind and fork count, and one answer for each turn", () => {
    const lines = linesOfRecords([
      { type: "user", ts: ts(0), text: "a", images: 2 },
      { type: "tool", ts: ts(1), text: "x" },
      { type: "assistant", ts: ts(2), text: "One." },
      { type: "assistant", ts: ts(3), text: "Two." },
      { type: "turn_end", ts: ts(5) },
      { type: "user", ts: ts(6), text: "nobody got this" },
      { type: "turn_end", ts: ts(7) },
      { type: "user", ts: ts(8), text: "b" },
    ]);
    expect(lines.map((l) => l.kind)).toEqual(["user", "token", "worked", "user", "user"]);
    expect(lines[0]).toMatchObject({ text: "a", imageCount: 2 });
    expect(lines[1]).toMatchObject({ text: "One.\n\nTwo." });
    expect(lines[2]).toMatchObject({ ms: 5000 });
  });

  it("keeps the picker's own name of the usual model, and a missing model is the AI's default", () => {
    const usual = { ...DEFAULT_CHAT_PICK };
    expect(openedPick({ cli: "claude", model: "opus", effort: "high" }, usual)).toEqual({ cli: "claude", model: "claude-opus@cli", effort: "high" });
    expect(openedPick({ cli: "claude", model: "sonnet" }, usual)).toEqual({ cli: "claude", model: "sonnet", effort: "auto" });
    expect(openedPick({ cli: "codex" }, usual)).toEqual({ cli: "codex", model: "auto", effort: "auto" });
  });

  it("is a started chat in the list", () => {
    const o = { workspace: "D:\\x", folder: "D:\\x", cli: "claude", title: "t", mode: "agent", reviewers: [{ cli: "codex" as const, model: "m" }], records: [{ type: "user", ts: ts(0), text: "a" }] };
    expect(openedThread("i", "s", o, { workspace: "d:\\x", title: "T", preview: "p", now: 1, usual: DEFAULT_CHAT_PICK })).toMatchObject({ id: "i", sessionId: "s", workspace: "d:\\x", started: true, model: "auto", reviewers: [{ cli: "codex", model: "m" }], lines: [{ kind: "user" }] });
  });

  it("does not give up a message for an older answer of the core", () => {
    const [one, two] = [linesOfRecords([{ type: "user", text: "a" }]), linesOfRecords([{ type: "user", text: "a" }, { type: "user", text: "b" }])];
    expect([knowsAll(two, one), knowsAll(one, two)]).toEqual([true, false]);
  });
});
