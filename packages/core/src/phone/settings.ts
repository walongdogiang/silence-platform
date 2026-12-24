// What the user lets the phone do beyond looking (T-280.7, docs/frontend/phone.md): the projects it may give away jobs
// in, and whether it may write in chats. `<dataDir>/phone.json`, next to `remote.json`; changed in Studio only.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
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

interface Stored {
  projects: PhoneProject[];
  /** Not there: never chosen, so as before there was a switch. */
  chats?: boolean;
}

export interface PhoneSettingsView {
  projects: Array<Pick<PhoneProject, "id" | "name" | "folder">>;
  chats: boolean;
  /** The file is there but cannot be read: nothing is allowed until it can be, or until `reset`. */
  broken?: true;
}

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

function parse(text: string): Stored {
  const raw = JSON.parse(text) as { projects?: unknown; chats?: unknown };
  const isProject = (p: unknown): p is PhoneProject => typeof p === "object" && p !== null && ["id", "name", "folder", "root", "git_dir"].every((k) => typeof (p as Record<string, unknown>)[k] === "string" && (p as Record<string, unknown>)[k] !== "");
  if (!Array.isArray(raw.projects) || !raw.projects.every(isProject) || (raw.chats !== undefined && typeof raw.chats !== "boolean")) throw new Error("not the settings of the phone");
  return { projects: raw.projects, ...(raw.chats === undefined ? {} : { chats: raw.chats }) };
}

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
      if (!s) return { projects: [], chats: false, broken: true };
      return { projects: s.projects.map(({ id, name, folder }) => ({ id, name, folder })), chats: s.chats ?? true };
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
      if (!s) throw new Error("the settings of the phone cannot be read. Reset them first");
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
