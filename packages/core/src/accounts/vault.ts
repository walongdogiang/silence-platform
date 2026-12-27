// Saved CLI logins (T-227): `<dataDir>/accounts/index.json` holds labels only, never a secret;
// `<cli>/<id>.bin` holds a copy of that CLI's login file, sealed with AES-256-GCM.
// The key comes from Studio main (Electron safeStorage, docs/security/accounts.md); without it nothing
// is read or written. Never log what `open` returns.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** No key (core outside Studio, safeStorage unavailable) or a key that does not open the store. */
export class AccountsUnavailable extends Error {
  constructor(message = "saved accounts need Studio's key (Electron safeStorage); none was given") {
    super(message);
    this.name = "AccountsUnavailable";
  }
}

const MAGIC = Buffer.from("5AV1");
const IV = 12;
const TAG = 16;

export class Vault {
  private key: Buffer | undefined;

  setKey(key: Buffer): void {
    if (key.length !== 32) throw new Error("vault key must be 32 bytes");
    this.key = Buffer.from(key);
  }

  get ready(): boolean {
    return this.key !== undefined;
  }

  private need(): Buffer {
    if (!this.key) throw new AccountsUnavailable();
    return this.key;
  }

  /** `label` says what this is and must be given again to open it: a sealed file put in the place of another kind does not open. */
  seal(plain: Buffer, label?: string): Buffer {
    const iv = randomBytes(IV);
    const c = createCipheriv("aes-256-gcm", this.need(), iv);
    if (label !== undefined) c.setAAD(Buffer.from(label));
    const body = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
  }

  open(sealed: Buffer, label?: string): Buffer {
    const key = this.need();
    if (sealed.length < MAGIC.length + IV + TAG || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new AccountsUnavailable("a saved account is damaged");
    const iv = sealed.subarray(MAGIC.length, MAGIC.length + IV);
    const tag = sealed.subarray(MAGIC.length + IV, MAGIC.length + IV + TAG);
    const d = createDecipheriv("aes-256-gcm", key, iv);
    d.setAuthTag(tag);
    if (label !== undefined) d.setAAD(Buffer.from(label));
    try {
      return Buffer.concat([d.update(sealed.subarray(MAGIC.length + IV + TAG)), d.final()]);
    } catch {
      throw new AccountsUnavailable("a saved account cannot be opened with this key (Studio's key changed?)");
    }
  }

  /** Keyed hash for an identity that has no readable id: stable per key, reveals nothing of `secret`. */
  fingerprint(secret: string): string {
    return createHmac("sha256", this.need()).update(secret).digest("hex").slice(0, 24);
  }
}

export interface AccountEntry {
  id: string;
  label: string;
  email?: string;
  /** Who this login is (`identity().key`), to save a login back into the right entry. Not a secret. */
  key: string;
  /** Claude: the account's folder in `~/.claude-accounts` (T-227.3). */
  folder?: string;
  addedAt: string;
  usedAt?: string;
}

interface Index {
  version: 1;
  clis: Record<string, AccountEntry[]>;
}

const CLI_NAME = /^[a-z][a-z0-9-]{0,31}$/;

export class AccountStore {
  readonly dir: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    readonly vault: Vault,
  ) {
    this.dir = path.join(dataDir, "accounts");
  }

  private get indexFile(): string {
    return path.join(this.dir, "index.json");
  }

  private secretFile(cli: string, id: string): string {
    if (!CLI_NAME.test(cli) || !/^[a-f0-9-]{8,64}$/.test(id)) throw new Error("bad account id");
    return path.join(this.dir, cli, `${id}.bin`);
  }

  private async read(): Promise<Index> {
    const raw = await readFile(this.indexFile, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (raw === null) return { version: 1, clis: {} };
    const j = JSON.parse(raw) as Partial<Index>;
    return { version: 1, clis: j && typeof j.clis === "object" && j.clis ? j.clis : {} };
  }

  private async write(ix: Index): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await replace(this.indexFile, JSON.stringify(ix, null, 2));
  }

  /** One change at a time: index and secret files move together. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async list(cli: string): Promise<AccountEntry[]> {
    return [...((await this.read()).clis[cli] ?? [])];
  }

  async byKey(cli: string, key: string): Promise<AccountEntry | undefined> {
    return (await this.list(cli)).find((e) => e.key === key);
  }

  /**
   * Save `secret` for the login `who`: the entry with the same identity is updated, else a new one is added.
   * The sealed file is read back and opened before the index points at it.
   */
  put(cli: string, who: { key: string; email?: string; label?: string; folder?: string }, secret: Buffer): Promise<AccountEntry> {
    return this.serial(async () => {
      const ix = await this.read();
      const list = (ix.clis[cli] ??= []);
      let entry = list.find((e) => e.key === who.key);
      if (!entry) {
        entry = { id: randomUUID(), label: who.label ?? who.email ?? `Account ${list.length + 1}`, key: who.key, addedAt: new Date().toISOString() };
        list.push(entry);
      }
      if (who.email) entry.email = who.email;
      if (who.folder) entry.folder = who.folder;
      const sealed = this.vault.seal(secret); // no key: throws before anything is written
      const file = this.secretFile(cli, entry.id);
      await mkdir(path.dirname(file), { recursive: true });
      await replace(file, sealed);
      if (!this.vault.open(await readFile(file)).equals(secret)) throw new Error("saved account did not read back");
      await this.write(ix);
      return { ...entry };
    });
  }

  async get(cli: string, id: string): Promise<{ entry: AccountEntry; secret: Buffer }> {
    const entry = (await this.list(cli)).find((e) => e.id === id);
    if (!entry) throw new Error("no such account");
    return { entry, secret: this.vault.open(await readFile(this.secretFile(cli, id))) };
  }

  rename(cli: string, id: string, label: string): Promise<AccountEntry> {
    return this.update(cli, id, (e) => {
      e.label = label;
    });
  }

  touch(cli: string, id: string): Promise<AccountEntry> {
    return this.update(cli, id, (e) => {
      e.usedAt = new Date().toISOString();
    });
  }

  private update(cli: string, id: string, change: (e: AccountEntry) => void): Promise<AccountEntry> {
    return this.serial(async () => {
      const ix = await this.read();
      const e = (ix.clis[cli] ?? []).find((x) => x.id === id);
      if (!e) throw new Error("no such account");
      change(e);
      await this.write(ix);
      return { ...e };
    });
  }

  /** Forget a saved login: only Studio's copy goes; the CLI's own login file is not touched. */
  remove(cli: string, id: string): Promise<void> {
    return this.serial(async () => {
      const ix = await this.read();
      const list = ix.clis[cli] ?? [];
      const i = list.findIndex((x) => x.id === id);
      if (i < 0) throw new Error("no such account");
      list.splice(i, 1);
      await this.write(ix);
      await rm(this.secretFile(cli, id), { force: true });
    });
  }
}

/** Written to a temp file next to `file` then renamed: a crash leaves the old or the new file. */
export async function replace(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, data, typeof data === "string" ? { encoding: "utf8", mode: 0o600 } : { mode: 0o600 });
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** Windows refuses to replace a file another process has open: a few short retries. */
export async function retry(fn: () => Promise<void>): Promise<void> {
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
