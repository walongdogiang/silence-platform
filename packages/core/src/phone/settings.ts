// What the user lets the phone do beyond looking (T-280.7, docs/frontend/phone.md): the projects it may give away jobs
// in, whether it may write in chats and allow steps there (T-327.4), and the PIN it needs to push a result to GitHub (T-280.14). `<dataDir>/phone.json`, next
// to `remote.json`; changed in Studio only.
import { execFile } from "node:child_process";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectName } from "../sessions/personal.js";

export interface PhoneProject {
  id: string;
  name: string;
  /** The folder that was open when it was allowed: its Claude configuration may be approved under this name. */
  folder: string;
  /** Top folder of the checkout. */
  root: string;
  /** The repository, the same for all of its worktrees. */
  git_dir: string;
}

/** `wrong`: tries since the last right one. Hex. */
interface StoredPin {
  salt: string;
  hash: string;
  wrong: number;
}

interface Stored {
  projects: PhoneProject[];
  /** Not there: never chosen, so as before there was a switch. */
  chats?: boolean;
  /** Not there: no. */
  approve?: boolean;
  pin?: StoredPin;
}

/** `locked`: too many wrong tries; setting a new PIN or removing it, in Studio only, ends that. */
export type PhonePinState = "none" | "set" | "locked";
export type PinTry = { ok: true } | { code: "pin_missing" | "pin_format" } | { code: "pin_wrong"; left: number } | { code: "pin_locked"; /** This try was the last one. */ now?: true };

export interface PhoneSettingsView {
  projects: Array<Pick<PhoneProject, "id" | "name" | "folder">>;
  chats: boolean;
  approve: boolean;
  pin: PhonePinState;
  /** The file is there but cannot be read: nothing is allowed until it can be, or until `reset`. */
  broken?: true;
}

/** Wrong tries until the PIN is locked. */
const PIN_TRIES = 5;
const PIN = /^[0-9]{6,12}$/;
const pinState = (s: Stored | null): PhonePinState => (!s?.pin ? "none" : s.pin.wrong >= PIN_TRIES ? "locked" : "set");
const pinHash = (pin: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => scrypt(pin, Buffer.from(salt, "hex"), 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))));
/** `111111`, `123456`, `987654`, `7890123`. */
const easyPin = (pin: string) => [0, 1, 9].some((step) => [...pin].every((d, i) => i === 0 || (Number(d) - Number(pin[i - 1]) + 10) % 10 === step));

const READS = 4;
const READ_AGAIN_MS = 60;
const samePath = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Whether a job belongs to a project. `git_dir` is set by the core when the job starts; the oldest records have none. */
export const inProject = (job: { root: string; git_dir?: string }, p: Pick<PhoneProject, "root" | "git_dir">): boolean =>
  job.git_dir ? samePath(job.git_dir, p.git_dir) : samePath(job.root, p.root);

const git = (cwd: string, args: string[]) =>
  new Promise<string | null>((resolve) => {
    execFile("git", args, { cwd, timeout: 10_000, windowsHide: true }, (err, out) => resolve(err ? null : out.trim() || null));
  });

const real = (p: string) => realpath(p).catch(() => null);

/**
 * Whether `folder` is in a checkout of the project: its top folder is one git itself lists for that repository. Asking the
 * folder is not enough: a `.git` file in it can name any repository (T-327.5). A folder that is gone is in none.
 */
export async function inCheckoutOf(p: Pick<PhoneProject, "git_dir">, folder: string): Promise<boolean> {
  const asked = await real(folder);
  const top = asked && (await git(asked, ["rev-parse", "--show-toplevel"]));
  const at = top && (await real(top));
  if (!at) return false;
  const list = (await git(path.dirname(p.git_dir), ["--git-dir", p.git_dir, "worktree", "list", "--porcelain"])) ?? "";
  for (const line of list.split(/\r?\n/)) {
    const one = line.startsWith("worktree ") ? await real(line.slice(9)) : null;
    if (one && samePath(one, at)) return true;
  }
  return false;
}

function parse(text: string): Stored {
  const raw = JSON.parse(text) as { projects?: unknown; chats?: unknown; approve?: unknown; pin?: unknown };
  const isProject = (p: unknown): p is PhoneProject => typeof p === "object" && p !== null && ["id", "name", "folder", "root", "git_dir"].every((k) => typeof (p as Record<string, unknown>)[k] === "string" && (p as Record<string, unknown>)[k] !== "");
  const isPin = (p: unknown): p is StoredPin => {
    const { salt, hash, wrong } = (p ?? {}) as Partial<Record<keyof StoredPin, unknown>>;
    return typeof salt === "string" && /^[0-9a-f]{32}$/.test(salt) && typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) && Number.isInteger(wrong) && (wrong as number) >= 0;
  };
  const { projects, chats, approve, pin } = raw;
  if (!Array.isArray(projects) || !projects.every(isProject) || (chats !== undefined && typeof chats !== "boolean") || (approve !== undefined && typeof approve !== "boolean") || (pin !== undefined && !isPin(pin))) throw new Error("not the settings of the phone");
  return { projects, ...(chats === undefined ? {} : { chats }), ...(approve === undefined ? {} : { approve }), ...(pin === undefined ? {} : { pin }) };
}

const UNREADABLE = "the settings of the phone cannot be read. Reset them first";

