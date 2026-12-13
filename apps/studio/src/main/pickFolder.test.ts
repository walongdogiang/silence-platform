import path from "node:path";
import { describe, expect, it } from "vitest";
import { folderPickerStart } from "./pickFolder";

describe("folderPickerStart", () => {
  it("starts in the parent of the open workspace", () => {
    const ws = path.resolve("/repos/5ilence");
    expect(folderPickerStart(ws)).toBe(path.dirname(ws));
  });

  it("ignores anything that is not an absolute path string", () => {
    for (const v of [undefined, null, 42, "", "relative/dir", { path: "/x" }, "/".repeat(2000)]) {
      expect(folderPickerStart(v)).toBeUndefined();
    }
  });
});
