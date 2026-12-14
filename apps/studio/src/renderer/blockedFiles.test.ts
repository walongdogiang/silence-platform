import { describe, expect, it } from "vitest";
import { addBlocked, blockedReason, type BlockedFile } from "./blockedFiles";

const b = (path: string, reason = "r", by: BlockedFile["by"] = "policy"): BlockedFile => ({ kind: "blocked_file", path, reason, by });

describe("blocked files (T-218)", () => {
  it("keeps one entry per file; the latest refusal wins and moves to the end", () => {
    let list = addBlocked(undefined, b("C:\\ws\\a.txt", "first"));
    list = addBlocked(list, b("C:\\ws\\b.txt"));
    list = addBlocked(list, b("c:/WS/a.txt", "again", "user"));
    expect(list.map((x) => [x.path, x.reason, x.by])).toEqual([
      ["C:\\ws\\b.txt", "r", "policy"],
      ["c:/WS/a.txt", "again", "user"],
    ]);
  });

  it("shows the first non-empty line of the reason, cut at 140 characters", () => {
    expect(blockedReason("\n  Changes permission rules.  \nDo not retry.")).toBe("Changes permission rules.");
    const long = blockedReason("x".repeat(200));
    expect(long).toHaveLength(140);
    expect(long.endsWith("…")).toBe(true);
  });
});
