// Packages that away jobs downloaded, kept for the next job (T-280.12): the sandbox is emptied after every job, so without
// this each one downloads everything again. The folder is in the core's data, where the sandbox can neither read nor
// write; only `proxy.ts` fills it, with what it fetched itself. One file per package: the bytes, then the SHA-256 of its
// address and these bytes, so a file that is cut, damaged or under another name is never used.
// Nothing here throws: a store that does not work means a download, not a failed job.
import { createHash, type Hash } from "node:crypto";
import { mkdir, open, readdir, rename, stat, statfs, unlink, utimes, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";

const MAX_BYTES = 5 * 1024 ** 3;
/** Nothing is added when the drive would have less than this: a job ends below 2 GB (`runner.ts`, `DISK_LOW`). */
const KEEP_FREE = 4 * 1024 ** 3;
const SUM = 32;
const FILE = /^[0-9a-f]{64}$/;
const TEMP = /^[0-9a-f]{64}\.tmp$/;

export interface PackageStoreOptions {
  /** Tests: a smaller limit, and the free bytes of the drive. */
  maxBytes?: number;
  free?: () => Promise<number>;
}

/** A file on its way into the store. Call one after the other; `drop` after `done` does nothing. */
export interface Incoming {
  write(chunk: Uint8Array): Promise<void>;
  /** Everything came: from now on it is in the store, when it has the announced size. */
  done(): Promise<void>;
  drop(): Promise<void>;
}

const nameOf = (url: string) => createHash("sha256").update(url).digest("hex");
const sumFor = (url: string): Hash => createHash("sha256").update(`${url}\n`);

export class PackageStore {
  /** Bytes on disk by file name, the longest unused first. */
  private readonly files = new Map<string, number>();
  private kept = 0;
  /** What is being downloaded: the room it was given, and how much of it is not written yet. */
  private readonly saving = new Map<string, { bytes: number; left: number }>();
  private loaded: Promise<void> | undefined;
  private warned = false;
  private readonly max: number;
  private readonly free: () => Promise<number>;

  constructor(
    readonly dir: string,
    o: PackageStoreOptions = {},
  ) {
    this.max = o.maxBytes ?? MAX_BYTES;
    this.free =
      o.free ??
      (async () => {
        const s = await statfs(path.parse(path.resolve(dir)).root);
        return s.bavail * s.bsize;
      });
  }

  /** Bytes in the store, with the room given to downloads that still run. */
  get bytes(): number {
    return this.kept + this.reserved("bytes");
  }

  /** The package from this address; `null`: not here, or not whole any more. The caller reads or destroys `body`. */
  async get(url: string): Promise<{ size: number; body: Readable } | null> {
    const name = nameOf(url);
    const at = path.join(this.dir, name);
    let file: FileHandle | undefined;
    try {
      await this.ready();
      if (!this.files.has(name)) return null;
      file = await open(at, "r");
      const size = (await file.stat()).size - SUM;
      if (size > 0) {
        const sum = sumFor(url);
        for await (const chunk of file.createReadStream({ start: 0, end: size - 1, autoClose: false, highWaterMark: 1024 ** 2 })) sum.update(chunk as Buffer);
        const { buffer } = await file.read(Buffer.alloc(SUM), 0, SUM, size);
        if (sum.digest().equals(buffer)) {
          if (this.files.has(name)) this.keep(name, size + SUM); // used last now, unless it was evicted meanwhile
          const now = new Date();
          await utimes(at, now, now).catch(() => {});
          return { size, body: file.createReadStream({ start: 0, end: size - 1 }) };
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") this.warn(e);
    }
    await file?.close().catch(() => {}); // before it is deleted: Windows keeps the name of an open file
    await this.remove(name);
    return null;
  }

  /** Make room for `size` bytes from this address; `null`: it is not to be kept, or somebody downloads it already. */
  async put(url: string, size: number): Promise<Incoming | null> {
    const name = nameOf(url);
    const temp = path.join(this.dir, `${name}.tmp`);
    const room = { bytes: size + SUM, left: size + SUM };
    try {
      await this.ready();
      const free = await this.free();
      // Nothing waits between these questions and the reservation, so downloads at the same time count each other.
      if (this.files.has(name) || this.saving.has(name)) return null;
      if (free - this.reserved("left") - room.bytes < KEEP_FREE || this.reserved("bytes") + room.bytes > this.max) return null;
      this.saving.set(name, room);
    } catch (e) {
      this.warn(e);
      return null;
    }

    const sum = sumFor(url);
    let file: FileHandle | undefined;
    let over = false;
    const drop = async () => {
      if (over) return;
      over = true;
      await file?.close().catch(() => {});
      if (file) await unlink(temp).catch(() => {}); // else the next `load` finds it
      this.saving.delete(name);
    };
    const step = async (work: () => Promise<unknown>) => {
      if (over) return;
      try {
        await work();
      } catch (e) {
        this.warn(e);
        await drop();
      }
    };
    const append = async (data: Uint8Array) => {
      await file!.appendFile(data);
      room.left -= data.length;
    };

    await step(async () => {
      await this.evict(() => this.bytes <= this.max);
      if (this.bytes > this.max) return drop();
      await mkdir(this.dir, { recursive: true });
      file = await open(temp, "w");
    });
    if (over) return null;
    return {
      write: (chunk) =>
        step(async () => {
          if (chunk.length + SUM > room.left) return drop(); // more than announced
          sum.update(chunk);
          await append(chunk);
        }),
      done: () =>
        step(async () => {
          if (room.left !== SUM) return drop(); // less than announced
          await append(sum.digest());
          await file!.close();
          await rename(temp, path.join(this.dir, name));
          over = true;
          this.saving.delete(name);
          this.keep(name, room.bytes);
        }),
      drop,
    };
  }

  /** Delete the package from this address. */
  async forget(url: string): Promise<void> {
    await this.ready().catch(() => {});
    await this.remove(nameOf(url));
  }

  /** Delete at least this many bytes, the longest unused first: the drive is needed for something else. */
  async release(bytes: number): Promise<void> {
    await this.ready().catch(() => {});
    const goal = Math.max(0, this.kept - bytes);
    await this.evict(() => this.kept <= goal);
  }

  private reserved(what: "bytes" | "left"): number {
    let n = 0;
    for (const s of this.saving.values()) n += s[what];
    return n;
  }

  /** Count a file, as the one used last. */
  private keep(name: string, bytes: number): void {
    this.kept += bytes - (this.files.get(name) ?? 0);
    this.files.delete(name);
    this.files.set(name, bytes);
  }

  private async evict(enough: () => boolean): Promise<void> {
    if (enough()) return;
    for (const name of [...this.files.keys()]) {
      await this.remove(name);
      if (enough()) return;
    }
  }

  private async remove(name: string): Promise<void> {
    const bytes = this.files.get(name);
    if (bytes === undefined) return;
    // Out of the list first, so that two downloads that need room do not both count on this one.
    this.files.delete(name);
    this.kept -= bytes;
    try {
      await unlink(path.join(this.dir, name));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT" && !this.files.has(name)) this.keep(name, bytes);
    }
  }

  /** What an earlier run of the core left, read once. */
  private ready(): Promise<void> {
    this.loaded ??= this.load().catch((e: unknown) => {
      this.loaded = undefined;
      throw e;
    });
    return this.loaded;
  }

  private async load(): Promise<void> {
    const names = await readdir(this.dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [] as string[];
      throw e;
    });
    const found = await Promise.all(names.filter((n) => FILE.test(n)).map(async (name) => ({ name, s: await stat(path.join(this.dir, name)).catch(() => null) })));
    found.sort((a, b) => (a.s?.mtimeMs ?? 0) - (b.s?.mtimeMs ?? 0));
    for (const { name, s } of found) if (s?.isFile()) this.keep(name, s.size);
    await Promise.all(names.filter((n) => TEMP.test(n)).map((n) => unlink(path.join(this.dir, n)).catch(() => {})));
  }

  private warn(e: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(`[core] a package for away jobs was not kept or could not be used: ${e instanceof Error ? e.message : String(e)}`);
  }
}
