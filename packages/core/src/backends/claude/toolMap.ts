// Claude Code tool call → neutral ToolCall for the Risk Engine (docs/adapters/claude-sdk.md,
// "Ánh xạ tool Claude → tên trung lập"). Names follow Claude Code 2.1.358 (T-331).
import { CORE_TOOL_SERVER, type ToolCall, type ToolKind } from "../types.js";

/**
 * Tools of the `claude_code` preset the adapter turns off (`disallowedTools`), each with its reason.
 * Rule (ADR 0004 Decision 6): only tools that go around the harness or need the cloud / a host app.
 * Everything else of the preset stays, as in a terminal, and goes through the hook like any call.
 * Preset seen in Claude Code 2.1.358 on Windows (T-331, docs/adapters/claude-sdk.md).
 */
export const DISALLOWED: Readonly<Record<string, string>> = {
  CronCreate: "schedules belong to the core (ADR 0004 Decision 9), not to one Claude session",
  CronDelete: "schedules belong to the core (ADR 0004 Decision 9)",
  CronList: "schedules belong to the core (ADR 0004 Decision 9)",
  RemoteTrigger: "runs agents in the cloud",
  PushNotification: "goes through the Claude desktop / mobile app",
  SendToProject: "Claude desktop project feature",
  SendToProjectContext: "Claude desktop project feature",
  DesignSync: "claude.ai design feature (cloud)",
  Artifact: "Claude desktop host tool (artifacts are published to claude.ai)",
  ArtifactComments: "Claude desktop host tool",
  ArtifactData: "Claude desktop host tool",
  SavePlugin: "uploads a plugin to the user's claude.ai account (cloud)",
  EnterWorktree: "the core manages worktrees; the Risk Engine judges paths against the session's cwd",
  ExitWorktree: "the core manages worktrees",
};

/** Tool-name prefixes refused in the hook (wildcards are not `disallowedTools` syntax). */
export const DISALLOWED_PREFIXES: Readonly<Record<string, string>> = {
  mcp__claude_ai_: "claude.ai connectors run in the cloud with the account's access",
};

/** Why a tool is off, or null when it may run (the Risk Engine still decides). */
export function disallowedReason(toolName: string): string | null {
  if (Object.prototype.hasOwnProperty.call(DISALLOWED, toolName)) return DISALLOWED[toolName]!;
  for (const [p, why] of Object.entries(DISALLOWED_PREFIXES)) if (toolName.startsWith(p)) return why;
  return null;
}

type Mapped = Pick<ToolCall, "kind" | "name" | "args">;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

function pick(input: Record<string, unknown>, keys: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [from, to] of Object.entries(keys)) if (input[from] !== undefined) out[to] = input[from];
  return out;
}

/** Claude's convention for the option it recommends: a "(Recommended)" label suffix (T-171). */
const RECOMMENDED_SUFFIX = /\s*[(（]\s*(?:recommended|khuyến nghị)\s*[)）]\s*$/iu;

/**
 * `AskUserQuestion` questions with the recommended option marked: per question, the first option
 * whose label ends in "(Recommended)" / "(Khuyến nghị)" (any case) loses the suffix and gets
 * `recommended: true`. Left as is when the bare label would be empty or equal another option's
 * label (the card tells options apart by label). Malformed input is returned unchanged;
 * `toQuestions` (`sessions/cardInput.ts`) validates it.
 */
export function markRecommended(questions: unknown): unknown {
  if (!Array.isArray(questions)) return questions;
  return questions.map((q) => {
    if (!q || typeof q !== "object" || !Array.isArray((q as Record<string, unknown>).options)) return q;
    const options = (q as { options: unknown[] }).options;
    const labelOf = (o: unknown) => (o && typeof o === "object" && typeof (o as Record<string, unknown>).label === "string" ? ((o as Record<string, unknown>).label as string) : null);
    const at = options.findIndex((o) => RECOMMENDED_SUFFIX.test(labelOf(o)?.normalize("NFC") ?? ""));
    if (at < 0) return q;
    const bare = labelOf(options[at])!.normalize("NFC").replace(RECOMMENDED_SUFFIX, "").trim();
    if (!bare || options.some((o, i) => i !== at && labelOf(o)?.trim() === bare)) return q;
    return { ...q, options: options.map((o, i) => (i === at ? { ...(o as object), label: bare, recommended: true } : o)) };
  });
}

