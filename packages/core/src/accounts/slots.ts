// Where each CLI keeps its login (T-227), and who that login is. A slot never returns a token to a
// caller that shows or logs it: `read` feeds the store, `identity` returns labels only.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AGY_ACCOUNT_FILE, AGY_FILE_LOGIN, AGY_PLAIN_TOKEN_FILE, AGY_SESSION_FILE, AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { loginDemand } from "../backends/agy/verify.js";
import { claudeEnv } from "../backends/claude/env.js";
import { LoginNeeded } from "../backends/types.js";
import { findTools } from "../jobs/tools.js";
import { retry } from "../store/retry.js";
import { ClaudeHomes } from "./claudeHome.js";
import { type CodexAccount, CodexHomes } from "./codexHome.js";
import { LoginRefused } from "./login.js";
import { type AccountProfile, claudeProfile, codexProfile, jwtPayload } from "./profile.js";
import { replace } from "./vault.js";

export interface Identity {
  /** Stable id of the account (not a secret): saves a login back into the right entry. */
  key: string;
  email?: string;
  folder?: string;
}

export interface LoginFolder {
  dir: string;
  drop: () => Promise<void>;
  env?: Record<string, string | undefined>;
}

export type SharedWho = { email?: string; signedOut?: boolean; key?: string };

export interface CredentialSlot {
  readonly cli: string;
  /** null = this CLI's login can be swapped; else why not (shown in Settings). */
  readonly unsupported: string | null;
  /** The login file now, or null when the CLI is not logged in. */
  read(): Promise<Buffer | null>;
  write(data: Buffer): Promise<void>;
  /** `Identity.key` of the account chosen in Studio, also when the CLI dropped its login and `read` has none. */
  chosen?(): Promise<string | undefined>;
  /** Who a login is; `fingerprint` hashes a secret when the login carries no readable id. */
  identity(data: Buffer, fingerprint: (secret: string) => string): Identity | null;
  /** Login folder override for `login`, so a new login never touches the one in use (T-227 manual test). */
  readonly homeVar?: string;
  /** File the login command writes inside that folder. */
  readonly fileName?: string;
  /** Others it may write in its place. */
  readonly otherFiles?: readonly string[];
  /** The login file (for the startup sweep of temp files next to it). */
  readonly file?: string;
  /** More environment for the login command, whose own folder is `dir`. */
  loginEnv?(dir: string): Record<string, string>;
  /** Turns the login file a login wrote in `dir` into what the store keeps (runs before `dir` is removed). */
  adopt?(dir: string, data: Buffer): Promise<Buffer>;
  /** What a login that failed printed says that the provider wants the account verified first; `link` = the page for it, a secret of the account. */
  demand?(said: string): { link?: string } | undefined;
  /** The CLI keeps each login in a folder of its own (Claude, Codex): a new one to sign in to, `env` = what the login command needs there. */
  newFolder?(): Promise<LoginFolder>;
  /** Whether a saved login can still be used; else the user signs in again. */
  usable?(data: Buffer): boolean;
  /** Studio let go of this folder: no saved account names it any more. */
  dropFolder?(folder: string): Promise<void>;
  /** The account of folder `old` was signed in to again in `next`: its own settings go along. */
  succeed?(old: string, next: string): Promise<void>;
  /** At startup: remove the folders that no saved account names. */
  sweepFolders?(used: ReadonlySet<string>): Promise<void>;
  /**
   * The CLI can also run on the login it shares with the terminal, which Studio never touches (agy):
   * `usesShared` says it does now, `useShared` goes back to it.
   */
  usesShared?(): Promise<boolean>;
  /** Who that shared login is; `signedOut` when there is none, nothing known → `{}`. `key`: its `Identity.key`, not for a client. `fresh`: not an answer that was kept. */
  sharedWho?(fresh?: boolean): Promise<SharedWho>;
  useShared?(): Promise<void>;
  /** The plan and the like (T-438), of the account in `folder`, null = the shared login. Nothing known → `{}`. Never an id or a token. */
  profile?(folder: string | null): Promise<AccountProfile>;
  /** The identity key of that shared login, asked now; undefined when nobody can say. */
  sharedKey?(): Promise<string | undefined>;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Who an `auth.json` of Codex is signed in as (checked on Codex 0.178, 2026-12-18). An API key has no name: a hash tells it from others. */
export function codexWho(data: Buffer): Identity | null {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(data.toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  const tokens = (j?.tokens && typeof j.tokens === "object" ? j.tokens : {}) as Record<string, unknown>;
  const claims = jwtPayload(tokens.id_token);
  const auth = (claims?.["https://api.openai.com/auth"] ?? {}) as Record<string, unknown>;
  const email = str(claims?.email);
  const account = str(tokens.account_id) ?? str(auth.chatgpt_account_id);
  if (email || account) return { key: `codex:${account ?? "-"}:${email ?? "-"}`, ...(email ? { email } : {}) };
  const secret = str(j?.OPENAI_API_KEY);
  return secret ? { key: `codex:key:${createHash("sha256").update(secret).digest("hex").slice(0, 24)}` } : null;
}

/** What the store keeps for agy: its token file plus who it is. */
interface AgyLogin {
  key: string;
  email?: string;
  /** The token file, base64. */
  token: string;
  /** It is an `AGY_PLAIN_TOKEN_FILE`. */
  plain?: true;
}

const SHARED_WHO_MS = 15_000;

/** agy's login in one of its two files; in both, the one written last. */
async function newest(unified: string, plain: string): Promise<{ token: Buffer; plain?: true } | undefined> {
  const at = async (f: string) => (await stat(f).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return undefined; throw e; }))?.mtimeMs;
  const [u, p] = [await at(unified), await at(plain)];
  if (u === undefined && p === undefined) return undefined;
  return p !== undefined && (u === undefined || p > u) ? { token: await readFile(plain), plain: true } : { token: await readFile(unified) };
}

