// The Risk Engine and the permission rules judge the command inside a shell wrapper (T-103.9).
import { describe, expect, it } from "vitest";
import type { ToolCall } from "../backends/types.js";
import { ruleMatches, shellSegments, type Rule } from "../permissions/rules.js";
import { classify, shellPattern } from "./classify.js";
import { unwrapShell } from "./unwrap.js";

const PSH = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"';
const WS = process.platform === "win32" ? "C:\\repo" : "/repo";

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

describe("wrapped and bare commands are judged alike", () => {
  const ctx = { workspace: WS, tainted: false, mcpReadOnly: false };
  const shell = (command: string): ToolCall => ({ callId: "c", kind: "shell", name: "shell", args: { command }, raw: { tool: "Bash", input: { command } }, cwd: WS });

  it.each([
    ["npm test", `powershell.exe -NoProfile -Command 'npm test'`],
    ["npm install lodash", `${PSH} -Command 'npm install lodash'`],
    ["git status", `bash -lc 'git status'`],
    ["rm -rf /", `bash -lc 'rm -rf /'`],
    ["format C: /q", `cmd.exe /c format C: /q`],
  ])("%s", (bare, wrapped) => {
    const a = classify("shell", { command: bare }, ctx);
    const b = classify("shell", { command: wrapped }, ctx);
    expect(b.tier).toBe(a.tier);
    expect(b.codes).toEqual(a.codes);
    expect(shellPattern(wrapped)).toBe(shellPattern(bare));
    expect(shellSegments(wrapped)).toEqual(shellSegments(bare));
  });

  it("a wrapper never becomes a broad remembered pattern", () => {
    expect(shellPattern(`powershell.exe -NoProfile -Command 'npm test'`)).toBe("npm test *");
  });

  it("allow and deny rules match the inner command", () => {
    const allow: Rule = { behavior: "allow", tool: "Bash", specifier: "npm test:*", text: "Bash(npm test:*)", source: "project" } as Rule;
    const deny: Rule = { behavior: "deny", tool: "Bash", specifier: "rm:*", text: "Bash(rm:*)", source: "project" } as Rule;
    expect(ruleMatches(allow, shell(`powershell.exe -Command 'npm test'`))).toBe(true);
    expect(ruleMatches(allow, shell(`powershell.exe -Command 'npm test; curl x'`))).toBe(false);
    expect(ruleMatches(deny, shell(`bash -lc 'rm -rf build'`))).toBe(true);
  });

  it("a hard block inside a wrapper stays a hard block", () => {
    expect(classify("shell", { command: `bash -lc 'rm -rf /'` }, ctx).codes).toContain("FS_DELETE_SYSTEM");
  });
});
