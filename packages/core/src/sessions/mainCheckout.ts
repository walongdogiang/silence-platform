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
  /**
   * Where the shell of each AI in the chat may be (by `parentCallId`, "" for the chat's own): the shell of Claude stays where the
   * last command went, and nobody tells the core. Missing: the chat's folder.
   */
  shells?: Map<string, ShellPlace>;
}

export interface ShellPlace {
  /** `null`: not known. */
  at: string[] | null;
  /** Folders of the worktree it went to before. It may still be in one: a `cd` can fail, or be refused after this was asked. */
  seen: string[];
}

/** With more places than this it is not known where the shell is. */
const MAX_PLACES = 8;

/** One way to spell a path in a command: `/`, lower case, `/d/x` and `/mnt/d/x` as `d:/x`. */
const plain = (s: string) => s.replace(/\\+/g, "/").toLowerCase().replace(/(^|[\s"'`=(:;,|&<>])\/(?:mnt\/|cygdrive\/)?([a-z])\/(?=[^/\s])/g, "$1$2:/");
const spelled = (p: string) => plain(p).replace(/\/+$/, "");
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const climbs = (w: string) => /(?:^|[\\/])\.\.(?=$|[\\/])/.test(w);

/** After a split: a write or edit in the main checkout, or a shell command that names it, runs in it, or may lead there. */
export async function touchesMain(s: Moved, call: ToolCall): Promise<boolean> {
  const main = s.linked?.main ?? s.splitFrom;
  const own = s.linked?.top ?? s.cwd;
  const aside = path.join(main, path.dirname(WORKTREES_DIR));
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

  // 2. It runs there, or one of its paths leads there, from where the shell may be.
  const shells = (s.shells ??= new Map());
  const who = call.parentCallId ?? "";
  const start = call.cwd || s.cwd;
  const { at: had, seen } = shells.get(who) ?? { at: undefined, seen: [] };
  // `cd <own worktree>` says where it is again.
  const at = had === null && /(?:^|[\s;&|(])(?:cd|chdir|pushd|sl|set-location|push-location)\s+(?:-\w+\s+)?["']?<own>/.test(text) ? [start] : had;
  if (at === null && climbs(command.replace(/["'`()\s=]/g, "/"))) return true;
  const shell = shellOf(call);
  const places = at ?? [start];
  const ends = new Set<string>();
  // `cd -` and `popd` go where an earlier call was.
  let lost = at === null || /(?:^|[\s;&|(])(?:(?:cd|chdir|sl|set-location)\s+[-+](?=$|[\s;&|)])|popd|pop-location)/.test(text);
  // The shells of other CLIs start in the chat's folder each time, so that counts as well.
  for (const base of new Set([...places, ...seen, start])) {
    const real = places.includes(base);
    /** Of a place where the shell only might be, `.5ilence` itself says nothing: `cd ../..` from two folders down ends at the top. */
    const reaches = (p: string) => isInside(main, p) && !isInside(path.join(main, WORKTREES_DIR), p) && !isInside(own, p) && !(real ? samePlace(p, aside) : isInside(aside, p));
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
      if (!run.end || !real) continue;
      if (run.cwd === null) lost = true;
      else ends.add(run.cwd);
    }
    // It is refused, so the shell stays where it was.
    if (paths.some((p) => p === null || reaches(p))) return true;
  }
  const inside = [...new Set([...seen, ...places, ...ends])].filter((p) => isInside(own, p) && !samePlace(p, start));
  shells.set(who, { at: lost || ends.size > MAX_PLACES ? null : [...ends], seen: inside.slice(-MAX_PLACES) });
  return false;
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
