// The folder of one added account (T-227.3 Claude, T-418.1 Codex): the CLI keeps that account's login in it by itself, and what all
// accounts share are junctions to the CLI's main folder. Removing such a folder must never reach what the links lead to.
import { createHash, randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readdir, readFile, realpath, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { retry } from "../store/retry.js";
import { replace } from "./vault.js";

/** Says which core made the folder: another core (a test copy of Studio) never removes it. */
export const MARKER = ".5ilence.json";

export const missing = (e: NodeJS.ErrnoException) => {
  if (e.code === "ENOENT") return null;
  throw e;
};

export abstract class AccountHomes {
  constructor(
    protected readonly coreDir: string,
    readonly root: string,
    readonly main: string,
  ) {}

  dir(folder: string): string {
    if (!/^[a-f0-9-]{36}$/.test(folder)) throw new Error("bad account folder");
    return path.join(this.root, folder);
  }

  /** An empty folder to sign in to. No links yet: a sign-in that fails leaves nothing that leads to the main folder. */
  async create(): Promise<string> {
    const folder = randomUUID();
    await mkdir(this.dir(folder), { recursive: true });
    await writeFile(path.join(this.dir(folder), MARKER), JSON.stringify({ core: this.coreDir }));
    return folder;
  }

  /** Bring the folder in line with the main one; before every start of Claude on it, one at a time. */
  prepare(folder: string): Promise<string> {
    const run = this.preparing.then(() => this.bring(folder));
    this.preparing = run.catch(() => undefined);
    return run;
  }

  private preparing: Promise<unknown> = Promise.resolve();

  protected abstract bring(folder: string): Promise<string>;
  abstract remove(folder: string): Promise<void>;

  /** Make `name` in the folder a link to the main one's. */
  protected async link(dir: string, name: string): Promise<void> {
    const from = path.join(dir, name);
    const to = path.join(this.main, name);
    await mkdir(to, { recursive: true });
    const now = await lstat(from).catch(missing);
    if (now?.isSymbolicLink()) {
      if ((await real(from)) === (await real(to))) return;
      await unlink(from);
    } else if (now) {
      // The CLI made its own: what is in it moves to the shared one.
      await this.carry(from, to);
      await rm(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    await symlink(to, from, "junction");
  }

  /** Copy what `from` holds into `to`; a file that is there with other text stays, the new one gets a name next to it. */
  protected async carry(from: string, to: string): Promise<void> {
    await mkdir(to, { recursive: true });
    for (const e of await readdir(from, { withFileTypes: true })) {
      const [a, b] = [path.join(from, e.name), path.join(to, e.name)];
      const there = await lstat(b).catch(missing);
      if (e.isDirectory() && (there === null || (await stat(b)).isDirectory())) {
        await this.carry(a, b);
        continue;
      }
      if (there?.isFile() && e.isFile() && (await readFile(a)).equals(await readFile(b))) continue;
      const { name, ext } = path.parse(e.name);
      // Named after its text: a copy that was cut short and starts again makes no second one.
      const id = e.isFile() ? createHash("sha256").update(await readFile(a)).digest("hex").slice(0, 8) : "link";
      const free = there === null ? b : path.join(to, `${name}.from-account-${id}${ext}`);
      if (free !== b && (await lstat(free).catch(missing)) !== null) continue;
      await cp(a, free, { recursive: true, verbatimSymlinks: true, force: false, errorOnExist: true });
    }
  }

  protected async ours(folder: string): Promise<boolean> {
    const text = await readFile(path.join(this.dir(folder), MARKER), "utf8").catch(() => "");
    try {
      return (JSON.parse(text) as { core?: unknown }).core === this.coreDir;
    } catch {
      return false;
    }
  }

  /** Remove this core's folders that no saved account uses (a sign-in cut short, a removal that failed). */
  async sweep(used: ReadonlySet<string>): Promise<void> {
    for (const name of await readdir(this.root).catch(() => [] as string[])) {
      if (/^[a-f0-9-]{36}$/.test(name) && !used.has(name)) await this.remove(name).catch(() => undefined);
    }
  }
}

/** Whether `dir` has anything in it. */
export const holds = (dir: string): Promise<boolean> => readdir(dir).then((x) => x.length > 0, () => false);

/** Write only what changed: a Claude that runs has the file open, and a new one is held for a moment by Windows' virus scan. */
export async function keep(file: string, text: string): Promise<void> {
  if ((await readFile(file, "utf8").catch(missing)) !== text) await retry(() => replace(file, text));
}

export const real = (p: string): Promise<string | null> => realpath(p).then((x) => x.toLowerCase(), () => null);
