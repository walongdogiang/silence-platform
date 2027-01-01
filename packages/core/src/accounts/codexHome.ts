// Folders of added Codex accounts (T-418.1): `~/.codex-accounts/<id>/`, each one a CODEX_HOME in which Codex itself signed in. Chats are
// shared with the main folder (`~/.codex`), so one goes on under any account; the terminal's login is never written.
// What was measured with Codex 0.178.0: docs/adapters/codex-app-server.md → Nhiều tài khoản.
import { existsSync } from "node:fs";
import { lstat, readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LoginNeeded } from "../backends/types.js";
import { retry } from "../store/retry.js";
import { AccountHomes, holds, keep, MARKER, missing } from "./accountHome.js";
import { replace } from "./vault.js";

export const CODEX_ACCOUNTS_DIR = ".codex-accounts";
/** The chats. Codex's database names a chat's file by the way through the account's folder, so these links outlive the account. */
const CHATS = ["sessions", "archived_sessions"];
/** Says who writes a chat: kept apart, two accounts could write the same one at once. */
const LOCKS = "thread-writer-locks";
/** The pictures Codex made: a chat names them by the same way. */
const PICTURES = "generated_images";
/** Made in the main folder when missing, else Codex makes its own here. Every other folder of the main one is shared as well. */
const LINKS = ["skills", "rules", "prompts", "plugins", "memories", PICTURES];
/** What an account that is gone still leads to. */
const KEPT = [...CHATS, PICTURES];
/**
 * What is the account's own; all else the user has in the main folder comes along (hooks, agents, what a later Codex adds): folders as links,
 * files as copies. Names with a dot in front too (`.credentials.json`: sign-ins of MCP servers, `.sandbox*`, `.tmp`), but for the user's `.env`.
 */
const OWN = new Set(["auth.json", "config.toml", "installation_id", "version.json", "models_cache.json", "slash_command_usage.json", "cap_sid", "cache", "log", "logs", "tmp", "packages", "app-server-control", "app-server-daemon"]);
const own = (name: string): boolean => OWN.has(name) || (name.startsWith(".") && name !== ".env") || /\.(?:sqlite(?:-\w+)?|lock|jsonl|log|tmp)$/.test(name);
/** Settings are small: a larger file is something else. */
const MAX_COPY = 1024 * 1024;
const LOGIN = "auth.json";
/** They would come before the account's own login. A child process gets no variable that is undefined. */
const NO_OTHER_LOGIN = { CODEX_API_KEY: undefined, CODEX_ACCESS_TOKEN: undefined };
/** Codex's ids for its Windows sandbox (no login): with new ones it first gives each of them rights on all of Temp, which takes minutes. */
const SANDBOX_IDS = "cap_sid";

const GONE = "the folder of this Codex account is gone: add the account again in Settings → Accounts, or use another one";

/** Codex on an added account. */
export interface CodexAccount {
  home: string;
  env: NodeJS.ProcessEnv;
}

export class CodexHomes extends AccountHomes {
  constructor(
    coreDir: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    super(coreDir, env.SILENCE_CODEX_ACCOUNTS || path.join(os.homedir(), CODEX_ACCOUNTS_DIR), env.CODEX_HOME || path.join(os.homedir(), ".codex"));
  }

  /** What Codex needs to keep the chats of `folder` with those of the main one. */
  private async envOf(folder: string): Promise<Record<string, string | undefined>> {
    const { database } = accountConfig(await this.mainConfig(), this.main);
    return { CODEX_HOME: this.dir(folder), CODEX_SQLITE_HOME: database ?? (this.env.CODEX_SQLITE_HOME || this.main), ...NO_OTHER_LOGIN };
  }

  /** A new folder to sign in to. Codex makes its database whenever it starts, so the settings and the environment are there before. */
  async signInFolder(): Promise<{ folder: string; env: Record<string, string | undefined> }> {
    const folder = await this.create();
    await this.bringConfig(this.dir(folder));
    return { folder, env: await this.envOf(folder) };
  }

  private async bringConfig(dir: string): Promise<void> {
    await keep(path.join(dir, "config.toml"), accountConfig(await this.mainConfig(), this.main).text);
  }

  /** The folder brought up to date, and the environment to start Codex with. */
  async open(folder: string): Promise<CodexAccount> {
    const home = await this.prepare(folder);
    return { home, env: { ...this.env, ...(await this.envOf(folder)) } };
  }

  private async mainConfig(): Promise<string> {
    return (await readFile(path.join(this.main, "config.toml"), "utf8").catch(missing)) ?? "";
  }

