// Wrapper commands (`timeout 5 rm -rf /c`, `env FOO=1 npm test`, `sudo -u root …`): programs that only start the command
// written after them. The Risk Engine and the permission rules judge that command inside, never the wrapper (T-239, T-240).
// Pure: no policy, no file access. `unwrapWrapper` works on tokens the parser already split (quotes removed).
// A wrapper whose syntax cannot be read for sure (`strace`, `wsl`, `chroot`, `Start-Process`) is `unparsed`: the command inside
// can raise the verdict (a hard block stays one) but never lower it below asking.
import { programName } from "./command.js";

interface WrapperSpec {
  /** Short options that take a value (`-n 10`, glued `-n10`, last of a cluster `-fo out`). */
  short?: string[];
  /** Short options whose value can only be glued (`watch -dpermanent`, `xargs -e`): the rest of the word. */
  gluedOnly?: string[];
  /** Long options that take a value (`--signal KILL`; `--signal=KILL` is one token and needs no entry). */
  long?: string[];
  /** Options without a value; only needed with `strict`. */
  flags?: string[];
  /** An option not listed above means this is no wrapper form (`wsl --unregister x`, `busybox --list`). */
  strict?: boolean;
  /** Options after which no command follows (`ionice -p 12`, `taskset -p 3 12`). */
  noCommand?: string[];
  /** Words between the options and the command (`taskset <mask>`, `flock <lockfile>`, `chroot <newroot>`). */
  positional?: number;
  /** Those words are paths the wrapper reads or writes. */
  positionalPath?: "read" | "write";
  /** The rest is one shell command line, its words joined with spaces (`watch`, `wsl` hand it to `sh -c`). */
  joins?: boolean;
  /** Options that run the rest as plain words instead of a joined line (`watch -x`, `wsl -e`). */
  exec?: string[];
  /** An `exec` option also ends the options (`wsl -e <command…>`). */
  execStops?: boolean;
  /** Options that change the folder the command runs in: its paths mean something else, so at least ask. */
  chdir?: string[];
  /** Options whose `NAME=VALUE` value sets the command's environment (`strace -E LD_PRELOAD=…`). */
  assignOpts?: string[];
  /** Runs the command as root: the verdict gets `SYSTEM_CHANGE`. */
  elevates?: boolean;
  /** `NAME=VALUE` words may sit between the options and the command (`env A=1 cmd`, `sudo A=1 cmd`). */
  assigns?: boolean;
  /** The command's real arguments come from somewhere the parser cannot see (stdin, a split string, another root). */
  unparsed?: boolean;
  /** Options whose value is a file the wrapper writes. */
  writes?: string[];
}

