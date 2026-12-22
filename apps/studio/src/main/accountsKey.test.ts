import { mkdtempSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { accountsKey, keyFile, type SafeStorageLike } from "./accountsKey";

const fakeSafe = (available = true): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`sealed:${Buffer.from(s).toString("base64")}`),
  decryptString: (b) => {
    const t = b.toString();
    if (!t.startsWith("sealed:")) throw new Error("cannot decrypt");
    return Buffer.from(t.slice(7), "base64").toString();
  },
});

describe("accountsKey (T-227)", () => {
  it("makes a key once, sealed on disk, and reads the same key back", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "akey-"));
    const k1 = await accountsKey(dir, fakeSafe());
    expect(k1).toMatch(/^[0-9a-f]{64}$/);
    expect((await readFile(keyFile(dir))).toString()).not.toContain(k1!);
    expect(await accountsKey(dir, fakeSafe())).toBe(k1);
  });

  it("no safeStorage → no key, nothing written", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "akey-"));
    expect(await accountsKey(dir, fakeSafe(false))).toBeNull();
    await expect(readFile(keyFile(dir))).rejects.toThrow();
  });

  it("a key file it cannot open → null, and the file is kept", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "akey-"));
    await mkdir(path.dirname(keyFile(dir)), { recursive: true });
    await writeFile(keyFile(dir), "other-user");
    expect(await accountsKey(dir, fakeSafe())).toBeNull();
    expect((await readFile(keyFile(dir))).toString()).toBe("other-user");
  });
});
