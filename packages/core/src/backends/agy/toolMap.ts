// agy ACP tool calls → neutral ToolCall / events (docs/adapters/agy-acp.md). Field names come from
// agy 1.5.23 run for real (`scripts/probes/agy-acp.mjs capture`): `name` is agy's own tool
// (`read_file`, `write_file`, `run_command`…), `rawInput` its arguments (`Path`, `Content`, `CommandLine`).
import path from "node:path";
import { CORE_TOOL_SERVER, type ToolCall } from "../types.js";
import type { AcpToolCall } from "../shared/acp/protocol.js";
import { isTaskTyping } from "./limited.js";
import type { SharedCall, SharedServers } from "../shared/acp/sharedServers.js";

export type { AcpToolCall };
export { callOutput } from "../shared/acp/protocol.js";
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

/** The names that a search looks into, as one text: agy may send a list (T-245). */
function searchFilter(input: Record<string, unknown>): { glob?: string } {
  const all = Object.entries(input).filter(([k]) => /^(?:includes?|glob)$/i.test(k)).flatMap(([, v]) => v);
  const glob = all.filter((v): v is string => typeof v === "string" && v !== "").join(" ");
  return glob ? { glob } : {};
}

/** The path a file tool acts on: its argument, else the first location. */
export function callPath(t: AcpToolCall): string {
  return pick(t.rawInput ?? {}, "Path", "AbsolutePath", "FilePath", "TargetFile", "File") || str(t.locations?.[0]?.path);
}

/** `/C:/x` (agy's URI-like form in some updates) → `C:/x`; other paths unchanged. */
export function plainPath(p: string): string {
  return /^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p;
}

/** The chat's core tools as agy sees them: tools of the MCP server `server` (T-152.5). */
export interface AgyCoreTools {
  server: string;
  has(name: string): boolean;
  /** The user's shared MCP servers (T-379.4). */
  shared?: Pick<SharedServers, "has" | "hasTool" | "call">;
}

/** agy's own key added to every MCP call's arguments up to 1.5.x (not sent to the MCP server). */
const AGY_MCP_EXTRA = "toolSummary";

/**
 * agy 1.6.0 calls every MCP tool through this one tool, `kind: "execute"`, with `rawInput`
 * `{ServerName, ToolName, Arguments}` (T-254). Up to 1.5.x each tool had its own name, `mcp_<server>_<tool>`,
 * with `kind: "other"`.
 */
const MCP_GATEWAY = "call_mcp_tool";

