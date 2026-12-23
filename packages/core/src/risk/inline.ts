// Code written on an interpreter's command line: `perl -pe '…'`, `python -uc '…'`, `node --eval='…'`, `deno eval '…'` (T-289).
// Options are read the way each interpreter reads them, up to its script: in `node x.mjs --print` the option belongs to the script.
// Pure: works on words the parser already split (quotes removed).
import { programName } from "./command.js";
import { unwrapWrapper } from "./wrappers.js";

type Family = "python" | "perl" | "ruby" | "node" | "ts-node" | "bun" | "deno";

/** Names with a version (`python3.11`, `perl5.36.0`, `nodejs`) are the same program; `tsx` takes node's options. */
const FAMILIES: Array<[RegExp, Family]> = [
  [/^(?:(?:python|pypy)w?[\d.]*t?|pyw?)$/, "python"],
  [/^perl[\d.]*$/, "perl"],
  [/^ruby[\d.]*$/, "ruby"],
  [/^(?:node(?:js)?[\d.]*|tsx)$/, "node"],
  [/^(?:ts|babel)-node(?:-[a-z]+)*$/, "ts-node"],
  [/^bun$/, "bun"],
  [/^deno$/, "deno"],
];

/** How a program reads a cluster of short options (`-lane`). A letter in no list takes nothing. */
interface Letters {
  /** Code follows, glued or as the next word. */
  code: string;
  /** Takes a value: the rest of the word, or the next word. */
  value?: string;
  /** Takes the rest of the word only. */
  rest?: string;
  /** Takes the digits after it (`-0777`, `-l012`). */
  digits?: string;
  /** Long options that take the next word. */
  long?: string[];
}

const LETTERS: Record<"python" | "perl" | "ruby" | "ts-node" | "bun", Letters> = {
  python: { code: "c", value: "WXQ", long: ["--check-hash-based-pycs"] },
  perl: { code: "eE", value: "I", rest: "CDFimMVx", digits: "0l" },
  ruby: {
    code: "e",
    value: "CEIrX",
    rest: "Fix",
    digits: "0TW",
    long: ["--encoding", "--external-encoding", "--internal-encoding", "--parser", "--dump", "--enable", "--disable", "--backtrace-limit"],
  },
  "ts-node": { code: "ep", value: "rPCOIDxwob" },
  bun: { code: "ep", value: "rcdlFu" },
};

/** Python modules that take code with `-c` or `--command`, however it is joined. */
const CODE_MODULES = new Set(["pdb", "IPython"]);
/** Python modules that run another module: `python -m cProfile -m timeit '…'`. */
const MODULE_RUNNERS = new Set(["runpy", "cProfile", "profile", "trace", "pdb", "coverage"]);
/** `--eval`, `--eval=…`, `--print`, `--print=…` of node and bun. */
const EVAL_OPTION = /^--(?:eval|print)(?:=|$)/;
/** Long options of node, bun and ts-node without a value; after any other one, the next word may be its value. */
const LONG_FLAG = /^--(?:no-.+|test|watch|hot|smol|silent|bun|check|interactive|inspect|inspect-brk|inspect-wait|expose-gc|enable-source-maps|trace-warnings|trace-deprecation|trace-uncaught|throw-deprecation|pending-deprecation|preserve-symlinks|preserve-symlinks-main|experimental-vm-modules|experimental-strip-types|experimental-transform-types|experimental-test-coverage|cpu-prof|heap-prof|prof|esm|swc|transpile-only|type-check|files|pretty|emit|skip-project|skip-ignore|prefer-ts-exts|log-error|script-mode|cwd-mode|[^=]+=.*)$/s;

/**
 * The words start an interpreter with code on its command line. The shells (`bash -c`, `powershell -Command`) are not read here: the
 * line they run is judged itself (`shellRuns`). An option that is not known may take the next word, so the reading goes on past it.
 */
