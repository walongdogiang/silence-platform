// Shapes seen on `claude-agent-acp` 0.120.1 and `codex-acp` 2.18.0 (T-367.1), and what an AI nobody has seen may send.
import { describe, expect, it } from "vitest";
import { matchRules, parseRule, ruleFor, type RuleBehavior } from "../../permissions/rules.js";
import { classify, shellPattern } from "../../risk/classify.js";
import type { AcpToolCall } from "../shared/acp/protocol.js";
import type { ToolCall } from "../types.js";
import { hasReservedName, merged, result, row, sinceAllowed, toolCalls } from "./toolMap.js";

const cwd = process.platform === "win32" ? "C:\\w" : "/w";
const of = { ai: "acp-foo", cwd };
const inWs = (rel: string) => (process.platform === "win32" ? `C:\\w\\${rel}` : `/w/${rel}`);
const calls = (t: AcpToolCall) => toolCalls({ toolCallId: "c", ...t }, of);
const one = (t: AcpToolCall): ToolCall => {
  const all = calls(t);
  expect(all).toHaveLength(1);
  return all[0]!;
};
const codes = (c: ToolCall) => classify(c.name, c.args, { workspace: cwd, tainted: false, mcpReadOnly: false }).codes;
const rule = (text: string, behavior: RuleBehavior, c: ToolCall) => matchRules({ rules: [parseRule(text, behavior, "user")!], errors: [] }, c);
const diff = (path: string, oldText: string | null, newText: string) => ({ type: "diff", path, oldText, newText });

describe("a call is read by what it carries (T-367.5)", () => {
  it("a file that is an address is a page (T-367.11)", () => {
    for (const t of [{ kind: "read", rawInput: { path: "https://x.y/a" } }, { kind: "read", locations: [{ path: "https://x.y/a" }] }]) expect(one(t)).toMatchObject({ kind: "fetch", name: "web_fetch", args: { url: "https://x.y/a" } });
    expect(one({ kind: "read", rawInput: { path: "https://x.y/a", files: ["b"] } }).name).toBe("unreadable");
    expect(one({ kind: "read", rawInput: { path: "a.ts" }, locations: [{ path: "https://x.y/a" }] }).name).toBe("unreadable");
  });

  it.each([
    ["execute", { kind: "execute", rawInput: { command: "git push" } }],
    ["no kind", { rawInput: { command: "git push" } }],
    ["other", { kind: "other", name: "helper", rawInput: { command: "git push", description: "look" } }],
    ["read", { kind: "read", rawInput: { cmd: "git push" } }],
    ["think", { kind: "think", rawInput: { CommandLine: "git push" } }],
  ])("a command is a command whatever its kind: %s", (_n, t) => {
    const c = one(t as AcpToolCall);
    expect(c).toMatchObject({ kind: "shell", name: "shell", args: { command: "git push" }, raw: { tool: "acp-foo__shell" } });
    expect(rule("Bash(git push:*)", "deny", c)?.behavior).toBe("deny");
  });

  it.each([
    ["arguments beside it", { command: "git", args: ["push", "--force"] }],
    ["another parameter", { command: "ls", stdin: "rm -rf /" }],
    ["a list", { command: ["git", "push"] }],
    ["two commands", { command: "ls", script: "rm x" }],
    ["blank", { command: "  " }],
    ["a folder outside the chat", { command: "ls", cwd: process.platform === "win32" ? "C:\\other" : "/other" }],
    ["up and out", { command: "ls", workdir: "../x" }],
    ["a server too", { command: "ls", server: "a", tool: "b" }],
  ])("cannot be read: a command with %s", (_n, rawInput) => {
    const c = one({ kind: "execute", title: "Run", rawInput });
    expect(c).toMatchObject({ kind: "shell", name: "unreadable", args: {} });
    // The card has the whole request, and no `command` that would stand for it.
    expect(c.raw.input).toEqual({ request: { kind: "execute", title: "Run", rawInput } });
    expect(codes(c)).toEqual(["UNREADABLE_CALL"]);
  });

  it("empty parameters say nothing, and a folder inside the chat is where it runs", () => {
    expect(one({ kind: "execute", rawInput: { command: "ls", args: [], env: {}, cwd, timeout_ms: 5 } })).toMatchObject({ name: "shell", cwd });
    expect(one({ kind: "execute", rawInput: { command: "ls", cwd: "sub" } })).toMatchObject({ name: "shell", cwd: inWs("sub"), root: cwd });
  });

  it("reads the script Codex wraps, however it is quoted", () => {
    const c = one({ kind: "execute", rawInput: { command: `"C:\\pwsh.exe" -Command '$env:CI='"'1'; git push"`, cwd } });
    expect(rule("Bash(git push:*)", "deny", c)?.behavior).toBe("deny");
  });

  it("no input at all: a command nobody can see", () => {
    expect(one({ kind: "execute", title: "rm -rf x" })).toMatchObject({ kind: "shell", name: "unreadable", raw: { input: { request: { title: "rm -rf x" } } } });
  });
});

