// The files a shell command reads or writes, for permission rules with a path: `Read(.env)`, `Edit(src/**)` (T-295), and for the Risk
// Engine, which judges where a command writes (`classify.ts::judgeWrites`, T-315).
// Only programs known to read or write the files they are given count: running a script is neither. The lines, wrappers and words
// come from the readers the Risk Engine uses (`command.ts`, `unwrap.ts`, `wrappers.ts`, `classify.ts`). Text only: the disk is
// never looked at, the folders of an away job belong to the AI.
import os from "node:os";
import path from "node:path";
import { argShape, canonical, commaPieces, gitGlobals, isAssignment, isCmdSwitch, NAV, PWD_VAR, resolvePath, Verdict } from "./classify.js";
import { parse, programName } from "./command.js";
import { canName, hasWildcard } from "./globs.js";
import { closing, insideLimit, insideReadings, shellRuns, splitLines, stdinCode, tickReadings, withoutFalseQuotes } from "./unwrap.js";
import type { TreeRead } from "./secretTrees.js";
import { type Shell, withKnownVars } from "./shellVars.js";
import { unwrapWrapper } from "./wrappers.js";

export interface FileUse {
  kind: "read" | "write";
  /** Absolute, `/` between folders, wildcards kept. `null` = the command does not say which file (a variable, a list from a pipe). */
  path: string | null;
  /** When `path` is a folder: `all` of it goes with it (delete, move), or `some` of it may (copy, `git restore`). */
  tree?: "all" | "some";
  /** A listing or a search: a wildcard that names nothing (`rg x *`) is no more than the folder itself. */
  search?: true;
  /** Only names are shown (`ls x`, `find x`), not what is in the files. */
  names?: true;
  /** `false`: only right in one reading of the text, or in another of the folders the line was in (`(cd a); cat x`). */
  sure: boolean;
  /** The file is deleted. */
  gone?: true;
  /** Git puts its own copy back. */
  restored?: true;
  /** A folder that goes there, or away, with all that is in it. `it`: `path` is that folder; `new`: only when there is no folder `path` yet (`mv e .claude`). */
  carries?: "it" | "new";
  /** `path` ends in a wildcard, the names come from the files of this folder: `cp e/* out`. `null` = nor is the folder known (`cp $f out`). */
  from?: string | null;
}

/** What only the Risk Engine asks of a command, not the permission rules. */
export interface MoreUses {
  /** Folders it reads with all that is below them (T-350). */
  trees: TreeRead[];
  /** A program that is not in the table below gets an output folder or file that nobody can name: `tsc --outDir $X` (T-233). */
  unclearOut: boolean;
  /** Filled in when given: every command with the folder it runs in (`null` = not known), where it writes its output (`> x`), and the folder a line ends in, without words. */
  runs?: Array<{ cwd: string | null; words: string[] }>;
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
  /** Its long names are never shortened: `rg --ignore` is no `--ignore-file`. */
  exact?: true;
  /** A PowerShell cmdlet: `-Name value` options, the common ones too. */
  ps?: true;
  /** With no path of its own it takes the paths from the pipe: a listing before it (`ls x | cat`), or whatever comes (`$files | Remove-Item`). */
  fed?: "listing" | "any";
  /** Lists or searches a folder: the current one when none is given. */
  folder?: true;
  /** A word that is a cluster of short options, though it looks like a PowerShell name (`-Rbfuo x`). */
  cluster?: RegExp;
}

/** Parameters of many cmdlets whose value is no file. */
const PS_COMMON: Record<string, string> = Object.fromEntries(
  ["erroraction", "ea", "warningaction", "errorvariable", "outvariable", "encoding", "filter", "include", "exclude", "delimiter", "tail", "last", "totalcount", "head", "first", "readcount", "stream", "depth", "attributes", "width", "value", "inputobject", "credential", "itemtype", "type", "variable", "culture", "warningvariable", "informationaction", "informationvariable", "pipelinevariable", "outbuffer"].map((n) => [n, "-"]),
);
/** Their short names, for a cmdlet written in full only: `cp -iv a b` is no `-InformationVariable`. */
const PS_SHORT: Record<string, string> = Object.fromEntries(["ov", "ev", "wv", "iv", "pv", "ob", "wa", "infa"].map((n) => [n, "-"]));
const PATH = (role: Role) => ({ path: role, literalpath: role, pspath: role });

const READS: Program = { words: "r" };
const GREP: Program = {
  words: "r", pattern: true, folder: true,
  opts: { e: "!-", f: "!r", A: "-", B: "-", C: "-", m: "-", d: "-", D: "-", directories: "-", regexp: "!-", file: "!r", include: "-", exclude: "-", "exclude-dir": "-", "after-context": "-", "before-context": "-", context: "-", "max-count": "-", "exclude-from": "-", "binary-files": "-", binary: "", devices: "-", "group-separator": "-", label: "-" },
};
/** What comes through the pipe is the content, unless no path is given: `Get-Item a | Set-Content -Value x` writes `a`. */
const WRITE_CONTENT: Program = { words: "w-", ps: true, fed: "any", opts: PATH("w") };
const TARGET_DIR = { t: "w", "target-directory": "w" };

