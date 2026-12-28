// What a repository can carry for an AI that nobody described (T-367.7; docs/security/permissions.md → Cấu hình repo và MCP). The core does not
// know what such an AI loads by itself, so it reads nothing INTO these files: it only notes which there are and what is in them, and the user
// is asked about the repository once for each AI, and again when one of them changes.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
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

export interface Seen {
  path: string;
  /** What it was when it was found; null: it could not be looked at. */
  st: Stats | null;
}

interface Found {
  files: Seen[];
  /** Links, with where they lead. One is noted by itself: what it leads to may have been seen on another way, or lie outside. */
  links: Array<{ link: string; to: string }>;
}

/** Files worth noting below the dot entries, those that look like configuration first. Links are followed inside the repository only. */
async function collect(top: string, entries: string[], known: Known): Promise<Found> {
  const files: Seen[] = [];
  const links: Found["links"] = [];
  const seen = new Set<string>();
  const root = await real(top);
  const walk = async (p: string, inIgnored: boolean): Promise<void> => {
    const name = path.basename(p).toLowerCase();
    if (NEVER.has(name)) return;
    const off = inIgnored || known.ignored.has(key(p));
    const own = await lstat(p).catch(() => null);
    const link = own?.isSymbolicLink() ?? false;
    const st = link ? await stat(p).catch(() => null) : own;
    const where = link || st?.isDirectory() ? await real(p) : "";
    const inside = where === root || where.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
    if (link && (!off || isConfig(name) || st?.isDirectory())) links.push({ link: p, to: inside ? path.relative(root, where) : where });
    if (!st?.isDirectory()) {
      // What lies outside is not the repository's, and is not read: the link itself is noted.
      if ((!off || isConfig(name)) && !(link && !inside)) files.push({ path: p, st });
      return;
    }
    // Of an ignored folder only what lies directly in it.
    if (inIgnored || (link && !inside) || (name === "workflows" && path.basename(path.dirname(p)).toLowerCase() === ".github")) return;
    const once = `${off} ${where}`;
    if (seen.has(once) || known.checkouts.has(where)) return;
    seen.add(once);
    for (const n of (await readdir(p).catch(() => [] as string[])).sort()) await walk(path.join(p, n), off);
  };
  for (const e of entries) await walk(e, false);
  const first = (f: Seen) => (isConfig(path.basename(f.path)) ? 0 : 1);
  return { files: files.sort((a, b) => first(a) - first(b) || (a.path < b.path ? -1 : 1)), links };
}

/** What is in a file; the line ends of text do not count, as a worktree of the same commit may have others. */
export async function digest({ path: file, st }: Seen, without?: string): Promise<string | null> {
  if (!st?.isFile()) return null; // gone, or a pipe or a device, which has no end
  const h = createHash("sha256");
  const f = await open(file, "r").catch(() => null);
  if (!f) return null;
  try {
    // Read what was found, not what another program put in its place since: a link to the outside, say.
    const now = await f.stat();
    if (!now.isFile() || now.ino !== st.ino || now.dev !== st.dev) return null;
    if (now.size > BIG) {
      for await (const part of f.createReadStream({ autoClose: false })) h.update(part as Buffer);
      return h.digest("hex");
    }
    let text = (await f.readFile()).toString("latin1").replace(/\r\n/g, "\n");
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
  } finally {
    await f.close().catch(() => undefined);
  }
}

/** Everything in the repository that an unknown AI might take its configuration from, by path only: what is in there may be a key. */
export async function anyItems(ws: string, max = MAX_FILES): Promise<RepoItem[]> {
  const dirs = levels(ws);
  const top = dirs.at(-1)!;
  const entries: string[] = [];
  for (const dir of dirs) {
    for (const n of (await readdir(dir).catch(() => [] as string[])).sort()) if (n.startsWith(".") || NAMED.has(n.toLowerCase())) entries.push(path.join(dir, n));
  }
  // Not the links: git may walk into one, and round in a circle.
  const own = await Promise.all(entries.map(async (e) => !NEVER.has(path.basename(e).toLowerCase()) && !(await lstat(e).catch(() => null))?.isSymbolicLink()));
  const known = await askGit(top, entries.filter((_, i) => own[i]));
  const { files, links } = await collect(top, entries, known);
  const rel = (p: string) => path.relative(ws, p).split(path.sep).join("/");
  const root = await realpath(top).catch(() => top);
  const items = links.map(({ link, to }): RepoItem => ({ kind: "file", file: rel(link), name: path.basename(link), detail: `link to ${to || "."}` }));
  const read = files.slice(0, max);
  for (let i = 0; i < read.length; i += 64) {
    items.push(
      ...(await Promise.all(
        read.slice(i, i + 64).map(async (seen): Promise<RepoItem[]> => {
          const f = seen.path;
          const file = rel(f);
          // "Always allow" of the core goes into this file of the machine; as part of the repository it counts whole.
          // Reached over a link it counts whole too: git knows it under another name.
          const own = file.endsWith(".claude/settings.local.json") && !known.tracked(f) && (await real(f)) === key(path.join(root, path.relative(top, f)));
          const d = await digest(seen, own ? "permissions" : undefined);
          if (d === "") return [];
          return [d === null ? { kind: "invalid", file, name: path.basename(f), detail: "file cannot be read" } : { kind: "file", file, name: path.basename(f), detail: "", digest: d }];
        }),
      )).flat(),
    );
  }
  const left = files.slice(max);
  if (left.length) {
    const h = createHash("sha256");
    for (let i = 0; i < left.length; i += 64) {
      const facts = left.slice(i, i + 64).map((f) => [rel(f.path), f.st && [f.st.size, f.st.mtimeMs]]);
      h.update(JSON.stringify(facts));
    }
    items.push({ kind: "invalid", file: ".", name: "files", detail: `more than ${max} files: of the others only name, size and time are watched`, digest: h.digest("hex") });
  }
  return items;
}