export function inlineCode(toks: string[]): boolean {
  const name = programName(toks[0] ?? "");
  const family = FAMILIES.find(([re]) => re.test(name))?.[1];
  const words = toks.slice(1);
  switch (family) {
    case undefined:
      return false;
    case "node": {
      // `node inspect --eval='…'`, `tsx watch --eval='…'`: a mode with node's own options.
      const mode = subcommands(words).find((i) => words[i] === "inspect" || words[i] === "watch");
      return scan(words.filter((_, i) => i !== mode), { code: "" });
    }
    case "ts-node":
      return scan(words, LETTERS["ts-node"]);
    case "bun":
      return bunCode(words);
    case "deno":
      return denoCode(words);
    default:
      return scan(words, LETTERS[family], family);
  }
}

/** `--import=data:text/javascript,…`: a module whose text is in its name. The URL parser skips blanks and control characters, and does not mind capitals. */
const isDataUrl = (w: string) => /(?:^|=)data:/i.test(w.replace(/[\0-\x20]+/g, ""));

/**
 * A word before or in the place of the script that is not what the interpreter gets: a variable (`X=-c; python $X '…'`, `python -W$X`), a
 * PowerShell array (`@a`), `$'-c'`, a glob that a file named `-c` fits (`?c`, `-?`; not `*.js`), or `a,-cx`, which PowerShell makes two
 * words of. `$PWD` is known.
 */
