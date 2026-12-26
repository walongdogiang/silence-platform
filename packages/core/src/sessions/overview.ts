// What the block at the top of Studio's history column shows of one chat (T-351.2): where it works, and the
// files the AI made. Read from git, `chat.jsonl` and the disk when asked; nothing is kept.
import { realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { repoTop } from "../git/snapshot.js";
import type { ChatRecord, TurnFile } from "../store/chatLog.js";
import { checkoutOf, isInside } from "../worktrees/worktrees.js";

/** Same shape as `ChatEnvironment` in packages/protocol. */
export interface ChatEnvironment {
  folder: string;
  name: string;
  branch?: string;
  commit?: string;
  worktree?: true;
}

/** Same shape as `ChatOutput` in packages/protocol. */
export interface ChatOutput {
  path: string;
  view?: true;
}

export interface ChatOutputs {
  files: ChatOutput[];
  cut?: true;
}

/** Files told at most, of those to look at and of the others: many of one kind must not push out the other. */
export const MAX_OUTPUTS = 500;
const AT_ONCE = 50;

/** Made to be looked at: documents, pictures, pages, tables, sound and film. Everything else is told too, as another file. */
const VIEW = /\.(md|markdown|txt|rtf|pdf|docx?|odt|epub|pptx?|odp|png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic|html?|csv|tsv|xlsx?|ods|mp4|webm|mov|mp3|wav|m4a)$/i;

/** The folder `folder` is in, as the user knows it: a worktree goes by its repository's name, its own folder is a date and a code. */
export async function environmentOf(folder: string): Promise<ChatEnvironment> {
  const name = path.basename(folder) || folder;
  const at = await checkoutOf(folder);
  if (!at) return { folder, name };
  return {
    folder,
    name: at.repo && !at.prefix ? at.repo : name,
    ...(at.branch ? { branch: at.branch } : at.commit ? { commit: at.commit } : {}),
    ...(at.linked ? { worktree: true } : {}),
  };
}

/** `\\host\share\…`: asking whether such a file exists already signs in to that host. */
const isRemote = (p: string) => /^[\\/]{2}/.test(p);
const key = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
const real = (p: string) => realpath(p).catch(() => path.resolve(p));

/**
 * The files the AI made in this chat that are still there: those to look at, then the others, each newest first (`path` inside `folder` is relative to it, with
 * `/`; else absolute). From `turn_files` (git: also what its commands made) and `new_file` (what it was let to write
 * where nothing was: without git, ignored by git, or outside the folder). `move`: the chat worked in `from` before
 * that turn; only for records that do not say where they are from.
 */
export async function outputsOf(folder: string, records: ChatRecord[], move?: { turn: number; from: string }): Promise<ChatOutputs> {
  const tops = new Map<string, Promise<string | null>>();
  const topOf = (dir: string) => {
    if (!tops.has(dir)) tops.set(dir, repoTop(dir));
    return tops.get(dir)!;
  };
  const made: string[] = [];
  const known = new Set<string>();
  const add = (p: string) => {
    if ((isRemote(p) && !isRemote(folder)) || known.has(key(p))) return;
    known.add(key(p));
    made.push(p);
  };
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i]!;
    if (r.type === "new_file") add(path.resolve(r.path));
    if (r.type !== "turn_files") continue;
    const files = r.files.filter((f) => f.change === "added" && !f.pulled);
    const root = files.length ? (r.root ?? (await topOf(move && r.turn < move.turn ? move.from : folder))) : null;
    // What its tools wrote before what a command left, and a report at the top before the insides of a package.
    const rank = (f: TurnFile) => (f.by === "tool" ? 0 : 1000) + f.path.split("/").length;
    files.sort((a, b) => rank(a) - rank(b));
    if (root) for (const f of files) add(path.resolve(root, f.path));
  }

  const [base, tmp, home] = await Promise.all([real(folder), real(os.tmpdir()), real(os.homedir())]);
  /** Drafts and the AI's own notes, outside the chat's folder: never on top. */
  const aside = (p: string) => isInside(tmp, p) || (isInside(home, p) && path.relative(home, p).split(path.sep).some((x) => x.startsWith(".")));
  const seen = new Set<string>();
  let cut = false;
  const still = async (paths: string[], view: boolean) => {
    const out: ChatOutput[] = [];
    for (let i = 0; i < paths.length && !(out.length === MAX_OUTPUTS && cut); i += AT_ONCE) {
      const there = await Promise.all(paths.slice(i, i + AT_ONCE).map(async (p) => ((await stat(p).catch(() => null))?.isFile() ? real(p) : null)));
      for (const p of there) {
        if (!p || seen.has(key(p))) continue;
        if (out.length === MAX_OUTPUTS) {
          cut = true;
          break;
        }
        seen.add(key(p));
        const inFolder = isInside(base, p);
        out.push({ path: inFolder ? path.relative(base, p).split(path.sep).join("/") : p, ...(view && (inFolder || !aside(p)) ? { view: true } : {}) });
      }
    }
    return out;
  };
  const files = [...(await still(made.filter((p) => VIEW.test(p)), true)), ...(await still(made.filter((p) => !VIEW.test(p)), false))];
  return { files, ...(cut ? { cut: true } : {}) };
}
