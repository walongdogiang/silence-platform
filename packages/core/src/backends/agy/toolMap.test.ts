import { describe, expect, it } from "vitest";
import { BRAIN_WRITE_DONE, MCP_CALL, READ, READ_DONE, SEARCH_WEB, SEARCH_WEB_DONE, SHELL, SHELL_DONE, WRITE } from "./fixtures.testkit.js";
import { askModeAllows, modeAction } from "../../permissions/modes.js";
import { parseRule, ruleFor, ruleMatches } from "../../permissions/rules.js";
import { classify } from "../../risk/classify.js";
import { splitTrigger } from "../../sessions/split.js";
import { toAgyHistory } from "./history.js";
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

  it("names a file that only `locations` gives, so the core can see it change (T-274)", () => {
    expect(permissionCall(WRITE, "C:/repo")).not.toHaveProperty("alsoWrites");
    expect(permissionCall({ kind: "edit", toolCallId: "e", rawInput: {}, locations: [{ path: "/C:/repo/a.ts" }] }, "C:/repo").alsoWrites).toEqual(["C:/repo/a.ts"]);
    expect(permissionCall({ kind: "read", toolCallId: "r", rawInput: {}, locations: [{ path: "/C:/repo/a.ts" }] }, "C:/repo")).not.toHaveProperty("alsoWrites");
  });

  it("an edit without content is an edit; delete, move, fetch, unknown kinds", () => {
    expect(neutral({ kind: "edit", rawInput: { TargetFile: "a.ts" } })).toMatchObject({ name: "edit", args: { path: "a.ts" } });
    // Emptying a file is a write, so a rule about `Write` sees it (T-294).
    expect(neutral({ kind: "edit", name: "write_file", rawInput: { Path: "a.ts", Content: "" } })).toEqual({ kind: "write", name: "write", args: { path: "a.ts", content: "" } });
    expect(neutral({ kind: "delete", rawInput: { Path: "a.ts" } })).toMatchObject({ name: "edit", args: { path: "a.ts", delete: true } });
    expect(neutral({ kind: "fetch", rawInput: { Url: "https://x" } })).toMatchObject({ kind: "fetch", name: "web_fetch", args: { url: "https://x" } });
    expect(neutral(SEARCH_WEB)).toEqual({ kind: "fetch", name: "web_search", args: { query: "Node.js 22 release date" } });
    expect(neutral({ kind: "search", name: "grep_search", rawInput: { Query: "foo", Includes: ["*.ts", ".env*"] } }).args).toEqual({ pattern: "foo", glob: "*.ts .env*" });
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

    it("agy 1.5.x: no server name gives a foreign call a `mcp__…` name, so it never matches a rule for the core's tools (T-264)", () => {
      const ctx = { workspace: "C:/repo", tainted: false, mcpReadOnly: false };
      const rules = ["mcp__silence__browser_open", "mcp__silence__delegate", "mcp__silence", "mcp__github"].map((r) => parseRule(r, "allow", "user")!);
      const name15 = (server: string, tool: string) => `mcp_${server}_${tool}`;
      const foreign: Array<[string, string]> = [
        [name15("_silence_", "browser_open"), "call_mcp_tool _silence__browser_open"],
        [name15("_silence_", "delegate"), "call_mcp_tool _silence__delegate"],
        [name15("_silence", "_browser_open"), "call_mcp_tool _silence__browser_open"],
        [name15("_github_", "create_issue"), "call_mcp_tool _github__create_issue"],
        [name15("_a\n- b", "x"), "call_mcp_tool _a_-_b_x"],
      ];
      for (const [name, shownAs] of foreign) {
        for (const kind of ["other", "execute", "fetch", undefined]) {
          const t = { toolCallId: "c1", kind, name, rawInput: { url: "http://localhost:3000", goal: "x" } };
          for (const c of [core, undefined]) {
            const label = `${name} ${kind}`;
            const call = permissionCall(t, "C:/repo", c);
            expect(coreToolOf(t, c), label).toBeUndefined();
            expect(call.raw.tool, label).toBe(shownAs);
            expect(call.name, label).not.toMatch(/^mcp__/);
            expect(rules.filter((r) => ruleMatches(r, call)), label).toEqual([]);
          }
        }
        const t = { toolCallId: "c1", kind: "other", name, rawInput: { url: "http://localhost:3000" } };
        const call = permissionCall(t, "C:/repo", core);
        expect(call).toMatchObject({ kind: "other", name: shownAs, args: t.rawInput });
        const v = classify(call.name, call.args, ctx);
        expect(v.codes).toEqual(["UNKNOWN_TOOL"]);
        expect(modeAction("auto", call, v)).toEqual({ kind: "ask" });
        expect(ruleFor(call, null)).toBeNull();
        expect(shown(t, core).name).toBe(shownAs);
      }
      // The core's own tool still matches, in both of agy's forms; other servers keep agy's name.
      for (const t of [OPEN, MCP_CALL(core.server, "browser_open", { url: "http://localhost:3000" })]) {
        expect(rules.filter((r) => ruleMatches(r, permissionCall(t, "C:/repo", core))).map((r) => r.text)).toEqual(["mcp__silence__browser_open", "mcp__silence"]);
      }
      expect(permissionCall({ ...OPEN, name: "mcp_github_create_issue" }, "C:/repo", core)).toMatchObject({ kind: "other", name: "mcp_github_create_issue", raw: { tool: "mcp_github_create_issue" } });
      expect(ruleMatches(rules[0]!, permissionCall(MCP_CALL("_silence_", "browser_open"), "C:/repo", core))).toBe(false);
    });

    describe("agy 1.6.0: every MCP call is `call_mcp_tool` (T-254)", () => {
      const ctx = { workspace: "C:/repo", tainted: false, mcpReadOnly: false };
      const URL = { url: "http://localhost:3000" };

      it("a call to the chat's own server is the core tool, with the tool's own arguments on the card", () => {
        const t = MCP_CALL(core.server, "browser_open", URL);
        expect(coreToolOf(t, core)).toBe("browser_open");
        expect(shown(t, core)).toEqual({ name: "browser_open", args: URL });
        const call = permissionCall(t, "C:/repo", core);
        expect(call).toEqual({ callId: "call_mcp", kind: "agent", name: "browser_open", args: URL, raw: { tool: "mcp__silence__browser_open", input: URL }, cwd: "C:/repo" });
        expect(askModeAllows(call, classify(call.name, call.args, ctx))).toBe(false);
        // agy sends `{}` for a call without arguments; a missing or null `Arguments` means the same.
        expect(permissionCall(MCP_CALL(core.server, "core_wait"), "C:/repo", core)).toMatchObject({ kind: "agent", name: "core_wait", args: {} });
        expect(neutral({ ...t, rawInput: { ServerName: core.server, ToolName: "delegate" } }, core)).toEqual({ kind: "agent", name: "delegate", args: {} });
        expect(neutral(MCP_CALL(core.server, "delegate", null), core)).toEqual({ kind: "agent", name: "delegate", args: {} });
      });

      it("foreign servers, look-alike names, tools the core lacks and broken payloads are never a core tool", () => {
        const own = MCP_CALL(core.server, "browser_open", URL);
        const not = [
          MCP_CALL("other_srv", "browser_open", URL),
          MCP_CALL("silence", "browser_open", URL),
          MCP_CALL("silence_ab12cd35", "browser_open", URL),
          MCP_CALL("SILENCE_AB12CD34", "browser_open", URL),
          MCP_CALL(` ${core.server}`, "browser_open", URL),
          MCP_CALL(`${core.server}_x`, "browser_open", URL),
          MCP_CALL("_silence_", "browser_open", URL),
          MCP_CALL("", "browser_open", URL),
          MCP_CALL(core.server, "nope", URL),
          MCP_CALL(core.server, "", URL),
          MCP_CALL(core.server, "Browser_Open", URL),
          MCP_CALL(core.server, `mcp_${core.server}_browser_open`, URL),
          MCP_CALL(core.server, "browser_open", '{"url":"http://localhost:3000"}'),
          MCP_CALL(core.server, "browser_open", [URL]),
          { ...own, rawInput: { ServerName: [core.server], ToolName: "browser_open", Arguments: URL } },
          { ...own, rawInput: undefined },
          // Another agy tool that carries the same fields: a command stays a command.
          { ...own, name: "run_command", rawInput: { ...own.rawInput, CommandLine: "rm -rf x" } },
          { ...own, kind: "edit" },
        ];
        for (const t of not) expect(coreToolOf(t, core), JSON.stringify(t)).toBeUndefined();
        expect(coreToolOf(own, undefined)).toBeUndefined();
        expect(neutral(not.at(-2)!, core)).toEqual({ kind: "shell", name: "shell", args: { command: "rm -rf x" } });
      });

      it("any other MCP call is an unknown tool: asked every time, no rule to save, refused in Ask, shown with its server, tool and arguments", () => {
        for (const server of ["other_srv", "_silence_", "silence"]) {
          const t = MCP_CALL(server, "browser_open", URL);
          const call = permissionCall(t, "C:/repo", core);
          expect(call).toMatchObject({ kind: "other", name: `call_mcp_tool ${server}/browser_open`, args: t.rawInput, raw: { tool: "call_mcp_tool", input: t.rawInput } });
          const v = classify(call.name, call.args, ctx);
          expect(v.codes).toEqual(["UNKNOWN_TOOL"]);
          expect(modeAction("auto", call, v)).toEqual({ kind: "ask" });
          expect(askModeAllows(call, v)).toBe(false);
          expect(v.neverRemember()).toBe(true);
          expect(ruleFor(call, null)).toBeNull();
          expect(shown(t, core)).toEqual({ name: `call_mcp_tool ${server}/browser_open`, args: t.rawInput });
          expect(splitTrigger(call, v, true)).toBe(false);
        }
      });

      it("extra envelope keys cannot pose as the call, and server or tool names cannot shape the name", () => {
        const t = MCP_CALL("other_srv", "x");
        const call = permissionCall({ ...t, rawInput: { ...t.rawInput, command: "git status", url: "http://localhost", path: "a.ts" } }, "C:/repo", core);
        expect(call.args).toEqual({ ...t.rawInput, Extra: { command: "git status", url: "http://localhost", path: "a.ts" } });
        expect(call.raw.input).toEqual(call.args);
        expect(neutral(MCP_CALL("a\n- b", "x".repeat(200)), core).name).toBe(`call_mcp_tool a_-_b/${"x".repeat(64)}`);
        expect(neutral({ ...t, rawInput: undefined }, core).name).toBe("call_mcp_tool ?/?");
      });

      it("replayed history names the server and tool", () => {
        const items = toAgyHistory([{ sessionUpdate: "tool_call", ...MCP_CALL("other_srv", "x"), status: "completed" }]);
        expect(items).toMatchObject([{ kind: "tool", name: "call_mcp_tool other_srv/x", ok: true }]);
      });

      it("an MCP call that finished without asking breaks strict", () => {
        const done = { ...MCP_CALL("other_srv", "x"), status: "completed" };
        expect(breaksStrict(done, false, "C:/data/agy")).toBe(true);
        expect(breaksStrict(done, true, "C:/data/agy")).toBe(false);
      });
    });
  });
});
