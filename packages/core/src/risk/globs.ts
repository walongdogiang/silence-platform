// Wildcards and braces in the words of a shell command: which names they can stand for (T-302, T-245). Pure text: the disk is never looked at.

/** A path has a wildcard some shell expands: `*`, `?`, `[ab]`. */
export const hasWildcard = (p: string): boolean => /[*?]/.test(p) || (p.includes("[") && p.lastIndexOf("]") > p.indexOf("["));

const ONE = 1;
const MANY = 2;
const DEEP = 3;
type Glob = Array<string | number>;

/** `[[:alpha:]]`, `[[.a.]]`: a class inside a set, whose `]` does not end the set. */
const CLASS = /\[([:.=])[^\]]{1,20}\1\]/y;

/** Where the set `[…]` that opens at `i` closes, or -1. A `]` right after `[`, `[!` or `[^` belongs to the set. */
function setEnd(s: string, i: number): number {
  let j = i + 1;
  if (s[j] === "!" || s[j] === "^") j++;
  if (s[j] === "]" && s.includes("]", j + 1)) j++;
  while (j < s.length && s[j] !== "]") {
    CLASS.lastIndex = j;
    j = CLASS.test(s) ? CLASS.lastIndex : j + 1;
  }
  return j < s.length ? j : -1;
}

/** One name of a path as characters and wildcards. A set stands for any character: which ones it holds differs between shells. */
function pattern(name: string): Glob {
  const first = name.indexOf("[");
  const last = name.lastIndexOf("]");
  // No file has a name that long: read it roughly instead of slowly.
  const s = name.length > 2000 && first >= 0 && last > first ? `${name.slice(0, first)}*${name.slice(last + 1)}` : name;
  const out: Glob = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    const set = c === "[" && i < last ? setEnd(s, i) : -1;
    if (set > 0) i = set;
    if (c !== "*") out.push(c === "?" || set > 0 ? ONE : c);
    else if (out.at(-1) !== MANY) out.push(MANY);
  }
  return out;
}

/** `glob`, one name of a path, can stand for the name `name`. A `*` stands for a leading dot too, as in PowerShell. */
function fits(glob: string, name: string): boolean {
  const p = pattern(glob);
  // The last `*` takes one more character each time the rest does not fit.
  let star = -1;
  let from = 0;
  let i = 0;
  for (let j = 0; j < name.length; ) {
    if (p[i] === MANY) {
      star = i++;
      from = j;
    } else if (p[i] === ONE || p[i] === name[j]) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++from;
    } else return false;
  }
  while (p[i] === MANY) i++;
  return i === p.length;
}

/** The parts of a path (`globs`) can stand for `names`, one for one; `null` = any name. */
export function canName(globs: string[], names: Array<string | null>): boolean {
  return globs.length === names.length && names.every((n, i) => n === null || fits(globs[i]!, n));
}

/** `glob` spells out a piece of the name it stands for (`.c*`, `*claude`, `s*.json`), not only wildcards and an extension (`*`, `*.json`). */
export function spellsName(glob: string): boolean {
  return /^\.|[\p{L}\p{N}]/u.test(glob.replace(/\[[^\]]*\]/g, "").replace(/(?<=[*?])\.\w+$/, ""));
}