/** Wrappers by program name (lowercase, no folder, no `.exe`). `start`, `start-process`, `saps` are read by `peelStart`. */
const WRAPPERS: Record<string, WrapperSpec> = {
  // `flags` lists the options without a value: an option in no list may take one, so the wrapper is then `unparsed` (T-240).
  sudo: {
    short: ["-u", "-g", "-h", "-p", "-r", "-t", "-C", "-D", "-T", "-U", "-R"],
    long: ["--user", "--group", "--host", "--prompt", "--role", "--type", "--chdir", "--close-from", "--command-timeout", "--other-user", "--chroot"],
    flags: ["-A", "-B", "-b", "-E", "-e", "-H", "-i", "-K", "-k", "-l", "-N", "-n", "-P", "-S", "-s", "-V", "-v", "--askpass", "--bell", "--background", "--preserve-env", "--edit", "--set-home", "--login", "--remove-timestamp", "--reset-timestamp", "--list", "--no-update", "--non-interactive", "--preserve-groups", "--stdin", "--shell"],
    chdir: ["-D", "--chdir", "-R", "--chroot"],
    elevates: true,
    assigns: true,
  },
  doas: { short: ["-u", "-C"], flags: ["-n", "-s", "-L"], elevates: true },
  nohup: {},
  setsid: { flags: ["-c", "-f", "-w", "--ctty", "--fork", "--wait"] },
  winpty: {},
  time: { short: ["-f", "-o"], long: ["--format", "--output"], flags: ["-p", "-a", "-v", "-q", "--portability", "--append", "--verbose", "--quiet"], writes: ["-o", "--output"] },
  nice: { short: ["-n"], long: ["--adjustment"] },
  timeout: { short: ["-s", "-k"], long: ["--signal", "--kill-after"], flags: ["-v", "-f", "-p", "--foreground", "--preserve-status", "--verbose"] },
  env: {
    short: ["-u", "-C"],
    long: ["--unset", "--chdir"],
    flags: ["-i", "-0", "-v", "--ignore-environment", "--null", "--debug", "--ignore-signal", "--default-signal", "--block-signal", "--list-signal-handling"],
    chdir: ["-C", "--chdir"],
    assigns: true,
  },
  command: { flags: ["-p"] },
  exec: { short: ["-a"], flags: ["-c", "-l"] },
  stdbuf: { short: ["-i", "-o", "-e"], long: ["--input", "--output", "--error"] },
  xargs: {
    short: ["-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s"],
    gluedOnly: ["-e", "-l"],
    long: ["--arg-file", "--delimiter", "--eof", "--max-args", "--max-lines", "--max-chars", "--max-procs", "--process-slot-var"],
    flags: ["-0", "-p", "-r", "-t", "-x", "-o", "--null", "--interactive", "--no-run-if-empty", "--verbose", "--exit", "--open-tty", "--show-limits"],
    unparsed: true,
  },
  // procps-ng: `watch` runs `sh -c "<words joined>"` unless `-x`.
  watch: {
    short: ["-n", "-q", "-s"],
    gluedOnly: ["-d"],
    long: ["--interval", "--equexit", "--shotsdir"],
    flags: ["-b", "-c", "-C", "-e", "-g", "-p", "-r", "-t", "-w", "--beep", "--color", "--no-color", "--differences", "--errexit", "--chgexit", "--precise", "--no-rerun", "--no-title", "--no-wrap"],
    writes: ["-s", "--shotsdir"],
    exec: ["-x", "--exec"],
    joins: true,
  },
  // util-linux: `flock [opts] <lockfile> <command…>` or `… <lockfile> -c "<line>"`; `flock <fd>` runs nothing. The lock file is created.
  flock: {
    short: ["-w", "-E"],
    long: ["--wait", "--timeout", "--conflict-exit-code"],
    flags: ["-s", "-x", "-e", "-n", "-o", "-F", "-u", "--shared", "--exclusive", "--nonblock", "--nb", "--close", "--no-fork", "--unlock", "--verbose", "--fcntl"],
    strict: true,
    positional: 1,
    positionalPath: "write",
  },
  // util-linux: `ionice [-c class] [-n level] [-t] <command…>`; `-p/-P/-u` name running processes instead.
  ionice: { short: ["-c", "-n"], long: ["--class", "--classdata"], flags: ["-t", "--ignore"], strict: true, noCommand: ["-p", "-P", "-u", "--pid", "--pgid", "--uid"] },
  // util-linux: `taskset [-a] [-c] <mask> <command…>`; `-p` changes a running process.
  taskset: { flags: ["-a", "-c", "--all-tasks", "--cpu-list"], strict: true, noCommand: ["-p", "--pid"], positional: 1 },
  // GNU coreutils: `chroot [opts] <newroot> <command…>`; the command's paths are inside the new root.
  chroot: { long: ["--userspec", "--groups"], flags: ["--skip-chdir"], strict: true, positional: 1, positionalPath: "read", unparsed: true },
  // strace 6.x getopt: `+a:Ab:cCdDe:E:fFhiI:kno:O:p:P:qrs:S:tTu:U:vVwxX:yzZ`. Many long options: what is not listed would shift the command.
  strace: {
    short: ["-a", "-b", "-e", "-E", "-I", "-o", "-O", "-p", "-P", "-s", "-S", "-u", "-U", "-X"],
    long: [
      "--columns", "--detach-on", "--trace", "--trace-fds", "--signal", "--status", "--abbrev", "--verbose", "--raw", "--read", "--write",
      "--fault", "--inject", "--kvm", "--env", "--interruptible", "--output", "--summary-syscall-overhead", "--attach", "--trace-path",
      "--string-limit", "--summary-sort-by", "--sort", "--user", "--summary-columns", "--const-print-style", "--decode-pids", "--argv0",
    ],
    flags: ["-A", "-c", "-C", "-d", "-D", "-f", "-F", "-h", "-i", "-k", "-n", "-q", "-r", "-t", "-T", "-v", "-V", "-w", "-x", "-y", "-z", "-Z", "--follow-forks", "--output-separately", "--summary-only", "--summary", "--summary-wall-clock", "--seccomp-bpf", "--daemonize", "--no-abbrev", "--successful-only", "--failed-only", "--syscall-number", "--instruction-pointer"],
    writes: ["-o", "--output"],
    assignOpts: ["-E", "--env"],
    unparsed: true,
  },
  // `busybox <applet> <args…>`; `busybox --list`, `--install` run no applet.
  busybox: { strict: true },
  // wsl.exe: `wsl [opts] <line>` hands the line to the distro's shell; `-e` runs words without it. Other options manage distros.
  wsl: {
    short: ["-d", "-u"],
    long: ["--distribution", "--user", "--cd", "--distribution-id", "--shell-type"],
    flags: ["--system"],
    strict: true,
    exec: ["-e", "--exec"],
    execStops: true,
    joins: true,
    chdir: ["--cd"],
    unparsed: true,
  },
  start: {},
  "start-process": {},
  saps: {},
};

