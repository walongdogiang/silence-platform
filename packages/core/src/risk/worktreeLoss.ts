// The worktrees of chats lie inside the project, in `.5ilence/worktrees` (T-435.1). To the Risk Engine they are another folder:
// `inWorktrees` says what is in one. A command that deletes a folder around them takes the unsaved work of other chats along,
// though it names nothing outside the project: `losesWorktrees` finds those. Too strict rather than too loose.
import { existsSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { canonical } from "./classify.js";
import { programName } from "./command.js";
import type { FileUse, MoreUses } from "./fileUses.js";
import { canName, hasWildcard, spellsName } from "./globs.js";

const PLACE = [".5ilence", "worktrees"];

/** Names `.5ilence`, or a wildcard that spells a piece of it: `.5i*`, not `.*`, which is about any name with a dot. */
const isPlace = (segs: string[], i: number, n: number) => canName(segs.slice(i, i + n), PLACE.slice(0, n)) && spellsName(segs[i]!.replace(/^\./, ""));

/** `abs` (normalized) is below a `.5ilence/worktrees` somewhere in `root`. Not that folder itself. */
export function inWorktrees(abs: string, root: string): boolean {
  const segs = abs.slice(root.length).split("/").filter(Boolean);
  return segs.some((_, i) => i + PLACE.length < segs.length && isPlace(segs, i, PLACE.length));
}

/** There is a worktree in `.5ilence/worktrees` of `dir`. */
function hasWorktrees(dir: string): boolean {
  // A share is not looked at: that would go over the network.
  if (/^[\\/]{2}/.test(dir)) return false;
  try {
    return readdirSync(path.join(dir, ...PLACE), { withFileTypes: true }).some((e) => e.isDirectory());
  } catch {
    return false;
  }
}

/** The top of the checkout `dir` is in, else `dir`. */
function topOf(dir: string): string {
  for (let d = dir, up = ""; ; d = up) {
    if (existsSync(path.join(d, ".git"))) return d;
    up = path.dirname(d);
    if (up === d) return dir;
  }
}

/** Deleting or moving `p` takes worktrees along. Windows knows a folder under any case, a short name (`5ILENC~1`) and through a link. */
const around = (p: string): boolean => takes(p) || (!hasWildcard(p) && !/^[\\/]{2}/.test(p) && takes(onDisk(p)));

function onDisk(p: string): string {
  try {
    return realpathSync.native(p).replace(/\\/g, "/");
  } catch {
    return p;
  }
}

function takes(p: string): boolean {
  const segs = p.toLowerCase().split("/");
  const wild = segs.findIndex(hasWildcard);
  if ([1, 2].some((n) => segs.length >= n && isPlace(segs, segs.length - n, n))) return true;
  if (wild < 0) return hasWorktrees(p);
  // `*` takes names with a dot along in PowerShell. What is there decides: `.*` is mostly about something else.
  const rest = segs.slice(wild, wild + PLACE.length);
  return (rest[0] === "**" || canName(rest, PLACE.slice(0, rest.length))) && hasWorktrees(`${p.split("/").slice(0, wild).join("/")}/`);
}

const DRY = /^(?:--dry-run|-[a-z]*n[a-z]*)$/i;

/** A command that may delete worktrees of chats together with the folder they lie in. `uses`, `runs`: what `fileUses` found. */
export function losesWorktrees(uses: FileUse[], runs: NonNullable<MoreUses["runs"]>, ws: string): boolean {
  if (uses.some((u) => (u.gone || (u.kind === "write" && u.tree === "all")) && u.path !== null && around(u.path))) return true;
  let listed = false;
  for (const { cwd, words } of runs) {
    const dir = cwd ?? ws;
    const g = words.findIndex((w) => programName(w) === "git");
    const args = g < 0 ? [] : words.slice(g + 1);
    // Ignored files are only taken with these options, and the worktrees are ignored.
    const clean = args.includes("clean") && !args.some((a) => DRY.test(a)) && args.some((a) => /^-[a-z]*x/i.test(a) || a.toLowerCase().includes(PLACE[0]!));
    const stash = args.includes("stash") && args.some((a) => /^(?:-[a-z]*a[a-z]*|--a\w*)$/.test(a));
    if ((clean || stash) && hasWorktrees(topOf(dir))) return true;
    const prog = words[0] === undefined ? "" : canonical(words[0]);
    const roots = (stop: (w: string) => boolean) => {
      const end = words.findIndex((w, i) => i > 0 && stop(w));
      const named = words.slice(1, end < 0 ? undefined : end).filter((w) => !w.startsWith("-"));
      return (named.length ? named : ["."]).map((w) => path.resolve(dir, w));
    };
    if (programName(words[0] ?? "") === "find" && words.some((w) => /^-(?:exec|ok)(?:dir)?$/.test(w)) && roots((w) => /^[-(!]/.test(w)).some((r) => hasWorktrees(r) || hasWorktrees(topOf(r)))) return true;
    if (prog === "get-childitem" && words.some((w) => /^-(?:r\w*|\w*R\w*)$/.test(w) || /^-recurse/i.test(w))) listed ||= roots(() => false).some((r) => hasWorktrees(r) || hasWorktrees(topOf(r)));
    else if (listed && words.some((w) => canonical(w) === "remove-item")) return true;
  }
  return false;
}
