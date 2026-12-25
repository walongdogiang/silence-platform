// Code written on an interpreter's command line: `perl -pe '…'`, `python -uc '…'`, `node --eval='…'`, `deno eval '…'` (T-289).
// Options are read the way each interpreter reads them, up to its script: in `node x.mjs --print` the option belongs to the script.
// Pure: works on words the parser already split (quotes removed).
import { programName } from "./command.js";
import { isKnown } from "./unwrap.js";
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
    long: ["--encoding", "--external-encoding", "--internal-encoding", "--parser", "--dump", "--enable", "--disable", "--backtrace-limit", "--crash-report"],
  },
  "ts-node": { code: "ep", value: "rPCOIDxwob" },
  bun: { code: "ep", value: "rcdlFu" },
};

/** Python modules that take code with `-c` or `--command`, however it is joined. */
const CODE_MODULES = new Set(["pdb", "IPython"]);
/** Python modules that run another module: `python -m cProfile -m timeit '…'`. */
const MODULE_RUNNERS = new Set(["runpy", "cProfile", "profile", "trace", "pdb", "coverage"]);
/** The part of a module's name that only says where its program starts: `pip.__main__`, `conda.cli.main`, `pip._internal`. */
const MODULE_MAIN = /\.(?:__(?:main|pip-runner)__|cli\.main|_internal(?:\.[\w.]+)?)$/;
/** The program that the module `name` starts; pipenv brings a pip of its own. */
export const moduleProgram = (name: string) => name.replace(MODULE_MAIN, "").replace(/^pipenv\.(?:patched|vendor)\.(?:not)?pip$/, "pip").replace(/^(pdm|hatch|conda)\..+$/, "$1");
/** `python -m <module>` may start any other module or script. */
export const runsModules = (module: string) => MODULE_RUNNERS.has(module);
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
function subcommands(words: string[], flags?: RegExp): number[] {
  const out: number[] = [];
  for (const [i, w] of words.entries()) {
    if (w.startsWith("-")) continue;
    out.push(i);
    const before = words[i - 1] ?? "";
    if (!before.startsWith("-") || LONG_FLAG.test(before) || flags?.test(before)) break;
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

/** Places that are looked at for the name of what bun or `python -m` starts. The functions below return one more when there are more. */
export const MAX_NAMES = 4;

/** Each place in `bun …` or `deno …` where its subcommand may be, with the words from there on: `bun --cwd x add y` → `x add y`, `add y`. */
export const runtimeCommands = (toks: string[]): string[][] =>
  subcommands(toks.slice(1), programName(toks[0] ?? "") === "deno" ? DENO_FLAG : undefined).slice(0, MAX_NAMES + 1).map((i) => toks.slice(i + 1));

/** The same for any other program, whose options are not known: only the places after an option that may take the word before (`npm --prefix sub install x` → `install x`). */
export const optionValues = (toks: string[]): string[][] => subcommands(toks.slice(1)).slice(1, MAX_NAMES + 2).map((i) => toks.slice(i + 1));

/** Options of `bun run` that take the next word, whatever it looks like (bun 1.4.5). After one that is not here, the word may be the name or a value. */
const BUN_RUN_VALUE = /^(?:-r|-F|--(?:filter|preload|require|import|cwd|env-file|port|title|shell|install|elide-lines))$/;
const BUN_FILTER = /^(?:-F.*|--filter(?:=.*)?|--workspaces)$/s;

/** What `bun run` may start (T-303). */
export interface BunRun {
  /** The options before the name, also those before `run`. */
  options: string[];
  /** One of them makes bun run package scripts only. */
  scriptsOnly: boolean;
  /** The word that may be the name, and its arguments. */
  words: string[];
}

export function bunRuns(toks: string[]): BunRun[] {
  if (programName(toks[0] ?? "") !== "bun") return [];
  const words = toks.slice(1);
  const found: BunRun[] = [];
  let run = false;
  let scriptsOnly = false;
  /** The next word is the value of the option before it: surely, or maybe. */
  let value: "yes" | "maybe" | undefined;
  for (const [i, w] of words.entries()) {
    const was = value;
    value = undefined;
    // In `--title --filter rm` the filter is the title.
    if (was === "yes") continue;
    if (w.startsWith("-") && w !== "-") {
      if (was !== "maybe" && BUN_FILTER.test(w)) scriptsOnly = true;
      if (BUN_RUN_VALUE.test(w)) value = was ?? "yes";
      else if (!LONG_FLAG.test(w) && !BUN_FILTER.test(w)) value = "maybe";
    } else if (run) {
      found.push({ options: words.slice(0, i), scriptsOnly, words: words.slice(i) });
      if (was !== "maybe" || found.length > MAX_NAMES) break;
    } else if (w === "run") run = true;
    else if (was !== "maybe") break;
  }
  return found;
}

/**
 * The module `python -m` starts, with its arguments, and the one that this module starts for it: `-Im pip install x`,
 * `-m cProfile -s time -m pip install x`, `-m runpy pip install x` (T-303). Not the arguments of a script: `-m cProfile app.py start`.
 */
export function pythonModules(toks: string[]): string[][] {
  if (FAMILIES.find(([re]) => re.test(programName(toks[0] ?? "")))?.[1] !== "python") return [];
  const found: string[][] = [];
  // `pip.__main__` is what `-m pip` runs; pip starts itself as `pip.__pip-runner__`.
  const add = (name: string, args: string[]) => found.push([moduleProgram(name), ...args]);
  scan(toks.slice(1), LETTERS.python, "python", ([module = "", ...args]) => add(module, args));
  const [module, ...args] = found[0] ?? [];
  if (module === undefined || !MODULE_RUNNERS.has(module)) return found;
  /** The next word that is no option is a module. */
  let next = module === "runpy";
  for (const [i, a] of args.entries()) {
    if (/^-\w*m$|^--module$/.test(a)) next = true;
    // `-mpip`, or the value of another option (`-omem.prof`): only a program that is known counts, and reading goes on.
    else if (a.startsWith("-")) {
      const glued = /^-\w*?m(.+)$/.exec(a)?.[1];
      if (glued && isKnown(glued) && add(glued, args.slice(i + 1)) > MAX_NAMES) break;
    } else if (next) {
      add(a, args.slice(i + 1));
      if (!MODULE_RUNNERS.has(a) || found.length > MAX_NAMES) break;
      next = a === "runpy";
    } else if (/\.pyw?$/i.test(a) && !args[i - 1]?.startsWith("-")) break;
  }
  return found;
}

/** `gem3.2`, `gem.ruby3.3`: gem of one ruby version. */
export const GEM_NAME = /^gem(?:[.-]?(?:ruby)?[\d.]+)?$/;

/** `bundle`, `bundler`, `bundle3.2`. */
export const BUNDLE_NAME = /^bundler?(?:[.-]?(?:ruby)?[\d.]+)?$/;

/** `ruby -S gem …`, `ruby -S bundle …` as the command it runs: with `-S` ruby looks for its script on the PATH (T-322, T-339). */
export function rubyGem(toks: string[]): string[] | null {
  if (FAMILIES.find(([re]) => re.test(programName(toks[0] ?? "")))?.[1] !== "ruby") return null;
  let found: string[] | null = null;
  scan(toks.slice(1), LETTERS.ruby, "ruby", undefined, ([name, ...args], letters) => {
    if (name === undefined || !letters.includes("S")) return;
    if (GEM_NAME.test(programName(name))) found = ["gem", ...args];
    else if (BUNDLE_NAME.test(programName(name))) found = ["bundle", ...args];
  });
  return found;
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
  const subs = subcommands(words, DENO_FLAG);
  if (subs.some((i) => words[i]!.split(",").includes("eval") || isUnsure(words[i]!) || isDataUrl(words[i]!))) return true;
  const at = subs.find((i) => ["run", "serve", "test", "bench", "repl"].includes(words[i]!));
  if (at === undefined) return false;
  const rest = words.slice(at + 1);
  if (words[at] === "repl") return rest.some((w) => w.startsWith("--eval"));
  const script = subcommands(rest, DENO_FLAG).at(-1) ?? rest.length - 1;
  return rest.slice(0, script + 1).some((w) => isDataUrl(w) || (words[at] === "run" && isUnsure(w)));
}

/** Code that deno fetches: `https://…`, `npm:x`, `jsr:@a/b`. The URL parser skips blanks and control characters around it. */
const REMOTE = /^(?:https?|npm|jsr):/i;
const isRemote = (w: string) => REMOTE.test(w.replace(/[\0-\x20]+/g, ""));
/** Options of deno whose value is loaded as code or says where code comes from. */
const DENO_LOADS = /^(?:--(?:import-map|preload|import|require|config)|-c)=/;
/** As `DENO_FLAG`, and those that take a value only with `=`; for places of addresses alone, where a word too many would be a script's data. */
const DENO_ALONE = /^(?:-[AqrRWNESIPh]+(?:=.*)?|--(?:allow|deny|unstable|reload|quiet|cached-only|frozen|env-file|vendor|node-modules-dir|watch|check|inspect)\b.*)$/;

/**
 * Where in `deno …` the addresses stand that it loads code from (T-316): the script of `deno run|serve|compile` and of a bare `deno <script>`,
 * every file of `deno test|bench|cache|…`, the value of an option such as `--import-map=`. Not the arguments of the script or of a task.
 */
export function denoRemote(toks: string[]): number[] {
  if (programName(toks[0] ?? "") !== "deno") return [];
  const words = toks.slice(1);
  const subs = subcommands(words, DENO_ALONE);
  const files = subs.find((i) => /^(?:test|bench|cache|check|bundle|doc|info)$/.test(words[i]!));
  const script = subs.find((i) => /^(?:run|serve|compile)$/.test(words[i]!));
  const dashes = words.indexOf("--");
  let named = subs;
  let end = (subs.at(-1) ?? words.length - 1) + 1;
  if (files !== undefined && (script === undefined || files < script)) {
    end = dashes > files ? dashes : words.length;
    named = [...words.keys()].slice(files + 1, end).filter((i) => !words[i]!.startsWith("-"));
  } else if (script !== undefined) {
    named = subcommands(words.slice(script + 1), DENO_ALONE).map((i) => i + script + 1);
    end = (named.at(-1) ?? words.length - 1) + 1;
  }
  const option = (w: string) => DENO_LOADS.test(w) && isRemote(w.slice(w.indexOf("=") + 1));
  // `--location https://x` only says what the script sees as its address.
  const at = [...named.filter((i) => isRemote(words[i]!) && words[i - 1] !== "--location"), ...[...words.keys()].slice(0, end).filter((i) => option(words[i]!))];
  return at.map((i) => i + 1).sort((a, b) => a - b);
}

/** Options of `uv run` and `go run` without a value. Any other one is read as if it took the next word. */
const UV_FLAG =
  /^(?:-[hmnqsUv]+|--(?:active|all-(?:extras|groups|packages)|allow-python-downloads|binary|build|build-isolation|compile(?:-bytecode)?|dev|editable|exact|inexact|frozen|gui-script|help|isolated|locked|managed-python|module|no-(?!(?:extra|group|.*-package)$).+|native-tls|offline|only-dev|pre|preview|quiet|refresh|reinstall|force-reinstall|require-build-hashes|script|show-resolution|show-settings|system-certs|upgrade|verbose))$/;
const GO_FLAG = /^--?(?:a|n|v|x|race|msan|asan|cover|linkshared|modcacherw|trimpath|work|json|buildvcs)$/;
/** `--with x`, `--with=x`, `-w x`, `-qw x`. */
const UV_WITH = /^(?:-[hmnqsUv]*w|--with(?:-requirements|-editable)?(?:=|$))/;
/** `https://…`, also behind an option: `--index=https://…`. */
const isAddress = (w: string) => /^https?:|:\/\//i.test(w.replace(/[\0-\x20]+/g, ""));
/** A package that is a folder or file of the disk for go: `.`, `./a@b`, `a@b.go`. */
const isGoLocal = (w: string) => /^(?:\.{1,2}$|\.{0,2}[\\/]|[A-Za-z]:[\\/])|\.go$/.test(w);

/**
 * Where the first word stands that is neither an option nor its value; the number of words when there is none. `dashed`: a value may start
 * with a dash (`go run -ldflags -s`). Not for uv: there a flag missing from the list must not hide the option after it (`--dev -p 3.12 https://…`).
 */
function firstPlain(words: string[], from: number, flag: RegExp, glued: RegExp, dashed: boolean): number {
  for (let i = from; i < words.length; i++) {
    const w = words[i]!;
    if (w === "--") return Math.min(i + 1, words.length);
    if (!w.startsWith("-") || w === "-") return i;
    if (!w.includes("=") && !flag.test(w) && !glued.test(w) && (dashed || !words[i + 1]?.startsWith("-"))) i++;
  }
  return words.length;
}

/**
 * Where in `uv run …` or `go run …` the words stand that name code from the network (T-322): the script or the package itself, and what stands
 * before it (`--index https://…`, `-w x`). Not the arguments of what it runs. An option that is not known may take `run` as its value or not:
 * every `run` that may be the subcommand counts.
 */
function runRemote(toks: string[], isUv: boolean): number[] {
  const [flag, glued] = isUv ? [UV_FLAG, /^-[a-zA-Z]*[CfiPpw]./] : [GO_FLAG, /^$/];
  const first = firstPlain(toks, 1, flag, glued, !isUv);
  const runs = [...toks.keys()].slice(1, first + 1).filter((i) => toks[i] === "run");
  if (!runs.length) return [];
  const end = firstPlain(toks, runs.at(-1)! + 1, flag, glued, !isUv);
  const own = [...toks.keys()].slice(runs[0]! + 1, end + 1);
  if (isUv) return own.filter((i) => isAddress(toks[i]!) || (i < end && UV_WITH.test(toks[i]!)));
  // `go run x@latest`; with `-mod=mod` go also fetches a package that go.mod does not name.
  const adds = own.some((i) => /^--?mod(?:=mod)?$/.test(toks[i]!) && (toks[i]!.includes("=") || toks[i + 1] === "mod"));
  return own.filter((i) => !toks[i]!.startsWith("-") && !isGoLocal(toks[i]!) && (toks[i]!.includes("@") || (adds && i === end)));
}

/** Where the words stand in a command that name code from the network, which the program then runs. */
export function remoteCode(toks: string[]): number[] {
  const name = programName(toks[0] ?? "");
  return name === "deno" ? denoRemote(toks) : name === "uv" || name === "go" ? runRemote(toks, name === "uv") : [];
}

/** `python -m timeit '…'`, also behind a module that runs it; `python -m pdb '-cp x'`. `words`: the module and its arguments. */
function moduleRunsCode(words: string[]): boolean {
  const [module = "", ...args] = words;
  if (/^timeit(?:,|$)/.test(module) || isUnsure(module)) return true;
  // The module itself, or one that a runner starts: `-m pdb`, `-m cProfile -m pdb`, `-m runpy pdb`.
  const started = [module, ...(MODULE_RUNNERS.has(module) ? args.map((a) => a.replace(/^-\w*m(?=.)/, "")) : [])];
  return started.includes("timeit") || (started.some((m) => CODE_MODULES.has(m)) && args.some((a) => /^(?:-\w*c|--c)/.test(a)));
}

/** `onScript`: gets the words from the script on, and the letters of the options before it. */
function scan(words: string[], spec: Letters, family?: Family, onModule?: (words: string[]) => void, onScript?: (words: string[], letters: string) => void): boolean {
  let letters = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (isUnsure(w) || (family === undefined && isDataUrl(w))) return true;
    // `-` is a script on stdin.
    if (w === "--" || w === "-" || !w.startsWith("-")) {
      onScript?.(words.slice(w === "--" ? i + 1 : i), letters);
      return false;
    }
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
    cluster: for (let j = 1; j < w.length; j++) {
      const c = w[j]!;
      const rest = w.slice(j + 1);
      if (spec.code.includes(c)) return true;
      letters += c;
      if (family === "python" && c === "m") {
        const module = [rest, ...words.slice(i + 1)].filter(Boolean);
        onModule?.(module);
        return moduleRunsCode(module);
      }
      if (family === "perl" && loadsCode(c, rest)) return true;
      if (family === "ruby" && c === "K") {
        j++;
        continue;
      }
      if (spec.value?.includes(c)) {
        if (rest === "") takeNext();
        break cluster;
      }
      if (spec.rest?.includes(c) || (/[dW]/.test(c) && /^t?[:=]/.test(rest))) break cluster;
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
