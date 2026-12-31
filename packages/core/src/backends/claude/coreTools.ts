// Core tools (ADR 0007 Decision 4) → an in-process MCP server Claude sees as `mcp__silence__<name>`.
// The call itself is still judged by the PreToolUse hook like any tool; this only runs it.
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { CORE_TOOL_SERVER, type CoreTool, type CoreToolParam, type CoreToolResult } from "../types.js";

function toZod(p: CoreToolParam): z.ZodType {
  let t: z.ZodType = p.type === "string[]" ? z.array(z.string()) : p.enum?.length ? z.enum(p.enum as [string, ...string[]]) : z.string();
  t = t.describe(p.description);
  return p.required ? t : t.optional();
}

/** A core tool's result as an MCP tool result: the text, then its images (a browser screenshot, T-152.4). */
export function mcpResult(r: CoreToolResult) {
  const images = (r.images ?? []).map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mimeType }));
  return { content: [{ type: "text" as const, text: r.text }, ...images], ...(r.isError ? { isError: true } : {}) };
}

/** MCP server config for `Options.mcpServers`, or null when there is nothing to expose. */
export function coreToolServer(tools: CoreTool[] | undefined): McpSdkServerConfigWithInstance | null {
  if (!tools?.length) return null;
  return createSdkMcpServer({
    name: CORE_TOOL_SERVER,
    version: "1.0.0",
    tools: tools.map((t) =>
      tool(t.name, t.description, Object.fromEntries(Object.entries(t.params).map(([k, p]) => [k, toZod(p)])), async (args) => {
        try {
          return mcpResult(await t.run(args as Record<string, unknown>));
        } catch (e) {
          return { content: [{ type: "text" as const, text: `${t.name} failed: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
        }
      }, t.readOnly ? { annotations: { readOnlyHint: true } } : undefined),
    ),
  });
}