/** Email agy writes into its token file (`id_token_email`). */
function agyTokenEmail(token: Buffer): string | undefined {
  try {
    return str((JSON.parse(token.toString("utf8")) as { id_token_email?: unknown }).id_token_email)?.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Email in the answer of `agy login --status` ("Signed in as a@b (Google OAuth)."). */
export function agyEmail(text: string): string | undefined {
  return text.match(/signed in as\s+([^\s()<>]+@[^\s()<>]+)/i)?.[1]?.toLowerCase();
}

const agyStatus = (env: NodeJS.ProcessEnv): Promise<string> =>
  new Promise((resolve) => {
    execFile("agy", ["login", "--status"], { env, timeout: 20_000, windowsHide: true }, (_e, out, err) => resolve(`${out}\n${err}`));
  });

/**
 * agy: a saved account lives in the core's own agy folder (`--gemini-dir`) as a token file. The login agy
 * shares with the terminal and the Antigravity app (Windows Credential Manager) is never read or changed;
 * without `AGY_ACCOUNT_FILE` the core's agy uses that one, as before (checked on agy 1.6.0, 2026-12-22).
 */
export class AgySlot implements CredentialSlot {
  readonly cli = "agy";
  readonly unsupported = null;
  /** `agy login` takes no folder option: it writes under the home folder. */
  readonly homeVar = "USERPROFILE";
  readonly fileName = path.join(".gemini", AGY_TOKEN_FILE);
  readonly otherFiles = [path.join(".gemini", AGY_PLAIN_TOKEN_FILE)];

  constructor(
    private readonly dir: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly status: (env: NodeJS.ProcessEnv) => Promise<string> = agyStatus,
  ) {}

  get file(): string {
    return path.join(this.dir, AGY_TOKEN_FILE);
  }

  private get plainFile(): string {
    return path.join(this.dir, AGY_PLAIN_TOKEN_FILE);
  }

  private get sessionFile(): string {
    return path.join(this.dir, AGY_SESSION_FILE);
  }

  private get whoFile(): string {
    return path.join(this.dir, AGY_ACCOUNT_FILE);
  }

  loginEnv(dir: string): Record<string, string> {
    return { HOME: dir, [AGY_FILE_LOGIN]: "true" };
  }

  async adopt(dir: string, data: Buffer): Promise<Buffer> {
    const email = agyTokenEmail(data) ?? agyEmail(await this.status({ ...this.env, [this.homeVar]: dir, ...this.loginEnv(dir) }).catch(() => ""));
    // agy may have refreshed the token to answer: keep the newest one.
    const { token, plain } = (await newest(path.join(dir, this.fileName), path.join(dir, this.otherFiles[0]!))) ?? { token: data };
    return this.pack({ key: email ? `agy:${email}` : `agy:id:${randomUUID()}`, ...(email ? { email } : {}), token: token.toString("base64"), ...(plain ? { plain } : {}) });
  }

  demand(said: string): { link?: string } | undefined {
    return loginDemand(said);
  }

  private pack(l: AgyLogin): Buffer {
    return Buffer.from(JSON.stringify(l));
  }

  private unpack(data: Buffer): AgyLogin | null {
    try {
      const j = JSON.parse(data.toString("utf8")) as Partial<AgyLogin>;
      return str(j.key) && str(j.token) ? { key: j.key!, token: j.token!, ...(str(j.email) ? { email: j.email! } : {}), ...(j.plain === true ? { plain: true as const } : {}) } : null;
    } catch {
      return null;
    }
  }

  async usesShared(): Promise<boolean> {
    // Only a missing file means shared: a passing error must not look like "no account chosen".
    return stat(this.whoFile).then(
      () => false,
      (e: NodeJS.ErrnoException) => e.code === "ENOENT",
    );
  }

  private shared: { at: number; who: Promise<SharedWho> } | undefined;

  /** Asks agy itself (about a second), at most every `SHARED_WHO_MS`: the terminal may change it any time. */
  sharedWho(fresh = false): Promise<SharedWho> {
    if (fresh || !this.shared || Date.now() - this.shared.at > SHARED_WHO_MS) {
      const { [AGY_FILE_LOGIN]: _off, ...env } = this.env;
      const who = this.status(env).then(
        (text) => {
          const email = agyEmail(text);
          return email ? { email, key: `agy:${email}` } : /not signed in/i.test(text) ? { signedOut: true } : {};
        },
        () => ({}),
      );
      this.shared = { at: Date.now(), who };
    }
    return this.shared.who;
  }

  async chosen(): Promise<string | undefined> {
    try {
      return str((JSON.parse(await readFile(this.whoFile, "utf8")) as { key?: unknown }).key);
    } catch {
      return undefined;
    }
  }

  /** The account in use, or null on the shared login (or when agy dropped the token: signed out by Google). */
  async read(): Promise<Buffer | null> {
    const missing = (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    };
    const who = await readFile(this.whoFile, "utf8").catch(missing);
    const found = who === null ? undefined : await newest(this.file, this.plainFile);
    if (who === null || !found || found.token.length === 0) return null;
    const { token, plain } = found;
    let w: { key?: string; email?: string };
    try {
      w = JSON.parse(who) as typeof w;
      JSON.parse(token.toString("utf8"));
    } catch {
      // Half-written, or damaged for good: nothing worth saving (the store has the last good copy), and it
      // must not keep the user from switching away.
      return null;
    }
    return this.pack({ key: w.key ?? "", ...(w.email ? { email: w.email } : {}), token: token.toString("base64"), ...(plain ? { plain } : {}) });
  }

  async write(data: Buffer): Promise<void> {
    const l = this.unpack(data);
    if (!l) throw new Error("the saved agy login cannot be read");
    // Who first goes, then comes back last: a crash in between never pairs one account's token with another's name.
    const before = { who: await readFile(this.whoFile).catch(() => null), found: await newest(this.file, this.plainFile).catch(() => undefined) };
    const put = async (token: Buffer, plain?: true) => {
      await retry(() => replace(plain ? this.plainFile : this.file, token));
      if (!plain) await retry(() => replace(this.sessionFile, ""));
    };
    try {
      await this.useShared();
      await mkdir(path.dirname(this.file), { recursive: true });
      await put(Buffer.from(l.token, "base64"), l.plain);
      await retry(() => replace(this.whoFile, JSON.stringify({ key: l.key, ...(l.email ? { email: l.email } : {}) })));
    } catch (e) {
      // A switch that failed must leave the account that was in use, not the terminal's.
      if (before.who) {
        await this.useShared().catch(() => undefined);
        if (before.found) await put(before.found.token, before.found.plain).catch(() => undefined);
        await retry(() => replace(this.whoFile, before.who!)).catch(() => undefined);
      }
      throw e;
    }
  }

  async useShared(): Promise<void> {
    await rm(this.whoFile, { force: true });
    await retry(() => rm(this.file, { force: true }));
    await retry(() => rm(this.plainFile, { force: true }));
    await retry(() => rm(this.sessionFile, { force: true }));
  }

  identity(data: Buffer): Identity | null {
    const l = this.unpack(data);
    return l ? { key: l.key, ...(l.email ? { email: l.email } : {}) } : null;
  }
}

/** What the store keeps for an account with a folder of its own (Claude, Codex): who, and which folder. Not a secret: the login stays with the CLI. */
interface FolderLogin {
  key: string;
  email?: string;
  folder: string;
}

interface ClaudeStatus {
  loggedIn?: boolean;
  authMethod?: string;
  email?: string;
  orgId?: string;
}

/** `claude auth status` in `env`; `{}` when it gives no answer. */
const claudeStatus = (env: NodeJS.ProcessEnv): Promise<ClaudeStatus> =>
  new Promise((resolve) => {
    const exe = findTools({}).claude;
    if (!exe) return resolve({});
    execFile(exe, ["auth", "status"], { env, timeout: 20_000, windowsHide: true }, (_e, out) => {
      try {
        resolve(JSON.parse(String(out)) as ClaudeStatus);
      } catch {
        resolve({});
      }
    });
  });

const claudeKey = (s: ClaudeStatus): string => `claude:${str(s.orgId) ?? "-"}:${str(s.email)?.toLowerCase() ?? "-"}`;

/**
 * Claude (T-227.3): Anthropic does not let other programs hold a Claude.ai login, so nothing is swapped. Each added account is a
 * CLAUDE_CONFIG_DIR in which Claude Code signed in by itself (`claudeHome.ts`); switching only picks the folder. `activeFile` names it,
 * no file = the terminal's own login.
 */
export class ClaudeSlot implements CredentialSlot {
  readonly cli = "claude";
  readonly unsupported = null;
  readonly homeVar = "CLAUDE_CONFIG_DIR";
  private readonly activeFile: string;

  constructor(
    coreDir: string,
    readonly homes: ClaudeHomes,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly status: (env: NodeJS.ProcessEnv) => Promise<ClaudeStatus> = claudeStatus,
  ) {
    this.activeFile = path.join(coreDir, "accounts", "claude-active.json");
  }

  async newFolder(): Promise<{ dir: string; drop: () => Promise<void> }> {
    const folder = await this.homes.create();
    return { dir: this.homes.dir(folder), drop: () => this.homes.remove(folder) };
  }

  dropFolder(folder: string): Promise<void> {
    return this.homes.remove(folder);
  }

  succeed(old: string, next: string): Promise<void> {
    return this.homes.succeed(old, next);
  }

  async sweepFolders(used: ReadonlySet<string>): Promise<void> {
    const now = await this.active();
    await this.homes.sweep(now ? new Set([...used, now.folder]) : used);
  }

  async adopt(dir: string): Promise<Buffer> {
    const s = await this.status(claudeEnv(this.env, { CLAUDE_CONFIG_DIR: dir }));
    if (!s.loggedIn || !str(s.email)) throw new LoginRefused("Claude Code does not report a signed-in account");
    if (s.authMethod !== "claude.ai") throw new LoginRefused("this is not a Claude subscription sign-in");
    return pack({ key: claudeKey(s), email: s.email!, folder: path.basename(dir) });
  }

  /** The added account in use, or null on the terminal's login. */
  private async active(): Promise<FolderLogin | null> {
    const text = await readFile(this.activeFile, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (text === null) return null;
    const l = unpackFolder(Buffer.from(text));
    // Damaged: never a quiet return to the other account.
    if (!l) throw new LoginNeeded("the chosen Claude account cannot be read", "the chosen Claude account cannot be read: choose one again in Settings → Accounts");
    return l;
  }

  /** The folder Claude has to run in, brought up to date; undefined = the terminal's login. `of`: that account's folder, null = the terminal; else the account in use. */
  async home(of?: string | null): Promise<string | undefined> {
    const folder = of === undefined ? (await this.active())?.folder : of;
    return folder ? this.homes.prepare(folder) : undefined;
  }

  async usesShared(): Promise<boolean> {
    return (await stat(this.activeFile).catch(() => null)) === null;
  }

  private shared: { at: number; who: Promise<SharedWho> } | undefined;

  sharedWho(fresh = false): Promise<SharedWho> {
    if (fresh || !this.shared || Date.now() - this.shared.at > SHARED_WHO_MS)
      this.shared = { at: Date.now(), who: this.status(claudeEnv(this.env)).then((s) => (s.loggedIn && str(s.email) ? { email: s.email!, key: claudeKey(s) } : s.loggedIn === false ? { signedOut: true } : {}), () => ({})) };
    return this.shared.who;
  }

  /** Claude keeps it beside its login: in the home folder, unless `CLAUDE_CONFIG_DIR` is set. */
  async profile(folder: string | null): Promise<AccountProfile> {
    const dir = folder === null ? this.env.CLAUDE_CONFIG_DIR || os.homedir() : this.homes.dir(folder);
    return claudeProfile(await readFile(path.join(dir, ".claude.json"), "utf8").catch(() => ""));
  }

  async sharedKey(): Promise<string | undefined> {
    return (await this.sharedWho(true)).key;
  }

  async useShared(): Promise<void> {
    await retry(() => rm(this.activeFile, { force: true }));
  }

  async read(): Promise<Buffer | null> {
    const l = await this.active().catch(() => null);
    return l ? pack(l) : null;
  }

  async write(data: Buffer): Promise<void> {
    const l = unpackFolder(data);
    if (!l) throw new Error("the saved Claude account cannot be read");
    // A folder that cannot be used fails the switch, not the next message.
    await this.homes.prepare(l.folder);
    await mkdir(path.dirname(this.activeFile), { recursive: true });
    await retry(() => replace(this.activeFile, pack(l)));
  }

  identity(data: Buffer): Identity | null {
    return unpackFolder(data);
  }
}

const pack = (l: FolderLogin): Buffer => Buffer.from(JSON.stringify(l));

function unpackFolder(data: Buffer): FolderLogin | null {
  try {
    const j = JSON.parse(data.toString("utf8")) as Partial<FolderLogin>;
    return str(j.key) && str(j.folder) ? { key: j.key!, folder: j.folder!, ...(str(j.email) ? { email: j.email! } : {}) } : null;
  } catch {
    return null;
  }
}

/**
 * Codex (T-418.1): like Claude, each added account is a folder in which Codex signed in by itself (`codexHome.ts`), and switching only
 * picks the folder. `auth.json` is read for its labels, never kept or written; the terminal's own login stays as it is.
 */
export class CodexSlot implements CredentialSlot {
  readonly cli = "codex";
  readonly unsupported = null;
  readonly homeVar = "CODEX_HOME";
  readonly fileName = "auth.json";
  private readonly activeFile: string;
  /** Skills folders of the accounts that Codex ran on, as it names them: two may run side by side (T-418.2). */
  readonly skills = new Set<string>();

  constructor(
    coreDir: string,
    readonly homes: CodexHomes,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.activeFile = path.join(coreDir, "accounts", "codex-active.json");
  }

  async newFolder(): Promise<LoginFolder> {
    const { folder, env } = await this.homes.signInFolder();
    return { dir: this.homes.dir(folder), drop: () => this.homes.remove(folder), env };
  }

  dropFolder(folder: string): Promise<void> {
    return this.homes.remove(folder);
  }

  async sweepFolders(used: ReadonlySet<string>): Promise<void> {
    const now = await this.active();
    await this.homes.sweep(now ? new Set([...used, now.folder]) : used);
  }

  async adopt(dir: string, data: Buffer): Promise<Buffer> {
    const who = codexWho(data);
    if (!who) throw new LoginRefused("Codex does not say which account signed in");
    return pack({ ...who, folder: path.basename(dir) });
  }

  private async active(): Promise<FolderLogin | null> {
    const text = await readFile(this.activeFile, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (text === null) return null;
    const l = unpackFolder(Buffer.from(text));
    if (!l) throw new LoginNeeded("the chosen Codex account cannot be read", "the chosen Codex account cannot be read: choose one again in Settings → Accounts");
    return l;
  }

  /** What Codex has to run with; undefined = the terminal's login. `of` as in `ClaudeSlot.home`. */
  async account(of?: string | null): Promise<CodexAccount | undefined> {
    const folder = of === undefined ? (await this.active())?.folder : of;
    const at = folder ? await this.homes.open(folder) : undefined;
    if (at) this.skills.add(path.join(at.home, "skills"));
    return at;
  }

  async usesShared(): Promise<boolean> {
    return (await stat(this.activeFile).catch(() => null)) === null;
  }

  /** The terminal's login file; null = signed out, undefined = Codex keeps it elsewhere, or it cannot be read now. */
  private async terminal(): Promise<Buffer | null | undefined> {
    if (await inKeyring(path.join(this.homes.main, "config.toml"))) return undefined;
    return readFile(path.join(this.homes.main, "auth.json")).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : undefined));
  }

  async sharedWho(): Promise<SharedWho> {
    const data = await this.terminal();
    const who = data ? codexWho(data) : null;
    if (data === null) return (await this.otherWay()) ? {} : { signedOut: true };
    return who ? { key: who.key, ...(who.email ? { email: who.email } : {}) } : {};
  }

  /** Codex can answer without `auth.json`: on a key of the environment, or with a provider of the user's own. */
  private async otherWay(): Promise<boolean> {
    if (this.env.CODEX_API_KEY || this.env.CODEX_ACCESS_TOKEN || this.env.OPENAI_API_KEY) return true;
    const config = await readFile(path.join(this.homes.main, "config.toml"), "utf8").catch(() => "");
    return /^\s*model_provider\s*=\s*["'](?!openai["'])/m.test(config);
  }

  async profile(folder: string | null): Promise<AccountProfile> {
    const data = folder === null ? await this.terminal() : await readFile(path.join(this.homes.dir(folder), "auth.json")).catch(() => null);
    return data ? codexProfile(data) : {};
  }

  async sharedKey(): Promise<string | undefined> {
    const data = await this.terminal();
    return data ? codexWho(data)?.key : undefined;
  }

  async useShared(): Promise<void> {
    await retry(() => rm(this.activeFile, { force: true }));
  }

  async read(): Promise<Buffer | null> {
    const l = await this.active().catch(() => null);
    return l ? pack(l) : null;
  }

  async write(data: Buffer): Promise<void> {
    const l = unpackFolder(data);
    if (!l) throw new Error("the saved Codex account cannot be read");
    await this.homes.prepare(l.folder);
    await mkdir(path.dirname(this.activeFile), { recursive: true });
    await retry(() => replace(this.activeFile, pack(l)));
  }

  /** A copy of the login from before T-418.1 names no folder. */
  usable(data: Buffer): boolean {
    return unpackFolder(data) !== null;
  }

  identity(data: Buffer): Identity | null {
    return unpackFolder(data);
  }
}

class Unsupported implements CredentialSlot {
  constructor(
    readonly cli: string,
    readonly unsupported: string,
  ) {}
  async read(): Promise<Buffer | null> {
    throw new Error(this.unsupported);
  }
  async write(): Promise<void> {
    throw new Error(this.unsupported);
  }
  identity(): Identity | null {
    return null;
  }
}

/** The slots the core knows; `coreDir` is the core's data folder, agy runs in `agy/` there. */
export function defaultSlots(coreDir: string, env: NodeJS.ProcessEnv = process.env): Record<string, CredentialSlot> {
  const win = process.platform === "win32";
  const notWin = "only Windows is supported for now";
  return {
    claude: win ? new ClaudeSlot(coreDir, new ClaudeHomes(coreDir, env), env) : new Unsupported("claude", notWin),
    codex: win ? new CodexSlot(coreDir, new CodexHomes(coreDir, env), env) : new Unsupported("codex", notWin),
    agy: win ? new AgySlot(path.join(coreDir, "agy"), env) : new Unsupported("agy", notWin),
  };
}

/** Remove a temp login folder (it holds a plain-text token). */
export async function removeTemp(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** Codex keeps its login in the OS keyring, not in `auth.json`: `cli_auth_credentials_store` says so. */
async function inKeyring(configFile: string): Promise<boolean> {
  const m = (await readFile(configFile, "utf8").catch(() => "")).match(/^\s*cli_auth_credentials_store\s*=\s*["']?([a-z]+)/m);
  return m !== null && m[1] !== "file";
}
