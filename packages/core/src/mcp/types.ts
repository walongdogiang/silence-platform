// Shared MCP servers (T-379): the user names a server once, every chat, account and AI may use it. Only the core knows its secrets.
// Spec: docs/adapters/shared-mcp.md.

/** A variable or header of a server. A `secret` one is never shown again and is masked in what the server says. */
export interface McpVar {
  name: string;
  value: string;
  secret: boolean;
}

export type McpTarget = { type: "stdio"; command: string; args: string[]; env: McpVar[] } | { type: "http"; url: string; headers: McpVar[] };

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

/** What the user approved: the AIs are given these tools and no others. */
export interface McpApproval {
  hash: string;
  tools: McpTool[];
}

export interface McpServer {
  id: string;
  name: string;
  /** Goes up with every change of the target: an approval or a call meant for an older one is refused. */
  revision: number;
  enabled: boolean;
  target: McpTarget;
  approved?: McpApproval;
  /** The server offered other tools than the approved ones: off until the user looks again. */
  changed?: true;
  /** "Always allow" on a card (T-379.3), for one tool in one project. Gone with every change that takes the approval away. */
  allow?: McpGrant[];
}

/** Kept here and not as a permission rule: a rule goes by the name, so it would let any other server of this name run too. */
export interface McpGrant {
  /** Folder of the project, as the chat has it. */
  dir: string;
  tool: string;
}

// Same shapes as in packages/protocol → "Shared MCP servers".
/** A server as Studio sees it: a secret has no `value`, an address only its `origin` (its path can be a key). `tools`: how many are approved; `changed`: it was turned off because it offered others than those; `allowed`: what the user said "Always allow" to. */
export type McpServerView = { id: string; name: string; revision: number; enabled: boolean; approved: boolean; changed?: true; tools: number; allowed: McpGrant[]; vars: Array<{ name: string; secret: boolean; value?: string }> } & (
  | { type: "stdio"; command: string; args: string[] }
  | { type: "http"; origin: string }
);
/** `no_key`: Windows secure storage is not available. `locked`: the saved list cannot be opened; nothing is saved until `mcp.reset`, which puts it aside. */
export type McpServersResult = { state: "ok" | "no_key" | "locked"; servers: McpServerView[] };
/** `mcp.save`: `id` = change that one. A `value` (or `url`) left out is kept, but not together with another command or address (`secrets_needed`). */
export type McpServerInput = { id?: string; name: string; vars: Array<{ name: string; secret: boolean; value?: string }> } & ({ type: "stdio"; command: string; args: string[] } | { type: "http"; url?: string });
/** `mcp.check { id, revision }` starts the server as the user sees it (`stale`: it is another one by now) and lists its tools; `mcp.check_cancel { id }` stops that. `mcp.approve { id, revision, hash }` agrees to exactly these. `skipped`: tools no AI can be given. */
export type McpCheckResult = { revision: number; hash: string; approved: boolean; skipped: number; tools: Array<{ name: string; title?: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }> };
/** `mcp.tools { id }`: the approved tools; starts nothing. */
export type McpToolsResult = { tools: McpCheckResult["tools"] };

export type McpErrorCode =
  | "no_key" | "locked" | "invalid" | "not_found" | "secrets_needed" | "stale" | "not_approved" | "tools_changed"
  | "program_not_found" | "start_failed" | "ended" | "timeout" | "cancelled" | "bad_answer" | "too_big" | "redirect" | "http" | "unreachable" | "server_error";

/** `message` is ours and safe to show and log. `detail`: words of the server, masked; for the user or the AI, never for a log. */
export class McpError extends Error {
  constructor(
    readonly code: McpErrorCode,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "McpError";
  }
}
