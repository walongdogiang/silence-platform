// Which words of a command install packages or run code from the network, also inside another command: `bun run npm install x`,
// `python -m pip install x`, `docker exec app sh -c "npm install x"` (T-316). An allow rule covers such a command only when it spells
// these words (`permissions/rules.ts`). Pure text: which programs these are says the policy (`PKG_INSTALL`, `PKG_EXEC`).
import { canonical, isAssignment, rulePlaces } from "./classify.js";
import { parse, programName } from "./command.js";
import { BUNDLE_NAME, GEM_NAME, MAX_NAMES, moduleProgram, optionValues, remoteCode, runtimeCommands } from "./inline.js";
import { type CommandRule, policy } from "./policy.js";

const FETCHES = new Set(["PKG_INSTALL", "PKG_EXEC"]);
/** Runtimes: a rule for the program alone (`Bash(deno:*)`) was saved for running scripts. `Bash(npm:*)` names a package manager. */
const RUNTIMES = new Set(["bun", "deno"]);
/** Programs that run a quoted line, and the options before one (`npx -c "npm install x"`). */
const SHELLS = /^(?:bash|sh|zsh|ash|dash|cmd|powershell|pwsh|wsl|busybox|su|ssh|env|eval|concurrently)$/;
const LINE_OPTION = /^(?:-\w*c|--call)$/;
/** Programs looked at in one command. After so many the next one counts as an install. */
const MAX_PROGRAMS = 40;

let rules: Map<string, CommandRule[]> | null = null;
/** The rules of a program that has one for installing or fetching. */
function fetcherRules(prog: string): CommandRule[] | undefined {
  if (!rules) {
    rules = new Map();
    for (const c of policy().commands) rules.set(c.match[0]!, [...(rules.get(c.match[0]!) ?? []), c]);
    for (const [name, own] of rules) if (!own.some((c) => FETCHES.has(c.code))) rules.delete(name);
  }
  return rules.get(prog);
}

/** The program that a word names, as the policy calls it: `npm.cmd`, `npm@latest`, `-mpip`, `pip3.11`, `gem3.2`, `pip.__main__`. */
const program = (word: string) => canonical(moduleProgram(word.replace(/^-\w*m(?=\w)/, "")).replace(/(?<=\w)@[^/\\]*$/, "")).replace(/^pip[\d.]+$/, "pip").replace(GEM_NAME, "gem").replace(BUNDLE_NAME, "bundle").replace(/^yarnpkg$/, "yarn");
/** Options of yarn that take the next word. */
const YARN_VALUE = /^--(?:cwd|mutex|registry|network-timeout|network-concurrency|cache-folder|modules-folder|global-folder|proxy|https-proxy|use-yarnrc)$/;
/** The word before starts the next one as a program. */
const STARTS = /^(?:run|exec|x|dlx|-m|--)$/;

/**
 * The words that make `words`, which start with the program `prog`, fetch something: null when it does not. `installs`: the rest are its
 * arguments. `flag`: only an option or an address makes it one (`uv run --with x`, `uv run https://…`), which the name of the program does not tell. `started`: another program
 * starts it, so it is not just a word (`docker compose up yarn`, `docker logs npx --tail 5`).
 */
function fetches(prog: string, words: string[], started: boolean, byRuby: boolean): { at: number[]; installs: boolean; flag?: boolean } | null {
  // The word after an option may be its value: `npm --prefix sub install x`.
  const starts = RUNTIMES.has(prog) ? runtimeCommands(words) : optionValues(words);
  const cut = starts.length > MAX_NAMES ? words.length - starts.at(-1)!.length : 0;
  // `yarn workspace web add x`, `pnpm recursive add x`: the command in a package of the project.
  const k = prog === "yarn" || prog === "pnpm" ? words.findIndex((w) => /^(?:workspace|recursive|multi|foreach)$/.test(w)) : -1;
  if (k > 0) {
    const rest = words.slice(k + (words[k] === "workspace" ? 2 : 1));
    starts.push(rest, ...optionValues([prog, ...rest]));
  }
  // `uv run https://…`, `go run x@latest`: the address has to be spelled, whatever else makes it one.
  const remote = remoteCode([prog, ...words.slice(1)]);
  for (const from of [words.slice(1), ...starts]) {
    const line = [prog, ...from];
    const skipped = words.length - line.length;
    for (const rule of fetcherRules(prog) ?? []) {
      const at = rulePlaces(rule, prog, line);
      if (!at) continue;
      if (!FETCHES.has(rule.code)) break;
      // `git commit -m npx`, `git merge dx --no-ff`: a program that nothing starts, or that nothing follows, is a word.
      if (at.length === 1 && (words.length === 1 || !started)) break;
      return { at: [...at.map((i) => (i === 0 ? 0 : i + skipped)), ...remote], installs: rule.code === "PKG_INSTALL", flag: !!rule.flags_any?.length };
    }
  }
  // So many words may be the subcommand that reading on says nothing: the last of them has to be spelled.
  if (cut) return { at: [cut, ...remote], installs: false, flag: remote.length > 0 };
  if (remote.length) return { at: remote, installs: false, flag: true };
  // `yarn` alone installs, with options too. So does `bundle`, but many scripts and folders are called that: only after `ruby -S`.
  return (prog === "yarn" || (prog === "bundle" && byRuby)) && (started || words.length > 1) && words.slice(1).every((w, i) => w.startsWith("-") || YARN_VALUE.test(words[i]!)) ? { at: [0], installs: true } : null;
}

function scan(words: string[], inside: boolean): number[] {
  const found: number[] = [];
  let looked = 0;
  let shell = false;
  let started = inside;
  const start = words.findIndex((w) => !isAssignment(w));
  const ruby = /^j?ruby/.test(programName(words[start] ?? ""));
  for (let i = Math.max(start, 0); i < words.length && found.length <= MAX_PROGRAMS; i++) {
    // What a shell inside the command runs: `uv run sh -c "pip install x"`.
    const line = words[i]!.replace(/^--call=/, "");
    if ((shell || line !== words[i] || LINE_OPTION.test(words[i - 1] ?? "")) && /\s/.test(line) && parse(line).segments.some((s) => scan(s.tokens, true).length > 0)) found.push(i);
    if (SHELLS.test(programName(words[i]!))) shell = true;
    const byRuby = ruby && i > start && /^-\w*S$/.test(words[i - 1]!);
    const next = byRuby || (i > start && STARTS.test(words[i - 1]!));
    if (next) started = true;
    const prog = program(words[i]!);
    if (!fetcherRules(prog)) continue;
    if (++looked > MAX_PROGRAMS) return [...found, i];
    const f = fetches(prog, words.slice(i), next || i <= start + 1 || (started && !/[\\/]/.test(words[i]!)), byRuby);
    if (!f) continue;
    started = true;
    if (inside || i > start || RUNTIMES.has(prog) || f.flag) found.push(...f.at.map((k) => k + i));
    if (f.installs) break;
  }
  return found;
}

/**
 * The places of the words that make a command install packages or run code from the network. Empty when nothing does, and when the program
 * itself is a package manager (`npm install x`): whoever wrote a rule for it named it. `words`: one command, a quoted text is one word.
 */
export function fetchingWords(words: string[]): number[] {
  const found = scan(words, false);
  // Git Bash takes a backslash away: `n\pm install`.
  if (words.some((w) => w.includes("\\"))) found.push(...scan(words.map((w) => w.replace(/\\(.)/g, "$1")), false));
  return [...new Set(found)];
}
