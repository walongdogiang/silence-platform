// The files a shell command reads or writes, for permission rules with a path: `Read(.env)`, `Edit(src/**)` (T-295).
// Only programs known to read or write the files they are given count: running a script is neither. The lines, wrappers and words
// come from the readers the Risk Engine uses (`command.ts`, `unwrap.ts`, `wrappers.ts`, `classify.ts`). Text only: the disk is
// never looked at, the folders of an away job belong to the AI.
import os from "node:os";
import path from "node:path";
import { argShape, canonical, commaPieces, gitGlobals, isAssignment, isCmdSwitch, NAV, PWD_VAR, resolvePath, Verdict } from "./classify.js";
import { parse, programName } from "./command.js";
import { insideLimit, insideReadings, shellRuns, splitLines, stdinCode, withoutFalseQuotes } from "./unwrap.js";
import { unwrapWrapper } from "./wrappers.js";

export interface FileUse {
  kind: "read" | "write";
  /** Absolute, `/` between folders, wildcards kept. `null` = the command does not say which file (a variable, a list from a pipe). */
  path: string | null;
  /** When `path` is a folder: `all` of it goes with it (delete, move), or `some` of it may (copy, `git restore`). */
  tree?: "all" | "some";
  /** A listing or a search: a wildcard that names nothing (`rg x *`) is no more than the folder itself. */
  search?: true;
  /** `false`: only right in one reading of the text, or in another of the folders the line was in (`(cd a); cat x`). */
  sure: boolean;
}

/**
 * What a program does with a word: `r` reads the file, `w` writes it, `b` both, `d` deletes, `m` moves it away, `g` puts git's copy
 * back, `x` a folder it fills with files it does not name, `@` a file only after an `@` (`curl -d @x`), `-` no file.
 */
type Role = "r" | "w" | "b" | "d" | "m" | "g" | "x" | "@" | "-";

interface Program {
  /** Roles of the words that are no option, in order; the last letter goes on. */
  words: string;
  /** The last of several words is where the others go: `cp a b dir`. */
  into?: true;
  /** The first word is a pattern or a script, unless an option gives it (`!`). */
  pattern?: true;
  /**
   * Options that take a value → one role per value. One letter = a short option, glued or last of a cluster too (`-no out`);
   * `/x` = a cmd.exe switch; else a long name in lowercase, also shortened. `!` first: it gives the pattern.
   * `*` first: the files are edited in place.
   */
  opts?: Record<string, string>;
  /** A PowerShell cmdlet: `-Name value` options, the common ones too. */
  ps?: true;
  /** With no path of its own it takes the paths from the pipe: a listing before it (`ls x | cat`), or whatever comes (`$files | Remove-Item`). */
  fed?: "listing" | "any";
  /** Lists or searches a folder: the current one when none is given. */
  folder?: true;
}

/** Parameters of many cmdlets whose value is no file. */
const PS_COMMON: Record<string, string> = Object.fromEntries(
  ["erroraction", "ea", "warningaction", "errorvariable", "outvariable", "encoding", "filter", "include", "exclude", "delimiter", "tail", "last", "totalcount", "head", "first", "readcount", "stream", "depth", "attributes", "width", "value", "inputobject", "credential", "itemtype", "type", "variable", "culture"].map((n) => [n, "-"]),
);
const PATH = (role: Role) => ({ path: role, literalpath: role, pspath: role });

const READS: Program = { words: "r" };
const GREP: Program = {
  words: "r", pattern: true, folder: true,
  opts: { e: "!-", f: "!r", A: "-", B: "-", C: "-", m: "-", d: "-", D: "-", regexp: "!-", file: "!r", include: "-", exclude: "-", "exclude-dir": "-", "after-context": "-", "before-context": "-", context: "-", "max-count": "-" },
};
/** What comes through the pipe is the content, not a path. */
const WRITE_CONTENT: Program = { words: "w-", ps: true, opts: PATH("w") };
const TARGET_DIR = { t: "w", "target-directory": "w" };

