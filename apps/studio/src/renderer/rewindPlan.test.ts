import { describe, expect, it } from "vitest";
import { mergeRewindState, needsChecklist, pickedFiles, rewindFileCount, rewindRows, type RewindPreview } from "./rewindPlan";

const empty: RewindPreview = { restore: [], remove: [], conflict: [], other: [] };

describe("rewind preview → dialog rows", () => {
  it("ticks everything but conflicts, in restore/remove/other/conflict order", () => {
    const rows = rewindRows({ restore: ["a.ts"], remove: ["new.ts"], conflict: ["hand.ts"], other: ["gen.ts"] });
    expect(rows).toEqual([
      { path: "a.ts", group: "restore", picked: true },
      { path: "new.ts", group: "remove", picked: true },
      { path: "gen.ts", group: "other", picked: true },
      { path: "hand.ts", group: "conflict", picked: false },
    ]);
    expect(pickedFiles(rows)).toEqual(["a.ts", "new.ts", "gen.ts"]);
  });

  it("asks with a checklist only when there is a conflict or a file changed by commands", () => {
    expect(needsChecklist({ ...empty, restore: ["a.ts"], remove: ["b.ts"] })).toBe(false);
    expect(needsChecklist({ ...empty, restore: ["a.ts"], other: ["gen.ts"] })).toBe(true);
    expect(needsChecklist({ ...empty, conflict: ["hand.ts"] })).toBe(true);
  });

  it("counts the files; nothing changed = 0 rows", () => {
    expect(rewindFileCount(empty)).toBe(0);
    expect(rewindRows(empty)).toEqual([]);
    expect(rewindFileCount({ restore: ["a"], remove: ["b"], conflict: ["c"], other: ["d"] })).toBe(4);
  });

  it("an unavailable preview still lists nothing to pick", () => {
    const p: RewindPreview = { ...empty, unavailable: "not a git repository" };
    expect(rewindFileCount(p)).toBe(0);
    expect(needsChecklist(p)).toBe(false);
  });
});

describe("rewound line from session.rewind_state (T-121)", () => {
  const done = (n: number) => `done ${n}`;
  it("shows Undo again for a chat whose last code rewind can still be undone", () => {
    expect(mergeRewindState(null, "c1", { restored: 2, removed: 1 }, (r) => done(r.restored))).toEqual({ sessionId: "c1", text: "done 2", undo: true });
    // Another chat's line is replaced: only the open chat's line shows.
    expect(mergeRewindState({ sessionId: "c0", text: "x", undo: true }, "c1", { restored: 1, removed: 0 }, (r) => done(r.restored))).toEqual({ sessionId: "c1", text: "done 1", undo: true });
  });
  it("keeps what this chat already shows (it is as new as the core's answer)", () => {
    const undone = { sessionId: "c1", text: "undone", undo: false };
    expect(mergeRewindState(undone, "c1", { restored: 2, removed: 1 }, (r) => done(r.restored))).toBe(undone);
    expect(mergeRewindState(undone, "c1", null, (r) => done(r.restored))).toBe(undone);
  });
  it("drops this chat's Undo when the core says it no longer works; leaves other chats alone", () => {
    expect(mergeRewindState({ sessionId: "c1", text: "done", undo: true }, "c1", null, (r) => done(r.restored))).toBeNull();
    const other = { sessionId: "c0", text: "done", undo: true };
    expect(mergeRewindState(other, "c1", null, (r) => done(r.restored))).toBe(other);
  });
});
