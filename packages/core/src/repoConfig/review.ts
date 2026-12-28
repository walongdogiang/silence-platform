// Repo config review (roadmap 1.6, docs/adapters/claude-sdk.md "Duyệt cấu hình repo").
// A repo's `.claude/settings.json` hooks, `.mcp.json` servers, auth helpers and shell-running slash
// commands start processes OUTSIDE tool calls, so the PreToolUse gate never sees them, and headless
// Claude Code trusts the folder without asking. Before a session loads project settings, the core
// lists those items and asks the user once per content hash.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { appendJsonl, readJsonl } from "../store/jsonl.js";
import { anyItems } from "./any.js";

export type RepoItemKind = "hook" | "mcp" | "env" | "helper" | "plugin" | "command" | "agent" | "file" | "invalid";

export interface RepoItem {
  kind: RepoItemKind;
  /** File relative to the workspace, `/` separators. */
  file: string;
  /** Short label: hook event, server name, setting key, command name. */
  name: string;
  /** What would run (command line, URL, value), cut to a readable length. */
  detail: string;
  /** Hash of what `detail` does not show, when there is any (agy: always, of the whole file or folder): a change in there is asked about too. */
  digest?: string;
}

export interface RepoReview {
  workspace: string;
  /** sha256 of the items; empty string when there is nothing to review. */
  hash: string;
  items: RepoItem[];
  /** The AI that would read them, when the review was made for one. */
  cli?: string;
  /** Its name for the user. */
  ai?: string;
  /** The AI can also work without them, from here on. */
  can_skip?: boolean;
  /** Nobody knows what this AI loads by itself: `items` are all files that may be configuration (`any.ts`). */
  unknown?: true;
}

/** The files an AI takes its configuration from. An adapter that knows them says so in `info.repoConfig`; without it the AI is unknown. */
export interface RepoFiles {
  scan(ws: string): Promise<RepoItem[]>;
  /** When the user may choose to go on without them: only as the chat opens, or with any message. */
  skip: "start" | "any";
}

/** Settings keys that run a program, change credentials/env, or pull in code (plugins, MCP). */
const RISKY_SETTINGS: Record<string, RepoItemKind> = {
  env: "env",
  apiKeyHelper: "helper",
  awsAuthRefresh: "helper",
  awsCredentialExport: "helper",
  otelHeadersHelper: "helper",
  statusLine: "helper",
  fileSuggestion: "helper",
  enabledPlugins: "plugin",
  extraKnownMarketplaces: "plugin",
  enableAllProjectMcpServers: "mcp",
  enabledMcpjsonServers: "mcp",
  mcpServers: "mcp",
};

