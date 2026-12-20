// Wrapper commands (`timeout 5 rm -rf /c`, `env FOO=1 npm test`, `sudo -u root …`): programs that only start the command
// written after them. The Risk Engine and the permission rules judge that command inside, never the wrapper (T-239).
// Pure: no policy, no file access. `unwrapWrapper` works on tokens the parser already split (quotes removed).
import { programName } from "./command.js";

interface WrapperSpec {
  /** Short options that take a value (`-n 10`, glued `-n10`). */
  short?: string[];
  /** Long options that take a value (`--signal KILL`; `--signal=KILL` is one token and needs no entry). */
  long?: string[];
  /** Runs the command as root: the verdict gets `SYSTEM_CHANGE`. */
  elevates?: boolean;
  /** `NAME=VALUE` words may sit between the options and the command (`env A=1 cmd`, `sudo A=1 cmd`). */
  assigns?: boolean;
  /** The command's real arguments come from somewhere the parser cannot see (stdin, a split string). */
  unparsed?: boolean;
  /** Options whose value is a file the wrapper writes. */
  writes?: string[];
}

/** Wrappers by program name (lowercase, no folder, no `.exe`). */
const WRAPPERS: Record<string, WrapperSpec> = {
  sudo: { short: ["-u", "-g", "-h", "-p", "-r", "-t", "-C", "-D", "-T", "-U"], long: ["--user", "--group", "--host", "--prompt", "--role", "--type", "--chdir"], elevates: true, assigns: true },
  doas: { short: ["-u", "-C"], elevates: true },
  nohup: {},
  setsid: {},
  winpty: {},
  time: { short: ["-f", "-o"], long: ["--format", "--output"], writes: ["-o", "--output"] },
  nice: { short: ["-n"], long: ["--adjustment"] },
  timeout: { short: ["-s", "-k"], long: ["--signal", "--kill-after"] },
  env: { short: ["-u", "-C"], long: ["--unset", "--chdir"], assigns: true },
  command: {},
  exec: { short: ["-a"] },
  stdbuf: { short: ["-i", "-o", "-e"], long: ["--input", "--output", "--error"] },
  xargs: {
    short: ["-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s"],
    long: ["--arg-file", "--delimiter", "--eof", "--max-args", "--max-lines", "--max-chars", "--max-procs", "--process-slot-var"],
    unparsed: true,
  },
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
  /** Some wrapper (`sudo`, `doas`) elevates. */
  elevates: boolean;
  /** The command's real arguments are unknown (`xargs`, `env -S`, `env -C`): at least ask. */
  unparsed: boolean;
  /** A command line given as one string (`env -S "rm -rf /c"`): judge it as a whole command. */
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
  split?: string;
  placeholders: string[];
}

/** One wrapper: skip its options, duration and assignments. `null` when no command follows or the form is not a wrapper's (`command -v`, `timeout /t 5`). */
function peel(name: string, spec: WrapperSpec, toks: string[]): Layer | null {
  const out: Layer = { rest: [], assigns: [], optionValues: [], unparsed: spec.unparsed === true, placeholders: [] };
  const take = (opt: string, value: string) => {
    out.optionValues.push({ value, write: spec.writes?.includes(opt) === true });
  };
  let splitValue: string | undefined;
  let i = 1;
  for (; i < toks.length; i++) {
    const t = toks[i]!;
    if (t === "--") {
      i++;
      break;
    }
    if (!t.startsWith("-") || t === "-") break;
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      const opt = eq === -1 ? t : t.slice(0, eq);
      if (name === "env" && opt === "--split-string") {
        splitValue = eq === -1 ? toks[++i] ?? "" : t.slice(eq + 1);
      } else if (name === "xargs" && (opt === "--replace" || opt === "--replace-str")) {
        out.placeholders.push(eq === -1 ? "{}" : t.slice(eq + 1));
      } else if (eq !== -1) take(opt, t.slice(eq + 1));
      else if (spec.long?.includes(t)) take(t, toks[++i] ?? "");
      continue;
    }
    if (name === "command" && (t === "-v" || t === "-V")) return null;
    const flag = t.slice(0, 2);
    if (name === "env" && flag === "-S") {
      splitValue = t.length > 2 ? t.slice(2) : toks[++i] ?? "";
    } else if (name === "env" && flag === "-C") {
      take(flag, t.length > 2 ? t.slice(2) : toks[++i] ?? "");
      out.unparsed = true;
    } else if (name === "xargs" && (flag === "-i" || flag === "-I")) {
      // `-i` alone is `{}`, `-iX` / `-I X` / `-IX` name the placeholder.
      if (flag === "-i") out.placeholders.push(t.length > 2 ? t.slice(2) : "{}");
      else out.placeholders.push(t.length > 2 ? t.slice(2) : toks[++i] ?? "");
    } else if (spec.short?.includes(flag)) {
      take(flag, t.length > 2 ? t.slice(2) : toks[++i] ?? "");
    }
  }
  if (name === "timeout") {
    const d = toks[i];
    if (d === undefined || !DURATION.test(d)) return null;
    i++;
  }
  if (spec.assigns) while (i < toks.length && ASSIGNMENT.test(toks[i]!)) out.assigns.push(toks[i++]!);
  out.rest = toks.slice(i);
  if (splitValue !== undefined) {
    // `env -S "rm -rf /c" x`: the string is the command, the rest its extra arguments.
    out.split = [splitValue, ...out.rest].join(" ").trim();
    out.rest = [];
    out.unparsed = true;
    return out.split ? out : null;
  }
  return out.rest.length > 0 ? out : null;
}

/**
 * The command a wrapper runs: `timeout -s KILL 5 rm -rf /c` → `rm -rf /c`; layers nest (`sudo timeout 5 env A=1 rm x`).
 * `null` when `toks` does not start with a wrapper, or no command follows it (`env`, `env -i`, `command -v git`,
 * `timeout /t 5`): those are judged as the program they are.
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
    if (spec.elevates) res.elevates = true;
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
