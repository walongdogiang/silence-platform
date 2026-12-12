import { describe, expect, it } from "vitest";
import { pickLine, vscodeTarget } from "./vscodeTarget";

describe("vscodeTarget", () => {
  const roots = ["D:\\wt\\chat1", "D:\\repo"];

  it("takes a picked file from the chat's folder, the first root (T-082)", () => {
    expect(vscodeTarget("src/a.ts", roots)).toEqual({ root: "D:\\wt\\chat1", path: "src/a.ts" });
    expect(vscodeTarget("src/a.ts", [undefined, "/home/u/repo"])).toEqual({ root: "/home/u/repo", path: "src/a.ts" });
  });

  it("takes an absolute diff path from the folder holding it", () => {
    expect(vscodeTarget("d:/wt/chat1/src/a.ts", roots)?.root).toBe("D:\\wt\\chat1");
    expect(vscodeTarget("D:\\repo\\src\\a.ts", roots)?.root).toBe("D:\\repo");
  });

  it("is null outside every folder or without one", () => {
    expect(vscodeTarget("D:\\repo-other\\a.ts", roots)).toBeNull();
    expect(vscodeTarget("src/a.ts", [undefined, undefined])).toBeNull();
  });
});

describe("pickLine", () => {
  it("prefers the cursor while it is on screen", () => {
    expect(pickLine({ cursor: 40, top: 30, bottom: 60, firstChange: 5 })).toBe(40);
  });

  it("then the first change, then the scrolled top", () => {
    expect(pickLine({ cursor: 1, top: 1, bottom: 30, firstChange: 5 })).toBe(5);
    expect(pickLine({ cursor: 3, top: 80, bottom: 110 })).toBe(80);
    expect(pickLine({ cursor: 1, top: 1, bottom: 30 })).toBeUndefined();
    expect(pickLine({})).toBeUndefined();
  });
});
