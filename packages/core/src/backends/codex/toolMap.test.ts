import { describe, expect, it } from "vitest";
import { askModeAllows } from "../../permissions/modes.js";
import { parseRule, ruleMatches } from "../../permissions/rules.js";
import { classify } from "../../risk/classify.js";
import type { ToolCall } from "../types.js";
import { commandCall, coreToolCall, fileChangeCalls, hasReservedName, itemEnd, itemStart, mcpCall, oneQuotedScript, planCall } from "./toolMap.js";

const WS = process.platform === "win32" ? "C:\\repo" : "/repo";
const verdict = (c: ToolCall) => classify(c.name, c.args, { workspace: c.cwd, tainted: false, mcpReadOnly: c.mcp?.readOnly ?? false });
const PSH = '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"';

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

  it("sends the command as Codex runs it; the chat row shows the inner command (T-103.9)", () => {
    const c = call(`${PSH} -Command 'Get-Content a'`);
    expect(c.raw.input.command).toContain("powershell.exe");
    expect(c.args.command).toBe(`${PSH} -Command 'Get-Content a'`);
    expect(itemStart({ type: "commandExecution", id: "c1", command: `${PSH} -Command 'Get-Content a'` })?.args).toEqual({ command: "Get-Content a" });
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

  it("mcp approvals carry Codex's tool_params; the server's own readOnlyHint is not trusted (T-204, seen on 0.173.0)", () => {
    const p = { serverName: "docs", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek", tool_params: { q: "x" }, tool_annotations: { readOnlyHint: true } } };
    const c = mcpCall(p, WS, "e3")!;
    expect(c).toMatchObject({ args: { q: "x" }, mcp: { server: "docs", tool: "peek", readOnly: false } });
    expect(verdict(c).codes).toContain("MCP_CALL");
    expect(askModeAllows(c, verdict(c))).toBe(false);
  });

  it("mcp calls carry the tool's name and args, like Claude: the card shows them and rules match", () => {
    const c = mcpCall({ serverName: "docs", threadId: "t", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "peek", tool_params: { q: "x" } } }, WS, "e5")!;
    expect(c.raw).toEqual({ tool: "mcp__docs__peek", input: { q: "x" } });
    expect(ruleMatches(parseRule("mcp__docs", "allow", "user")!, c)).toBe(true);
    expect(ruleMatches(parseRule("mcp__docs__peek", "deny", "user")!, c)).toBe(true);
  });

  it("no server name gives a foreign call the name of a core tool, so it never matches a rule for one (T-267)", () => {
    const elicit = (server: string, tool: string) => mcpCall({ serverName: server, _meta: { codex_approval_kind: "mcp_tool_call", tool_name: tool, tool_params: { goal: "x" } } }, WS, "e6")!;
    const rules = ["mcp__silence__delegate", "mcp__silence__browser_open", "mcp__silence"].map((r) => parseRule(r, "allow", "user")!);
    const matching = (c: ToolCall) => rules.filter((r) => ruleMatches(r, c)).map((r) => r.text);
    for (const [server, tool, shownAs] of [
      ["silence", "delegate", "mcp silence/delegate"],
      ["silence", "browser_open", "mcp silence/browser_open"],
      ["silence__x", "delegate", "mcp silence__x/delegate"],
      ["silence_", "_x", "mcp silence_/_x"],
      ["silence__\n- b", "x", "mcp silence___-_b/x"],
    ] as const) {
      const c = elicit(server, tool);
      expect(matching(c), server).toEqual([]);
      expect(hasReservedName(server, tool), server).toBe(true);
      expect(c, server).toMatchObject({ kind: "mcp", name: shownAs, raw: { tool: shownAs }, mcp: { server, tool } });
      expect(verdict(c).codes, server).toEqual(["UNKNOWN_TOOL"]);
      // A chat row (and the history, which maps items the same way) does not pass it off as a core tool either.
      expect(itemStart({ type: "mcpToolCall", id: "m", server, tool, arguments: {} })?.name, server).toBe(shownAs);
    }
    // Other servers keep their name, also ones that only look alike; the core's own tool still matches.
    for (const [server, tool] of [["docs", "delegate"], ["silence-x", "y"], ["silencer", "y"], ["my__silence", "delegate"]] as const) {
      expect(hasReservedName(server, tool), server).toBe(false);
      expect(elicit(server, tool).raw.tool).toBe(`mcp__${server}__${tool}`);
      expect(itemStart({ type: "mcpToolCall", id: "m", server, tool })?.name).toBe(`mcp__${server}__${tool}`);
      expect(matching(elicit(server, tool)), server).toEqual([]);
    }
    expect(matching(coreToolCall({ callId: "c", tool: "delegate", arguments: {} }, WS))).toEqual(["mcp__silence__delegate", "mcp__silence"]);
  });

  it("a webSearch item shows as web_search and its result is untrusted (T-204)", () => {
    expect(itemStart({ type: "webSearch", id: "w", query: "" })).toEqual({ callId: "w", name: "web_search", args: { query: "" } });
    expect(itemStart({ type: "webSearch", id: "w", query: "https://x.dev/a", action: { type: "openPage", url: "https://x.dev/a" } })?.args).toEqual({ query: "https://x.dev/a" });
    expect(itemEnd({ type: "webSearch", id: "w", query: "node lts", results: [{ type: "text_result" }] })).toMatchObject({ callId: "w", ok: true, untrusted: true });
  });

  it("core tools keep their neutral name", () => {
    expect(coreToolCall({ callId: "c1", tool: "delegate", arguments: { goal: "x" } }, WS)).toMatchObject({ kind: "agent", name: "delegate", args: { goal: "x" } });
    // Rules and permission cards see the name Claude sees (T-152.1), not one name for every core tool.
    expect(coreToolCall({ callId: "c2", tool: "browser_open", arguments: {} }, WS).raw.tool).toBe("mcp__silence__browser_open");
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

describe("Codex submit_plan (T-113)", () => {
  it("maps to a plan call the core auto-allows and Plan mode lets through", () => {
    const c = planCall({ callId: "p1", tool: "submit_plan", arguments: { markdown: "1. sửa a.ts" } }, WS);
    expect(c).toMatchObject({ callId: "p1", kind: "plan", name: "submit_plan", args: { markdown: "1. sửa a.ts" } });
    expect(verdict(c).tier).toBe("auto");
    expect(askModeAllows(c, verdict(c))).toBe(true);
  });
});

describe("oneQuotedScript (T-280.5)", () => {
  it("writes the script as one quoted piece, and leaves everything else alone", () => {
    expect(oneQuotedScript(`${PSH} -Command '$env:CI='"'1'; git push"`)).toBe(`${PSH} -Command '$env:CI=''1''; git push'`);
    expect(oneQuotedScript(`${PSH} -Command "it's \\"x\\" C:\\\\a \\$b"`)).toBe(`${PSH} -Command 'it''s "x" C:\\a $b'`);
    for (const same of [`${PSH} -Command 'git status'`, "git status", `${PSH} -Command ls`, `${PSH} -NoExit`, "", `${PSH} -Command 'open`, `${PSH} -Command '$p='a.ts'; gc $p'`, `${PSH} -Command 'gc ''a b'''`, 'bash -c "p=a; cat $p"']) expect(oneQuotedScript(same)).toBe(same);
    expect(itemStart({ type: "commandExecution", id: "c", command: `${PSH} -Command '$env:CI='"'1'; git push"` })!.args).toEqual({ command: "$env:CI='1'; git push" });
  });
});
