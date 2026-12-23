// Ask / deny rules written with Claude's tool names hold for agy and Codex too; allow rules do not (T-294).
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { permissionCall } from "../backends/agy/toolMap.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import { commandCall, coreToolCall, fileChangeCalls, mcpCall } from "../backends/codex/toolMap.js";
import type { Backend, BackendHooks, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { shellPattern } from "../risk/classify.js";
import { parseRule, ruleFor, ruleMatches, type RuleBehavior } from "./rules.js";

const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
const WS = tmp("rules-ws-");
const at = (ws: string, rel: string) => path.join(ws, ...rel.split("/"));

/** The same work as each CLI asks for it, built by the adapters themselves. */
function clis(ws: string) {
  const agy = (kind: string, name: string, rawInput: Record<string, unknown>) => permissionCall({ toolCallId: "a", kind, name, rawInput }, ws);
  const codexFile = (type: "add" | "delete" | "update", rel: string, to?: string) => fileChangeCalls("c", [{ path: at(ws, rel), kind: { type, ...(to ? { move_path: at(ws, to) } : {}) }, diff: "" }], ws)[0]!;
  const claude = (toolName: string, input: Record<string, unknown>) => toToolCall({ toolName, input, toolUseId: "t", cwd: ws });
  return {
    claude,
    agy: {
      write: (rel: string, content = "x") => agy("edit", "write_file", { Path: at(ws, rel), Content: content }),
      edit: (rel: string) => agy("edit", "edit_file", { Path: at(ws, rel), Target: "a", Replacement: "b" }),
      remove: (rel: string) => agy("delete", "delete_file", { Path: at(ws, rel) }),
      move: (rel: string, to: string) => agy("move", "move_file", { Path: at(ws, rel), Destination: at(ws, to) }),
      read: (rel: string) => agy("read", "read_file", { Path: at(ws, rel) }),
      search: (rel: string) => agy("search", "grep_search", { Query: "x", Path: at(ws, rel) }),
      sh: (command: string) => agy("execute", "run_command", { CommandLine: command }),
      fetch: (url: string) => agy("fetch", "read_url", { Url: url }),
      raw: agy,
    },
    codex: {
      write: (rel: string) => codexFile("add", rel),
      edit: (rel: string) => codexFile("update", rel),
      remove: (rel: string) => codexFile("delete", rel),
      move: (rel: string, to: string) => codexFile("update", rel, to),
      sh: (command: string) => commandCall({ itemId: "c", command }, ws),
      /** As Codex sends it on Windows. */
      pwsh: (command: string) => commandCall({ itemId: "c", command: `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command '${command}'` }, ws),
    },
  };
}
const { claude, agy, codex } = clis(WS);
const hit = (rule: string, c: ToolCall, behavior: RuleBehavior = "deny") => ruleMatches(parseRule(rule, behavior, "user")!, c);
const patternOf = (c: ToolCall) => (c.kind === "shell" ? shellPattern(String(c.args.command)) : null);

/** Every call agy and Codex can make that a rule in Claude's names is about. */
const FOREIGN: Record<string, ToolCall> = {
  "agy write": agy.write("src/a.ts"),
  "agy edit": agy.edit("src/a.ts"),
  "agy delete": agy.remove("src/a.ts"),
  "agy move": agy.move("src/a.ts", "src/b.ts"),
  "agy read": agy.read("src/a.ts"),
  "agy search": agy.search("src/a.ts"),
  "agy command": agy.sh("npm test"),
  "agy fetch": agy.fetch("https://example.com/a"),
  "codex add": codex.write("src/a.ts"),
  "codex update": codex.edit("src/a.ts"),
  "codex delete": codex.remove("src/a.ts"),
  "codex move": codex.move("src/a.ts", "src/b.ts"),
  "codex command": codex.sh("npm test"),
  "codex pwsh": codex.pwsh("npm test"),
};
const CLAUDE_RULES = ["Edit", "Write", "Read", "Glob", "Grep", "Bash", "PowerShell", "WebFetch", "Edit(**)", "Edit(src/**)", "Write(**)", "Read(**)", "Read(src/**)", "Bash(npm test:*)", "Bash(npm test)", "Bash(*)", "PowerShell(npm:*)", "WebFetch(domain:example.com)"];

describe("ask / deny in Claude's tool names (T-294)", () => {
  it.each([
    // Any file change is an `Edit`, as for Claude.
    ["Edit", [agy.write("a.txt"), agy.edit("a.txt"), agy.remove("a.txt"), agy.move("a.txt", "b.txt"), codex.write("a.txt"), codex.edit("a.txt"), codex.remove("a.txt"), codex.move("a.txt", "b.txt")], [agy.read("a.txt"), agy.sh("npm test"), codex.sh("npm test")]],
    ["Edit(./edit.txt)", [agy.write("edit.txt"), agy.edit("edit.txt"), agy.remove("edit.txt"), codex.write("edit.txt"), codex.edit("edit.txt"), codex.remove("edit.txt")], [agy.write("other.txt"), agy.edit("sub/edit.txt"), agy.read("edit.txt"), codex.edit("other.txt"), codex.write("sub/edit.txt")]],
    ["Edit(src/**)", [agy.edit("src/x/a.ts"), codex.edit("src/x/a.ts"), codex.write("src/a.ts")], [agy.edit("srcx/a.ts"), codex.edit("lib/a.ts")]],
    // A new or whole file is a `Write`; a change inside a file is not, as for Claude.
    ["Write", [agy.write("a.txt"), agy.write("a.txt", ""), agy.raw("edit", "write_file", { path: at(WS, "a.txt"), content: "" }), agy.move("a.txt", "b.txt"), codex.write("a.txt"), codex.move("a.txt", "b.txt")], [agy.edit("a.txt"), agy.remove("a.txt"), agy.read("a.txt"), codex.edit("a.txt"), codex.remove("a.txt")]],
    ["Write(cfg/**)", [agy.write("cfg/a.json"), codex.write("cfg/a.json")], [agy.write("a.json"), codex.write("a.json")]],
    ["Read", [agy.read("a.txt"), agy.search("src")], [agy.write("a.txt"), agy.edit("a.txt"), codex.edit("a.txt")]],
    ["Read(./.env)", [agy.read(".env")], [agy.read("a.txt"), agy.write(".env")]],
    ["Read(./**/node_modules/**)", [agy.read("packages/core/node_modules/x/index.js"), agy.search("node_modules/x")], [agy.read("packages/core/src/a.ts")]],
    ["Grep", [agy.search("src")], [agy.read("src/a.ts")]],
    ["Glob", [agy.search("src")], [agy.read("src/a.ts")]],
    ["Bash", [agy.sh("npm test"), codex.sh("npm test"), codex.pwsh("npm test")], [agy.write("a.txt"), codex.edit("a.txt")]],
    ["PowerShell", [agy.sh("npm test"), codex.sh("npm test")], [agy.read("a.txt")]],
    ["Bash(git push:*)", [agy.sh("git push origin x"), agy.sh("git status && git push origin x"), agy.sh("timeout 5 git push"), codex.sh("git status; git push"), codex.pwsh("git status; git push origin x"), codex.sh("bash -lc 'git push'")], [agy.sh("git status"), codex.sh("git pull"), codex.pwsh("npm test")]],
    ["WebFetch", [agy.fetch("https://example.com/a")], [agy.read("a.txt")]],
    ["WebFetch(domain:example.com)", [agy.fetch("https://example.com/a"), agy.fetch("https://docs.example.com")], [agy.fetch("https://example.org")]],
  ] as const)("%s", (rule, stopped, free) => {
    for (const b of ["deny", "ask"] as const) {
      for (const c of stopped) expect(hit(rule, c, b), `${b} ${rule} ← ${c.raw.tool} ${JSON.stringify(c.args)}`).toBe(true);
      for (const c of free) expect(hit(rule, c, b), `${b} ${rule} ← ${c.raw.tool} ${JSON.stringify(c.args)}`).toBe(false);
    }
  });

  it("a move counts for the file it leaves and the one it lands on", () => {
    for (const cli of [agy, codex]) {
      expect(hit("Edit(./keep.txt)", cli.move("keep.txt", "a.txt"))).toBe(true);
      expect(hit("Edit(./keep.txt)", cli.move("a.txt", "keep.txt"))).toBe(true);
      expect(hit("Write(./keep.txt)", cli.move("a.txt", "keep.txt"))).toBe(true);
      expect(hit("Edit(./keep.txt)", cli.move("a.txt", "b.txt"))).toBe(false);
    }
  });

  it("a call that does not say which file, command or page it is about could be the forbidden one: ask / deny match, allow does not", () => {
    const u = { Unknown: "x" }; // a CLI that renames its arguments
    for (const [rule, own, c] of [
      ["Edit(./keep.txt)", "edit_file(keep.txt)", agy.raw("edit", "edit_file", u)],
      ["Edit(./keep.txt)", "move_file(**)", agy.raw("move", "move_file", { Path: at(WS, "a.txt"), ...u })],
      ["Read(./keep.txt)", "read_file(**)", agy.raw("read", "read_file", u)],
      ["Bash(git push:*)", "run_command(git push:*)", agy.raw("execute", "run_command", u)],
      ["Bash(git push:*)", "commandExecution(git push:*)", commandCall({ itemId: "c", command: null }, WS)],
      ["WebFetch(domain:example.com)", "read_url(domain:example.com)", agy.raw("fetch", "read_url", u)],
    ] as const) {
      for (const b of ["ask", "deny"] as const) expect(hit(rule, c, b), `${b} ${rule}`).toBe(true);
      expect(hit(own, c, "allow"), own).toBe(false);
    }
    // A search without a path looks through the whole folder: that is no unknown file.
    expect(hit("Read(./keep.txt)", agy.raw("search", "grep_search", { Query: "x" }))).toBe(false);
    expect(hit("Read(./keep.txt)", claude("Grep", { pattern: "x" }))).toBe(false);
  });

  it.runIf(process.platform === "win32")("agy's `/C:/x` is `C:/x`", () => {
    const uri = `/${at(WS, "edit.txt").replace(/\\/g, "/")}`;
    const c = agy.raw("edit", "write_file", { Path: uri, Content: "x" });
    expect(hit("Edit(./edit.txt)", c)).toBe(true);
    expect(hit("Edit(./other.txt)", c)).toBe(false);
    expect(ruleFor(c, null, "deny")).toBe("Edit(./edit.txt)");
  });

  it("Claude's own calls: `Monitor` runs a command, the rest is as before", () => {
    expect(hit("Bash(git push:*)", claude("Monitor", { command: "git push origin x" }))).toBe(true);
    expect(hit("Bash(git push:*)", claude("Monitor", { command: "git push origin x" }), "allow")).toBe(false);
    // A rule for one search tool does not stop the other one.
    expect(hit("Grep", claude("Glob", { pattern: "*" }))).toBe(false);
    expect(hit("Glob", claude("Grep", { pattern: "x" }))).toBe(false);
    expect(hit("Write", claude("Edit", { file_path: "a.txt", old_string: "a", new_string: "b" }))).toBe(false);
    expect(hit("WebSearch(domain:example.com)", claude("WebSearch", { query: "x" }))).toBe(false);
    expect(hit("WebFetch", claude("WebSearch", { query: "x" }))).toBe(false);
  });
});

describe("what stays as it was (T-294)", () => {
  it("an allow rule in Claude's names never covers a call of agy or Codex", () => {
    for (const rule of CLAUDE_RULES) for (const [name, c] of Object.entries(FOREIGN)) expect(hit(rule, c, "allow"), `${rule} ← ${name}`).toBe(false);
  });

  it("a rule in a CLI's own names still works, for that CLI only", () => {
    for (const b of ["allow", "ask", "deny"] as const) {
      expect(hit("write_file", agy.write("a.txt"), b)).toBe(true);
      expect(hit("write_file(src/**)", agy.write("src/a.ts"), b)).toBe(true);
      expect(hit("write_file(src/**)", agy.write("lib/a.ts"), b)).toBe(false);
      expect(hit("run_command(npm test:*)", agy.sh("npm test"), b)).toBe(true);
      expect(hit("fileChange(src/**)", codex.edit("src/a.ts"), b)).toBe(true);
      expect(hit("commandExecution(npm test:*)", codex.pwsh("npm test"), b)).toBe(true);
      expect(hit("write_file", agy.edit("a.txt"), b)).toBe(false);
      expect(hit("write_file", codex.write("a.txt"), b)).toBe(false);
      expect(hit("fileChange", claude("Write", { file_path: "a.txt", content: "x" }), b)).toBe(false);
    }
  });

  it("an allow rule for a folder does not cover a move out of it", () => {
    expect(hit("fileChange(src/**)", codex.move("src/a.ts", "src/b.ts"), "allow")).toBe(true);
    expect(hit("fileChange(src/**)", codex.move("src/a.ts", "package.json"), "allow")).toBe(false);
    expect(hit("move_file(src/**)", agy.move("src/a.ts", "package.json"), "allow")).toBe(false);
  });

  it("`mcp__…` rules and the core's own tools match by their exact name only", () => {
    const mcp = mcpCall({ serverName: "github", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "create_issue" } }, WS, "m")!;
    const delegate = coreToolCall({ callId: "d", tool: "delegate", arguments: {} }, WS);
    for (const b of ["allow", "ask", "deny"] as const) {
      expect(hit("mcp__github", mcp, b)).toBe(true);
      expect(hit("mcp__github__create_issue", mcp, b)).toBe(true);
      expect(hit("mcp__gitlab", mcp, b)).toBe(false);
      expect(hit("mcp__silence__delegate", delegate, b)).toBe(true);
      for (const rule of CLAUDE_RULES) for (const c of [mcp, delegate]) expect(hit(rule, c, b), rule).toBe(false);
    }
  });
});

