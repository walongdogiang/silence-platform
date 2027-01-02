// A chat that moved into its own worktree keeps off the main checkout (T-228). Since the worktree lies inside that checkout
// (T-435.1), `../../..` leads there too, and the worktree's own path starts with the checkout's: both are told apart here.
import path from "node:path";
import type { ToolCall } from "../backends/types.js";
import { realExistingPrefix } from "../fs/workspaceFs.js";
import { shellOf } from "../permissions/rules.js";
import { canonical, NAV, PWD_VAR, resolvePath } from "../risk/classify.js";
import { type FileUse, fileUses, type MoreUses } from "../risk/fileUses.js";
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

  // 2. It runs there, or a path of it leads there. The shell of Claude stays where an earlier command went, which nobody tells the
  // core, and following it by guess leaves gaps (a `cd` can fail, go back, be refused later). So nothing is remembered: no `cd`
  // leaves the worktree, and from wherever in it the shell is, fewer than `CLIMB` levels up do not reach the main checkout.
  const start = call.cwd || s.cwd;
  const nested = isInside(main, own);
  // `../../x` lands in `.5ilence` from the top of the worktree, and in the worktree from further down.
  const reaches = (p: string) => isInside(main, p) && !isInside(path.join(main, path.dirname(WORKTREES_DIR)), p) && !isInside(own, p);
  /** Above the worktree: from there a plain name may lead to the main checkout, and git works on it. */
  const above = (p: string) => isInside(p, own) && !isInside(own, p);
  const up = (p: string) => path.relative(start, p).split(path.sep).filter((n) => n === "..").length;
  const more: MoreUses = { trees: [], unclearOut: false, runs: [] };
  let uses: FileUse[];
  try {
    const shell = shellOf(call);
    uses = fileUses(command, start, start, (c) => shellView(c).lines, shell === "direct" ? undefined : shell, more);
  } catch {
    // Nested too deep to read.
    return climbs(command);
  }
  if (uses.some((u) => u.sure && u.path !== null && reaches(u.path))) return true;
  for (const { cwd, words } of more.runs!) {
    if (cwd !== null && (reaches(cwd) || (nested && above(cwd)))) return true;
    const goes = nested && words[0] !== undefined && NAV.includes(canonical(words[0]));
    for (const w of words) {
      for (const p of led(w, cwd)) {
        if (p === null || reaches(p)) return true;
        if (nested && !isAbsolute(w) && (cwd === null || isInside(own, cwd)) && up(p) >= (goes ? 1 : CLIMB)) return true;
      }
    }
  }
  // From a folder elsewhere the way to it goes by its name.
  return new RegExp(`\\.\\./(?:[^\\s"'\`;|&]*/)?${literal(spelled(path.basename(main)))}(?![\\w.-])`).test(text);
}

/** Levels from the top of a worktree up to the main checkout. */
const CLIMB = WORKTREES_DIR.split("/").length + 1;
const isAbsolute = (w: string) => /^["']?(?:[\\/]|[A-Za-z]:)/.test(w);

/** Where the paths with a `..` in the word `w` lead from `cwd`; null = nobody can tell. Also those in code: `require('../../x')`. */
function led(w: string, cwd: string | null): Array<string | null> {
  if (!climbs(w.replace(/["'`()]/g, "/"))) return [];
  const parts = w.split(/[\s"'`();|&<>=,{}[\]]+/).filter((p) => climbs(p) && !p.includes("://"));
  // What a command or a variable stands for is not known: `$(git rev-parse --git-common-dir)/..`.
  if (/\$[({]|`/.test(w.replace(new RegExp(PWD_VAR.source.replace("^", ""), "gi"), "")) && climbs(w)) return [null];
  return [...new Set([...(climbs(w) ? [w] : []), ...parts])].map((p) => (cwd === null && !/^(?:[\\/]|[A-Za-z]:)/.test(p) ? null : resolvePath(p, cwd ?? "", true)));
}