/** Programs that show or pass on what is in a file, list a folder, or change files. Not those that only say something about it (`Test-Path`, `stat`, `wc`, `sha256sum`). */
const PROGRAMS: Record<string, Program> = {
  "get-content": { words: "r", ps: true, fed: "any", opts: PATH("r") },
  head: { words: "r", opts: { n: "-", c: "-", lines: "-", bytes: "-" } },
  tail: { words: "r", opts: { n: "-", c: "-", s: "-", lines: "-", bytes: "-", pid: "-" } },
  uniq: { words: "rw", opts: { f: "-", s: "-", w: "-" } },
  sort: { words: "r", opts: { o: "w", k: "-", t: "-", S: "-", T: "-", output: "w", key: "-", "field-separator": "-", "/o": "w" } },
  diff: { words: "r", opts: { x: "-", I: "-", U: "-", C: "-", exclude: "-" } },
  xxd: { words: "rw", opts: { s: "-", l: "-", c: "-", g: "-" } },
  base64: { words: "r", opts: { o: "w", i: "r", w: "-", b: "-", input: "r", output: "w", wrap: "-" } },
  cut: { words: "r", opts: { d: "-", f: "-", c: "-", b: "-" } },
  "import-csv": { words: "r", ps: true, opts: PATH("r") },
  "get-childitem": { words: "r", ps: true, folder: true, opts: { ...PATH("r"), I: "-" } },
  tree: { words: "r", folder: true, opts: { L: "-", I: "-", P: "-", o: "w" } },
  "select-string": { words: "r", pattern: true, ps: true, fed: "listing", opts: { ...PATH("r"), pattern: "!-", context: "-" } },
  grep: GREP,
  rg: {
    ...GREP,
    opts: { ...GREP.opts, d: "-", g: "-", t: "-", T: "-", j: "-", E: "-", r: "-", M: "-", glob: "-", iglob: "-", type: "-", "type-not": "-", "max-depth": "-", "max-columns": "-", threads: "-", encoding: "-", replace: "-", sort: "-", sortr: "-", files: "!" },
  },
  findstr: { words: "r", pattern: true, opts: { "/c": "!-", "/g": "!r", "/f": "r", "/d": "r" } },
  sed: { words: "r", pattern: true, opts: { e: "!-", f: "!r", l: "-", i: "*", expression: "!-", file: "!r", "in-place": "*" } },
  awk: { words: "r", pattern: true, opts: { f: "!r", F: "-", v: "-", i: "*-", file: "!r", "field-separator": "-", assign: "-" } },
  perl: { words: "r", pattern: true, opts: { e: "!-", E: "!-", i: "*", I: "-", M: "-" } },
  jq: { words: "r", pattern: true, opts: { f: "!r", L: "-", i: "*", "from-file": "!r", arg: "--", argjson: "--", slurpfile: "-r", rawfile: "-r", indent: "-" } },

  "set-content": WRITE_CONTENT,
  "add-content": WRITE_CONTENT,
  "export-csv": WRITE_CONTENT,
  "out-file": { ...WRITE_CONTENT, opts: { ...PATH("w"), filepath: "w" } },
  "tee-object": { words: "w", ps: true, opts: { ...PATH("w"), filepath: "w" } },
  "clear-content": { words: "w", ps: true, fed: "any", opts: PATH("w") },
  "new-item": { words: "w", ps: true, opts: { ...PATH("w"), name: "-", target: "r", m: "-", mode: "-" } },
  touch: { words: "w", opts: { r: "-", d: "-", t: "-", reference: "-", date: "-" } },
  truncate: { words: "w", opts: { s: "-", r: "-", size: "-", reference: "-" } },
  "remove-item": { words: "d", ps: true, fed: "any", opts: PATH("d") },
  "copy-item": { words: "r", into: true, ps: true, fed: "any", opts: { ...PATH("r"), destination: "w", ...TARGET_DIR, S: "-" } },
  "move-item": { words: "m", into: true, ps: true, fed: "any", opts: { ...PATH("m"), destination: "w", ...TARGET_DIR, S: "-" } },
  "rename-item": { words: "m-", ps: true, fed: "any", opts: { ...PATH("m"), newname: "-" } },
  ln: { words: "r", into: true, opts: { ...TARGET_DIR, S: "-" } },
  install: { words: "r", into: true, opts: { ...TARGET_DIR, m: "-", o: "-", g: "-", mode: "-", owner: "-", group: "-" } },
  rsync: { words: "r", into: true, opts: { e: "-", f: "-", rsh: "-", exclude: "-", include: "-", filter: "-" } },
  scp: { words: "r", into: true, opts: { P: "-", i: "r", o: "-", l: "-", c: "-", F: "r", J: "-" } },
  xcopy: { words: "r", into: true },
  robocopy: { words: "rx-" },
  curl: {
    words: "-",
    opts: { o: "w", T: "r", K: "r", E: "r", c: "w", D: "w", d: "@", F: "@", X: "-", H: "@", A: "-", e: "-", u: "-", m: "-", x: "-", w: "@", b: "-", output: "w", "output-dir": "x", "upload-file": "r", config: "r", data: "@", "data-binary": "@", "data-urlencode": "@", json: "@", form: "@", header: "@", "cookie-jar": "w", "dump-header": "w" },
  },
  "invoke-webrequest": { words: "-", ps: true, opts: { uri: "-", method: "-", body: "-", headers: "-", outfile: "w", infile: "r", O: "w", o: "w", i: "r", P: "x", "output-document": "w", "output-file": "w", "input-file": "r", "post-file": "r", "directory-prefix": "x" } },
  "expand-archive": { words: "rx", ps: true, opts: { ...PATH("r"), destinationpath: "x" } },
  "compress-archive": { words: "rw", ps: true, opts: { ...PATH("r"), destinationpath: "w" } },
};
PROGRAMS["invoke-restmethod"] = PROGRAMS["invoke-webrequest"]!;
for (const n of "less more nl tac rev fold fmt expand column strings hexdump od base32 bat batcat comm cmp sdiff fc comp paste join pr zcat zless".split(" ")) PROGRAMS[n] = READS;
for (const n of ["shred", "unlink"]) PROGRAMS[n] = { words: "d" };
for (const n of ["dos2unix", "unix2dos"]) PROGRAMS[n] = { words: "b" };
for (const n of ["ag", "ack"]) PROGRAMS[n] = GREP;

/** Names besides the policy's aliases. */
const ALIASES: Record<string, string> = {
  ac: "add-content", sc: "set-content", clc: "clear-content", rni: "rename-item", ren: "rename-item", rename: "rename-item", tee: "tee-object", ipcsv: "import-csv", epcsv: "export-csv",
  egrep: "grep", fgrep: "grep", zgrep: "grep", gawk: "awk", mawk: "awk", nawk: "awk", gsed: "sed", yq: "jq",
};
/** What `[IO.File]::<method>(…)` does with its first and second argument. */
const DOTNET_FILE: Array<[RegExp, string]> = [
  [/^(?:write|append|create|openwrite)/, "w-"],
  [/^(?:read|open)/, "r-"],
  [/^delete/, "d-"],
  [/^copy/, "rw-"],
  [/^move/, "mw-"],
];

/** Words that may stand before a command and are none. */
const KEYWORDS = new Set(["then", "do", "else", "elif", "elseif", "if", "while", "until", "return", "throw", "try", "finally", "process", "begin", "end", "!", "call", "builtin"]);

/** Stands for `{}` in `find -exec` and `xargs -I {}`, and for a list from a pipe: like any `$` word, not known. */
const UNKNOWN = "$__";

/** Stands for the chat's folder. */
const TOP_VAR = "$__top";

