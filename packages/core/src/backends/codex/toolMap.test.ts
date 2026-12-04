import { describe, expect, it } from "vitest";
import { askModeAllows } from "../../permissions/modes.js";
import { classify } from "../../risk/classify.js";
import type { ToolCall } from "../types.js";
import { commandCall, coreToolCall, fileChangeCalls, itemEnd, itemStart, mcpCall, unwrapShell } from "./toolMap.js";

const WS = process.platform === "win32" ? "C:\\repo" : "/repo";
const verdict = (c: ToolCall) => classify(c.name, c.args, { workspace: c.cwd, tainted: false, mcpReadOnly: false });
const PSH = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"';

describe("unwrapShell", () => {
  it.each([
    [`${PSH} -Command 'Get-Content README.md'`, "Get-Content README.md"],
    [`powershell.exe -NoProfile -Command "Get-ChildItem -Force"`, "Get-ChildItem -Force"],
    [`pwsh -c 'rg -n "foo" src'`, 'rg -n "foo" src'],
    [`powershell -Command 'Write-Output ''it''''s'''`, "Write-Output 'it''s'"],
    [`bash -lc 'cat src/a.ts'`, "cat src/a.ts"],
    [`/bin/bash -c "ls -la"`, "ls -la"],
    [`cmd.exe /c dir`, "dir"],
  ])("%s → inner command", (outer, inner) => {
    expect(unwrapShell(outer)).toBe(inner);
  });

  it.each([
    "git status",
    "powershell -EncodedCommand SQBFAFgA",
    "powershell -File x.ps1",
    "bash script.sh",
    "powershell -Command 'a' 'b'",
  ])("keeps %s unchanged", (cmd) => {
    expect(unwrapShell(cmd)).toBe(cmd);
  });
});

describe("Codex calls in Ask mode (Risk Engine judges the inner command)", () => {
  const call = (command: string) => commandCall({ itemId: "i1", command }, WS);

  it.each([`${PSH} -Command 'Get-Content README.md'`, `${PSH} -Command 'Get-ChildItem'`, "bash -lc 'cat README.md'", "bash -lc 'rg -n foo .'"])(
    "lets a read run: %s",
    (cmd) => {
      const c = call(cmd);
      expect(askModeAllows(c, verdict(c))).toBe(true);
    },
  );

  it.each([`${PSH} -Command 'Remove-Item README.md'`, `${PSH} -Command 'Set-Content a.txt hi'`, "bash -lc 'rm -rf build'", "powershell -EncodedCommand SQBFAFgA"])(
    "refuses a change: %s",
    (cmd) => {
      const c = call(cmd);
      expect(askModeAllows(c, verdict(c))).toBe(false);
    },
  );

  it("keeps the original command for audit", () => {
    const c = call(`${PSH} -Command 'Get-Content a'`);
    expect(c.raw.input.command).toContain("powershell.exe");
    expect(c.args.command).toBe("Get-Content a");
  });

  it("file changes are writes/edits, refused in Ask mode", () => {
    const calls = fileChangeCalls("f1", [
      { path: "new.txt", kind: { type: "add" }, diff: "+hi" },
      { path: "old.txt", kind: { type: "update" }, diff: "-a\n+b" },
      { path: "gone.txt", kind: { type: "delete" }, diff: "" },
    ], WS);
    expect(calls.map((c) => [c.callId, c.kind, c.args.path])).toEqual([
      ["f1#0", "write", "new.txt"],
      ["f1#1", "edit", "old.txt"],
      ["f1#2", "edit", "gone.txt"],
    ]);
    expect(calls[2]!.args.delete).toBe(true);
    for (const c of calls) expect(askModeAllows(c, verdict(c))).toBe(false);
  });
});

describe("other mappings", () => {
  it("mcp tool approvals map to mcp calls; other elicitations do not", () => {
    const c = mcpCall({ serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "search" } }, WS, "e1");
    expect(c).toMatchObject({ kind: "mcp", name: "mcp__docs__search", mcp: { server: "docs", tool: "search", readOnly: false } });
    expect(mcpCall({ serverName: "docs", mode: "form", message: "Your name?" }, WS, "e2")).toBeNull();
  });

  it("core tools keep their neutral name", () => {
    expect(coreToolCall({ callId: "c1", tool: "delegate", arguments: { goal: "x" } }, WS)).toMatchObject({ kind: "agent", name: "delegate", args: { goal: "x" } });
  });

  it("items become tool.start / tool.end", () => {
    expect(itemStart({ type: "commandExecution", id: "a", command: "bash -lc 'ls'" })).toEqual({ callId: "a", name: "shell", args: { command: "ls" } });
    expect(itemStart({ type: "agentMessage", id: "m" })).toBeNull();
    expect(itemEnd({ type: "commandExecution", id: "a", status: "completed", exitCode: 0, aggregatedOutput: "x" })).toMatchObject({ ok: true, output: "x", untrusted: false });
    expect(itemEnd({ type: "commandExecution", id: "a", status: "declined" })).toMatchObject({ ok: false });
    expect(itemEnd({ type: "fileChange", id: "f", status: "completed", changes: [{ path: "a.ts", kind: { type: "update" }, diff: "" }] })).toMatchObject({ ok: true, files: ["a.ts"] });
    expect(itemEnd({ type: "mcpToolCall", id: "m", status: "completed", result: { content: [{ text: "r" }] } })).toMatchObject({ ok: true, output: "r", untrusted: true });
  });
});
