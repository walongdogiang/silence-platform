// Key of the saved CLI accounts (T-227, docs/security/accounts.md): 32 random bytes, kept in
// `<coreDataDir>/accounts/key.bin` sealed by Electron safeStorage (Windows: DPAPI of the user), and
// posted to the core before it connects. Never put in the environment: the core passes that to the CLIs.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(sealed: Buffer): string;
}

export function keyFile(coreDataDir: string): string {
  return join(coreDataDir, "accounts", "key.bin");
}

/**
 * The key as 64 hex characters, made on first use; null when safeStorage cannot seal it, or the file
 * cannot be opened (another Windows user, a reset profile): saved accounts then show as unavailable and
 * the file is left as it is, so nothing is lost if the cause goes away.
 */
export async function accountsKey(coreDataDir: string, safe: SafeStorageLike): Promise<string | null> {
  if (!safe.isEncryptionAvailable()) return null;
  const file = keyFile(coreDataDir);
  const sealed = await readFile(file).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : Promise.reject(e)));
  if (sealed) {
    try {
      const hex = safe.decryptString(sealed);
      return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
    } catch {
      return null;
    }
  }
  const hex = randomBytes(32).toString("hex");
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, safe.encryptString(hex), { mode: 0o600 });
  await rename(tmp, file);
  return hex;
}
