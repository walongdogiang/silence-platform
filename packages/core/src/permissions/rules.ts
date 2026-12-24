// Permission rules allow / ask / deny (docs/security/permissions.md), Claude Code syntax:
//   Bash(npm test:*)  Bash(git status)  Edit(src/**)  Read(~/.ssh/**)  WebFetch(domain:example.com)
//   mcp__github  mcp__github__create_issue  Write
// Checked before the permission mode; deny wins over everything. Ask / deny rules in Claude's tool names hold for every CLI,
// allow rules only for the CLI whose tool they name (T-294). Sources:
//   user     ~/.silence/permissions.yaml                    allow / ask / deny
//   project  ~/.silence/projects/<repo>/permissions.yaml     allow / ask / deny ("Always allow" writes here)
//   repo     <workspace>/.claude/settings.json permissions   ask / deny only: a repo may tighten, never loosen
// Shared with Claude in a terminal (ADR 0004 Decision 6):
//   claude-user   ~/.claude/settings.json permissions                  allow / ask / deny
//   claude-local  <workspace>/.claude/settings.local.json permissions  allow / ask / deny; ask / deny only
//                 when git tracks the file (then the repo wrote it). "Always allow" writes here.
import { execFile } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { ToolCall } from "../backends/types.js";
import { parse as parseCommand, programName } from "../risk/command.js";
import { fileUses, type FileUse } from "../risk/fileUses.js";
import { insideLimit, insideReadings, otherReadings, shellRuns, splitLines, unwrapShell } from "../risk/unwrap.js";
import { unwrapWrapper } from "../risk/wrappers.js";

export type RuleBehavior = "allow" | "ask" | "deny";
export type RuleSource = "user" | "project" | "repo" | "claude-user" | "claude-local";

export interface Rule {
  behavior: RuleBehavior;
  /** Tool name as Claude Code writes it: Bash, Edit, Write, Read, WebFetch, mcp__server__tool… */
  tool: string;
  /** Text inside the parentheses, if any. */
  specifier?: string;
  source: RuleSource;
  /** The rule as written, for display and audit. */
  text: string;
  /** Set by `matchRules` on what it returns: the command may touch a file of this rule, its text does not say which file (T-295). It asks. */
  unsure?: true;
  /** Set together with `unsure`, whose `behavior` is always ask: what the rule says in its file (T-297). */
  written?: RuleBehavior;
  /** Set by `matchRules` on an ask rule: a deny rule that is not sure (`unsure`) covers the call too. The card names that one (T-297). */
  maybeDeny?: Rule;
}

/** `Bash(npm test:*)` → tool + specifier; null when it is not a rule. */
export function parseRule(text: string, behavior: RuleBehavior, source: RuleSource): Rule | null {
  const t = text.trim();
  const m = /^([A-Za-z_][\w-]*)(?:\((.*)\))?$/s.exec(t);
  if (!m) return null;
  return { behavior, tool: m[1]!, ...(m[2] !== undefined && m[2] !== "" && m[2] !== "*" ? { specifier: m[2] } : {}), source, text: t };
}

/** Claude tools a rule name covers (Edit covers every file-editing tool, like Claude Code). */
const TOOL_FAMILY: Record<string, string[]> = {
  Bash: ["Bash", "PowerShell"],
  PowerShell: ["Bash", "PowerShell"],
  Edit: ["Edit", "MultiEdit", "Write", "NotebookEdit"],
  Write: ["Write"],
  MultiEdit: ["MultiEdit"],
  NotebookEdit: ["NotebookEdit"],
  Read: ["Read", "Glob", "Grep", "NotebookRead"],
};

/**
 * Claude's names for what a call does, whichever CLI makes it: agy's `write_file` is a `Write`, Codex's `commandExecution` a
 * `Bash` (T-294). Read from the neutral kind, so a tool that a CLI renames stays covered. For ask / deny only: an allow rule
 * the user gave Claude must not open agy or Codex.
 */
function claudeNames(call: ToolCall): string[] {
  switch (call.kind) {
    case "shell":
      return ["Bash"];
    case "read":
      return ["Read"];
    case "search":
      // Claude has two search tools; the other CLIs' searches are not told apart.
      return ["Glob", "Grep"].includes(call.raw.tool) ? [] : ["Glob", "Grep"];
    case "write":
      return ["Write"];
    case "edit":
      // A move also makes the file it lands on.
      return call.args.moveTo === undefined ? ["Edit"] : ["Edit", "Write"];
    case "fetch":
      return [call.name === "web_search" ? "WebSearch" : "WebFetch"];
    default:
      return [];
  }
}

