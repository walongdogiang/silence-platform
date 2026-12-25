// Shell wrappers the CLIs put around a command (`powershell.exe -Command '…'`, `bash -lc '…'`,
// `cmd /c …`): the Risk Engine and the permission rules judge the command inside (T-103.9), so an
// adapter sends the command line as the CLI gave it and nothing depends on the adapter unwrapping.
import { parse, programName } from "./command.js";
import { expandBraces } from "./globs.js";
import { policy } from "./policy.js";
import { programWords } from "./reads.js";
import { isWrapper } from "./wrappers.js";

const PS = /^(?:.*[\\/])?(?:powershell|pwsh)(?:\.exe)?$/i;
const POSIX_SH = /^(?:.*\/)?(?:bash|sh|zsh|ash|dash)$/;
/** Shells whose inner command is judged on top of the whole line, never instead of it (`raisedInner`, T-256). */
const RAISE_ONLY = /^(?:.*\/)?(?:ash|dash)$/;
const CMD = /^(?:.*[\\/])?cmd(?:\.exe)?$/i;
/** `/c <line>` among the words after `cmd`: `/k` and `/r` run a line too, other switches may stand before it or against it, Git Bash doubles the slash. Of several, the last one counts (T-285). */
const CMD_RUN = /^\s*(?:\/{1,2}[a-z?](?::[^\s/]*)?\s*)*\/{1,2}([ckr])\s*(\S.*)$/is;
/** PowerShell switches that only change the host, not what runs. */
const PS_HOST_FLAGS = new Set(["-noprofile", "-nologo", "-noninteractive", "-nop", "-noni"]);

/** Split a command line on spaces outside quotes; quotes stay on the token. Only the first `max` words. */
function tokens(cmd: string, max = Infinity): Array<{ text: string; start: number }> {
  const out: Array<{ text: string; start: number }> = [];
  let i = 0;
  while (i < cmd.length && out.length < max) {
    while (i < cmd.length && /\s/.test(cmd[i]!)) i++;
    if (i >= cmd.length) break;
    const start = i;
    let q: string | null = null;
    while (i < cmd.length && (q || !/\s/.test(cmd[i]!))) {
      const c = cmd[i]!;
      if (q) {
        if (c === q) q = null;
      } else if (c === "'" || c === '"') q = c;
      i++;
    }
    out.push({ text: cmd.slice(start, i), start });
  }
  return out;
}

/** Remove one pair of surrounding quotes (PowerShell `''` and POSIX `'\''` escapes undone). */
function unquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t[0] === "'" && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'").replace(/'\\''/g, "'");
  if (t.length >= 2 && t[0] === '"' && t.endsWith('"')) return t.slice(1, -1).replace(/\\"/g, '"');
  return t;
}

/**
 * `s` is one word up to its end as a POSIX shell reads it: no space or separator outside its quotes. `'a "it'\\''s"'; rm 'b'` starts
 * and ends with a quote but is two commands (T-285).
 */
function isOneWord(s: string): boolean {
  let q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\" && q !== "'") i++;
    else if (q) q = c === q ? "" : q;
    else if (c === "'" || c === '"') q = c;
    else if (/[\s;&|<>()]/.test(c)) return false;
  }
  return true;
}