/** The home folder at the start of a path. */
const HOME = /^(?:~|\$home|\$\{home\}|\$(?:env:)?userprofile|\$env:home|\$\{(?:env:)?userprofile\}|\$\{env:home\}|%userprofile%)(?=$|[\\/])/i;
/** A variable, a command substitution, an escape, a variable of cmd.exe, a splatted array: the text is not the path. */
const DYNAMIC = /[$`]|%[A-Za-z_][\w()]*%|^%|^@\w+$/;

/** Where a line runs: the folder (`null` = not known, `cd $d`), and where it is instead when a `cd` before it failed. */
interface Place {
  cwd: string | null;
  dirs: Set<string>;
}

/** What is known while the lines of one command are read. */
interface State extends Place {
  /** The folder the command starts in, and the chat's folder. */
  start: string;
  root: string;
  /** The lines that run inside this one (`$(…)`, `bash -c '…'`) → where. */
  places: Map<string, Place>;
  /** The wrapper may run it in another folder (`env -C x`, `chroot`). */
  loose: boolean;
  /** This text is one reading of several, and not the likely one. */
  sure: boolean;
  out: Map<string, FileUse>;
}

const slash = (p: string) => p.replace(/\\/g, "/");
const driveOf = (st: State) => /^[A-Za-z]:/.exec(st.cwd ?? st.start)?.[0] ?? "C:";

/** `p0` as an absolute path seen from `dir`; `null` when the text does not say. `st.start` gives the drive of `\x`. */
function absolute(st: State, p0: string, dir: string | null): string | null {
  let p = p0.replace(/^(?:[\w.]+\\)?filesystem::/i, "").replace(/^[\\/]{2}[?.][\\/](?=[A-Za-z]:)/, "").replace(HOME, () => os.homedir());
  if (PWD_VAR.test(p)) {
    if (dir === null) return null;
    p = dir + p.replace(PWD_VAR, "");
  }
  if (p.startsWith(TOP_VAR) && !/^\w/.test(p.slice(TOP_VAR.length))) p = st.root + p.slice(TOP_VAR.length);
  if (DYNAMIC.test(p) || p.startsWith("~")) return null;
  const s = slash(p);
  if (dir === null && !/^(?:\/|[A-Za-z]:)/.test(s)) return null;
  if (process.platform !== "win32") return path.posix.resolve(dir ?? "/", s);
  // A share has no drive letter to resolve against; `D:x` is `x` in the current folder of drive D.
  if (/^\/\/[^/]/.test(s)) return s;
  if (/^[A-Za-z]:[^/]/.test(s)) return dir?.slice(0, 2).toLowerCase() === s.slice(0, 2).toLowerCase() ? absolute(st, s.slice(2), dir) : null;
  // `\x` is on the current drive; `/d/x` is Git Bash's `D:/x` (`use` has the other reading).
  if (p.startsWith("\\")) return absolute(st, driveOf(st) + s, dir);
  // WSL and Cygwin name drive D `/mnt/d`, `/cygdrive/d`. Windows drops dots and blanks at the end of a name.
  const abs = resolvePath(s.replace(/^\/(?:mnt|cygdrive)(?=\/[A-Za-z](?:\/|$))/, ""), dir ?? "", true);
  return abs && abs.replace(/([^/. ])[. ]+(?=\/|$)/g, "$1");
}

function add(st: State, u: FileUse): void {
  const key = `${u.kind} ${u.tree ?? ""} ${u.search ?? ""} ${u.path ?? UNKNOWN}`;
  const sure = u.sure && st.sure;
  const had = st.out.get(key);
  if (had) had.sure ||= sure;
  else st.out.set(key, { ...u, sure });
}

interface UseOptions {
  tree?: "some";
  search?: true;
  /** The word may be no file at all, so one that is not known says nothing. */
  maybe?: boolean;
  unsure?: boolean;
}

/** Notes that the file `raw` names is used as `role` says. */
function use(st: State, role: Role, raw: string, o: UseOptions = {}): void {
  if (role === "-" || raw === "" || raw === "-") return;
  if (role === "@") {
    const at = /^(?:[^=@]*=)?[@<](.+)$/s.exec(raw)?.[1]?.replace(/;(?:type|filename)=.*$/s, "");
    const named = /^[^=@\s]+@(.+)$/s.exec(raw)?.[1];
    if (at) use(st, "r", at);
    else if (named) use(st, "r", named, { maybe: true });
    return;
  }
  if (role === "x") use(st, "w", `${raw}/**`, o);
  const some = role === "g" ? "some" : o.tree;
  const kinds: Array<Pick<FileUse, "kind" | "tree">> = [];
  if ("rbm".includes(role)) kinds.push({ kind: "read", tree: role === "m" ? "some" : some });
  if (role !== "r") kinds.push({ kind: "write", tree: "dm".includes(role) ? "all" : some });
  // PowerShell passes an array as `a,b`; the whole word may be one odd file name too.
  const pieces = commaPieces(raw);
  // PowerShell reads `/w/x` as a path on the current drive.
  const rooted = process.platform === "win32" ? [raw, ...pieces].filter((p) => /^\/[^/]/.test(p)).map((p) => driveOf(st) + p) : [];
  for (const p of new Set([raw, ...pieces, ...rooted])) {
    const here = absolute(st, p, st.cwd);
    if (here === null && (o.maybe || (p === raw && pieces.length > 0))) continue;
    for (const k of kinds) {
      const u = { ...k, ...(o.search ? { search: true as const } : {}) };
      add(st, { ...u, path: here, sure: !o.unsure });
      if (here === null) continue;
      for (const d of st.dirs) if (d !== st.cwd) add(st, { ...u, path: absolute(st, p, d), sure: false });
      if (st.loose) add(st, { ...u, path: null, sure: false });
    }
  }
}

/** The current folder, when no folder is named and the line has changed to another one. */
function useCurrent(st: State, role: Role): void {
  if (st.cwd === null) use(st, role, UNKNOWN);
  else if (st.cwd !== st.start) use(st, role, st.cwd, { search: true });
}

/** The PowerShell array that starts at `toks[i]` as one word (`a, b` → `a,b`), and where it ends. */
function arrayAt(toks: string[], i: number): [string, number] {
  let end = i;
  while (end + 1 < toks.length && (toks[end]!.endsWith(",") || toks[end + 1]!.startsWith(","))) end++;
  return [toks.slice(i, end + 1).join(""), end];
}

/** What the words of a command say. */
interface Words {
  /** Those that are no option. */
  words: string[];
  values: Array<{ name: string; role: Role; value: string }>;
  /** An option gave the pattern or the script. */
  given: boolean;
  inPlace: boolean;
}

/** Parameters whose value is text: a comma at its end starts no array. */
const TEXT_PARAMS = new Set(["value", "pattern", "inputobject", "delimiter"]);

function readWords(spec: Program, toks: string[], typed: string): Words {
  const res: Words = { words: [], values: [], given: false, inPlace: false };
  const opts = spec.opts ?? {};
  const long = { ...(spec.ps ? PS_COMMON : {}), ...opts };
  const names = Object.keys(long).filter((n) => n.length > 1 && !n.startsWith("/"));
  const cmdlet = spec.ps === true && typed.includes("-");
  // `ls -las x` in Git Bash is `-l -a -s`, not `-Last`: under a name that both have, a parameter keeps four letters or more.
  const find = (g: string) => (names.includes(g) ? g : g.length >= (cmdlet ? 2 : 4) ? names.find((n) => n.startsWith(g)) : undefined);
  const shape = argShape(toks);
  let i = 1;
  const take = (name: string, roles: string, inline: string | undefined) => {
    if (roles.startsWith("!")) res.given = true;
    if (roles.startsWith("*")) res.inPlace = true;
    for (const [k, role] of [...roles.replace(/^[!*]/, "")].entries()) {
      let value = k === 0 && inline !== undefined ? inline : toks[++i];
      if (value === undefined) break;
      if (spec.ps && value === toks[i] && !TEXT_PARAMS.has(name)) [value, i] = arrayAt(toks, i);
      res.values.push({ name, role: role as Role, value });
    }
  };
  for (; i < toks.length; i++) {
    const t = toks[i]!;
    if (t === "-") continue;
    if (t === "") {
      // `grep '' f`: the pattern. `sed -i '' s/a/b/ f`: no suffix for the copy.
      if (!res.words.length && !res.inPlace) res.given = true;
      continue;
    }
    if (t === "--") {
      res.words.push(...toks.slice(i + 1));
      break;
    }
    if (isCmdSwitch(t, typed, toks, i, shape)) {
      const sw = /^(\/[a-z?]+)(?::(.*))?$/is.exec(t);
      const roles = sw ? opts[sw[1]!.toLowerCase()] : undefined;
      if (roles !== undefined) take(sw![1]!, roles, sw![2]);
      continue;
    }
    if (!t.startsWith("-")) {
      const [word, end] = spec.ps && !spec.pattern ? arrayAt(toks, i) : [t, i];
      res.words.push(word);
      i = end;
      continue;
    }
    const named = t.startsWith("--") || spec.ps ? /^--?([A-Za-z][\w-]+)(?:[=:](.*))?$/s.exec(t) : null;
    const name = named ? find(named[1]!.toLowerCase()) : undefined;
    if (name !== undefined) take(name, long[name]!, named![2]);
    // `sort -Property x` is one PowerShell name, not `-P -r -o`.
    if (name !== undefined || cmdlet || t.startsWith("--") || /^-[A-Z][a-z]{3}/.test(t)) continue;
    for (let j = 1; j < t.length; j++) {
      if (!/[A-Za-z]/.test(t[j]!) || !Object.hasOwn(opts, t[j]!)) continue;
      take(t[j]!, opts[t[j]!]!, j + 1 < t.length ? t.slice(j + 1) : undefined);
      break;
    }
  }
  if (spec.pattern && !res.given) res.words.shift();
  return res;
}

/** Last name of a path; a wildcard when the name is not known or the folder's content goes instead (`cp -r x/. y`). */
function baseName(p: string): string {
  const b = path.posix.basename(slash(p));
  return b === "" || b === "." || b === ".." ? "**" : DYNAMIC.test(b) || /^[A-Za-z]:$/.test(b) ? "*" : b;
}

const programOf = (tok: string): { typed: string; name: string } => {
  const typed = programName(tok.replace(/^@/, ""));
  return { typed, name: ALIASES[typed] ?? canonical(typed) };
};
const programSpec = (name: string): Program | undefined => (Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name] : undefined);