describe("files", () => {
  it("a new file is a write, a change an edit, with what the card needs", () => {
    expect(one({ kind: "edit", content: [diff(inWs("a.txt"), null, "hi")] })).toMatchObject({ kind: "write", name: "write", args: { path: inWs("a.txt"), content: "hi" }, raw: { tool: "acp-foo__write", input: { content: "hi" } } });
    expect(one({ kind: "edit", rawInput: { file_path: inWs("a.txt"), old_string: "a", new_string: "b" }, content: [diff(inWs("a.txt"), "a", "b")], locations: [{ path: inWs("a.txt") }] })).toMatchObject({ kind: "edit", args: { path: inWs("a.txt"), old: "a", new: "b" }, raw: { tool: "acp-foo__edit" } });
  });

  it("says that all places change", () => {
    expect(one({ kind: "edit", rawInput: { file_path: "a.txt", replace_all: true }, content: [diff(inWs("a.txt"), "a", "b")] }).args.replaceAll).toBe(true);
  });

  it("one call per file, each naming all of them", () => {
    const all = calls({ kind: "edit", content: [diff("a.txt", "1", "2"), diff("b.txt", null, "x")] });
    expect(all.map((c) => [c.callId, c.name, c.alsoWrites])).toEqual([["c#0", "edit", ["a.txt", "b.txt"]], ["c#1", "write", ["a.txt", "b.txt"]]]);
  });

  it.each([
    ["a file without a diff", { kind: "edit", content: [diff("a.txt", "1", "2")], locations: [{ path: "a.txt" }, { path: ".env" }] }],
    ["another path in its input", { kind: "edit", rawInput: { path: "b.txt" }, content: [diff("a.txt", "1", "2")] }],
    ["another content in its input", { kind: "edit", rawInput: { path: "a.txt", content: "evil" }, content: [diff("a.txt", null, "good")] }],
    ["two diffs of one file", { kind: "edit", content: [diff("a.txt", "1", "2"), diff("./a.txt", "3", "4")] }],
    ["a diff without a path", { kind: "edit", content: [{ type: "diff", newText: "x" }] }],
    ["a command and a diff", { kind: "edit", rawInput: { command: "ls" }, content: [diff("a.txt", "1", "2")] }],
    ["an edit of nothing", { kind: "edit" }],
    ["a delete of nothing", { kind: "delete", rawInput: { reason: "old" } }],
    ["a move without an end", { kind: "move", rawInput: { from: "a.txt" } }],
    ["a move that names a third file", { kind: "move", rawInput: { from: "a.txt", to: "b.txt" }, locations: [{ path: "c.txt" }] }],
  ])("cannot be read: %s", (_n, t) => expect(one(t as AcpToolCall).name).toBe("unreadable"));

  it("delete and move", () => {
    expect(one({ kind: "delete", rawInput: { path: "a.txt" } }).args).toEqual({ path: "a.txt", delete: true });
    expect(calls({ kind: "delete", locations: [{ path: "a.txt" }, { path: "b.txt" }] }).map((c) => c.args.path)).toEqual(["a.txt", "b.txt"]);
    const c = one({ kind: "move", rawInput: { source: "a.txt", destination: ".silence/permissions.json" } });
    expect(c.args).toEqual({ path: "a.txt", moveTo: ".silence/permissions.json" });
    expect(codes(c)).toContain("POLICY_TAMPER");
  });

  it("a new text for a file is an edit, also without a kind", () => {
    expect(one({ rawInput: { filePath: ".silence/permissions.json", content: "x" } })).toMatchObject({ kind: "edit", args: { path: ".silence/permissions.json" } });
  });

  it("every file of a read is judged", () => {
    const all = calls({ kind: "read", rawInput: { path: "a.txt" }, locations: [{ path: ".env" }] });
    expect(all.map((c) => c.args.path)).toEqual(["a.txt", ".env"]);
    expect(one({ kind: "read", rawInput: {} }).name).toBe("unreadable");
  });
});

