// JSON Schema for a core tool's simple params, for CLIs that take tools as JSON Schema
// (Codex `dynamicTools`, agy through the MCP bridge).
import type { CoreTool } from "../types.js";

export function coreToolSchema(t: Pick<CoreTool, "params">): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [name, p] of Object.entries(t.params)) {
    properties[name] = p.type === "string[]" ? { type: "array", items: { type: "string" }, description: p.description } : { type: "string", description: p.description, ...(p.enum ? { enum: p.enum } : {}) };
    if (p.required) required.push(name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}
