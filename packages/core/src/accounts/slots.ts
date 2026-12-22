// Where each CLI keeps its login (T-227), and who that login is. A slot never returns a token to a
// caller that shows or logs it: `read` feeds the store, `identity` returns labels only.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AGY_ACCOUNT_FILE, AGY_FILE_LOGIN, AGY_SESSION_FILE, AGY_TOKEN_FILE } from "../backends/agy/account.js";
import { replace } from "./vault.js";

export interface Identity {
  /** Stable id of the account (not a secret): saves a login back into the right entry. */
  key: string;
  email?: string;
}

export interface CredentialSlot {
  readonly cli: string;
  /** null = this CLI's login can be swapped; else why not (shown in Settings). */
  readonly unsupported: string | null;
  /** The login file now, or null when the CLI is not logged in. */
  read(): Promise<Buffer | null>;
  write(data: Buffer): Promise<void>;
  /** Who a login is; `fingerprint` hashes a secret when the login carries no readable id. */
  identity(data: Buffer, fingerprint: (secret: string) => string): Identity | null;
  /** Login folder override for `login`, so a new login never touches the one in use (T-227 manual test). */
  readonly homeVar?: string;
  /** File the login command writes inside that folder. */
  readonly fileName?: string;
  /** The login file (for the startup sweep of temp files next to it). */
  readonly file?: string;
  /** Why the CLI's config keeps its login elsewhere (no file to swap), or null. */
  configBlock?(): Promise<string | null>;
  /** More environment for the login command, whose own folder is `dir`. */
  loginEnv?(dir: string): Record<string, string>;
  /** Turns the login file a login wrote in `dir` into what the store keeps (runs before `dir` is removed). */
  adopt?(dir: string, data: Buffer): Promise<Buffer>;
  /**
   * The CLI can also run on the login it shares with the terminal, which Studio never touches (agy):
   * `usesShared` says it does now, `useShared` goes back to it.
   */
  usesShared?(): Promise<boolean>;
  /** Who that shared login is; `signedOut` when there is none, nothing known → `{}`. */
  sharedWho?(): Promise<{ email?: string; signedOut?: boolean }>;
  useShared?(): Promise<void>;
}