/** A seconds / minutes / hours / days duration, as `timeout` takes it (`5`, `1.5`, `10m`). Windows `timeout /t 5` is no wrapper. */
const DURATION = /^\d+(?:\.\d+)?[smhd]?$/;
/** `NAME=VALUE`. */
export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

export interface Unwrapped {
  /** The command inside (program first), after every wrapper layer. */
  inner: string[];
  /** The tokens of each layer, outermost first; the last one equals `inner`. */
  layers: string[][];
  /** The wrappers as typed (`/usr/bin/env`, `timeout`): a path among them is checked like a program path. */
  names: string[];
  /** `NAME=VALUE` words skipped between a wrapper and its command. */
  assigns: string[];
  /** Values of the wrappers' options (`env -C <dir>`, `time -o <file>`), with whether the wrapper writes them. */
  optionValues: Array<{ value: string; write: boolean }>;
  /** Some wrapper (`sudo`, `doas`, `Start-Process -Verb RunAs`) elevates. */
  elevates: boolean;
  /** The command's real arguments are unknown (`xargs`, `env -S`, `env -C`, `strace`, `wsl`…): at least ask. */
  unparsed: boolean;
  /** A command line given as one string (`env -S "rm -rf /c"`, `watch rm -rf /c`): judge it as a whole command. */
  split?: string;
  /** `xargs -I %` placeholders: a token holding one stands for stdin, not for a path. */
  placeholders: string[];
}

const isWrapperName = (tok: string) => Object.hasOwn(WRAPPERS, programName(tok));

/** `tok` names a wrapper command (`timeout`, `/usr/bin/env`, `sudo.exe`). */
export function isWrapper(tok: string): boolean {
  return isWrapperName(tok);
}

interface Layer {
  rest: string[];
  assigns: string[];
  optionValues: Array<{ value: string; write: boolean }>;
  unparsed: boolean;
  elevates?: boolean;
  split?: string;
  placeholders: string[];
}

/** Long options a wrapper reads by hand rather than through its spec. */
const SPECIAL_LONG: Record<string, string[]> = { env: ["--split-string"], xargs: ["--replace", "--replace-str"] };

/** The long option `given` stands for: itself, or the one name it is a unique prefix of. `null` when unknown or ambiguous. */
function resolveLong(name: string, spec: WrapperSpec, given: string): string | null {
  const names = [...(spec.long ?? []), ...(spec.flags ?? []), ...(spec.exec ?? []), ...(spec.noCommand ?? []), ...(SPECIAL_LONG[name] ?? [])].filter((n) => n.startsWith("--"));
  if (names.includes(given)) return given;
  const hits = names.filter((n) => n.startsWith(given));
  return hits.length === 1 ? hits[0]! : null;
}

