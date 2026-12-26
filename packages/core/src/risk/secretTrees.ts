// Whether a command that reads or moves a whole folder (`grep -r x .`, `rg -uu x`, `cp -r a b`, `mv a b`), or the search tool of an AI, takes
// a secret file that is there now (T-350, T-354).
// It looks at names on the disk, never into a file, and starts no program.
import { type Dirent, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { canName, hasWildcard } from "./globs.js";
import { ignored, ignoreLevel, type IgnoreLevel, type IgnoreRule, judged, ignoreRule, namesOf } from "./ignoreFiles.js";

/** A folder whose files a command reads with those of the folders below it. */
export interface TreeRead {
  /** Absolute, `/` between folders, wildcards kept. */
  dir: string;
  /** Where the command runs, and `dir` seen from the other folders it may be in when that one is not there (`cd x; grep -r y .`). */
  cwd: string | null;
  others: string[];
  /** Only the names are listed; read when they go on to another command. */
  listed?: true;
  /** Names it takes (`keep`) and leaves out: the last that fits counts. One that fits none is read, unless the first is `keep`. */
  files?: Array<{ glob: string; keep: boolean }>;
  /** Names of folders that it leaves out. */
  notDirs?: string[];
  /** `rg -g`: like the lines of `.gitignore`, `!x` leaves out. */
  globs?: string[];
  /** `rg -t`. */
  types?: string[];
  /** Its masks take only code: nothing to ask when there is too much to look at. */
  code?: true;
  /** Packages from the network do not count either when `dir` is one of them or their folder: `mv node_modules x`. */
  skipsPackages?: true;
  /** The ignore files above `dir` count in full for the files right in it. */
  knowsAbove?: true;
  /** Left out, unless a rule brings them back: names that start with a dot, what git ignores. */
  skipsHidden?: boolean;
  skipsIgnored?: boolean;
  /** `--no-ignore-vcs` and the like: some ignore files do not count, so none hides a file for sure. */
  ignoresLess?: boolean;
  /** Only when the command does not run in a repository (`git diff a b`). */
  noRepository?: true;
  /** How many folders deep; 1 = only the files of `dir` itself. */
  depth?: number;
}

/** What one command may have looked through before it asks. */
export const MAX_SCAN = { folders: 10_000, names: 150_000, ms: 1000 };

/** No secret by their name alone: files that show which settings there are without their values, and code about secrets (`secrets.ts`). */
const HARMLESS = /^\.env(?:\.[\w-]+)*\.(?:example|sample|template|dist|defaults?)$|^\.env\.d\.ts$|^secrets(?:\.[\w-]+)*\.(?:[cm]?[jt]sx?|rs|go|java|kt|cs|md)$/i;

/** A mask for code or text only: no secret is kept in such a file, but for odd names (`id_rsa.ts`). */
const CODE = /\.(?:[cm]?[jt]sx?|rs|go|java|kt|cs|c|h|cpp|py|css|scss|html|md|mdx)$/i;

/** Folders that no scan goes into: git's own, and packages from the network (those of Python bring `cacert.pem`). */
const SKIPPED = new Set([".git", "node_modules", "site-packages"]);

const TYPES: Record<string, RegExp> = {
  ts: /\.[cm]?tsx?$/i, js: /\.(?:[cm]?jsx?|vue)$/i, json: /\.(?:json|sarif)$/i, py: /\.pyi?$/i, rust: /\.rs$/i, go: /\.go$/i, java: /\.(?:jspx?|java|properties)$/i, css: /\.s?css$/i,
  html: /\.(?:html?|ejs)$/i, md: /\.(?:md|markdown|mdown|mkdn|mdx|mdwn|mkd)$/i, yaml: /\.ya?ml$/i, toml: /\.toml$/i, sh: /\.(?:sh|bash|zsh|ksh|csh|tcsh|bashrc|cshrc|kshrc)$/i,
};

const CODE_TYPES = new Set(["ts", "js", "py", "rust", "go", "css", "html", "md"]);
const TYPE_ALIASES: Record<string, string> = { typescript: "ts", python: "py", markdown: "md" };
/** Types that take only names with these endings, as masks. */
const TYPE_MASKS: Record<string, string[]> = { cs: ["*.cs"], csharp: ["*.cs"], kotlin: ["*.kt", "*.kts"], swift: ["*.swift"], php: ["*.php*", "*.pht*"], c: ["*.c", "*.h", "*.cats", "*.[ch].in"], cpp: ["*.c*", "*.h*", "*.inl"] };

/**
 * What the `Grep` tool of Claude Code reads in `dir`, a folder of `ws` (T-354). It starts `rg --hidden --no-follow` and adds nothing that
 * brings back what git ignores (its arguments were looked at in 2.1.354). A mask with a folder in it counts from `dir` there and from any
 * folder in 2.1.358: one that takes files does so anywhere, one that leaves files out only from `dir`.
 */
export function grepTree(dir: string, ws: string, masks: string[], type: string): TreeRead {
  const below = namesOf(dir).slice(namesOf(ws).length);
  const globs = masks.map((m) => {
    // A comment, unless a folder comes before it.
    if (m.startsWith("#") && (below.length === 0 || !m.includes("/"))) return m;
    const out = m.startsWith("!");
    const mask = m.slice(out ? 1 : 0).replace(/^(?:\.?\/)+/, "");
    // `/x` and `./x` name a folder too.
    if (mask === m.slice(out ? 1 : 0) && !mask.replace(/\/+$/, "").includes("/")) return m;
    return out ? `!/${[...below, mask].join("/")}` : `**/${mask}`;
  });
  const takes = globs.filter((g) => !/^[!#]/.test(g));
  const named = Object.hasOwn(TYPE_ALIASES, type) ? TYPE_ALIASES[type]! : type;
  const typed = takes.length === 0 && Object.hasOwn(TYPE_MASKS, named) ? TYPE_MASKS[named]! : [];
  const code = takes.length ? takes.every((g) => CODE.test(g)) : typed.length > 0 || CODE_TYPES.has(named);
  return { dir, cwd: ws, others: [], globs: [...typed, ...globs], ...(named && !typed.length ? { types: [named] } : {}), ...(code ? { code } : {}), skipsIgnored: true, skipsPackages: true, knowsAbove: true };
}

/** A glob that leaves a file out must say so for sure. */
const surely = (glob: string, name: string) => !/[[\\{]/.test(glob) && canName([glob], [name]);
const maybe = (glob: string, name: string) => canName([glob.toLowerCase()], [name.toLowerCase()]);

const anywhere = (r: IgnoreRule) => r.keep || r.names[0] === "**";

interface Folder {
  dir: string;
  /** Wildcards that still name folders on the way. */
  wild: string[];
  depth: number;
  /** One of the folders above has a secret name. */
  secret: boolean;
  /** `null` = the command names this folder itself. */
  levels: IgnoreLevel[] | null;
}

/**
 * Looks through the folders of one tool call, whose limits all its commands share: `true` = it reads a secret file, or there is too much to
 * look at. `dots`: a `*` stands for names that start with a dot too.
 */
export function secretScan(isSecret: (name: string) => boolean, limits = MAX_SCAN): (t: TreeRead, dots: boolean) => boolean {
  const lists = new Map<string, Dirent[]>();
  let names = 0;
  let spent = 0;
  let from = 0;
  const over = () => lists.size > limits.folders || names > limits.names || spent + performance.now() - from > limits.ms;
  const list = (dir: string): Dirent[] => {
    let all = lists.get(dir);
    if (!all) {
      try {
        all = readdirSync(dir, { withFileTypes: true });
      } catch {
        all = [];
      }
      names += all.length;
      lists.set(dir, all);
    }
    return all;
  };
  const level = (dir: string) => ignoreLevel(dir, new Set(list(dir).map((e) => e.name)));
  /**
   * The ignore files above a folder, up to the top of its repository. ripgrep loses their rules with a folder in them (`/a/b/*.pem`) when the
   * command names `a`, not when it names `a/b` (`all`).
   */
  const above = (dir: string, all = false): IgnoreLevel[] => {
    const out: string[] = [];
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
      if (d !== path.resolve(dir)) out.unshift(d);
      if (existsSync(path.join(d, ".git"))) return out.map(level).map((l) => all ? l : ({ ...l, rg: l.rg.filter(anywhere), ignore: l.ignore.filter(anywhere), git: l.git.filter(anywhere), exclude: l.exclude.filter(anywhere) }));
      if (path.dirname(d) === d) return [];
    }
  };

  const walk = (t: TreeRead, dir: string, dots: boolean): boolean => {
    // `#x` is a comment, `!!x` leaves out files called `!x`.
    const globs = (t.globs ?? []).filter((g) => !/^(?:#|!!)/.test(g)).flatMap((g) => ignoreRule(g.startsWith("!") ? g.slice(1) : `!${g}`) ?? []);
    const only = globs.some((g) => g.keep);
    const cwd = t.cwd === null ? null : namesOf(t.cwd);
    /** `file` as the globs see it: from the folder the command runs in. */
    const seen = (file: string[]) => (cwd && cwd.every((n, i) => n.toLowerCase() === file[i]?.toLowerCase()) ? file.slice(cwd.length) : file);
    const reaches = (levels: IgnoreLevel[], file: string[], isFolder: boolean): boolean => {
      const name = file.at(-1)!;
      const said = globs.length ? judged(globs, seen(file), isFolder) : null;
      if (said) return said === "kept";
      if (only && !isFolder) return false;
      const git = t.skipsIgnored ? ignored(levels, file, isFolder) : null;
      if (git === "hidden" && !t.ignoresLess) return false;
      if (t.types?.length && !isFolder) return t.types.some((x) => !Object.hasOwn(TYPES, x) || TYPES[x]!.test(name));
      return !t.skipsHidden || git === "kept" || !name.startsWith(".");
    };
    const takes = (name: string): boolean => {
      const files = t.files ?? [];
      const last = [...files].reverse().find((f) => (f.keep ? maybe : surely)(f.glob, name));
      return last ? last.keep : !files[0]?.keep;
    };

    if (t.skipsPackages && seen(namesOf(dir)).some((n) => SKIPPED.has(n))) return false;
    const parts = dir.split("/");
    const at = parts.findIndex(hasWildcard);
    const queue: Folder[] = [{ dir: at < 0 ? dir : parts.slice(0, at).join("/"), wild: at < 0 ? [] : parts.slice(at), depth: 1, secret: false, levels: null }];
    // When not all was seen: a search for code, or one that skips hidden and ignored files, hardly reads a secret. In a large folder it goes on
    // asking nothing.
    const unsure = !t.code && !(t.skipsHidden && t.skipsIgnored) && !(t.files?.[0]?.keep && t.files.every((f) => !f.keep || CODE.test(f.glob)));
    for (const f of queue) {
      if (over()) return unsure;
      const entries = list(f.dir);
      const [seg, ...rest] = f.wild;
      if (seg !== undefined) {
        for (const e of entries) {
          // `app/[id]` may be the name of the folder.
          if (e.isDirectory() && (e.name.toLowerCase() === seg.toLowerCase() || (maybe(seg, e.name) && (dots || seg.startsWith(".") || !e.name.startsWith("."))))) queue.push({ ...f, dir: `${f.dir}/${e.name}`, wild: rest, secret: f.secret || isSecret(e.name) });
        }
        continue;
      }
      const levels = t.skipsIgnored ? [...(f.levels ?? above(f.dir)), level(f.dir)] : [];
      const own = t.knowsAbove && f.levels === null ? [...above(f.dir, true), levels.at(-1)!] : levels;
      for (const e of entries) {
        const file = `${f.dir}/${e.name}`;
        // One folder may have thousands of names, each held against every ignore rule.
        if (over()) return unsure;
        // Code in a folder called `credentials` is code.
        const secret = (f.secret && !(e.isFile() && CODE.test(e.name))) || (isSecret(e.name) && !HARMLESS.test(e.name));
        if (e.isDirectory()) {
          if (SKIPPED.has(e.name) || (t.depth !== undefined && f.depth >= t.depth) || t.notDirs?.some((g) => surely(g, e.name)) || !reaches(levels, namesOf(file), true)) continue;
          queue.push({ dir: file, wild: [], depth: f.depth + 1, secret, levels });
        } else if (secret && takes(e.name) && reaches(own, namesOf(file), false)) return true;
      }
    }
    return false;
  };
  const inRepository = (dir: string): boolean => existsSync(path.join(dir, ".git")) || (path.dirname(dir) !== dir && inRepository(path.dirname(dir)));
  return (t, dots) => {
    if (t.noRepository && t.cwd !== null && inRepository(path.resolve(t.cwd))) return false;
    from = performance.now();
    const found = [t.dir, ...(t.cwd !== null && existsSync(t.cwd) ? [] : t.others)].some((dir) => walk(t, dir, dots));
    spent += performance.now() - from;
    return found;
  };
}