const isUnsure = (w: string) => /^@\w+$|^(?:-[^=./\\]*)?[*?[][^./\\]*$|^,|,-/.test(w) || /\$/.test(w.startsWith("-") ? w : (/^\$(?!(?:pwd\b|\{pwd\}))/i.exec(w)?.[0] ?? ""));

/** Options of deno without a value. */
const DENO_FLAG = /^(?:-[AqrRWNES]|--(?:allow|deny|unstable|reload|quiet|cached-only|frozen)\b.*)$/;

/** The words that may be the subcommand: the first one without a dash, and before it any that may be the value of an option. */
function subcommands(words: string[]): number[] {
  const out: number[] = [];
  for (const [i, w] of words.entries()) {
    if (w.startsWith("-")) continue;
    out.push(i);
    const before = words[i - 1] ?? "";
    if (!before.startsWith("-") || LONG_FLAG.test(before) || DENO_FLAG.test(before)) break;
  }
  return out;
}

/** `bun -e '…'`, `bun repl -e '…'`, `bun exec '…'` (a shell line), `bun run python -uc '…'` (any program there is). */
function bunCode(words: string[]): boolean {
  const subs = subcommands(words);
  if (subs.some((i) => words[i]!.split(",").includes("exec"))) return true;
  const at = subs.find((i) => ["run", "x", "repl"].includes(words[i]!));
  if (at === undefined) return scan(words, LETTERS.bun);
  const rest = words.slice(at + 1);
  if (scan([...words.slice(0, at), ...rest], LETTERS.bun)) return true;
  // Few words can be the program.
  const programs = subcommands(rest);
  return programs.length > 8 || programs.some((i) => startsCode(rest.slice(i)));
}

/** A shell, or bun once more: the line it runs is not read here, so it counts as code. */
const RUNS_LINES = /^(?:bash|sh|zsh|ash|dash|cmd|powershell|pwsh|bun)$/;

/** What `bun run` starts has code on its command line, also behind a wrapper (`bun run timeout 5 node --eval='…'`). */
function startsCode(toks: string[]): boolean {
  const w = unwrapWrapper(toks);
  const inner = w?.split !== undefined ? w.split.split(/\s+/) : (w?.inner ?? toks);
  return RUNS_LINES.test(programName(inner[0] ?? "")) || inlineCode(inner);
}

/** `deno [options] eval '…'`, `deno repl --eval='…'`, `deno run data:…`. */
function denoCode(words: string[]): boolean {
  const subs = subcommands(words);
  if (subs.some((i) => words[i]!.split(",").includes("eval") || isUnsure(words[i]!) || isDataUrl(words[i]!))) return true;
  const at = subs.find((i) => ["run", "serve", "test", "bench", "repl"].includes(words[i]!));
  if (at === undefined) return false;
  const rest = words.slice(at + 1);
  if (words[at] === "repl") return rest.some((w) => w.startsWith("--eval"));
  const script = subcommands(rest).at(-1) ?? rest.length - 1;
  return rest.slice(0, script + 1).some((w) => isDataUrl(w) || (words[at] === "run" && isUnsure(w)));
}

/** `python -m timeit '…'`, also behind a module that runs it; `python -m pdb '-cp x'`. `words`: the module and its arguments. */
function moduleRunsCode(words: string[]): boolean {
  const [module = "", ...args] = words;
  if (/^timeit(?:,|$)/.test(module) || isUnsure(module)) return true;
  // The module itself, or one that a runner starts: `-m pdb`, `-m cProfile -m pdb`, `-m runpy pdb`.
  const started = [module, ...(MODULE_RUNNERS.has(module) ? args.map((a) => a.replace(/^-\w*m(?=.)/, "")) : [])];
  return started.includes("timeit") || (started.some((m) => CODE_MODULES.has(m)) && args.some((a) => /^(?:-\w*c|--c)/.test(a)));
}

function scan(words: string[], spec: Letters, family?: Family): boolean {
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (isUnsure(w) || (family === undefined && isDataUrl(w))) return true;
    // `-` is a script on stdin.
    if (w === "--" || w === "-" || !w.startsWith("-")) return false;
    /** The next word belongs to this option. One that may be more than its value is still read on its own: that can only find more. */
    const takeNext = () => {
      const next = words[i + 1];
      if (next !== undefined && !next.startsWith("-") && !isUnsure(next) && !next.includes("$") && !(family === undefined && isDataUrl(next))) i++;
    };
    if (w.startsWith("--")) {
      if (family === undefined && EVAL_OPTION.test(w)) return true;
      if (family === undefined ? !LONG_FLAG.test(w) : spec.long?.includes(w)) takeNext();
      continue;
    }
    if (spec.code === "") {
      // node has no clusters.
      if (/^-(?:e|p|pe)$/.test(w)) return true;
      if (!/^-[civh]$/.test(w)) takeNext();
      continue;
    }
    // perl ends an option at a blank inside the word and reads another one after it.
    if (family === "perl" && /\s/.test(w)) return true;
    // The launcher's version: `py -3.11`, `py -V:3.11`.
    if (family === "python" && /^-(?:\d|V:)/.test(w)) continue;
    letters: for (let j = 1; j < w.length; j++) {
      const c = w[j]!;
      const rest = w.slice(j + 1);
      if (spec.code.includes(c)) return true;
      if (family === "python" && c === "m") return moduleRunsCode([rest, ...words.slice(i + 1)].filter(Boolean));
      if (family === "perl" && loadsCode(c, rest)) return true;
      if (family === "ruby" && c === "K") {
        j++;
        continue;
      }
      if (spec.value?.includes(c)) {
        if (rest === "") takeNext();
        break letters;
      }
      if (spec.rest?.includes(c) || (/[dW]/.test(c) && /^t?[:=]/.test(rest))) break letters;
      // Only perl's `-0` takes a hex number (`-0x1F`).
      if (spec.digits?.includes(c)) j += (family === "perl" && c === "0" ? /^(?:x[\da-f]*|\d*)/i : /^\d*/).exec(rest)![0].length;
    }
  }
  return false;
}

/** `POSIX`, `-strict`, `v5.36`, `lib=./lib`, `List::Util=sum,max`. perl quotes what follows the `=`. */
const PERL_MODULE = /^-?[\w:.]+(?:=[\w:,./\\-]*)?$/;
/** A separator perl can only read as one: `:`, `,`, `\t`, `\|`, `/;/`. */
const PERL_SEPARATOR = /^\/?(?:\\[a-z|.]|[ \t:;,|.+*-])*\/?$/;

/** `-M'strict;system(…)'`, `-d:X;…`, `-F'/x/;…'`: perl puts the text into the program, so more than a module name or a plain separator is code. */
function loadsCode(letter: string, rest: string): boolean {
  if (letter === "M" || letter === "m") return !PERL_MODULE.test(rest);
  if (letter === "d") return /^t?[:=]/.test(rest) && !PERL_MODULE.test(rest.replace(/^t?[:=]/, ""));
  return letter === "F" && !PERL_SEPARATOR.test(rest);
}