describe("the rule a card saves (T-294)", () => {
  it("Always deny saves Claude's name: it stops the same call again, on every CLI", () => {
    for (const [name, c] of Object.entries(FOREIGN)) {
      const rule = ruleFor(c, patternOf(c), "deny");
      if (name === "agy search") expect(rule, name).toBeNull(); // a folder: no exact rule
      else expect(hit(rule!, c), `${name}: ${rule}`).toBe(true);
    }
    expect(ruleFor(codex.edit("src/a.ts"), null, "deny")).toBe("Edit(./src/a.ts)");
    expect(ruleFor(agy.sh("npm install x"), "npm install *", "deny")).toBe("Bash(npm install:*)");
    expect(ruleFor(agy.fetch("https://example.com/a"), null, "deny")).toBe("WebFetch(domain:example.com)");
    expect(ruleFor(claude("PowerShell", { command: "npm test" }), "npm test *", "deny")).toBe("PowerShell(npm test:*)");
    expect(ruleFor(claude("Monitor", { command: "npm test" }), "npm test *", "deny")).toBe("Bash(npm test:*)");
  });

  it("Always allow is offered only where the saved rule covers the call: commands, not files", () => {
    for (const [name, c] of Object.entries(FOREIGN)) {
      const rule = ruleFor(c, patternOf(c));
      if (c.kind === "shell") expect(hit(rule!, c, "allow"), `${name}: ${rule}`).toBe(true);
      else expect(rule, name).toBeNull();
    }
    expect(ruleFor(agy.sh("npm test"), "npm test *")).toBe("run_command(npm test:*)");
    expect(ruleFor(codex.sh("npm test"), "npm test *")).toBe("commandExecution(npm test:*)");
  });
});

