// Claude's `/context` numbers (Query.getContextUsage) in the shape of the protocol's `ContextUsage` (T-032.4).
import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type { ContextSnapshot } from "../types.js";

/** Only rows that fill the window count: free space, the compaction reserve and deferred tool schemas do not. */
export function toContextSnapshot(r: SDKControlGetContextUsageResponse): ContextSnapshot {
  const parts = { system: 0, rules: 0, tools: 0, mcp_tools: 0, summarized: 0, conversation: 0 };
  let used = 0;
  for (const c of r.categories) {
    if (c.kind !== "used") continue;
    used += c.tokens;
    switch (c.id) {
      case "memory_files": parts.rules += c.tokens; break;
      case "system_tools": parts.tools += c.tokens; break;
      case "mcp_tools": parts.mcp_tools += c.tokens; break;
      case "messages": parts.conversation += c.tokens; break;
      // System prompt, MCP instructions, skills, agents and rows a newer CLI adds: all "what Claude is told".
      default: parts.system += c.tokens;
    }
  }
  return { used: r.categories.length ? used : r.totalTokens, window: r.rawMaxTokens || r.maxTokens, model: r.model, parts };
}
