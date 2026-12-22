// Where each CLI keeps its login (T-227), and who that login is. A slot never returns a token to a
// caller that shows or logs it: `read` feeds the store, `identity` returns labels only.
import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
    // Windows refuses the rename while another process has the file open: a few short retries.
    for (let i = 0; ; i++) {
      try {
        await replace(this.file, data);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (i >= 4 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
        await new Promise((r) => setTimeout(r, 100 * (i + 1)));
      }
    }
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

/** The slots the core knows; a CLI not tried by hand yet is `unsupported` (T-227.3, T-227.4). */
export function defaultSlots(env: NodeJS.ProcessEnv = process.env): Record<string, CredentialSlot> {
  const win = process.platform === "win32";
  const notWin = "only Windows is supported for now";
  return {
    claude: new Unsupported("claude", "not supported yet: swapping the Claude login has not been tried (T-227.3)"),
    codex: win ? new CodexSlot(env) : new Unsupported("codex", notWin),
    agy: new Unsupported("agy", "not supported yet: swapping the agy login has not been tried (T-227.4)"),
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