const MAP: Record<string, (i: Record<string, unknown>) => Mapped> = {
  Read: (i) => ({ kind: "read", name: "read", args: pick(i, { file_path: "path", offset: "offset", limit: "limit" }) }),
  Glob: (i) => ({ kind: "search", name: "glob", args: pick(i, { path: "path", pattern: "pattern" }) }),
  Grep: (i) => ({ kind: "search", name: "grep", args: pick(i, { path: "path", pattern: "pattern", glob: "glob", type: "type" }) }),
  Write: (i) => ({ kind: "write", name: "write", args: pick(i, { file_path: "path", content: "content" }) }),
  Edit: (i) => ({ kind: "edit", name: "edit", args: pick(i, { file_path: "path", old_string: "old", new_string: "new", replace_all: "replaceAll" }) }),
  MultiEdit: (i) => ({ kind: "edit", name: "edit", args: { ...pick(i, { file_path: "path" }), edits: i.edits } }),
  NotebookEdit: (i) => ({ kind: "edit", name: "edit", args: pick(i, { notebook_path: "path", new_source: "new" }) }),
  Bash: (i) => ({ kind: "shell", name: "shell", args: { command: str(i.command) ?? "" } }),
  PowerShell: (i) => ({ kind: "shell", name: "shell", args: { command: str(i.command) ?? "" } }),
  // Network reads have no rule of their own yet: they fall to UNKNOWN_TOOL (ask) and taint the turn.
  WebFetch: (i) => ({ kind: "fetch", name: "web_fetch", args: pick(i, { url: "url" }) }),
  WebSearch: (i) => ({ kind: "fetch", name: "web_search", args: pick(i, { query: "query" }) }),
  // A subagent's own tool calls go through the hook separately.
  Task: (i) => ({ kind: "agent", name: "task", args: pick(i, { description: "description", subagent_type: "agent" }) }),
  Agent: (i) => ({ kind: "agent", name: "task", args: pick(i, { description: "description", subagent_type: "agent" }) }),
  Skill: (i) => ({ kind: "internal", name: "skill", args: pick(i, { skill: "name" }) }),
  TodoWrite: () => ({ kind: "internal", name: "update_todos", args: {} }),
  ExitPlanMode: (i) => ({ kind: "plan", name: "submit_plan", args: pick(i, { plan: "markdown" }) }),
  // Plan mode only narrows what Claude may do; the SDK reports the switch as `system/status`.
  EnterPlanMode: () => ({ kind: "plan", name: "enter_plan", args: {} }),
  // Answered by the user through the core (`question` event); never runs anything.
  AskUserQuestion: (i) => ({ kind: "question", name: "ask_user", args: { questions: markRecommended(i.questions) } }),
  NotebookRead: (i) => ({ kind: "read", name: "read", args: pick(i, { notebook_path: "path" }) }),
  Monitor: (i) => ({ kind: "shell", name: "shell", args: { command: str(i.command) ?? "" } }),
  BashOutput: (i) => ({ kind: "internal", name: "proc_logs", args: pick(i, { bash_id: "id" }) }),
  TaskOutput: (i) => ({ kind: "internal", name: "proc_logs", args: pick(i, { task_id: "id" }) }),
  // Asks the MCP server how a background task is going, by the id of TaskOutput / TaskStop.
  McpTaskCheck: (i) => ({ kind: "internal", name: "proc_logs", args: pick(i, { task_id: "id" }) }),
  KillShell: (i) => ({ kind: "internal", name: "proc_stop", args: pick(i, { shell_id: "id" }) }),
  TaskStop: (i) => ({ kind: "internal", name: "proc_stop", args: pick(i, { task_id: "id" }) }),
  TaskCreate: () => ({ kind: "internal", name: "update_todos", args: {} }),
  TaskUpdate: () => ({ kind: "internal", name: "update_todos", args: {} }),
  TaskList: () => ({ kind: "internal", name: "update_todos", args: {} }),
  TaskGet: () => ({ kind: "internal", name: "update_todos", args: {} }),
  ToolSearch: (i) => ({ kind: "internal", name: "tool_search", args: pick(i, { query: "query" }) }),
  ListAgents: () => ({ kind: "internal", name: "list_agents", args: {} }),
  SendMessage: (i) => ({ kind: "agent", name: "send_message", args: pick(i, { to: "to" }) }),
  ReportFindings: () => ({ kind: "internal", name: "report_findings", args: {} }),
  ScheduleWakeup: (i) => ({ kind: "internal", name: "schedule_wakeup", args: pick(i, { delaySeconds: "delaySeconds" }) }),
  LSP: () => ({ kind: "internal", name: "code_intel", args: {} }),
};

