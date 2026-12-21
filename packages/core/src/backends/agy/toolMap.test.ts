import { describe, expect, it } from "vitest";
import { BRAIN_WRITE_DONE, READ, READ_DONE, SEARCH_WEB, SEARCH_WEB_DONE, SHELL, SHELL_DONE, WRITE } from "./fixtures.testkit.js";
import { askModeAllows } from "../../permissions/modes.js";
import { classify } from "../../risk/classify.js";
import { breaksStrict, callFiles, callOutput, coreToolOf, neutral, permissionCall, plainPath, shown } from "./toolMap.js";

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
    expect(neutral(SEARCH_WEB)).toEqual({ kind: "fetch", name: "web_search", args: { query: "Node.js 22 release date" } });
    expect(neutral({ kind: "search", name: "grep_search", rawInput: { Query: "foo", Path: "src" } })).toEqual({ kind: "search", name: "grep", args: { pattern: "foo", path: "src" } });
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
    expect(breaksStrict(SEARCH_WEB_DONE, false, "C:/data/agy")).toBe(false);
    expect(breaksStrict({ kind: "search", name: "grep_search", status: "completed", rawInput: { Query: "foo" } }, false, "C:/data/agy")).toBe(true);
    expect(breaksStrict({ kind: "think", status: "completed" }, false, "C:/data/agy")).toBe(false);
  });

  it("only agy's brain/ folder is exempt: its settings, MCP, skills and anything else in its folder are not (T-234)", () => {
    const dir = "C:\\data\\agy";
    const done = (kind: string, p: string, extra: Record<string, unknown> = {}) => ({ kind, name: "x", status: "completed", rawInput: { Path: p, ...extra } });
    const cli = `${dir}\\antigravity-cli`;
    // Not exempt: config, skills, MCP, shipped skills, the brain folder itself, look-alikes, paths escaping brain/.
    expect(breaksStrict(done("edit", `${cli}\\settings.json`), false, dir)).toBe(true);
    expect(breaksStrict(done("edit", `${cli}\\skills\\probe\\SKILL.md`, { Content: "# probe" }), false, dir)).toBe(true);
    expect(breaksStrict(done("edit", `${cli}\\mcp\\silence_1\\mcp_config.json`), false, dir)).toBe(true);
    expect(breaksStrict(done("read", `${cli}\\builtin\\skills\\antigravity_guide\\SKILL.md`), false, dir)).toBe(true);
    expect(breaksStrict(done("delete", `${cli}\\brain`), false, dir)).toBe(true);
    expect(breaksStrict(done("edit", `${cli}\\brainx\\a.md`), false, dir)).toBe(true);
    expect(breaksStrict(done("edit", `${cli}\\brain\\..\\settings.json`), false, dir)).toBe(true);
    expect(breaksStrict(done("edit", `${dir}\\brain\\s1\\a.md`), false, dir)).toBe(true);
    expect(breaksStrict(done("edit", `${dir}\\strict-check.json`), false, dir)).toBe(true);
    // Only reads and writes are exempt, and only when every path the call names is in brain/.
    const brainFile = `${cli}\\brain\\s1\\a.md`;
    expect(breaksStrict(done("move", brainFile, { Destination: `${cli}\\settings.json` }), false, dir)).toBe(true);
    expect(breaksStrict(done("move", brainFile, { Destination: `${cli}\\brain\\s1\\b.md` }), false, dir)).toBe(true);
    expect(breaksStrict(done("delete", brainFile), false, dir)).toBe(true);
    expect(breaksStrict({ kind: "execute", status: "completed", locations: [{ path: brainFile }], rawInput: { CommandLine: "agy config" } }, false, dir)).toBe(true);
    expect(breaksStrict({ ...done("edit", brainFile), locations: [{ path: `${cli}\\settings.json` }] }, false, dir)).toBe(true);
    expect(breaksStrict({ ...done("edit", brainFile), content: [{ type: "diff", path: `${cli}\\settings.json`, newText: "{}" }] }, false, dir)).toBe(true);
    expect(breaksStrict({ kind: "edit", status: "completed", rawInput: {} }, false, dir)).toBe(true);
    // Exempt: agy's own plans and notes, also as a `/C:/` location, with a diff, and in another case.
    expect(breaksStrict(done("edit", `${cli}\\brain\\s1\\task.md`), false, dir)).toBe(false);
    expect(breaksStrict({ kind: "edit", status: "completed", locations: [{ path: "/C:/data/agy/antigravity-cli/brain/s1/task.md" }], rawInput: {} }, false, dir)).toBe(false);
    expect(breaksStrict({ ...done("edit", brainFile), locations: [{ path: `/C:/data/agy/antigravity-cli/brain/s1/a.md` }], content: [{ type: "diff", path: brainFile, newText: "x" }] }, false, dir)).toBe(false);
    expect(breaksStrict(done("read", "c:/DATA/agy/Antigravity-CLI/Brain/s1/.system_generated/steps/2/output.txt"), false, dir)).toBe(false);
  });

  it("output text, files, /C:/ paths", () => {
    expect(callOutput(READ_DONE)).toContain("probe repo");
    expect(callOutput({ rawOutput: { output: "out" } })).toBe("out");
    expect(callFiles({ ...WRITE, locations: [{ path: "/C:/repo/edit.txt" }], rawInput: {} })).toEqual(["C:/repo/edit.txt"]);
    expect(callFiles(READ)).toBeUndefined();
    expect(plainPath("/C:/x")).toBe("C:/x");
    expect(plainPath("/home/x")).toBe("/home/x");
  });

  describe("core tools (T-152.5)", () => {
    const core = { server: "silence_ab12cd34", has: (n: string) => ["browser_open", "delegate", "core_wait"].includes(n) };
    const OPEN = { toolCallId: "c1", kind: "other", name: "mcp_silence_ab12cd34_browser_open", rawInput: { toolSummary: "Open the app", url: "http://localhost:3000" } };

    it("a call to the chat's own server is the core tool under its neutral name, without agy's toolSummary", () => {
      expect(coreToolOf(OPEN, core)).toBe("browser_open");
      expect(neutral(OPEN, core)).toEqual({ kind: "agent", name: "browser_open", args: { url: "http://localhost:3000" } });
      expect(shown(OPEN, core)).toEqual({ name: "browser_open", args: { url: "http://localhost:3000" } });
    });

    it("raw.tool is mcp__silence__<name> as on Claude and Codex, so Ask still refuses browser tools", () => {
      const call = permissionCall(OPEN, "C:/repo", core);
      expect(call).toMatchObject({ kind: "agent", name: "browser_open", raw: { tool: "mcp__silence__browser_open" } });
      const v = classify(call.name, call.args, { workspace: "C:/repo", tainted: false, mcpReadOnly: false });
      expect(askModeAllows(call, v)).toBe(false);
      const del = permissionCall({ ...OPEN, name: "mcp_silence_ab12cd34_delegate", rawInput: { goal: "review" } }, "C:/repo", core);
      expect(askModeAllows(del, classify(del.name, del.args, { workspace: "C:/repo", tainted: false, mcpReadOnly: false }))).toBe(true);
    });

    it("another server, a tool the core lacks, or no core tools stay agy's unknown MCP calls", () => {
      for (const t of [{ ...OPEN, name: "mcp_silence_browser_open" }, { ...OPEN, name: "mcp_silence_ab12cd34_nope" }, { ...OPEN, kind: "execute" }]) expect(coreToolOf(t, core)).toBeUndefined();
      expect(coreToolOf(OPEN, undefined)).toBeUndefined();
      expect(permissionCall({ ...OPEN, name: "mcp_silence_browser_open" }, "C:/repo", core)).toMatchObject({ kind: "other", raw: { tool: "mcp_silence_browser_open" } });
    });
  });
});
