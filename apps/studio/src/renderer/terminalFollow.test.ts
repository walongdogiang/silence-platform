import { describe, expect, it } from "vitest";
import { quoteForCd, splitTerminalNote } from "./terminalFollow";

const say = (key: string, vars: Record<string, string>) => `${key}|${JSON.stringify(vars)}`;

describe("splitTerminalNote", () => {
  it("is silent when the core restarted the shell in the worktree (its prompt shows the folder)", () => {
    expect(splitTerminalNote({ started: true }, "C:\\wt\\a", say)).toBe("");
  });

  it("gives a cd line to paste when an used terminal stayed in the old folder", () => {
    expect(splitTerminalNote({ started: false, stale: true }, "C:\\wt\\a", say)).toContain("terminal.splitStale");
    expect(splitTerminalNote({ started: false, stale: true }, "C:\\wt\\a", say)).toContain("'C:\\\\wt\\\\a'");
  });

  it("is silent when the terminal already is in the right folder or the call failed", () => {
    expect(splitTerminalNote({ started: false, stale: false }, "/wt", say)).toBe("");
    expect(splitTerminalNote({}, "/wt", say)).toBe("");
    expect(splitTerminalNote(undefined, "/wt", say)).toBe("");
  });
});

describe("quoteForCd", () => {
  it("quotes a Windows path for PowerShell, doubling a single quote", () => {
    expect(quoteForCd("C:\\Users\\o'brien\\wt")).toBe("'C:\\Users\\o''brien\\wt'");
  });
  it("quotes a POSIX path for bash, closing and reopening around a single quote", () => {
    expect(quoteForCd("/home/o'b/wt")).toBe("'/home/o'\\''b/wt'");
    expect(quoteForCd("/home/a b/wt")).toBe("'/home/a b/wt'");
  });
});
