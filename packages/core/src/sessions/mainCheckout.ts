// A chat that moved into its own worktree keeps off the main checkout (T-228). Since the worktree lies inside that checkout
// (T-435.1), `../../..` leads there too, and the worktree's own path starts with the checkout's: both are told apart here.
import os from "node:os";
import path from "node:path";
import type { ToolCall } from "../backends/types.js";
import { realExistingPrefix } from "../fs/workspaceFs.js";
import { shellOf } from "../permissions/rules.js";
import { canonical, NAV, PWD_VAR, resolvePath } from "../risk/classify.js";
import { fileUses, type MoreUses, TOP_VAR } from "../risk/fileUses.js";
import { shellView } from "../risk/shellView.js";
import { isInside } from "../worktrees/git.js";
import { mainCheckout, WORKTREES_DIR } from "../worktrees/place.js";
import { repoPrefix, repoRoot } from "../worktrees/worktrees.js";

/** A linked worktree, as git says: whoever made it, and whatever branch it is on. */
export interface Linked {
  /** Its top folder. */
  top: string;
  /** The main checkout. */
  main: string;
  /** The chat's folder, in the main checkout. */
  there: string;
}

/** Null when `cwd` is not in a linked worktree. */
export async function linkedAt(cwd: string): Promise<Linked | null> {
  const [top, main, prefix] = await Promise.all([repoRoot(cwd), mainCheckout(cwd), repoPrefix(cwd)]);
  return top && main && !isInside(top, main) ? { top, main, there: path.join(main, prefix) } : null;
}

/** `p` is in the checkout `root`, and not in one of the worktrees of chats that lie in it. */
export async function inCheckout(root: string, p: string): Promise<boolean> {
  const [r, at] = await Promise.all([realExistingPrefix(root), realExistingPrefix(p)]);
  return isInside(r, at) && !isInside(path.join(r, WORKTREES_DIR), at);
}

/** What `touchesMain` knows of a chat. */
export interface Moved {
  cwd: string;
  /** The folder of the main checkout it left. */
  splitFrom: string;
  linked?: Linked | null | undefined;
}