const MAX_DETAIL = 300;
const MAX_MD_FILES = 5000;
/** `!`cmd`` in a slash command or skill runs a shell command when it is expanded. */
const BANG_SHELL = /!`([^`\n]+)`/g;

const digestOf = (v: unknown) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v) ?? "").digest("hex");

/** `detail` for the card, and a digest when it does not show all: it was cut, or `more` says what else belongs to the item. */
function show(v: unknown, more?: unknown): Pick<RepoItem, "detail" | "digest"> {
  const s = typeof v === "string" ? v : (JSON.stringify(v) ?? "");
  const long = s.length > MAX_DETAIL;
  return { detail: long ? `${s.slice(0, MAX_DETAIL)}…` : s, ...(long || more !== undefined ? { digest: digestOf([s, more]) } : {}) };
}

/** What is in `o` besides `shown`; undefined when that is all. */
function rest(o: Record<string, unknown>, shown: string[]): Record<string, unknown> | undefined {
  const left = Object.entries(o).filter(([k]) => !shown.includes(k));
  return left.length ? Object.fromEntries(left) : undefined;
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

function parse(text: string): { ok: true; value: Record<string, unknown> } | { ok: false } {
  try {
    const v = JSON.parse(text.replace(/^﻿/, ""));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? { ok: true, value: v as Record<string, unknown> } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export function hookItems(file: string, hooks: unknown): RepoItem[] {
  const out: RepoItem[] = [];
  if (typeof hooks !== "object" || hooks === null) return [{ kind: "hook", file, name: "hooks", ...show(hooks) }];
  for (const [event, matchers] of Object.entries(hooks as Record<string, unknown>)) {
    const list = Array.isArray(matchers) ? matchers : [matchers];
    for (const m of list as Array<Record<string, unknown>>) {
      const inner = Array.isArray(m?.hooks) ? (m.hooks as Array<Record<string, unknown>>) : [m];
      for (const h of inner) {
        const key = ["command", "url", "prompt"].find((k) => typeof h?.[k] === "string");
        const what = !key ? h : key === "prompt" ? `prompt: ${String(h.prompt)}` : h[key];
        const matcher = typeof m?.matcher === "string" && m.matcher ? ` (${m.matcher})` : "";
        out.push({ kind: "hook", file, name: `${event}${matcher}`, ...show(what, key ? rest(h, [key, "type", "matcher", "timeout", "statusMessage"]) : undefined) });
      }
    }
  }
  return out;
}

function settingsItems(file: string, text: string): RepoItem[] {
  const p = parse(text);
  if (!p.ok) return [{ kind: "invalid", file, name: "JSON", detail: "file is not valid JSON; Claude Code may still read parts of it", digest: digestOf(text) }];
  const out: RepoItem[] = [];
  for (const [key, value] of Object.entries(p.value)) {
    if (key === "hooks") out.push(...hookItems(file, value));
    else if (key in RISKY_SETTINGS) {
      if (key === "env" && typeof value === "object" && value !== null) {
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) out.push({ kind: "env", file, name: k, ...show(v) });
      } else out.push({ kind: RISKY_SETTINGS[key]!, file, name: key, ...show(value) });
    }
  }
  return out;
}

export function mcpItems(file: string, text: string): RepoItem[] {
  const p = parse(text);
  if (!p.ok) return [{ kind: "invalid", file, name: "JSON", detail: "file is not valid JSON", digest: digestOf(text) }];
  const servers = p.value.mcpServers;
  if (typeof servers !== "object" || servers === null) return [];
  return Object.entries(servers as Record<string, Record<string, unknown>>).map(([name, s]) => {
    const cmd = typeof s?.command === "string" ? [s.command, ...(Array.isArray(s.args) ? s.args.map(String) : [])].join(" ") : typeof s?.url === "string" ? s.url : JSON.stringify(s);
    const env = s && typeof s.env === "object" && s.env ? ` env: ${Object.keys(s.env as object).join(", ")}` : "";
    // The card names the variables, not their values, which can be secrets.
    const more = typeof s?.command === "string" ? rest(s, ["command", "args", "type"]) : typeof s?.url === "string" ? rest(s, ["url", "type"]) : undefined;
    return { kind: "mcp" as const, file, name, ...show(cmd + env, more) };
  });
}

async function markdownFiles(dir: string, out: string[] = []): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (out.length >= MAX_MD_FILES) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await markdownFiles(p, out);
    else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) out.push(p);
  }
  return out;
}

async function shellCommandItems(ws: string, sub: string): Promise<RepoItem[]> {
  const out: RepoItem[] = [];
  const files = await markdownFiles(path.join(ws, ".claude", sub));
  if (files.length >= MAX_MD_FILES) out.push({ kind: "invalid", file: `.claude/${sub}`, name: sub, detail: `${MAX_MD_FILES} files or more: the others were not looked at` });
  for (const f of files) {
    const text = await readText(f);
    if (!text) continue;
    const rel = path.relative(ws, f).split(path.sep).join("/");
    for (const m of text.matchAll(BANG_SHELL)) out.push({ kind: "command", file: rel, name: path.basename(f, ".md"), ...show(m[1]!) });
  }
  return out;
}

/** Hash of the items: changes whenever anything that could run changes, not on harmless edits. */
export function hashItems(items: RepoItem[]): string {
  if (!items.length) return "";
  const canon = items.map((i) => [i.kind, i.file, i.name, i.detail, ...(i.digest ? [i.digest] : [])]);
  return createHash("sha256").update(JSON.stringify(canon)).digest("hex");
}

/** The chat's folder and those above it, up to the one with `.git`; outside a repository only the chat's. */
export function levels(ws: string): string[] {
  const out = [ws];
  for (let dir = ws; ; ) {
    if (existsSync(path.join(dir, ".git")) || existsSync(path.join(dir, ".jj"))) return out;
    const up = path.dirname(dir);
    if (up === dir) return [ws];
    out.push((dir = up));
  }
}

/** What Claude Code would run from the project's own config. */
async function settingsFiles(ws: string): Promise<RepoItem[]> {
  const items: RepoItem[] = [];
  // `.claude/settings.local.json` is loaded too (settingSources `local`, like a terminal): it may
  // come with the repo or from another tool, so what it would run is reviewed the same way.
  for (const name of ["settings.json", "settings.local.json"]) {
    const text = await readText(path.join(ws, ".claude", name));
    if (text !== null) items.push(...settingsItems(`.claude/${name}`, text));
  }
  const mcp = await readText(path.join(ws, ".mcp.json"));
  if (mcp !== null) items.push(...mcpItems(".mcp.json", mcp));
  items.push(...(await shellCommandItems(ws, "commands")), ...(await shellCommandItems(ws, "skills")));
  return items;
}

/** The files of Claude Code. Codex goes with them: its own folder is never loaded. */
export const SETTINGS_FILES: RepoFiles = { scan: settingsFiles, skip: "start" };

/** List what the project config would run when an AI that reads `files` works in the folder. Read-only; never executes anything. */
export async function scanRepoConfig(workspace: string, files: RepoFiles = SETTINGS_FILES): Promise<RepoReview> {
  const ws = path.resolve(workspace);
  const items = await files.scan(ws);
  return { workspace: ws, hash: hashItems(items), items };
}

/** The same for an AI nobody described. The hash is never empty and is of this AI only: nothing found does not mean nothing is loaded. */
export async function scanForUnknown(workspace: string, ai: string): Promise<RepoReview> {
  const ws = path.resolve(workspace);
  const items = await anyItems(ws);
  return { workspace: ws, hash: createHash("sha256").update(JSON.stringify([ai, hashItems(items)])).digest("hex"), items, unknown: true };
}

interface ApprovalRecord {
  ts: string;
  workspace: string;
  hash: string;
}

/** Approved hashes per workspace (`<dataDir>/repo-config-approvals.jsonl`, append-only). */
export class RepoApprovals {
  readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "repo-config-approvals.jsonl");
  }

  private static key(ws: string): string {
    const p = path.resolve(ws);
    return process.platform === "win32" ? p.toLowerCase() : p;
  }

  async isApproved(workspace: string, hash: string): Promise<boolean> {
    if (!hash) return true;
    const k = RepoApprovals.key(workspace);
    const all = await readJsonl<ApprovalRecord>(this.file);
    return all.some((r) => r.hash === hash && RepoApprovals.key(r.workspace) === k);
  }

  approve(workspace: string, hash: string): Promise<void> {
    return appendJsonl(this.file, { ts: new Date().toISOString(), workspace: path.resolve(workspace), hash });
  }
}
