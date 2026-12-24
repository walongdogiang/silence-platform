// Variables of a shell command whose value its own text says for sure (T-298): `$p='a.ts'; gc $p`, `for f in a b; do cat $f; done`.
// Only for the permission rules with a path (`fileUses.ts`); the Risk Engine judges the command as it is written.
// What is not surely understood leaves the variable as it stands, and the rules then ask about it: so this file knows a few plain
// forms, and gives up on everything else instead of following it.
import { posixInner, unwrapShell } from "./unwrap.js";

/** Which shell reads the text; `undefined` = not known. */
export type Shell = "powershell" | "posix" | undefined;

const EXE = /^["']?(?:[^"']*[\\/])?(powershell|pwsh|bash|sh|zsh|ash|dash)(?:\.exe)?["']?\s/i;

/**
 * Text that the two shells read differently, or that hides what is code: a backtick, a here-document, a here-string, `$'…'`, curly quotes
 * and odd blanks, and a backslash that may escape something (`\"`, `\;`, at the end of a line).
 */
const ODD = /[`\u2018-\u201e]|<<|\$['"]|@['"]|[^\S \t\r\n]|\r(?!\n)|[\0-\x08\x0e-\x1f]|\\(?![\p{L}\p{N}_.$@*-])/u;

/**
 * Commands that set a variable by a name the text may not show, or run text or a file that can. `variable` is also `Set-Variable`, `-OutVariable`,
 * `variable:p`. And what runs a script block where the variables of this shell are not known: another process, a job, an event.
 */
const SETS_BY_NAME = /variable|\[\s*ref\s*\]|psreference|register-|start-(?:thread)?job|invoke-command|-parallel|(?<![\w-])(?:eval|iex|invoke-expression|source|alias|read|mapfile|readarray|getopts|declare|typeset|local|export|readonly|unset|let|select|trap|function|filter|param|class|enable|ifs|powershell|pwsh|sajb|icm|workflow|configuration|scriptblock|[scgnr]v|clv)(?![\w-])|printf\s+-v|\s-(?:o|p|e|w|i)v(?![\w-])/i;
/** The same, in words that are common in a POSIX shell (`set -e`, `cp -va`): `set` is `Set-Variable`, and a parameter may be cut short (`tee -Var x`, `-OutV x`, `% -Para {…}`). A module may export one. */
const PS_SETS_BY_NAME = /(?<![\w-])(?:set|import-module|ipmo|using)(?![\w-])|\s-(?:va(?:r\w*)?|(?:out|error|warning|information|pipeline)v\w*|pa(?:r[ale]*)?)(?![\w-])/i;

/** `cd` (or `D:` alone) after a value is known: the same name is then another file. */
const CHANGES_FOLDER = /(?<![\w-])(?:cd|chdir|sl|pushd|popd|(?:set|push|pop)-location)(?![\w-])|(?<![\w$-])[a-z]:(?=\s*(?:[;|&)}]|$)|[ \t]*\n)/i;

/** The folder that .NET methods start from, or another program (`[Environment]::CurrentDirectory = …`, `Start-Process -WorkingDirectory`): `fileUses.ts` does not follow it. */
const OTHER_FOLDER = /(?:current|working)directory/i;

/** `. ./x.sh`, `. ./x.ps1` (`.$x`, `.("x")`) where a command may start: it runs in this shell. PowerShell also takes `$q = . ./x.ps1`. */
const DOT_SOURCES = /(?:^|[;&|({\n!]|(?<![\w-])(?:then|do|else|if|elif|while|until|time|command|builtin|return)|(?:(?<![\w-])\w+=[^\s;&|]*|>[ \t]*[^\s;&|>]+)[ \t])\s*\.[\s'"$(]/i;
const PS_DOT_SOURCES = /=[ \t]*\.[ \t'"$(]/;

/** A PowerShell script, or `& $x` that may be one: it can set `$global:p`. */
const RUNS_SCRIPT = /(?:^|[;|&({\n=])[ \t]*[^\s;&|(){}'"=]*\.ps1(?![\w.])|&\s*(?:\$|'[^'\n]*\.ps1'|"[^"\n]*\.ps1")/i;

/** A file's path with a folder and an ending: `src/read.ts` is no `read`. */
const FILE_PATH = /(?<![^\s"'=,(])[\w.-]*(?:\/[\w.-]+)+\.[A-Za-z]\w*(?![^\s"';,)|&])/g;

/** Names that a shell sets or keeps itself, in lowercase. */
const SHELL_NAMES = new Set(
  "_ args input this matches error event eventargs eventsubscriber sender host home profile pid pshome psitem pscmdlet psculture psuiculture psscriptroot pscommandpath psboundparameters psversiontable psedition shellid executioncontext foreach switch myinvocation consolefilename nestedpromptlevel stacktrace lastexitcode ofs true false null iswindows islinux ismacos iscoreclr pwd oldpwd path uid euid ppid shellopts bashopts random srandom seconds lineno epochseconds epochrealtime dirstack groups funcname hostname hosttype ostype machtype reply pipestatus optarg optind opterr cdpath env term columns lines".split(" "),
);

/** A value that is one plain path in both shells, wherever it stands: no blank, quote, wildcard, `~` or `%`, and nothing that looks like an option or a switch (`-r`, `/s`). */
const VALUE = /^(?:[\p{L}\p{N}_.]|\/(?=[^/]+\/))(?:[\p{L}\p{N}_./:@+-]|\\(?!\\))*$/u;

const QUOTED = `'[^'\\n]*'|"[^"\\n]*"`;
const PS_SET = new RegExp(`\\$([A-Za-z_]\\w*)[ \\t]*=[ \\t]*(${QUOTED})`, "gd");
const SH_SET = new RegExp(`(?<![\\w$-])([A-Za-z_]\\w*)=(${QUOTED}|[^\\s;&|<>(){}'"$]+)`, "gd");
const PS_LOOP = new RegExp(`(?<![\\w$-])foreach[ \\t]*\\([ \\t]*\\$([A-Za-z_]\\w*)[ \\t]+in[ \\t]+(?:@\\(\\s*((?:${QUOTED})(?:\\s*,\\s*(?:${QUOTED}))*)\\s*\\)|((?:${QUOTED})(?:\\s*,\\s*(?:${QUOTED}))*))\\s*\\)\\s*\\{`, "gdi");
const SH_LOOP = new RegExp(`(?<![\\w$-])for[ \\t]+([A-Za-z_]\\w*)[ \\t]+in((?:[ \\t]+(?:${QUOTED}|[^\\s;&|<>(){}'"$]+))+)[ \\t]*[;\\n]\\s*do(?=\\s)`, "gd");
const SH_BLOCK = /(?<![\w$./-])(?:if|case|while|until|for|then|do|else)(?![\w./=-])/;