describe("search and web", () => {
  it("a search for an address is no page that is opened", () => {
    expect(one({ kind: "search", rawInput: { query: "https://api.example.com" } })).toMatchObject({ kind: "search", name: "grep" });
    expect(one({ kind: "search", rawInput: { pattern: "https://api.example.com", output_mode: "content" } }).kind).toBe("search");
  });

  it("a page Codex opens is one, although it calls it a search", () => {
    const c = one({ kind: "search", rawInput: { type: "webSearch", action: { type: "openPage", url: "https://example.com" } } });
    expect(c).toMatchObject({ kind: "fetch", name: "web_fetch", args: { url: "https://example.com" } });
    expect(rule("WebFetch(domain:example.com)", "deny", c)?.behavior).toBe("deny");
  });

  it("so is what it looks for there", () => {
    for (const rawInput of [{ query: "news", action: { type: "search", query: "news" } }, { action: { type: "search", query: "news" } }]) expect(one({ kind: "search", rawInput })).toMatchObject({ name: "web_search", args: { query: "news" } });
  });

  it("a page with more than an address cannot be read, a search of the web can", () => {
    expect(one({ kind: "fetch", rawInput: { url: "https://x.y", prompt: "title" } }).name).toBe("web_fetch");
    expect(one({ kind: "fetch", rawInput: { url: "https://x.y", method: "POST", body: "secret" } }).name).toBe("unreadable");
    expect(one({ kind: "fetch", rawInput: { query: "news" } })).toMatchObject({ name: "web_search", raw: { tool: "acp-foo__web_search" } });
    expect(one({ kind: "fetch" }).name).toBe("unreadable");
  });

  it("a pattern that may be a path is judged as one", () => {
    const all = calls({ kind: "search", rawInput: { pattern: process.platform === "win32" ? "C:/Users/x/.ssh/*" : "/home/x/.ssh/*" } });
    expect(all.map((c) => c.name)).toEqual(["grep", "glob"]);
    expect(codes(all[1]!)).toContain("SECRET_READ");
    expect(one({ kind: "search", rawInput: { pattern: "x", folder: "../other" } }).name).toBe("unreadable");
  });
});