export class PhoneSettings {
  private readonly file: string;
  /** What is on the disk, once it could be read. */
  private state: Stored | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "phone.json");
  }

  view(): Promise<PhoneSettingsView> {
    return this.with(async () => {
      const s = await this.read();
      if (!s) return { projects: [], chats: false, approve: false, pin: "none", broken: true };
      return { projects: s.projects.map(({ id, name, folder }) => ({ id, name, folder })), chats: s.chats ?? true, approve: s.approve ?? false, pin: pinState(s) };
    });
  }

  /** None while the file cannot be read. */
  projects(): Promise<PhoneProject[]> {
    return this.with(async () => (await this.read())?.projects ?? []);
  }

  /** May the phone write in chats that are open in Studio. */
  chats(): Promise<boolean> {
    return this.with(async () => {
      const s = await this.read();
      return s ? (s.chats ?? true) : false;
    });
  }

  setChats(chats: boolean): Promise<void> {
    return this.change((s) => ({ ...s, chats }));
  }

  /** May the phone allow a step that waits in a chat (T-327.4). Off until the user turns it on. */
  approve(): Promise<boolean> {
    return this.with(async () => (await this.read())?.approve ?? false);
  }

  setApprove(approve: boolean): Promise<void> {
    return this.change((s) => ({ ...s, approve }));
  }

  /** A new PIN; it also ends a lock. What it may not be is said without repeating it. */
  setPin(pin: unknown): Promise<void> {
    return this.with(async () => {
      if (typeof pin !== "string" || !PIN.test(pin)) throw new Error("a PIN has 6 to 12 digits and nothing else");
      if (easyPin(pin)) throw new Error("this PIN is too easy to guess: do not repeat one digit or count up or down");
      const s = await this.read();
      if (!s) throw new Error(UNREADABLE);
      const salt = randomBytes(16).toString("hex");
      await this.save({ ...s, pin: { salt, hash: (await pinHash(pin, salt)).toString("hex"), wrong: 0 } });
    });
  }

  /** Forget the PIN, its lock too: the phone can push nothing until there is a new one (T-319). */
  removePin(): Promise<void> {
    return this.change(({ pin: _gone, ...rest }) => rest);
  }

  /**
   * One try, one at a time. It is counted on the disk before anything is compared: many tries at once, or ending the core in
   * the middle, give no more than five. Throws when it could not be counted.
   */
  tryPin(pin: unknown): Promise<PinTry> {
    return this.with(async () => {
      const s = await this.read();
      if (!s?.pin) return { code: "pin_missing" };
      if (pinState(s) === "locked") return { code: "pin_locked" };
      if (typeof pin !== "string" || !PIN.test(pin)) return { code: "pin_format" };
      const { salt, hash } = s.pin;
      const wrong = s.pin.wrong + 1;
      await this.save({ ...s, pin: { salt, hash, wrong } });
      if (timingSafeEqual(await pinHash(pin, salt), Buffer.from(hash, "hex"))) {
        const right: Stored = { ...s, pin: { salt, hash, wrong: 0 } };
        await this.save(right).catch(() => void (this.state = right)); // the disk keeps one try too many: no reason to refuse
        return { ok: true };
      }
      return wrong >= PIN_TRIES ? { code: "pin_locked", now: true } : { code: "pin_wrong", left: PIN_TRIES - wrong };
    });
  }

  /** Allow the project of a folder. One line for each repository: allowed from another worktree, that one takes its place. */
  async allow(folder: string): Promise<PhoneProject> {
    const top = await git(folder, ["rev-parse", "--show-toplevel"]);
    const common = top && (await git(top, ["rev-parse", "--git-common-dir"]));
    if (!top || !common) throw new Error("this folder is not in a git repository");
    const root = path.resolve(top);
    // As `jobs/repo.ts` → `inspect` has it in the record of a job.
    const found = { name: await projectName(root), folder: path.resolve(folder), root, git_dir: path.resolve(root, common) };
    let project!: PhoneProject;
    await this.change((s) => {
      const old = s.projects.find((p) => samePath(p.git_dir, found.git_dir));
      project = { id: old?.id ?? randomBytes(8).toString("hex"), ...found };
      return { ...s, projects: old ? s.projects.map((p) => (p === old ? project : p)) : [...s.projects, project] };
    });
    return project;
  }

  remove(id: string): Promise<void> {
    return this.change((s) => ({ ...s, projects: s.projects.filter((p) => p.id !== id) }));
  }

  /** Start anew after the file broke. The user may have kept the phone out of chats: that is the side to err on. */
  reset(): Promise<void> {
    return this.with(async () => {
      if (await this.read()) return; // it can be read after all
      await this.save({ projects: [], chats: false });
    });
  }

  private change(to: (s: Stored) => Stored): Promise<void> {
    return this.with(async () => {
      const s = await this.read();
      if (!s) throw new Error(UNREADABLE);
      await this.save(to(s));
    });
  }

  /** `null`: the file is there, but cannot be read now. Not remembered: a virus scanner lets go of it again. */
  private async read(): Promise<Stored | null> {
    for (let i = 0; !this.state && i < READS; i++) {
      if (i) await new Promise((r) => setTimeout(r, READ_AGAIN_MS));
      try {
        this.state = parse(await readFile(this.file, "utf8"));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") this.state = { projects: [] };
      }
    }
    return this.state;
  }

  private async save(s: Stored): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const body = `${JSON.stringify(s, null, 2)}\n`;
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, body, { mode: 0o600, flush: true });
    try {
      await rename(tmp, this.file);
    } catch {
      await writeFile(this.file, body, { mode: 0o600, flush: true }); // Windows refuses the rename while something reads the old one
    }
    this.state = s;
  }

  /** One at a time. */
  private with<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }
}