describe("in a chat (T-294)", () => {
  async function chat(permission: string, rules = "") {
    const home = tmp("rules-home-");
    const ws = tmp("rules-chat-");
    writeFileSync(path.join(home, "permissions.yaml"), rules);
    let hooks!: BackendHooks;
    const fake: Backend = {
      info: { id: "fake", version: "0", capabilities: {} as never },
      start: async (_o, h) => ((hooks = h), { send: async () => {}, interrupt: async () => {}, close: async () => {} }),
    };
    const core = createCoreWithSessions({ host: "test", dataDir: tmp("rules-data-"), home, sessions: { backends: { claude: fake }, listExternal: async () => [], snapshot: async () => null } });
    const [a, b] = memoryPair();
    core.server.attach(a);
    const client = new RpcClient(b);
    let answer = "deny";
    const cards: Array<{ risk: { allow_rule?: string; deny_rule?: string } }> = [];
    client.onNotification((m, p) => {
      const { session_id, event } = p as { session_id: string; event: { type: string; request_id: string } };
      if (m !== "session.event" || event.type !== "permission") return;
      cards.push(event as never);
      void client.call("session.permission", { session_id, request_id: event.request_id, decision: answer });
    });
    await client.call("session.create", { workspace: ws, permission });
    return { ...clis(ws), ws, cards, decide: (c: ToolCall) => hooks.decide(c), answerWith: (a: string) => (answer = a), saved: path.join(ws, ".claude", "settings.local.json") };
  }

  it.each(["auto", "bypass"])("deny refuses without a card in %s, other files and commands go on", async (mode) => {
    const t = await chat(mode, "deny: ['Edit(./keep.txt)', 'Read(./private/**)', 'Bash(npm test:*)']\n");
    for (const c of [t.agy.write("keep.txt"), t.agy.edit("keep.txt"), t.agy.move("a.txt", "keep.txt"), t.agy.read("private/a.txt"), t.agy.sh("git status && npm test"), t.codex.edit("keep.txt"), t.codex.remove("keep.txt"), t.codex.pwsh("git status; npm test")]) {
      await expect(t.decide(c), `${c.raw.tool} ${JSON.stringify(c.args)}`).resolves.toMatchObject({ action: "deny", reason: expect.stringContaining("denied by the user's rule") });
    }
    for (const c of [t.agy.write("a.txt"), t.agy.read("a.txt"), t.agy.sh("git status"), t.codex.edit("a.txt"), t.codex.pwsh("git status")]) await expect(t.decide(c)).resolves.toEqual({ action: "allow" });
    expect(t.cards).toEqual([]);
  });

  it("ask shows a card where Auto would run the call", async () => {
    const t = await chat("auto", "ask: [Edit, 'Bash(git status)']\n");
    for (const c of [t.agy.write("a.txt"), t.codex.edit("a.txt"), t.agy.sh("git status"), t.codex.pwsh("git status")]) await expect(t.decide(c)).resolves.toMatchObject({ action: "deny" });
    expect(t.cards).toHaveLength(4);
  });

  it("an allow rule for Claude does not run a call of agy or Codex", async () => {
    const t = await chat("manual", "allow: [Edit, Bash, 'Edit(**)', 'Bash(npm install:*)']\n");
    for (const c of [t.agy.write("a.txt"), t.codex.edit("a.txt"), t.agy.sh("npm install x"), t.codex.sh("npm install x")]) await expect(t.decide(c)).resolves.toMatchObject({ action: "deny" });
    expect(t.cards).toHaveLength(4);
    await expect(t.decide(t.claude("Bash", { command: "npm install x" }))).resolves.toEqual({ action: "allow" });
  });

  it("Always deny on a card of one CLI stops all of them, a whole line included", async () => {
    const t = await chat("manual");
    t.answerWith("deny_always");
    for (const [c, others] of [
      [t.codex.edit("a.txt"), [t.agy.write("a.txt"), t.claude("Write", { file_path: "a.txt", content: "x" })]],
      [t.agy.sh("npm install x"), [t.codex.pwsh("npm install y"), t.claude("Bash", { command: "npm install z" })]],
      [t.codex.sh("mkdir x | npm publish"), [t.agy.sh("mkdir x | npm publish"), t.claude("Bash", { command: "mkdir x | npm publish" })]],
    ] as const) {
      await expect(t.decide(c)).resolves.toMatchObject({ action: "deny" });
      for (const o of [c, ...others]) await expect(t.decide(o)).resolves.toMatchObject({ action: "deny", reason: expect.stringContaining("denied by the user's rule") });
    }
    expect(t.cards).toHaveLength(3);
    expect(JSON.parse(readFileSync(t.saved, "utf8"))).toEqual({ permissions: { deny: ["Edit(./a.txt)", "Bash(npm install:*)", "Bash(mkdir x | npm publish)"] } });
  });

  it("a file card of agy or Codex has no Always allow, and answering it anyway saves nothing", async () => {
    const t = await chat("manual");
    t.answerWith("allow_always");
    for (const c of [t.agy.write("src/a.ts"), t.codex.edit("src/a.ts")]) await expect(t.decide(c)).resolves.toEqual({ action: "allow" });
    expect(t.cards.map((c) => c.risk.allow_rule)).toEqual([undefined, undefined]);
    expect(existsSync(t.saved)).toBe(false);
  });
});
