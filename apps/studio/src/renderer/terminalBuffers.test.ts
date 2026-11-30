import { describe, expect, it } from "vitest";
import { TerminalBuffers } from "./terminalBuffers";

describe("TerminalBuffers", () => {
  it("keeps each chat's output apart, background chats included", () => {
    const b = new TerminalBuffers();
    b.append("a", "dir\r\n");
    b.append("b", "ls\r\n");
    b.append("a", "a.txt\r\n");
    expect(b.get("a")).toBe("dir\r\na.txt\r\n");
    expect(b.get("b")).toBe("ls\r\n");
    expect(b.get("none")).toBe("");
  });

  it("drops the oldest output past the cap, at a line break", () => {
    const b = new TerminalBuffers(10);
    b.append("a", "line1\nline2\nline3\n");
    expect(b.get("a")).toBe("line3\n");
    expect(b.get("a").length).toBeLessThanOrEqual(10);
  });

  it("cuts mid-line when no line break is in reach", () => {
    const b = new TerminalBuffers(4);
    b.append("a", "abcdefgh");
    expect(b.get("a")).toBe("efgh");
  });

  it("drop forgets a chat", () => {
    const b = new TerminalBuffers();
    b.append("a", "x");
    b.drop("a");
    expect(b.get("a")).toBe("");
  });
});
