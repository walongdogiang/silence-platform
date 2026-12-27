/** Settings → Tools (T-379.5): the shared MCP servers as the page handles them. No secret is kept in here. */
import type { MsgKey } from "./i18n";
import type { McpErrorCode, McpServerInput, McpServerView } from "./types";

/** A refused `mcp.*` call. `detail`: the server's own words, masked by the core. */
export class McpCallError extends Error {
  constructor(
    message: string,
    readonly code?: McpErrorCode,
    readonly detail?: string,
  ) {
    super(message);
  }
}

export async function mcpCall<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const r = (await window.silence.rpcResult(`mcp.${method}`, params)) as { result?: T; error?: string; code?: McpErrorCode; detail?: string };
  if (r.error !== undefined) throw new McpCallError(r.error, r.code, r.detail);
  return r.result as T;
}

/** The core's words as a sentence. */
export function sentence(e: unknown): string {
  const s = (e instanceof Error ? e.message : String(e)).trim();
  return s ? `${s[0]!.toUpperCase()}${s.slice(1)}${/[.!?…]$/.test(s) ? "" : "."}` : "";
}

export type ServerStatus = "on" | "off" | "new" | "changed";
export const statusOf = (s: McpServerView): ServerStatus => (s.approved ? (s.enabled ? "on" : "off") : s.changed ? "changed" : "new");
export const STATUS: Record<ServerStatus, MsgKey> = { on: "tools.status.on", off: "tools.status.off", new: "tools.status.new", changed: "tools.status.changed" };

/** One variable or header of the form. Its value stays in its field on the page and is read only for Save. */
export interface VarRow {
  key: number;
  name: string;
  secret: boolean;
  /** As it is kept now. */
  saved?: { name: string; secret: boolean };
  /** Shown at first: never of a secret one, whose value the page does not know. */
  initial: string;
}

export interface ServerForm {
  id?: string;
  name: string;
  type: "stdio" | "http";
  command: string;
  /** One argument on each line: what is seen is what runs. */
  args: string;
  url: string;
  vars: VarRow[];
}

export function formOf(s?: McpServerView): ServerForm {
  const vars = (s?.vars ?? []).map((v, key) => ({ key, name: v.name, secret: v.secret, saved: { name: v.name, secret: v.secret }, initial: v.value ?? "" }));
  return {
    ...(s ? { id: s.id } : {}),
    name: s?.name ?? "",
    type: s?.type ?? "stdio",
    command: s?.type === "stdio" ? s.command : "",
    args: s?.type === "stdio" ? s.args.join("\n") : "",
    url: "",
    vars,
  };
}

/** Lines without anything on them are none: a pasted text often ends with one. */
export const argsOf = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.trim() !== "");

/** A value pasted with a line break behind it would be refused, and in a masked field nobody sees why. A PEM key needs its own. */
export const cleanValue = (v: string): string => (v.includes("-----BEGIN ") ? v : v.replace(/[\r\n]+$/, ""));

/** Another program or address: the core does not take kept secrets along to it. */
export function placeChanged(f: ServerForm, old?: McpServerView): boolean {
  if (!old) return false;
  if (f.type !== old.type) return true;
  if (old.type === "http") return f.url.trim() !== "";
  return f.command.trim() !== old.command || JSON.stringify(argsOf(f.args)) !== JSON.stringify(old.args);
}

/** The core keeps the value of this row when none is typed: a saved secret that stays one, under its name. */
export const keepsValue = (r: VarRow): boolean => r.secret && r.saved?.secret === true && r.saved.name === r.name.trim();

/** What Save sends, or the row that lacks its value. */
export function inputOf(f: ServerForm, valueOf: (key: number) => string): { input: McpServerInput } | { missing: VarRow } {
  const vars: McpServerInput["vars"] = [];
  for (const r of f.vars) {
    const name = r.name.trim();
    const value = cleanValue(valueOf(r.key));
    if (!name && !value) continue;
    if (value) vars.push({ name, secret: r.secret, value });
    else if (keepsValue(r)) vars.push({ name, secret: true });
    else return { missing: r };
  }
  const base = { ...(f.id ? { id: f.id } : {}), name: f.name.trim(), vars };
  if (f.type === "stdio") return { input: { ...base, type: "stdio", command: f.command.trim(), args: argsOf(f.args) } };
  const url = f.url.trim();
  return { input: { ...base, type: "http", ...(url ? { url } : {}) } };
}