/** The shell and the command line it runs; `null` when `command` is no shell wrapper this file reads. `whole`: nothing but that line runs. `typed`: the line with its quotes. */
function readWrapper(command: string): { exe: string; inner: string; whole: boolean; typed: string } | null {
  const exe = unquote(tokens(command, 1)[0]?.text ?? "");
  if (!PS.test(exe) && !POSIX_SH.test(exe) && !CMD.test(exe)) return null;
  const t = tokens(command);
  if (t.length < 3) return null;
  let i = 1;
  if (PS.test(exe)) {
    while (i < t.length && PS_HOST_FLAGS.has(t[i]!.text.toLowerCase())) i++;
    const flag = t[i]?.text.toLowerCase();
    if (flag !== "-command" && flag !== "-c") return null;
  } else if (POSIX_SH.test(exe)) {
    const flag = t[i]?.text;
    if (flag !== "-c" && flag !== "-lc") return null;
  } else if (CMD.test(exe)) {
    if (t[i]?.text.toLowerCase() !== "/c") return null;
  } else return null;
  const rest = t[i + 1];
  if (!rest) return null;
  const inner = command.slice(rest.start);
  // `-Command 'a' 'b'` would join arguments: only one (quoted) argument is unwrapped.
  if (t.length > i + 2 && /^['"]/.test(rest.text)) return null;
  const out = unquote(inner);
  return out ? { exe, inner: out, whole: !/^['"]/.test(rest.text) || isOneWord(inner.trim()), typed: inner.trim() } : null;
}

/**
 * The command a shell wrapper runs: `powershell.exe -NoProfile -Command '<inner>'`, `bash -lc '<inner>'`,
 * `cmd /c <inner>` → `<inner>`. Anything else (other switches, `-EncodedCommand`, no wrapper) comes back
 * unchanged, so the Risk Engine judges the whole line. So does `ash -c` / `dash -c`: see `raisedInner`.
 */
export function unwrapShell(command: string): string {
  const r = readWrapper(command);
  return r?.whole && !RAISE_ONLY.test(r.exe) ? r.inner : command;
}

/** What the shell that a command starts with is, and what the shell around it may do to its line (T-341). */
export interface Around {
  exe: string;
  /** Which way that shell reads its line; undefined for cmd.exe. */
  reads: "powershell" | "posix" | undefined;
  /** The line as it arrives when the shell around it takes quotes away. */
  lines: string[];
  /** The shell around it runs a part of the line itself: `bash -c "rg '$(x)' a"`. */
  unsure: boolean;
}

/**
 * `unwrapShell` takes the line as the inner shell reads it. The shell around it reads it first: `$(…)` in double quotes runs there,
 * `powershell -Command rg 'x;y'` loses its quotes, and Windows PowerShell 5.1 takes those inside `'rg "x;y"'` away. `typed`: some
 * shell reads the whole command, false when the CLI starts it itself. Null for a command that starts no shell.
 */
export function aroundShell(command: string, posix: boolean, typed: boolean): Around | null {
  const r = readWrapper(command);
  if (!r?.whole || RAISE_ONLY.test(r.exe)) return null;
  const isPs = PS.test(r.exe);
  const out: Around = { exe: r.exe, reads: isPs ? "powershell" : POSIX_SH.test(r.exe) ? "posix" : undefined, lines: [], unsure: false };
  if (!/^['"]/.test(r.typed)) {
    if (isPs) out.lines.push(...parse(r.typed).segments.map((s) => s.tokens.join(" ")));
  } else {
    if (r.typed[0] === '"') out.unsure = /(?<![\\`])(?:\\\\)*\$\(|(?<![\\`])(?:\\\\)*`[^`]+`/.test(r.typed.slice(1));
    if (typed && !posix) {
      const words = programWords([r.inner]);
      out.lines.push(isPs ? words.join(" ") : (words[0] ?? ""));
    }
  }
  out.lines = out.lines.filter((l) => l && l !== r.inner);
  return out;
}

/**
 * The command inside `ash -c '<inner>'` / `dash -c '<inner>'`, also behind another shell (`powershell -Command 'ash -c …'`), else `null`. Judge it together with the whole line, the stricter
 * verdict wins: quotes the outer shell and this file read differently (`ash -c 'echo a\"; rm x; echo a\"'`) can hide a command
 * from this reading, so it may raise the tier but never make the line run without asking (T-256).
 */
export function raisedInner(command: string): string | null {
  const r = readWrapper(unwrapShell(command));
  return r && RAISE_ONLY.test(r.exe) ? r.inner : null;
}

/**
 * The command a shell wrapper runs, from tokens the parser already split (quotes removed): `bash -c <one word>`,
 * `cmd /c <rest of the line>`, `powershell -NoProfile -Command <one word>`. `null` for anything else.
 * Used where a shell wrapper sits behind another wrapper or in a chain (`timeout 5 bash -c "rm -rf /c"`, T-239).
 */
export function shellWrapperInner(toks: string[]): string | null {
  const exe = toks[0];
  if (exe === undefined) return null;
  let i = 1;
  if (PS.test(exe)) {
    while (i < toks.length && PS_HOST_FLAGS.has(toks[i]!.toLowerCase())) i++;
    const flag = toks[i]?.toLowerCase();
    if (flag !== "-command" && flag !== "-c") return null;
  } else if (POSIX_SH.test(exe)) {
    const flag = toks[i];
    if (flag !== "-c" && flag !== "-lc") return null;
  } else if (CMD.test(exe)) {
    return CMD_RUN.exec(toks.slice(1).join(" "))?.[2]?.trim() || null;
  } else return null;
  // `-Command 'a' 'b'` would join arguments: only a single word is taken.
  return toks.length === i + 2 && toks[i + 1] ? toks[i + 1]! : null;
}

// --- the same command as each shell reads it (T-265, T-266) ---
// These readings are judged on top of the ones above and the stricter verdict wins, so they may only raise a tier.

const POSIX_ANY = /^(?:.*[\\/])?(?:bash|sh|zsh|ash|dash)(?:\.exe)?$/i;

/** The options of a POSIX shell: `-c` and `-s` given, and the words after them. `null` when `toks` start no such shell. */
function shOptions(toks: string[]): { c: boolean; s: boolean; rest: string[] } | null {
  if (!POSIX_ANY.test(toks[0] ?? "")) return null;
  const out = { c: false, s: false };
  let i = 1;
  for (; i < toks.length; i++) {
    const t = toks[i]!;
    if (t === "--" || t === "-") {
      i++;
      break;
    }
    if (t.startsWith("--")) {
      if (t === "--rcfile" || t === "--init-file") i++;
    } else if (/^[-+]./.test(t)) {
      if (t.startsWith("-") && t.includes("c")) out.c = true;
      if (t.startsWith("-") && t.includes("s")) out.s = true;
      // Each `o` / `O` in the cluster takes the next word (`-euo pipefail`).
      i += t.match(/[oO]/g)?.length ?? 0;
    } else break;
  }
  return { ...out, rest: toks.slice(i) };
}

/**
 * The string a POSIX shell runs for `-c`, from split words: `sh -ec X`, `bash -x -o pipefail -c X`, `sh -c -- X name` → `X`.
 * `""` when `-c` is there and the string is not; `null` when this is no shell or it has no `-c` (`sh x.sh -c y`).
 */
export function dashC(toks: string[]): string | null {
  const o = shOptions(toks);
  return o?.c ? (o.rest[0] ?? "") : null;
}

/** Words of the first simple command of `s`: quoted pieces joined, backslash escapes undone. */
function posixWords(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    while (s[i] === " " || s[i] === "\t") i++;
    if (i >= s.length || /[\s;&|<>()]/.test(s[i]!)) return out;
    let word = "";
    while (i < s.length && !/[\s;&|<>()]/.test(s[i]!)) {
      const c = s[i++]!;
      if (c === "'") {
        const end = s.indexOf("'", i);
        word += s.slice(i, end < 0 ? s.length : end);
        i = end < 0 ? s.length : end + 1;
      } else if (c === '"') {
        for (; i < s.length && s[i] !== '"'; i++) {
          if (s[i] === "\\" && /["\\$`]/.test(s[i + 1] ?? "")) i++;
          word += s[i];
        }
        i++;
      } else word += c === "\\" ? (s[i++] ?? "") : c;
    }
    out.push(word);
  }
}