/**
 * Notes the files that the command `toks` uses. `fed`: paths it is handed besides its words (`find x -exec`, `xargs`).
 * `listed`: what the command before it in the pipe listed; `null` = that was no listing, `undefined` = no pipe.
 * Returns what this one lists.
 */
function command(st: State, toks: string[], fed: string[] = [], listed?: string[] | null): string[] | null {
  const { typed, name } = programOf(toks[0]!);
  if (name === "git") {
    git(st, [...toks, ...fed]);
    return null;
  }
  if (name === "find") return find(st, toks);
  // `Get-Item x | Get-Content`: no reading by itself.
  if (name === "get-item" || name === "resolve-path") return toks.slice(1).filter((t) => !t.startsWith("-"));
  // `find x -exec sh -c 'rm "$1"' _ {} \;`: what it does with them is not known.
  if (SHELLS.has(name)) for (const f of fed) use(st, "b", f, { unsure: true });
  if (name === "dd") for (const t of toks.slice(1)) if (/^[io]f=./.test(t)) use(st, t.startsWith("i") ? "r" : "w", t.slice(3));
  const spec = programSpec(name);
  if (!spec || /^sc\.exe$/i.test(toks[0]!)) return null;
  const { words, values, given, inPlace } = readWords(spec, toks, typed);
  // `perl x.pl a`: a script, and what it does with `a` is its own business.
  if (name === "perl" && !given) return null;
  const value = (...of: string[]) => values.find((v) => of.includes(v.name))?.value;
  const named = values.filter((v) => ["path", "literalpath", "pspath"].includes(v.name)).map((v) => v.value);
  // `ls x | gc`, `$files | Remove-Item`. `cat` and `type` alone read what comes through the pipe, unless that is a listing.
  if (spec.fed && listed !== undefined && !fed.length && !words.length && !named.length) fed = listed ?? (spec.fed === "listing" || typed === "cat" || typed === "type" ? [] : [UNKNOWN]);
  words.unshift(...fed);

  if (name === "rename-item") {
    const from = named[0] ?? words.shift();
    const to = value("newname") ?? words.shift();
    if (from === undefined) return null;
    use(st, "m", from);
    // `rename s/a/b/ *.js` and `rename .js .ts *.js` in a POSIX shell: the files come last.
    if (typed === "rename") for (const w of [to, ...words]) if (w !== undefined) use(st, "m", w);
    if (to !== undefined) use(st, "w", `${path.posix.dirname(slash(from))}/${to}`);
    return null;
  }
  const child = value("name");
  if (name === "new-item" && child !== undefined) {
    for (const dir of [...named, ...words].length ? [...named, ...words] : ["."]) use(st, "w", `${dir}/${child}`);
    return null;
  }
  if (spec.into) {
    const from = [...named, ...words];
    // `Copy-Item -Path a b`: with the source named, a word is where it goes.
    const into = value("destination", "t", "target-directory") ?? (from.length > 1 ? from.pop()! : ".");
    const whole = name === "xcopy" || toks.some((t) => /^-[A-Za-z]*[rRa]|^--(?:recursive|archive)/.test(t));
    for (const p of from) use(st, spec.words as Role, p, whole ? { tree: "some" } : {});
    for (const v of values) if (!["destination", "t", "target-directory", "path", "literalpath", "pspath"].includes(v.name)) use(st, v.role, v.value);
    if (into !== ".") use(st, "w", into);
    // The files keep their names in the folder they go to.
    for (const p of from) use(st, "w", `${into}/${baseName(p)}`, { tree: "some" });
    return null;
  }
  const how: UseOptions = spec.folder || spec.pattern ? { search: true } : {};
  for (const v of values) use(st, v.role, v.value, how);
  // `Set-Content -Path a $x`: with the first one named, the words start at the second.
  const skip = values.some((v) => ["path", "literalpath", "pspath", "filepath"].includes(v.name)) ? 1 : 0;
  for (const [k, w] of words.entries()) {
    const role = spec.words[Math.min(k + skip, spec.words.length - 1)] as Role;
    use(st, inPlace && role === "r" ? "b" : role, w, how);
  }
  if (!spec.folder) return null;
  const folders = [...named, ...words];
  if (!folders.length) {
    // `x | grep y` searches what comes through the pipe.
    if (spec.pattern && listed !== undefined) return null;
    folders.push(".");
    useCurrent(st, "r");
  }
  // `rg -g .env x`, `grep -r --include=.env x .`: files of that name anywhere below.
  if (spec.pattern) {
    for (const v of values) {
      if (/^(?:g|i?glob|include)$/.test(v.name) && !/^['"\\]*!/.test(v.value)) for (const d of folders) use(st, "r", `${d}/**/${v.value}`, { search: true, unsure: true });
    }
  }
  const only = value("filter", "include");
  if (only !== undefined && !/[\\/,]/.test(only)) return folders.map((d) => `${d}/**/${only}`);
  return folders.flatMap((d) => (/^[./\\]+$/.test(d) ? [`${d}/**`] : [d, `${d}/**`]));
}

/** `find <folders> <tests>`: it lists the folders; `-delete` and `-exec` do something with what is in them. */
function find(st: State, toks: string[]): string[] {
  const at = toks.findIndex((t, i) => i > 0 && /^[-(!]/.test(t));
  const dirs = toks.slice(1, at < 0 ? undefined : at).filter((t) => t !== "");
  const tests = at < 0 ? [] : toks.slice(at).map((t) => (t === "(" ? OPEN : t === ")" ? CLOSE : t));
  // `\( -name a -o -name b \) -prune`: the whole group is left out. Other groups only join tests.
  for (let open = tests.lastIndexOf(OPEN); open >= 0; open = tests.lastIndexOf(OPEN)) {
    const close = tests.indexOf(CLOSE, open);
    const end = close < 0 ? tests.length : close;
    const out = tests[end + 1] === "-prune" || /^(?:\\?!|-not)$/.test(tests[open - 1] ?? "");
    tests.splice(open, end - open + 1, ...(out ? [] : tests.slice(open + 1, end)));
  }
  for (const d of dirs) use(st, "r", d, { search: true });
  if (!dirs.length) {
    dirs.push(".");
    useCurrent(st, "r");
  }
  // Each side of an `-o`: the names it asks for. What it leaves out (`! -name x`, `-name x -prune`) says nothing.
  const found: string[] = [];
  for (let from = 0; from <= tests.length; ) {
    const or = tests.findIndex((t, i) => i >= from && /^-or?$/.test(t));
    const side = tests.slice(from, or < 0 ? undefined : or);
    from = or < 0 ? tests.length + 1 : or + 1;
    if (side.includes("-prune")) continue;
    const names = side.filter((t, i) => i > 0 && /^-i?name$/.test(side[i - 1]!) && !/^(?:\\?!|-not)$/.test(side[i - 2] ?? ""));
    for (const d of dirs) found.push(...(names.length ? names.map((n) => `${d}/**/${n}`) : [`${d}/**`]));
  }
  if (tests.includes("-delete")) for (const f of found) use(st, "d", f);
  for (let i = 0; i < tests.length; i++) {
    if (!/^-(?:exec|ok)(?:dir)?$/.test(tests[i]!)) continue;
    // Its command ends at the `;` or `+`; the next `-exec` is one of its own.
    const from = i + 1;
    while (++i < tests.length && !/^\\?[;+]$/.test(tests[i]!));
    const words = tests.slice(from, i).filter((w) => w !== UNKNOWN && w !== "\\");
    const inner = unwrapWrapper(words)?.inner ?? words;
    if (inner[0] === undefined || programOf(inner[0]).name === "find") for (const f of found) use(st, "b", f, { unsure: true });
    else command(st, inner, found);
  }
  return found;
}

/** Options with which `git diff` / `git show` print no file content, and those that make them and `git log` print it. */
const GIT_NO_PATCH = /^(?:-s|--(?:no-patch|stat|shortstat|numstat|dirstat|summary|name-only|name-status|quiet)(?:=.*)?)$/;
const GIT_PATCH = /^(?:-[pucUL].*|--(?:patch.*|cc|unified.*|word-diff.*))$/;

function git(st: State, toks: string[]): void {
  const g = gitGlobals(toks, st.start, new Verdict())[0];
  const sub = g[1]?.toLowerCase();
  if (sub === undefined) return;
  const cwd = st.cwd;
  // `git -C dir show …`
  const globals = toks.slice(1, toks.length - g.length + 1);
  for (const [i, t] of globals.entries()) if (t === "-C" && globals[i + 1] !== undefined) st.cwd = absolute(st, globals[i + 1]!, st.cwd);
  const args = g.slice(2);
  const dashes = args.indexOf("--");
  const opts = (dashes < 0 ? args : args.slice(0, dashes)).filter((a) => a.startsWith("-"));
  // `:!x`, `:(exclude)x` leave a file out; `:/x`, `:(glob)x` count from the top.
  const paths = (words: string[]) => words.filter((w) => !/^:(?:[!^]|\([^)]*exclude)/.test(w)).map((w) => w.replace(/^:(?:\([^)]*\)|\/)/, ""));
  const before = paths((dashes < 0 ? args : args.slice(0, dashes)).filter((a) => !a.startsWith("-")));
  const after = paths(dashes < 0 ? [] : args.slice(dashes + 1));
  const has = (re: RegExp) => opts.some((a) => re.test(a));
  const all = (role: Role) => [...before, ...after].forEach((w) => use(st, role, w));
  /** Before `--` a word may be a branch or a commit (`docs/x`); one that ends like a file name is a file. */
  const files = (role: Role, words = before) => {
    for (const w of words) use(st, role, w, { maybe: true, unsure: !/\.[A-Za-z]\w*$/.test(w) });
    for (const w of after) use(st, role, w);
  };
  for (const a of opts) if (a.startsWith("--output=")) use(st, "w", a.slice("--output=".length));
  if (sub === "show" || sub === "cat-file") {
    for (const w of before) {
      const file = /^[^:]*:(.+)$/s.exec(w)?.[1];
      if (file === undefined) continue;
      // `HEAD:x` counts from the top of the repository, `HEAD:./x` from here.
      const here = st.cwd;
      if (!/^\.{1,2}\//.test(file) && here !== null && `${here}/`.startsWith(`${st.root}/`)) st.cwd = st.root;
      use(st, "r", file);
      st.cwd = here;
    }
  }
  if (sub === "diff" || sub === "show" || sub === "log") {
    if (has(GIT_PATCH) || (sub !== "log" && !has(GIT_NO_PATCH))) files("r");
  } else if (sub === "blame" || sub === "annotate") files("r");
  else if (sub === "grep") files("r", has(/^-[ef]/) ? before : before.slice(1));
  else if (sub === "rm") {
    if (!has(/^--cached$/)) all("d");
  } else if (sub === "mv") {
    const words = [...before, ...after];
    const into = words.length > 1 ? words.pop()! : undefined;
    for (const w of words) use(st, "m", w);
    if (into !== undefined) for (const p of [into, ...words.map((w) => `${into}/${baseName(w)}`)]) use(st, "w", p);
  } else if (sub === "restore") {
    // `--staged` alone only changes the index.
    if (!has(/^(?:--staged|-S)$/) || has(/^(?:--worktree|-W)$/)) all("g");
  } else if (sub === "clean") {
    if (has(/^(?:--dry-run|-[a-z]*n[a-z]*)$/i)) return void (st.cwd = cwd);
    all("d");
    // Without a path it cleans the current folder; in the chat's own folder it may leave the rule's files alone.
    if (![...before, ...after].length) use(st, st.cwd === st.start ? "g" : "d", ".");
  } else if (sub === "checkout" && !has(/^(?:-[bB]|--orphan|--detach)$/)) files("g");
  st.cwd = cwd;
}

/** The words of the command itself: without shell keywords, `VAR=value`, PowerShell's `$x =`. */
function programWords(toks0: string[]): string[] {
  const toks = [...toks0];
  let i = 0;
  while (i < toks.length) {
    const t = toks[i]!;
    const next = toks[i + 1] ?? "";
    if (t === "" || KEYWORDS.has(t.toLowerCase())) {
      i++;
      if (t.toLowerCase() !== "if") continue;
      // cmd.exe: `if not exist x type y`, `if "%a%"=="b" type y`.
      if (/^not$/i.test(toks[i] ?? "")) i++;
      if (/^(?:exist|defined|errorlevel)$/i.test(toks[i] ?? "")) i += 2;
      else if (toks[i]?.includes("==")) i++;
    } else if (/^(?:\[.*\])?\$/s.test(t)) {
      const eq = t.indexOf("=");
      if (eq >= 0) toks[i] = t.slice(eq + 1);
      // `$a, $b = cmd`
      else if (t.endsWith(",")) i++;
      else if (/^(?:[-+*/%]|\?\?)?=$/.test(next) || next.toLowerCase() === "in") i += 2;
      else if (/^[-+*/%]?=./.test(next)) toks[++i] = next.slice(next.indexOf("=") + 1);
      else break;
    } else if (isAssignment(t)) i++;
    // `@{ a = cmd }`
    else if (next === "=" && /^[\w-]+$/.test(t)) i += 2;
    else break;
  }
  return toks.slice(i);
}

/** `cat <.env`, `wc -l < .env`: notes the files the shell feeds in and returns the other words. A quoted `<` is `QUOTED` here. */
function withoutInput(st: State, toks: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    const k = t.indexOf("<");
    if (k < 0) {
      out.push(t);
      continue;
    }
    const head = t.slice(0, k).replace(/^\d+$/, "");
    if (head) out.push(head);
    const file = t.slice(k).replace(/^<+-?/, "") || toks[++i];
    // `<<EOF`, `<<< "$x"` are no files.
    if (t[k + 1] !== "<" && file !== undefined && !/^[&(]/.test(file)) use(st, "r", file);
  }
  return out;
}

/** Bash braces as the words bash makes of them: `src/{a,b}.ts` → `src/a.ts src/b.ts`. More than one pair, or a range: a wildcard. */
function withoutBraces(text: string): string {
  // `stash@{0}`, `@{u}` are git's.
  return text.replace(/@\{(-?\d+|u|upstream|push)\}/g, "@$1").replace(/\{\}/g, UNKNOWN).replace(/[^\s;&|<>()'"]+/g, (word) => {
    const open = word.indexOf("{");
    if (open < 0 || !/,|\.\./.test(word.slice(open, Math.max(open, word.lastIndexOf("}"))))) return word;
    const one = word.length < 2000 ? /^([^{}]*)\{([^{}]*,[^{}]*)\}([^{}]*)$/s.exec(word) : null;
    return one ? one[2]!.split(",").map((w) => one[1]! + w + one[3]!).join(" ") : word.replace(/\{[^{}]*\}/g, (g) => (g.includes("/") ? "**" : "*"));
  });
}

/** Where the parenthesis that opens at `open` closes, as both shells read quotes in it; the text of a here-document is passed over (`$(cat <<'EOF' … EOF)`). */
function closing(s: string, open: number): number {
  const stack = ["("];
  let docs = 0;
  for (let j = open + 1; j < s.length; j++) {
    const c = s[j]!;
    if (stack.at(-1) === '"') {
      if (c === "\\" || c === "`") j++;
      else if (c === '"') stack.pop();
      else if (c === "$" && s[j + 1] === "(") {
        stack.push("(");
        j++;
      }
    } else if (c === "'") {
      j = s.indexOf("'", j + 1);
      if (j < 0) return s.length;
    } else if (c === '"' || c === "(") stack.push(c);
    else if (c === ")") {
      stack.pop();
      if (stack.length === 0) return j;
    } else if (c === "<" && s[j + 1] === "<" && docs < 20) {
      docs++;
      const word = /^<<-?[ \t]*['"\\]?([\w-]+)/.exec(s.slice(j, j + 100))?.[1];
      const end = word ? new RegExp(`\\n[ \\t]*${word}[ \\t\\r]*(?=\\n|\\)|$)`).exec(s.slice(j)) : null;
      j += end ? end.index + end[0].length - 1 : 1;
    }
  }
  return s.length;
}

/** PowerShell here-strings (`@'⏎…⏎'@`) that hold their own quote character, without it: the splitter would end the string there. */
function withoutHereStrings(text: string): string {
  let s = text;
  for (const q of ["'", '"']) {
    for (let at = s.indexOf(`@${q}`); at >= 0; at = s.indexOf(`@${q}`, at + 2)) {
      const line = s.indexOf("\n", at);
      const end = s.indexOf(`\n${q}@`, at);
      if (line < 0 || end < 0) break;
      if (s.slice(at + 2, line).trim() !== "") continue;
      s = s.slice(0, at + 2) + s.slice(line, end).replaceAll(q, "") + s.slice(end);
    }
  }
  return s;
}

/** Words whose parentheses hold a condition or a list, not an argument. */
const CONTROL = /^(?:if|elseif|elif|while|until|for|foreach|switch|catch|param|function|return|else|do|then|\[+|!)$/i;

/** Stand for the `\(` and `\)` of `find`: they group nothing to run. */
const OPEN = "-\u0003";
const CLOSE = "-\u0004";
/** Stands for a `<` inside quotes. */
const QUOTED = "\u0002";
/** Command substitutions that are the current folder, and the top of the repository, which the chat's folder mostly is. */
const HERE = /\$\(\s*(?:pwd|get-location)\s*\)/gi;
const TOP = /\$\(\s*git rev-parse --show-toplevel\s*\)/gi;

/**
 * `text` with each `$(…)`, `@(…)` and parenthesis that is an argument (`Copy-Item (Join-Path $a b) c`) as one word that is not known, and
 * what they run as lines of their own: the splitter ends the command at the parenthesis, or keeps `"$(cat x)"` as text. Comments go too.
 * `ticks`: what is between backticks; not sure, a backtick is an escape in PowerShell.
 */
function withoutParens(text: string, ids: Map<string, string>): { text: string; inside: string[]; ticks: string[] } {
  const inside: string[] = [];
  /** One unknown word, with a number by which `readText` finds where the line inside runs. */
  const hole = (run: string) => {
    inside.push(run);
    const id = `${UNKNOWN}${ids.size}_`;
    ids.set(id, run.trim());
    return id;
  };
  const ticks: string[] = [];
  let tick = -1;
  /** End of a `[[ … ]]` or `(( … ))`, where `<` and `>` compare. */
  let compares = -1;
  let looked = 0;
  let out = "";
  /** The command so far, to tell an argument from a group. */
  let cur = "";
  let method = false;
  let q = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    let piece = c;
    if (c === "`" && q !== "'" && text[i - 1] !== "\\") {
      if (tick >= 0) ticks.push(text.slice(tick + 1, i));
      tick = tick >= 0 ? -1 : i;
    }
    if (q === "'") {
      if (c === "'") q = "";
      else if (c === "<") piece = QUOTED;
    } else if (c === "$" && next === "(") {
      const end = closing(text, i + 1);
      piece = hole(text.slice(i + 2, end));
      i = end;
    } else if (q) {
      // The same escapes as `command.ts`.
      if (c === "`" && next !== undefined && "ntr0\"'`$".includes(next)) piece += text[++i];
      else if (c === '"') q = "";
      else if (c === "<") piece = QUOTED;
    } else if (c === "'" || c === '"') q = c;
    else if (c === "#" && /^[\s;]?$/.test(text[i - 1] ?? "")) {
      const end = text.indexOf("\n", i);
      i = (end < 0 ? text.length : end) - 1;
      continue;
    } else if ((c === "<" || c === ">") && i < compares) piece = " ";
    else if (c === "(") {
      if (next === "(" && i > compares && looked++ < 50) {
        const end = closing(text, i);
        if (closing(text, i + 1) === end - 1) compares = end;
      }
      const first = /^\s*(\S+)/.exec(cur.slice(0, 200))?.[1];
      if (method || (first !== undefined && !CONTROL.test(first) && (/[\s,@]$/.test(cur.slice(-1)) || /^\s*[\w-]+$/.test(cur.slice(0, 100))))) {
        const end = closing(text, i);
        piece = ` ${hole(text.slice(i + 1, end))}`;
        i = end;
      } else {
        // `[IO.File]::ReadAllText(`: what follows are its arguments.
        method = /[\w\]]$/.test(cur.slice(-1)) && first !== undefined && !CONTROL.test(first);
        cur = "";
        out += c;
        continue;
      }
    } else if (";|&\n{})".includes(c)) {
      cur = "";
      method = false;
      out += c;
      continue;
    } else if (c === "[" && /^\s*(?:\S+\s+)?$/.test(cur.slice(0, 50))) {
      const test = /^\[\[\s[^;\n]*?\s\]\]/.exec(text.slice(i, i + 1000));
      if (test) compares = Math.max(compares, i + test[0].length);
    }
    out += piece;
    cur += piece;
  }
  return { text: out, inside, ticks };
}

/** The line that `eval` / `iex` runs, `null` for other commands. Not sure: its quotes are gone. */
function evaluated(toks: string[]): string | null {
  if (toks.length < 2 || !["eval", "invoke-expression"].includes(canonical(toks[0]!))) return null;
  return toks.slice(1).filter((t) => !/^-c/i.test(t)).join(" ");
}

const SHELLS = new Set(["sh", "bash", "zsh", "ash", "dash", "ksh", "cmd", "powershell", "pwsh"]);

/** A shell in `text` runs what it reads from stdin, so the body of a here-document may be commands. */
function runsStdin(text: string): boolean {
  return parse(text).segments.some((s) => {
    const toks = programWords(s.tokens);
    const inner = unwrapWrapper(toks)?.inner ?? toks;
    return inner[0] !== undefined && (s.piped || stdinCode(inner) === "") && [...SHELLS, "invoke-expression"].includes(canonical(inner[0]));
  });
}

/** Notes the files of one line, which runs in `place`. `ids`: the numbered words of `withoutParens`. Returns the folders it changes to. */
function readText(st: State, text: string, place: Place, ids: Map<string, string>): Set<string> {
  const parsed = parse(text);
  st.cwd = place.cwd;
  st.dirs = new Set(place.dirs);
  const visited = new Set<string>();
  /** Where the line is when the last `cd` failed. What is joined to it with `&&` (`cd a && cat x`) does not run then. */
  let failed = new Set<string>();
  const pushed: Array<string | null> = [];
  let previous = place.cwd;
  let listed: string[] | null = null;
  /** Roles of the arguments of the `[IO.File]::X(` just before. */
  let dotnet = "";
  let redirect = 0;
  const redirects = (at: number) => {
    for (; redirect < parsed.redirects.length && parsed.redirectAt[redirect]! <= at; redirect++) {
      const t = parsed.redirects[redirect]!;
      for (const r of new Set([t, parsed.unescaped.get(t) ?? t])) use(st, "w", r);
    }
  };
  /** Where a `cd` leads, from where the line may be now. */
  const folder = (nav: string, toks: string[]): Place => {
    const { words, values } = readWords(NAV_WORDS, toks, programName(toks[0]!));
    const to = values.find((v) => v.role === "r")?.value ?? words[0] ?? (toks.includes("-") || nav.startsWith("pop") ? null : "~");
    if (to === null) return { cwd: nav.startsWith("pop") ? (pushed.pop() ?? place.cwd) : previous, dirs: new Set() };
    if (nav.startsWith("push")) pushed.push(st.cwd);
    const go = (from: string | null) => {
      const dir = absolute(st, to, from);
      if (dir === null || dir.toLowerCase() === st.start.toLowerCase()) return dir && st.start;
      if (visited.size >= MAX_DIRS && !visited.has(dir)) return null;
      visited.add(dir);
      return dir;
    };
    // It stays where it was when there is no such folder; `..` always is one. `cd` alone does nothing in cmd.exe.
    if (!/^(?:\.\.[\\/]?)+$/.test(to)) for (const d of [st.cwd, ...st.dirs]) if (d !== null) failed.add(d);
    return { cwd: go(st.cwd), dirs: new Set([...st.dirs].map(go).filter((d) => d !== null)) };
  };
  /** Notes where a line inside this one runs. */
  const runs = (line: string) => {
    const had = st.places.get(line);
    if (!had) st.places.set(line, { cwd: st.cwd, dirs: new Set(st.dirs) });
    else for (const d of [st.cwd, ...st.dirs]) if (d !== null && d !== had.cwd) had.dirs.add(d);
  };
  /** The next command also runs when the last `cd` failed. */
  const settle = () => {
    for (const d of failed) st.dirs.add(d);
    failed = new Set();
  };
  // `(cd a && x) && y`: `y` runs where the line was before. `(cd a)` alone is only written in PowerShell, where it stays in `a`.
  const groups: Array<Place & { at: number; failed: Set<string> }> = [];
  let paren = 0;
  const parens = (at: number) => {
    const seg = parsed.segments[at];
    const joined = seg?.and === true || seg?.piped === true;
    for (; paren < parsed.parens.length && parsed.parens[paren]!.at <= at; paren++) {
      if (parsed.parens[paren]!.open) {
        if (!joined) settle();
        groups.push({ at, cwd: st.cwd, dirs: new Set(st.dirs), failed });
        failed = new Set();
      } else {
        const g = groups.pop();
        if (!g) continue;
        if (at > g.at + 1) ({ cwd: st.cwd, dirs: st.dirs, failed } = g);
        else for (const d of g.failed) failed.add(d);
      }
    }
    if (!joined) settle();
  };
  for (const [at, seg] of parsed.segments.entries()) {
    parens(at);
    redirects(at);
    const before: string[] | null | undefined = seg.piped ? listed : undefined;
    listed = null;
    if (dotnet) for (const [k, w] of seg.tokens.join(",").split(",").filter(Boolean).entries()) use(st, (dotnet[Math.min(k, dotnet.length - 1)] ?? "-") as Role, w);
    dotnet = "";
    // `.e\nv` is `.env` in Git Bash: the words are read both ways.
    const spelled = seg.tokens.map((t) => parsed.unescaped.get(t) ?? t);
    for (const t of seg.tokens) for (const m of t.matchAll(/\$__\d+_/g)) if (ids.has(m[0])) runs(ids.get(m[0])!);
    const cwd: string | null = st.cwd;
    let next: Place | undefined;
    for (const tokens of spelled.some((t, i) => t !== seg.tokens[i]) ? [seg.tokens, spelled] : [seg.tokens]) {
      st.cwd = cwd;
      let toks = withoutInput(st, programWords(tokens));
      const w = unwrapWrapper(toks);
      let fed: string[] = [];
      if (st.cwd !== st.start || st.dirs.size > 0) {
        const strings = w?.split !== undefined ? splitLines(programName(w.names.at(-1)!), w.split) : shellRuns(w ? w.inner : toks);
        for (const l of [...strings.flatMap((l) => [...insideReadings(l.replaceAll(QUOTED, "<"))]), evaluated(toks)]) if (l !== null) runs(l);
      }
      if (w) {
        for (const o of w.optionValues) if (o.write) use(st, "w", o.value);
        toks = programWords(w.inner);
        if (w.names.some((n) => programName(n) === "xargs")) {
          fed = before ?? [UNKNOWN];
          if (before) toks = toks.filter((t) => !w.placeholders.includes(t));
        }
      }
      const first = toks[0];
      if (first === undefined) continue;
      const method = /^\[(?:system\.)?io\.file\]::(\w+)$/i.exec(first)?.[1]?.toLowerCase();
      if (method !== undefined) dotnet = DOTNET_FILE.find(([re]) => re.test(method))?.[1] ?? "";
      else if (NAV.includes(canonical(first)) || /^chdir$/i.test(first)) next ??= folder(canonical(first), toks);
      else {
        st.loose = w?.unparsed === true && !fed.length;
        listed = command(st, toks, fed, fed.length ? undefined : before) ?? listed;
        st.loose = false;
      }
    }
    st.cwd = cwd;
    if (next) {
      previous = cwd;
      ({ cwd: st.cwd, dirs: st.dirs } = next);
    }
  }
  parens(parsed.segments.length);
  redirects(parsed.segments.length);
  return visited;
}

const NAV_WORDS: Program = { words: "r", ps: true, opts: { ...PATH("r"), stackname: "-" } };

/** Folders of one command that a relative path is looked up in; after that many it is not known. */
const MAX_DIRS = 8;

/**
 * The files that `command` uses when it starts in `cwd`; `root` is the chat's folder. `linesOf` gives every line a command runs, in every
 * reading (`rules.ts::shellView`). Throws on a command nested too deep to read.
 */
export function fileUses(command: string, cwd: string, root: string, linesOf: (command: string) => Iterable<string>): FileUse[] {
  /** What to read → whether it surely runs, and the line it is a reading of. */
  const texts = new Map<string, boolean>();
  const of = new Map<string, [line: string, command: string]>();
  const ids = new Map<string, string>();
  const queue = new Map([[command, true]]);
  let left = insideLimit(command);
  const note = (to: Map<string, boolean>, text: string, sure: boolean): boolean => {
    if (to.has(text) && (to.get(text) || !sure)) return false;
    // Set anew, so a loop over the map comes to it again.
    to.delete(text);
    to.set(text, sure);
    return true;
  };
  for (const [c, sure] of queue) {
    for (const l of linesOf(c)) {
      // PowerShell goes on after a backtick at the end of a line. The body of a here-document is only text, unless a shell runs it.
      const whole = l.replace(/(?<=\s)`[ \t]*\r?\n/g, " ").replace(/\\([()])(?=\s)/g, (_, p: string) => ` ${p === "(" ? OPEN : CLOSE}`).replace(HERE, "$$PWD").replace(TOP, () => TOP_VAR);
      const line = whole.includes("<<") && !runsStdin(withoutFalseQuotes(whole)) ? withoutFalseQuotes(whole) : whole;
      const plain = withoutHereStrings(line);
      const r = withoutParens(plain, ids);
      // How the splitter reads it by itself comes second: more commands may show, some of them only text.
      for (const [t, run] of r.inside.length ? [[r.text, sure], [plain, false]] as const : [[r.text, sure]] as const) {
        const text = withoutBraces(t);
        if (note(texts, text, run)) of.set(text, [l, c]);
      }
      // ``echo "`date`"; cat x``: the splitter takes the second backtick for PowerShell's escape of the quote.
      if (/`"/.test(plain)) {
        const text = withoutBraces(withoutParens(plain.replace(/(?<!\\)`[^`\n]*(?<!\\)`/g, UNKNOWN), ids).text);
        if (note(texts, text, false)) of.set(text, [l, c]);
      }
      // A backtick that is escaped in the command (`"\`cat x\`"`) runs nothing.
      const ticks = r.ticks.filter((t) => c[c.indexOf(`\`${t}`) - 1] !== "\\");
      for (const [inside, run] of [[r.inside, sure], [ticks, false], [/\b(?:eval|iex|invoke-expression)\b/i.test(r.text) ? parse(r.text).segments.flatMap((seg) => evaluated(programWords(seg.tokens)) ?? []) : [], false]] as const) {
        for (const x of inside) {
          const t = x.trim();
          if (t === "" || t.length >= l.length || !note(queue, t, run)) continue;
          left -= t.length;
          if (left < 0) throw new Error("the command nests too many commands to be checked against the permission rules");
        }
      }
    }
  }
  const start = slash(path.resolve(cwd));
  const st: State = { start, root, cwd: start, dirs: new Set(), places: new Map(), loose: false, sure: true, out: new Map() };
  /** Lines that change folders. The ones around a line are read before it. */
  const moves: Array<[line: string, dirs: Set<string>]> = [];
  for (const [text, sure] of texts) {
    st.sure = sure;
    const [line, whole] = of.get(text)!;
    let place = st.places.get(line) ?? st.places.get(whole);
    if (!place) {
      // Where it stands in the line around it is not known: it may be in any folder that line changes to.
      const around = moves.filter(([l]) => l.length > line.length && (l.includes(line) || l.includes(whole)));
      place = { cwd: start, dirs: new Set(around.flatMap(([, dirs]) => [...dirs])) };
    }
    const dirs = readText(st, text, place, ids);
    if (dirs.size > 0 && moves.length < 50) moves.push([line, dirs]);
  }
  return [...st.out.values()];
}