/** Every tool name the adapter knows: mapped for the Risk Engine, or turned off. */
export const KNOWN_TOOLS = (): string[] => [...Object.keys(MAP), ...Object.keys(DISALLOWED)];

export interface RawCall {
  toolName: string;
  input: Record<string, unknown>;
  toolUseId: string;
  cwd: string;
  agentId?: string;
  mcpServer?: { name: string; source: string };
}

/**
 * Why an `mcp__silence__…` call is refused, or null. That name belongs to the core's own tools (`coreTools`: those of
 * this session), and rules, Ask mode and the taint check trust it. A server the user or repo calls `silence` or
 * `silence__x` gets it too, so only a tool the core gave this session passes, and only from the in-process server
 * (source `sdk`) when Claude says where it comes from (T-267).
 */
export function reservedNameReason(c: Pick<RawCall, "toolName" | "mcpServer">, coreTools: ReadonlyArray<{ name: string }> = []): string | null {
  const prefix = `mcp__${CORE_TOOL_SERVER}__`;
  if (!c.toolName.startsWith(prefix)) return null;
  const name = c.toolName.slice(prefix.length);
  if (coreTools.some((t) => t.name === name) && (!c.mcpServer || c.mcpServer.source === "sdk")) return null;
  return `${c.toolName} is refused by 5ilence: its MCP server's name gives tool names reserved for 5ilence's own tools. Do not retry it; the user can rename the server.`;
}

/** Map one Claude tool call; unknown tools become kind `other` with their own name (Risk Engine: ask). */
export function toToolCall(c: RawCall): ToolCall {
  const base = { callId: c.toolUseId, raw: { tool: c.toolName, input: c.input }, cwd: c.cwd, ...(c.agentId ? { parentCallId: c.agentId } : {}) };
  const m = c.toolName.match(/^mcp__(.+?)__(.+)$/);
  // The core's own tools (`delegate`): judged under their neutral name, not as an outside MCP call.
  if (m && m[1] === CORE_TOOL_SERVER) return { ...base, kind: "agent", name: m[2]!, args: c.input };
  if (m) {
    return { ...base, kind: "mcp", name: c.toolName, args: c.input, mcp: { server: m[1]!, tool: m[2]!, readOnly: false } };
  }
  const f = MAP[c.toolName];
  if (f) return { ...base, ...f(c.input) };
  return { ...base, kind: "other" as ToolKind, name: c.toolName, args: c.input };
}

/** Output of these tools comes from outside the machine: the turn becomes tainted. */
export function isUntrustedOutput(toolName: string): boolean {
  // The core's own tools report this themselves (`CoreTool.run` → `untrusted`), the same on every CLI.
  if (toolName.startsWith(`mcp__${CORE_TOOL_SERVER}__`)) return false;
  return toolName === "WebFetch" || toolName === "WebSearch" || toolName === "McpTaskCheck" || toolName.startsWith("mcp__");
}
