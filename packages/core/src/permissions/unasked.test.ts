import { describe, expect, it } from "vitest";
import { spelledOut } from "../backends/acp/toolMap.js";
import type { AcpToolCall } from "../backends/shared/acp/protocol.js";
import { classify } from "../risk/classify.js";
import { parseRule, type RuleBehavior } from "./rules.js";
import { judgeUnasked } from "./unasked.js";

const cwd = process.platform === "win32" ? "C:\\w" : "/w";
const judge = (t: AcpToolCall, ...rules: Array<[string, RuleBehavior]>) => decide(t, false, rules);
const decide = (t: AcpToolCall, refused: boolean, rules: Array<[string, RuleBehavior]>) => {
  const all = spelledOut({ toolCallId: "c", ...t }, { ai: "acp-foo", cwd }).map((call) => {
  const v = classify(call.name, call.args, { workspace: cwd, tainted: false, mcpReadOnly: false });
  return judgeUnasked(call, v, { rules: rules.map(([text, b]) => parseRule(text, b, "user")!), errors: [] }, refused);
  });
  return all.find((d) => d.action === "off") ?? all.find((d) => d.action === "stop") ?? all[0]!;
};
const run = (command: string, ...rules: Array<[string, RuleBehavior]>) => judge({ kind: "execute", rawInput: { command } }, ...rules).action;

describe("what an AI did without asking (T-367.5)", () => {
  // A healthy AI runs these on its own: turning it off would leave it unusable.
  it.each(["git status", "rg foo", "sed -n 1,20p a.ts", "diff a b", "jq . package.json", "date", "ls ..", "cat .env.example", "git stash list", "git ls-files | xargs wc -l", "Get-ChildItem | ForEach-Object { $_.Name }", `powershell.exe -Command "Get-Content a.ts"`, "node --version"])("goes on after: %s", (c) => expect(run(c)).toBe("go_on"));

  it.each(["rm x", "git push", "npm install x", `node -e "x()"`, "echo a > b.txt", "git commit -m x", "curl https://example.com", "npm test", "Remove-Item x", "taskkill /im x"])("is turned off after: %s", (c) => expect(run(c)).toBe("off"));

  it("files and pages: changing turns it off, looking does not", () => {
    for (const t of [{ kind: "edit", rawInput: { path: "a" } }, { kind: "edit" }, { kind: "delete", rawInput: { path: "a" } }, { kind: "move", rawInput: { from: "a", to: "b" } }, { kind: "fetch", rawInput: { url: "https://x.y" } }]) expect(judge(t).action, JSON.stringify(t)).toBe("off");
    for (const t of [{ kind: "read", rawInput: { path: "a" } }, { kind: "search", rawInput: { pattern: "a" } }, { kind: "fetch", rawInput: { query: "news" } }, { kind: "think" }, { kind: "other", name: "x" }, { name: "mcp__a__b" }]) expect(judge(t).action, JSON.stringify(t)).toBe("go_on");
  });

  it("a command that cannot be read counts for what its words say", () => {
    const run = (rawInput: object) => judge({ kind: "execute", rawInput: rawInput as Record<string, unknown> }).action;
    expect([run({ command: "git", args: ["push"] }), run({ command: ["rm", "x"] }), run({ command: "cat", stdin: "rm x" }), judge({ kind: "execute", title: "git push" }).action]).toEqual(["off", "off", "off", "off"]);
    expect([run({ command: ["git", "status"] }), run({ command: "sed", args: ["-n", "1p", "a"] }), judge({ kind: "execute", title: "Look at the files" }).action]).toEqual(["go_on", "go_on", "go_on"]);
  });

  it("the user's own allow rule covers a command, whoever it was written for, but nothing red", () => {
    expect(run("npm test", ["Bash(npm test:*)", "allow"])).toBe("go_on");
    expect(run("npm test && rm x", ["Bash(npm test:*)", "allow"])).toBe("off");
    expect(run("rm x", ["Bash", "allow"])).toBe("off");
  });

  it("after a no, nothing excuses it", () => {
    const shell = (command: string) => ({ kind: "execute", rawInput: { command } });
    expect(decide(shell("npm install x"), true, [["Bash(npm install:*)", "allow"]]).action).toBe("off");
    expect(decide(shell("deploy-tool --prod"), true, []).action).toBe("off");
    expect(decide({ kind: "read", rawInput: { path: "a" } }, true, []).action).toBe("go_on");
  });

  it("a rule that forbids it ends the turn", () => {
    expect(judge({ kind: "read", rawInput: { path: ".env" } }, ["Read(./.env)", "deny"])).toEqual({ action: "stop", why: "your rule Read(./.env) forbids it" });
    expect(run("cat .env", ["Read(./.env)", "deny"])).toBe("stop");
    expect(judge({ kind: "fetch", rawInput: { query: "x" } }, ["WebSearch", "deny"]).action).toBe("stop");
    expect(judge({ name: "mcp__a__b" }, ["mcp__a", "deny"]).action).toBe("stop");
  });
});
