// What a command that only reads by its name may do beyond its words (T-341). Shells and programs take words apart anew, and a path may
// come from a place the words do not show: a file, a pipe, a variable, a list. Everything here only raises a verdict; what is not surely
// harmless asks. Pure text; what is on the disk is asked of `ReadCall.disk`. docs/security/permissions.md → Lệnh chỉ đọc làm nhiều hơn chữ của nó.
import { canonical } from "./classify.js";
import { type Parsed, programName, type Segment } from "./command.js";
import { canName, expandBraces, hasWildcard } from "./globs.js";
import type { Shell } from "./shellVars.js";

/** One command of a line, without the wrappers and `NAME=value` before it. */
export interface ReadCall {
  parsed: Parsed;
  /** Its place in `parsed.segments`. */
  at: number;
  /** Its program as the policy calls it. */
  prog: string;
  toks: string[];
  /** The same words as typed. */
  raw: string[];
  /** The shell that runs the line, when that is sure. */
  shell: Shell;
  /** Whether a wildcard at the start of a word, or `@name`, meets a file that is there. */
  disk?: { dashFile(): boolean; has(name: string): boolean };
}

/** Commands of PowerShell itself: it hands them their words as they are. Not `cat.exe`. */
const isCmdlet = (toks: string[]) => /^[a-z]+-[a-z]+$/.test(canonical(toks[0]!)) && !/[\\/]|\.exe$/i.test(toks[0]!);

// --- the words as PowerShell hands them on ---

/** The first quoted piece at the start of a word: what it says and what follows it. PowerShell writes a quote in it twice. */
function quotedPiece(raw: string): { text: string; rest: string } | null {
  const q = raw[0];
  if (q !== "'" && q !== '"') return null;
  let text = "";
  for (let i = 1; i < raw.length; i++) {
    if (raw[i] === "`" && q === '"' && i + 1 < raw.length) text += raw[++i];
    else if (raw[i] !== q) text += raw[i];
    else if (raw[i + 1] === q) text += raw[i++];
    else return { text, rest: raw.slice(i + 1) };
  }
  return null;
}

