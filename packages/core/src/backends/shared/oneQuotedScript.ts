/**
 * Codex joins `powershell -Command <script>` like Rust's `shlex`: a script with both `'` and `$` comes as several quoted
 * pieces stuck together (`'$env:CI='"'1'; git push"`). `unwrapShell` reads one pair of quotes only, and would see one odd word
 * instead of the commands (T-280.5). The last word is written here as one quoted piece; everything else stays as it came, also
 * words that `shlex` never writes: its pieces are all quoted, and the kind of quote changes from one to the next.
 */
export function oneQuotedScript(command: string): string {
  const words: Array<{ start: number; quotes: string; text: string }> = [];
  let i = 0;
  while (i < command.length) {
    if (/\s/.test(command[i]!)) {
      i++;
      continue;
    }
    const w = { start: i, quotes: "", text: "" };
    words.push(w);
    while (i < command.length && !/\s/.test(command[i]!)) {
      const q = command[i]!;
      if (q === "'" || q === '"') {
        w.quotes += q;
        for (i++; command[i] !== q; i++) {
          if (i >= command.length) return command; // not what Codex writes
          if (q === '"' && command[i] === "\\" && /[\\"$`]/.test(command[i + 1] ?? "")) i++;
          else if (q === '"' && /[$`]/.test(command[i]!)) return command; // a shell around it would read this; `shlex` avoids it
          w.text += command[i]!;
        }
        i++;
      } else for (w.quotes += "-"; i < command.length && !/[\s'"]/.test(command[i]!); i++) w.text += command[i]!;
    }
  }
  const last = words.at(-1);
  if (!last || words.length < 3 || !/^-(command|c|lc)$/i.test(words.at(-2)!.text) || last.quotes === "'" || !/^'?("')*"?$/.test(last.quotes)) return command;
  return `${command.slice(0, last.start)}'${last.text.replaceAll("'", "''")}'`;
}
