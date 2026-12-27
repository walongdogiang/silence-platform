// The tools a server offers, made into what the user approves and the AIs are given.
import { createHash } from "node:crypto";
import { nameKey } from "./validate.js";
import type { McpTool } from "./types.js";

const MAX_TOOLS = 300;
const MAX_TOOL = 64 * 1024;

/** The same thing in the same words, whatever the order of its keys. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/**
 * `skipped`: tools that no AI can be given. A name goes into permission rules, where `*` would mean the whole server and `__` or an
 * odd character another tool. Descriptions are written by strangers and are read by an AI, so they are in the hash.
 */
export function snapshot(raw: unknown[]): { tools: McpTool[]; hash: string; skipped: number } {
  const seen = new Set<string>();
  const tools: McpTool[] = [];
  for (const r of raw) {
    if (!isObject(r) || typeof r.name !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(r.name) || seen.has(nameKey(r.name)) || !isObject(r.inputSchema) || tools.length >= MAX_TOOLS) continue;
    const t: McpTool = { name: r.name, inputSchema: r.inputSchema };
    if (text(r.title)) t.title = text(r.title)!;
    if (text(r.description)) t.description = text(r.description)!;
    if (isObject(r.annotations)) t.annotations = r.annotations;
    if (canonical(t).length > MAX_TOOL) continue;
    seen.add(nameKey(t.name));
    tools.push(t);
  }
  tools.sort((a, b) => (a.name < b.name ? -1 : 1));
  // Of all that was sent, also what was left out: a tool that is left out today must not come in unseen.
  const all = raw.map(canonical).sort();
  return { tools, hash: createHash("sha256").update(JSON.stringify(all)).digest("hex"), skipped: raw.length - tools.length };
}