/** The name a saved ask / deny rule gives the tool of a shell call: the call's own when it is Claude's `Bash` / `PowerShell`, else `Bash`. */
export function denyShellTool(call: ToolCall): string {
  return TOOL_FAMILY.Bash!.includes(call.raw.tool) ? call.raw.tool : "Bash";
}

function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, process.platform === "win32" ? "i" : "");
}

const slash = (p: string) => p.replace(/\\/g, "/");

/** agy may write a Windows path as a URI path: `/C:/x` is `C:/x`. */
const drivePath = (p: string) => (process.platform === "win32" ? p.replace(/^\/(?=[A-Za-z]:[\\/])/, "") : p);

/** Absolute, `/`-separated path pattern for a path specifier (relative = inside the workspace). */
function pathPattern(spec: string, ws: string): string {
  if (spec.startsWith("~/")) return slash(path.join(os.homedir(), spec.slice(2)));
  if (spec.startsWith("//")) return slash(spec.slice(1));
  if (/^[a-zA-Z]:[\\/]/.test(spec)) return slash(spec);
  return `${slash(path.resolve(ws)).replace(/\/$/, "")}/${slash(spec).replace(/^\.?\//, "")}`;
}

/** What a file rule looks at in a shell command: `Edit` and `Write` stop whatever changes the file, a delete or a move too (T-295). */
const SHELL_USE: Record<string, FileUse["kind"]> = { Read: "read", Edit: "write", Write: "write" };

const MANY = 1;
const DEEP = 2;
const ONE = 3;
type Glob = Array<string | number>;

