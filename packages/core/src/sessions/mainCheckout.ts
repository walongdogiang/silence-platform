// A chat that moved into its own worktree keeps off the main checkout (T-228). Since the worktree lies inside that checkout
// (T-435.1), `../../..` leads there too, and the worktree's own path starts with the checkout's: both are told apart here.
import path from "node:path";
import type { ToolCall } from "../backends/types.js";
import { realExistingPrefix } from "../fs/workspaceFs.js";
import { shellOf } from "../permissions/rules.js";
import { PWD_VAR, resolvePath } from "../risk/classify.js";
import { fileUses, type MoreUses } from "../risk/fileUses.js";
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
  /** Folders its commands went to: the shell of Claude stays there for the next call, and nobody tells the core. */
  folders?: Set<string>;
}

/** So many folders are remembered, the last ones. */
const MAX_FOLDERS = 8;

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

  // 2. It runs there, or one of its paths leads there, from any folder the shell may be in.
  const reaches = (p: string) => isInside(main, p) && !isInside(path.join(main, WORKTREES_DIR), p) && !isInside(own, p) && !samePlace(p, path.join(main, path.dirname(WORKTREES_DIR)));
  const folders = (s.folders ??= new Set());
  const shell = shellOf(call);
  const bases = new Set([call.cwd || s.cwd, ...folders]);
  let hit = false;
  for (const base of bases) {
    const more: MoreUses = { trees: [], unclearOut: false, runs: [] };
    let paths: Array<string | null>;
    try {
      paths = fileUses(command, base, base, (c) => shellView(c).lines, shell === "direct" ? undefined : shell, more).flatMap((u) => (u.sure && u.path !== null ? [u.path] : []));
    } catch {
      // Nested too deep to read.
      return climbs(command);
    }
    for (const run of more.runs!) {
      if (run.cwd !== null) paths.push(run.cwd);
      for (const w of run.words) paths.push(...led(w, run.cwd));
      if (run.cwd !== null && !samePlace(s.cwd, run.cwd)) folders.add(run.cwd);
    }
    hit ||= paths.some((p) => p === null || reaches(p));
  }
  for (const f of folders) {
    if (folders.size <= MAX_FOLDERS) break;
    folders.delete(f);
  }
  return hit;
}

const samePlace = (a: string, b: string) => isInside(a, b) && isInside(b, a);

/** Where the paths with a `..` in the word `w` lead from `cwd`; null = nobody can tell. Also those in code: `require('../../x')`. */
function led(w: string, cwd: string | null): Array<string | null> {
  if (!climbs(w.replace(/["'`()]/g, "/"))) return [];
  const parts = w.split(/[\s"'`();|&<>=,{}[\]]+/).filter((p) => climbs(p) && !p.includes("://"));
  // What a command or a variable stands for is not known: `$(git rev-parse --git-common-dir)/..`.
  if (/\$[({]|`/.test(w.replace(new RegExp(PWD_VAR.source.replace("^", ""), "gi"), "")) && climbs(w)) return [null];
  return [...new Set([...(climbs(w) ? [w] : []), ...parts])].map((p) => (cwd === null && !/^(?:[\\/]|[A-Za-z]:)/.test(p) ? null : resolvePath(p, cwd ?? "", true)));
}
