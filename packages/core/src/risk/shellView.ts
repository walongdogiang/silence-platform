// Every command that a shell line runs, in every reading of it: what the permission rules match (`permissions/rules.ts`) and where the files it
// uses are read from (`fileUses.ts`, for the rules and for the Risk Engine).
import { parse as parseCommand, programName } from "./command.js";
import { insideLimit, insideReadings, otherReadings, shellRuns, splitLines, unwrapShell } from "./unwrap.js";
import { unwrapWrapper } from "./wrappers.js";

/** A shell command as the rules see it. */
export interface ShellView {
  command: string;
  /** The commands it runs, inside every wrapper: an allow rule must match each of them. */
  runs: Set<string>;
  /** Whole lines, segments, what each wrapper layer runs, what a string given to a shell or a wrapper runs: an ask / deny rule may match any. */
  seen: Set<string>;
  /** Every line it runs, in every reading, without the shell around it: where the files it uses are read from (`fileUses`). */
  lines: Set<string>;
}

/** Stands for a blank inside one word: `git -C "x status" push` is not `git -C x status push` (T-290). */
const INNER_BLANK = "\u0001";
/** The words of a command as an allow rule reads them. */
const allowText = (words: string[]) => words.map((w) => w.replace(/^$|\s+/g, INNER_BLANK)).join(" ");
/** The words of a command in `ShellView.runs` again, a quoted text as one word. */
export const allowWords = (run: string) => run.trim().split(/\s+/).map((w) => w.replaceAll(INNER_BLANK, " "));

/** `start .`, `start ../..`: surely a folder, not a command. */
const DOT_FOLDER = /^\.{1,2}(?:[\\/]+\.{1,2})*[\\/]*$/;

/** The last command read: every rule of a chat is checked against the same call. */
let lastView: ShellView | null = null;

/**
 * The commands of a shell call with the wrappers looked through (T-239): an allow rule covers the command inside
 * (`Bash(timeout:*)` must not allow `timeout 5 npm install evil`), an ask / deny rule matches any layer
 * (`Bash(rm:*)` denied also stops `timeout 5 rm x`). A string that a wrapper (`watch`, `wsl`, `env -S`, `flock -c`, `start`,
 * `Start-Process`) or a `sh -c` runs is looked through the same way, in every reading of it (T-258).
 * Throws on a command nested too deep to read: the caller refuses the call (`SessionManager.decide`).
 */
export function shellView(command: string): ShellView {
  if (lastView?.command === command) return lastView;
  const runs = new Set<string>();
  const seen = new Set<string>();
  const texts = new Set<string>();
  // A rule covers the command inside a shell wrapper, as the Risk Engine judges it (T-103.9). A line that can be read in more
  // than one way (`ash -c "…"`, odd quotes): allow must cover every reading, ask / deny any (T-256, T-265).
  // The loop also visits the lines it adds, each once.
  const lines = new Set([unwrapShell(command), ...otherReadings(command)]);
  let left = insideLimit(command);
  const readings = new Map<string, Set<string>>();
  const read = (line: string): Set<string> => {
    let all = readings.get(line);
    if (!all) {
      readings.set(line, (all = insideReadings(line)));
      left -= line.length;
    }
    return all;
  };
  for (const line of lines) {
    const inner = unwrapShell(line);
    seen.add(line).add(inner);
    texts.add(inner);
    const segs = parseCommand(inner).segments.filter((s) => s.tokens.length > 0);
    if (segs.length === 0) runs.add(inner);
    for (const { tokens } of segs) {
      const w = unwrapWrapper(tokens);
      const layers = [tokens, ...(w?.layers ?? [])].map((l) => l.join(" ").trim());
      for (const l of layers) seen.add(l);
      const string = w?.split !== undefined && !DOT_FOLDER.test(w.split);
      if (!string) runs.add(allowText(w?.layers.at(-1) ?? tokens));
      const inside = string ? splitLines(programName(w.names.at(-1)!), w.split!) : shellLines(w ? w.inner : tokens);
      for (const l of new Set(inside.flatMap((i) => [...read(i)]))) {
        if (lines.has(l)) continue;
        // What is inside is shorter than the line. An unclosed quote can glue several readings into a longer one, which would
        // grow for ever: only its own segments are looked at, and an allow rule must then match the wrapper itself too.
        if (l.length < line.length) {
          lines.add(l);
          left -= l.length;
          if (left < 0) throw new Error("the command nests too many wrappers to be checked against the permission rules");
        } else {
          runs.add(allowText(tokens));
          texts.add(l);
          for (const s of parseCommand(l).segments) seen.add(s.tokens.join(" ").trim());
        }
      }
    }
  }
  return (lastView = { command, runs, seen, lines: texts });
}

/** The lines that a shell started by these words runs (`cd src && sh -c "ls; rm x"` → `ls; rm x`; T-265), also from its stdin (`bash <<< 'rm x'`). */
function shellLines(toks: string[]): string[] {
  const start = toks.findIndex((t) => !/^[A-Za-z_]\w*=/.test(t));
  return start < 0 ? [] : shellRuns(toks.slice(start));
}
