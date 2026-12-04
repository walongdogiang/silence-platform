// Codex app-server approval requests and items → neutral ToolCall / events (docs/adapters/codex-app-server.md).
// Field names follow `codex app-server generate-json-schema` of Codex 0.173.0.
import type { ToolCall } from "../types.js";

/** One file of a `fileChange` item (`FileUpdateChange`). */
export interface CodexFileChange {
  path: string;
  kind: { type: "add" | "delete" | "update"; move_path?: string | null };
  diff: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

const PS = /^(?:.*[\\/])?(?:powershell|pwsh)(?:\.exe)?$/i;
const POSIX_SH = /^(?:.*\/)?(?:bash|sh|zsh)$/;
const CMD = /^(?:.*[\\/])?cmd(?:\.exe)?$/i;
/** PowerShell switches that only change the host, not what runs. */
const PS_HOST_FLAGS = new Set(["-noprofile", "-nologo", "-noninteractive", "-nop", "-noni"]);

/** Split a command line on spaces outside quotes; quotes stay on the token. */
function tokens(cmd: string): Array<{ text: string; start: number }> {
  const out: Array<{ text: string; start: number }> = [];
  let i = 0;
  while (i < cmd.length) {
    while (i < cmd.length && /\s/.test(cmd[i]!)) i++;
    if (i >= cmd.length) break;
    const start = i;
    let q: string | null = null;
    while (i < cmd.length && (q || !/\s/.test(cmd[i]!))) {
      const c = cmd[i]!;
      if (q) {
        if (c === q) q = null;
      } else if (c === "'" || c === '"') q = c;
      i++;
    }
    out.push({ text: cmd.slice(start, i), start });
  }
  return out;
}

/** Remove one pair of surrounding quotes (PowerShell `''` and POSIX `'\''` escapes undone). */
function unquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t[0] === "'" && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'").replace(/'\\''/g, "'");
  if (t.length >= 2 && t[0] === '"' && t.endsWith('"')) return t.slice(1, -1).replace(/\\"/g, '"');
  return t;
}

/**
 * The command a shell wrapper runs: `powershell.exe -NoProfile -Command '<inner>'`, `bash -lc '<inner>'`,
 * `cmd /c <inner>` → `<inner>`. Anything else (other switches, `-EncodedCommand`, no wrapper) comes back
 * unchanged, so the Risk Engine judges the whole line.
 */
export function unwrapShell(command: string): string {
  const t = tokens(command);
  if (t.length < 3) return command;
  const exe = unquote(t[0]!.text);
  let i = 1;
  if (PS.test(exe)) {
    while (i < t.length && PS_HOST_FLAGS.has(t[i]!.text.toLowerCase())) i++;
    const flag = t[i]?.text.toLowerCase();
    if (flag !== "-command" && flag !== "-c") return command;
  } else if (POSIX_SH.test(exe)) {
    const flag = t[i]?.text;
    if (flag !== "-c" && flag !== "-lc") return command;
  } else if (CMD.test(exe)) {
    if (t[i]?.text.toLowerCase() !== "/c") return command;
  } else return command;
  const rest = t[i + 1];
  if (!rest) return command;
  const inner = command.slice(rest.start);
  // `-Command 'a' 'b'` would join arguments: only one (quoted) argument is unwrapped.
  if (t.length > i + 2 && /^['"]/.test(rest.text)) return command;
  const out = unquote(inner);
  return out ? out : command;
}

/** `item/commandExecution/requestApproval` → shell call (inner command for the Risk Engine, raw kept). */
export function commandCall(p: Record<string, unknown>, cwd: string): ToolCall {
  const command = str(p.command);
  return {
    callId: str(p.itemId) || str(p.approvalId),
    kind: "shell",
    name: "shell",
    args: { command: unwrapShell(command) },
    raw: { tool: "commandExecution", input: p },
    cwd: str(p.cwd) || cwd,
  };
}

/** One call per file of a `fileChange` item (new file → write, else edit). */
export function fileChangeCalls(itemId: string, changes: CodexFileChange[], cwd: string): ToolCall[] {
  return changes.map((c, n) => {
    const add = c.kind?.type === "add";
    const del = c.kind?.type === "delete";
    return {
      callId: changes.length > 1 ? `${itemId}#${n}` : itemId,
      kind: add ? "write" : "edit",
      name: add ? "write" : "edit",
      args: { path: c.path, diff: c.diff, ...(del ? { delete: true } : {}), ...(c.kind?.move_path ? { moveTo: c.kind.move_path } : {}) },
      raw: { tool: "fileChange", input: { itemId, change: c } },
      cwd,
    };
  });
}

/** `mcpServer/elicitation/request` that is a tool-call approval → mcp call; other elicitations → null. */
export function mcpCall(p: Record<string, unknown>, cwd: string, callId: string): ToolCall | null {
  const meta = (p._meta ?? {}) as Record<string, unknown>;
  if (meta.codex_approval_kind !== "mcp_tool_call") return null;
  const server = str(p.serverName);
  const tool = str(meta.tool_name) || str(meta.toolName) || "unknown";
  return {
    callId,
    kind: "mcp",
    name: `mcp__${server}__${tool}`,
    args: (meta.arguments as Record<string, unknown>) ?? {},
    raw: { tool: "mcpServer/elicitation", input: p },
    cwd,
    mcp: { server, tool, readOnly: false },
  };
}

/** `item/tool/call` for a core tool (`delegate`) → agent call under its neutral name. */
export function coreToolCall(p: Record<string, unknown>, cwd: string): ToolCall {
  return {
    callId: str(p.callId),
    kind: "agent",
    name: str(p.tool),
    args: (p.arguments as Record<string, unknown>) ?? {},
    raw: { tool: "dynamicToolCall", input: p },
    cwd,
  };
}

/** Neutral `tool.start` shape for an item Codex started; null for items that are not tool calls. */
export function itemStart(item: Record<string, unknown>): { callId: string; name: string; args: Record<string, unknown> } | null {
  const id = str(item.id);
  switch (item.type) {
    case "commandExecution":
      return { callId: id, name: "shell", args: { command: unwrapShell(str(item.command)) } };
    case "fileChange": {
      const changes = (item.changes as CodexFileChange[] | undefined) ?? [];
      return { callId: id, name: changes.some((c) => c.kind?.type !== "add") ? "edit" : "write", args: { paths: changes.map((c) => c.path) } };
    }
    case "mcpToolCall":
      return { callId: id, name: `mcp__${str(item.server)}__${str(item.tool)}`, args: (item.arguments as Record<string, unknown>) ?? {} };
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
      return { callId: id, ok: status === "completed", output: status, files: changes.map((c) => c.path), untrusted: false };
    }
    case "mcpToolCall": {
      const err = item.error as { message?: string } | null | undefined;
      const result = item.result as { content?: Array<{ text?: string }> } | null | undefined;
      const text = err?.message ?? (result?.content ?? []).map((c) => c.text ?? "").join("\n");
      return { callId: id, ok: status === "completed" && !err, output: text.slice(0, 8000), untrusted: true };
    }
    default:
      return null;
  }
}
