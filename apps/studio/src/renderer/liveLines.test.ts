import { describe, expect, it, vi } from "vitest";
import { liveLine } from "./liveLines";
import type { ChatLine } from "./models";
import type { ChildAiEvent } from "./types";

const play = (events: ChildAiEvent[], from: ChatLine[] = []) => {
  const tr = { thoughtAt: 0 };
  // Twice, as React does in development: the second time must give the same.
  return events.reduce((lines, ev) => {
    const fn = liveLine(ev, tr);
    fn(lines);
    return fn(lines);
  }, from);
};

describe("what an AI does, as lines (moved out of App, T-372.7)", () => {
  it("joins text, turns a step into the past when the next one begins, and keeps a tool's output", () => {
    const lines = play([
      { type: "token", text: "Rea" },
      { type: "token", text: "ding." },
      { type: "tool_start", call_id: "1", name: "read", input: { path: "a.ts" } },
      { type: "tool_start", call_id: "2", name: "read", input: { path: "b.ts" } },
      { type: "tool_end", call_id: "2", name: "read", ok: true, output: "2" },
    ]);
    expect(lines).toMatchObject([{ kind: "token", text: "Reading." }, { kind: "narrate", verb: "Read" }, { kind: "narrate", verb: "Reading" }, { kind: "tool", name: "read", output: "2" }]);
  });

  it("a thought gets its length when something else follows", () => {
    vi.useFakeTimers();
    try {
      const tr = { thoughtAt: 0 };
      let lines = liveLine({ type: "thinking", text: "Hm" }, tr)([]);
      vi.advanceTimersByTime(3000);
      lines = liveLine({ type: "token", text: "So" }, tr)(lines);
      expect(tr.thoughtAt).toBe(0);
      expect(lines.find((l) => l.kind === "thought")).toMatchObject({ body: "Hm", ms: 3000 });
    } finally {
      vi.useRealTimers();
    }
  });
});