/** The line that ends a here-document, from the word after `<<`: `'EOF'`, `$'EOF'`, `\EOF` → `EOF`. */
const endWord = (word: string): string => word.replace(/\$(?=['"])/g, "").replace(/['"\\]/g, "");

/**
 * `cmd` without the quote characters that do not quote in a POSIX shell: escaped ones (`a\"`), those in a comment and in a
 * here-document. The command splitter (`command.ts`) takes them for quotes, which can hide what comes after them.
 */
export function withoutFalseQuotes(cmd: string): string {
  let out = "";
  /** The open quote; `$` stands for `$'…'`, where a backslash escapes. */
  let q = "";
  let docs: Array<{ end: string; tabs: boolean }> = [];
  /** Where the character after an escape or a `$$` is: it starts no comment and no `$'…'`. */
  let plainAt = -1;
  let i = 0;
  while (i < cmd.length) {
    const c = cmd[i]!;
    const next = cmd[i + 1] ?? "";
    if (c === "\\" && q !== "'") {
      // `"it\'s"`: inside double quotes a backslash does not escape `'`, and `'` quotes nothing there.
      if (next !== '"' && next !== "'") out += c + next;
      i += 2;
      plainAt = i;
      continue;
    }
    if (q) {
      if (c === (q === "$" ? "'" : q)) q = "";
    } else if (c === "$" && next === "$") {
      out += "$$";
      i += 2;
      plainAt = i;
      continue;
    } else if (c === "'" || c === '"') q = c === "'" && cmd[i - 1] === "$" && plainAt !== i ? "$" : c;
    else if (c === "#" && plainAt !== i && (i === 0 || /[ \t\n;&|()]/.test(cmd[i - 1]!))) {
      while (i < cmd.length && cmd[i] !== "\n") i++;
      continue;
    } else if (c === "<" && next === "<") {
      const doc = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()'"\\])+)/.exec(cmd.slice(i));
      const here = doc ? doc[0] : /^<+/.exec(cmd.slice(i))![0];
      if (doc) docs.push({ end: endWord(doc[2]!), tabs: doc[1] === "-" });
      out += here;
      i += here.length;
      continue;
    } else if (c === "\n" && docs.length) {
      // Skip the bodies; the first reading still judges them.
      for (const d of docs) {
        for (let line: string | null = null; i < cmd.length && line !== d.end; ) {
          const end = cmd.indexOf("\n", i + 1);
          line = cmd.slice(i + 1, end < 0 ? cmd.length : end).replace(/\r$/, "");
          if (d.tabs) line = line.replace(/^\t+/, "");
          i = end < 0 ? cmd.length : end;
        }
      }
      docs = [];
      out += "\n";
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * `cmd` with the escapes of a POSIX shell written as quotes, which the splitter reads as that shell does: `it\'s` → `it"'"s`,
 * `npm\ x` → `npm' 'x`, `"a\"b"` → `"a"'"'"b"`, the same for `` \` ``; comments are dropped. A backslash before a letter, digit, `_`, `.` or `-` stays: it may
 * be a Windows path (`.\build.ps1`), and `Parsed.unescaped` has the other reading.
 */
function escapesQuoted(cmd: string): string {
  let out = "";
  let q = "";
  /** Where the character after an escape is: it starts no comment. */
  let plainAt = -1;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    const next = cmd[i + 1] ?? "";
    if (c === "\\" && q !== "'" && (q ? /["\\$`]/.test(next) : /[^\w.\n-]/.test(next))) {
      i++;
      plainAt = i + 1;
      // A backtick would start a command again without its backslash.
      if (q) out += next === '"' || next === "`" ? `"'${next}'"` : next;
      else out += next === "'" ? `"'"` : `'${next}'`;
      continue;
    }
    if (q) q = c === q ? "" : q;
    else if (c === "'" || c === '"') q = c;
    else if (c === "#" && plainAt !== i && (i === 0 || /[ \t\n;&|()]/.test(cmd[i - 1]!))) {
      while (i + 1 < cmd.length && cmd[i + 1] !== "\n") i++;
      continue;
    }
    out += c;
  }
  return out;
}

let programs: Set<string> | null = null;

/** Program names the policy has a rule for. */
function knownPrograms(): Set<string> {
  if (!programs) {
    const p = policy();
    programs = new Set([...p.commands.map((c) => c.match[0]!), ...Object.keys(p.aliases), ...p.exec_sinks, ...p.interpreters, ...p.downloaders]);
  }
  return programs;
}

/** The policy has a rule for the program `name`, or it is a wrapper. */
export const isKnown = (name: string) => knownPrograms().has(programName(name)) || isWrapper(name);

/**
 * `text`, which cmd.exe runs, with what it lets a program name carry set apart: `rd/s/q x`, `rd,/s,/q,x` → `rd /s /q x`; `start/b x`,
 * `cmd/c x` (T-257), and switches written against each other (`rd /s/q x`). Only for a program the policy knows.
 */
function cmdWords(text: string): string {
  return text
    .replace(/(^|[;&|\n(])([ \t\r]*@?)([A-Za-z][\w-]*(?:\.exe)?)([/,;=][^\s&|"]*)/g, (all, start: string, gap: string, name: string, rest: string) =>
      isKnown(name) ? `${start}${gap}${[name, ...rest.split(/[,;=]+|(?=\/)/).filter(Boolean)].join(" ")} ` : all,
    )
    .replace(/(\s)((?:\/[a-z?](?::[^\s/]*)?){2,})(?=\s|$)/gi, (_, gap: string, switches: string) => gap + switches.replace(/(?=\/)/g, " "));
}

/**
 * `cmd` with other POSIX spellings of a word break or a program name undone: `rm$IFS-rf`, `{rm,-rf,/c}`, `g\it push`, `cp x src/{a,b}.ts` (T-302).
 * A backslash is dropped only when that gives a program the policy knows: `scripts\build` is a Windows path.
 */
function respelled(cmd: string): string {
  return expandBraces(cmd.replace(/\$(?:IFS\b|\{IFS\})/g, " "))
    // `! cmd` only turns the exit code around.
    .replace(/(^|[;&|\n(])([ \t\r]*)(?:![ \t]+)+/g, "$1$2")
    .replace(/(^|[;&|\n(])([ \t\r]*)([\w-]*\\[\w-][\w.\\-]*)(?=\s|$)/g, (_, start: string, gap: string, word: string) => {
      const name = word.replace(/\\/g, "");
      return start + gap + (isKnown(name) ? name : word);
    });
}

/** Every quote in `text` is closed, as a POSIX shell reads it. */
function quotesClosed(text: string): boolean {
  let q = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\" && q !== "'") i++;
    else if (q) q = c === q ? "" : q;
    else if (c === "'" || c === '"') q = c;
  }
  return q === "";
}

/** Stands for a command between backticks. */
const HOLE = "\u0005";

/** A path to a hidden folder, out of the current one or into the core's data. */
const FAR_PATH = /(?:^|[\\/])\.[\w.]|silence|^(?:[\\/~]|[A-Za-z]:[\\/])./i;

/** The commands and the redirect targets that the splitter sees in a text, each command between backticks as a `HOLE`. */
function seenIn(text: string): { commands: string[][]; targets: string[] } {
  const p = parse(text);
  const hole = (w: string) => w.replace(/\\[\s\S]|`(?:\\[\s\S]|[^`\\])*`/g, (m) => (m[0] === "`" ? HOLE : m === "\\`" ? "'" : m));
  return { commands: p.segments.map((g) => g.tokens.map(hole)), targets: p.redirects.map(hole) };
}

/** Where the parenthesis that opens at `open` closes, as both shells read quotes in it; the text of a here-document is passed over (`$(cat <<'EOF' … EOF)`). */
export function closing(s: string, open: number): number {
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

/** `cmd` with its backticks written as `$(…)`, as far as a POSIX shell takes it. */
interface Ticks {
  /** What of `cmd` was read, without comments and the text of here-documents, and what it became. */
  read: string;
  out: string;
  /** `out` with a `HOLE` in the place of each `$(…)`. */
  bare: string;
  /** All of `cmd` was read. */
  whole: boolean;
  /** How many strings had something between two backticks. */
  strings: number;
  /** A closing backtick stands right before the end of a string. */
  ends: boolean;
  /** Between two backticks in a string is a quote, which puts the splitter out of step as well. `"`n" + "`n"` of PowerShell looks like this too. */
  quoted: boolean;
  /** Between two backticks a quote is left open: that command fails, the line goes on. Text with PowerShell's `` `" `` looks like this too. */
  broken: boolean;
  /** Something was passed over that runs commands of its own, or may (`"$(…)"`, a here-document without an end): the splitter may not have seen it. */
  passed: boolean;
}

/** `strings` gets what stands between two backticks in a string. */
function readTicks(cmd: string, strings: string[] = []): Ticks {
  let q = "";
  const now: Ticks = { read: "", out: "", bare: "", whole: false, strings: 0, ends: false, quoted: false, broken: false, passed: false };
  /** The lines before this one: a POSIX shell has run them by the time it refuses a quote or a backtick left open. */
  let lines = { ...now };
  /** The end words of the here-documents that start on this line, as written. */
  let docs: Array<{ word: string; tabs: boolean }> = [];
  /** Where the character after an escape is: it starts no comment and no `$'…'`. */
  let plainAt = -1;
  const early = (): Ticks => ({ ...lines, passed: now.passed });
  const keep = (text: string) => {
    now.read += text;
    now.out += text;
    now.bare += text;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (c === "\\" && q !== "'") {
      const pair = c + (cmd[++i] ?? "");
      plainAt = i + 1;
      if (pair !== "\\`" || !q) keep(pair);
      else {
        // `` \` `` is text, and the splitter would take a quote after it for PowerShell's escaped one.
        now.read += pair;
        now.out += "'";
        now.bare += "'";
        if (cmd[i + 1] === '"') now.ends = now.broken = true;
      }
      continue;
    }
    if (c === "$" && cmd[i + 1] === "'" && !q && plainAt !== i) {
      // `$'it\'s'`: text, with escapes that the splitter does not know.
      let end = i + 2;
      while (end < cmd.length && cmd[end] !== "'") end += cmd[end] === "\\" ? 2 : 1;
      if (end >= cmd.length) return early();
      const text = cmd.slice(i, end + 1);
      if (text.includes("\\")) {
        now.read += text;
        now.out += "'x'";
        now.bare += "'x'";
        now.ends = true;
      } else keep(text);
      i = end;
      continue;
    }
    if (c === "#" && !q && plainAt !== i && /^[ \t\n;&|()]?$/.test(cmd[i - 1] ?? "")) {
      while (i + 1 < cmd.length && cmd[i + 1] !== "\n") i++;
      continue;
    }
    // `"$(cat <<'EOF' … EOF)"`: a command with quotes and documents of its own.
    if (c === "$" && cmd[i + 1] === "(" && q === '"') {
      now.passed = true;
      const end = closing(cmd, i + 1);
      if (end >= cmd.length) return early();
      keep(cmd.slice(i, end + 1));
      i = end;
      continue;
    }
    if (c === "<" && cmd[i + 1] === "<" && !q) {
      const doc = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()'"\\])+)/.exec(cmd.slice(i, i + 300));
      const here = doc ? doc[0] : /^<+/.exec(cmd.slice(i, i + 300))![0];
      if (doc) docs.push({ word: doc[2]!, tabs: doc[1] === "-" });
      keep(here);
      i += here.length - 1;
      continue;
    }
    if (c === "\n" && !q && docs.length) {
      // The text of the documents is dropped, the splitter judges it. A command between backticks in it runs, unless the end word is quoted.
      for (const { word, tabs } of docs) {
        const start = i;
        const last = endWord(word);
        let line: string | null = null;
        while (i < cmd.length && line !== last) {
          const end = cmd.indexOf("\n", i + 1);
          line = cmd.slice(i + 1, end < 0 ? cmd.length : end).replace(/\r$/, "").replace(tabs ? /^\t+/ : "", "");
          i = end < 0 ? cmd.length : end;
        }
        if (line !== last) now.passed = true;
        if (!/['"\\]/.test(word)) for (const m of cmd.slice(start, i).matchAll(/\\[\s\S]|`((?:\\[\s\S]|[^`\\])*)`/g)) if (m[1]) now.strings = strings.push(m[1].replace(/\\([\\`$])/g, "$1"));
      }
      docs = [];
      lines = { ...now };
      keep("\n");
      if (i < cmd.length) continue;
      break;
    }
    if (c === "`" && q !== "'") {
      let end = i + 1;
      while (end < cmd.length && cmd[end] !== "`") end += cmd[end] === "\\" ? 2 : 1;
      const inside = cmd.slice(i + 1, end).replace(q ? /\\([\\`$"])/g : /\\([\\`$])/g, "$1");
      if (end >= cmd.length) return early();
      // An apostrophe in a comment (`date # it's`) opens no quote.
      const closed = quotesClosed(withoutFalseQuotes(inside));
      if (!closed) now.broken = true;
      if (q) now.strings = strings.push(inside);
      if (q && cmd[end + 1] === '"') now.ends = true;
      if (q && /['"]/.test(inside)) now.quoted = true;
      const nested = closed && inside.includes("`") ? readTicks(inside) : null;
      const run = !closed ? "" : nested?.whole ? nested.out : inside;
      // The splitter does not nest quotes: one in here would end the string around it.
      now.out += `$(${q ? run.replace(/["'`]/g, "") : run})`;
      now.bare += HOLE;
      now.read += cmd.slice(i, end + 1);
      i = end;
      continue;
    }
    if (q) q = c === q ? "" : q;
    else if (c === "'" || c === '"') q = c;
    else if (c === "\n") lines = { ...now };
    keep(c);
  }
  return q ? early() : { ...now, whole: true };
}

/** The splitter sees other words in the text than a POSIX shell does. */
const readsOtherwise = (t: Ticks): boolean => (t.ends || t.quoted) && JSON.stringify(seenIn(t.read)) !== JSON.stringify(seenIn(t.bare));

/**
 * The line as a POSIX shell reads its backticks: ``echo "`date`"; rm x`` → `echo "$(date)"; rm x`. The splitter takes `` `" `` for PowerShell's
 * escaped quote, so the rest of the line stayed inside the string (T-296). `null` when no string is read differently: the backticks are
 * PowerShell's, or a POSIX shell refuses the text. What stands between the backticks: `inTicks`.
 */
export function backticksAsPosix(cmd: string): string | null {
  const t = readTicks(cmd);
  if (!readsOtherwise(t)) return null;
  if (t.ends && !t.broken) return t.out;
  // ``"{`"a`": `"b`"}"`` is text: only a known program or a path of interest that the splitter did not see says otherwise.
  const [text, posix] = [seenIn(t.read), seenIn(t.bare)];
  /** The program and its first argument, when that is no text with a hole. */
  const name = (c: string[]) => (c[1] === undefined || c.slice(0, 2).join().includes(HOLE) ? c[0]! : `${c[0]} ${c[1]}`);
  const seen = new Set(posix.commands.map(name));
  const programs = new Set(text.commands.flatMap((c) => (seen.has(c[0]!) ? [c[0]!, name(c)] : [name(c)])));
  const words = new Set([...text.commands.flat(), ...text.targets]);
  const known = (c: string[]) => c.length > 1 && isKnown(c[0]!.replace(/\\(?=[\w-]+$)/g, ""));
  return posix.commands.some((c) => known(c) && !programs.has(name(c))) || [...posix.commands.flat(), ...posix.targets].some((w) => !words.has(w) && FAR_PATH.test(w)) ? t.out : null;
}

const HAS_TICKS = /`[^`]*`/;

/** The readings of `line` that stand or fall with its backticks being those of a POSIX shell. */
export function tickReadings(line: string): string[] {
  const r = HAS_TICKS.test(line) ? backticksAsPosix(line) : null;
  return r === null ? [] : [r, withoutFalseQuotes(r), respelled(withoutFalseQuotes(r))];
}

/**
 * Texts of `line` that are commands if a POSIX shell runs it, and most likely PowerShell text if they do not look like one: what stands
 * between two backticks in a string (``"`rm x`n"``), and the line without the commands whose quotes do not close (T-296).
 */
export function inTicks(line: string): string[] {
  if (!HAS_TICKS.test(line)) return [];
  const strings: string[] = [];
  const t = readTicks(line, strings);
  // A single word is no command that does harm, and PowerShell has many (``"a`nb`tc"``).
  const out = strings.slice(0, t.strings).filter((s) => /[^\w.:,-]/.test(s.replace(/['"]/g, "").trim()));
  return t.broken && readsOtherwise(t) ? [...out, t.bare, withoutFalseQuotes(t.bare)] : out;
}

/** A line with backticks in which something was passed over (`Ticks.passed`): whoever judges it asks. */
export const passesOver = (line: string): boolean => HAS_TICKS.test(line) && readTicks(line).passed;

/** The readings of a string that a POSIX shell runs. */
export function posixReadings(inner: string): string[] {
  const plain = withoutFalseQuotes(inner);
  const out = [inner, plain, respelled(plain), ...tickReadings(inner)];
  // A backslash at the end of a line joins the next one, in the middle of a word too: `node --\⏎eval=x`.
  if (/\\\r?\n/.test(inner)) out.push(inner.replace(/\\\r?\n/g, ""));
  // Windows PowerShell 5.1 drops the inner `"` when it starts a program, and `$IFS` then stands for a space.
  if (/"[^"]*\$\{?IFS/.test(inner)) out.push(inner.replace(/"/g, "").replace(/\$(?:IFS\b|\{IFS\})/g, " "));
  return [...new Set(out)].filter(Boolean);
}

/** Blanks that separate words in PowerShell and not in the splitter (`command.ts`): no-break space, vertical tab, em space… */
const ODD_BLANK = /[\v\f\u0085\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
/** `s` with the curly quotes and odd blanks that PowerShell takes for quotes and blanks. */
const asciiQuotes = (s: string) => s.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"').replace(ODD_BLANK, " ");

/** `cmd` as PowerShell reads its quotes: curly ones quote, `` `" `` does not, and neither does a quote in a `<# block comment #>`. */
function powershellPlain(cmd: string): string {
  const t = asciiQuotes(cmd);
  let out = "";
  let q = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    const next = t[i + 1] ?? "";
    if (c === "`" && q !== "'") {
      if (next !== "'" && next !== '"') out += c + next;
      i++;
      continue;
    }
    if (q) {
      if (c === q) q = "";
    } else if (c === "'" || c === '"') q = c;
    else if (c === "<" && next === "#") {
      const end = t.indexOf("#>", i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * What cmd.exe runs for the words after its name (`/q /c …`), as it reads them: `'` quotes nothing, `^"` is no quote, quotes around the
 * whole line are dropped, and the program in it takes `\"` for a quote.
 */
function cmdRuns(args: string): string[] {
  const m = CMD_RUN.exec(args);
  if (!m) return [];
  const run = m[2]!.replace(/\^([\s\S])/g, (_, c: string) => (c === '"' ? "" : c)).replace(/'/g, "").trimEnd();
  const bare = run.length > 1 && run.startsWith('"') && run.endsWith('"') ? run.slice(1, -1) : null;
  const lines = bare === null ? [run] : [bare.replace(/\\"/g, '"')];
  // Only `/c` was read with its quotes before: that reading stays, it may be stricter. So does one with more quotes inside.
  if (bare !== null && (/c/i.test(m[1]!) || bare.replace(/\\"/g, "").includes('"'))) lines.push(run);
  return lines.flatMap((l) => [l, cmdWords(l)]);
}

/** `cmdRuns` for a whole line that starts with cmd: `cmd /c …`, `cmd.exe/c …`. Empty for any other line. */
function cmdInner(line: string): string[] {
  const first = tokens(line, 1)[0];
  if (!first) return [];
  const glued = /^(["']?(?:[^"'/]*\\)?cmd(?:\.exe)?["']?)(\/.*)$/is.exec(first.text);
  const after = line.slice(first.start + first.text.length);
  return CMD.test(unquote(glued ? glued[1]! : first.text)) ? cmdRuns(glued ? glued[2]! + after : after) : [];
}

/** The string that `line`, itself a `sh -c '…'`, runs by POSIX quoting; `null` or `""` as in `dashC`. */
export function posixInner(line: string): string | null {
  const first = tokens(line, 1)[0];
  // The program as written: `C:\Git\bin\bash.exe` has backslashes that are no escapes.
  return first ? dashC([unquote(first.text), ...posixWords(line).slice(1)]) : null;
}

/**
 * What else the command line may run besides `unwrapShell(command)`: the command inside `ash -c` / `dash -c` (`raisedInner`), the
 * command inside any `sh -c` read by POSIX quoting, and the line as a POSIX shell, PowerShell or cmd.exe reads it (T-266; which shell
 * runs it is not always known). Judge each of them too; the stricter verdict wins, allow rules must cover all.
 */
export function otherReadings(command: string): string[] {
  const line = unwrapShell(command);
  const out = new Set<string>();
  const raised = raisedInner(command);
  if (raised !== null) out.add(raised);
  const lines = [line];
  // Also what lies between the first quote and the last one, a few shells deep, whether or not more follows it (`whole`). The lines
  // inside are read again on their own, so deeper levels are not lost.
  for (let r = readWrapper(command); r && lines.length < 5; r = readWrapper(r.inner)) lines.push(r.inner);
  // Without any of these characters every shell reads the line alike.
  for (const l of lines) if (/[\\'"`#$<{!\u2018-\u201e]/.test(l) || l.search(ODD_BLANK) >= 0) for (const r of [...posixReadings(l), escapesQuoted(l), powershellPlain(l)]) if (r) out.add(r);
  for (const r of cmdInner(command)) if (r) out.add(r);
  for (const outer of new Set([command, ...lines])) {
    const inner = posixInner(outer);
    if (inner === null) continue;
    for (const r of posixReadings(inner)) out.add(r);
    // PowerShell takes curly quotes for quotes: read the line that way when it moves where the string ends.
    const ascii = asciiQuotes(outer);
    if (ascii !== outer && posixInner(ascii) !== asciiQuotes(inner)) out.add(ascii);
  }
  out.delete(line);
  return [...out];
}

/**
 * Every way to read a line that a wrapper or a shell inside the command runs. The splitter keeps a backslash that the shell around the
 * line takes away inside double quotes (`watch "echo it\\\\'s; rm x"`), so the line without it is read too.
 */
export function insideReadings(line: string): Set<string> {
  const bare = line.replace(/\\([\\"$`])/g, "$1");
  return new Set([line, bare].flatMap((l) => [l, ...otherReadings(l)]));
}

/**
 * The readings of `line` that are longer than it because braces or backticks are written out. Unlike the glued ones they do not go on
 * growing: each pair is written out once.
 */
export function writtenOut(line: string): Set<string> {
  const bare = line.replace(/\\([\\"$`])/g, "$1");
  return new Set([line, bare].flatMap((l) => [...tickReadings(l), ...(expandBraces(l) === l ? [] : [respelled(withoutFalseQuotes(l))])]));
}

/**
 * How much text inside wrappers and shells is read before the reader gives up and throws: the caller then refuses the call. Only
 * hundreds of nested wrappers get there: each level is read again, so the time grows with the square of the length.
 */
export const insideLimit = (command: string): number => 500_000 + 12 * command.length;

/** The lines in the command string `split` of wrapper `name`: `unwrapWrapper` puts one reading per line, and a string may hold line breaks of its own. */
export function splitLines(name: string, split: string): string[] {
  const lines = [split, ...split.split("\n")].map((l) => l.trim()).filter(Boolean);
  // `env -S "-i A=1 rm x"`: the string is more arguments for `env`.
  return [...new Set(name === "env" ? lines.map((l) => `env ${l}`) : lines)];
}

/** What the words after `powershell` / `pwsh` say it runs. A parameter may be shortened, start with `/` or a dash, and carry its value after `:`. */
function powershellCall(toks: string[]): { run: string | null; script: boolean; encoded: boolean } {
  const out = { run: null as string | null, script: false, encoded: false };
  for (let i = 1; i < toks.length; i++) {
    const m = /^(?:--?|[/\u2013-\u2015])([a-z?]+)(?::(.*))?$/is.exec(toks[i]!);
    if (!m) {
      // `powershell git push` runs the words, `pwsh x.ps1` a script. `-` alone reads stdin.
      if (toks[i] === "-") return out;
      return programName(toks[0]!) === "pwsh" ? { ...out, script: true } : { ...out, run: toks.slice(i).join(" ") };
    }
    const name = m[1]!.toLowerCase();
    if ("command".startsWith(name) || name === "cwa" || (name.startsWith("commandw") && "commandwithargs".startsWith(name))) {
      const run = [m[2] ?? "", ...toks.slice(i + 1)].join(" ").trim();
      return run === "-" || run === "" ? out : { ...out, run };
    }
    if ("file".startsWith(name)) return { ...out, script: (m[2] ?? toks[i + 1]) !== "-" };
    if (name === "ec" || "encodedcommand".startsWith(name)) return { ...out, encoded: true };
    // Every other parameter but these takes a value (`-ExecutionPolicy Bypass`).
    if (m[2] === undefined && !/^(?:no.*|sta|mta|l|login|i|interactive)$/.test(name)) i++;
  }
  return out;
}

/** `powershell -EncodedCommand …` in any shortened form. */
export const runsEncoded = (toks: string[]): boolean => PS.test(toks[0] ?? "") && powershellCall(toks).encoded;

/** Code or a module on the command line (`-c`, `-uc`, `-mjson.tool`, `-ne'print'`, `--eval=1`), or a run that reads no code at all (`--version`). */
const NO_STDIN_CODE = /^(?:-[uBbdEiIOqsSvPwnplatTU0-9]*[cem]|-p$|--(?:eval|print|test|help|version|check)\b|-[hV]$)/;
/** Options that take the next word as their value, even one that looks like a script (`node -r ./a.js`). */
const VALUE_OPTION = /^(?:-[rXWIC]|--(?:require|import|loader|experimental-loader|env-file|conditions))$/;
/** Options without a value. After any other one, a word may be its value (`python -X utf8`). */
const FLAG = /^(?:-[uBbdEiIOqsSvPwnplatTU]+|-\d[\d.]*|--no-[\w-]+|--(?:enable-source-maps|expose-gc|inspect|inspect-brk|trace-warnings|experimental-vm-modules|silent)|--?[^=]+=.*)$/s;
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|pyw?|pl|rb)$/i;

/** `toks` start an interpreter with a script, a module or code to run, so its stdin is only data. Not when that is unsure. */
export function namesScript(toks: string[]): boolean {
  const program = toks[0] ?? "";
  const sh = shOptions(toks);
  if (sh) return sh.c || (!sh.s && sh.rest.length > 0);
  // `cmd /k x` goes on reading stdin after `x`.
  if (CMD.test(program)) return /[cr]/i.test(CMD_RUN.exec(toks.slice(1).join(" "))?.[1] ?? "");
  if (PS.test(program)) {
    const call = powershellCall(toks);
    return call.run !== null || call.script || call.encoded;
  }
  const words = toks.slice(/^(?:deno|bun)$/.test(programName(program)) && toks[1] === "run" ? 2 : 1);
  for (const [i, w] of words.entries()) {
    if (w === "-") return false;
    if (NO_STDIN_CODE.test(w)) return true;
    if (w.startsWith("-")) continue;
    const before = words[i - 1] ?? "";
    if (!before.startsWith("-") || FLAG.test(before) || (SCRIPT_FILE.test(w) && !VALUE_OPTION.test(before))) return true;
  }
  return false;
}

/**
 * The code that `bash <<< 'npm publish'` or `python <<EOF` runs from its stdin (T-285): the here-string, or `""` for a here-document
 * (its lines are commands of their own to the parser). `null` when stdin is only data (`bash x.sh <<< yes`, `cat <<< x`) or there is none.
 */
export function stdinCode(toks: string[]): string | null {
  // `bash<<<x`, `bash -x<<<x`: glued to the word before it.
  const all = toks.flatMap((t) => (t.includes("<<") ? (/^([^<]*[^<\d])\d*(<<.*)$/s.exec(t)?.slice(1) ?? [t]) : [t]));
  const at = all.findIndex((t, i) => i > 0 && /^\d*<</.test(t));
  if (at < 0) return null;
  const name = programName(all[0]!);
  const p = policy();
  if (!(p.interpreters.includes(name) || p.exec_sinks.includes(name) || /^python[\d.]+$/.test(name)) || namesScript(all.slice(0, at))) return null;
  const here = /^\d*<<<(.*)$/s.exec(all[at]!);
  // The quotes are gone, so where the string ends is not known: everything after `<<<` is read as code.
  return here ? [here[1]!, ...all.slice(at + 1)].join(" ").trim().replace(/\\ /g, " ") : "";
}

/** Every line that the shell or interpreter started by these words runs. `raw`: the caller reads the `sh -c` of this line from its raw text (`otherReadings`). */
export function shellRuns(toks: string[], raw = false): string[] {
  const program = toks[0] ?? "";
  const lines = [shellWrapperInner(toks), raw ? null : dashC(toks), stdinCode(toks)];
  if (CMD.test(program)) lines.push(...cmdRuns(toks.slice(1).join(" ")));
  if (PS.test(program)) lines.push(powershellCall(toks).run);
  return [...new Set(lines)].filter((l): l is string => !!l);
}