/** `"C:\a"'\b'` is two words in PowerShell, and Windows PowerShell 5.1 makes two of `-A1../x`. */
function powershellPieces(raw: string, tok: string): string[] {
  const cut = /^-[\p{L}_?][^\s.[:{}();,|&'"]*(?=[.[])/u.exec(raw)?.[0];
  if (cut) return [cut, tok.slice(cut.length)];
  const out: string[] = [];
  let rest = raw;
  for (let p = quotedPiece(rest); p; p = quotedPiece(rest)) {
    out.push(p.text);
    rest = p.rest;
  }
  return out.length ? [...out, ...(rest ? [rest.replace(/['"]/g, "")] : [])] : [tok];
}

/**
 * Words that Windows PowerShell 5.1 gives to a program, as the program gets them: it puts quotes around a word with a blank and leaves the
 * quotes and the last backslash in it as they are, so `'a b\'` takes in the word after it and `'x "y;z"'` loses its quotes.
 */
export function programWords(words: string[]): string[] {
  if (!words.some((w) => w.includes('"') || (/\s/.test(w) && w.endsWith("\\")))) return words;
  const needsQuotes = (w: string) => {
    let quotes = 0;
    for (const c of w) {
      if (c === '"') quotes++;
      else if (/\s/.test(c) && quotes % 2 === 0) return true;
    }
    return false;
  };
  const line = words.filter((w) => w !== "").map((w) => (needsQuotes(w) ? `"${w}"` : w)).join(" ");
  const out: string[] = [];
  let word: string | null = null;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (/\s/.test(c) && !quoted) {
      if (word !== null) out.push(word);
      word = null;
      continue;
    }
    word ??= "";
    if (c === "\\") {
      const slashes = /^\\+/.exec(line.slice(i, i + 1000))![0].length;
      const quote = line[i + slashes] === '"';
      word += "\\".repeat(quote ? slashes >> 1 : slashes);
      i += slashes - 1;
      if (quote && slashes % 2) {
        word += '"';
        i++;
      }
    } else if (c !== '"') word += c;
    else if (quoted && line[i + 1] === '"') {
      word += '"';
      i++;
    } else quoted = !quoted;
  }
  if (word !== null) out.push(word);
  return out;
}

/** The words of `c` as its program gets them when PowerShell starts it; null when they are the ones that stand there. */
export function powershellWords(c: Pick<ReadCall, "toks" | "raw" | "shell">): string[] | null {
  if (c.shell === "posix") return null;
  const pieces = c.raw.slice(1).flatMap((r, i) => powershellPieces(r, c.toks[i + 1]!));
  const words = isCmdlet(c.toks) ? pieces : programWords(pieces);
  return words.length === c.toks.length - 1 && words.every((w, i) => w === c.toks[i + 1]) ? null : [c.toks[0]!, ...words];
}

/** `words` as a line that every reader splits into these words again. */
export const asLine = (words: string[]): string => words.map((w) => (/^[\w./:=@%+,-]+$/.test(w) ? w : !w.includes("'") ? `'${w}'` : `"${w.replace(/"/g, "")}"`)).join(" ");

// --- `$x=…` of PowerShell ---

const CASTS = String.raw`(?:\[[\w.,[\]]+\])*`;
const TARGET = new RegExp(String.raw`^${CASTS}\$(?:\{([^}=]*)\}|([\w:?]+))((?:\.|\[|::)[^=]*)?(?:[-+*/%]|\?\?)?=`);
const NUMBER = /^[-+]?(?:0x[\da-f]+|\d*\.?\d+(?:e[-+]?\d+)?)[a-z]{0,3}$/i;
/** Variables that change what later commands do. */
const SPECIAL = /(?:^|:)(?:psdefaultparametervalues|executioncontext)$/i;

/**
 * What `$x=…` runs: a program (`$x=iex (…)`), a method (`$x=$_.Delete()`), or a setting of something else than a variable (`$i.IsReadOnly=…`,
 * `$alias:cat=…`). `line`: the command after the `=`. Null: nothing. `rest`: the words after it.
 */
export function assignmentRuns(raw: string, rest: string[], glued: boolean, shell: Shell): { unsure: boolean; line?: string } | null {
  if (shell === "posix") return null;
  // `(gi a).IsReadOnly=…`, `(gi a)."IsReadOnly"=…`: what stands before the `)` is another command.
  if (raw.startsWith(".")) return { unsure: true };
  if (!/^(?:\[|\$)/.test(raw)) return null;
  let value = raw;
  let unsure = false;
  for (let m = TARGET.exec(value); m; m = TARGET.exec(value)) {
    const name = m[1] ?? m[2]!;
    if (m[3] !== undefined || SPECIAL.test(name) || (name.includes(":") && !/^(?:env|global|script|local|private|using):/i.test(name))) unsure = true;
    value = value.slice(m[0].length);
  }
  // `$a,$b=…`, `$x[$y=1]=…`
  if (value === raw) return { unsure: true };
  value = value.replace(new RegExp(`^${CASTS}`), "");
  if (glued && value !== "" && value !== "@") unsure = true;
  if (value === "" || /^['"$@!<+-]/.test(value) || NUMBER.test(value)) return unsure ? { unsure } : null;
  return { unsure: true, line: [value.replace(/['"]/g, ""), ...rest].join(" ") };
}

// --- where the paths come from ---

/** Programs that open the files their words name. */
const OPENS = new Set(["get-content", "get-childitem", "get-item", "resolve-path", "select-string", "findstr", "rg", "grep", "head", "tail", "wc", "find", "sort", "uniq", "tree"]);
/** Of these, the ones that take a path through the pipe in PowerShell, and the one that changes the folder. */
const TAKES_PATHS = new Set(["get-content", "get-childitem", "get-item", "resolve-path", "set-location", "push-location"]);
/** Take a path of any drive of PowerShell: `HKCU:\x`, `FileSystem::C:\x`. */
const ON_DRIVES = new Set([...TAKES_PATHS, "test-path", "select-string", "cd", "sl", "pushd"]);
/** The path of a file in the folder that was listed. */
const OWN_PATH = /^\.?(?:fullname|name|pspath|basename)$/i;
/** Members that only read, after `ForEach-Object`. */
const PROPERTY = /^(?:(?:full|base|directory|file|process|ps\w*|display)?name|extension|length|last\w+time\w*|creationtime\w*|count|line|linenumber|path|value|key|version|id|directory|parent|mode|attributes|matches|groups|status|source|definition|commandtype|tostring|trim|trimstart|trimend|toupper|tolower|contains|startswith|endswith|indexof|gettype|split|substring|replace)$/i;

/** `-l` and its like, and the options without a value after which such a word is an option itself. In rg `-r` and `-E` take a value, `-L` follows links. */
const NAMES_ONLY = {
  rg: { is: /^(?:--files|--files-with-matches|--files-without-match|-[nwHsSiFv]*l[nwHsSiFv]*)$/, after: /^(?:-[nwHsSiFvu.]+|--(?:hidden|no-ignore|ignore-case|sort=\w+|files|files-with-matches))$/ },
  grep: { is: /^(?:--files-with-matches|--files-without-match|-[nirRwHhsFvE]*[lL][nirRwHhsFvE]*)$/, after: /^-[nirRwHhsFvE]+$/ },
};

/** Words that give a command file names of its own folder, one by one. */
function listsNames(s: Segment): boolean {
  const [first = "", ...args] = s.tokens;
  const end = args.indexOf("--");
  const options = end < 0 ? args : args.slice(0, end);
  switch (canonical(first)) {
    case "get-childitem":
    case "get-item":
    case "get-location":
      return true;
    case "find":
      // `find '"x"' list.txt` is another program of Windows: it prints lines.
      return !args.some((a) => /^-f?printf$|^\/|"/.test(a));
    case "rg":
    case "grep": {
      const names = NAMES_ONLY[canonical(first) as "rg" | "grep"];
      return options.some((a, i) => names.is.test(a) && (i === 0 || !options[i - 1]!.startsWith("-") || names.after.test(options[i - 1]!))) && !options.some((a) => /^(?:-[A-Za-z]*[ro]|--replace|--only|--pass|--json|--context|--field|--path-sep|--color|--hyperlink)/.test(a) && !names.is.test(a) && !names.after.test(a));
    }
    case "git":
      return (args[0] === "ls-files" || (args[0] === "diff" && options.includes("--name-only"))) && options.slice(1).every((a) => !a.startsWith("-") || /^(?:-[cdmo]|--(?:cached|deleted|modified|others|exclude-standard|staged|name-only|diff-filter=\w+))$/.test(a));
    default:
      return false;
  }
}

/** Hands on what comes in, or some of it, without making other text of it. A program that is given a file reads that instead. */
function handsOn(s: Segment): boolean {
  const [first = "", ...args] = s.tokens;
  const words = args.filter((a) => !a.startsWith("-"));
  switch (canonical(first)) {
    case "where-object":
    case "sort-object":
      return true;
    case "sort":
    case "uniq":
      return args.every((a) => /^-[a-z]+$/i.test(a) && !/[oTtk]/.test(a));
    case "head":
    case "tail":
      return args.every((a, i) => /^-\d+$|^-n\d*$/.test(a) || (/^\d+$/.test(a) && args[i - 1] === "-n"));
    case "select-object":
    case "select":
      return args.every((a, i) => /^-(?:first|last|skip|unique|expandproperty|expand|exp|index)$/i.test(a) || /^\d+$/.test(a) || (OWN_PATH.test(a) && /^-exp/i.test(args[i - 1] ?? "")));
    case "foreach-object":
      return args.length === 1 && OWN_PATH.test(args[0]!);
    case "rg":
    case "grep":
      return words.length === 1 && args.every((a) => !a.startsWith("-") || /^-[ivwFEsS]+$/.test(a));
    default:
      return false;
  }
}

/** What the pipeline up to `segments[at]` gives are names of files that its own words lead to. */
function givesNames(segments: Segment[], at: number): boolean {
  for (let k = at; k >= 0; k--) {
    const s = segments[k]!;
    if (s.closes || (s.read !== undefined && !OWN_PATH.test(s.read))) return false;
    if (listsNames(s)) return true;
    if (!s.piped || !handsOn(s)) return false;
  }
  return false;
}

/** Programs with options of their own: `grep -in`. */
const NO_CMDLET = /^(?:git|rg|grep|find|findstr|head|tail|wc|uniq|tree)$/;

/** Plain text of a program: `Get-Content` takes a path only from the properties of an object (tried in 5.1), unlike `Get-Item`. */
const givesText = (s: Segment) => s.read === undefined && NO_CMDLET.test(programName(s.tokens[0]!));

/** The last command of the pipeline that starts at `segments[at]`. */
function pipelineEnd(segments: Segment[], at: number): number {
  while (segments[at + 1]?.piped && segments[at]!.read === undefined) at++;
  return at;
}

/** The `(…)` after `segments[at]` holds one pipeline that gives names of files, and no other `(…)` follows it. */
function namesInParens(parsed: Parsed, at: number): boolean {
  const { segments, parens } = parsed;
  const end = pipelineEnd(segments, at + 1);
  const open = parens.findIndex((p) => p.open && p.at === at + 1);
  const [close, next] = parens.slice(open + 1);
  return open >= 0 && close?.open === false && close.at === end + 1 && !(next?.open && next.at === end + 1) && givesNames(segments, end);
}

const BLOCK_OF = /^(?:foreach-object|where-object|where|select-object|sort-object|%|\?)$/;

/** Commands that take a block, or objects through `-InputObject`. */
const OPENS_BLOCK = /-object$|^format-|^out-string$|^(?:where|select|sort|%|\?)$/;

/** Line → whether it may set a variable that its words do not show: `-ov M`, a splat, `$_=…`. */
const hidden = new WeakMap<Parsed, boolean>();

/** `-ov M`, `-OutVariable $n`, `@h` (a table of options): which variable is set is not followed. `-InputObject` gives a block another `$_`. */
function setsHidden(parsed: Parsed): boolean {
  let is = hidden.get(parsed);
  if (is === undefined) {
    is = parsed.segments.some((s) => s.raw.some((r) => /^@\w/.test(r) || (!NO_CMDLET.test(programName(s.tokens[0]!)) && /^["']?[-–—―](?:[opeiw]v|outv|pi|errorv|warningv|informationv|inp)/i.test(r)) || (OPENS_BLOCK.test(canonical(s.tokens[0]!)) && /^-in$/i.test(r)) || /\$\{?(?:\w+:)?(?:_|psitem)\}?(?:[-+*/%]|\?\?)?=/i.test(r)));
    hidden.set(parsed, is);
  }
  return is;
}

/** `$_` in the block that `segments[at]` stands in is a file that was listed. */
function itemIsFile(parsed: Parsed, at: number): boolean {
  const { segments } = parsed;
  if (setsHidden(parsed)) return false;
  const opens = (s: Segment) => OPENS_BLOCK.test(canonical(s.tokens[0]!));
  let k = at - 1;
  while (k > 0 && !segments[k]!.piped && !opens(segments[k]!)) k--;
  return k > 0 && segments[k]!.piped && BLOCK_OF.test(canonical(segments[k]!.tokens[0]!)) && givesNames(segments, k - 1);
}

/** Commands whose words name no file: a variable in them says nothing about what is read. */
const NAMES_NO_FILE = new Set(["write-output", "write-host", "where-object", "foreach-object", "select-object", "sort-object", "measure-object", "format-table", "format-list", "out-string", "convertfrom-json", "convertto-json", "get-command", "get-location", "where", "which", "true"]);
/** What stands in `raw` without the text in which the shell `sh` sees no `$`; `'` stands for it, and for a quote. */
function liveText(raw: string, sh: NonNullable<Shell>): string {
  let out = "";
  let double = false;
  for (let k = 0; k < raw.length; k++) {
    const ch = raw[k]!;
    if (ch === (sh === "posix" ? "\\" : "`")) {
      k++;
      out += "'";
    } else if (ch === '"') {
      double = !double;
      out += "'";
    } else if (!double && ch === "'") {
      // `$'it\'s'`
      const ansi = sh === "posix" && raw[k - 1] === "$";
      for (k++; k < raw.length && raw[k] !== "'"; k++) if (ansi && raw[k] === "\\") k++;
      out += "'";
    } else out += ch;
  }
  return out;
}

/** A `$` that is no plain text: PowerShell has names such as `$^`, `$ñ`, `$:x` too. */
const LIVE = { posix: /\$(?:[\w*@?!#$-]|\{)/, powershell: /\$(?![\s')|/\\]|$)/ };

/** Variables that PowerShell sets itself: setting them fails, and the line goes on. */
const OF_POWERSHELL = /^(?:_|home|pid|host|shellid|ps\w+|true|false|null|args|input|matches|error|this|pwd)$/;
const PLAIN_PATH = /^[\p{L}\p{N}_./\\][\p{L}\p{M}\p{N}_./\\@+-]*$/u;

let envNames: Set<string> | null = null;
/** Line → variable → `setAt`. */
const known = new WeakMap<Parsed, Map<string, number>>();

/**
 * `M=src/a.ts; grep x $M`: the segment in which the line sets the variable, once, to one path that stands there (and is judged there);
 * Infinity for any other. A variable that the environment may have does not count: the line may not get as far as setting it.
 */
function setAt(parsed: Parsed, name: string): number {
  const { segments } = parsed;
  const same = (t: string) => t.toLowerCase() === name;
  if (OF_POWERSHELL.test(name) || setsHidden(parsed)) return Infinity;
  if ((envNames ??= new Set(Object.keys(process.env).map((n) => n.toLowerCase()))).has(name)) return Infinity;
  const sets = segments.flatMap((s, at) => s.raw.flatMap((r) => (r.includes("=") ? [...r.matchAll(/(\w+)\}?(?:\[[^\]]*\])?(?:[-+*/%]|\?\?)?=/g)].filter((m) => same(m[1]!)).map(() => at) : [])));
  // `read M`, `for M in`, `-ov M`, `foreach ($M in …)`
  if (sets.length !== 1 || segments.some((s) => s.tokens.some((t, i) => same(t.replace(/^(?:-\w+:)?[+$]?/, "")) && (!t.startsWith("$") || s.tokens[i + 1]?.toLowerCase() === "in")))) return Infinity;
  const at = sets[0]!;
  const s = segments[at]!;
  const value = /^\$?\w+=(?:'([^'$`]*)'|"([^"$`]*)"|([^'"$`]*))$/.exec(s.raw[0]!);
  return s.tokens.length === 1 && !s.paren && !s.piped && !segments[at + 1]?.piped && !!value && PLAIN_PATH.test(value[1] ?? value[2] ?? value[3]!) ? at : Infinity;
}

function isSetHere(c: ReadCall, variable: string): boolean {
  const name = variable.toLowerCase();
  let own = known.get(c.parsed);
  if (!own) known.set(c.parsed, (own = new Map()));
  let at = own.get(name);
  // A line with so many variables is not looked at to the end.
  if (at === undefined) own.set(name, (at = own.size < 50 ? setAt(c.parsed, name) : Infinity));
  return at < c.at;
}

/** A word of `c` holds a variable, whose value the line does not show for sure: it may be any path or option. */
function hidesPath(c: ReadCall, i: number): boolean {
  const raw = c.raw[i]!;
  if (!raw.includes("$")) return false;
  // Whole word: a file that was listed.
  const item = /^"?\$\{?(?:_|psitem)\}?((?:\.\w+)?)"?$/i.exec(raw);
  if (item && c.shell !== "posix") return (item[1] !== "" && !OWN_PATH.test(item[1]!)) || !itemIsFile(c.parsed, c.at);
  const whole = /^("?)\$(?:\{(\w+)\}|(\w+))\1$/.exec(raw);
  if (whole && isSetHere(c, whole[2] ?? whole[3]!)) return false;
  // `-Recurse:$false`
  if (c.shell !== "posix" && (c.shell ? /^(?:-\w+:)?\$(?:true|false|null)$/i : /^-\w+:\$(?:true|false)$/i).test(raw)) return false;
  // `$PWD/src`: the folder it is in, as long as the line does not set it.
  const own = /^"?\$(?:pwd|\{pwd\})(?=[\\/"]|$)/i.exec(raw);
  const rest = own && !setsHidden(c.parsed) && !c.parsed.segments.some((s) => s.raw.some((r, k) => /pwd\}?["']?(?:[-+*/%]|\?\?)?=/i.test(r) || (k > 0 && /^["']?pwd["']?$/i.test(r)))) ? raw.slice(own[0].length) : raw;
  const text = rest === raw || !raw.startsWith('"') ? rest : `"${rest}`;
  // Not known which shell: as each of them reads it.
  return (c.shell ? [c.shell] : (["posix", "powershell"] as const)).some((sh) => LIVE[sh].test(liveText(text, sh)));
}

/**
 * bash runs text that a variable holds: `${x@P}`, and names in arithmetic (`$[x]`, `${a[x]}`, `${x:y}`, `a[x]=1`), or a command that stands
 * in a `${x:-$(…)}` or `${ …; }` (bash 5.3). `${!x}` reads another variable, whose name may be such an index.
 */
export function runsVariable(s: Segment): boolean {
  return s.raw.some(
    (r) =>
      /^\w+\[(?!\d+\]|\])[^\]]*\]\+?=/.test(r) ||
      (r.includes("$") && /\$\{(?:[\s|]|$)|\$\[|\$\{!|\$\{#?\w+\[(?![@*]\]|\d+\])|\$\{[^}]*@[A-Za-z]\}|\$\{[^}]*(?:\$\(|`)|\$\{(?:\w+|[@*])(?:\[[^\]]*\])?:(?![-+?=])[^}]*[A-Za-z_$]/.test(liveText(r, "posix"))),
  );
}

// --- options that a word may turn into ---

/** Options that start a program, write, or take a list of files; `=` or a value may follow all but those of find. */
const OPTIONS: Record<string, string[]> = {
  rg: ["--pre", "--hostname-bin"],
  sort: ["--compress-program", "--files0-from", "--output", "-o", "-T"],
  wc: ["--files0-from"],
  git: ["--output", "--ext-diff"],
  find: ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fls", "-files0-from"],
  tree: ["-o"],
  // The second name is written.
  uniq: [""],
};
/** Programs of Git for Windows that expand wildcards, braces and `@file` themselves when no shell of their own started them, quoted or not. */
const EXPANDS = new Set(["grep", "head", "tail", "wc", "find", "sort", "uniq"]);

/** `tok` may be expanded to one of the options above. */
function mayBeOption(prog: string, tok: string, wild: boolean): boolean {
  const options = OPTIONS[prog];
  if (!options || !wild) return false;
  if (prog === "find") return options.some((o) => canName([tok], [o]));
  const start = tok.slice(0, tok.search(/[*?[]/));
  return options.some((o) => o.startsWith(start) || start.startsWith(o));
}

/** A list of files to read, or of folders to look in: they do not stand in the command. */
function namesList(prog: string, t: string): boolean {
  if (prog === "wc") return /^--f/.test(t);
  if (prog === "sort") return /^--fil/.test(t);
  if (prog === "find") return t === "-files0-from";
  return prog === "findstr" && /^[-/][a-z?/-]*[fd]:/i.test(t);
}

/** A path on a drive of PowerShell that is no disk, or one that names its provider. */
const DRIVE = /^(?:[A-Za-z][\w.]*\\)?(?:[A-Za-z]\w*::|[A-Za-z_]\w+:)/;

/** Switches of `Select-String`; any other option takes a value. */
const SLS_SWITCH = /^-(?:(?:s\w*|q\w*|ca\w*|lis\w*|n\w*|a\w*|ra\w*|v\w*|d\w*)$|\w+:.)/i;

/** The word is the text that `Select-String` looks for. */
function isPattern(toks: string[], i: number): boolean {
  // `-Pattern a, b`
  let k = i;
  while (k > 1 && toks[k - 1]!.endsWith(",")) k--;
  if (toks.some((t) => /^-patt/i.test(t))) return /^-patt\w*$/i.test(toks[k - 1]!);
  return k === toks.findIndex((t, j) => j > 0 && !t.startsWith("-") && (j === 1 || !toks[j - 1]!.startsWith("-") || SLS_SWITCH.test(toks[j - 1]!)) && !toks[j - 1]!.endsWith(","));
}

/** Codes for what `c`, a command that reads by its name, may do beyond its words. `UNPARSED`: which files it reads, or what it runs, is not known. */
export function beyondReading(c: ReadCall): string[] {
  const { parsed, at, prog, toks, raw, shell } = c;
  const { segments } = parsed;
  const self = segments[at]!;
  const codes = new Set<string>();
  const posix = shell === "posix";
  const first = toks[0]!;
  // `cat.bat`, `./cat`: a script by the name of a reader.
  if (/[\\/]|\.(?:bat|cmd|ps1|com)$/i.test(first)) codes.add("UNKNOWN_COMMAND");
  const opens = OPENS.has(prog);
  const expands = !posix && (EXPANDS.has(prog) || /^(?:cat|ls)\.exe$/i.test(first));
  const options = OPTIONS[prog] !== undefined;
  const disk = c.disk ?? { dashFile: () => true, has: () => true };
  let rest = false;
  for (let i = 1; i < toks.length; i++) {
    const t = toks[i]!;
    const r = raw[i]!;
    if (namesList(prog, t)) codes.add("UNPARSED");
    if (!codes.has("UNPARSED") && !NAMES_NO_FILE.has(prog) && hidesPath(c, i)) codes.add("UNPARSED");
    // A here-string, whose text starts on the next line, or a splat (`rg x @h`): the words are in a variable.
    if (!posix && /^@['"\w]/.test(r)) codes.add("UNPARSED");
    // No file of Windows has one of these in its name: `grep "@a\|b"`.
    if (expands && /^@[^|"<>*?]+$/.test(t) && disk.has(t.slice(1))) codes.add("UNPARSED");
    if (!rest && (posix || shell === undefined || expands)) {
      // As a POSIX shell reads it: in quotes, or after a backslash, a `*` is no wildcard. What an escape in `$'\x2d'` says is not read.
      const typed = r.replace(/\$'((?:\\.|[^'\\])*)'|\$?"([^"]*)"|'([^']*)'|\\(.)/g, (_, ansi?: string, a?: string, b?: string, e?: string) => (ansi?.includes("\\") ? "*" : (ansi ?? a ?? b ?? e!).replace(/[*?[\]]/g, "x")));
      const wild = [...(expands ? [t] : []), ...(shell !== "powershell" ? [typed] : [])].some((w) => mayBeOption(prog, w, hasWildcard(w)));
      // The second file of `uniq *` is written.
      if (wild && (prog === "uniq" || disk.dashFile())) codes.add("UNPARSED");
    }
    // Some bash take `.*` and `.?` for `..` too.
    if (shell !== "powershell" && !NAMES_NO_FILE.has(prog) && t.split(posix ? "/" : /[\\/]/).slice(0, -1).some((n) => /^\.[.*?[]/.test(n) && hasWildcard(n) && canName([n], [".."]))) codes.add("FS_OUTSIDE_WS");
    if (!posix && ON_DRIVES.has(prog) && !(prog === "select-string" && isPattern(toks, i))) {
      for (const p of t.replace(/^-\w+:/, "").split(",")) if (DRIVE.test(p)) codes.add(/^env:/i.test(p) ? "ENV_READ" : "FS_OUTSIDE_WS");
    }
    rest ||= t === "--";
  }
  // Without a folder bash goes to the home folder, `cd -` to the one before; PowerShell 5.1 stays.
  if (shell !== "powershell" && segments[at + 1] && /^(?:cd|chdir)$/i.test(first) && !toks.slice(1).some((t) => !/^-/.test(t))) codes.add("FS_OUTSIDE_WS");
  if (!posix) {
    // `a | gc -Path {…}`: PowerShell runs the block for each `a`, and it gives the path.
    if (self.piped && self.block && (TAKES_PATHS.has(prog) || ON_DRIVES.has(prog))) codes.add("UNPARSED");
    if (self.piped && TAKES_PATHS.has(prog) && !givesNames(segments, at - 1) && !(prog === "get-content" && givesText(segments[at - 1]!))) codes.add("UNPARSED");
    // `gc (gc list.txt)`; a list of names may hold an option.
    if (self.paren && segments[at + 1] && (options || ((opens || TAKES_PATHS.has(prog)) && !namesInParens(parsed, at)))) codes.add("UNPARSED");
    if (prog === "foreach-object") {
      // The first word is the member, the rest is given to it. After another option it may be its value: then each one is looked at.
      const words = toks.slice(1).map((t) => t.replace(/^-m\w*:/i, "")).filter((t) => !t.startsWith("-"));
      const sure = toks.slice(1).every((t) => !t.startsWith("-") || /^-(?:m|ar)/i.test(t));
      if ((sure ? words.slice(0, 1) : words).some((t) => !PROPERTY.test(t))) codes.add("UNPARSED");
    }
  }
  return [...codes];
}

/** The words with the braces written out that the programs in `EXPANDS` write out themselves; null when there are none. */
export function expandedWords(c: ReadCall): string[] | null {
  if (c.shell === "posix" || !(EXPANDS.has(c.prog) || /\.exe$/i.test(c.toks[0]!)) || !c.toks.some((t) => t.includes("{"))) return null;
  const words = c.toks.flatMap((t, i) => (i > 0 && t.includes("{") ? expandBraces(t).split(" ") : [t]));
  return words.length === c.toks.length && words.every((w, i) => w === c.toks[i]) ? null : words;
}

/** `$x.Delete()` as an argument: PowerShell calls the method. */
export const callsMethod = (s: Segment): boolean => s.paren === "glued" && /[$'"]|::/.test(s.raw.at(-1)!) && /(?:\.|::)['"\w$]/.test(s.raw.at(-1)!);

const SHELL_NAME = /^(?:bash|sh|zsh|ash|dash|cmd|powershell|pwsh)$/;
/** A shell that the project brings: `./bash -c "cat x"`. */
export const isOwnShell = (exe: string): boolean => SHELL_NAME.test(programName(exe)) && /[\\/]/.test(exe);
