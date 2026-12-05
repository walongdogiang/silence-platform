import { describe, expect, it } from "vitest";
import { needsChecklist, pickedFiles, rewindFileCount, rewindRows, type RewindPreview } from "./rewindPlan";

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
