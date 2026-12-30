// Claude's `/context` numbers (Query.getContextUsage) as the rows of the protocol's `ContextUsage` (T-032.4, T-343).
import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type { BackendEvent, ContextRow, ContextSnapshot } from "../types.js";

type Item = { name: string; tokens: number };

/** `used` = the rows that fill the window: free space, the compaction reserve and deferred tool schemas do not. */
export function toContextSnapshot(r: SDKControlGetContextUsageResponse): ContextSnapshot {
  const tools = (loaded: boolean): Item[] => (r.mcpTools ?? []).filter((t) => (t.isLoaded !== false) === loaded).map((t) => ({ name: `${t.serverName}: ${t.name}`, tokens: t.tokens }));
  const items: Record<string, Item[]> = {
    memory_files: (r.memoryFiles ?? []).map((f) => ({ name: f.path, tokens: f.tokens })),
    mcp_tools: tools(true),
    mcp_tools_deferred: tools(false),
    custom_agents: (r.agents ?? []).map((a) => ({ name: a.agentType, tokens: a.tokens })),
  };
  const rows = r.categories.map((c): ContextRow => {
    // A CLI older than the ids has only the English name.
    const id = c.id ?? c.name;
    const made = (items[id] ?? []).filter((i) => i.tokens > 0).sort((a, b) => b.tokens - a.tokens);
    return { id, kind: c.kind, tokens: c.tokens, ...(made.length ? { items: made } : {}) };
  });
  const used = rows.reduce((n, row) => n + (row.kind === "used" ? row.tokens : 0), 0);
  return { used: rows.length ? used : r.totalTokens, window: r.rawMaxTokens || r.maxTokens, model: r.model, rows };
}

/** What a model call of the chat sent and what of it was cached (T-387); undefined for a message no model wrote. */
export function cacheOf(message: unknown): Extract<BackendEvent, { type: "cache" }> | undefined {
  const { usage: u, model } = (message ?? {}) as { model?: string; usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number } | null } };
  const read = u?.cache_read_input_tokens ?? 0;
  const total = read + (u?.cache_creation_input_tokens ?? 0) + (u?.input_tokens ?? 0);
  if (!total) return undefined;
  const wrote = u?.cache_creation;
  const ttlMs = wrote?.ephemeral_1h_input_tokens ? 3_600_000 : wrote?.ephemeral_5m_input_tokens ? 300_000 : undefined;
  return { type: "cache", read, total, ...(ttlMs ? { ttlMs } : {}), ...(model ? { ran: model } : {}) };
}
