// Shell wrappers the CLIs put around a command (`powershell.exe -Command '…'`, `bash -lc '…'`,
// `cmd /c …`): the Risk Engine and the permission rules judge the command inside (T-103.9), so an
// adapter sends the command line as the CLI gave it and nothing depends on the adapter unwrapping.
import { programName } from "./command.js";
import { policy } from "./policy.js";

const PS = /^(?:.*[\\/])?(?:powershell|pwsh)(?:\.exe)?$/i;
const POSIX_SH = /^(?:.*\/)?(?:bash|sh|zsh|ash|dash)$/;
/** Shells whose inner command is judged on top of the whole line, never instead of it (`raisedInner`, T-256). */
const RAISE_ONLY = /^(?:.*\/)?(?:ash|dash)$/;
const CMD = /^(?:.*[\\/])?cmd(?:\.exe)?$/i;
/** PowerShell switches that only change the host, not what runs. */
const PS_HOST_FLAGS = new Set(["-noprofile", "-nologo", "-noninteractive", "-nop", "-noni"]);

/** Split a command line on spaces outside quotes; quotes stay on the token. */
function tokens(cmd: string): Array<{ text: string; start: number }> {
  const out: Array<{ text: string; start: number }> = [];
  let i = 0;
  while (i < cmd.length) {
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

/** The shell and the command line it runs; `null` when `command` is no shell wrapper this file reads. */
function readWrapper(command: string): { exe: string; inner: string } | null {
  const t = tokens(command);
  if (t.length < 3) return null;
  const exe = unquote(t[0]!.text);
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
  return out ? { exe, inner: out } : null;
}

/**
 * The command a shell wrapper runs: `powershell.exe -NoProfile -Command '<inner>'`, `bash -lc '<inner>'`,
 * `cmd /c <inner>` → `<inner>`. Anything else (other switches, `-EncodedCommand`, no wrapper) comes back
 * unchanged, so the Risk Engine judges the whole line. So does `ash -c` / `dash -c`: see `raisedInner`.
 */
export function unwrapShell(command: string): string {
  const r = readWrapper(command);
  return r && !RAISE_ONLY.test(r.exe) ? r.inner : command;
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
    if (toks[i]?.toLowerCase() !== "/c") return null;
    const rest = toks.slice(i + 1).join(" ").trim();
    return rest || null;
  } else return null;
  // `-Command 'a' 'b'` would join arguments: only a single word is taken.
  return toks.length === i + 2 && toks[i + 1] ? toks[i + 1]! : null;
}

// --- the same command as each shell reads it (T-265, T-266) ---
// These readings are judged on top of the ones above and the stricter verdict wins, so they may only raise a tier.

const POSIX_ANY = /^(?:.*[\\/])?(?:bash|sh|zsh|ash|dash)(?:\.exe)?$/i;

/**
 * The string a POSIX shell runs for `-c`, from split words: `sh -ec X`, `bash -x -o pipefail -c X`, `sh -c -- X name` → `X`.
 * `""` when `-c` is there and the string is not; `null` when this is no shell or it has no `-c` (`sh x.sh -c y`).
 */
export function dashC(toks: string[]): string | null {
  if (!POSIX_ANY.test(toks[0] ?? "")) return null;
  let found = false;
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
      if (t.startsWith("-") && t.includes("c")) found = true;
      // Each `o` / `O` in the cluster takes the next word (`-euo pipefail`).
      i += t.match(/[oO]/g)?.length ?? 0;
    } else break;
  }
  return found ? (toks[i] ?? "") : null;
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

/**
 * `cmd` without the quote characters that do not quote in a POSIX shell: escaped ones (`a\"`), those in a comment and in a
 * here-document. The command splitter (`command.ts`) takes them for quotes, which can hide what comes after them.
 */
function withoutFalseQuotes(cmd: string): string {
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
    else if (c === "#" && plainAt !== i && (i === 0 || /[\s;&|()]/.test(cmd[i - 1]!))) {
      while (i < cmd.length && cmd[i] !== "\n") i++;
      continue;
    } else if (c === "<" && next === "<") {
      const doc = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()'"\\])+)/.exec(cmd.slice(i));
      const here = doc ? doc[0] : /^<+/.exec(cmd.slice(i))![0];
      if (doc) docs.push({ end: doc[2]!.replace(/['"\\]/g, ""), tabs: doc[1] === "-" });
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

let programs: Set<string> | null = null;

/** Program names the policy has a rule for. */
function knownPrograms(): Set<string> {
  if (!programs) {
    const p = policy();
    programs = new Set([...p.commands.map((c) => c.match[0]!), ...Object.keys(p.aliases), ...p.exec_sinks, ...p.interpreters, ...p.downloaders]);
  }
  return programs;
}

/**
 * `cmd` with other POSIX spellings of a word break or a program name undone: `rm$IFS-rf`, `{rm,-rf,/c}`, `g\it push`.
 * A backslash is dropped only when that gives a program the policy knows: `scripts\build` is a Windows path.
 */
function respelled(cmd: string): string {
  return cmd
    .replace(/\$(?:IFS\b|\{IFS\})/g, " ")
    .replace(/(^|[;&|\n(])(\s*)\{([^\s{}]*,[^\s{}]*)\}/g, (_, start: string, gap: string, words: string) => start + gap + words.replace(/,/g, " "))
    .replace(/(^|[;&|\n(])(\s*)(\w*\\\w[\w\\]*)(?=\s|$)/g, (_, start: string, gap: string, word: string) => {
      const name = word.replace(/\\/g, "");
      return start + gap + (knownPrograms().has(programName(name)) ? name : word);
    });
}

/** The readings of a string that a POSIX shell runs. */
export function posixReadings(inner: string): string[] {
  const plain = withoutFalseQuotes(inner);
  const out = [inner, plain, respelled(plain)];
  // Windows PowerShell 5.1 drops the inner `"` when it starts a program, and `$IFS` then stands for a space.
  if (/"[^"]*\$\{?IFS/.test(inner)) out.push(inner.replace(/"/g, "").replace(/\$(?:IFS\b|\{IFS\})/g, " "));
  return [...new Set(out)].filter(Boolean);
}

const asciiQuotes = (s: string) => s.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"');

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

/** What `cmd /c …` runs as cmd.exe reads it: `'` quotes nothing and `^"` is no quote. `null` for any other line. */
function cmdInner(line: string): string | null {
  const m = /^\s*(\S+)\s+(?:\/[a-z](?::\w+)?\s+)*\/c\s+(.+)$/is.exec(line);
  if (!m || !CMD.test(unquote(m[1]!))) return null;
  return m[2]!.replace(/\^([\s\S])/g, (_, c: string) => (c === '"' ? "" : c)).replace(/'/g, "");
}

/** The string that `line`, itself a `sh -c '…'`, runs by POSIX quoting; `null` or `""` as in `dashC`. */
export function posixInner(line: string): string | null {
  const first = tokens(line)[0];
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
  for (const r of [...posixReadings(line), powershellPlain(line), cmdInner(command)]) if (r) out.add(r);
  for (const outer of new Set([command, line])) {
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