/** Payload of a JWT, without checking its signature (only labels are read from it). */
export function jwtPayload(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const j = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Codex: `$CODEX_HOME/auth.json`, else `~/.codex/auth.json` (checked on Codex 0.178, 2026-12-18). */
export class CodexSlot implements CredentialSlot {
  readonly cli = "codex";
  readonly unsupported = null;
  readonly homeVar = "CODEX_HOME";
  readonly fileName = "auth.json";

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private get home(): string {
    return this.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  }

  get file(): string {
    return path.join(this.home, "auth.json");
  }

  configBlock(): Promise<string | null> {
    return codexConfigBlock(path.join(this.home, "config.toml"));
  }

  async read(): Promise<Buffer | null> {
    return readFile(this.file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
  }

  async write(data: Buffer): Promise<void> {
    await retry(() => replace(this.file, data));
  }

  identity(data: Buffer, fingerprint: (secret: string) => string): Identity | null {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(data.toString("utf8")) as Record<string, unknown>;
    } catch {
      return null;
    }
    const tokens = (j.tokens && typeof j.tokens === "object" ? j.tokens : {}) as Record<string, unknown>;
    const claims = jwtPayload(tokens.id_token);
    const auth = (claims?.["https://api.openai.com/auth"] ?? {}) as Record<string, unknown>;
    const email = str(claims?.email);
    const account = str(tokens.account_id) ?? str(auth.chatgpt_account_id);
    if (email || account) return { key: `codex:${account ?? "-"}:${email ?? "-"}`, ...(email ? { email } : {}) };
    // An API-key login: no id, so a keyed hash of the key itself (fixed, unlike a refresh token that rotates).
    const secret = str(j.OPENAI_API_KEY);
    return secret ? { key: `codex:fp:${fingerprint(secret)}` } : null;
  }
}

/** What the store keeps for agy: its token file plus who it is. */
interface AgyLogin {
  key: string;
  email?: string;
  /** The token file, base64. */
  token: string;
}

const SHARED_WHO_MS = 15_000;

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

  constructor(
    private readonly dir: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly status: (env: NodeJS.ProcessEnv) => Promise<string> = agyStatus,
  ) {}

  get file(): string {
    return path.join(this.dir, AGY_TOKEN_FILE);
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
    const token = await readFile(path.join(dir, this.fileName)).catch(() => data);
    return this.pack({ key: email ? `agy:${email}` : `agy:id:${randomUUID()}`, ...(email ? { email } : {}), token: token.toString("base64") });
  }

  private pack(l: AgyLogin): Buffer {
    return Buffer.from(JSON.stringify(l));
  }

  private unpack(data: Buffer): AgyLogin | null {
    try {
      const j = JSON.parse(data.toString("utf8")) as Partial<AgyLogin>;
      return str(j.key) && str(j.token) ? { key: j.key!, token: j.token!, ...(str(j.email) ? { email: j.email! } : {}) } : null;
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

  private shared: { at: number; who: Promise<{ email?: string; signedOut?: boolean }> } | undefined;

  /** Asks agy itself (about a second), at most every `SHARED_WHO_MS`: the terminal may change it any time. */
  sharedWho(): Promise<{ email?: string; signedOut?: boolean }> {
    if (!this.shared || Date.now() - this.shared.at > SHARED_WHO_MS) {
      const { [AGY_FILE_LOGIN]: _off, ...env } = this.env;
      const who = this.status(env).then(
        (text) => {
          const email = agyEmail(text);
          return email ? { email } : /not signed in/i.test(text) ? { signedOut: true } : {};
        },
        () => ({}),
      );
      this.shared = { at: Date.now(), who };
    }
    return this.shared.who;
  }

  /** The account in use, or null on the shared login (or when agy dropped the token: signed out by Google). */
  async read(): Promise<Buffer | null> {
    const missing = (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    };
    const who = await readFile(this.whoFile, "utf8").catch(missing);
    const token = who === null ? null : await readFile(this.file).catch(missing);
    if (who === null || token === null || token.length === 0) return null;
    let w: { key?: string; email?: string };
    try {
      w = JSON.parse(who) as typeof w;
      JSON.parse(token.toString("utf8"));
    } catch {
      // Half-written, or damaged for good: nothing worth saving (the store has the last good copy), and it
      // must not keep the user from switching away.
      return null;
    }
    return this.pack({ key: w.key ?? "", ...(w.email ? { email: w.email } : {}), token: token.toString("base64") });
  }

  async write(data: Buffer): Promise<void> {
    const l = this.unpack(data);
    if (!l) throw new Error("the saved agy login cannot be read");
    // Who first goes, then comes back last: a crash in between never pairs one account's token with another's name.
    const before = { who: await readFile(this.whoFile).catch(() => null), token: await readFile(this.file).catch(() => null) };
    try {
      await this.useShared();
      await mkdir(path.dirname(this.file), { recursive: true });
      await retry(() => replace(this.file, Buffer.from(l.token, "base64")));
      await retry(() => replace(this.sessionFile, ""));
      await retry(() => replace(this.whoFile, JSON.stringify({ key: l.key, ...(l.email ? { email: l.email } : {}) })));
    } catch (e) {
      // A switch that failed must leave the account that was in use, not the terminal's.
      if (before.who) {
        await rm(this.whoFile, { force: true }).catch(() => undefined);
        if (before.token) {
          await retry(() => replace(this.file, before.token!)).catch(() => undefined);
          await retry(() => replace(this.sessionFile, "")).catch(() => undefined);
        } else await rm(this.file, { force: true }).catch(() => undefined);
        await retry(() => replace(this.whoFile, before.who!)).catch(() => undefined);
      }
      throw e;
    }
  }

  async useShared(): Promise<void> {
    await rm(this.whoFile, { force: true });
    await retry(() => rm(this.file, { force: true }));
    await retry(() => rm(this.sessionFile, { force: true }));
  }

  identity(data: Buffer): Identity | null {
    const l = this.unpack(data);
    return l ? { key: l.key, ...(l.email ? { email: l.email } : {}) } : null;
  }
}

/** Windows refuses to replace a file another process has open: a few short retries. */
async function retry(fn: () => Promise<void>): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 4 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
      await new Promise((r) => setTimeout(r, 100 * (i + 1)));
    }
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

/** The slots the core knows; `agyDir` is the core's own agy folder. Claude waits for a second account to try (T-227.3). */
export function defaultSlots(agyDir: string, env: NodeJS.ProcessEnv = process.env): Record<string, CredentialSlot> {
  const win = process.platform === "win32";
  const notWin = "only Windows is supported for now";
  return {
    claude: new Unsupported("claude", "not supported yet. To change it, run `claude auth login` in a terminal"),
    codex: win ? new CodexSlot(env) : new Unsupported("codex", notWin),
    agy: win ? new AgySlot(agyDir, env) : new Unsupported("agy", notWin),
  };
}

/** Remove a temp login folder (it holds a plain-text token). */
export async function removeTemp(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** Codex keeps its login in the OS keyring when `cli_auth_credentials_store` says so: no file to swap. */
export async function codexConfigBlock(configFile: string): Promise<string | null> {
  const text = await readFile(configFile, "utf8").catch(() => "");
  const m = text.match(/^\s*cli_auth_credentials_store\s*=\s*["']?([a-z]+)/m);
  return m && m[1] !== "file" ? `Codex keeps its login in the system keyring (cli_auth_credentials_store = "${m[1]}"): not supported` : null;
}
