// Agent Client Protocol (ACP) pieces that are not agy's own: the initialize request, tool-call and
// permission-option shapes, permission outcomes, stop reasons and usage. agy's rules (`strict`, its
// settings directory, sending refusal reasons back) stay in `index.ts`, its tool names in `toolMap.ts`.
// Not a general ACP layer and not `@agentclientprotocol/sdk` (T-103.9: wait for a second ACP agent or ACP 1.0).
import type { StopReason } from "../types.js";

export const ACP_PROTOCOL_VERSION = 1;

/** `initialize` params of a client that serves no file or terminal requests (the agent does its own I/O). */
export function initializeParams(clientInfo: { name: string; title: string; version: string }) {
  return {
    protocolVersion: ACP_PROTOCOL_VERSION,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo,
  };
}

/** ACP `ToolCall` / `ToolCallUpdate` (only the fields the adapters read). */
export interface AcpToolCall {
  toolCallId?: string;
  name?: string;
  kind?: string;
  title?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
  locations?: Array<{ path?: string }>;
  content?: Array<{ type?: string; content?: { type?: string; text?: string }; path?: string; newText?: string }>;
  rawOutput?: unknown;
}

/** One option of `session/request_permission` (`allow_once`, `allow_always`, `reject_once`, `reject_always`). */
export interface AcpPermissionOption {
  optionId?: string;
  kind?: string;
}

export type AcpPermissionOutcome = { outcome: { outcome: "selected"; optionId: string } } | { outcome: { outcome: "cancelled" } };

export const CANCELLED: AcpPermissionOutcome = { outcome: { outcome: "cancelled" } };

/** Select the option of `kind`; cancelled when the agent offered none. */
export function selectOption(options: AcpPermissionOption[], kind: string): AcpPermissionOutcome {
  const id = options.find((o) => o.kind === kind)?.optionId;
  return id ? { outcome: { outcome: "selected", optionId: id } } : CANCELLED;
}

/** ACP `stopReason` → neutral stop. */
export function stopOf(reason: string, interrupting: boolean): StopReason {
  if (interrupting || reason === "cancelled") return "interrupted";
  if (reason === "end_turn") return "completed";
  if (reason === "max_turn_requests" || reason === "max_tokens") return "max_turns";
  return "error";
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Add the `usage` of a `session/prompt` answer to the turn's total (unchanged when there is none). */
export function addUsage(total: Usage | undefined, u: unknown): Usage | undefined {
  if (!u || typeof u !== "object") return total;
  const x = u as { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number; cachedWriteTokens?: number };
  const b = total ?? { inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 0 };
  return { inputTokens: b.inputTokens + (x.inputTokens ?? 0), outputTokens: b.outputTokens + (x.outputTokens ?? 0), cacheRead: b.cacheRead + (x.cachedReadTokens ?? 0), cacheWrite: b.cacheWrite + (x.cachedWriteTokens ?? 0) };
}
