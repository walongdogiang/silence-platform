// What a repository can carry for an AI that nobody described (T-367.7; docs/security/permissions.md → Cấu hình repo và MCP). The core does not
// know what such an AI loads by itself, so it reads nothing INTO these files: it only notes which there are and what is in them, and the user
// is asked about the repository once for each AI, and again when one of them changes.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { levels, type RepoItem } from "./review.js";

/** Files of AIs and MCP that have no dot in front. */
const NAMED = new Set(["mcp.json", "mcp_config.json", "opencode.json", "opencode.jsonc", "crush.json", "gemini-extension.json"]);
/** Nothing an AI would start is in these, and some change with every commit. */
const NEVER = new Set([".git", ".jj", ".hg", ".svn", "node_modules", ".gitignore", ".gitattributes", ".editorconfig"]);
/** Looks like configuration: noted also when git ignores it. */
const CONFIG = /mcp|hook|^settings|^config\./i;
const isConfig = (name: string) => CONFIG.test(name) || NAMED.has(name.toLowerCase());
/** So many are read; of the others name, size and time are watched. The walk itself has no limit: what it did not reach could change unseen. */
const MAX_FILES = 5000;
/** Read in pieces, and with its line ends as they are. */
const BIG = 2_000_000;

const key = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/** Output of git, or null: no repository, no git, an error. */
function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-c", "core.fsmonitor=false", ...args], { cwd, timeout: 20_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, out) => resolve(err ? null : out));
  });
}

interface Known {
  /** Files and folders that git ignores and does not track: caches, and what an AI keeps for itself. No pull brings them. */
  ignored: Set<string>;
  tracked: (file: string) => boolean;
  /** Other checkouts of this repository, which may lie below a dot folder. */
  checkouts: Set<string>;
}

async function askGit(top: string, entries: string[]): Promise<Known> {
  const none: Known = { ignored: new Set(), tracked: () => false, checkouts: new Set() };
  if (!entries.length) return none;
  const specs = entries.map((e) => `:(literal)${path.relative(top, e).split(path.sep).join("/")}`);
  const list = async (args: string[]) => (await git(top, ["ls-files", "-z", ...args, "--", ...specs]))?.split("\0").filter(Boolean).map((f) => key(path.resolve(top, f)));
  const [ignored, tracked, trees] = await Promise.all([list(["-o", "-i", "--exclude-standard", "--directory"]), list([]), git(top, ["worktree", "list", "--porcelain"])]);
  const inGit = new Set(tracked ?? []);
  const here = await real(top);
  const others = (trees ?? "").split(/\r?\n/).flatMap((l) => (l.startsWith("worktree ") ? [l.slice(9)] : []));
  return {
    // Without the list of what git tracks nothing is left out.
    ignored: new Set(tracked ? (ignored ?? []) : []),
    tracked: (f) => inGit.has(key(f)),
    checkouts: new Set((await Promise.all(others.map(real))).filter((p) => p !== here)),
  };
}

const real = async (p: string) => key(await realpath(p).catch(() => path.resolve(p)));

/** Files worth noting below the dot entries of `dirs`, those that look like configuration first. */
async function collect(entries: string[], known: Known): Promise<string[]> {
  const files: string[] = [];
  const seen = new Set<string>();
  const walk = async (p: string, inIgnored: boolean): Promise<void> => {
    const name = path.basename(p).toLowerCase();
    if (NEVER.has(name)) return;
    const st = await stat(p).catch(() => null);
    const off = inIgnored || known.ignored.has(key(p));
    if (!st?.isDirectory()) {
      if (!off || isConfig(name)) files.push(p);
      return;
    }
    // Of an ignored folder only what lies directly in it.
    if (inIgnored || (name === "workflows" && path.basename(path.dirname(p)).toLowerCase() === ".github")) return;
    const where = await real(p); // links are followed, once
    if (seen.has(where) || known.checkouts.has(where)) return;
    seen.add(where);
    for (const n of (await readdir(p).catch(() => [] as string[])).sort()) await walk(path.join(p, n), off);
  };
  for (const e of entries) await walk(e, false);
  const first = (f: string) => (isConfig(path.basename(f)) ? 0 : 1);
  return files.sort((a, b) => first(a) - first(b) || (a < b ? -1 : 1));
}

/** What is in a file; the line ends of text do not count, as a worktree of the same commit may have others. */
async function digest(file: string, without?: string): Promise<string | null> {
  const h = createHash("sha256");
  try {
    if ((await stat(file)).size > BIG) {
      for await (const part of createReadStream(file)) h.update(part as Buffer);
      return h.digest("hex");
    }
    let text = (await readFile(file)).toString("latin1").replace(/\r\n/g, "\n");
    if (without) {
      try {
        const v = JSON.parse(text.replace(/^\u00EF\u00BB\u00BF/, "")) as Record<string, unknown>;
        delete v[without];
        if (!Object.keys(v).length) return "";
        text = JSON.stringify(v);
      } catch {
        // not JSON: all of it counts
      }
    }
    return h.update(text, "latin1").digest("hex");
  } catch {
    return null;
  }
}

/** Everything in the repository that an unknown AI might take its configuration from, by path only: what is in there may be a key. */
export async function anyItems(ws: string): Promise<RepoItem[]> {
  const dirs = levels(ws);
  const top = dirs.at(-1)!;
  const entries: string[] = [];
  for (const dir of dirs) {
    for (const n of (await readdir(dir).catch(() => [] as string[])).sort()) if (n.startsWith(".") || NAMED.has(n.toLowerCase())) entries.push(path.join(dir, n));
  }
  const known = await askGit(top, entries.filter((e) => !NEVER.has(path.basename(e).toLowerCase())));
  const files = await collect(entries, known);
  const rel = (p: string) => path.relative(ws, p).split(path.sep).join("/");
  const items: RepoItem[] = [];
  const read = files.slice(0, MAX_FILES);
  for (let i = 0; i < read.length; i += 64) {
    items.push(
      ...(await Promise.all(
        read.slice(i, i + 64).map(async (f): Promise<RepoItem[]> => {
          const file = rel(f);
          // "Always allow" of the core goes into this file of the machine; as part of the repository it counts whole.
          const own = file.endsWith(".claude/settings.local.json") && !known.tracked(f);
          const d = await digest(f, own ? "permissions" : undefined);
          if (d === "") return [];
          return [d === null ? { kind: "invalid", file, name: path.basename(f), detail: "file cannot be read" } : { kind: "file", file, name: path.basename(f), detail: "", digest: d }];
        }),
      )).flat(),
    );
  }
  const left = files.slice(MAX_FILES);
  if (left.length) {
    const h = createHash("sha256");
    for (let i = 0; i < left.length; i += 64) {
      const facts = await Promise.all(left.slice(i, i + 64).map(async (f) => [rel(f), await stat(f).then((s) => [s.size, s.mtimeMs], () => null)]));
      h.update(JSON.stringify(facts));
    }
    items.push({ kind: "invalid", file: ".", name: "files", detail: `more than ${MAX_FILES} files: of the others only name, size and time are watched`, digest: h.digest("hex") });
  }
  return items;
}
