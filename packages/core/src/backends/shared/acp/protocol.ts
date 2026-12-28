// Agent Client Protocol (ACP): the initialize request, tool-call and permission-option shapes, permission outcomes, stop reasons,
// usage, models and commands. The chat over it is `session.ts`; what is one agent's own (its tool names, its settings) stays in its
// adapter. Not `@agentclientprotocol/sdk` (T-103.9).
import type { BackendErrorCode, BackendModel, Effort, StopReason } from "../../types.js";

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
  /** What the program of the agent adds; the model has no way to write here. */
  _meta?: Record<string, unknown>;
  toolCallId?: string;
  name?: string;
  kind?: string;
  title?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
  locations?: Array<{ path?: string }>;
  content?: Array<{ type?: string; content?: { type?: string; text?: string }; path?: string; oldText?: string | null; newText?: string }>;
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

const str = (v: unknown) => (typeof v === "string" ? v : "");

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** What an error text of an agent is about. */
export function errorCode(message: string): BackendErrorCode {
  if (/quota|RESOURCE_EXHAUSTED|exhausted|usage limit/i.test(message)) return "quota_exhausted";
  if (/\b429\b|rate.?limit/i.test(message)) return "rate_limited";
  if (/unauthori[sz]ed|unauthenticated|log ?in|auth/i.test(message)) return "auth_required";
  if (/overloaded|\b503\b|unavailable/i.test(message)) return "overloaded";
  return "internal";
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

/** One value of a `select`; the values may also come in named groups. */
interface ConfigValue {
  value?: unknown;
  name?: unknown;
  options?: Array<{ value?: unknown; name?: unknown }>;
}

/** One `select` entry of `configOptions` (the model, the thinking level, the mode). */
export type ConfigOption = { id?: unknown; category?: unknown; currentValue?: unknown; options?: ConfigValue[] };

/** The values of an option, out of their groups. */
export const valuesOf = (o: ConfigOption | undefined): Array<{ value?: unknown; name?: unknown }> => (Array.isArray(o?.options) ? o.options : []).flatMap((v) => (Array.isArray(v?.options) ? v.options : [v]));

/** Id of the config option of `category`: each agent has its own id for the thinking level (T-367.1). */
export function configIdOf(res: Record<string, unknown> | undefined, category: string): string {
  const all = Array.isArray(res?.configOptions) ? (res.configOptions as ConfigOption[]) : [];
  return str(all.find((o) => o?.category === category)?.id);
}

/** Config option `id` of a `session/new` / `session/load` answer. */
export function configOption(res: Record<string, unknown> | undefined, id: string): ConfigOption | undefined {
  const all = Array.isArray(res?.configOptions) ? (res.configOptions as ConfigOption[]) : [];
  return all.find((o) => o?.id === id);
}

/**
 * Models (T-132): the values of the option `model`, each with the levels of `thought`. The current values are the agent's
 * defaults on a new session.
 */
export function modelsOf(model: ConfigOption | undefined, thought: ConfigOption | undefined, images: boolean): BackendModel[] {
  const efforts = valuesOf(thought).map((o) => o.value).filter((v): v is Effort => EFFORTS.includes(v as Effort));
  const defEffort = EFFORTS.includes(thought?.currentValue as Effort) ? (thought!.currentValue as Effort) : undefined;
  return valuesOf(model)
    .filter((o) => typeof o.value === "string" && o.value)
    .map((o) => ({
      id: o.value as string,
      label: str(o.name) || (o.value as string),
      efforts,
      ...(defEffort ? { defaultEffort: defEffort } : {}),
      ...(o.value === model!.currentValue ? { isDefault: true } : {}),
      ...(images ? {} : { vision: false }),
    }));
}

/** Whether the agent takes images, from its `initialize` answer: it says so for all its models at once. */
export const takesImages = (init: Record<string, unknown> | undefined): boolean =>
  (init?.agentCapabilities as { promptCapabilities?: { image?: unknown } } | undefined)?.promptCapabilities?.image === true;

/** Names in an `available_commands_update`. */
export const commandNames = (u: object): string[] => {
  const all = (u as { availableCommands?: unknown }).availableCommands;
  return (Array.isArray(all) ? all : []).map((c: { name?: unknown }) => str(c?.name));
};
