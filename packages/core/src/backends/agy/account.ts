// Which account the core's agy runs on (T-227.4). A saved account is a token file in the core's own agy
// folder; `AGY_ACCOUNT_FILE` says one is chosen. Without it agy uses the login of the terminal (Windows
// Credential Manager). The variable is not documented by Google: checked on agy 1.6.0 (2026-12-22).
import { existsSync } from "node:fs";
import path from "node:path";

/** Makes agy keep its login in `AGY_TOKEN_FILE` instead of the system keyring. */
export const AGY_FILE_LOGIN = "AGY_CLI_FORCE_FILE_TOKEN_STORAGE";
/** agy's token file inside its folder (plain JSON, written by agy; seen in a real sign-in, 2026-12-22). */
export const AGY_TOKEN_FILE = path.join("antigravity-cli", "antigravity-oauth-token-unified");
/** The one `agy acp` writes instead when it signs in (1.6.7, seen 2027-01-01), as 5ilence had it do for a while (T-422): accounts saved then still have it. agy reads either, and goes on with the one it found. */
export const AGY_PLAIN_TOKEN_FILE = path.join("antigravity-cli", "antigravity-oauth-token");
/** Empty file agy puts next to it; without it agy did not look at a made-up token file. */
export const AGY_SESSION_FILE = `${AGY_TOKEN_FILE}-session`;
/** Who the token file belongs to (`{key, email?}`, no secret), written by the core. */
export const AGY_ACCOUNT_FILE = "silence-account.json";

/** What to tell the user when agy needs a login: the terminal's, or the account chosen in Studio. */
export function agyLoginHint(dir: string): string {
  return existsSync(path.join(dir, AGY_ACCOUNT_FILE)) ? "this agy account is signed out: add it again in Settings → Accounts, or use another one" : "agy login required: run `agy` once and log in";
}

/**
 * Environment for agy in `dir`. Goes by the account file, not the token: when Google signs the account out and
 * agy drops the token, agy must ask to log in, never go on with the terminal's account.
 */
export function agyAccountEnv(dir: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (existsSync(path.join(dir, AGY_ACCOUNT_FILE))) return { ...env, [AGY_FILE_LOGIN]: "true" };
  if (env[AGY_FILE_LOGIN] === undefined) return env;
  const { [AGY_FILE_LOGIN]: _off, ...rest } = env;
  return rest;
}