  protected async bring(folder: string): Promise<string> {
    const dir = this.dir(folder);
    if (!(await this.ours(folder)) || (await this.left(folder))) throw new LoginNeeded("the folder of the Codex account is gone", GONE);
    // Empty at each start of Codex, so what it made here itself is no chat and not worth keeping.
    const locks = await lstat(path.join(dir, LOCKS)).catch(missing);
    if (locks && !locks.isSymbolicLink()) await rm(path.join(dir, LOCKS), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    for (const name of [...CHATS, LOCKS]) await this.link(dir, name);
    await this.bringConfig(dir);
    const entries = (await readdir(this.main)).filter((name) => !own(name) && ![...CHATS, LOCKS].includes(name));
    const kinds = await Promise.all(entries.map((name) => stat(path.join(this.main, name)).catch(() => null)));
    const folders = entries.filter((_, n) => kinds[n]?.isDirectory());
    for (const name of new Set([...LINKS, ...folders])) await this.link(dir, name).catch((e: unknown) => console.warn(`[core] Codex account: "${name}" is not shared: ${e instanceof Error ? e.message : String(e)}`));
    await this.bringFiles(dir, entries.filter((_, n) => kinds[n]?.isFile() && kinds[n]!.size <= MAX_COPY));
    await this.bringSandboxIds(dir).catch((e: unknown) => console.warn(`[core] Codex account: sandbox ids not shared: ${e instanceof Error ? e.message : String(e)}`));
    return dir;
  }

  /** Copies of the main folder's files; one that is gone there goes here too (a hook the user took out must not run on). */
  private async bringFiles(dir: string, names: string[]): Promise<void> {
    const marker = path.join(dir, MARKER);
    const { copied = [] } = JSON.parse(await readFile(marker, "utf8")) as { copied?: string[] };
    // Named before they are made: a start cut short leaves no copy that nobody knows of.
    await keep(marker, JSON.stringify({ core: this.coreDir, copied: [...new Set([...copied, ...names])] }));
    const warned = (name: string) => (e: unknown) => {
      console.warn(`[core] Codex account: "${name}" is not as in the main folder: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    };
    // One that is held stays known, and goes at the next start.
    const held: string[] = [];
    for (const name of copied) if (!names.includes(name) && !(await rm(path.join(dir, name), { force: true, maxRetries: 3, retryDelay: 100 }).then(() => true, warned(name)))) held.push(name);
    for (const name of names)
      // Any file may lie there: one that is held or just went must not keep Codex from starting.
      await this.copy(name, dir).catch(warned(name));
    await keep(marker, JSON.stringify({ core: this.coreDir, copied: [...names, ...held] }));
  }

  private async copy(name: string, dir: string): Promise<void> {
    const file = path.join(dir, name);
    const text = await readFile(path.join(this.main, name));
    if (!(await readFile(file).catch(missing))?.equals(text)) await retry(() => replace(file, text));
  }

  /** The main folder's ids go before the account's own; those it made for other workspaces stay. */
  private async bringSandboxIds(dir: string): Promise<void> {
    const main = await readFile(path.join(this.main, SANDBOX_IDS), "utf8").catch(missing);
    if (main === null) return;
    const file = path.join(dir, SANDBOX_IDS);
    await keep(file, mergeIds(main, await readFile(file, "utf8").catch(missing)));
  }

  /** The account was removed, and what stays of its folder only leads to the chats. */
  private async left(folder: string): Promise<boolean> {
    try {
      return (JSON.parse(await readFile(path.join(this.dir(folder), MARKER), "utf8")) as { gone?: unknown }).gone === true;
    } catch {
      return false;
    }
  }

  /** Remove the account's folder: its login first. Links to the chats and pictures stay when it ever ran, see `CHATS`. */
  async remove(folder: string): Promise<void> {
    if (!(await this.ours(folder))) return;
    const dir = this.dir(folder);
    await rm(path.join(dir, LOGIN), { force: true, maxRetries: 5, retryDelay: 200 });
    const entries = await readdir(dir, { withFileTypes: true });
    const ran = entries.some((e) => CHATS.includes(e.name) && e.isSymbolicLink());
    const stays = (name: string) => ran && KEPT.includes(name);
    for (const e of entries) if (e.isSymbolicLink() && !stays(e.name)) await unlink(path.join(dir, e.name));
    const rest: string[] = [];
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.name === MARKER || (e.isSymbolicLink() && stays(e.name))) continue;
      if (e.isSymbolicLink()) throw new Error(`${dir} still has links: not removed`);
      rest.push(e.name);
    }
    // A folder that would have been shared, had the main one had it: what is in it is the user's.
    for (const name of rest) if (!own(name) && name !== LOCKS && (await holds(path.join(dir, name)))) await this.carry(path.join(dir, name), path.join(this.main, name));
    const held = (await Promise.allSettled(rest.map((name) => rm(path.join(dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })))).find((r) => r.status === "rejected");
    if (held) throw held.reason;
    if (!ran) return rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    for (const name of KEPT) await this.link(dir, name);
    if (!(await this.left(folder))) await writeFile(path.join(dir, MARKER), JSON.stringify({ core: this.coreDir, gone: true }));
  }
}

/** Codex made a database in the account's folder: it does not take `CODEX_SQLITE_HOME`, and chats would be kept apart. */
export async function ownDatabase(home: string): Promise<boolean> {
  return (await readdir(home).catch(() => [] as string[])).some((n) => /^state_\d+\.sqlite$/.test(n));
}

/** Of each line: whether a setting or a table may start in it, which is not so inside a text or a list of several lines; `top` = lines before the first table. */
function readLines(lines: readonly string[]): { starts: boolean[]; top: number } {
  const starts: boolean[] = [];
  let top = lines.length;
  let text = "";
  let depth = 0;
  for (const [n, line] of lines.entries()) {
    starts.push(!text && depth === 0);
    if (starts[n] && /^\s*\[/.test(line)) {
      top = Math.min(top, n);
      continue;
    }
    for (let i = 0; i < line.length; ) {
      if (text) {
        if (text.startsWith('"') && line[i] === "\\") i += 2;
        else if (line.startsWith(text, i)) {
          i += text.length;
          text = "";
        } else i++;
        continue;
      }
      const c = line[i]!;
      if (c === "#") break;
      if (c === '"' || c === "'") {
        text = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
        i += text.length;
        continue;
      }
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth = Math.max(0, depth - 1);
      i++;
    }
    // Only a text with three quotes goes on in the next line.
    if (text.length === 1) text = "";
  }
  return { starts, top };
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'[^']*'`;
const valueOf = (quoted: string): string | undefined => {
  if (quoted.startsWith("'")) return quoted.slice(1, -1);
  try {
    return JSON.parse(quoted) as string;
  } catch {
    return undefined;
  }
};

/**
 * The user's settings for an account's folder; `main` = the folder they are written for.
 * - The login in the account's own file: the system keyring has one place for all.
 * - `database`: where they put it. Codex takes a relative path from its own folder, so that goes into the environment instead.
 * - Other files they name relative to `main` are named in full.
 */
export function accountConfig(toml: string, main: string): { text: string; database?: string } {
  const lines = toml.replace(/^\uFEFF/, "").split(/\r?\n/);
  const { starts, top } = readLines(lines);
  let database: string | undefined;
  const out = ['cli_auth_credentials_store = "file"'];
  for (const [i, line] of lines.entries()) {
    if (!starts[i]) {
      out.push(line);
      continue;
    }
    if (i < top && /^\s*["']?cli_auth_credentials_store["']?\s*=/.test(line)) continue;
    const m = new RegExp(String.raw`^(\s*["']?([\w.-]+)["']?\s*=\s*)(${STRING})(\s*(?:#.*)?)$`).exec(line);
    const value = m ? valueOf(m[3]!) : undefined;
    if (i < top && m?.[2] === "sqlite_home" && value) {
      database = /^~(?=[\\/]|$)/.test(value) ? path.join(os.homedir(), value.slice(1)) : path.resolve(main, value);
      continue;
    }
    const full = value && /_(?:file|dir|path|json)$/.test(m![2]!) && !/^~/.test(value) && !path.isAbsolute(value) && existsSync(path.join(main, value));
    out.push(full ? `${m![1]}${JSON.stringify(path.join(main, value))}${m![4]}` : line);
  }
  return { text: out.join("\n"), ...(database ? { database } : {}) };
}

/** `main` with the workspaces only `mine` knows; whatever is no such file → as the main folder has it. */
export function mergeIds(main: string, mine: string | null): string {
  try {
    const [a, b] = [JSON.parse(main) as Record<string, unknown>, JSON.parse(mine ?? "{}") as Record<string, unknown>];
    const map = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
    const out: Record<string, unknown> = { ...a };
    for (const [k, v] of Object.entries(b)) if (map(v) && map(a[k])) out[k] = { ...v, ...(a[k] as Record<string, unknown>) };
    return JSON.stringify(out);
  } catch {
    return main;
  }
}
