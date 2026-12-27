// What of a card the phone may allow (T-327.4), with the calls as each CLI makes them.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { neutral } from "../backends/agy/toolMap.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import { commandCall } from "../backends/codex/toolMap.js";
import type { ToolCall } from "../backends/types.js";
import { phoneApproval } from "./approval.js";

const cwd = path.resolve("/w/app");
const see = (call: ToolCall, o: Partial<Parameters<typeof phoneApproval>[1]> = {}) => phoneApproval(call, { cwd, level: "caution", countdown: false, bypass: false, ...o });
const claude = (toolName: string, input: Record<string, unknown>) => toToolCall({ toolName, input, toolUseId: "1", cwd });
const agy = (rawInput: Record<string, unknown>): ToolCall => ({ callId: "1", ...neutral({ kind: "execute", name: "run_command", rawInput } as never), raw: { tool: "run_command", input: rawInput }, cwd });

describe("phoneApproval", () => {
  it("shows the command of every CLI in the same place", () => {
    const want = { input: { command: "npm ci" } };
    expect(see(claude("Bash", { command: "npm ci", description: "Reads a file", timeout: 5 })), "never what the AI says it does").toEqual(want);
    expect(see(commandCall({ command: "npm ci", threadId: "t", turnId: "u", startedAtMs: 1 }, cwd))).toEqual(want);
    expect(see(agy({ CommandLine: "npm ci", WaitMsBeforeAsync: 5000 }))).toEqual(want);
  });

  it("reading, searching and the web too", () => {
    expect(see(claude("Read", { file_path: "../b.md" }))).toEqual({ input: { path: "../b.md" } });
    expect(see(claude("Grep", { pattern: "x", path: "/etc", glob: "*.md" }))).toEqual({ input: { pattern: "x", path: "/etc", glob: "*.md" } });
    expect(see(claude("WebFetch", { url: "https://a.dev", prompt: "p" }))).toEqual({ input: { url: "https://a.dev" } });
    expect(see(claude("WebFetch", { url: "https://a.dev", prompt: "p" }), { secret: true }).computer, "a key in the prompt, T-379.2").toBe("text");
  });

  it("names the folder of a command, and leaves one outside to the computer", () => {
    expect(see(commandCall({ command: "npm ci", cwd: path.join(cwd, "packages", "core") }, cwd))).toEqual({ input: { command: "npm ci" }, folder: "packages/core" });
    expect(see(commandCall({ command: "git commit -m a", cwd: path.resolve("/w/other") }, cwd)).computer).toBe("folder");
    expect(see(commandCall({ command: "git commit -m a", cwd: path.resolve("/w/app2") }, cwd)).computer).toBe("folder");
    for (const k of ["Cwd", "cwd"]) expect(see(agy({ CommandLine: "npm ci", [k]: path.resolve("/w/other") })).computer, k).toBe("folder");
    // Claude's shell stays where a `cd` left it.
    expect(see({ ...claude("Bash", { command: "rm -rf dist" }), at: path.join(cwd, "packages") })).toEqual({ input: { command: "rm -rf dist" }, folder: "packages" });
    expect(see({ ...claude("Bash", { command: "rm -rf dist" }), at: path.resolve("/w/other") }).computer).toBe("folder");
    expect(see(commandCall({ command: "npm ci", cwd: path.join(cwd, "..x") }, cwd)).computer).toBeUndefined();
  });

  it("leaves to the computer what the phone cannot show", () => {
    expect(see(claude("Edit", { file_path: "a", old_string: "a", new_string: "b" })).computer, "its change is not known (`phoneChange.test.ts`)").toBe("edit");
    expect(see(claude("mcp__x__y", { path: "a" })).computer).toBe("tool");
    expect(see(claude("SomethingNew", { command: "x" })).computer).toBe("tool");
    expect(see(commandCall({ networkApprovalContext: { host: "x" } }, cwd)).computer, "no command").toBe("tool");
    expect(see(commandCall({ command: "npm ci", additionalPermissions: { network: {} } }, cwd)).computer, "more rights").toBe("tool");
    expect(see({ callId: "1", kind: "search", name: "grep", args: { pattern: "x" }, raw: { tool: "grep", input: { Query: "x", SearchPath: "C:/" } }, cwd }).computer, "a folder nobody names").toBe("tool");
    for (const command of ["x".repeat(2001), "x\n".repeat(60), "echo \u200b", "echo a\u200d b", "x\u{e0101}", "a\rb", "echo \u001b[2K", "PASSWORD=hunter2hunter2 ./deploy", `curl -H "Authorization: Basic ${Buffer.from("bob:" + "opensesame").toString("base64")}" https://a.b`]) expect(see(claude("Bash", { command })).computer, JSON.stringify(command).slice(0, 40)).toBe("text");
    for (const command of ["git commit -m \"$(cat <<'EOF'\nfeat: x\r\n\n\tdone\nEOF\n)\"", "echo xong rồi — ✔️ 🎉 👨‍💻"]) expect(see(claude("Bash", { command })).computer, command).toBeUndefined();
  });

  it("and what is never for the phone", () => {
    const call = claude("Bash", { command: "rm -rf /" });
    for (const o of [{ level: "hard_block" as const }, { countdown: true }, { bypass: true }]) expect(see(call, o).computer).toBe("blocked");
    expect(see(call, { level: "danger" }).computer).toBeUndefined();
  });
});