/** Programs that show or pass on what is in a file, list a folder, or change files. Not those that only say something about it (`Test-Path`, `stat`, `wc`, `sha256sum`). */
const PROGRAMS: Record<string, Program> = {
  "foreach-object": { words: "-", ps: true, opts: { membername: "-", argumentlist: "-", process: "-", begin: "-", end: "-", parallel: "-", throttlelimit: "-" } },
  "get-content": { words: "r", ps: true, fed: "any", opts: PATH("r") },
  head: { words: "r", opts: { n: "-", c: "-", lines: "-", bytes: "-" } },
  tail: { words: "r", opts: { n: "-", c: "-", s: "-", lines: "-", bytes: "-", pid: "-" } },
  uniq: { words: "rw", opts: { f: "-", s: "-", w: "-", "skip-fields": "-", "skip-chars": "-", "check-chars": "-" } },
  sort: { words: "r", opts: { o: "w", k: "-", t: "-", S: "-", T: "-", output: "w", key: "-", "field-separator": "-", "/o": "w" }, cluster: /^-[bdfgiMhnRrVcCmsuz]+o/ },
  diff: { words: "r", opts: { x: "-", I: "-", U: "-", C: "-", exclude: "-" } },
  xxd: { words: "rw", opts: { s: "-", l: "-", c: "-", g: "-" } },
  base64: { words: "r", opts: { o: "w", i: "r", w: "-", b: "-", input: "r", output: "w", wrap: "-" } },
  cut: { words: "r", opts: { d: "-", f: "-", c: "-", b: "-" } },
  "import-csv": { words: "r", ps: true, opts: PATH("r") },
  "get-childitem": { words: "r", ps: true, folder: true, opts: { ...PATH("r"), I: "-" } },
  tree: { words: "r", folder: true, opts: { L: "-", I: "-", P: "-", o: "w" }, cluster: /^-/ },
  "select-string": { words: "r", pattern: true, ps: true, fed: "listing", opts: { ...PATH("r"), pattern: "!-", context: "-" } },
  grep: GREP,
  rg: {
    ...GREP,
    exact: true,
    opts: { ...GREP.opts, d: "-", g: "-", t: "-", T: "-", j: "-", E: "-", r: "-", M: "-", glob: "-", iglob: "-", type: "-", "type-not": "-", "max-depth": "-", maxdepth: "-", "max-columns": "-", threads: "-", encoding: "-", replace: "-", sort: "-", sortr: "-", files: "!",
      ...Object.fromEntries("pre pre-glob dfa-size-limit regex-size-limit engine ignore-file max-filesize type-add type-clear color colors context-separator field-context-separator field-match-separator hostname-bin hyperlink-format path-separator generate".split(" ").map((n) => [n, "-"])),
    },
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
  "copy-item": { words: "r", into: true, ps: true, fed: "any", opts: { ...PATH("r"), destination: "w", ...TARGET_DIR, S: "-", suffix: "-" } },
  "move-item": { words: "m", into: true, ps: true, fed: "any", opts: { ...PATH("m"), destination: "w", ...TARGET_DIR, S: "-", suffix: "-" } },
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
  "%": "foreach-object", foreach: "foreach-object",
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

/** Methods of a file or folder that change the disk, for `Get-Item a | ForEach-Object Delete` (T-315): what is done with it, and with an argument. */
const METHODS: Array<[name: string, role: Role, argument: Role]> = [
  ["delete", "d", "-"], ["moveto", "m", "w"], ["copyto", "r", "w"], ["replace", "b", "w"],
  ...["create", "createtext", "appendtext", "open", "openwrite", "encrypt", "decrypt", "setaccesscontrol", "createsubdirectory", "createassymboliclink"].map((n): [string, Role, Role] => [n, "w", "-"]),
];

/** Words that may stand before a command and are none. */
const KEYWORDS = new Set(["then", "do", "else", "elif", "elseif", "if", "while", "until", "return", "throw", "try", "finally", "process", "begin", "end", "!", "call", "builtin"]);

/** Stands for `{}` in `find -exec` and `xargs -I {}`, and for a list from a pipe: like any `$` word, not known. */
const UNKNOWN = "$__";

/** Stands for the chat's folder. */
export const TOP_VAR = "$__top";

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
  /** The words are read without their backslashes: `$PWD\dist` is no variable then. */
  bare: boolean;
  /** The wrapper may run it in another folder (`env -C x`, `chroot`). */
  loose: boolean;
  /** This text is one reading of several, and not the likely one. */
  sure: boolean;
  out: Map<string, FileUse>;
  more: MoreUses | undefined;
  /** A listing gives files to the command after it (PowerShell), not only text (`ls -R | cat` in bash). */
  givesFiles: boolean;
  /** Folders whose files the command before in the pipe gives, and those that this one gives. */
  given: TreeRead[];
  gives: TreeRead[];
  /** A `cd` before may have moved only a shell of its own: `cd a | x`, `cd a & x`, `(cd a); x` in bash. */
  stays: boolean;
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
  const key = `${u.names ?? ""} ${u.kind} ${u.tree ?? ""} ${u.search ?? ""} ${u.gone ?? ""} ${u.restored ?? ""} ${u.carries ?? ""} ${u.from ?? (u.from === null ? UNKNOWN : "")} ${u.path ?? UNKNOWN}`;
  const sure = u.sure && st.sure;
  const had = st.out.get(key);
  if (had) had.sure ||= sure;
  else st.out.set(key, { ...u, sure });
}

interface UseOptions {
  tree?: "some";
  search?: true;
  names?: true;
  /** The word may be no file at all, so one that is not known says nothing. */
  maybe?: boolean;
  unsure?: boolean;
  carries?: "it" | "new";
  from?: string | null;
}

/** Notes that the file `raw` names is used as `role` says. */
function use(st: State, role: Role, raw: string, o: UseOptions = {}): void {
  if (role === "-" || raw === "" || raw === "-" || (role === "w" && /^(?:\$null|nul|\/dev\/null)$/i.test(raw))) return;
  if (role === "@") {
    const at = /^(?:[^=@]*=)?[@<](.+)$/s.exec(raw)?.[1]?.replace(/;(?:type|filename)=.*$/s, "");
    const named = /^[^=@\s]+@(.+)$/s.exec(raw)?.[1];
    if (at) use(st, "r", at);
    else if (named) use(st, "r", named, { maybe: true });
    return;
  }
  if (role === "x") use(st, "w", `${raw}/**`, o);
  const some = role === "g" ? "some" : o.tree;
  const kinds: Array<Pick<FileUse, "kind" | "tree" | "gone" | "restored" | "carries" | "from">> = [];
  if ("rbm".includes(role)) kinds.push({ kind: "read", tree: role === "m" ? "some" : some });
  if (role !== "r") kinds.push({ kind: "write", tree: "dm".includes(role) ? "all" : some, ...(role === "d" ? { gone: true as const } : {}), ...(role === "g" ? { restored: true as const } : {}), ...(role === "m" ? { carries: "it" as const } : o.carries ? { carries: o.carries } : {}), ...(o.from !== undefined ? { from: o.from } : {}) });
  // PowerShell passes an array as `a,b`; the whole word may be one odd file name too.
  const pieces = commaPieces(raw);
  // PowerShell reads `/w/x` as a path on the current drive.
  const rooted = process.platform === "win32" ? [raw, ...pieces].filter((p) => /^\/[^/]/.test(p)).map((p) => driveOf(st) + p) : [];
  for (const p of new Set([raw, ...pieces, ...rooted])) {
    const here = absolute(st, p, st.cwd);
    if (here === null && (o.maybe || (st.bare && DYNAMIC.test(p)) || (p === raw && pieces.length > 0))) continue;
    for (const k of kinds) {
      const u = { ...k, ...(o.search ? { search: true as const } : {}), ...(o.names ? { names: true as const } : {}) };
      // `/c/x` is most likely Git Bash's drive C.
      add(st, { ...u, path: here, sure: !o.unsure && !(rooted.includes(p) && /^.:\/[a-z]\//i.test(p)) });
      if (here === null) continue;
      for (const d of st.dirs) if (d !== st.cwd) add(st, { ...u, path: absolute(st, p, d), sure: false });
      if (st.loose) add(st, { ...u, path: null, sure: false });
    }
  }
}

/** The folder `raw` with all that is below it, as `how` reads it. */
function treeOf(st: State, raw: string, how: Partial<TreeRead>): TreeRead[] {
  if (!st.more) return [];
  const dir = absolute(st, raw, st.cwd);
  const others = [...st.dirs].filter((d) => d !== st.cwd).map((d) => absolute(st, raw, d)).filter((d) => d !== null);
  const start = st.stays ? absolute(st, raw, st.start) : null;
  return dir === null ? [] : [{ ...how, dir, cwd: st.cwd, others }, ...(start === null || start === dir ? [] : [{ ...how, dir: start, cwd: st.start, others: [] }])];
}

/** Notes that `raw` is moved away: a folder goes with all that is below it (T-354). */
function moves(st: State, raw: string): void {
  use(st, "m", raw);
  st.more?.trees.push(...treeOf(st, raw, { skipsPackages: true }));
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
  /** The words that are options, without their values. */
  options: string[];
}

/** Parameters whose value is text: a comma at its end starts no array. */
const TEXT_PARAMS = new Set(["value", "pattern", "inputobject", "delimiter"]);

function readWords(spec: Program, toks: string[], typed: string): Words {
  const res: Words = { words: [], values: [], given: false, inPlace: false, options: [] };
  const opts = spec.opts ?? {};
  const cmdlet = spec.ps === true && typed.includes("-");
  const long = { ...(spec.ps ? PS_COMMON : {}), ...(cmdlet ? PS_SHORT : {}), ...opts };
  const names = Object.keys(long).filter((n) => n.length > 1 && !n.startsWith("/"));
  // `ls -las x` in Git Bash is `-l -a -s`, not `-Last`: under a name that both have, a parameter keeps four letters or more.
  // GNU takes any beginning of a long name: `sort --o f`.
  const find = (g: string, gnu: boolean) => (names.includes(g) ? g : spec.exact ? undefined : g.length >= (gnu ? 1 : cmdlet ? 2 : 4) ? names.find((n) => n.startsWith(g)) : undefined);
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
    if (t === "-") {
      // Stands for a file: in `uniq - out` the second word is where it writes.
      if (spec.words.length > 1) res.words.push(t);
      continue;
    }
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
      res.options.push(t);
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
    res.options.push(t);
    const named = t.startsWith("--") || spec.ps ? /^--?([A-Za-z][\w-]*)(?:[=:](.*))?$/s.exec(t) : null;
    const name = named ? find(named[1]!.toLowerCase(), t.startsWith("--")) : undefined;
    if (name !== undefined) take(name, long[name]!, named![2]);
    // `sort -Property x` is one PowerShell name, not `-P -r -o`.
    if (name !== undefined || cmdlet || t.startsWith("--") || (/^-[A-Z][a-z]{3}/.test(t) && !spec.cluster?.test(t))) continue;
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

/** What `cp p into` says about the names it makes there: `from` when `p` does not say them. */
function namesFrom(st: State, p: string): Pick<UseOptions, "from"> {
  if (!hasWildcard(baseName(p))) return {};
  return { from: absolute(st, /[*?[]/.test(path.posix.basename(slash(p))) ? path.posix.dirname(slash(p)) : p, st.cwd) };
}

/** Options that name where a program puts what it makes. */
const OUT_OPTION = /^(?:-o|--?out(?:-?(?:dir|file))?|--?output(?:-?(?:dir|file))?|--target-dir|--declarationdir|--basetemp|--?dest(?:ination)?|--prefix)$/i;

/** What a search reads in the folders it is given; `null` = it goes into none, or only names files. */
function searchOf(name: string, spec: Program, { options, values }: Words): Partial<TreeRead> | null {
  const of = (re: RegExp) => values.filter((v) => re.test(v.name));
  // Braces in quotes became several names with blanks between them (`withoutBraces`).
  const several = (v: { value: string }) => v.value.replace(/^=/, "").split(/\s+/).filter(Boolean);
  const letters = options.filter((o) => /^-[^-]/.test(o)).flatMap((o) => {
    const all = [...o.slice(1)];
    const end = all.findIndex((c) => Object.hasOwn(spec.opts ?? {}, c));
    return end < 0 ? all : all.slice(0, end);
  });
  if (name === "grep") {
    if (!letters.some((c) => c === "r" || c === "R") && !options.some((o) => /^--(?:rec\w*|dereference-r[\w-]*)$/.test(o)) && !of(/^d(?:irectories)?$/).some((v) => v.value.startsWith("rec"))) return null;
    // GNU grep takes no braces: only the shell does, and then they are gone.
    const files = of(/^(?:include|exclude)$/).flatMap((v) => (v.name === "include" ? several(v).map((glob) => ({ glob, keep: true })) : /\s/.test(v.value) ? [] : [{ glob: v.value, keep: false }]));
    return { files, notDirs: of(/^exclude-dir$/).map((v) => v.value.replace(/\/+$/, "")).filter((g) => !/\s/.test(g)) };
  }
  if (name === "rg") {
    if (options.some((o) => /^--(?:files|type-list)$/.test(o))) return null;
    const open = letters.filter((c) => c === "u").length + options.filter((o) => o === "--unrestricted").length;
    const depth = Number(of(/^(?:d|max-?depth)$/).at(-1)?.value ?? Number.NaN);
    return {
      skipsIgnored: open < 1 && !options.includes("--no-ignore"),
      ignoresLess: options.some((o) => /^--no-ignore-(?!messages)/.test(o)),
      skipsHidden: open < 2 && !letters.includes(".") && !options.includes("--hidden"),
      globs: of(/^(?:g|i?glob)$/).flatMap(several),
      // With `--type-add` a type may stand for any name.
      types: of(/^(?:t|type)$/).map((v) => (of(/^type-/).length ? "" : v.value.toLowerCase())),
      ...(Number.isNaN(depth) ? {} : { depth }),
    };
  }
  return null;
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
  if (name === "get-item" || name === "resolve-path") {
    const own = toks.slice(1).filter((t) => !t.startsWith("-"));
    // `ls x | Get-Item | gc` gives on what it gets.
    return own.length ? own : (listed ?? own);
  }
  // `find x -exec sh -c 'rm "$1"' _ {} \;`: what it does with them is not known.
  if (SHELLS.has(name)) for (const f of fed) use(st, "b", f, { unsure: true });
  if (name === "dd") for (const t of toks.slice(1)) if (/^[io]f=./.test(t)) use(st, t.startsWith("i") ? "r" : "w", t.slice(3));
  const spec = programSpec(name);
  if (!spec && st.more && name !== "write-output" && name !== "write-host") {
    for (const [i, t] of toks.entries()) {
      // `-o$X` is `-o $X`.
      const [option = "", ...value] = t.replace(/^-o(?=\$)/, "-o=").split("=");
      const to = i > 0 && OUT_OPTION.test(option) ? (value.length ? value.join("=") : (toks[i + 1] ?? "")) : "";
      if (to.includes("$") && !/^\$null$/i.test(to) && absolute(st, to, st.cwd ?? st.start) === null) st.more.unclearOut = true;
    }
  }
  if (!spec || /^sc\.exe$/i.test(toks[0]!)) return null;
  const read = readWords(spec, toks, typed);
  const { words, values, given, inPlace, options } = read;
  // `perl x.pl a`: a script, and what it does with `a` is its own business.
  if (name === "perl" && !given) return null;
  const value = (...of: string[]) => values.find((v) => of.includes(v.name))?.value;
  const named = values.filter((v) => ["path", "literalpath", "pspath", "filepath"].includes(v.name)).map((v) => v.value);
  if (name === "foreach-object") {
    const member = (value("membername") ?? words.shift())?.toLowerCase();
    if (member === undefined) return null;
    const args = [...values.filter((v) => v.name === "argumentlist").map((v) => v.value), ...words];
    // `% $m`: any of them. PowerShell also takes a wildcard: `% Del*`.
    if (DYNAMIC.test(member)) use(st, "w", UNKNOWN);
    // Text has a `Replace` too.
    const method = METHODS.find(([n]) => canName([member], [n]) && (n !== "replace" || listed));
    if (!method) {
      if (/^set_/.test(member)) use(st, "w", UNKNOWN);
      return null;
    }
    // `Delete $true` takes what is in the folder too.
    for (const f of listed ?? [UNKNOWN]) use(st, method[1], method[1] === "d" && args.length ? `${f}/**` : f);
    for (const a of args.slice(0, 1)) use(st, method[2], a);
    return null;
  }
  // `ls x | gc`, `$files | Remove-Item`. `cat` and `type` alone read what comes through the pipe, unless that is a listing.
  if (spec.fed && listed !== undefined && !fed.length && !words.length && !named.length && "rbm".includes(spec.words[0]!)) st.more?.trees.push(...st.given);
  if (spec.fed && listed !== undefined && !fed.length && !words.length && !named.length) fed = listed ?? (spec.fed === "listing" || typed === "cat" || typed === "type" ? [] : [UNKNOWN]);
  words.unshift(...fed);

  if (name === "rename-item") {
    const from = named[0] ?? words.shift();
    const to = value("newname") ?? words.shift();
    if (from === undefined) return null;
    moves(st, from);
    // `rename s/a/b/ *.js` and `rename .js .ts *.js` in a POSIX shell: the files come last.
    if (typed === "rename") for (const w of [to, ...words]) if (w !== undefined) moves(st, w);
    // The new name is only a name: it stays in the folder, whatever `$x` or `{ … }` makes of it.
    const known = to !== undefined && !DYNAMIC.test(to);
    use(st, "w", `${path.posix.dirname(slash(from))}/${known ? to : "*"}`, known ? { carries: "it" } : { from: null });
    return null;
  }
  const child = value("name");
  if (name === "new-item" && /^['"]?(?:sym|junc|hard)/i.test(value("itemtype", "type") ?? "")) {
    // Writing through the link writes there. A relative target may count from the folder of the link.
    const target = value("target", "value");
    for (const dir of target === undefined ? [] : [".", ...[...named, ...words].map((w) => path.posix.dirname(slash(w)))]) use(st, "w", /^(?:[\\/~$%]|[A-Za-z]:)/.test(target!) ? target! : `${dir}/${target}`, { carries: "it" });
  }
  if (name === "new-item" && child !== undefined) {
    for (const dir of [...named, ...words].length ? [...named, ...words] : ["."]) use(st, "w", `${dir}/${child}`);
    return null;
  }
  if (spec.into) {
    const all = [...named, ...words];
    // `Copy-Item -Path a b`: with the source named, a word is where it goes.
    const into = value("destination", "t", "target-directory") ?? (all.length > 1 ? all.pop()! : ".");
    // `Copy-Item a,b dir`
    const from = spec.ps ? all.flatMap((p) => { const pieces = commaPieces(p); return pieces.length ? pieces : [p]; }) : all;
    const whole = name === "xcopy" || toks.some((t) => /^-[A-Za-z]*[rRa]|^--(?:recursive|archive)/.test(t));
    for (const p of from) use(st, spec.words as Role, p, whole ? { tree: "some" } : {});
    for (const v of values) if (!["destination", "t", "target-directory", "path", "literalpath", "pspath"].includes(v.name)) use(st, v.role, v.value);
    // `-Force` and `-Destination` have those letters too, but take no folder along.
    const carries = spec.words === "m" || name === "xcopy" || toks.some((t) => /^-[abdfilnprstuvxzHLPRST]*[rRa][abdfilnprstuvxzHLPRST]*$|^--(?:rec|arc)/.test(t) || /^-r(?:e\w*)?(?::\$true)?$/i.test(t));
    // The filter of `Move-Item` is about the folder itself, not about what is in it.
    if (spec.words === "m") for (const p of from) st.more?.trees.push(...treeOf(st, p, { skipsPackages: true }));
    else if (carries) for (const p of from) st.more?.trees.push(...treeOf(st, p, { files: values.filter((v) => v.name === "filter").map((v) => ({ glob: v.value, keep: true })) }));
    // `cp -rT e .claude` and `-Container:$false` fill a folder that is there too.
    if (into !== ".") use(st, "w", into, carries ? { carries: toks.some((t) => /^-[abdfilnprsuvxzHLPR]*T|^--no-t/.test(t) || /^-cont\w*:\$false/i.test(t)) ? "it" : "new" } : {});
    // `cp -b -S .local.json x .claude/settings` keeps the old file under another name.
    const suffix = value("S", "suffix");
    if (suffix !== undefined) for (const w of [into, ...from.map((p) => `${into}/${baseName(p)}`)]) use(st, "w", w + suffix);
    // `cp -al .claude x`: writing to such a link writes to the file itself.
    if (name === "copy-item" && toks.some((t) => /^-[abdfilnprsuvxzHLPRT]*[ls][abdfilnprsuvxzHLPRT]*$|^--(?:link|sym)/.test(t))) for (const p of from) use(st, "w", p, { carries: "it" });
    // The files keep their names in the folder they go to.
    for (const p of from) use(st, "w", `${into}/${baseName(p)}`, { tree: "some", ...namesFrom(st, p), ...(carries ? { carries: "it" } : {}) });
    return null;
  }
  const how: UseOptions = spec.pattern ? { search: true } : spec.folder ? { search: true, names: true } : {};
  for (const v of values) use(st, v.role, v.value, how);
  // `Set-Content -Path a $x`: with the first one named, the words start at the second.
  const skip = values.some((v) => ["path", "literalpath", "pspath", "filepath"].includes(v.name)) ? 1 : 0;
  for (const [k, w] of words.entries()) {
    // A cmdlet does the same with each path from the pipe.
    const role = spec.words[Math.min(spec.ps ? Math.max(0, k - Math.max(0, fed.length - 1)) + skip : k + skip, spec.words.length - 1)] as Role;
    use(st, inPlace && role === "r" ? "b" : role, w, how);
  }
  if (spec.pattern) {
    const search = searchOf(name, spec, read);
    // `x | rg y` searches what comes through the pipe, `x | grep -r y` the folder.
    if (search) for (const w of words.length || (listed !== undefined && name === "rg") ? words : ["."]) st.more?.trees.push(...treeOf(st, w, search));
    // `findstr /s x src\\*.ts`: files of that name in `src` and below.
    if (name === "findstr" && options.some((o) => /^[/-][a-z]*s[a-z]*$/i.test(o))) {
      for (const w of words) st.more?.trees.push(...treeOf(st, path.posix.dirname(slash(w)), { files: [{ glob: path.posix.basename(slash(w)).replace(/^\*\.\*$/, "*"), keep: true }] }));
    }
  }
  // `gc * -Include .e*`, `gci -Include a,.e*`: which of the names it takes.
  const only = spec.ps ? values.filter((v) => v.name === "filter" || v.name === "include").flatMap((v) => (v.value.includes(",") ? commaPieces(v.value) : [v.value])) : [];
  if (!spec.folder) {
    if (spec.words === "r") for (const w of [...named, ...words]) for (const o of only) use(st, "r", `${path.posix.dirname(slash(w))}/${o}`, { ...how, unsure: true });
    return null;
  }
  const folders = [...named, ...words];
  if (st.givesFiles && name === "get-childitem" && options.some((o) => /^(?:-(?:r(?:e\w*)?|s)(?::\$true)?|-depth(?::\d+)?|\/s)$/i.test(o)) && !options.some((o) => /^-(?:ad|dir\w*)$/i.test(o))) {
    const globs = (re: RegExp, keep: boolean) => values.filter((v) => re.test(v.name)).flatMap((v) => (v.value.includes(",") ? commaPieces(v.value) : [v.value]).map((glob) => ({ glob, keep })));
    const files = [...globs(/^(?:filter|include)$/, true), ...globs(/^exclude$/, false)];
    for (const d of folders.length ? folders.flatMap((f) => (f.includes(",") ? commaPieces(f) : [f])) : ["."]) {
      st.gives.push(...treeOf(st, d, { files }));
      // `gci -r *.json`: files of that name in the folder and below.
      const mask = path.posix.basename(slash(d));
      if (hasWildcard(mask)) st.gives.push(...treeOf(st, path.posix.dirname(slash(d)), { files: [{ glob: mask, keep: true }, ...files.filter((f) => !f.keep)] }));
    }
    st.more?.trees.push(...st.gives.map((t) => ({ ...t, listed: true as const })));
  }
  if (!folders.length) {
    // `x | grep y` searches what comes through the pipe.
    if (spec.pattern && listed !== undefined) return null;
    folders.push(".");
    useCurrent(st, "r");
  }
  // `rg -g .env x`, `rg -g=.env x`, `grep -r --include=.env x .`: files of that name anywhere below.
  if (spec.pattern) {
    for (const v of values) {
      if (/^(?:g|i?glob|include)$/.test(v.name) && !/^['"\\]*!/.test(v.value)) for (const d of folders) use(st, "r", `${d}/**/${v.value.replace(/^=/, "")}`, { search: true, unsure: true });
    }
  }
  const taken = folders.flatMap((d) => only.map((o) => `${d}/**/${o}`));
  // Of a list each name counts, and the folder still does too.
  const listOf = values.some((v) => (v.name === "filter" || v.name === "include") && v.value.includes(","));
  if (only.length && !listOf && !only.some((o) => /[\\/]/.test(o))) return taken;
  return [...(listOf ? taken : []), ...folders.flatMap((d) => (/^[./\\]+$/.test(d) ? [`${d}/**`] : [d, `${d}/**`]))];
}

/** Names that one `find` may look for before it counts as not known. */
const MAX_FOUND = 100;

/** `find <folders> <tests>`: it lists the folders; `-delete` and `-exec` do something with what is in them. */
function find(st: State, toks: string[]): string[] {
  const at = toks.findIndex((t, i) => i > 0 && /^[-(!]/.test(t));
  // `-fprint f`, `-fprintf f '%p'`, `-fls f` write what they find.
  for (const [i, t] of toks.entries()) if (/^-f(?:print0?|printf|ls)$/.test(t) && toks[i + 1] !== undefined) use(st, "w", toks[i + 1]!);
  const dirs = toks.slice(1, at < 0 ? undefined : at).filter((t) => t !== "");
  const tests = at < 0 ? [] : toks.slice(at).map((t) => (t === "(" ? OPEN : t === ")" ? CLOSE : t));
  // `\( -name a -o -name b \) -prune`: the whole group is left out. Other groups only join tests.
  for (let open = tests.lastIndexOf(OPEN); open >= 0; open = tests.lastIndexOf(OPEN)) {
    const close = tests.indexOf(CLOSE, open);
    const end = close < 0 ? tests.length : close;
    const out = tests[end + 1] === "-prune" || /^(?:\\?!|-not)$/.test(tests[open - 1] ?? "");
    tests.splice(open, end - open + 1, ...(out ? [] : tests.slice(open + 1, end)));
  }
  for (const d of dirs) use(st, "r", d, { search: true, names: true });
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
  // Each of them goes through each `-exec`: with so many, the text says nothing.
  if (found.length > MAX_FOUND) found.splice(0, found.length, UNKNOWN);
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
  if (st.cwd !== cwd) st.more?.runs?.push({ cwd: st.cwd, words: [] });
  // Its files are then somewhere else, and counted from there.
  if (globals.some((t) => /^--work-tree(?:=|$)/.test(t))) {
    st.cwd = null;
    if (/^(?:checkout|switch|restore|reset|stash|mv|rm|clean|merge|pull)$/.test(sub)) use(st, "w", UNKNOWN);
  }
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
  for (const [i, a] of args.entries()) {
    if (dashes >= 0 && i > dashes) break;
    if (a.startsWith("--output=")) use(st, "w", a.slice("--output=".length));
    else if (a === "--output" && args[i + 1] !== undefined) use(st, "w", args[i + 1]!);
  }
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
  // Outside a repository `git diff a b` compares two folders as well.
  const plain = sub === "diff" && before.length + after.length === 2;
  if (sub === "diff" && (plain || has(/^--no-index$/))) for (const w of [...before, ...after]) st.more?.trees.push(...treeOf(st, w, has(/^--no-index$/) ? {} : { noRepository: true }));
  if (sub === "diff" || sub === "show" || sub === "log") {
    if (has(GIT_PATCH) || (sub !== "log" && !has(GIT_NO_PATCH))) files("r");
  } else if (sub === "blame" || sub === "annotate") files("r");
  else if (sub === "grep") files("r", has(/^-[ef]/) ? before : before.slice(1));
  else if (sub === "rm") {
    if (!has(/^--cached$/)) all("d");
  } else if (sub === "mv") {
    const words = [...before, ...after];
    const into = words.length > 1 ? words.pop()! : undefined;
    for (const w of words) moves(st, w);
    if (into !== undefined) {
      use(st, "w", into, { carries: "new" });
      for (const w of words) use(st, "w", `${into}/${baseName(w)}`, { carries: "it", ...namesFrom(st, w) });
    }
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
  let files: TreeRead[] = [];
  /** Roles of the arguments of the `[IO.File]::X(` just before. */
  let dotnet = "";
  let redirect = 0;
  const redirects = (at: number) => {
    for (; redirect < parsed.redirects.length && parsed.redirectAt[redirect]! <= at; redirect++) {
      const t = parsed.redirects[redirect]!;
      st.more?.runs?.push({ cwd: st.cwd, words: [t] });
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
    st.given = seg.piped ? files : [];
    st.gives = [];
    // An argument of more than one word is worked out: `ReadAllText($d + '/.env')`.
    const args = dotnet ? seg.tokens.join("\0").split(",").map((a) => a.replace(/^\0+|\0+$/g, "")).filter(Boolean) : [];
    for (const [k, w] of args.entries()) use(st, (dotnet[Math.min(k, dotnet.length - 1)] ?? "-") as Role, w.includes("\0") ? UNKNOWN : w);
    dotnet = "";
    // `.e\nv` is `.env` in Git Bash: the words are read both ways.
    const spelled = seg.tokens.map((t) => parsed.unescaped.get(t) ?? t);
    for (const t of seg.tokens) for (const m of t.matchAll(/\$__\d+_/g)) if (ids.has(m[0])) runs(ids.get(m[0])!);
    const cwd: string | null = st.cwd;
    st.more?.runs?.push({ cwd, words: seg.tokens });
    if (spelled.some((t, i) => t !== seg.tokens[i])) st.more?.runs?.push({ cwd, words: spelled });
    let next: Place | undefined;
    const lists: string[] = [];
    for (const tokens of spelled.some((t, i) => t !== seg.tokens[i]) ? [seg.tokens, spelled] : [seg.tokens]) {
      st.cwd = cwd;
      st.bare = tokens !== seg.tokens;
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
      else if (NAV.includes(canonical(first)) || /^chdir$/i.test(first)) {
        next ??= folder(canonical(first), toks);
        st.stays ||= seg.piped || parsed.segments[at + 1]?.piped === true || OWN_SHELL.test(text);
      }
      else {
        st.loose = w?.unparsed === true && !fed.length;
        // `gci .\src | gc`: each reading lists a folder of its own.
        const list = command(st, toks, fed, fed.length ? undefined : before);
        if (list) lists.push(...list);
        if (list) listed = [...new Set(lists)];
        st.loose = false;
      }
    }
    files = st.gives.length || !PASSES_ON.test(seg.tokens[0] ?? "") ? st.gives : st.given;
    st.cwd = cwd;
    st.bare = false;
    if (next) {
      previous = cwd;
      ({ cwd: st.cwd, dirs: st.dirs } = next);
    }
  }
  parens(parsed.segments.length);
  redirects(parsed.segments.length);
  st.more?.runs?.push({ cwd: st.cwd, words: [] });
  return visited;
}

/** A single `&`, or a `cd` alone in parentheses. */
const OWN_SHELL = /(?<![&>])&(?![&>\d])|\(\s*(?:cd|chdir|pushd)\b[^()]*\)/i;

/** Commands of PowerShell that give on the files they get. */
const PASSES_ON = /^(?:\?|where|where-object|sort|sort-object|select|select-object|gi|get-item)$/i;

const NAV_WORDS: Program = { words: "r", ps: true, opts: { ...PATH("r"), stackname: "-" } };

/** Folders of one command that a relative path is looked up in; after that many it is not known. */
const MAX_DIRS = 8;

/**
 * The files that the command `asSent` uses when it starts in `cwd`; `root` is the chat's folder. `linesOf` gives every line a command runs, in every
 * reading (`rules.ts::shellView`). `shell`: the one that runs it, when the call says so. `more`: filled in too. Throws on a command nested too deep to read.
 */
export function fileUses(asSent: string, cwd: string, root: string, linesOf: (command: string) => Iterable<string>, shell?: Shell, more?: MoreUses): FileUse[] {
  const command = withKnownVars(asSent, shell);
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
  for (const [c, runs] of queue) {
    const lines = [...linesOf(c)];
    // Right only if a POSIX shell runs the line: a backtick is an escape in PowerShell.
    const guessed = new Set(lines.flatMap(tickReadings));
    for (const l of lines) {
      const sure = runs && !guessed.has(l);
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
  const st: State = { start, root, cwd: start, dirs: new Set(), places: new Map(), bare: false, loose: false, sure: true, out: new Map(), more, givesFiles: shell !== "posix" || /powershell|pwsh|cmd/i.test(command), given: [], gives: [], stays: false };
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
