// Which files git and ripgrep leave out of a search: the lines of `.gitignore`, `.ignore`, `.rgignore` and of `rg -g`, read as text (T-350).
// A line that is not surely understood hides nothing: the Risk Engine then asks about a file that the search may skip.
import { readFileSync } from "node:fs";
import path from "node:path";
import { canName } from "./globs.js";

export interface IgnoreRule {
  /** One pattern for each name of the path; `**` = any folders. */
  names: string[];
  /** `!x`: brought back. */
  keep: boolean;
  /** `x/`: folders only. */
  folder: boolean;
}

export function ignoreRule(line: string): IgnoreRule | null {
  let s = line.trimEnd();
  const keep = s.startsWith("!");
  if (keep) s = s.slice(1);
  if (s === "" || (!keep && s.startsWith("#"))) return null;
  if (/[[\\{]/.test(s)) {
    if (!keep) return null;
    s = s.replace(/\\(.)/g, "$1").replace(/\{[^}]*\}/g, "*");
  }
  const folder = s.endsWith("/");
  s = s.replace(/\/+$/, "");
  const names = s.replace(/^\/+/, "").split("/");
  if (!s.includes("/")) names.unshift("**");
  // What brings a file back counts in either case of its letters, what hides one only as it is written.
  return names.at(-1) === "" ? null : { names: keep ? names.map((n) => n.toLowerCase()) : names, keep, folder };
}

const fitsName = (glob: string, name: string) => (/[*?[]/.test(glob) ? canName([glob], [name]) : glob === name);

/** The names of `file` fit the pattern, one for one. */
function fits(names: string[], file: string[]): boolean {
  /** How far in the pattern each way to read it is. `**` stands for no folder too, but at the end it is what is inside. */
  const open = (at: Iterable<number>) => {
    const all = new Set<number>();
    for (let i of at) {
      all.add(i);
      while (names[i] === "**" && i < names.length - 1) all.add(++i);
    }
    return all;
  };
  let at = open([0]);
  for (const n of file) {
    const next: number[] = [];
    for (const i of at) {
      if (names[i] === "**") next.push(i, ...(i === names.length - 1 ? [i + 1] : []));
      else if (i < names.length && fitsName(names[i]!, n)) next.push(i + 1);
    }
    if (next.length === 0) return false;
    at = open(next);
  }
  return at.has(names.length);
}

/** What the last rule about `file` says; `null` = none is about it. */
export function judged(rules: IgnoreRule[], file: string[], isFolder: boolean): "kept" | "hidden" | null {
  const lower = file.map((n) => n.toLowerCase());
  for (let i = rules.length - 1; i >= 0; i--) {
    const r = rules[i]!;
    if ((!r.folder || isFolder) && fits(r.names, r.keep ? lower : file)) return r.keep ? "kept" : "hidden";
  }
  return null;
}

/** The ignore files of one folder. */
export interface IgnoreLevel {
  /** Absolute, name by name. */
  at: string[];
  rg: IgnoreRule[];
  ignore: IgnoreRule[];
  git: IgnoreRule[];
  /** `.git/info/exclude`. */
  exclude: IgnoreRule[];
  /** The top of a repository: what git ignores above it does not count below. */
  top: boolean;
}

function rulesOf(file: string): IgnoreRule[] {
  try {
    return readFileSync(file, "utf8").split("\n").flatMap((l) => ignoreRule(l) ?? []);
  } catch {
    return [];
  }
}

export const namesOf = (dir: string): string[] => dir.split(/[\\/]/).filter(Boolean);

/** `has`: the names in the folder. */
export function ignoreLevel(dir: string, has: ReadonlySet<string>): IgnoreLevel {
  const read = (name: string) => (has.has(name) ? rulesOf(path.join(dir, name)) : []);
  const top = has.has(".git");
  return { at: namesOf(dir), rg: read(".rgignore"), ignore: read(".ignore"), git: read(".gitignore"), exclude: top ? rulesOf(path.join(dir, ".git", "info", "exclude")) : [], top };
}

/** Whether ripgrep's ignore files leave `file` (absolute, name by name) out. `levels`: from the top folder down. Outside a repository `.gitignore` says nothing. */
export function ignored(levels: IgnoreLevel[], file: string[], isFolder: boolean): "kept" | "hidden" | null {
  const top = levels.map((l) => l.top).lastIndexOf(true);
  for (const kind of ["rg", "ignore", "git", "exclude"] as const) {
    const git = kind === "git" || kind === "exclude";
    if (git && top < 0) continue;
    for (let i = levels.length - 1; i >= (git ? top : 0); i--) {
      const said = judged(levels[i]![kind], file.slice(levels[i]!.at.length), isFolder);
      if (said) return said;
    }
  }
  return null;
}