const isGateway = (t: AcpToolCall) => t.name === MCP_GATEWAY && t.kind === "execute";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Core tool (name, the tool's own arguments) of an agy MCP call to the chat's own server, else undefined. Exact names only. */
function coreCall(t: AcpToolCall, core: AgyCoreTools | undefined): { name: string; args: Record<string, unknown> } | undefined {
  if (!core) return undefined;
  const input = t.rawInput ?? {};
  if (isGateway(t)) {
    const name = str(input.ToolName);
    const args = input.Arguments ?? {};
    return input.ServerName === core.server && core.has(name) && isObject(args) ? { name, args } : undefined;
  }
  const prefix = `mcp_${core.server}_`;
  const n = str(t.name);
  if (t.kind !== "other" || !n.startsWith(prefix)) return undefined;
  const name = n.slice(prefix.length);
  const { [AGY_MCP_EXTRA]: _summary, ...args } = input;
  return core.has(name) ? { name, args } : undefined;
}

/** Core tool name of an agy MCP call to the chat's own server, else undefined. */
export function coreToolOf(t: AcpToolCall, core: AgyCoreTools | undefined): string | undefined {
  return coreCall(t, core)?.name;
}

const toShared = (t: AcpToolCall, core: AgyCoreTools | undefined) => isGateway(t) && core?.shared?.has(str(t.rawInput?.ServerName)) === true;

function sharedCall(t: AcpToolCall, core: AgyCoreTools | undefined): SharedCall | undefined {
  const { ServerName, ToolName, Arguments } = t.rawInput ?? {};
  return toShared(t, core) ? core!.shared!.call(str(ServerName), str(ToolName), Arguments ?? {}) : undefined;
}

/** A call to a shared server that has no such tool, or without arguments that can be read: nothing to ask the user about. */
export const badSharedCall = (t: AcpToolCall, core: AgyCoreTools | undefined): boolean => toShared(t, core) && !sharedCall(t, core);

/** Text from a server or tool name, safe inside a tool name. */
const clean = (v: unknown, max = 64) => str(v).replace(/[^\w.-]/g, "_").slice(0, max) || "?";

const rawName = (t: AcpToolCall) => str(t.name) || str(t.kind);

/**
 * `mcp__…` is how the core names MCP tools (`mcp__silence__browser_open`) and rules match on it, but agy up to
 * 1.5.x sends `mcp_<server>_<tool>`: a server called `_silence_` would get the core's own name, and any "Always
 * allow" saved for it (T-264). The adapter refuses such a call: under another name it would also escape the user's
 * deny rules.
 */
export function hasReservedName(t: AcpToolCall): boolean {
  return rawName(t).startsWith("mcp__");
}

/** A server or tool name as a rule can write it: anything else is `_`, as Claude names MCP tools. */
const ruleSafe = (v: string) => v.replace(/[^\w-]/g, "_");

/**
 * The names an ask / deny `mcp__…` rule finds an outside MCP call by (T-377). 1.6.0 gives server and tool apart. Up to 1.5.x
 * `mcp_<server>_<tool>` does not say where the server ends, so every split counts: it only makes a rule stop more.
 */
function mcpRuleNames(t: AcpToolCall): string[] | undefined {
  const name = str(t.name);
  if (name === MCP_GATEWAY) {
    const { ServerName, ToolName } = t.rawInput ?? {};
    const server = str(ServerName);
    const tool = str(ToolName);
    return server && tool ? [`mcp__${ruleSafe(server)}__${ruleSafe(tool)}`] : undefined;
  }
  if (t.kind !== "other" || !name.startsWith("mcp_")) return undefined;
  const rest = name.slice("mcp_".length);
  const names = [...rest.matchAll(/_/g)].map(({ index }) => [rest.slice(0, index), rest.slice(index + 1)]).filter(([server, tool]) => server && tool);
  return names.length ? names.map(([server, tool]) => `mcp__${ruleSafe(server!)}__${ruleSafe(tool!)}`) : undefined;
}

/** agy's own name of a call, for rules, chat rows and audit. A reserved name is written as the 1.6.0 calls below, which no rule can name. */
function agyName(t: AcpToolCall): string {
  const n = rawName(t);
  return hasReservedName(t) ? `${MCP_GATEWAY} ${clean(n.slice("mcp_".length), 128)}` : n;
}

/**
 * Any other `call_mcp_tool`: an unknown tool for the Risk Engine. The name says which server and tool (audit, chat
 * rows, the refusal agy reads) and always starts with agy's own tool name, so no server name can turn it into
 * `mcp__…`. The arguments are the envelope with only its known keys on top, so an extra `command` or `path` cannot
 * stand in for the real call on the permission card.
 */
function foreignMcp(t: AcpToolCall): { kind: "other"; name: string; args: Record<string, unknown> } {
  const { ServerName, ToolName, Arguments, ...extra } = t.rawInput ?? {};
  return { kind: "other", name: `${MCP_GATEWAY} ${clean(ServerName)}/${clean(ToolName)}`, args: { ServerName, ToolName, Arguments, ...(Object.keys(extra).length ? { Extra: extra } : {}) } };
}

/** Output from outside: fetched pages, web search, agy's `other` kind and every MCP call, except the core's own tools (they report it themselves, `SessionManager.tainting`). */
export function isUntrusted(t: AcpToolCall, core?: AgyCoreTools): boolean {
  return !coreToolOf(t, core) && (t.kind === "fetch" || t.kind === "other" || isGateway(t) || isWebSearch(t));
}

/** Built-in web search (agy runs it server-side without `session/request_permission`, even under `strict`). */
export function isWebSearch(t: AcpToolCall): boolean {
  return t.kind === "search" && t.name === "search_web";
}

/** Neutral name + arguments for one agy call (what the Risk Engine judges). */
export function neutral(t: AcpToolCall, core?: AgyCoreTools): { kind: ToolCall["kind"]; name: string; args: Record<string, unknown> } {
  const input = t.rawInput ?? {};
  const own = coreCall(t, core);
  if (own) return { kind: "agent", ...own };
  const shared = sharedCall(t, core);
  if (shared) return { kind: "mcp", name: `mcp__${shared.server}__${shared.tool}`, args: shared.args };
  if (isGateway(t)) return foreignMcp(t);
  const p = callPath(t);
  switch (t.kind) {
    case "read":
      return { kind: "read", name: "read", args: { path: p } };
    case "search":
      if (isWebSearch(t)) return { kind: "fetch", name: "web_search", args: { query: pick(input, "Query") } };
      return { kind: "search", name: "grep", args: { pattern: pick(input, "Query", "Pattern", "SearchPattern"), ...(p ? { path: p } : {}), ...searchFilter(input) } };
    case "edit": {
      const content = pick(input, "Content", "CodeContent");
      // A whole-file write carries its content, which may be empty (T-294); anything else is an edit of an existing file.
      const whole = ["Content", "content", "CodeContent", "codeContent"].some((k) => typeof input[k] === "string");
      return whole || input.Overwrite === true ? { kind: "write", name: "write", args: { path: p, content } } : { kind: "edit", name: "edit", args: { path: p } };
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
      return { kind: "other", name: agyName(t) || "unknown", args: input };
  }
}

/** Name + arguments for a chat row: a shell call shows the command inside its wrapper (display only). */
export function shown(t: AcpToolCall, core?: AgyCoreTools): { name: string; args: Record<string, unknown> } {
  const n = neutral(t, core);
  return n.kind === "shell" ? { name: n.name, args: { command: unwrapShell(str(n.args.command)) } } : { name: n.name, args: n.args };
}

const slashed = (p: unknown) => str(p).replace(/\\/g, "/");

/** `session/request_permission` → ToolCall for `decide`. */
export function permissionCall(t: AcpToolCall, cwd: string, core?: AgyCoreTools): ToolCall {
  const n = neutral(t, core);
  const shared = sharedCall(t, core);
  if (shared) return { callId: str(t.toolCallId), ...n, raw: { tool: n.name, input: n.args }, mcp: { server: shared.server, tool: shared.tool, readOnly: false, shared: shared.id }, cwd };
  // A core tool keeps the name Claude and Codex give it (`mcp__silence__<name>`): rules, permission
  // cards and the Ask check (`askModeAllows`) rely on it, never on agy's per-chat server name.
  const own = coreToolOf(t, core);
  const raw = own
    ? { tool: `mcp__${CORE_TOOL_SERVER}__${n.name}`, input: n.args }
    : { tool: agyName(t), input: isGateway(t) ? n.args : (t.rawInput ?? {}) };
  // A path agy names only in `locations` or a diff counts too when the core checks that the files did not change (T-274).
  const more = n.kind === "write" || n.kind === "edit" ? callPaths(t).filter((p) => ![n.args.path, n.args.moveTo].some((a) => slashed(a) === slashed(p))) : [];
  const ruleNames = own ? undefined : mcpRuleNames(t);
  return { callId: str(t.toolCallId), ...n, raw, ...(ruleNames ? { ruleNames } : {}), ...(more.length ? { alsoWrites: more } : {}), cwd };
}

/** Kinds that touch files, commands or the network: under `strict` agy must ask before each one. */
const GATED = new Set(["read", "search", "edit", "delete", "move", "execute", "fetch"]);

/**
 * Kinds agy may run without asking inside `<agyDir>/antigravity-cli/brain/`: agy 1.5.23 wrote its plan
 * there without asking (agy 1.6.0 asks, T-234); reading it back is harmless. Never a command, fetch,
 * delete or move, and never the rest of agy's folder (settings.json with `strict`, MCP, skills).
 */
const BRAIN_KINDS = new Set(["edit", "read"]);

/** Every argument that names a path, whatever the kind (a move's destination included). */
export const PATH_KEYS = ["Path", "AbsolutePath", "FilePath", "TargetFile", "File", "Destination", "NewPath", "To"];

/** Every path a call names: its path arguments, its locations and its diffs (`/C:/x` → `C:/x`). */
function callPaths(t: AcpToolCall): string[] {
  const input = t.rawInput ?? {};
  const args = PATH_KEYS.map((k) => str(input[k]) || str(input[k.charAt(0).toLowerCase() + k.slice(1)]));
  const locations = (t.locations ?? []).map((l) => str(l.path));
  const diffs = (t.content ?? []).map((c) => (c.type === "diff" ? str(c.path) : ""));
  return [...args, ...locations, ...diffs].filter(Boolean).map(plainPath);
}

/**
 * A call that finished without a permission request breaks `strict` (ADR 0007 Decision 1), unless it
 * is a read or write whose every path is inside agy's `brain/` folder (`BRAIN_KINDS`), or is
 * `search_web` (built-in server-side web search; agy never sends `request_permission` for it).
 */
export function breaksStrict(t: AcpToolCall, asked: boolean, agyDir: string): boolean {
  // Typing into a running command: only the hook of the core makes it ask, and agy goes on when a hook fails (T-326).
  if (!asked && t.status === "completed" && isTaskTyping(t)) return true;
  if (asked || t.status !== "completed" || !GATED.has(str(t.kind))) return false;
  if (isWebSearch(t)) return false;
  if (BRAIN_KINDS.has(str(t.kind))) {
    const brain = path.join(agyDir, "antigravity-cli", "brain");
    const paths = callPaths(t);
    if (paths.length && paths.every((p) => isStrictlyInside(p, brain))) return false;
  }
  return true;
}

/** `p` is below `dir` (not `dir` itself), compared after resolving `..`, without case, on `/` boundaries. */
function isStrictlyInside(p: string, dir: string): boolean {
  // Slashes first, so `..` resolves on every platform (`path.resolve` on Linux does not split on `\`).
  const norm = (x: string) => path.resolve(x.replace(/\\/g, "/")).replace(/\\/g, "/").toLowerCase();
  const d = norm(dir).replace(/\/+$/, "");
  return norm(p).startsWith(`${d}/`);
}

/** Files a finished edit touched (for `tool.end.files`). */
export function callFiles(t: AcpToolCall): string[] | undefined {
  if (!["edit", "delete", "move"].includes(str(t.kind))) return undefined;
  const p = plainPath(callPath(t));
  return p ? [p] : undefined;
}
