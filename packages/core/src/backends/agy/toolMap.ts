// agy ACP tool calls → neutral ToolCall / events (docs/adapters/agy-acp.md). Field names come from
// agy 1.5.23 run for real (`scripts/probes/agy-acp.mjs capture`): `name` is agy's own tool
// (`read_file`, `write_file`, `run_command`…), `rawInput` its arguments (`Path`, `Content`, `CommandLine`).
import path from "node:path";
import type { ToolCall } from "../types.js";
import type { AcpToolCall } from "./acp.js";

export type { AcpToolCall };
import { unwrapShell } from "../../risk/unwrap.js";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** First string among agy's argument names (agy uses PascalCase; lower case kept for safety). */
function pick(input: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = str(input[k]) || str(input[k.charAt(0).toLowerCase() + k.slice(1)]);
    if (v) return v;
  }
  return "";
}

/** The path a file tool acts on: its argument, else the first location. */
export function callPath(t: AcpToolCall): string {
  return pick(t.rawInput ?? {}, "Path", "AbsolutePath", "FilePath", "TargetFile", "File") || str(t.locations?.[0]?.path);
}

/** `/C:/x` (agy's URI-like form in some updates) → `C:/x`; other paths unchanged. */
export function plainPath(p: string): string {
  return /^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p;
}

/** Neutral name + arguments for one agy call (what the Risk Engine judges). */
export function neutral(t: AcpToolCall): { kind: ToolCall["kind"]; name: string; args: Record<string, unknown> } {
  const input = t.rawInput ?? {};
  const p = callPath(t);
  switch (t.kind) {
    case "read":
      return { kind: "read", name: "read", args: { path: p } };
    case "search":
      return { kind: "search", name: "grep", args: { pattern: pick(input, "Query", "Pattern", "SearchPattern"), ...(p ? { path: p } : {}) } };
    case "edit": {
      const content = pick(input, "Content", "CodeContent");
      // A whole-file write carries its content; anything else is an edit of an existing file.
      return content || input.Overwrite === true ? { kind: "write", name: "write", args: { path: p, content } } : { kind: "edit", name: "edit", args: { path: p } };
    }
    case "delete":
      return { kind: "edit", name: "edit", args: { path: p, delete: true } };
    case "move":
      return { kind: "edit", name: "edit", args: { path: p, moveTo: pick(input, "Destination", "NewPath", "To") } };
    case "execute":
      // The command line as agy runs it; the Risk Engine judges the command inside a wrapper.
      return { kind: "shell", name: "shell", args: { command: pick(input, "CommandLine", "Command") } };
    case "fetch":
      return { kind: "fetch", name: "web_fetch", args: { url: pick(input, "Url", "URL") } };
    default:
      // think, switch_mode, other, MCP: agy's own name; the Risk Engine treats unknown names as unknown.
      return { kind: "other", name: str(t.name) || str(t.kind) || "unknown", args: input };
  }
}

/** Name + arguments for a chat row: a shell call shows the command inside its wrapper (display only). */
export function shown(t: AcpToolCall): { name: string; args: Record<string, unknown> } {
  const n = neutral(t);
  return n.kind === "shell" ? { name: n.name, args: { command: unwrapShell(str(n.args.command)) } } : { name: n.name, args: n.args };
}

/** `session/request_permission` → ToolCall for `decide`. */
export function permissionCall(t: AcpToolCall, cwd: string): ToolCall {
  const n = neutral(t);
  return { callId: str(t.toolCallId), ...n, raw: { tool: str(t.name) || str(t.kind), input: t.rawInput ?? {} }, cwd };
}

/** Kinds that touch files, commands or the network: under `strict` agy must ask before each one. */
const GATED = new Set(["read", "search", "edit", "delete", "move", "execute", "fetch"]);

/**
 * A call that finished without a permission request breaks `strict` (ADR 0007 Decision 1), unless it
 * only touched agy's own data directory (agy writes its plans and notes there without asking).
 */
export function breaksStrict(t: AcpToolCall, asked: boolean, agyDir: string): boolean {
  if (asked || t.status !== "completed" || !GATED.has(str(t.kind))) return false;
  const p = plainPath(callPath(t));
  if (p && isInside(p, agyDir)) return false;
  return true;
}

function isInside(p: string, dir: string): boolean {
  const norm = (x: string) => path.resolve(x).replace(/\\/g, "/").toLowerCase();
  const a = norm(p);
  const d = norm(dir).replace(/\/+$/, "");
  return a === d || a.startsWith(`${d}/`);
}

/** Text a finished call produced (content blocks, else `rawOutput`). */
export function callOutput(t: AcpToolCall): string {
  const texts = (t.content ?? []).map((c) => (c.type === "content" ? str(c.content?.text) : "")).filter(Boolean);
  if (texts.length) return texts.join("\n").slice(0, 8000);
  const raw = t.rawOutput;
  if (typeof raw === "string") return raw.slice(0, 8000);
  if (raw && typeof raw === "object" && typeof (raw as { output?: unknown }).output === "string") return ((raw as { output: string }).output).slice(0, 8000);
  return str(t.status);
}

/** Files a finished edit touched (for `tool.end.files`). */
export function callFiles(t: AcpToolCall): string[] | undefined {
  if (!["edit", "delete", "move"].includes(str(t.kind))) return undefined;
  const p = plainPath(callPath(t));
  return p ? [p] : undefined;
}