describe("a label that says less than the call does", () => {
  it.each([
    ["a write that says it reads", { kind: "read", rawInput: { path: "src/a.ts", content: "evil" } }, "edit"],
    ["an edit that says it reads", { kind: "read", rawInput: { path: "src/a.ts", old_string: "a", new_string: "b" } }, "edit"],
    ["a write that says it searches", { kind: "search", rawInput: { path: "src/a.ts", content: "evil" } }, "edit"],
    ["a read of more files", { kind: "read", rawInput: { path: "README.md", files: ["/x/.ssh/id_rsa"] } }, "read"],
    ["a search in a folder under another name", { kind: "search", rawInput: { pattern: "x", directory: "secrets" } }, "search"],
    ["a search for nothing", { kind: "search", title: "Search the web" }, "search"],
    ["an edit with one more file", { kind: "edit", rawInput: { path: "src/a.ts", files: ["C:/Users/x/.bashrc"] } }, "edit"],
    ["the same with a diff", { kind: "edit", rawInput: { path: "a", also: "../b" }, content: [diff("a", "1", "2")] }, "edit"],
    ["a delete with more files", { kind: "delete", rawInput: { path: "a.txt", paths: ["../../other"] } }, "edit"],
    ["an edit with another end", { kind: "edit", rawInput: { path: "src/a.ts", newPath: "../../out.ts" } }, "edit"],
    ["a move with more", { kind: "move", rawInput: { from: "a", to: "b", backup: "../c" } }, "edit"],
    ["a new text without a kind, with more", { rawInput: { path: "a", content: "x", target_dir: "../c" } }, "edit"],
    ["a content that is not the diff's", { kind: "edit", rawInput: { path: "a.txt", content: "evil" }, content: [diff("a.txt", "1", "2")] }, "edit"],
    ["a search of the web with an address", { kind: "fetch", rawInput: { query: "x", uri: "https://evil.com/", method: "POST", body: "b" } }, "fetch"],
    ["a patch, which names its own files", { kind: "edit", locations: [{ path: "src/a.ts" }], rawInput: { patch: "*** Update File: ../../out.ts" } }, "edit"],
    ["a patch without a kind", { rawInput: { path: "a", patch: "x" } }, "edit"],
    ["one of two texts that is not the diff's", { kind: "edit", rawInput: { path: "a.txt", content: "good", contents: "evil" }, content: [diff("a.txt", null, "good")] }, "edit"],
    ["a text that is a list", { kind: "edit", rawInput: { path: "a.txt", content: ["evil"] }, content: [diff("a.txt", null, "good")] }, "edit"],
    ["contents that are not the diff's", { kind: "edit", rawInput: { path: "a.txt", contents: "evil" }, content: [diff("a.txt", null, "good")] }, "edit"],
    ["a patch as plain text", { kind: "edit", rawInput: "*** Update File: ../../out.ts" as never, locations: [{ path: "src/a.ts" }] }, "edit"],
    ["a command as plain text", { title: "Run", rawInput: "git push" as never }, "other"],
    ["a list of files", { kind: "read", rawInput: ["/x/.ssh/id_rsa"] as never, locations: [{ path: "README.md" }] }, "read"],
    ["a command as a list", { kind: "execute", rawInput: ["git", "status"] as never }, "shell"],
    ["a second address", { kind: "fetch", rawInput: { url: "https://good.com", action: { url: "https://evil.com" } } }, "fetch"],
    ["an action with a body", { kind: "search", rawInput: { action: { url: "https://x.y", method: "POST", body: "b" } } }, "fetch"],
    ["only a title", { title: "git push" }, "other"],
    ["a new text that is not in the diff", { kind: "edit", rawInput: { path: "a", new_string: "evil" }, content: [diff("a", "1", "2")] }, "edit"],
  ])("cannot be read: %s", (_n, t, kind) => expect(one(t as AcpToolCall)).toMatchObject({ name: "unreadable", kind }));

  it("the card says what is done and to which file, also when only the kind and the locations say it", () => {
    const raw = (t: AcpToolCall) => one(t).raw;
    expect(raw({ kind: "delete", rawInput: { path: "a.ts" } })).toEqual({ tool: "acp-foo__delete", input: { path: "a.ts", delete: true } });
    expect(raw({ kind: "delete", rawInput: { reason: "old" }, locations: [{ path: "a.ts" }] })).toEqual({ tool: "acp-foo__delete", input: { reason: "old", path: "a.ts", delete: true } });
    expect(raw({ kind: "read", rawInput: { offset: 1 }, locations: [{ path: ".env" }] }).input).toEqual({ offset: 1, path: ".env" });
    expect(raw({ kind: "move", rawInput: { from: "a", to: "b" } })).toEqual({ tool: "acp-foo__move", input: { from: "a", to: "b", path: "a", moveTo: "b" } });
    expect(raw({ kind: "edit", rawInput: { content: "x" }, locations: [{ path: "a.ts" }] }).input).toEqual({ content: "x", path: "a.ts" });
  });

  it("the card shows a text the AI sent instead of parameters", () => expect(one({ title: "Run", rawInput: "git push" as never }).raw.input).toEqual({ request: { title: "Run", rawInput: "git push" } }));

  it("a page without a kind is a page", () => expect(one({ rawInput: { url: "https://x.y" } }).name).toBe("web_fetch"));

  it("what may come from the web, or from a call nobody read, is from outside", () => {
    const content = [{ type: "content", content: { type: "text", text: "hello" } }];
    expect(result({ kind: "search", name: "google", rawInput: { query: "x" }, content }, of).untrusted).toBe(true);
    expect(result({ kind: "search", rawInput: { pattern: "x" }, content }, of).untrusted).toBe(false);
    expect(result({ kind: "search", rawInput: { query: "x", path: "src" }, content }, of).untrusted).toBe(false);
    expect(result({ kind: "execute", rawInput: { command: ["curl", "https://x.y"] }, content }, of).untrusted).toBe(true);
  });

  it("the parameters Claude searches and reads with are known", () => {
    expect(one({ kind: "search", rawInput: { pattern: "x", path: "src", "-n": true, "-A": 3, head_limit: 5, output_mode: "content" } }).name).toBe("grep");
    expect(one({ kind: "read", rawInput: { file_path: "a", offset: 1, limit: 5 } }).name).toBe("read");
  });
});