/** A name bound to its values from `from` to `to`. `start` to `end` is the text that binds it. */
interface Binding {
  /** In lowercase, as PowerShell compares names; `written` for the other shells. */
  name: string;
  written: string;
  /** Where the name stands in it. */
  at: number;
  values: string[];
  start: number;
  end: number;
  from: number;
  to: number;
  loop: boolean;
  shell: Shell;
}

const unquoted = (w: string) => (/^['"]/.test(w) ? w.slice(1, -1) : w);

/** What stands where in a text. */
interface Scan {
  /** The text with a mark for every character inside quotes. */
  code: string;
  /** How many brackets are open. */
  depth: number[];
  /** Where each bracket and each string closes. */
  closes: Map<number, number>;
  /** Where the string around this place opens. */
  opens: number[];
  /** Inside quotes of this kind. */
  single: boolean[];
  double: boolean[];
  /** In a string with a blank in it. */
  phrase: boolean[];
}

/** `null` when a quote or a bracket is left open, a string holds a command, or there is a comment. */
function scan(text: string): Scan | null {
  let code = "";
  const depth: number[] = [];
  const single: boolean[] = [];
  const double: boolean[] = [];
  const phrase: boolean[] = [];
  const opens: number[] = [];
  const closes = new Map<number, number>();
  const open: number[] = [];
  let q = "";
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    depth.push(open.length);
    phrase.push(false);
    opens.push(q ? from : -1);
    single.push(q === "'");
    double.push(q === '"');
    if (q) {
      if (c === q) {
        q = "";
        closes.set(from, i);
        if (/\s/.test(text.slice(from, i))) phrase.fill(true, from, i);
      } else if (q === '"' && c === "$" && text[i + 1] === "(") return null;
      code += q ? "\u0001" : c;
      continue;
    }
    if (c === "#") return null;
    code += c;
    if (c === "'" || c === '"') {
      q = c;
      from = i;
    } else if (c === "(" || c === "{") open.push(i);
    else if (c === ")" || c === "}") {
      const at = open.pop();
      if (at === undefined || text[at] !== (c === ")" ? "(" : "{")) return null;
      closes.set(at, i);
    }
  }
  return q || open.length ? null : { code, depth, closes, opens, single, double, phrase };
}

/** With more loops and assignments than this the command is left as it is. */
const MAX_BINDINGS = 100;

/** Every place in `text` where a variable gets values that the text says, in order. */
function bindings(text: string, { code, depth, closes }: Scan, shell: Shell): Binding[] {
  const out: Binding[] = [];
  const add = (b: Omit<Binding, "name" | "values"> & { words: string[] }) => {
    const { words, ...rest } = b;
    const values = words.map(unquoted);
    // A POSIX shell takes the backslash of a bare word away: `p=.\\env` is `.env`.
    if (b.shell === "posix" && words.some((w) => /^[^'"]*\\/.test(w))) return;
    if (values.length > 0 && values.every((v) => VALUE.test(v))) out.push({ ...rest, name: b.written.toLowerCase(), values });
  };
  /** Nothing decides whether the statement at `at` runs: it stands at the top, after a `;` or a line that is complete. */
  const always = (at: number) => {
    if (depth[at] !== 0) return false;
    const before = code.slice(0, at).trimEnd();
    if (before === "" || /(?:^|[^;]);$/.test(before)) return true;
    return code.slice(before.length, at).includes("\n") && /[\w'"\])}]$/.test(before);
  };
  /** The statement is over at `at`. It is not in `$p='a'+$x`, `p=a cmd`, `p=a | cmd`. PowerShell takes a pipe on the next line too. */
  const ends = (at: number, posix: boolean) => {
    const rest = code.slice(at);
    return /^[ \t]*(?:$|;(?!;)|\r?\n\s*(?![|&.\s]))/.test(rest) || (posix && /^[ \t]*&&/.test(rest));
  };
  // Wherever a quote opens or a word stands, the scan has seen the same: `code` differs from `text` only inside quotes.
  const isCode = (at: number) => code[at] === text[at];
  const all = (re: RegExp) => [...text.matchAll(re)].filter((m) => isCode(m.index));
  const ps = shell === "posix" ? [] : [all(PS_SET), all(PS_LOOP)];
  const sh = shell === "powershell" ? [] : [all(SH_SET), all(SH_LOOP)];
  if ([...ps, ...sh].flat().length > MAX_BINDINGS) return [];
  for (const m of ps[0] ?? []) {
    const end = m.index + m[0].length;
    if (always(m.index) && ends(end, false)) add({ written: m[1]!, at: m.indices![1]![0], words: [m[2]!], start: m.index, end, from: end, to: text.length, loop: false, shell: "powershell" });
  }
  for (const m of ps[1] ?? []) {
    const from = m.index + m[0].length;
    const to = closes.get(from - 1);
    if (to !== undefined) add({ written: m[1]!, at: m.indices![1]![0], words: (m[2] ?? m[3])!.match(new RegExp(QUOTED, "g"))!, start: m.index, end: from, from, to, loop: true, shell: "powershell" });
  }
  const block = code.search(SH_BLOCK);
  for (const m of sh[0] ?? []) {
    const end = m.index + m[0].length;
    if ((block < 0 || m.index < block) && always(m.index) && ends(end, true)) add({ written: m[1]!, at: m.indices![1]![0], words: [m[2]!], start: m.index, end, from: end, to: text.length, loop: false, shell: "posix" });
  }
  const marks = sh[1]?.length ? [...code.matchAll(/(?<=[;&\n)}][ \t]*)(do|done)(?![\w./=-])/g)] : [];
  for (const m of sh[1] ?? []) {
    const from = m.index + m[0].length;
    // The `done` of this loop, past those of the loops in it.
    let level = 1;
    const done = marks.find((w) => w.index >= from && (level += w[1] === "do" ? 1 : -1) === 0);
    if (done) add({ written: m[1]!, at: m.indices![1]![0], words: m[2]!.match(new RegExp(`${QUOTED}|[^\\s'"]+`, "g"))!, start: m.index, end: from, from, to: done.index, loop: true, shell: "posix" });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Before `$p` outside quotes: `++$p`, `[int]$p`, `"x"$p`, `@$p`. */
const ODD_BEFORE = /[-+\]'"$@!%*?[]$/;
/** An operator right before a value: `'.{0}'-f$p`. */
const OPERATOR_BEFORE = /(?<!\w)-[A-Za-z]+$/;
/** What may stand after a PowerShell string that is a word by itself, not `"$p"+'x'`, `"$p".Trim()`, `"$p"[0]`. */
const AFTER_STRING = /^(?:$|[\s;|&)},/\\'"])/;
/** `foreach ($p in …`, `$p ++`: it gets another value. */
const IS_SET = /^\s+in(?![\w-])|^\s*(?:\+\+|--)(?!\w)/i;

/**
 * For every place, whether a `=` comes after it in the same PowerShell statement: `$p = …`, `$p, $q = …`, `($p, $h['x']) = …`.
 * Read from the end, in one pass. What stands in brackets counts for what is in them, not for what comes before them.
 */
function beforeEquals(code: string): boolean[] {
  const out: boolean[] = new Array(code.length + 1).fill(false);
  /** The brackets around this place, and whether a `=` comes after each. */
  const around: Array<{ round: boolean; after: boolean }> = [];
  let equals = false;
  /** The next character that is no blank. */
  let next = "";
  for (let i = code.length - 1; i >= 0; i--) {
    const c = code[i]!;
    const last = () => /\S(?=\s*$)/.exec(code.slice(Math.max(0, i - 200), i))?.[0] ?? "";
    if (c === "=") equals = true;
    else if (c === ";" || c === "|" || c === "&") equals = false;
    else if (c === ")" || c === "}") {
      around.push({ round: c === ")", after: equals });
      if (c === "}") equals = false;
    } else if (c === "(" || c === "{") {
      equals = around.pop()?.after ?? false;
      // The block of `if (…) {`: a statement of its own.
      if (c === "{" && last() === ")") equals = false;
    } else if (c === "\n" && !around.at(-1)?.round && !/[\])=,]/.test(next) && /[\w'"\])};]/.test(last())) equals = false;
    if (/\S/.test(c)) next = c;
    out[i] = equals;
  }
  return out;
}

/** Whether the `$p` or `${p}` at `start`..`end` is just the value of `b`, put there. `shell`: the one that runs it. `equals`: see `beforeEquals`. */
function isPlainUse(text: string, { single, double, opens, closes }: Scan, start: number, end: number, b: Binding, shell: Shell, equals: boolean[]): boolean {
  const next = text.slice(end, end + 500);
  const braces = text[end - 1] === "}";
  const before = text[start - 1] ?? "";
  const posix = b.shell === "posix";
  const worked = (at: number) => ODD_BEFORE.test(text[at - 1] ?? "") || (!posix && OPERATOR_BEFORE.test(text.slice(Math.max(0, at - 20), at)));
  if (single[start] || (posix && text.slice(start, end).replace(/\W/g, "") !== b.written)) return false;
  // Another shell than the one of this syntax does not set it: `"$p.env"` is then `.env`, and `$p` alone no file.
  if (shell === undefined && !b.loop && !(/(?:^|[\s(=:,;|&{])"?$/.test(text.slice(Math.max(0, start - 2), start)) && /^"?(?:$|[\s;|&),}])/.test(next))) return false;
  // `$q$p`: written out, the value would lengthen the name of the other one.
  if (/\$\w*$/.test(text.slice(Math.max(0, start - 100), start)) || (before === "\\" && posix)) return false;
  // `"$p:x"` names another variable in PowerShell, and so may `"$p?"`. In zsh `"$p:t"` is the last part of the path, `"$p[1,3]"` some of its letters.
  if (double[start] && !posix && (worked(opens[start]!) || !AFTER_STRING.test(text.slice(closes.get(opens[start]!)! + 1).slice(0, 1)))) return false;
  if (double[start]) return braces || !(posix ? /^(?::[a-z&]|\[)/i : /^(?:[:?]|[^\0-\x7f])/).test(next);
  // PowerShell goes on after `p=a`, which is only an error there: so what sets `$p` counts until the shell is known to be another.
  if (worked(start) || (shell !== "posix" && (IS_SET.test(next) || equals[end]))) return false;
  // `$p.x` reads a property in PowerShell.
  return /^(?:$|[\s;|&)},/\\])/.test(next) || (posix && /^\.[\p{L}\p{N}]/u.test(next));
}

/** A longer command is left as it is, and so is one that gets this much longer. */
const MAX_TEXT = 20_000;

/** `text` with its quotes gone, and a mark for each string with a blank in it: that is no command's name. */
const names = (text: string) => text.replace(/'[^']*'|"[^"]*"/g, (s) => (/\s/.test(s) ? "\u0001" : s.slice(1, -1)));

/**
 * `command` with its variables written out where its own text says what they hold, each round of a loop on a line of its own; without the shell
 * around it then. A variable that may hold anything else stays: one that is set to two values, set in a branch, a group or a pipe, used
 * before or outside, set by its name (`read p`, `Set-Variable p`), or used after a `cd`.
 */
export function withKnownVars(command: string, given?: Shell): string {
  if (!command.includes("$")) return command;
  let shell = given;
  let text = command;
  if (unwrapShell(command) !== command) {
    // A shell runs this one string. In double quotes (`bash -c "p=a; cat $p"`) the shell around it reads the variable first.
    shell = /^p/i.test(EXE.exec(command)?.[1] ?? "") ? "powershell" : "posix";
    const inner = shell === "posix" ? /\s-l?c\s+(?:'[^']*'|\\')+\s*$/.test(command) && posixInner(command) : /\s-c(?:ommand)?\s+'((?:[^']|'')*)'\s*$/i.exec(command)?.[1]?.replaceAll("''", "'");
    // `''` is one quote in PowerShell only, and none when a POSIX shell starts it.
    if (!inner || !EXE.test(command) || (given === "posix" && shell === "powershell" && command.includes("''"))) return command;
    text = inner;
  }
  text = text.trim();
  if (text.length > MAX_TEXT || /\s{200}/.test(text) || ODD.test(text) || OTHER_FOLDER.test(text)) return command;
  // `re\ad` is `read` in a POSIX shell.
  const words = names(text).replace(FILE_PATH, "\u0001");
  if (SETS_BY_NAME.test(words) || SETS_BY_NAME.test(words.replace(/\\(?=\w)/g, "")) || (shell !== "posix" && PS_SETS_BY_NAME.test(words))) return command;
  const seen = scan(text);
  if (!seen) return command;
  if (DOT_SOURCES.test(seen.code) || (shell !== "posix" && (PS_DOT_SOURCES.test(seen.code) || RUNS_SCRIPT.test(text)))) return command;
  const found = bindings(text, seen, shell);
  if (found.length === 0) return command;
  const after = text.slice(found[0]!.start);
  if (CHANGES_FOLDER.test(after) || CHANGES_FOLDER.test(names(after))) return command;

  const known = new Map<string, Binding[]>();
  for (const b of found) known.set(b.name, [...(known.get(b.name) ?? []), b]);
  for (const [name, all] of known) {
    const [first] = all as [Binding];
    // Loops one after the other may each have their list; every other name has one value.
    const one = first.loop ? all.every((b, i) => b.loop && (i === 0 || b.start >= all[i - 1]!.to)) : all.every((b) => !b.loop && b.values[0] === first.values[0] && (b.shell !== "posix" || b.written === first.written));
    if (!one || SHELL_NAMES.has(name) || /^(?:bash|comp_|ps)/.test(name)) known.delete(name);
  }

  const equals = shell === "posix" ? [] : beforeEquals(seen.code);
  const uses: Array<{ start: number; end: number; name: string }> = [];
  for (const m of text.matchAll(/\$\{(\w+)\}|(\$?)(\w+)/g)) {
    const name = (m[1] ?? m[3])!.toLowerCase();
    const all = known.get(name);
    const start = m.index;
    if (!all || all.some((b) => start === b.at || start === b.at - 1)) continue;
    const end = start + m[0].length;
    if (m[1] === undefined && m[2] === "") {
      // Its bare name may set it (`read p`). As an option (`rm -f $f`) or in a longer string (`echo "f: $f"`) it does not.
      const option = /(?:^|\s)--?$/.test(text.slice(Math.max(0, start - 3), start)) && !/^[=:]/.test(text.slice(end, end + 1));
      // `${p:=x}` may set it, in a string too.
      if ((!option && !seen.phrase[start]) || text.slice(Math.max(0, start - 2), start) === "${") known.delete(name);
      continue;
    }
    const b = all.find((x) => start >= x.from && end <= x.to);
    if (b && isPlainUse(text, seen, start, end, b, shell, equals)) uses.push({ start, end, name });
    else known.delete(name);
  }

  const kept = uses.filter((u) => known.has(u.name));
  if (kept.length === 0) return command;
  const loops = found.filter((b) => b.loop && kept.some((u) => u.name === b.name && u.start >= b.from && u.end <= b.to));
  const marks: Array<{ start: number; end: number; name: string; loop?: Binding }> = [...kept, ...loops.map((loop) => ({ start: loop.start, end: loop.to, name: loop.name, loop }))].sort((a, b) => a.start - b.start);
  const value = new Map(found.filter((b) => !b.loop).map((b) => [b.name, b.values[0]!]));
  let left = MAX_TEXT;
  /** The text from `from` to `to`, whose marks start at number `k`. */
  const write = (from: number, to: number, k: number): string => {
    let out = "";
    let at = from;
    const put = (s: string) => {
      out += s;
      left -= s.length;
    };
    while (left >= 0 && k < marks.length && marks[k]!.start < to) {
      const m = marks[k]!;
      put(text.slice(at, m.start));
      at = m.end;
      if (m.loop) {
        const { start, from: first, to: last, values } = m.loop;
        put(text.slice(start, first));
        const inside = k + 1;
        const rounds: string[] = [];
        for (const v of values) {
          if (left < 0) break;
          value.set(m.name, v);
          rounds.push(write(first, last, inside));
        }
        out += rounds.join("\n");
      } else put(value.get(m.name)!);
      while (k < marks.length && marks[k]!.start < at) k++;
    }
    put(text.slice(at, to));
    return out;
  };
  const written = write(0, text.length, 0);
  return left < 0 ? command : written;
}