/** A split word back in quotes when it needs them: `env -S sh -c "rm x"` hands `rm x` on as one word. */
export const requote = (w: string) => (/^[^\s'"`$&|;<>(){}\\]+$/.test(w) ? w : !w.includes("'") ? `'${w}'` : !w.includes('"') ? `"${w}"` : w);

const newLayer = (unparsed: boolean): Layer => ({ rest: [], assigns: [], optionValues: [], unparsed, placeholders: [] });

/** One wrapper: skip its options, duration, positional words and assignments. `null` when no command follows or the form is not a wrapper's (`command -v`, `timeout /t 5`). */
function peel(name: string, spec: WrapperSpec, toks: string[]): Layer | null {
  if (name === "start" || name === "start-process" || name === "saps") return peelStart(name, toks);
  const seen: Seen = {};
  const main = peelOne(name, spec, toks, seen);
  const layers = [main];
  const strings = [seen.string];
  const skip = seen.valueSkip;
  if (skip !== undefined && skip < toks.length) {
    // `env -P /bin rm -rf /c` (BSD): an option this table does not know may take the next word. Judge that reading too.
    const alt: Seen = {};
    layers.push(peelOne(name, spec, toks.filter((_, k) => k !== skip), alt));
    strings.push(alt.string);
  } else if (seen.string === undefined || seen.string === main?.split) return main;
  const read = layers.filter((l): l is Layer => l !== null);
  const lines = [...new Set([...read.map((l) => l.split ?? l.rest.join(" ").trim()), ...strings])].filter(Boolean);
  if (lines.length === 0) return null;
  const out = newLayer(true);
  out.split = lines.join("\n");
  for (const l of read) {
    out.assigns.push(...l.assigns);
    out.optionValues.push(...l.optionValues);
    out.placeholders.push(...l.placeholders);
  }
  return out;
}

/** What `peelOne` noticed on the way that allows another reading of the same words. */
interface Seen {
  /** Index of the word after an option the table does not know: it may be that option's value. */
  valueSkip?: number;
  /** `env -S rm -rf /c`: the string with every word after it as its command, since `env` reads no option of its own after the string's first word. */
  string?: string;
}

function peelOne(name: string, spec: WrapperSpec, toks: string[], seen: Seen): Layer | null {
  const out = newLayer(spec.unparsed === true);
  const take = (opt: string, value: string) => {
    if (spec.assignOpts?.includes(opt) && ASSIGNMENT.test(value)) out.assigns.push(value);
    else out.optionValues.push({ value, write: spec.writes?.includes(opt) === true });
    if (spec.chdir?.includes(opt)) out.unparsed = true;
  };
  const known = (opt: string) => spec.flags?.includes(opt) === true;
  let splitValue: string | undefined;
  let exec = false;
  let i = 1;
  options: for (; i < toks.length; i++) {
    const t = toks[i]!;
    if (t === "--") {
      i++;
      break;
    }
    if (!t.startsWith("-") || t === "-") break;
    // `nice -5 cmd`: the old form of `nice -n 5`.
    if (name === "nice" && /^-\d+$/.test(t)) continue;
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      // getopt_long takes any unique prefix (`env --u X` is `--unset X`): resolve it, or the value would be read as the command.
      const opt = resolveLong(name, spec, eq === -1 ? t : t.slice(0, eq));
      if (opt === null) {
        // Unknown or ambiguous: whether it takes a value is unknown, so the command may be misread. At least ask.
        if (spec.strict) return null;
        out.unparsed = true;
        if (eq !== -1) take(t.slice(0, eq), t.slice(eq + 1));
        else seen.valueSkip ??= i + 1;
        continue;
      }
      if (spec.noCommand?.includes(opt)) return null;
      if (opt === "--split-string") {
        splitValue = eq === -1 ? toks[++i] ?? "" : t.slice(eq + 1);
        seen.string ??= [splitValue, ...toks.slice(i + 1).map(requote)].join(" ").trim();
      } else if (opt === "--replace" || opt === "--replace-str") {
        out.placeholders.push(eq === -1 ? "{}" : t.slice(eq + 1));
      } else if (spec.exec?.includes(opt)) {
        exec = true;
        if (spec.execStops) {
          i++;
          break;
        }
      } else if (spec.long?.includes(opt)) take(opt, eq === -1 ? toks[++i] ?? "" : t.slice(eq + 1));
      else if (eq !== -1) take(opt, t.slice(eq + 1));
      continue;
    }
    // A short-option cluster, read as getopt does: `-fo out` is `-f` then `-o out`; a value ends the cluster.
    for (let j = 1; j < t.length; j++) {
      const opt = `-${t[j]}`;
      const glued = t.slice(j + 1);
      const value = () => (glued !== "" ? glued : toks[++i] ?? "");
      if (name === "command" && (opt === "-v" || opt === "-V")) return null;
      if (spec.noCommand?.includes(opt)) return null;
      if (name === "env" && opt === "-S") {
        splitValue = value();
        seen.string ??= [splitValue, ...toks.slice(i + 1).map(requote)].join(" ").trim();
        break;
      }
      if (name === "xargs" && (opt === "-i" || opt === "-I")) {
        // `-i` alone is `{}`, `-iX` / `-I X` / `-IX` name the placeholder.
        out.placeholders.push(opt === "-i" ? glued || "{}" : value());
        break;
      }
      if (spec.short?.includes(opt)) {
        take(opt, value());
        break;
      }
      if (spec.gluedOnly?.includes(opt)) break;
      if (spec.exec?.includes(opt)) {
        exec = true;
        if (spec.execStops) {
          i++;
          break options;
        }
        continue;
      }
      if (known(opt)) continue;
      // An option this table does not know may take a value (BSD `env -P <path>`): the command may be misread. At least ask.
      if (spec.strict) return null;
      out.unparsed = true;
      if (glued === "") seen.valueSkip ??= i + 1;
    }
  }
  // `wsl ~ <line>`: start in the Linux home folder.
  if (name === "wsl" && toks[i] === "~") i++;
  if (name === "timeout") {
    const d = toks[i];
    if (d === undefined || !DURATION.test(d)) return null;
    i++;
  }
  const npos = spec.positional ?? 0;
  if (npos > 0) {
    if (toks.length - i < npos) return null;
    for (const p of toks.slice(i, i + npos)) if (spec.positionalPath) out.optionValues.push({ value: p, write: spec.positionalPath === "write" });
    i += npos;
  }
  if (spec.assigns) while (i < toks.length && ASSIGNMENT.test(toks[i]!)) out.assigns.push(toks[i++]!);
  // `flock <lockfile> -c "<line>"`: the line runs in `sh -c`.
  if (name === "flock" && (toks[i] === "-c" || toks[i] === "--command")) {
    splitValue = toks[i + 1] ?? "";
    i += 2;
  }
  out.rest = toks.slice(i);
  if (splitValue !== undefined) {
    // `env -S "rm -rf /c" x`: the string is the command, the rest its extra arguments. `env` splits it its own way: at least ask.
    out.split = [splitValue, ...out.rest].join(" ").trim();
    out.rest = [];
    if (name === "env") out.unparsed = true;
    return out.split ? out : null;
  }
  if (spec.joins && !exec) {
    out.split = out.rest.join(" ").trim();
    out.rest = [];
    return out.split ? out : null;
  }
  return out.rest.length > 0 ? out : null;
}

/** `Start-Process` parameters (lowercase), common parameters included: what each takes. A name may be shortened to a unique prefix, as PowerShell allows. */
const START_PROCESS_PARAMS: Record<string, "file" | "args" | "read" | "write" | "verb" | "value" | "switch"> = {
  filepath: "file",
  path: "file",
  pspath: "file",
  argumentlist: "args",
  args: "args",
  workingdirectory: "read",
  redirectstandardinput: "read",
  rsi: "read",
  redirectstandardoutput: "write",
  rso: "write",
  redirectstandarderror: "write",
  rse: "write",
  verb: "verb",
  credential: "value",
  runas: "value",
  windowstyle: "value",
  environment: "value",
  wait: "switch",
  nonewwindow: "switch",
  nnw: "switch",
  passthru: "switch",
  loaduserprofile: "switch",
  lup: "switch",
  usenewenvironment: "switch",
  erroraction: "value",
  ea: "value",
  warningaction: "value",
  wa: "value",
  informationaction: "value",
  infa: "value",
  errorvariable: "value",
  ev: "value",
  warningvariable: "value",
  wv: "value",
  informationvariable: "value",
  iv: "value",
  outvariable: "value",
  ov: "value",
  outbuffer: "value",
  ob: "value",
  pipelinevariable: "value",
  progressaction: "value",
  proga: "value",
  pv: "value",
  verbose: "switch",
  vb: "switch",
  debug: "switch",
  db: "switch",
  whatif: "switch",
  wi: "switch",
  confirm: "switch",
  cf: "switch",
};

function startProcessParam(tok: string): { kind: (typeof START_PROCESS_PARAMS)[string]; value?: string } | null {
  if (!/^-[A-Za-z]/.test(tok)) return null;
  const colon = tok.indexOf(":");
  const given = (colon === -1 ? tok.slice(1) : tok.slice(1, colon)).toLowerCase();
  const exact = START_PROCESS_PARAMS[given];
  const names = Object.keys(START_PROCESS_PARAMS).filter((n) => n.startsWith(given));
  const kind = exact ?? (names.length > 0 && names.every((n) => START_PROCESS_PARAMS[n] === START_PROCESS_PARAMS[names[0]!]) ? START_PROCESS_PARAMS[names[0]!] : undefined);
  if (!kind) return null;
  return colon === -1 ? { kind } : { kind, value: tok.slice(colon + 1) };
}

/**
 * PowerShell `Start-Process` / `saps`, and `start`, which is both cmd's builtin and PowerShell's alias of `Start-Process`. Neither
 * reading is sure (array or string arguments; a window title whose quotes are gone), so every reading is judged as a command line
 * and the layer is `unparsed`: it can raise the verdict, never lower it below asking.
 */
function peelStart(name: string, toks: string[]): Layer | null {
  // A parameter this table does not know (`-ProgressAction Continue`) may take a value: read it both ways.
  const ps = [peelStartProcess(toks, false), peelStartProcess(toks, true)].filter((l): l is Layer => l !== null);
  const cmd = name === "start" ? cmdStartReadings(toks) : { lines: [], optionValues: [] };
  const lines = [...new Set([...ps.flatMap((l) => (l.split ? [l.split] : [])), ...cmd.lines])];
  if (lines.length === 0) return null;
  const out = newLayer(true);
  // One line per reading: the parser splits them into separate commands, each judged on its own.
  out.split = lines.join("\n");
  out.optionValues = [...(ps[0]?.optionValues ?? []), ...cmd.optionValues];
  out.elevates = ps.some((l) => l.elevates === true);
  return out;
}

/** cmd `start` switches without a value (`/node <n>`, `/affinity <hex>`, `/d <dir>` take one). */
const CMD_START_SWITCHES = new Set(["b", "i", "min", "max", "wait", "separate", "shared", "low", "normal", "high", "realtime", "abovenormal", "belownormal", "elevate"]);

/**
 * cmd `start ["title"] [/b /wait /min … /d <dir>] <program> <args…>`: the rest of the line goes to the program as it is, so it is
 * joined into one command line (`start cmd "/c rd /s /q C:\x"`). The title is the first quoted word; quotes are gone, so only an
 * empty word or one with a space is surely one. Any other first word may be the title or the program: both readings are returned.
 */
function cmdStartReadings(toks: string[]): { lines: string[]; optionValues: Array<{ value: string; write: boolean }> } {
  const optionValues: Array<{ value: string; write: boolean }> = [];
  const lines: string[] = [];
  for (const skipFirst of [false, true]) {
    let title = false;
    let i = 1;
    for (; i < toks.length; i++) {
      const t = toks[i]!;
      if (/^\/[A-Za-z]/.test(t)) {
        const s = t.slice(1).toLowerCase();
        if (s === "node" || s === "affinity") i++;
        else if (s === "d" || (s.startsWith("d") && !CMD_START_SWITCHES.has(s))) {
          // `/d <dir>` or glued `/dC:\x`: the program runs in another folder.
          const dir = s === "d" ? toks[++i] ?? "" : t.slice(2);
          if (!skipFirst) optionValues.push({ value: dir, write: false });
        }
        continue;
      }
      if (!title && (t === "" || /\s/.test(t) || skipFirst)) {
        title = true;
        continue;
      }
      break;
    }
    const line = toks.slice(i).join(" ").trim();
    if (line && !lines.includes(line)) lines.push(line);
  }
  return { lines, optionValues };
}

function peelStartProcess(toks: string[], unknownTakesValue: boolean): Layer | null {
  const out = newLayer(true);
  let file: string | undefined;
  // Arguments in the order written; `positional` marks the words that may be the file.
  const words: Array<{ text: string; positional: boolean }> = [];
  for (let i = 1; i < toks.length; i++) {
    const t = toks[i]!;
    const p = startProcessParam(t);
    if (!p) {
      // `start /b rm -rf /c -Wait`: a cmd switch before the program is no program.
      if (file === undefined && words.length === 0 && /^\/[A-Za-z]+$/.test(t)) continue;
      if (unknownTakesValue && /^-[A-Za-z]/.test(t) && !t.includes(":") && !/\s/.test(t)) {
        i++;
        continue;
      }
      words.push({ text: t, positional: true });
      continue;
    }
    if (p.kind === "switch") continue;
    let value = p.value ?? toks[++i] ?? "";
    // `-ArgumentList '/c', 'rd …'`: an array goes on while a word ends in a comma.
    if (p.kind === "args") while (value.endsWith(",") && i + 1 < toks.length) value += toks[++i];
    if (p.kind === "file") file = value;
    else if (p.kind === "args") words.push({ text: value, positional: false });
    else if (p.kind === "read" || p.kind === "write") out.optionValues.push({ value, write: p.kind === "write" });
    else if (p.kind === "verb" && value.toLowerCase().startsWith("runas")) out.elevates = true;
  }
  // The policy's `start-process … runas` rule matched a bare `runas` word anywhere; keep that.
  if (toks.slice(1).some((t) => t.toLowerCase() === "runas")) out.elevates = true;
  // `Start-Process '-rf /c' -FilePath rm`: with the file named, the positional words are its arguments.
  if (file === undefined) {
    const k = words.findIndex((w) => w.positional);
    if (k !== -1) file = words.splice(k, 1)[0]!.text;
  }
  if (file === undefined || file === "") return null;
  // `-ArgumentList '-rf','/c'`: the array's commas and the string's spaces both separate arguments.
  const pieces = words.flatMap((w) => w.text.split(",")).filter((a) => a !== "");
  out.split = [/\s/.test(file) ? `"${file}"` : file, ...pieces].join(" ");
  return out;
}

/**
 * The command a wrapper runs: `timeout -s KILL 5 rm -rf /c` → `rm -rf /c`; layers nest (`sudo timeout 5 env A=1 rm x`).
 * `null` when `toks` does not start with a wrapper, or no command follows it (`env`, `env -i`, `command -v git`,
 * `timeout /t 5`, `ionice -p 12`, `wsl --list`): those are judged as the program they are.
 */
export function unwrapWrapper(toks: string[]): Unwrapped | null {
  let cur = toks;
  const res: Unwrapped = { inner: toks, layers: [], names: [], assigns: [], optionValues: [], elevates: false, unparsed: false, placeholders: [] };
  for (;;) {
    const first = cur[0];
    if (first === undefined) break;
    const name = programName(first);
    const spec = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name]! : undefined;
    if (!spec) break;
    const layer = peel(name, spec, cur);
    if (!layer) break;
    res.names.push(first);
    res.assigns.push(...layer.assigns);
    res.optionValues.push(...layer.optionValues);
    res.placeholders.push(...layer.placeholders);
    if (spec.elevates || layer.elevates) res.elevates = true;
    if (layer.unparsed) res.unparsed = true;
    if (layer.split !== undefined) {
      res.split = layer.split;
      cur = [];
      break;
    }
    cur = layer.rest;
    res.layers.push(cur);
  }
  if (res.names.length === 0) return null;
  res.inner = cur;
  return res;
}
