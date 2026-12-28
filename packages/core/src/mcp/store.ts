// The list of shared MCP servers: one file, sealed whole (docs/adapters/shared-mcp.md). Not only the keys: an address changed on the
// disk would have the core send the key there, and a changed command would run.
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Vault } from "../accounts/vault.js";
import { retry } from "../store/retry.js";
import { McpError, type McpServer } from "./types.js";

const LABEL = "5ilence:mcp-servers:1";

export class McpStore {
  readonly dir: string;
  private readonly file: string;
  /** Read once. What changes on the disk while the core runs does not count, and the next save writes over it. */
  private servers: McpServer[] | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly vault: Vault,
  ) {
    this.dir = path.join(dataDir, "mcp");
    this.file = path.join(this.dir, "servers.bin");
  }

  private async load(): Promise<McpServer[]> {
    if (this.servers) return this.servers;
    if (!this.vault.ready) throw new McpError("no_key", "shared MCP servers need Studio's key (Windows secure storage), and there is none");
    const sealed = await readFile(this.file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (!sealed) return (this.servers = []);
    try {
      const j = JSON.parse(this.vault.open(sealed, LABEL).toString("utf8")) as { servers: McpServer[] };
      return (this.servers = j.servers);
    } catch {
      // Never an empty list: the next save would throw the user's servers away.
      throw new McpError("locked", "the saved MCP servers cannot be opened: the file was changed, or Studio's key is another one");
    }
  }

  get loaded(): boolean {
    return this.servers !== undefined;
  }

  /** What is in memory, or nothing before the first read worked. Not to be changed by the caller. */
  now(): readonly McpServer[] {
    return this.servers ?? [];
  }

  async list(): Promise<McpServer[]> {
    // In the queue: a slow first read must not put an old list over a new one.
    return this.serial(async () => structuredClone(await this.load()));
  }

  /** One change at a time; the memory follows only once the file is there. */
  change<T>(fn: (servers: McpServer[]) => T | Promise<T>): Promise<T> {
    return this.serial(async () => {
      const next = structuredClone(await this.load());
      const out = await fn(next);
      await this.write(next);
      this.servers = next;
      return out;
    });
  }

  /** Begin anew after `locked`. The old file is put aside, not deleted. */
  reset(): Promise<void> {
    return this.serial(async () => {
      const fine = await this.load().then(() => true, (e: unknown) => (e instanceof McpError && e.code === "locked" ? false : Promise.reject(e)));
      if (fine) return;
      await retry(() => rename(this.file, `${this.file}.${Date.now()}.old`));
      this.servers = [];
    });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async write(servers: McpServer[]): Promise<void> {
    const plain = Buffer.from(JSON.stringify({ servers }));
    const tmp = `${this.file}.${randomBytes(4).toString("hex")}.tmp`;
    await mkdir(this.dir, { recursive: true });
    try {
      const f = await open(tmp, "w", 0o600);
      try {
        await f.writeFile(this.vault.seal(plain, LABEL));
        await f.sync();
      } finally {
        await f.close();
      }
      if (!this.vault.open(await readFile(tmp), LABEL).equals(plain)) throw new Error("the MCP servers did not read back");
      await retry(() => rename(tmp, this.file));
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  }
}