/** A path pattern as characters and wildcards. `shell`: `[ab]` is a wildcard too. */
function globTokens(glob: string, shell: boolean): Glob {
  const out: Glob = [];
  const s = process.platform === "win32" ? glob.toLowerCase() : glob;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    const set = shell && c === "[" ? s.indexOf("]", i + 2) : -1;
    if (c === "*" && s[i + 1] === "*") {
      out.push(DEEP);
      i += s[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") out.push(MANY);
    else if (c === "?") out.push(ONE);
    else if (set > 0 && !s.slice(i, set).includes("/")) {
      out.push(ONE);
      i = set;
    } else out.push(c);
  }
  return out;
}

/**
 * Whether some path fits both patterns. `named`: only when a letter or digit of the argument, after its first `from` characters, is one that the
 * rule spells out: `.e*` for `.env`, not `*.json` for `.env.*` or `*` for `node_modules`.
 */
function canMeet(arg: Glob, rule: Glob, named: boolean, from: number): boolean {
  const m = rule.length;
  if (arg.length * m > 4_000_000) return true;
  // For the rest of both from (i, j): can they meet, and with such a letter?
  let meet: boolean[] = [];
  let letter: boolean[] = [];
  for (let i = arg.length; i >= 0; i--) {
    const now: boolean[] = new Array(m + 1).fill(false);
    const nowLetter: boolean[] = new Array(m + 1).fill(false);
    for (let j = m; j >= 0; j--) {
      const a = arg[i];
      const r = rule[j];
      if (a === undefined && r === undefined) now[j] = true;
      const step = (ok: boolean | undefined, okLetter: boolean | undefined) => {
        if (ok) now[j] = true;
        if (okLetter) nowLetter[j] = true;
      };
      const wildA = a === MANY || a === DEEP;
      const wildR = r === MANY || r === DEEP;
      // A `*` stands for nothing more, or takes one more character of the other side.
      if (wildA) step(meet[j], letter[j]);
      if (wildR) step(now[j + 1], nowLetter[j + 1]);
      if (a === undefined || r === undefined || (wildA && wildR)) continue;
      if (wildA) {
        if (a === DEEP || r !== "/") step(now[j + 1], nowLetter[j + 1]);
      } else if (wildR) {
        if (r === DEEP || a !== "/") step(meet[j], letter[j]);
      } else if (a === r || (a === ONE && r !== "/") || (r === ONE && a !== "/")) {
        const spelled = a === r && i >= from && typeof a === "string" && /[\p{L}\p{N}]/u.test(a);
        step(meet[j + 1], letter[j + 1] || (spelled && meet[j + 1]));
      }
    }
    meet = now;
    letter = nowLetter;
  }
  return (named ? letter[0] : meet[0]) === true;
}

const WILDCARD = /[*?[]/;
/** A last name that stands for everything in the folder. */
const EVERYTHING = /(?:^|\/)\*+(?:\.\*)?$/;

/** Whether a file that a command uses is one of the files of `pattern` (absolute, from `pathPattern`). */
function coversUse(pattern: string, re: RegExp, u: FileUse, root: string): boolean | "unsure" {
  if (u.path === null) return "unsure";
  const p = u.path.replace(/(?<=[^/])\/$/, "");
  // The folder of the rule itself: `ls private`, `rm -rf private` for `private/**`.
  const inFolder = `${p}/\u0001`;
  if (re.test(p) || re.test(inFolder)) return u.sure || "unsure";
  const fold = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s);
  if (u.tree) {
    // A folder around the rule's path: `rm -rf .` takes `./keep.txt` with it.
    const fixed = pattern.slice(0, pattern.search(/[*?]|$/)).replace(pattern.search(/[*?]/) < 0 ? /$/ : /\/[^/]*$/, "");
    if (fold(`${fixed}/`).startsWith(fold(`${p}/`))) return (u.tree === "all" && u.sure) || "unsure";
  }
  // A folder that is deleted or filled may hold files of the rule: `rm -rf src/app` for `src/**/*.ts`.
  const folder = u.tree !== undefined && u.kind === "write" && !WILDCARD.test(p) && !/\.\w+$/.test(p);
  if (!folder && !WILDCARD.test(p)) return false;
  const rule = globTokens(pattern, false);
  const from = fold(p).startsWith(fold(`${root}/`)) ? root.length + 1 : 0;
  // A change of many files asks whenever one of them may be the rule's. Reading many is common: then the wildcard must name a part of it.
  const named = folder || (u.kind === "read" && !/\/\.\*+$/.test(p) && (u.search === true || !EVERYTHING.test(p)));
  // `*.log` is no folder.
  const under = /\.\w+$/.test(p) ? [] : [...(u.search || u.tree ? [inFolder] : []), ...(u.tree ? [`${p}/**`] : [])];
  return [p, ...under].some((a) => canMeet(globTokens(a, true), rule, named, from)) && "unsure";
}

/** Does a shell command (one segment) match a Bash specifier? `npm test:*` = prefix, `*` = wildcard. */
export function shellMatches(spec: string, cmd: string): boolean {
  const c = cmd.trim().replace(/\s+/g, " ");
  if (spec.endsWith(":*")) {
    const prefix = spec.slice(0, -2).trim();
    return c === prefix || c.startsWith(`${prefix} `);
  }
  if (spec.includes("*")) {
    const re = new RegExp(`^${spec.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return re.test(c);
  }
  return c === spec.trim();
}

/** Segments of a shell command as plain text (`a && b | c` → `a`, `b`, `c`). */
export function shellSegments(cmd: string): string[] {
  const inner = unwrapShell(cmd);
  const segs = parseCommand(inner).segments.map((s) => s.tokens.join(" ").trim()).filter(Boolean);
  return segs.length ? segs : [inner.trim()];
}

/** A shell command as the rules see it. */
interface ShellView {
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
function shellView(command: string): ShellView {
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

/** The files of the last command read, as `lastView`. */
let lastFiles: { key: string; uses: FileUse[] } | null = null;

/** Whether the shell command `call` reads (`Read(…)`) or changes (`Edit(…)`, `Write(…)`) a file of the ask / deny rule `rule` (T-295). */
function shellFileMatch(rule: Rule, call: ToolCall): boolean | "unsure" {
  const command = typeof call.args.command === "string" ? call.args.command : "";
  // A command that cannot be read could be about the forbidden file.
  if (!command.trim()) return "unsure";
  const root = slash(path.resolve(call.root ?? call.cwd)).replace(/\/$/, "");
  // Claude has a tool for each shell; the other CLIs do not say which one runs a bare command.
  const shell = call.raw.tool === "Bash" ? "posix" : call.raw.tool === "PowerShell" ? "powershell" : undefined;
  const key = JSON.stringify([command, call.cwd, root, shell]);
  if (lastFiles?.key !== key) lastFiles = { key, uses: fileUses(command, call.cwd, root, (c) => shellView(c).lines, shell) };
  const pattern = pathPattern(rule.specifier!, root);
  const re = globToRegex(pattern);
  let unsure = false;
  for (const u of lastFiles.uses) {
    if (u.kind !== SHELL_USE[rule.tool]) continue;
    const m = coversUse(pattern, re, u, root);
    if (m === true) return true;
    unsure ||= m === "unsure";
  }
  return unsure && "unsure";
}

/** The lines that a shell started by these words runs (`cd src && sh -c "ls; rm x"` → `ls; rm x`; T-265), also from its stdin (`bash <<< 'rm x'`). */
function shellLines(toks: string[]): string[] {
  const start = toks.findIndex((t) => !/^[A-Za-z_]\w*=/.test(t));
  return start < 0 ? [] : shellRuns(toks.slice(start));
}

/**
 * Whether `rule` covers `call`. For shell commands, allow needs every segment to match (so
 * `Bash(npm test:*)` does not allow `npm test && curl x | sh`); ask and deny need any segment.
 * The same for the files of a move. Ask and deny also match by Claude's name for the call (`claudeNames`), and a call that
 * does not say what it is about (a CLI that renamed an argument): it could be the forbidden one.
 * A deny rule that may cover a shell command, but not surely, does not match here: `matchRules` asks instead (T-295).
 */
export function ruleMatches(rule: Rule, call: ToolCall): boolean {
  const m = covers(rule, call);
  return m === "unsure" ? rule.behavior === "ask" : m;
}

function covers(rule: Rule, call: ToolCall): boolean | "unsure" {
  const tool = call.raw.tool;
  if (rule.tool.startsWith("mcp__")) {
    if (!tool.startsWith("mcp__")) return false;
    if (rule.tool === tool) return true;
    const parts = rule.tool.split("__");
    return parts.length === 2 ? tool.startsWith(`${rule.tool}__`) : rule.tool.endsWith("__*") && tool.startsWith(rule.tool.slice(0, -1));
  }
  const tightens = rule.behavior !== "allow";
  if (tightens && call.kind === "shell" && rule.specifier !== undefined && Object.hasOwn(SHELL_USE, rule.tool)) return shellFileMatch(rule, call);
  const names = tightens ? [tool, ...claudeNames(call)] : [tool];
  const family = TOOL_FAMILY[rule.tool] ?? [rule.tool];
  if (!names.some((n) => family.includes(n))) return false;
  const spec = rule.specifier;
  if (spec === undefined) return true;
  if (call.kind === "shell") {
    const command = typeof call.args.command === "string" ? call.args.command : "";
    if (tightens && !command.trim()) return true;
    const { runs, seen } = shellView(command);
    // Allow: every segment must match on its own (a prefix match on the whole line would let
    // `npm test && curl x | sh` through), and a wrapper does not count: every command inside must match.
    // Ask / deny: any segment, any wrapper layer of it, or the whole line.
    if (!tightens) return [...runs].every((r) => shellMatches(spec, r));
    // The command is compared with its blanks folded, so a whole line that "Always deny" saved is too (T-290). Not for allow: no saved rule may gain reach.
    const folded = spec.replace(/\s+/g, " ");
    return [...seen, ...runs].some((t) => shellMatches(folded, t));
  }
  if (names.includes("WebFetch") || names.includes("WebSearch")) {
    const url = typeof call.args.url === "string" ? call.args.url : "";
    if (spec.startsWith("domain:")) {
      try {
        const host = new URL(url).hostname.toLowerCase();
        const d = spec.slice(7).toLowerCase();
        return host === d || host.endsWith(`.${d}`);
      } catch {
        return tightens && names.includes("WebFetch");
      }
    }
    return shellMatches(spec, typeof call.args.query === "string" ? call.args.query : url);
  }
  const files = call.args.moveTo === undefined ? [call.args.path] : [call.args.path, call.args.moveTo];
  const re = globToRegex(pathPattern(spec, call.cwd));
  const hits = (p: unknown) => {
    // A search without a path looks through the whole folder.
    if (typeof p !== "string" || !p) return tightens && call.kind !== "search";
    return re.test(slash(path.resolve(call.cwd, tightens ? drivePath(p) : p)));
  };
  return tightens ? files.some(hits) : files.every(hits);
}

export interface RuleSet {
  rules: Rule[];
  /** Files that could not be read or parsed (shown as warnings, never silently loosened). */
  errors: string[];
}

/**
 * First matching rule by precedence: deny, then ask, then allow. A deny rule that covers the call but not surely comes back as an
 * ask rule; when an ask rule surely matches, that one comes back, with the deny rule in `maybeDeny`.
 */
export function matchRules(set: RuleSet, call: ToolCall): Rule | null {
  let unsure: Rule | null = null;
  const asks = (r: Rule): Rule => ({ ...r, behavior: "ask", unsure: true, written: r.behavior });
  for (const b of ["deny", "ask", "allow"] as const) {
    if (b === "allow" && unsure) return asks(unsure);
    for (const r of set.rules) {
      if (r.behavior !== b) continue;
      const m = covers(r, call);
      if (m === true) return b === "ask" && unsure?.behavior === "deny" ? { ...r, maybeDeny: asks(unsure) } : r;
      if (m === "unsure") unsure ??= r;
    }
  }
  return null;
}

interface RuleFile {
  allow?: unknown;
  ask?: unknown;
  deny?: unknown;
}

function collect(obj: RuleFile | undefined, source: RuleSource, behaviors: RuleBehavior[], out: Rule[], errors: string[], file: string): void {
  for (const b of behaviors) {
    const list = obj?.[b];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      errors.push(`${file}: \`${b}\` must be a list`);
      continue;
    }
    for (const t of list) {
      const r = typeof t === "string" ? parseRule(t, b, source) : null;
      if (r) out.push(r);
      else errors.push(`${file}: not a rule: ${JSON.stringify(t)}`);
    }
  }
}