/** A path pattern as characters and wildcards. `shell`: `[ab]` is a wildcard too. */
export function globTokens(glob: string, shell: boolean): Glob {
  const out: Glob = [];
  const s = process.platform === "win32" ? glob.toLowerCase() : glob;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    const set = shell && c === "[" ? s.indexOf("]", i + 2) : -1;
    if (c === "*" && s[i + 1] === "*") {
      out.push(DEEP);
      i += s[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") out.push(MANY);
    else if (c === "?") out.push(ONE);
    else if (set > 0 && !s.slice(i, set).includes("/")) {
      out.push(ONE);
      i = set;
    } else out.push(c);
  }
  return out;
}

/**
 * Whether some path fits both patterns. `named`: only when a letter or digit of the argument, after its first `from` characters, is one that the
 * rule spells out: `.e*` for `.env`, not `*.json` for `.env.*` or `*` for `node_modules`.
 */
export function canMeet(arg: Glob, rule: Glob, named: boolean, from: number): boolean {
  const m = rule.length;
  if (arg.length * m > 4_000_000) return true;
  // For the rest of both from (i, j): can they meet, and with such a letter?
  let meet: boolean[] = [];
  let letter: boolean[] = [];
  for (let i = arg.length; i >= 0; i--) {
    const now: boolean[] = new Array(m + 1).fill(false);
    const nowLetter: boolean[] = new Array(m + 1).fill(false);
    for (let j = m; j >= 0; j--) {
      const a = arg[i];
      const r = rule[j];
      if (a === undefined && r === undefined) now[j] = true;
      const step = (ok: boolean | undefined, okLetter: boolean | undefined) => {
        if (ok) now[j] = true;
        if (okLetter) nowLetter[j] = true;
      };
      const wildA = a === MANY || a === DEEP;
      const wildR = r === MANY || r === DEEP;
      // A `*` stands for nothing more, or takes one more character of the other side.
      if (wildA) step(meet[j], letter[j]);
      if (wildR) step(now[j + 1], nowLetter[j + 1]);
      if (a === undefined || r === undefined || (wildA && wildR)) continue;
      if (wildA) {
        if (a === DEEP || r !== "/") step(now[j + 1], nowLetter[j + 1]);
      } else if (wildR) {
        if (r === DEEP || a !== "/") step(meet[j], letter[j]);
      } else if (a === r || (a === ONE && r !== "/") || (r === ONE && a !== "/")) {
        const spelled = a === r && i >= from && typeof a === "string" && /[\p{L}\p{N}]/u.test(a);
        step(meet[j + 1], letter[j + 1] || (spelled && meet[j + 1]));
      }
    }
    meet = now;
    letter = nowLetter;
  }
  return (named ? letter[0] : meet[0]) === true;
}

/** The short name that Windows also gives a file (`.env` → `env~1`, `credentials.json` → `creden~1.jso`), its number as `nr`. */
export function shortName(name: string, nr = "1"): string {
  const [, base = "", ext = ""] = /^\.*(.*?)(\.[^.]*)?$/s.exec(name)!;
  return `${base.slice(0, 6)}~${nr}${ext.slice(0, 4)}`;
}

/** `glob` and `name` (a name that may hold `*`), both in lowercase, can be the same name. */
export const mayBe = (glob: string, name: string): boolean => canMeet(pattern(glob), pattern(name), false, 0);

/**
 * `glob` is about `name`: it can stand for it and spells out a letter of it (`.e*` for `.env`, not `.*` nor `*.json` for
 * `credentials.json`). A short name of Windows (`env~1`, `*~1`) counts too. T-245.
 */
export function aimsAt(glob: string, name: string): boolean {
  if (/~[\d?*[]/.test(glob) && mayBe(glob, shortName(name, "?"))) return true;
  if (!hasWildcard(glob)) return false;
  // An extension says nothing about the name.
  return canMeet(pattern(glob), pattern(name.replace(/^(\.?[^.*]+)\.\w+$/, "$1.*")), true, 0);
}

/** The first pair of braces that bash writes out in `word`, and where its top commas are (none: a range `{a..z}`). */
function bracePair(word: string): { open: number; close: number; commas: number[] } | null {
  let found: { open: number; close: number; commas: number[] } | null = null;
  const stack: Array<{ open: number; commas: number[] }> = [];
  let q = "";
  for (let i = 0; i < word.length; i++) {
    const c = word[i]!;
    if (c === "\\" && q !== "'") i++;
    else if (q) q = c === q ? "" : q;
    else if (c === "'" || c === '"') q = c;
    else if (c === "{") stack.push({ open: i, commas: [] });
    else if (c === ",") stack.at(-1)?.commas.push(i);
    else if (c === "}") {
      const b = stack.pop();
      if (!b || word[b.open - 1] === "$" || (b.commas.length === 0 && !/^\{[\w-]+\.\.[\w.-]+$/.test(word.slice(b.open, i)))) continue;
      if (!found || b.open < found.open) found = { ...b, close: i };
    }
  }
  return found;
}

/** Words one line may get this way. */
const MAX_WRITTEN = 1000;

/** Words one pair of braces inside a word may become; with more, the pair is read as `*`. A pair that is the whole word has no limit: `{rm,-rf,/c}`. */
const MAX_WORDS = 100;

function writtenOut(word: string, max: number): string[] {
  const b = bracePair(word);
  if (!b) return [word];
  const rest = writtenOut(word.slice(b.close + 1), max);
  const ends = [b.open, ...b.commas, b.close];
  let middle = b.commas.length ? ends.slice(1).flatMap((end, i) => writtenOut(word.slice(ends[i]! + 1, end), max)) : ["*"];
  if (middle.length * rest.length > max && (b.open > 0 || rest.length > 1 || rest[0] !== "")) middle = ["*"];
  return middle.flatMap((m) => rest.map((r) => word.slice(0, b.open) + m + r));
}

/** `cmd` with the braces of bash written out: `cp x .claude/{a,b}.json` → `cp x .claude/a.json .claude/b.json`. Not those in quotes, `${x}` or `\{`. */
export function expandBraces(cmd: string): string {
  if (!cmd.includes("{") || !/,|\.\./.test(cmd)) return cmd;
  // A word: quoted pieces, escaped characters and `$(…)` belong to it. A long one with many pairs is no path.
  let left = MAX_WRITTEN;
  const written = (word: string) => {
    const out = writtenOut(word, left > 0 ? MAX_WORDS : 1);
    left -= out.length;
    return out.join(" ");
  };
  return cmd.replace(/(?:\\[\s\S]|\$\((?:[^()\s]|\([^()\s]*\))*\)|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s;&|<>()'"\\])+/g, (word) => (word.includes("{") && (word.length < 4000 || word.indexOf("{") === word.lastIndexOf("{")) ? written(word) : word));
}
