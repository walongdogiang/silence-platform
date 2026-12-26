// Codex app-server approval requests and items → neutral ToolCall / events (docs/adapters/codex-app-server.md).
// Field names follow `codex app-server generate-json-schema` of Codex 0.173.0.
import { unwrapShell } from "../../risk/unwrap.js";
import { CORE_TOOL_SERVER, type ToolCall } from "../types.js";

/** One file of a `fileChange` item (`FileUpdateChange`). */
export interface CodexFileChange {
  path: string;
  kind: { type: "add" | "delete" | "update"; move_path?: string | null };
  diff: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Codex joins `powershell -Command <script>` like Rust's `shlex`: a script with both `'` and `$` comes as several quoted
 * pieces stuck together (`'$env:CI='"'1'; git push"`). `unwrapShell` reads one pair of quotes only, and would see one odd word
 * instead of the commands (T-280.5). The last word is written here as one quoted piece; everything else stays as it came, also
 * words that `shlex` never writes: its pieces are all quoted, and the kind of quote changes from one to the next.
 */
export function oneQuotedScript(command: string): string {
  const words: Array<{ start: number; quotes: string; text: string }> = [];
  let i = 0;
  while (i < command.length) {
    if (/\s/.test(command[i]!)) {
      i++;
      continue;
    }
    const w = { start: i, quotes: "", text: "" };
    words.push(w);
    while (i < command.length && !/\s/.test(command[i]!)) {
      const q = command[i]!;
      if (q === "'" || q === '"') {
        w.quotes += q;
        for (i++; command[i] !== q; i++) {
          if (i >= command.length) return command; // not what Codex writes
          if (q === '"' && command[i] === "\\" && /[\\"$`]/.test(command[i + 1] ?? "")) i++;
          else if (q === '"' && /[$`]/.test(command[i]!)) return command; // a shell around it would read this; `shlex` avoids it
          w.text += command[i]!;
        }
        i++;
      } else for (w.quotes += "-"; i < command.length && !/[\s'"]/.test(command[i]!); i++) w.text += command[i]!;
    }
  }
  const last = words.at(-1);
  if (!last || words.length < 3 || !/^-(command|c|lc)$/i.test(words.at(-2)!.text) || last.quotes === "'" || !/^'?("')*"?$/.test(last.quotes)) return command;
  return `${command.slice(0, last.start)}'${last.text.replaceAll("'", "''")}'`;
}

/** `item/commandExecution/requestApproval` → shell call with the command as Codex runs it (the Risk Engine unwraps it). */
export function commandCall(p: Record<string, unknown>, cwd: string): ToolCall {
  const command = oneQuotedScript(str(p.command));
  return {
    callId: str(p.itemId) || str(p.approvalId),
    kind: "shell",
    name: "shell",
    args: { command },
    raw: { tool: "commandExecution", input: p },
    cwd: str(p.cwd) || cwd,
    ...(str(p.cwd) ? { root: cwd } : {}),
  };
}

/** Every file a patch touches, also where one is moved to. */
const changedFiles = (changes: CodexFileChange[]): string[] => changes.flatMap((c) => [c.path, ...(c.kind?.move_path ? [c.kind.move_path] : [])]);

/** One call per file of a `fileChange` item (new file → write, else edit); each names all files of the patch (`alsoWrites`). */
export function fileChangeCalls(itemId: string, changes: CodexFileChange[], cwd: string, grantRoot?: unknown): ToolCall[] {
  const all = changedFiles(changes);
  return changes.map((c, n) => {
    const add = c.kind?.type === "add";
    const del = c.kind?.type === "delete";
    return {
      callId: changes.length > 1 ? `${itemId}#${n}` : itemId,
      kind: add ? "write" : "edit",
      name: add ? "write" : "edit",
      args: { path: c.path, diff: c.diff, ...(del ? { delete: true } : {}), ...(c.kind?.move_path ? { moveTo: c.kind.move_path } : {}) },
      raw: { tool: "fileChange", input: { itemId, change: c, ...(grantRoot != null ? { grantRoot } : {}) } },
      ...(changes.length > 1 ? { alsoWrites: all } : {}),
      cwd,
    };
  });
}

const mcpName = (server: string, tool: string) => `mcp__${server}__${tool}`;

/**
 * `mcp__silence__…` is how the core names its own tools and rules match on it. Codex calls those as
 * `dynamicTools`, never over MCP, so an MCP server whose name gives such a tool name (`silence`, `silence__x`)
 * is not the core's and would match an "Always allow" saved for the core's tool (T-267). The adapter refuses its
 * calls: under another name they would escape the user's deny rules (as agy's `hasReservedName`, T-264).
 */
export function hasReservedName(server: string, tool: string): boolean {
  return mcpName(server, tool).startsWith(`mcp__${CORE_TOOL_SERVER}__`);
}

/** Text from a server or tool name, safe inside a tool name. */
const clean = (v: string) => v.replace(/[^\w.-]/g, "_").slice(0, 64) || "?";

/** Name of an MCP call for rules, chat rows and messages. A reserved name is written so that no rule can name it. */
export function mcpToolName(server: string, tool: string): string {
  return hasReservedName(server, tool) ? `mcp ${clean(server)}/${clean(tool)}` : mcpName(server, tool);
}

/**
 * `mcpServer/elicitation/request` that is a tool-call approval → mcp call; other elicitations → null.
 * Codex 0.173 sends the arguments as `_meta.tool_params`; `raw` is name + args, not the elicitation payload. `readOnly` stays false: `tool_annotations.readOnlyHint`
 * is the server's own claim, and the Claude adapter does not trust it either (T-204).
 */
export function mcpCall(p: Record<string, unknown>, cwd: string, callId: string): ToolCall | null {
  const meta = (p._meta ?? {}) as Record<string, unknown>;
  if (meta.codex_approval_kind !== "mcp_tool_call") return null;
  const server = str(p.serverName);
  const tool = str(meta.tool_name) || str(meta.toolName) || "unknown";
  const name = mcpToolName(server, tool);
  const args = ((meta.tool_params ?? meta.arguments) as Record<string, unknown>) ?? {};
  return {
    callId,
    kind: "mcp",
    name,
    args,
    // As Claude: the card shows the tool's args, and rules (`mcp__server`, `mcp__server__tool`) match on the name.
    raw: { tool: name, input: args },
    cwd,
    mcp: { server, tool, readOnly: false },
  };
}

/**
 * `item/tool/call` for a core tool (`delegate`) → agent call under its neutral name. `raw.tool` is the
 * name Claude sees (`mcp__silence__<name>`), so rules and permission cards match on both CLIs (T-152.1).
 * `thread`: the chat's own; a call from another one is of an agent that Codex started.
 */
export function coreToolCall(p: Record<string, unknown>, cwd: string, thread?: string): ToolCall {
  return {
    callId: str(p.callId),
    kind: "agent",
    name: str(p.tool),
    args: (p.arguments as Record<string, unknown>) ?? {},
    raw: { tool: `mcp__${CORE_TOOL_SERVER}__${str(p.tool)}`, input: p },
    cwd,
    ...(thread && str(p.threadId) && p.threadId !== thread ? { parentCallId: str(p.threadId) } : {}),
  };
}

/** `item/tool/call` for the adapter's own `submit_plan` (T-113) → plan call, like Claude's `ExitPlanMode`. */
export function planCall(p: Record<string, unknown>, cwd: string): ToolCall {
  const args = (p.arguments ?? {}) as Record<string, unknown>;
  return {
    callId: str(p.callId),
    kind: "plan",
    name: "submit_plan",
    args: { markdown: str(args.markdown) },
    raw: { tool: "dynamicToolCall", input: p },
    cwd,
  };
}

/** What a `webSearch` item looked for: its queries, or the page it opened. Empty until the item is completed. */
function searchText(item: Record<string, unknown>): string {
  const { queries } = (item.action ?? {}) as { queries?: unknown };
  const all = Array.isArray(queries) ? queries.filter((q) => typeof q === "string" && q) : [];
  return all.length > 1 ? all.join(" · ") : str(item.query);
}

/** Neutral `tool.start` shape for an item Codex started; null for items that are not tool calls. */
export function itemStart(item: Record<string, unknown>): { callId: string; name: string; args: Record<string, unknown> } | null {
  const id = str(item.id);
  switch (item.type) {
    case "commandExecution":
      // Chat rows show the inner command (display only; decisions see the whole line).
      return { callId: id, name: "shell", args: { command: unwrapShell(oneQuotedScript(str(item.command))) } };
    case "fileChange": {
      const changes = (item.changes as CodexFileChange[] | undefined) ?? [];
      return { callId: id, name: changes.some((c) => c.kind?.type !== "add") ? "edit" : "write", args: { paths: changedFiles(changes) } };
    }
    case "mcpToolCall":
      return { callId: id, name: mcpToolName(str(item.server), str(item.tool)), args: (item.arguments as Record<string, unknown>) ?? {} };
    case "webSearch":
      return { callId: id, name: "web_search", args: { query: searchText(item) } };
    default:
      return null;
  }
}

/** Neutral `tool.end` for a completed item; null for items that are not tool calls. */
export function itemEnd(item: Record<string, unknown>): { callId: string; ok: boolean; output: string; files?: string[]; untrusted: boolean } | null {
  const id = str(item.id);
  const status = str(item.status);
  switch (item.type) {
    case "commandExecution":
      return { callId: id, ok: status === "completed" && (item.exitCode === 0 || item.exitCode == null), output: str(item.aggregatedOutput).slice(0, 8000), untrusted: false };
    case "fileChange": {
      const changes = (item.changes as CodexFileChange[] | undefined) ?? [];
      return { callId: id, ok: status === "completed", output: status, files: changedFiles(changes), untrusted: false };
    }
    case "mcpToolCall": {
      const err = item.error as { message?: string } | null | undefined;
      const result = item.result as { content?: Array<{ text?: string }> } | null | undefined;
      const text = err?.message ?? (result?.content ?? []).map((c) => c.text ?? "").join("\n");
      return { callId: id, ok: status === "completed" && !err, output: text.slice(0, 8000), untrusted: true };
    }
    case "webSearch":
      // Pages from the web: untrusted. A search that OpenAI runs comes without its results.
      return { callId: id, ok: true, output: Array.isArray(item.results) ? JSON.stringify(item.results).slice(0, 8000) : "", untrusted: true };
    default:
      return null;
  }
}
