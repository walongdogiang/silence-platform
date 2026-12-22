// Shell wrappers the CLIs put around a command (`powershell.exe -Command '…'`, `bash -lc '…'`,
// `cmd /c …`): the Risk Engine and the permission rules judge the command inside (T-103.9), so an
// adapter sends the command line as the CLI gave it and nothing depends on the adapter unwrapping.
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