async function readMaybe(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

export function userRulesFile(home: string): string {
  return path.join(home, "permissions.yaml");
}

export function projectRulesFile(home: string, project: string): string {
  return path.join(home, "projects", project, "permissions.yaml");
}

/** Claude Code's own config folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`). */
export function defaultClaudeDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
}

export function claudeUserSettings(claudeDir: string): string {
  return path.join(claudeDir, "settings.json");
}

/** Where "Always allow" saves rules: the workspace's `.claude/settings.local.json`, shared with the terminal. */
export function claudeLocalSettings(workspace: string): string {
  return path.join(workspace, ".claude", "settings.local.json");
}

/** Whether git tracks `file` (then the repo, not the user, wrote it). False outside git or without git. */
export function gitTracks(file: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("git", ["ls-files", "--error-unmatch", "--", path.basename(file)], { cwd: path.dirname(file), timeout: 10_000, windowsHide: true }, (err) => resolve(!err));
  });
}

function readSettingsRules(text: string, file: string, source: RuleSource, behaviors: RuleBehavior[], rules: Rule[], errors: string[]): void {
  try {
    const perms = (JSON.parse(text.replace(/^﻿/, "")) as { permissions?: RuleFile }).permissions;
    collect(perms, source, behaviors, rules, errors, file);
  } catch {
    errors.push(`${file}: not valid JSON; its rules are not applied`);
  }
}

