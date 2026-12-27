// What the rule tests share: the same work as each CLI asks for it, and a chat whose backend is fake.
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { RpcClient } from "../api/jsonrpc.js";
import { memoryPair } from "../api/transport.js";
import { permissionCall } from "../backends/agy/toolMap.js";
import { toToolCall } from "../backends/claude/toolMap.js";
import { commandCall, fileChangeCalls } from "../backends/codex/toolMap.js";
import type { Backend, BackendHooks, ToolCall } from "../backends/types.js";
import { createCoreWithSessions } from "../core.js";
import { fakeInfo } from "../testing/fakeInfo.js";

export const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));
export const at = (ws: string, rel: string) => path.join(ws, ...rel.split("/"));

/** The same work as each CLI asks for it, built by the adapters themselves. */
export function clis(ws: string) {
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
      /** A tool of an outside MCP server: agy 1.6.0 sends it through `call_mcp_tool`, 1.5.x as `mcp_<server>_<tool>`. */
      mcp: (server: string, tool: string) => permissionCall({ toolCallId: "a", kind: "execute", name: "call_mcp_tool", rawInput: { ServerName: server, ToolName: tool, Arguments: {} } }, ws),
      oldMcp: (server: string, tool: string) => agy("other", `mcp_${server}_${tool}`, {}),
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

/** A chat with the rules `rules` (YAML of `permissions.yaml`): `decide` asks the core about a call, `cards` are the questions shown to the user. */
export async function chat(permission: string, rules = "", create: Record<string, unknown> = {}) {
  const home = tmp("rules-home-");
  const ws = tmp("rules-chat-");
  writeFileSync(path.join(home, "permissions.yaml"), rules);
  let hooks!: BackendHooks;
  const fake: Backend = {
    info: fakeInfo("claude"),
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
  await client.call("session.create", { workspace: ws, permission, ...create });
  return { ...clis(ws), ws, cards, decide: (c: ToolCall) => hooks.decide(c), answerWith: (a: string) => (answer = a), saved: path.join(ws, ".claude", "settings.local.json") };
}
