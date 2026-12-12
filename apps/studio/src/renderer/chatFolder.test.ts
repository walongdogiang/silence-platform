import { describe, expect, it } from "vitest";
import { chatFolder, readRoot } from "./chatFolder";

describe("chatFolder", () => {
  const ws = "D:\\repo";
  it("is the chat's own folder when it works somewhere else", () => {
    expect(chatFolder(ws, ws, "D:\\wt\\chat1")).toBe("D:\\wt\\chat1");
  });
  it("is the workspace, as the app spells it, for a chat that works there or is not known yet", () => {
    expect(chatFolder(ws, ws, "d:/repo/")).toBe(ws);
    expect(chatFolder(ws, ws, undefined)).toBe(ws);
    expect(chatFolder(ws, ws, "")).toBe(ws);
  });
  it("ignores the folder of a chat that belongs to another workspace", () => {
    expect(chatFolder("D:\\other", ws, "D:\\wt\\chat1")).toBe("D:\\other");
    expect(chatFolder("", ws, "D:\\wt\\chat1")).toBe("");
  });
});

describe("readRoot", () => {
  const roots = ["D:\\wt\\chat1\\pkg", "D:\\wt\\chat1", "D:\\repo\\pkg"];
  it("reads a relative path from the chat's folder", () => {
    expect(readRoot("src/a.ts", roots)).toBe(roots[0]);
  });
  it("reads an absolute path from the first root that holds it", () => {
    expect(readRoot("d:/wt/chat1/pkg/a.ts", roots)).toBe(roots[0]);
    expect(readRoot("D:\\wt\\chat1\\README.md", roots)).toBe(roots[1]);
    expect(readRoot("D:\\repo\\pkg\\a.ts", roots)).toBe(roots[2]);
  });
  it("falls back to the chat's folder for a path outside every root", () => {
    expect(readRoot("D:\\repo-other\\a.ts", roots)).toBe(roots[0]);
    expect(readRoot("a.ts", [undefined, undefined])).toBe("");
  });
});