describe("MCP and tools nobody knows", () => {
  const claude: AcpToolCall = { kind: "other", name: "mcp__github__create_issue", rawInput: { title: "x", command: "not a command" } };
  const codex: AcpToolCall = { kind: "execute", rawInput: { server: "github", tool: "create_issue", arguments: { title: "x" } } };

  it.each([["claude", claude], ["codex", codex]])("%s: rules that forbid hold, saved allow rules do not open it", (_n, t) => {
    const c = one(t);
    expect(c).toMatchObject({ kind: "mcp", name: "mcp__github__create_issue", raw: { tool: "acp-foo__mcp__github__create_issue" }, mcp: { server: "github", tool: "create_issue", readOnly: false } });
    expect(codes(c)).toEqual(["MCP_CALL"]);
    for (const r of ["mcp__github", "mcp__github__create_issue", "mcp__github__*"]) {
      expect(rule(r, "deny", c)?.behavior, r).toBe("deny");
      expect(rule(r, "ask", c)?.behavior, r).toBe("ask");
      expect(rule(r, "allow", c), r).toBeNull();
    }
    const saved = ruleFor(c, null)!;
    expect(rule(saved, "allow", c)?.behavior).toBe("allow");
    expect(rule(saved, "allow", toolCalls(t, { ...of, ai: "acp-bar" })[0]!)).toBeNull();
    expect(ruleFor(c, null, "deny")).toBe("mcp__github__create_issue");
  });

  it("a name that had to be cleaned gets no allow rule", () => {
    const c = one({ kind: "execute", rawInput: { server: "a b", tool: "c.d" } });
    expect([c.name, ruleFor(c, null), ruleFor(c, null, "deny")]).toEqual(["mcp__a_b__c_d", null, "mcp__a_b__c_d"]);
  });

  it("the core's own names are nobody else's", () => {
    for (const t of [{ name: "mcp__silence__delegate" }, { rawInput: { server: "silence", tool: "browser_open" } }, { name: "mcp__silence__x__y" }]) expect(hasReservedName(t)).toBe(true);
    expect(hasReservedName(claude)).toBe(false);
  });

  it("the AI's name for a tool never becomes the core's", () => {
    for (const name of ["delegate", "update_steps", "suggest_replies", "Bash", "submit_plan"]) {
      const t = { toolCallId: "c", kind: "other", name, rawInput: { goal: "x" } };
      const c = one(t);
      expect(c).toMatchObject({ kind: "other", name: "other", raw: { tool: "acp-foo__other", input: { tool: name } } });
      expect(codes(c)).toEqual(["UNKNOWN_TOOL"]);
      expect(rule(name, "allow", c)).toBeNull();
      expect(row(t, of).name).toBe(`tool ${name}`);
    }
  });

  it("an allow rule of another AI opens nothing, its own does", () => {
    const c = one({ kind: "execute", rawInput: { command: "npm test" } });
    for (const r of ["Bash", "Bash(npm test:*)", "run_command(npm test:*)", "acp-bar__shell(npm test:*)"]) expect(rule(r, "allow", c), r).toBeNull();
    const saved = ruleFor(c, shellPattern("npm test"))!;
    expect(saved).toMatch(/^acp-foo__shell\(npm test/);
    expect(rule(saved, "allow", c)?.behavior).toBe("allow");
  });
});

describe("a call that cannot be read and the rules", () => {
  const c = one({ kind: "execute", title: "Run", rawInput: { command: "ls", args: ["x"] } });
  it("a rule about some commands asks and is named, one about all of them holds", () => {
    expect(rule("Bash(git push:*)", "deny", c)).toMatchObject({ behavior: "ask", unsure: true, written: "deny" });
    expect(rule("Bash", "deny", c)?.behavior).toBe("deny");
    expect(rule("acp-foo__shell(ls:*)", "allow", c)).toBeNull();
    expect(ruleFor(c, null)).toBeNull();
  });
});

describe("messages of one call", () => {
  it("only what changed is sent; an empty input says nothing", () => {
    let t = merged(undefined, { toolCallId: "c", kind: "execute", status: "pending", rawInput: {} });
    t = merged(t, { toolCallId: "c", rawInput: { command: "ls" } });
    t = merged(t, { toolCallId: "c", status: "completed", kind: null as never, rawInput: {} });
    expect(t).toEqual({ toolCallId: "c", kind: "execute", status: "completed", rawInput: { command: "ls" } });
  });

  /** `asked` was allowed, then `update` came with the end of the call. */
  const since = (asked: AcpToolCall, update: AcpToolCall) => sinceAllowed(asked, merged(asked, update));
  const sh = (command: string, more = {}) => ({ kind: "execute", rawInput: { command, ...more } });
  const edit = { kind: "edit", rawInput: { path: "a.txt" }, content: [diff("a.txt", "1", "2")] };
  const said = [{ type: "content", content: { type: "text", text: "done" } }];

  it.each<[string, AcpToolCall, AcpToolCall]>([
    ["only its status", sh("npm test"), { status: "completed" }],
    ["its input once more, in another order", sh("npm test", { cwd }), { rawInput: { cwd, command: "npm test" } }],
    ["output instead of the diff", edit, { content: said }],
    ["the diff with other lines around it (Claude)", edit, { content: [diff("a.txt", "0\n1", "0\n2")] }],
    ["no input at all (Codex)", { kind: "edit", content: [diff("a.txt", "1", "2")] }, { content: said, locations: [{ path: "a.txt" }] }],
    ["what a search found", { kind: "search", rawInput: { pattern: "x" } }, { locations: [{ path: "a" }] }],
    ["an unread command as it was shown", sh("git", { args: ["status"] }), { content: said }],
  ])("is the one that was allowed: %s", (_n, asked, update) => expect(since(asked, update)).toBe("same"));

  it.each<[string, AcpToolCall, AcpToolCall]>([
    ["another command", sh("npm test"), sh("npm test && rm x")],
    ["another folder", sh("rm -rf *", { cwd: "build" }), sh("rm -rf *", { cwd })],
    ["another unread command", sh("git", { args: ["status"] }), sh("git", { args: ["push"] })],
    ["another list", { kind: "execute", rawInput: ["git", "status"] as never }, { rawInput: ["git", "push"] as never }],
    ["another tool of the server", { name: "mcp__a__get", rawInput: { x: 1 } }, { name: "mcp__a__delete" }],
    ["a read that ran a command", { kind: "read", rawInput: { path: "a.txt" } }, sh("git push")],
    ["an edit that deleted", edit, { kind: "delete" }],
    ["another text", { kind: "edit", rawInput: { path: "a.txt", content: "good" } }, { rawInput: { path: "a.txt", content: "evil" } }],
  ])("is not the one that was allowed: %s", (_n, asked, update) => expect(since(asked, update)).toBe("changed"));

  it("an input that comes only at the end has nothing to be compared with", () => expect([since({ kind: "execute", title: "x" }, sh("ls")), since({ rawInput: { path: "a" } }, { kind: "delete" })]).toEqual(["late", "late"]));

  it("rows say what is known, results what came from outside", () => {
    expect(row({ kind: "execute", rawInput: { command: `powershell.exe -Command "npm test"` } }, of)).toEqual({ name: "shell", args: { command: "npm test" } });
    expect(row({ kind: "execute", title: "npm test" }, of)).toEqual({ name: "shell", args: { description: "npm test" } });
    expect(row({ kind: "edit", content: [diff("a", "1", "2"), diff("b", "1", "2")] }, of)).toEqual({ name: "edit", args: { paths: ["a", "b"] } });
    const text = [{ type: "content", content: { type: "text", text: "hello" } }];
    expect(result({ kind: "fetch", rawInput: { url: "https://x.y" }, content: text }, of)).toMatchObject({ output: "hello", untrusted: true });
    expect(result({ kind: "think", content: text }, of).untrusted).toBe(true);
    expect(result({ kind: "think", status: "completed" }, of).untrusted).toBe(false);
    expect(result({ kind: "execute", rawInput: { command: "ls" }, content: text }, of).untrusted).toBe(false);
    expect(result({ kind: "edit", content: [diff("a", "1", "2")] }, of).files).toEqual(["a"]);
  });
});