/** One way to spell a path in a command: `/`, lower case, `/d/x` and `/mnt/d/x` as `d:/x`. */
const plain = (s: string) => s.replace(/\\+/g, "/").toLowerCase().replace(/(^|[\s"'`=(:;,|&<>])\/(?:mnt\/|cygdrive\/)?([a-z])\/(?=[^/\s])/g, "$1$2:/");
const spelled = (p: string) => plain(p).replace(/\/+$/, "");
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const climbs = (w: string) => /(?:^|[\\/])\.\.(?=$|[\\/])/.test(w);

/** After a split: a write or edit in the main checkout, or a shell command that names it, runs in it, or may lead there. */
export async function touchesMain(s: Moved, call: ToolCall): Promise<boolean> {
  const main = s.linked?.main ?? s.splitFrom;
  const own = s.linked?.top ?? s.cwd;
  if (call.kind === "write" || call.kind === "edit") {
    for (const p of [call.args.path, call.args.moveTo]) {
      if (typeof p !== "string") continue;
      const [m, o, at] = await Promise.all([main, own, path.resolve(call.cwd || s.cwd, p)].map(realExistingPrefix));
      if (isInside(m!, at!) && !isInside(o!, at!)) return true;
    }
    return false;
  }
  if (call.kind !== "shell" || typeof call.args.command !== "string") return false;
  const command = call.args.command;

  // 1. It names the checkout, other than on the way to the chat's own worktree.
  let text = plain(command);
  for (const o of new Set([spelled(own), spelled(s.cwd)])) text = text.replace(new RegExp(`${literal(o)}(?=$|[\\s/"'\`;|&<>(),:])`, "g"), "<own>");
  for (const m of new Set([spelled(main), spelled(s.splitFrom)])) if (new RegExp(`${literal(m)}(?![\\w-])`).test(text)) return true;

  // No shell takes a line that long, and reading it takes seconds.
  if (command.length > 100_000) return climbs(command);

  // 2. A path of it leads there, or it goes where that may be. Where the shell is, nobody tells the core: the one of Claude stays where
  // an earlier command went, and a `cd` can fail. So that is never worked out. Each path is looked at by itself: from any folder of a
  // worktree, fewer than `CLIMB` levels up do not reach the main checkout, as long as no command takes the shell out of the worktree.
  const start = call.cwd || s.cwd;
  const nested = isInside(main, own);
  // `../../x` lands in `.5ilence` from the top of the worktree, and in the worktree from further down.
  const reaches = (p: string) => isInside(main, p) && !isInside(path.join(main, path.dirname(WORKTREES_DIR)), p) && !isInside(own, p);
  /** No place to work in: around the main checkout or beside it a plain name leads there, and between it and the worktree git works on it. */
  const off = (p: string) => reaches(p) || isInside(p, main) || (isInside(main, p) && !isInside(own, p));
  /** From there `../shop` or `../../shop` leads to it; further down it takes `CLIMB` levels. */
  const beside = (p: string) => isInside(path.dirname(main), p) && !isInside(own, p) && path.relative(path.dirname(main), p).split(path.sep).length < CLIMB;
  const more: MoreUses = { trees: [], unclearOut: false, runs: [] };
  /** Where it surely works: looked at on the disk too, a link in the worktree may lead to the main checkout. */
  const ends: string[] = [];
  /** Folders it works in. */
  const folders: string[] = [];
  try {
    const sent = shellOf(call);
    const uses = fileUses(command, start, start, (c) => shellView(c).lines, sent === "direct" ? undefined : sent, more);
    for (const u of uses) {
      if (!u.sure || u.path === null) continue;
      const at = full(u.path, start);
      // What lies in `.5ilence` itself is the main checkout's: to be read from there by a slip, not to be written.
      if (u.kind === "write" && isInside(main, at) && !isInside(path.join(main, WORKTREES_DIR), at) && !isInside(own, at)) return true;
      ends.push(at);
    }
  } catch {
    // Nested too deep to read.
    return climbs(command);
  }
  const shell = shellOf(call);
  /** To Git Bash `/tmp` is the user's temp folder, not one on the drive. */
  const temp = (w: string) => (shell === "posix" && process.platform === "win32" && /^\/tmp(?:\/|$)/.test(w) && !climbs(w) ? os.tmpdir() + w.slice(4) : w);
  const runs = more.runs!.map(({ cwd, words }) => {
    // `$(git rev-parse --show-toplevel)` is the top of the worktree, wherever in it the shell is; `$PWD/x` is `./x`.
    const known = words.map((w) => (w.startsWith(TOP_VAR) ? own + w.slice(TOP_VAR.length) : w).replace(PWD, "."));
    return { cwd: cwd === null ? null : full(temp(cwd), start), words: known, ...goesTo(known) };
  });
  // Which shell runs it is not always said. On Windows it may be PowerShell, unless a blank in the checkout's path makes that matter.
  const backslash = shell !== "posix" && (shell === "powershell" || !/[\s;&|]/.test(main));
  const none = madeUp(command, backslash, runs.flatMap((run) => run.to));
  const skip = new Set<string>();
  for (const { cwd, words, to, stays } of runs) {
    for (const w of to) {
      // WSL and Cygwin name drive D `/mnt/d`, `/cygdrive/d`.
      const p = placed(temp(w).replace(/^\/(?:mnt|cygdrive)(?=\/[A-Za-z](?:\/|$))/, ""), cwd ?? start);
      if (none(w)) {
        if (p !== null) skip.add(p);
        continue;
      }
      if (p === null || UNKNOWN.test(w) || (!isAbsolute(w) && levelsUp(w) > 0) || (stays && beside(p))) return true;
      // `[.][.]`, `{..,a}`: may stand for `..`. Else `app/[slug]` is a folder of that name, or leads to one beside it.
      if (/\[[^\]]*\.|\{[^}]*\.\./.test(w)) return true;
      if (p !== null) folders.push(p);
    }
    if (cwd !== null && !skip.has(cwd)) folders.push(cwd);
    for (const w of words) {
      const t = w.replace(/\b(?!file:)[a-z][a-z\d+.-]+:\/\/[^\s"'`]+/gi, "");
      if (!/(?:^|[\\/"'`(){},=>\s])\.[.*?[]/.test(t)) continue;
      // `$(git rev-parse --git-common-dir)/..`, `$X/../a`: where that is, nobody can tell.
      if (t.split(/[\s"'`(),;|&<>=]+/).some((p) => climbs(p) && VARIABLE.test(p)) || /[)`][\\/](?:[^\s"'`]*[\\/])?\.\.(?![^\\/\s"'`)])/.test(t)) return true;
      // Three in a row, also glued to an option or a `:` (`-o../../../x`, `-v ../../..:/w`).
      if (nested && /\.\.(?:[\\/]+(?:\.[\\/]+)*\.\.){2}/.test(t)) return true;
      for (const p of new Set([t, ...t.split(/[\s"'`();|&<>=,]+|(?<=[^A-Za-z]|[A-Za-z]{2}):|^-[A-Za-z](?=\.)/)])) {
        if (nested && !isAbsolute(p) && levelsUp(p) >= CLIMB) return true;
        const there = isAbsolute(p) || !nested ? placed(p, cwd ?? start) : null;
        if (there !== null && climbs(p) && reaches(there)) return true;
      }
    }
  }
  // So many are looked up on the disk; a command that names more is not one to be read at a glance either.
  // A share is not: that would go over the network.
  const local = (of: string[]) => [...new Set(of)].filter((p) => !/^[\\/]{2}/.test(p));
  const [files, dirs] = [local(ends), local(folders)];
  if (files.length + dirs.length > MAX_LOOKS || files.some(reaches) || dirs.some(off)) return true;
  if ((await Promise.all(files.map(realExistingPrefix))).some(reaches) || (await Promise.all(dirs.map(realExistingPrefix))).some(off)) return true;
  // From a folder elsewhere the way to it goes by its name. Beside it no shell of a worktree in it stays, so there it takes more than the last one.
  const up = path.basename(path.dirname(main));
  const name = spelled(nested && up ? `${up}/${path.basename(main)}` : path.basename(main));
  return new RegExp(`\\.\\./(?:[^\\s"'\`;|&]*/)?${literal(name)}(?![\\w.-])`).test(text);
}

const MAX_LOOKS = 500;

/**
 * Whether a folder was only made up. A command is read in several ways, in case a shell reads it so: one takes the `\"` at the end of
 * `"D:\x\"; npm test` for an escaped quote, and the next words for a part of the folder. Such a name is not in the command, and it
 * starts with a folder that is: `real`, which is judged itself. Without that one nothing is passed over.
 */
function madeUp(command: string, backslash: boolean, targets: string[]): (w: string) => boolean {
  const bare = (s: string) => s.replace(/["'`\\/]/g, "").toLowerCase();
  // Where a `\` is no escape, `D:\x\; npm test` ends the folder there. In bash `R\ \&\ D` is a name.
  const text = bare(command.replace(backslash ? /\\(?=["'\s;&|])/g : /\\["']/g, "\0"));
  const known = (w: string) => !w.includes('"') && text.includes(bare(w));
  const real = [...new Set(targets.filter(known).map(spelled))];
  // One that goes up is looked at in any case.
  return (w) => !known(w) && !climbs(w) && real.some((q) => q !== "" && spelled(w).startsWith(q) && /^[^/]/.test(spelled(w).slice(q.length)));
}

/**
 * `p` with its drive and its top. To Node `c:`, as `/c` comes out, is the folder that the core itself has on drive C, and `/x` is on the
 * drive of the core: what is meant is the top of C, and the drive of the chat's folder, `from`.
 */
function full(p: string, from: string): string {
  if (/^[A-Za-z]:$/.test(p)) return `${p}/`;
  const drive = process.platform === "win32" ? /^[A-Za-z]:/.exec(from)?.[0] : undefined;
  return drive && /^[\\/](?![\\/])/.test(p) ? drive + p : p;
}
/** `resolvePath`, for a place on the disk. */
function placed(p: string, from: string): string | null {
  const at = resolvePath(p, from, true);
  return at === null ? null : full(at, from);
}

/** Levels from the top of a worktree up to the main checkout. */
const CLIMB = WORKTREES_DIR.split("/").length + 1;
const isAbsolute = (w: string) => /^["']?(?:[\\/]|[A-Za-z]:)/.test(w);
const PWD = new RegExp(PWD_VAR.source.replace("^", ""), "gi");
const VARIABLE = /\$[\w({]|%\w+%|^~/;
/** Nobody can tell which folder that is. `D:` and `D:x` start where drive D was last. */
const UNKNOWN = /[$`*?]|%\w+%|^~|^[A-Za-z]:(?![\\/])/;

/** How far `p` goes up, by its text alone. A wildcard such as `.*` stands for `..` in some shells. */
function levelsUp(p: string): number {
  let at = 0;
  let top = 0;
  for (const n of p.split(/[\\/]+/)) {
    if (n === "" || n === ".") continue;
    at += n === ".." || /^\.[*?[]/.test(n) ? -1 : 1;
    top = Math.min(top, at);
  }
  return -top;
}

const BEFORE = new Set(["builtin", "command", "exec", "time", "if", "then", "else", "elif", "while", "until", "do", "!", "{", "("]);

/**
 * The folders a command goes to or works in: `cd x`, `git -C x`, `env --chdir=x`. Not `popd` and `cd -`: they go back to where this shell was,
 * and it was never in the main checkout, as the chat's CLI is closed and started anew when it moves (`splitAndContinue`).
 */
function goesTo(words: string[]): { to: string[]; /** The shell may be there for the next command too. */ stays: boolean } {
  const first = words.findIndex((w) => !BEFORE.has(w.toLowerCase()) && !/^\w+=/.test(w));
  const name = words[first] ?? "";
  // PowerShell and cmd.exe also take `cd..`.
  if (/^(?:cd|chdir)[.\\/]/i.test(name)) return { to: [name.replace(/^[a-z]+/i, "")], stays: true };
  // Windows changes the drive with its name alone.
  if (/^[A-Za-z]:$/.test(name)) return { to: [name], stays: true };
  // `cd` alone goes home.
  const nav = name !== "" && (NAV.includes(canonical(name)) || /^chdir$/i.test(name));
  const to = nav ? words.slice(first + 1).map((w) => w.replace(/^-\w+:(?=.)/, "")).filter((w) => !/^[-+]/.test(w)) : [];
  // `cd /d D:\\x` of cmd.exe.
  if (to.length > 1 && /^\/d$/i.test(to[0]!)) to.shift();
  if (nav && to.length === 0 && words.length === first + 1 && !/^(?:push|pop)/i.test(canonical(name))) to.push("~");
  const sudo = /^(?:sudo|doas)$/i.test(name);
  const folder = (w: string, i: number) => (/^(?:-C|--chdir|--directory)$/.test(w) || (sudo && w === "-D") ? words[i + 1] : /^(?:-C(?=[.\\/~$%"'`]|[A-Za-z]:)|--(?:chdir|directory)=)(.+)$/.exec(w)?.[1]);
  // Only one: what follows belongs to a reading that took the next command along.
  return { to: [...to.slice(0, 1), ...words.map(folder).filter((w) => w !== undefined)], stays: nav };
}
