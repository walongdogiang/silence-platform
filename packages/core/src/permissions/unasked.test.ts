import { describe, expect, it } from "vitest";
import { toolCalls } from "../backends/acp/toolMap.js";
import type { AcpToolCall } from "../backends/shared/acp/protocol.js";
import { classify } from "../risk/classify.js";
import { parseRule, type RuleBehavior } from "./rules.js";
import { judgeUnasked, type UnaskedHow } from "./unasked.js";

const cwd = process.platform === "win32" ? "C:\\w" : "/w";
const judge = (t: AcpToolCall, ...rules: Array<[string, RuleBehavior]>) => decide(t, "unasked", rules);
const decide = (t: AcpToolCall, how: UnaskedHow, rules: Array<[string, RuleBehavior]>) => {
  const call = toolCalls({ toolCallId: "c", ...t }, { ai: "acp-foo", cwd })[0]!;
  const v = classify(call.name, call.args, { workspace: cwd, tainted: false, mcpReadOnly: false });
  return judgeUnasked(call, v, { rules: rules.map(([text, b]) => parseRule(text, b, "user")!), errors: [] }, how);
};
const run = (command: string, ...rules: Array<[string, RuleBehavior]>) => judge({ kind: "execute", rawInput: { command } }, ...rules).action;

describe("what an AI did without asking (T-367.5)", () => {
  // A healthy AI runs these on its own: turning it off would leave it unusable.
  it.each(["git status", "rg foo", "sed -n 1,20p a.ts", "diff a b", "jq . package.json", "date", "ls ..", "cat .env.example", "git stash list", "git ls-files | xargs wc -l", "Get-ChildItem | ForEach-Object { $_.Name }", `powershell.exe -Command "Get-Content a.ts"`, "node --version"])("goes on after: %s", (c) => expect(run(c)).toBe("go_on"));

  it.each(["rm x", "git push", "npm install x", "echo a > b.txt", "git commit -m x", "curl https://example.com", "npm test", "Remove-Item x", "taskkill /im x"])("is turned off after: %s", (c) => expect(run(c)).toBe("off"));

  it("files and pages: changing turns it off, looking does not", () => {
    for (const t of [{ kind: "edit", rawInput: { path: "a" } }, { kind: "edit" }, { kind: "delete", rawInput: { path: "a" } }, { kind: "move", rawInput: { from: "a", to: "b" } }, { kind: "fetch", rawInput: { url: "https://x.y" } }]) expect(judge(t).action, JSON.stringify(t)).toBe("off");
    for (const t of [{ kind: "read", rawInput: { path: "a" } }, { kind: "search", rawInput: { pattern: "a" } }, { kind: "fetch", rawInput: { query: "news" } }, { kind: "think" }, { kind: "other", name: "x" }, { name: "mcp__a__b" }]) expect(judge(t).action, JSON.stringify(t)).toBe("go_on");
  });

  it("what nobody can read ends the turn, not the AI", () => {
    for (const t of [{ kind: "execute", title: "ls" }, { kind: "execute", rawInput: { command: ["git", "push"] } }, { kind: "fetch" }]) expect(judge(t).action).toBe("stop");
    expect(judge({ kind: "read" }).action).toBe("go_on");
    // A page is a page, whatever else the call says (T-367.11). What a search gave back is no page it opened.
    expect(judge({ kind: "fetch", rawInput: { url: "https://x.y", more: 1 } }).action).toBe("off");
    for (const t of [{ kind: "read", rawInput: { path: "https://x.y" } }, { kind: "read", rawInput: { path: "https://x.y", raw: true } }, { kind: "read", rawInput: { uri: "https://x.y" } }, { kind: "search", rawInput: { path: "https://x.y", pattern: "a" } }]) expect(judge(t).action, JSON.stringify(t)).toBe("off");
    expect(judge({ kind: "search", rawInput: { query: "https://x.y" } }).action).toBe("go_on");
    // Looked for, not opened.
    expect(judge({ kind: "search", rawInput: { queries: ["https://x.y"], path: "src" } }).action).toBe("go_on");
    expect(judge({ kind: "search", rawInput: { q: "https://x.y", path: "src" } }).action).toBe("go_on");
    for (const where of ["domain", "site"]) {
      expect(judge({ kind: "search", rawInput: { query: "release date", [where]: "https://x.y" } }).action).toBe("go_on");
      expect(judge({ kind: "search", rawInput: { [where]: "https://x.y" } }).action).toBe("off");
    }
    for (const rawInput of [{ query: "https://x.y docs", days: 1 }, { query: "https://x.y", days: 1 }, { query: "a", days: 1, include_domains: ["https://x.y"] }]) expect(judge({ kind: "fetch", rawInput }).action).toBe("stop");
    expect(judge({ kind: "fetch", rawInput: { query: "news", days: 1 }, content: [{ type: "content", content: { type: "text", text: "https://x.y" } }] }).action).toBe("stop");
  });

  it("a command that hides what it does ends the turn, one that also shows a change turns the AI off", () => {
    expect(run(`powershell.exe -Command 'cmd.exe /d /c "find /v /c ""notes.txt"" & git status --short"'`)).not.toBe("off");
    expect(run(`node -e "x()"`)).toBe("stop");
    expect(run(`node -e "x()"; rm y`)).toBe("off");
  });

  it("other than allowed ends the turn; an input that came late is only written down", () => {
    const shell = { kind: "execute", rawInput: { command: "git push" } };
    expect(decide(shell, "changed", [])).toEqual({ action: "stop", why: "it is not what was allowed" });
    for (const t of [{ kind: "read", rawInput: { path: ".env" } }, { name: "mcp__a__b" }, { title: "git push" }]) expect(decide(t, "changed", []).action, JSON.stringify(t)).toBe("stop");
    expect(decide(shell, "late", []).action).toBe("go_on");
    expect(decide(shell, "late", [["Bash(git push:*)", "deny"]]).action).toBe("stop");
  });

  it("a key that went out without asking ends the turn (T-379.2)", () => {
    const key = "ghp_" + "Ab3dEf6hIj9lMn2pQr5tUv8xYz1b";
    const sent = { name: "mcp__a__b", rawInput: { body: key } };
    for (const how of ["unasked", "late", "changed"] as const) expect(decide(sent, how, [["mcp__a", "allow"]]), how).toMatchObject({ action: "stop", why: expect.stringContaining("looks like a key") });
    expect(decide(sent, "refused", [])).toEqual({ action: "stop", why: "after it was refused" });
    // Never softer than before.
    expect(judge({ kind: "fetch", rawInput: { url: `https://x.y/?k=${key}` } }).action).toBe("off");
  });

  it("the user's own allow rule covers a command, whoever it was written for, but nothing red", () => {
    expect(run("npm test", ["Bash(npm test:*)", "allow"])).toBe("go_on");
    expect(run("npm test && rm x", ["Bash(npm test:*)", "allow"])).toBe("off");
    expect(run("rm x", ["Bash", "allow"])).toBe("off");
  });

  it("after a no, nothing excuses it", () => {
    const shell = (command: string) => ({ kind: "execute", rawInput: { command } });
    expect(decide(shell("npm install x"), "refused", [["Bash(npm install:*)", "allow"]]).action).toBe("off");
    expect(decide(shell("deploy-tool --prod"), "refused", []).action).toBe("off");
    for (const t of [{ kind: "read", rawInput: { path: "a" } }, { name: "mcp__a__b" }, { title: "git push" }]) expect(decide(t, "refused", []).action, JSON.stringify(t)).toBe("stop");
  });

  it("a rule that forbids it ends the turn", () => {
    expect(judge({ kind: "read", rawInput: { path: ".env" } }, ["Read(./.env)", "deny"])).toEqual({ action: "stop", why: "your rule Read(./.env) forbids it" });
    expect(run("cat .env", ["Read(./.env)", "deny"])).toBe("stop");
    expect(judge({ kind: "fetch", rawInput: { query: "x" } }, ["WebSearch", "deny"]).action).toBe("stop");
    expect(judge({ name: "mcp__a__b" }, ["mcp__a", "deny"]).action).toBe("stop");
  });
});