/** Load every rule that applies to a session in `workspace` of `project`. */
/** `localWorkspace`: where `.claude/settings.local.json` is read (a worktree chat reads its main checkout's, T-228.2). */
export async function loadRules(home: string, project: string, workspace: string, claudeDir: string = defaultClaudeDir(), localWorkspace: string = workspace): Promise<RuleSet> {
  const rules: Rule[] = [];
  const errors: string[] = [];
  for (const [file, source] of [
    [userRulesFile(home), "user"],
    [projectRulesFile(home, project), "project"],
  ] as const) {
    const text = await readMaybe(file);
    if (text === null) continue;
    try {
      collect((parseYaml(text) ?? {}) as RuleFile, source, ["allow", "ask", "deny"], rules, errors, file);
    } catch (e) {
      errors.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const settings = path.join(workspace, ".claude", "settings.json");
  const text = await readMaybe(settings);
  // A repo's `allow` is ignored on purpose: a repo may tighten, never loosen.
  if (text !== null) readSettingsRules(text, settings, "repo", ["ask", "deny"], rules, errors);
  const userFile = claudeUserSettings(claudeDir);
  const userText = await readMaybe(userFile);
  if (userText !== null) readSettingsRules(userText, userFile, "claude-user", ["allow", "ask", "deny"], rules, errors);
  const localFile = claudeLocalSettings(localWorkspace);
  const localText = await readMaybe(localFile);
  if (localText !== null) {
    const tracked = await gitTracks(localFile);
    readSettingsRules(localText, localFile, "claude-local", tracked ? ["ask", "deny"] : ["allow", "ask", "deny"], rules, errors);
  }
  return { rules, errors };
}

/** Add a rule to a rules file (create it if needed); no-op when already present. */
export async function addRule(file: string, behavior: RuleBehavior, text: string): Promise<void> {
  const cur = await readMaybe(file);
  const doc = ((cur ? parseYaml(cur) : null) ?? {}) as Record<string, unknown>;
  const list = Array.isArray(doc[behavior]) ? (doc[behavior] as unknown[]) : [];
  if (list.includes(text)) return;
  doc[behavior] = [...list, text];
  await mkdir(path.dirname(file), { recursive: true });
  const header = cur ? "" : "# 5ilence permission rules (allow / ask / deny), Claude Code syntax. Edit freely.\n";
  await writeFile(file, header + stringifyYaml(doc), "utf8");
}

/** `addClaudeRule` refused a settings file that is not a JSON object: nothing was written (T-206). */
export class RuleFileError extends Error {
  readonly reason = "invalid_json" as const;
  constructor(readonly file: string) {
    super(`${file} is not valid JSON`);
  }
}

/**
 * Add a rule to a Claude settings file (`permissions.allow|deny`), keeping every other key. Refuses
 * a file that is not valid JSON rather than overwrite it (`RuleFileError`, which never quotes the file).
 */
export async function addClaudeRule(file: string, behavior: RuleBehavior, text: string): Promise<void> {
  const cur = await readMaybe(file);
  let doc: Record<string, unknown> = {};
  if (cur !== null && cur.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(cur.replace(/^﻿/, ""));
    } catch {
      throw new RuleFileError(file);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new RuleFileError(file);
    doc = parsed as Record<string, unknown>;
  }
  const perms = doc.permissions && typeof doc.permissions === "object" && !Array.isArray(doc.permissions) ? (doc.permissions as Record<string, unknown>) : {};
  const list = Array.isArray(perms[behavior]) ? (perms[behavior] as unknown[]) : [];
  if (list.includes(text)) return;
  doc.permissions = { ...perms, [behavior]: [...list, text] };
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(doc, null, 2)}
`, "utf8");
}

/**
 * The rule "Always allow" / "Deny always" would save for this call: `Bash(npm install:*)` from the
 * Risk Engine's shell pattern, the tool for MCP/fetch. Files: allow covers the file's folder
 * (`Edit(src/**)`), or only the file when it sits at the project root (`Edit(./package.json)`), where the
 * folder would be the whole project (T-211); deny always names that file only (`Read(./.env)`, T-210).
 * Deny is saved in Claude's names, so it holds for every CLI. Allow holds only for the CLI's own tool name: agy and Codex
 * get a rule for commands (`run_command(npm test:*)`) and none for files, where `Edit(src/**)` would only open Claude (T-294).
 */
export function ruleFor(call: ToolCall, shellPattern: string | null, behavior: "allow" | "deny" = "allow"): string | null {
  const tool = call.raw.tool;
  if (call.kind === "shell") {
    if (!shellPattern) return null;
    const text = `${behavior === "deny" ? denyShellTool(call) : tool}(${shellPattern.replace(/ \*$/, ":*")})`;
    // A rule that does not cover this very call would be saved for nothing (T-290).
    const rule = parseRule(text, behavior, "project");
    return rule && ruleMatches(rule, call) ? text : null;
  }
  if (call.kind === "write" || call.kind === "edit" || call.kind === "read" || call.kind === "search") {
    const p = typeof call.args.path === "string" ? drivePath(call.args.path) : "";
    if (!p) return null;
    const rel = slash(path.relative(call.cwd, path.resolve(call.cwd, p)));
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const family = call.kind === "write" || call.kind === "edit" ? "Edit" : "Read";
    if (behavior === "allow" && !TOOL_FAMILY[family]!.includes(tool)) return null;
    // The workspace itself, or a search: its path is usually a folder, which a rule for one file would not cover.
    const folder = !rel || call.kind === "search";
    // Claude Code would read glob characters as a pattern: no exact rule.
    const exact = /[*?[\]]/.test(rel) ? null : `${family}(./${rel})`;
    if (behavior === "deny") return folder ? null : exact;
    const dir = path.posix.dirname(rel);
    if (dir !== ".") return `${family}(${dir}/**)`;
    return folder ? `${family}(**)` : exact;
  }
  if (tool === "WebFetch" || (behavior === "deny" && call.name === "web_fetch")) {
    try {
      return `WebFetch(domain:${new URL(String(call.args.url)).hostname})`;
    } catch {
      return null;
    }
  }
  // `browser_open` is never remembered: a rule cannot name a port, so it would open every local
  // server; a localhost origin is approved once per chat instead (T-152.1).
  // `browser_open_app` likewise: a rule cannot name the app, so it would run any of them (T-152.3).
  if (call.kind === "agent" && (call.name === "browser_open" || call.name === "browser_open_app")) return null;
  if (tool.startsWith("mcp__")) return tool;
  return null;
}
