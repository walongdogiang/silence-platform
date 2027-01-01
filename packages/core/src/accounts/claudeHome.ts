// Folders of added Claude accounts (T-227.3): `~/.claude-accounts/<id>/`, each one a CLAUDE_CONFIG_DIR in which Claude Code itself keeps
// that account's login; nothing here opens the login file. History, memory, skills and the like are links to the main folder
// (`~/.claude`), so a chat goes on under any account. Removing such a folder must never reach what the links lead to.
// Not in the core's data: Claude writes its memory through this path, and the core's data is closed to every AI (`POLICY_TAMPER`).
import { appendFile, readdir, readFile, rm, stat, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LoginNeeded } from "../backends/types.js";
import { retry } from "../store/retry.js";
import { AccountHomes, holds, keep, MARKER, missing, real } from "./accountHome.js";
import { replace } from "./vault.js";

export const CLAUDE_ACCOUNTS_DIR = ".claude-accounts";
/** Shared with the main folder, and made there when missing: else Claude makes its own here, which the main account never sees. */
const LINKS = ["projects", "skills", "plans", "agents", "agent-memory", "commands", "plugins", "rules", "output-styles"];

export class ClaudeHomes extends AccountHomes {
  constructor(coreDir: string, env: NodeJS.ProcessEnv = process.env) {
    super(coreDir, env.SILENCE_CLAUDE_ACCOUNTS || path.join(os.homedir(), CLAUDE_ACCOUNTS_DIR), env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"));
  }

  protected async bring(folder: string): Promise<string> {
    const dir = this.dir(folder);
    // Gone (removed by hand): Claude would make a new one without the history, signed out.
    if (!(await this.ours(folder))) throw new LoginNeeded("the folder of the Claude account is gone", "the folder of this Claude account is gone: add the account again in Settings → Accounts, or use another one");
    // The main file cannot be written: the rules stay here, where this Claude reads them.
    if (await this.bringRules(dir).then(() => true, warn("CLAUDE.md"))) await keep(path.join(dir, "CLAUDE.md"), `${this.importLine}\n`);
    // Before the links: `cleanupPeriodDays` in it says how long Claude keeps the history that `projects` leads to.
    const settings = await wholeJson(path.join(this.main, "settings.json"));
    if (settings === null) await rm(path.join(dir, "settings.json"), { force: true });
    else await keep(path.join(dir, "settings.json"), settings);
    // Without the shared history chats would be lost; anything else that cannot be shared must not keep Claude from starting.
    for (const name of LINKS)
      await this.link(dir, name).catch((e: unknown) => {
        if (name === "projects") throw e;
        warn(name)(e);
      });
    return dir;
  }

  private get importLine(): string {
    return `@${path.join(this.main, "CLAUDE.md").replaceAll("\\", "/").replaceAll(" ", "\\ ")}`;
  }

  /** What was written into the account's `CLAUDE.md` (for the Claude that runs there, the user's own) goes to the end of the main one. */
  private async bringRules(dir: string): Promise<void> {
    const text = await readFile(path.join(dir, "CLAUDE.md"), "utf8").catch(missing);
    const added = (text ?? "").split(/\r?\n/).filter((l) => l.trim() !== this.importLine).join("\n").trim();
    if (!added) return;
    const file = path.join(this.main, "CLAUDE.md");
    const now = (await readFile(file, "utf8").catch(missing)) ?? "";
    // Whole lines: a rule that is only a part of an older one is new.
    if (`\n${now.replaceAll("\r\n", "\n")}\n`.includes(`\n${added}\n`)) return;
    // Added in place, not by a rename: the file may be a link into the user's dotfiles.
    await retry(() => appendFile(file, `${!now.trim() ? "" : now.endsWith("\n") ? "\n" : "\n\n"}${added}\n`));
  }

  protected override async link(dir: string, name: string): Promise<void> {
    // `sessions/personal.ts` links the user's own styles there only while the name is free.
    if (name === "output-styles" && (await stat(path.join(this.main, name)).catch(() => null)) === null && !(await holds(path.join(dir, name)))) return;
    await super.link(dir, name);
  }

  /** Signed in to the same account again: the MCP servers the user added for it go along (`.claude.json` holds no token). */
  async succeed(old: string, next: string): Promise<void> {
    const read = async (folder: string) => JSON.parse(await readFile(path.join(this.dir(folder), ".claude.json"), "utf8")) as { mcpServers?: Record<string, unknown> };
    const { mcpServers } = await read(old);
    if (!mcpServers || Object.keys(mcpServers).length === 0) return;
    const now = await read(next);
    await retry(() => replace(path.join(this.dir(next), ".claude.json"), JSON.stringify({ ...now, mcpServers: { ...mcpServers, ...now.mcpServers } }, null, 2)));
  }

  /** Delete an account's folder: its links first, by themselves, then the rest once no link is left in it. */
  async remove(folder: string): Promise<void> {
    const dir = this.dir(folder);
    if (!(await this.ours(folder))) return;
    // The login before all else: whatever fails below, the account is signed out here.
    await rm(path.join(dir, ".credentials.json"), { force: true, maxRetries: 5, retryDelay: 200 });
    for (const e of await readdir(dir, { withFileTypes: true })) if (e.isSymbolicLink()) await unlink(path.join(dir, e.name));
    if ((await readdir(dir, { withFileTypes: true })).some((e) => e.isSymbolicLink())) throw new Error(`${dir} still has links: not removed`);
    // What was written under a shared name while it was no link belongs to the user. It stays when it cannot be moved; the login goes anyway.
    const stay = new Set<string>();
    await this.bringRules(dir).catch(() => stay.add("CLAUDE.md"));
    for (const name of LINKS)
      if (await holds(path.join(dir, name))) await this.carry(path.join(dir, name), path.join(this.main, name)).catch(() => stay.add(name));
    // The marker last: a removal cut short is finished by the next sweep. One file that is held does not keep the others (the login).
    const rest = (await readdir(dir)).filter((name) => name !== MARKER && !stay.has(name));
    const held = (await Promise.allSettled(rest.map((name) => rm(path.join(dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })))).find((r) => r.status === "rejected");
    if (held) throw held.reason;
    if (stay.size) throw new Error(`${dir}: could not move ${[...stay].join(", ")} to ${this.main}`);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

}

const warn = (name: string) => (e: unknown): false => {
  console.warn(`[core] Claude account: "${name}" is not shared: ${e instanceof Error ? e.message : String(e)}`);
  return false;
};

/** The file's text, read again when it was caught half-written; damaged for good → as it is, like the main folder's own Claude reads it. */
async function wholeJson(file: string): Promise<string | null> {
  for (let i = 0; ; i++) {
    const text = await readFile(file, "utf8").catch(missing);
    if (text === null || i >= 3) return text;
    try {
      JSON.parse(text.replace(/^\uFEFF/, ""));
      return text;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/**
 * `file` as the main folder names it, when it lies behind one of the links of account folder `dir`: the rules for Claude's plans, skills
 * and memory know that path only. Unchanged when the link does not lead there now.
 */
export async function asInMain(file: string, dir: string, main: string): Promise<string> {
  const rel = path.relative(dir, path.resolve(file));
  const [name, ...rest] = rel.split(path.sep);
  if (!name || path.isAbsolute(rel) || !LINKS.includes(name)) return file;
  const at = await real(path.join(dir, name));
  return at !== null && at === (await real(path.join(main, name))) ? path.join(main, name, ...rest) : file;
}
