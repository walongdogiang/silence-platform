// Payloads agy 1.5.23 sent in `scripts/probes/agy-acp.mjs capture` (strict, 2026-12-04), paths shortened.
import type { AcpToolCall } from "./toolMap.js";

export const READ: AcpToolCall = {
  toolCallId: "call_read",
  name: "read_file",
  status: "pending",
  kind: "read",
  title: "File C:/repo/README.md",
  locations: [{ path: "C:/repo/README.md" }],
  rawInput: { Path: "C:\\repo\\README.md" },
};

export const READ_DONE: AcpToolCall = {
  ...READ,
  status: "completed",
  locations: [{ path: "/C:/repo/README.md" }],
  rawOutput: "Showing lines 1-1 of 1\n1: probe repo",
  content: [{ type: "content", content: { type: "text", text: "Showing lines 1-1 of 1\n1: probe repo" } }],
};

export const WRITE: AcpToolCall = {
  toolCallId: "call_write",
  name: "write_file",
  status: "pending",
  kind: "edit",
  title: "File C:/repo/edit.txt",
  locations: [{ path: "C:/repo/edit.txt" }],
  rawInput: { Content: "hello", Overwrite: true, Path: "C:\\repo\\edit.txt" },
  content: [{ type: "diff", path: "C:\\repo\\edit.txt", newText: "hello" }],
};

export const SHELL: AcpToolCall = {
  toolCallId: "call_shell",
  name: "run_command",
  status: "pending",
  kind: "execute",
  title: "git --version",
  rawInput: { CommandLine: "git --version", WaitMsBeforeAsync: 5000, toolSummary: "Check git version" },
};

export const SHELL_DONE: AcpToolCall = {
  ...SHELL,
  status: "completed",
  rawOutput: { output: "Command exited with code 0.\n\nCommand output:\ngit version 2.55.0\n", exit_code: 0 },
  content: [{ type: "content", content: { type: "text", text: "Command exited with code 0.\n\nCommand output:\ngit version 2.55.0\n" } }],
};

/** agy 1.5.23 wrote its own plan into `<gemini-dir>/antigravity-cli/brain/…` without asking, even under strict (1.6.0 asks, T-234). */
export const BRAIN_WRITE_DONE = (agyDir: string): AcpToolCall => ({
  toolCallId: "call_brain",
  name: "write_file",
  status: "completed",
  kind: "edit",
  locations: [{ path: `/${agyDir.replace(/\\/g, "/")}/antigravity-cli/brain/s1/implementation_plan.md` }],
  rawInput: { Overwrite: true, Path: `${agyDir}\\antigravity-cli\\brain\\s1\\implementation_plan.md` },
  rawOutput: {},
});

/** agy runs built-in `search_web` (`kind: "search"`) without `session/request_permission` even under strict (agy 1.5.32). */
export const SEARCH_WEB: AcpToolCall = {
  toolCallId: "call_search_web",
  name: "search_web",
  status: "in_progress",
  kind: "search",
  title: '"Node.js 22 release date" on Web',
  rawInput: { query: "Node.js 22 release date" },
};

export const SEARCH_WEB_DONE: AcpToolCall = {
  ...SEARCH_WEB,
  status: "completed",
};

/**
 * agy 1.6.0 calls every MCP tool through its own `call_mcp_tool` (captured 2026-12-22, T-254); up to 1.5.x the
 * tool's name was `mcp_<server>_<tool>` and `rawInput` its arguments. Permission request and updates carry the same payload.
 */
export const MCP_CALL = (server: string, tool: string, args: unknown = {}, id = "call_mcp"): AcpToolCall => ({
  toolCallId: id,
  name: "call_mcp_tool",
  status: "pending",
  kind: "execute",
  title: `MCP Tool ${tool}`,
  rawInput: { Arguments: args, ServerName: server, ToolName: tool },
});

export const OPTIONS = [
  { optionId: "allow", name: "Allow", kind: "allow_once" },
  { optionId: "deny", name: "Deny", kind: "reject_once" },
];
