import { describe, expect, it } from "vitest";
import { BRAIN_WRITE_DONE, READ, READ_DONE, SHELL, SHELL_DONE, WRITE } from "./fixtures.testkit.js";
import { breaksStrict, callFiles, callOutput, neutral, permissionCall, plainPath, shown } from "./toolMap.js";

describe("agy toolMap", () => {
  it("maps agy's read, write and command calls to neutral names", () => {
    expect(neutral(READ)).toEqual({ kind: "read", name: "read", args: { path: "C:\\repo\\README.md" } });
    expect(neutral(WRITE)).toEqual({ kind: "write", name: "write", args: { path: "C:\\repo\\edit.txt", content: "hello" } });
    expect(neutral(SHELL)).toEqual({ kind: "shell", name: "shell", args: { command: "git --version" } });
  });

  it("sends the command line as agy runs it; only the chat row shows the inner command (T-103.9)", () => {
    const wrapped = { ...SHELL, rawInput: { CommandLine: "powershell.exe -NoProfile -Command 'Remove-Item x'" } };
    expect(neutral(wrapped).args).toEqual({ command: "powershell.exe -NoProfile -Command 'Remove-Item x'" });
    expect(shown(wrapped).args).toEqual({ command: "Remove-Item x" });
  });

  it("an edit without content is an edit; delete, move, fetch, unknown kinds", () => {
    expect(neutral({ kind: "edit", rawInput: { TargetFile: "a.ts" } })).toMatchObject({ name: "edit", args: { path: "a.ts" } });
    expect(neutral({ kind: "delete", rawInput: { Path: "a.ts" } })).toMatchObject({ name: "edit", args: { path: "a.ts", delete: true } });
    expect(neutral({ kind: "fetch", rawInput: { Url: "https://x" } })).toMatchObject({ kind: "fetch", name: "web_fetch", args: { url: "https://x" } });
    expect(neutral({ kind: "other", name: "mcp_tool", rawInput: { a: 1 } })).toEqual({ kind: "other", name: "mcp_tool", args: { a: 1 } });
  });

  it("permission call keeps agy's raw tool and input", () => {
    expect(permissionCall(WRITE, "C:/repo")).toMatchObject({ callId: "call_write", name: "write", raw: { tool: "write_file", input: WRITE.rawInput }, cwd: "C:/repo" });
  });

  it("a gated call that completed without asking breaks strict; agy's own directory does not", () => {
    expect(breaksStrict(READ_DONE, false, "C:/data/agy")).toBe(true);
    expect(breaksStrict(READ_DONE, true, "C:/data/agy")).toBe(false);
    expect(breaksStrict(READ, false, "C:/data/agy")).toBe(false); // not finished yet
    expect(breaksStrict(SHELL_DONE, false, "C:/data/agy")).toBe(true);
    expect(breaksStrict(BRAIN_WRITE_DONE("C:\\data\\agy"), false, "C:\\data\\agy")).toBe(false);
    expect(breaksStrict({ kind: "think", status: "completed" }, false, "C:/data/agy")).toBe(false);
  });

  it("output text, files, /C:/ paths", () => {
    expect(callOutput(READ_DONE)).toContain("probe repo");
    expect(callOutput({ rawOutput: { output: "out" } })).toBe("out");
    expect(callFiles({ ...WRITE, locations: [{ path: "/C:/repo/edit.txt" }], rawInput: {} })).toEqual(["C:/repo/edit.txt"]);
    expect(callFiles(READ)).toBeUndefined();
    expect(plainPath("/C:/x")).toBe("C:/x");
    expect(plainPath("/home/x")).toBe("/home/x");
  });
});
