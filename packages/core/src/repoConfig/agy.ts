// What a repository can make agy run without asking (T-326; agy 1.6.0, 2026-12-25; docs/adapters/agy-acp.md → Cấu hình của repo).
// `agy acp` trusts every folder: hooks and MCP servers of the four folders below start with the first message. Only what is known
// to be text (skills, rules, Markdown) goes without review; anything else is listed, so a kind of file a later agy adds is asked about.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { hookItems, mcpItems, type RepoItem } from "./review.js";

/** agy reads all four, in the chat's folder and in each one above it up to the top of the repository. */
const FOLDERS = [".agents", ".agent", "_agents", "_agent"];
/** Text for the model, and `teamwork`, where agy keeps the notes of its own subagents. */
const TEXT = new Set(["skills", "rules", "skills.json", "rules.json", "teamwork"]);
/** Lists of folders elsewhere that agy loads as if they were in here. */
const LISTS = new Set(["plugins.json", "agents.json", "workflows.json"]);
const MAX_FILES = 2000;
const MAX_DETAIL = 300;

const cut = (s: string) => (s.length > MAX_DETAIL ? `${s.slice(0, MAX_DETAIL)}…` : s);
/** Line ends do not count: a worktree of the same commit may have others. */
const text = (b: Buffer) => b.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const sha = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** The chat's folder and those above it, up to the one with `.git`; outside a repository only the chat's. */
function levels(ws: string): string[] {
  const out = [ws];
  for (let dir = ws; ; ) {
    if (existsSync(path.join(dir, ".git")) || existsSync(path.join(dir, ".jj"))) return out;
    const up = path.dirname(dir);
    if (up === dir) return [ws];
    out.push((dir = up));
  }
}

/** Every file below `dir` (links followed), without `node_modules` and `.git`. */
async function filesIn(dir: string, out: string[] = []): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  for (const name of names.sort()) {
    if (out.length >= MAX_FILES) break;
    if (name === "node_modules" || name === ".git") continue;
    const p = path.join(dir, name);
    const st = await stat(p).catch(() => null);
    if (st?.isDirectory()) await filesIn(p, out);
    else out.push(p);
  }
  return out;
}

class Scan {
  readonly items: RepoItem[] = [];
  private readonly seen = new Set<string>();

  constructor(private readonly ws: string) {}

  private rel(p: string): string {
    return path.relative(this.ws, p).split(path.sep).join("/") || ".";
  }

  /** One file: what it starts when that is known, else that it is there. */
  private async file(p: string, digest?: string): Promise<void> {
    const file = this.rel(p);
    const name = path.basename(p).toLowerCase();
    let body: string;
    try {
      body = text(await readFile(p));
    } catch {
      this.items.push({ kind: "invalid", file, name, detail: "file cannot be read" });
      return;
    }
    const add = (found: RepoItem[]): void => void this.items.push(...found.map((i) => ({ ...i, digest: digest ?? sha([body]) })));
    if (name === "mcp_config.json") {
      const found = mcpItems(file, body);
      return add(found.length ? found : [{ kind: "mcp", file, name, detail: cut(body) }]);
    }
    if (name === "hooks.json") {
      // `{ "<name>": { "<event>": [...], "enabled"?: boolean } }`
      try {
        const groups = Object.entries(JSON.parse(body) as Record<string, unknown>);
        const found = groups.flatMap(([group, events]) => hookItems(file, events).map((i) => ({ ...i, name: `${group} · ${i.name}` })));
        return add(found.length ? found : [{ kind: "hook", file, name, detail: cut(body) }]);
      } catch {
        return add([{ kind: "invalid", file, name: "JSON", detail: "file is not valid JSON" }]);
      }
    }
    const kind = name === "config.json" ? "env" : "plugin";
    add([{ kind, file, name, detail: cut(body) }]);
  }

  /** A folder that is loaded as a whole: one item for it, and one for each thing in it that is known to start a program. */
  private async folder(dir: string, kind: "plugin" | "agent"): Promise<void> {
    if (this.seen.has(dir)) return;
    this.seen.add(dir);
    const files = await filesIn(dir);
    const bodies = await Promise.all(files.map((f) => readFile(f).then(text, () => "?")));
    const digest = sha(files.flatMap((f, i) => [path.relative(dir, f).split(path.sep).join("/"), bodies[i]!]));
    const more = files.length >= MAX_FILES ? `more than ${MAX_FILES} files, not all of them checked: ` : "";
    this.items.push({ kind, file: this.rel(dir), name: path.basename(dir), detail: cut(more + files.map((f) => path.relative(dir, f).split(path.sep).join("/")).join(", ")), digest });
    for (const f of files) if (["hooks.json", "mcp_config.json"].includes(path.basename(f).toLowerCase())) await this.file(f, digest);
  }

  /** `.agents` or one of its other names. */
  async agents(root: string): Promise<void> {
    const names = await readdir(root).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") this.items.push({ kind: "invalid", file: this.rel(root), name: path.basename(root), detail: "folder cannot be read" });
      return [] as string[];
    });
    for (const n of names.sort()) {
      const name = n.toLowerCase();
      const p = path.join(root, n);
      const dir = (await stat(p).catch(() => null))?.isDirectory() ?? false;
      if (TEXT.has(name) || (!dir && name.endsWith(".md"))) continue;
      if (!dir) {
        await this.file(p);
        if (LISTS.has(name)) await this.listed(p, name === "agents.json" ? "agent" : "plugin");
      } else if (name === "plugins") {
        for (const one of (await readdir(p).catch(() => [] as string[])).sort()) await this.folder(path.join(p, one), "plugin");
      } else if (name === "workflows") {
        // Markdown workflows are text; the others are Python.
        if ((await filesIn(p)).some((f) => !f.toLowerCase().endsWith(".md"))) await this.folder(p, "plugin");
      } else await this.folder(p, name === "agents" ? "agent" : "plugin");
    }
  }

  /** The folders a list names, wherever they are. */
  private async listed(list: string, kind: "plugin" | "agent"): Promise<void> {
    const found: string[] = [];
    try {
      JSON.parse(text(await readFile(list)), (key, v: unknown) => {
        if (key === "path" && typeof v === "string") found.push(v);
        return v;
      });
    } catch {
      return; // the list itself is an item already
    }
    for (const f of found) {
      const p = path.resolve(path.dirname(list), f);
      if ((await stat(p).catch(() => null))?.isDirectory()) await this.folder(p, kind);
    }
  }

  /** `.gemini/config.json` sets environment variables, and names a folder of customizations. */
  async gemini(dir: string): Promise<void> {
    const p = path.join(dir, ".gemini", "config.json");
    if (existsSync(p)) await this.file(p);
  }
}

/** Everything in the repository that agy would run, or load in order to run it. Reads only. */
export async function agyItems(ws: string): Promise<RepoItem[]> {
  const scan = new Scan(ws);
  for (const dir of levels(ws)) {
    for (const f of FOLDERS) await scan.agents(path.join(dir, f));
    await scan.gemini(dir);
  }
  return scan.items;
}
