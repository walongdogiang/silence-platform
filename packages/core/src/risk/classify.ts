// Risk Engine: classifies a tool call into a tier with reason codes.
// Ported from the Rust Engine, removed in T-035 (spec docs/security/permissions.md, codes in
// docs/security/risk-catalog.md). Rules only ever raise a tier; anything unknown is at least `ask`.
// Pure apart from reading `.git` files to tell whether a push lands on the default branch.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse, programName } from "./command.js";
import { type FileUse, fileUses, type MoreUses } from "./fileUses.js";
import { settingStarts } from "./gitConfig.js";
import { aimsAt, canName, expandBraces, hasWildcard, mayBe, shortName, spellsName } from "./globs.js";
import { bunRuns, type BunRun, inlineCode, MAX_NAMES, pythonModules, remoteCode, rubyGem, runsModules, runtimeCommands } from "./inline.js";
import { policy, TIER_ORDER, tierOf, type CommandRule, type Tier } from "./policy.js";
import { shellView } from "./shellView.js";
import { asLine, assignmentRuns, beyondReading, callsMethod, expandedWords, isOwnShell, powershellWords, type ReadCall, runsVariable } from "./reads.js";
import { type SecretArg, secretArgs } from "./secretArgs.js";
import { grepTree, secretScan, type TreeRead } from "./secretTrees.js";
import { plainlyReads, skillReader } from "./skills.js";
import type { Shell } from "./shellVars.js";
import { aroundShell, dashC, insideLimit, insideReadings, inTicks, isKnown, namesScript, otherReadings, passesOver, posixInner, runsEncoded, shellRuns, splitLines, stdinCode, unwrapShell, writtenOut } from "./unwrap.js";
import { inWorktrees, losesWorktrees } from "./worktreeLoss.js";
import { ASSIGNMENT, isWrapper, requote, unwrapWrapper } from "./wrappers.js";

export interface RiskCtx {
  workspace: string;
  /** This turn already ingested external content (MCP / network output). */
  tainted: boolean;
  /** For `mcp__*` calls: the server marked the tool `readOnlyHint`. */
  mcpReadOnly: boolean;
  /** The arguments as the AI sent them (`ToolCall.raw.input`): `args` leaves out what a call is not judged by, such as a second query (T-379.2). */
  sent?: unknown;
  /** Localhost origins this chat already let `browser_open` reach (T-152.1); missing = none. */
  browserOrigins?: ReadonlySet<string>;
  /** Electron apps (`appKey`) this chat already let `browser_open_app` run (T-152.3); missing = none. */
  appPaths?: ReadonlySet<string>;
  /**
   * The chat's own folder (`<core data>/chats/<chat id>`, T-226): reading it is not "outside the workspace",
   * writing into it or any other chat's folder is blocked (`POLICY_TAMPER`). Missing = no chat folder known.
   */
  chatDir?: string;
  /**
   * The core's data folder (`coreDataDir()`, T-232): the decision log, audit, approval files and agy's own folder.
   * Writing into it is blocked (`POLICY_TAMPER`), reading it is an ordinary outside-the-workspace read.
   * Missing = no core folder known; the name marks below still apply.
   */
  coreDir?: string;
  /**
   * The file this read or write names is the CLI's own for this chat (`ToolCall.ownFile`, T-255, T-262): bookkeeping, like
   * its to-do list. The adapter checked the path; the only way past `POLICY_TAMPER` for a file in `coreDir`.
   */
  ownFile?: true;
  /**
   * Skill folders of the AI that makes this call (`skills.ts::skillDirs`, T-333): reading them is not "outside the workspace", for a
   * command only when the whole line does nothing but read (`plainlyReads`). Every other use is judged as if they were not given.
   */
  skillDirs?: readonly string[];
  /**
   * The shell that runs the command, when the call says so: only then is it sure what `$x` inside a longer word stands for. `direct`: the
   * CLI starts the program itself (Codex starts PowerShell with one script), no shell reads the line before.
   */
  shell?: Shell | "direct";
  /**
   * An away job (T-280.3): the command runs in the sandbox, whose folders belong to the AI. `roots` = the folders it can
   * reach there. Judged by text alone: this process never opens a path in there, the AI may have turned it into a link.
   * Do not pass `chatDir` or `coreDir` with it: they look at the disk.
   */
  away?: { roots: string[] };
}

/** Ports of debuggers and daemons a page must never reach: Chrome DevTools, Node inspector, Docker API. */
const DEBUG_PORTS = new Set(["9222", "9229", "2375"]);

const higher = (a: Tier, b: Tier) => TIER_ORDER[a] > TIER_ORDER[b];

/** Codes of a command the parser could not see into: a downloader in command position still taints (T-203). */
const OPAQUE_CODES = ["INLINE_CODE", "UNPARSED", "DYNAMIC_EXEC"];
/** Codes of a program that may run its arguments (a script, an unknown tool): a downloader argument taints. Wrappers (`timeout`, `xargs`) are looked through (T-239). */
const RUNNER_CODES = ["UNKNOWN_COMMAND", "RUN_SCRIPT", "ENV_READ"];
/**
 * Flags that change nothing about where `curl` / `Invoke-WebRequest` connects. curl flags are case-sensitive
 * (`-x` is a proxy, `-X` the method); PowerShell parameters are not, so they are kept lowercase.
 */
const LOCAL_FLAGS = new Set(["-s", "-S", "-f", "-i", "-I", "-v", "-sS", "-fsS", "-sSf", "-fs", "-sf", "--silent", "--show-error", "--fail", "--include", "--head", "--verbose"]);
const LOCAL_VALUE_FLAGS = new Set(["-X", "--request", "-o", "--output", "-w", "--write-out", "-m", "--max-time", "--connect-timeout", "-d", "--data", "--data-raw", "--json", "-H", "--header"]);
const LOCAL_PS_FLAGS = new Set(["-usebasicparsing", "-uri"]);
const LOCAL_PS_VALUE_FLAGS = new Set(["-method", "-timeoutsec", "-outfile", "-body", "-contenttype"]);
/** `localhost:3000/health`: curl reads a bare host as http. */
const BARE_LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/\S*)?$/i;

/**
 * The network command's arguments name only this machine (T-203): loopback URLs and flags from
 * `LOCAL_FLAGS` / `LOCAL_VALUE_FLAGS`. Anything else (a second host, `-x`, `--resolve`, `-K`, `-L`) may reach out.
 */
function localOnly(toks: string[]): boolean {
  let urls = 0;
  for (let i = 1; i < toks.length; i++) {
    const t = toks[i]!.replace(/^["']|["']$/g, "");
    const f = t.toLowerCase();
    if (isLocalUrl(t) || BARE_LOOPBACK.test(t)) urls++;
    else if (LOCAL_FLAGS.has(t) || LOCAL_PS_FLAGS.has(f)) continue;
    else if ((LOCAL_VALUE_FLAGS.has(t) || LOCAL_PS_VALUE_FLAGS.has(f)) && i + 1 < toks.length && !toks[i + 1]!.includes("://")) i++;
    else return false;
  }
  return urls > 0;
}

export class Verdict {
  tier: Tier = "auto";
  /** Reason codes, highest tier first. Never empty after `finish`. */
  codes: string[] = [];
  /** Hosts named by URL in network commands, lowercase. */
  netHosts: string[] = [];
  /** A network command whose target could not be read from its arguments. */
  netUnknown = false;
  /** A downloader named inside code the parser cannot see into (`powershell -NoProfile … -Command "iwr …"`), T-203. */
  fetchHidden = false;
  /** A network command reaches more than this machine, or cannot be shown not to (`localOnly`), T-203. */
  netNotLocal = false;
  /** Away job (T-280.3): the folders inside the wall, normalized. Set = judge by text alone (`RiskCtx.away`). */
  away: string[] | null = null;
  /** A path of the call was let through as a file of a skill (`RiskCtx.skillDirs`). */
  skillRead = false;
  /** Where the arguments hold what looks like a secret (`SECRET_ARG`). */
  secretArgs: SecretArg[] = [];

  add(code: string): void {
    const t = tierOf(code);
    if (higher(t, this.tier)) this.tier = t;
    if (!this.codes.includes(code)) this.codes.push(code);
  }

  finish(): this {
    // `SECRET_ARG` before the others of its tier: the card has the first one as its title, and "calls an MCP server" would hide it.
    const leads = (c: string) => Number(c === "SECRET_ARG");
    this.codes.sort((a, b) => TIER_ORDER[tierOf(b)] - TIER_ORDER[tierOf(a)] || leads(b) - leads(a) || (a < b ? -1 : a > b ? 1 : 0));
    if (this.codes.length === 0) this.add("UNKNOWN_TOOL");
    return this;
  }

  /** Code that decides the tier (first, highest). */
  primary(): string {
    return this.codes[0] ?? "UNKNOWN_TOOL";
  }

  /** A remembered allowlist entry may not cover this call (always re-ask). */
  neverRemember(): boolean {
    return this.tier === "block" || this.codes.some((c) => policy().never_remember.includes(c));
  }

  /**
   * Running this feeds outside content to the model (MCP output, fetched URLs): the chat gets tainted.
   * A network command whose every target is this machine (`curl http://localhost:3000`) does not (T-203).
   */
  bringsExternalContent(): boolean {
    if (this.fetchHidden) return true;
    const codes = this.codes.filter((c) => policy().taint_codes.includes(c));
    if (codes.length === 0) return false;
    return !(codes.every((c) => c === "NET_ACCESS") && !this.netNotLocal);
  }

  /** Codes at the decisive tier and above: what the user needs to read. */
  shownCodes(): string[] {
    const floor = higher(this.tier, "ask") ? this.tier : "ask";
    const top = this.codes.filter((c) => TIER_ORDER[tierOf(c)] >= TIER_ORDER[floor] && policy().codes[c]);
    return top.length ? top : this.codes.slice(0, 1);
  }

  /** Message the model sees when the call is blocked (English hint, fixed text). */
  blockMessage(): string {
    const code = this.primary();
    const hint = policy().codes[code]?.hint ?? "";
    return `blocked by policy (${code}): ${hint} Do not retry this command; tell the user what you wanted to do.`;
  }

  /** Short Vietnamese title of the decisive reason. */
  title(): string {
    return policy().codes[this.primary()]?.title ?? "";
  }

  /** Shape the permission card uses (`PermissionRisk` in the protocol). */
  toRisk(pattern?: string): { tier: Tier; reasons: Array<{ code: string; title: string; detail: string }>; pattern?: string; secret_args?: SecretArg[] } {
    return {
      tier: this.tier,
      reasons: this.shownCodes().map((c) => ({ code: c, title: policy().codes[c]?.title ?? "", detail: policy().codes[c]?.detail ?? "" })),
      ...(pattern ? { pattern } : {}),
      ...(this.secretArgs.length ? { secret_args: this.secretArgs } : {}),
    };
  }
}

/** Classify one tool call (neutral tool names, see docs/adapters/claude-sdk.md). */
export function classify(tool: string, args: Record<string, unknown>, ctx: RiskCtx): Verdict {
  const v = new Verdict();
  roots.clear();
  const skills = ctx.skillDirs?.length ? skillReader(ctx.skillDirs) : undefined;
  if (ctx.away) v.away = ctx.away.roots.map((r) => normalize(r));
  const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  if (ctx.ownFile && ["read", "write", "edit"].includes(tool)) {
    v.add("INTERNAL");
    return v.finish();
  }
  switch (tool) {
    case "shell":
    case "proc_start": {
      // The command inside a shell wrapper (`powershell -Command '…'`) is what gets judged; other ways to read the line are judged on top of it (T-256, T-265).
      const line = unwrapShell(str("command"));
      const known = ctx.shell === "direct" ? undefined : ctx.shell;
      const around = v.away ? null : aroundShell(str("command"), known === "posix", ctx.shell !== "direct");
      const shell = around ? around.reads : known;
      const cx: Judging = { ws: ctx.workspace, v, shell: known, chatDir: ctx.chatDir, coreDir: ctx.coreDir, skills: skills && plainlyReads(str("command")) ? skills : undefined, judged: new Map(), expanded: new Map(), dirs: [ctx.workspace], lookups: 300, scripts: new Map(), ticked: new Set(), started: new Set(), late: new Set(), dashed: new Map(), disk: { asked: false, lost: false }, left: insideLimit(str("command")), reads: secretScan(isSecret) };
      classifyCommand(line, cx, !!posixInner(line), shell);
      for (const other of otherReadings(str("command"))) classifyCommand(other, cx, false, shell);
      if (around) {
        if (around.unsure) cx.late.add("UNPARSED");
        if (ownShell(around.exe, ctx.workspace)) v.add("UNKNOWN_COMMAND");
        for (const l of around.lines) classifyCommand(l, cx, false, shell);
      }
      for (const command of [str("command"), ...cx.started]) judgeWrites(command, cx);
      if (cx.disk.asked && (v.codes.some((c) => !policy().read_only_shell.includes(c)) || parse(str("command")).redirects.length > 0)) cx.late.add("UNPARSED");
      for (const c of cx.late) v.add(c);
      // A second wall behind `plainlyReads`: what was judged above to do more than read gets no skill.
      if (v.skillRead && !v.codes.every((c) => policy().read_only_shell.includes(c))) v.add("FS_OUTSIDE_WS");
      if (ctx.tainted && TIER_ORDER[v.tier] < TIER_ORDER.ask) v.add("TAINTED_CONTEXT");
      break;
    }
    case "read":
    case "outline":
    case "glob":
    case "grep":
    case "view_image":
    case "git_status":
    case "git_diff":
    case "skill": {
      v.add("READ_WS");
      // The pattern of a `glob` can lead out of the folder it starts in.
      if (tool === "glob") {
        for (const p of globRoots(str("pattern"), str("path"))) {
          if (p === null) v.add("FS_OUTSIDE_WS");
          else checkPath(p, ctx.workspace, "read", v, { dir: ctx.chatDir, reads: true, ...(/[~$:]|\.\./.test(p.replace(/^[A-Za-z]:/, "")) ? {} : { skills }) }, ctx.coreDir);
        }
      }
      if (tool === "grep") {
        const masks = expandBraces(str("glob")).split(/[\s,]+/).filter(Boolean);
        const dir = resolvePath(str("path").trim() || ".", ctx.workspace, true);
        // The names that a search looks into; `!x` leaves them out.
        if (masks.some((g) => !g.startsWith("!") && g.toLowerCase().split(/[\\/]/).some(namesSecret))) v.add("SECRET_READ");
        // Another folder asks anyway, and is not looked at. An away job never looks at the disk.
        else if (v.away === null && dir !== null && inProject(normalize(dir), normalize(ctx.workspace)) && secretScan(isSecret)(grepTree(dir, ctx.workspace, masks, str("type").toLowerCase()), true)) v.add("SECRET_READ");
      }
      const leaves = tool === "glob" && /[{}~$:]|\.\.|^[\\/]/.test(str("pattern"));
      for (const p of argPaths(args)) checkPath(p, ctx.workspace, "read", v, { dir: ctx.chatDir, reads: true, ...(leaves ? {} : { skills }) }, ctx.coreDir);
      break;
    }
    case "write":
    case "edit":
      v.add("WRITE_WS");
      for (const p of argPaths(args)) checkPath(p, ctx.workspace, "write", v, ctx.chatDir ? { dir: ctx.chatDir, reads: false } : undefined, ctx.coreDir);
      break;
    case "http_check":
      v.add(isLocalUrl(str("url")) ? "LOCAL_HTTP" : "HTTP_NOT_LOCAL");
      break;
    case "browser_open": {
      // T-152.1: a localhost origin is asked once per chat (another project's server, a local admin
      // page); debugger ports and paths to secret files (`/.env`) are judged on their own.
      const url = str("url");
      const origin = localOrigin(url);
      if (!origin) {
        v.add("BROWSER_NOT_LOCAL");
        break;
      }
      const u = new URL(url);
      if (DEBUG_PORTS.has(u.port)) v.add("BROWSER_DEBUG_PORT");
      if (isSecret(safeDecode(u.pathname))) v.add("SECRET_READ");
      v.add(ctx.browserOrigins?.has(origin) ? "LOCAL_BROWSER" : "LOCAL_BROWSER_NEW_PORT");
      break;
    }
    case "browser_open_app": {
      // T-152.3: running the project's Electron app is running its code (like `node main.js`),
      // with a window on screen: asked once per app per chat, and again when the turn is tainted.
      const app = appKey(args.path, ctx.workspace);
      if (app === null) v.add("FS_OUTSIDE_WS");
      v.add(app !== null && ctx.appPaths?.has(app) ? "LOCAL_APP" : "LOCAL_APP_NEW");
      if (ctx.tainted && TIER_ORDER[v.tier] < TIER_ORDER.ask) v.add("TAINTED_CONTEXT");
      break;
    }
    case "browser_act":
      v.add("LOCAL_BROWSER");
      break;
    case "browser_snapshot":
    case "browser_console":
    case "browser_network":
    case "browser_close":
    case "browser_screenshot":
    case "browser_export_test":
    case "submit_plan":
    case "suggest_mode":
    case "task":
    // Core `delegate` (ADR 0007): the child's own calls are judged one by one; the manager asks in Manual.
    case "delegate":
    case "update_todos":
    // The core's own list of steps (T-348): only changes what the user sees.
    case "update_steps":
    // Buttons under its answer (T-390): the same.
    case "suggest_replies":
    // Which account the chat runs on: an email the AI's provider knows already.
    case "current_account":
    case "proc_logs":
    case "proc_list":
    case "proc_stop":
    // Claude Code tools that only talk to the session itself (docs/adapters/claude-sdk.md).
    case "ask_user":
    case "enter_plan":
    case "tool_search":
    case "list_agents":
    case "send_message":
    case "report_findings":
    case "schedule_wakeup":
    case "code_intel":
      v.add("INTERNAL");
      break;
    // A call whose parts are missing or contradict each other (`backends/acp/toolMap.ts`): nobody can judge it, so the user reads it.
    case "unreadable":
      v.add("UNREADABLE_CALL");
      // Where it goes is not known either: a key in it counts as sent (T-379.3).
      v.secretArgs = secretArgs(ctx.sent);
      if (v.secretArgs.length) v.add("SECRET_ARG");
      break;
    default:
      if (tool.startsWith("mcp__")) v.add(ctx.mcpReadOnly ? "MCP_READ" : "MCP_CALL");
      else v.add("UNKNOWN_TOOL");
      // All of this may leave the machine: MCP under any name, web pages, tools nobody knows (T-379.2).
      v.secretArgs = secretArgs(ctx.sent);
      if (!v.secretArgs.length) v.secretArgs = secretArgs(args);
      if (v.secretArgs.length) v.add("SECRET_ARG");
  }
  return v.finish();
}

/** `http(s)://localhost|127.0.0.1|[::1][:port]/…` only (same rule as the Engine's `local_url`). */
export function isLocalUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname.toLowerCase());
}

/** `http://localhost:5173` for a URL `isLocalUrl` accepts, otherwise null. */
export function localOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || !isLocalUrl(raw)) return null;
  return new URL(raw.trim()).origin.toLowerCase();
}

/**
 * The app `browser_open_app` would run: its folder or main file (`path`, default the workspace),
 * as a normalized absolute path inside the workspace; null when outside or unknowable.
 */
export function appKey(raw: unknown, ws: string): string | null {
  const p = typeof raw === "string" && raw.trim() ? raw.trim() : ".";
  const abs = resolvePath(p, ws);
  return abs !== null && inProject(abs, normalize(ws)) ? abs : null;
}

/** `%2Eenv` → `.env`; a malformed escape keeps the raw text. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function argPaths(args: Record<string, unknown>): string[] {
  // `moveTo`: where a move lands (agy `move`, Codex `move_path`) is written to like any other path.
  return ["path", "file", "target", "moveTo"]
    .map((k) => args[k])
    .filter((s): s is string => typeof s === "string" && s.trim() !== "");
}

/** The folders that the pattern of a `glob` starts in, seen from `dir`; null = it goes up after a wildcard, where nobody can follow it (T-341). */
function globRoots(pattern: string, dir: string): Array<string | null> {
  // `expandBraces` reads a command: a blank would end the word.
  const each = expandBraces(pattern.replace(/\s/g, "\u0001")).split(" ").map((p) => p.replace(/\u0001/g, " ").replace(/\\/g, "/"));
  return each.map((p) => {
    const parts = p.split("/");
    const wild = parts.findIndex((n) => hasWildcard(n) || /[{}!]/.test(n));
    const up = (n: string) => /^\.\.+\s*$/.test(n);
    // More braces than are written out stay as they are.
    if ((wild >= 0 && parts.slice(wild).some(up)) || /\{[^}]*,/.test(p)) return null;
    // `[.][.]/x`, `@(..)/x`, `$HOME/x`, `file:///x`: whether these lead out is up to the program that reads the pattern.
    if (parts.some((n) => !up(n) && /^\W*\.\W*\.\W*$/.test(n) && /[[(]/.test(n)) || /^\$|^\w{2,}:/.test(p)) return null;
    const from = parts.slice(0, wild >= 0 ? wild : up(parts.at(-1)!) ? undefined : -1).join("/");
    if (/^(?:\/|[A-Za-z]:|~)/.test(p)) return `${from}/`;
    return [dir || ".", from].filter(Boolean).join("/");
  });
}

type PathUse = "read" | "write" | { delete: { recursive: boolean } };

/**
 * Folders outside the workspace that are open to reading: `dir` = the chat's own folder (T-226), `skills` = the skill folders of the AI
 * (T-333). `reads` = this use only reads (a read tool, or a named reading command such as `Get-Content`), the only use they are open to.
 */
interface ChatAccess {
  dir?: string | undefined;
  skills?: ((p: string) => boolean) | undefined;
  reads: boolean;
}

/** Programs that only read the files they are given; a chat or skill folder is open to these and nothing else (T-226). */
const READERS = new Set(["get-content", "get-childitem", "get-item", "test-path", "select-string", "findstr", "rg", "grep", "head", "tail", "wc"]);
/** Where the core keeps chats under its data dir; seen in a path that cannot be resolved (`$env:LOCALAPPDATA\silence\core\chats\…`). */
const CHATS_MARK = "silence/core/chats";

/** `realOf` of the folders that every path of a call is compared with; emptied by each `classify`. */
const roots = new Map<string, string>();
function rootOf(dir: string): string {
  let real = roots.get(dir);
  if (real === undefined) roots.set(dir, (real = realOf(normalize(dir, true))));
  return real;
}

/** Absolute `p` as the file system sees it: links and short names resolved as far as the path exists. */
function realOf(abs: string): string {
  let cur = abs;
  const rest: string[] = [];
  for (;;) {
    try {
      return normalize(path.join(realpathSync.native(cur), ...rest.reverse()));
    } catch {
      const i = cur.lastIndexOf("/");
      if (i <= 0 || /^[a-zA-Z]:$/.test(cur.slice(0, i))) return normalize(abs);
      rest.push(cur.slice(i + 1));
      cur = cur.slice(0, i);
    }
  }
}

/** The chat's own folder and the folder of all chats, as written and as the file system sees them. */
function chatScope(chatDir: string) {
  const own = normalize(chatDir);
  const ownReal = rootOf(chatDir);
  const up = (s: string) => s.slice(0, Math.max(s.lastIndexOf("/"), 0));
  return { own, ownReal, chats: up(own), chatsReal: up(ownReal) };
}

/** `p0` is in the folder of any chat (T-226). Only called for a use that writes. */
function inChats(p0: string, norm: string, ws: string, chatDir: string | undefined): boolean {
  if (norm.includes(`${CHATS_MARK}/`) || norm.endsWith(CHATS_MARK)) return true;
  const abs = resolvePath(p0, ws);
  if (chatDir === undefined || abs === null) return false;
  const s = chatScope(chatDir);
  return mayReach(abs, s.chats) || mayReach(realOf(resolvePath(p0, ws, true)!), s.chatsReal);
}

/** Where the core keeps its data (`%LOCALAPPDATA%/silence/core`), as seen in a path written as `$LOCALAPPDATA/silence/core/x` or `~/…`, plus the variable that moves it. */
const CORE_MARK = /(^|\/)silence\/core(\/|$)/;
const CORE_VAR = "silence_core_data";

/**
 * `p0` is in the core's data folder (T-232): by its name (any path, resolvable or not: `$LOCALAPPDATA/silence/core/audit.jsonl`
 * counts as a workspace path to `resolvePath`), or by where it lands (links and short names resolved). Only called for a use that
 * writes. `node_modules/@silence/core` is not it: the mark needs a `/` before `silence`. A workspace that sits inside the core
 * folder (`SILENCE_CORE_DATA` set to a parent of the repo) is left alone, or no write would ever be allowed there.
 */
function inCoreData(p0: string, norm: string, ws: string, coreDir: string | undefined): boolean {
  if (CORE_MARK.test(norm) || norm.includes(CORE_VAR)) return true;
  if (coreDir === undefined) return false;
  const abs = resolvePath(p0, ws);
  if (abs === null) return false;
  const root = normalize(coreDir);
  if (withinDir(normalize(ws), root)) return false;
  return mayReach(abs, root) || mayReach(realOf(resolvePath(p0, ws, true)!), rootOf(coreDir));
}

/** `p0` is in the chat's own folder, by its name and by where the file system puts it (a link out of it does not count). */
function inOwnChat(abs: string, p0: string, ws: string, chatDir: string): boolean {
  const s = chatScope(chatDir);
  return withinDir(abs, s.own) && withinDir(realOf(resolvePath(p0, ws, true)!), s.ownReal);
}

/**
 * Away job (T-280.3): `p0` (resolved: `abs`) does not surely lead out of the sandbox, so it is left to the wall. Unknowable
 * paths (`~/x`, `$TEMP/x`) are the sandbox account's own; `/tmp`, `/dev`, `/usr` are Git Bash's tree; `\\\\host\\share` is outside.
 */
function insideWall(p0: string, abs: string | null, v: Verdict): boolean {
  if (!v.away || /^[\\/]{2}[^\\/]+[\\/]/.test(p0)) return false;
  if (abs === null || abs.startsWith("/")) return true;
  return v.away.some((r) => withinDir(abs, r));
}

/** Away job: deleting this whole folder would take the job's own copy or the sign-ins with it (`~`, `$HOME`, `..`, a root). */
function losesTheJob(p0: string, abs: string | null, ws: string, v: Verdict): boolean {
  if (abs === null) return /^(~|\$[^\\/]+|%[^%]+%)[\\/]*\*?$/.test(p0);
  return abs === "/" || withinDir(normalize(ws), abs) || v.away!.includes(abs);
}

/**
 * A shell word as Git Bash reads it, where a backslash escapes (`Parsed.unescaped`): `.claude/settings.l\ocal.json` and `.e\nv` name the
 * protected file, `C\:/x` leaves the workspace. Only what that reading names for sure is checked: `src\a.ts` is `srca.ts` there (T-285).
 */
function checkEscaped(typed: string, word: string, ws: string, how: PathUse, v: Verdict, chat?: ChatAccess, coreDir?: string): void {
  // A full Windows path (`C:\x`, `\\host\x`) is not meant for Git Bash.
  if (/^(?:[A-Za-z]:|\\)\\/.test(typed)) return;
  const leaves = (p: string) => /^(?:[A-Za-z]:\/|[/~])|(?:^|\/)\.\.(?:\/|$)/.test(p);
  const parts = [word.replace(/^@/, ""), ...word.split("=").slice(1), gluedValue(word, "") ?? ""].filter(Boolean);
  for (const p of new Set(parts)) {
    if (leaves(p) && !leaves(typed)) checkPath(p, ws, how, v, chat, coreDir);
    else if (how !== "read" && isPolicyFile(p, ws, chat, coreDir, v.away !== null)) v.add("POLICY_TAMPER");
    if (isSecret(p)) v.add("SECRET_READ");
  }
}

/** The home folder at the start of a path. */
const HOME = /^(?:~|\$home|\$\{home\}|\$(?:env:)?userprofile|\$\{(?:env:)?userprofile\}|%userprofile%)(?=[\\/])/i;

/** Names of the permission files, folder by folder, wherever they are: `null` = any folder. */
const policyNames = (): Array<Array<string | null>> => [
  [".claude", "settings.local.json"],
  // An added Claude account's copy of the user's settings (T-227.3).
  [".claude-accounts", null, "settings.json"],
  // An added Codex account's copy of the user's settings (T-418.1).
  [".codex-accounts", null, "config.toml"],
  [".codex-accounts", null, "hooks.json"],
  [".silence", "projects", null, "permissions.yaml"],
  [".silence", "projects", null, "verify.yaml"],
  ...policy().policy_files.map((f) => f.split("/")),
];

/** The permission files of the workspace and the home folder, name by name, and the path that shows they are there (of a project's: the folder of all). */
function knownPolicyFiles(ws: string): Array<{ names: Array<string | null>; probe: string }> {
  const at = (dir: string, all: Array<Array<string | null>>) =>
    // Capitals kept in `probe`: the disk may tell them apart.
    all.map((n) => ({ names: [...normalize(dir).split("/"), ...n], probe: [dir, ...n.slice(0, n.includes(null) ? n.indexOf(null) : undefined)].join("/") }));
  return [...at(ws, policyNames()), ...at(os.homedir(), [...policyNames(), [".claude", "settings.json"]])];
}

/**
 * A path with wildcards (`.claude/settings.loc?l.json`, `.cl*\/*`) that can stand for a file `isPolicyFile` protects (T-302): the shell puts the
 * full name in its place. One that spells out no piece of the name (`src/*\/*.json`) counts only when it reaches a permission file
 * that is there, of this workspace or the home folder; an away job never looks at the disk.
 */
function globHitsPolicyFile(p0: string, norm: string, ws: string, away: boolean): boolean {
  const parts = norm.split("/");
  const abs = resolvePath(p0.replace(HOME, () => os.homedir()), ws);
  const outside = abs === null || !withinDir(abs, normalize(ws));
  const tail = (n: Array<string | null>) => parts.slice(-n.length);
  // A folder of ours must be spelled (`silence`, not `core`), or the one name no other program uses: `k8s/*\/network.json` is about something else.
  const aimed = (t: string[]) => t.slice(0, Math.max(1, t.length - 2)).some(spellsName) || t.at(-1)!.startsWith("settings.l");
  if ([...policyNames(), ...(outside ? [[".claude", "settings.json"]] : [])].some((n) => canName(tail(n), n) && aimed(tail(n)))) return true;
  // The core's data by its name, for a path that may be anywhere (`$X/silenc?/core/x`).
  if (abs === null) return parts.some((_, i) => canName(parts.slice(i, i + 2), ["silence", "core"]) && spellsName(parts[i]!));
  const whole = abs.split("/");
  const config = process.env.CLAUDE_CONFIG_DIR;
  return (!!config && canName(whole, normalize(path.join(config, "settings.json")).split("/"))) || knownPolicyFiles(ws).some((f) => canName(whole, f.names) && (away || existsSync(f.probe)));
}

/**
 * `p` without what Windows drops from a name: dots and blanks at its end, and a stream (`settings.local.json::$DATA` is the file itself). Not
 * only on Windows: a rule may be too strict.
 */
function plainNames(p: string): string {
  if (!/[. ](?:[\\/]|$)|:/.test(p)) return p;
  return p.split(/([\\/])/).map((s) => (/^\$|^\.*$|^[A-Za-z]:/.test(s) ? s : s.replace(/(?<=..):.*$/s, "").replace(/(?<=[^. ])[. ]+$/, ""))).join("");
}

/** `p0` leads to a permission file through a link or a short name (`CLAUDE~1\\SETTIN~1.JSO`) that is there now (T-315). */
function linksToPolicyFile(p0: string, ws: string, chat?: ChatAccess, coreDir?: string): boolean {
  // No file has a path that long.
  if (p0.length > 4000) return false;
  const abs = resolvePath(p0.replace(HOME, () => os.homedir()), ws, true);
  // A share is not looked at: that would go over the network.
  if (abs === null || /^[\\/]{2}/.test(p0)) return false;
  const real = realOf(abs);
  if (real === normalize(abs)) return false;
  // Everything as the disk has it, the workspace may be behind a link itself. In it only the path from there counts: a folder above it may be called `silence`.
  const home = rootOf(ws);
  const file = withinDir(real, home) ? `.${real.slice(home.length)}` : real;
  return namesPolicyFile(file, normalize(file), home, chat, coreDir === undefined ? undefined : rootOf(coreDir));
}

/** `p0` names a file that only the core or the user may write: permission rules, verify commands, chat records, the core's data. */
function isPolicyFile(p0: string, ws: string, chat?: ChatAccess, coreDir?: string, away = false): boolean {
  const plain = plainNames(p0);
  if (plain !== p0 && isPolicyFile(plain, ws, chat, coreDir, away)) return true;
  if (!away && linksToPolicyFile(p0, ws, chat, coreDir)) return true;
  // `.claude/./settings.local.json` and `.claude//x` are the same file. `$SILENCE_CORE_DATA/../core/x` says where it is only as written.
  const norm = normalize(p0);
  const typed = p0.replace(/\\/g, "/").toLowerCase();
  return namesPolicyFile(p0, norm, ws, chat, coreDir) || (typed !== norm && namesPolicyFile(p0, typed, ws, chat, coreDir)) || (hasWildcard(norm) && globHitsPolicyFile(p0, norm, ws, away));
}

function namesPolicyFile(p0: string, norm: string, ws: string, chat?: ChatAccess, coreDir?: string): boolean {
  // Per-project permission rules live in ~/.silence/projects/<repo>/permissions.yaml (TS core).
  // and the trusted verify commands in ~/.silence/projects/<repo>/verify.yaml (they run without asking).
  const projectRules = norm.includes(".silence/projects/") && (norm.endsWith("/permissions.yaml") || norm.endsWith("/verify.yaml"));
  // The chat folders hold `chat.jsonl` (with its `taint` records) and the rest of the core data holds the decision log, the
  // audit and the approval files: only the core writes them (T-226, T-232).
  return projectRules || policy().policy_files.some((f) => norm.endsWith(f)) || isClaudeRulesFile(p0, norm, ws) || inChats(p0, norm, ws, chat?.dir) || inCoreData(p0, norm, ws, coreDir);
}

function checkPath(raw: string, ws: string, how: PathUse, v: Verdict, chat?: ChatAccess, coreDir?: string): void {
  const p0 = raw.replace(/^["']+|["']+$/g, "").replace(/^@+/, "");
  if (how !== "read" && isPolicyFile(p0, ws, chat, coreDir, v.away !== null)) {
    v.add("POLICY_TAMPER");
    return;
  }
  if (isSecret(p0)) v.add("SECRET_READ");
  const abs = resolvePath(p0, ws);
  // The chat's own folder is the second root, open to reading only (ADR 0007 Decision 2).
  if (how === "read" && chat?.reads && chat.dir !== undefined && abs !== null && inOwnChat(abs, p0, ws, chat.dir)) return;
  const root = normalize(ws);
  // A link or a short name (`5ILENC~1`) may lead into a worktree as well.
  const aside = () => v.away === null && (how !== "read" || p0.includes("~")) && inWorktrees(realOf(abs!), rootOf(ws));
  if (abs !== null && inProject(abs, root) && !aside()) {
    if (typeof how === "object" && how.delete.recursive && abs === root) v.add("FS_DELETE");
  } else if (how === "read" && chat?.reads && chat.skills?.(p0)) {
    v.skillRead = true;
  } else if (insideWall(p0, abs, v) && !(typeof how === "object" && how.delete.recursive && losesTheJob(p0, abs, ws, v))) {
    if (typeof how === "object") v.add("FS_DELETE");
  } else if (typeof how === "object" && how.delete.recursive) {
    // A variable of ours we do not know (`$out/x`, `$PSScriptRoot\dist`) may well be a build folder: ask, never refuse (T-235).
    if (abs === null && p0.startsWith("$") && !isSystemVar(p0)) {
      v.add("FS_DELETE");
      v.add("FS_OUTSIDE_WS");
    } else v.add("FS_DELETE_SYSTEM");
  } else v.add("FS_OUTSIDE_WS");
}

/**
 * The folder `p` leads to a permission file by its name (`.claude`, `.silence/projects`): what is copied or moved there whole, or away from there,
 * may hold one (T-315). `ours`: of this workspace or the home folder. A wildcard must spell a piece of the name, as in `globHitsPolicyFile`.
 */
function holdsPolicyFile(p: string, ws: string): "ours" | "other" | null {
  const parts = normalize(plainNames(p)).split("/");
  const at = dotted().flatMap((n) => n.flatMap((_, k) => (k > 0 && canName(parts.slice(-k), n.slice(0, k)) && spellsName(parts.at(-1)!) ? [parts.slice(0, -k).join("/")] : [])));
  return at.length === 0 ? null : at.some((d) => d === normalize(ws) || d === normalize(os.homedir())) ? "ours" : "other";
}

/** Files that one command may write before it asks. */
const MAX_WRITES = 200;

/** The permission files under a folder of their own (`.claude`, `.silence`). */
const dotted = () => policyNames().filter((n) => n[0]!.startsWith("."));

/** The folder `from` has a permission file that `cp -r from/<names> .` takes along. */
const bringsPolicyFile = (from: string, names: string): boolean => dotted().some((n) => canName([names.toLowerCase()], [n[0]!]) && existsSync([from, ...n.slice(0, n.includes(null) ? n.indexOf(null) : undefined)].join("/")));

/**
 * Judges where a command writes, as `fileUses` reads it: the argument loop of `classifyCommand` sees each word alone, not the folder of a `cd`, the
 * name a file keeps in the folder it is copied to, nor that `uniq a b` writes at all (T-315).
 */
function judgeWrites(command: string, cx: Judging): void {
  const { ws, v } = cx;
  const away = v.away !== null;
  const chat = cx.chatDir ? { dir: cx.chatDir, reads: false } : undefined;
  const readOnly = () => v.codes.every((c) => policy().read_only_shell.includes(c));
  const unclear = (code = "WRITE_UNCLEAR") => {
    // A card that nothing saved can answer is there already, and says more.
    if (!v.codes.some((c) => TIER_ORDER[tierOf(c)] >= TIER_ORDER.ask && policy().never_remember.includes(c))) v.add(code);
  };
  const root = normalize(ws);
  // As the user would write it: the folders above the workspace say nothing about the file.
  const inWs = (p: string) => (withinDir(normalize(p), root) ? `./${p.slice(root.length)}` : null);
  /** `p` may be a permission file, or a folder that has one. */
  const holds = (p: string, sure: boolean) => {
    const whose = holdsPolicyFile(p, ws);
    if (whose === "ours" && sure) v.add("POLICY_TAMPER");
    else if (whose) unclear();
    return whose !== null;
  };
  /** Files of the folder `from` go to the names of `to`, which ends in a wildcard: the names say what may come, the disk what is there. */
  const takes = (from: string | null, to: string, sure: boolean) => {
    // A share is not looked at.
    if (from === null || away || /^[\\/]{2}/.test(from) || !isDir(from)) return void holds(to, false);
    const at = to.lastIndexOf("/");
    const names = to.slice(at + 1);
    if (!bringsPolicyFile(from, names)) return;
    const ours = [root, normalize(os.homedir())].includes(normalize(to.slice(0, at)));
    // `*` leaves `.claude` out in Git Bash and takes it along in PowerShell.
    if (ours && sure && (names === "**" || names.startsWith("."))) v.add("POLICY_TAMPER");
    else if (ours || names === "**" || names.startsWith(".")) unclear();
  };
  // No shell takes a line that long, and reading it takes seconds.
  if (command.length > 100_000) return unclear();
  let all: FileUse[];
  const more: MoreUses = { trees: [], unclearOut: false, runs: [] };
  try {
    all = fileUses(command, ws, ws, (c) => shellView(c).lines, cx.shell, more);
  } catch {
    // Nested too deep to read.
    return unclear();
  }
  if (more.unclearOut) unclear();
  if (!away && losesWorktrees(all, more.runs!, ws)) v.add("WORKTREE_LOSS");
  const uses = all.filter((u) => u.kind === "write");
  // Each one is looked up on the disk.
  if (uses.length > MAX_WRITES) unclear();
  for (const u of uses.slice(0, MAX_WRITES)) {
    if (u.path === null) {
      unclear(u.gone ? "FS_DELETE" : undefined);
      continue;
    }
    if (readOnly()) v.add("WRITE_WS");
    if (u.from !== undefined) {
      const dir = u.path.slice(0, u.path.lastIndexOf("/"));
      if (u.sure && !away) checkPath(inWs(dir) ?? dir, ws, "write", v, chat, cx.coreDir);
      if (holds(dir, false) || !u.carries) continue;
      takes(u.from, u.path, u.sure);
      continue;
    }
    const file = inWs(u.path) ?? u.path;
    if (isPolicyFile(file, ws, chat, cx.coreDir, away)) {
      // Braces and a `cd` make wildcards that nobody typed, a reading may not be sure, and git's own copy is not the AI's text: no reason to refuse.
      if (u.sure && !u.restored && !hasWildcard(file)) v.add("POLICY_TAMPER");
      else unclear();
    } else if (u.sure && !away) checkPath(file, ws, "write", v, chat, cx.coreDir);
    // The shell of Claude stays in the folder of the last call, which nobody tells the core: after `cd .claude` this is the permission file.
    if (/^\.\/+settings\.local\.json$/i.test(file)) unclear();
    // `mv e .claude` goes into the folder when there is one, else `e` gets its name.
    if (u.carries && hasWildcard(u.path)) takes(u.path.slice(0, u.path.lastIndexOf("/")), u.path, false);
    else if (u.carries && !(u.carries === "new" && !away && inWs(u.path) !== null && isDir(u.path))) holds(u.path, u.sure && u.carries === "it");
    if (u.gone && hasWildcard(u.path)) unclear("FS_DELETE");
  }
  judgeSecrets(all, more.trees, command, cx);
}

/** Folders and names that one command may have looked through before it asks. */
const MAX_LOOKS = { folders: 200, names: 100_000 };

/** A name, or one of several with blanks between them (what `{a,b}` of `rg -g` became), that is a secret file, or a wildcard that is about one. */
const namesSecret = (seg: string): boolean => isSecret(seg) || seg.split(/\s+/).some((s) => isSecret(s) || policy().secret_patterns.some((p) => aimsAt(s, p)));

/**
 * Wildcards that can stand for a secret file (T-245). One that spells a piece of its name (`.e*`) asks like the name itself; one that takes
 * whatever is there (`*`, `*.json`) asks when it takes such a file that is there now. Asks and never refuses: the name is not sure.
 * The same for a command that reads a whole folder (`trees`, T-350).
 */
function judgeSecrets(uses: FileUse[], trees: TreeRead[], command: string, cx: Judging): void {
  const { ws, v } = cx;
  if (v.codes.includes("SECRET_READ")) return;
  const root = normalize(ws);
  // `ls .e*` shows names only, unless they go on to a command whose files are not known.
  const goOn = uses.some((u) => u.kind === "read" && u.path === null);
  // A `*` of bash leaves dotfiles out, one that these expand does not.
  const dotfiles = cx.shell !== "posix" || /powershell|pwsh|cmd|findstr/i.test(command);
  const look = folderLook(ws, dotfiles);
  for (const u of uses) {
    if (u.path === null || (u.names && !goOn)) continue;
    const abs = normalize(u.path);
    const inWs = withinDir(abs, root);
    const segs = (inWs ? abs.slice(root.length) : abs).split("/").filter(Boolean);
    // Another folder asks anyway, and is not looked at. An away job never looks at the disk.
    if (segs.some(namesSecret) || (inWs && u.kind === "read" && v.away === null && look(segs, u.search === true))) {
      cx.late.add("SECRET_READ");
      return;
    }
  }
  if (v.away !== null) return;
  // `cp -r a a a … b`: each folder once.
  const each = new Map(trees.map((t) => [JSON.stringify(t), t]));
  if ([...each.values()].some((t) => (!t.listed || goOn) && withinDir(normalize(t.dir), root) && cx.reads(t, dotfiles))) cx.late.add("SECRET_READ");
}

/** Whether a path of `ws` with wildcards takes a secret file that is there, or too much to look at. A search is looked at only in the folder it names. */
function folderLook(ws: string, dotfiles: boolean): (segs: string[], search: boolean) => boolean {
  const seen = new Map<string, { all: string[]; secret: string[] } | null>();
  let names = 0;
  const wide = (seg: string) => hasWildcard(seg) && policy().secret_patterns.some((p) => mayBe(seg, p) || mayBe(seg, shortName(p, "?")));
  const takes = (seg: string, name: string, dots: boolean) => {
    names++;
    const n = name.toLowerCase();
    if (!dots && n.startsWith(".") && !seg.startsWith(".")) return false;
    return canName([seg], [n]) || (dots && process.platform === "win32" && canName([seg], [shortName(n)]));
  };
  /** `secret`: a folder on the way has a secret name. */
  const walk = (dir: string, segs: string[], secret: boolean, dots: boolean): boolean => {
    const [seg, ...rest] = segs;
    if (seg === undefined) return secret && existsSync(dir);
    if (!hasWildcard(seg)) return walk(path.join(dir, seg), rest, secret, dots);
    const later = rest.some(wide);
    if (!secret && !later && !wide(seg)) return false;
    let list = seen.get(dir);
    if (list === undefined) {
      if (seen.size >= MAX_LOOKS.folders) return true;
      try {
        const all = readdirSync(dir);
        list = { all, secret: all.filter(isSecret) };
      } catch {
        list = null;
      }
      seen.set(dir, list);
    }
    for (const n of list === null ? [] : secret || later ? list.all : list.secret) {
      if (names > MAX_LOOKS.names) return true;
      if (takes(seg, n, dots) && walk(path.join(dir, n), rest, secret || isSecret(n), dots)) return true;
    }
    return false;
  };
  return (segs, search) => {
    if (!segs.some(wide)) return false;
    // `**` stands for no folder at all; typed in a command that is no search, for one.
    const flat = segs.filter((s, i) => s !== "**" || i === segs.length - 1);
    const deep = flat.length < segs.length;
    // The filter of a search (`rg -g '*'`) takes dotfiles in every shell.
    return walk(ws, flat, false, dotfiles || (search && deep)) || (!search && deep && walk(ws, segs, false, dotfiles));
  };
}

/** Variables that hold a folder outside every project (home, app data, system, temp, the core's own). Lowercase. */
const SYSTEM_PATH_VARS = new Set([
  "home", "userprofile", "homedrive", "homepath", "appdata", "localappdata", "programdata", "allusersprofile", "public",
  "programfiles", "programw6432", "commonprogramfiles", "systemroot", "windir", "systemdrive", "onedrive", "temp", "tmp", "tmpdir",
  "xdg_runtime_dir", "silence_core_data", "claude_config_dir", "codex_home",
]);

/** `p` starts with a shell variable that names a system folder: `$HOME`, `${USERPROFILE}`, `$env:X` (any `env:` variable), `$XDG_DATA_HOME`. */
function isSystemVar(p: string): boolean {
  const m = /^\$(?:\{([^}]*)\}|([A-Za-z_][A-Za-z0-9_]*))/.exec(p);
  if (!m) return false;
  const name = (m[1] ?? m[2]!).toLowerCase();
  return name === "env" || name.startsWith("env:") || SYSTEM_PATH_VARS.has(name) || /^xdg_[a-z]+_home$/.test(name);
}

/**
 * Claude settings files whose permission rules the Risk Engine shares (ADR 0004 Decision 6): any
 * `.claude/settings.local.json`, and the user's `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR`).
 * A repo's own `.claude/settings.json` is not one: it can only tighten, and editing it stays allowed.
 */
function isClaudeRulesFile(raw: string, norm: string, ws: string): boolean {
  if (norm === ".claude/settings.local.json" || norm.endsWith("/.claude/settings.local.json")) return true;
  // The same rules in the folder of an added account (T-227.3), also as Claude's own shell knows it.
  if (/(?:^|\/)\.claude-accounts\/[^/]+\/settings\.json$/.test(norm) || /^(?:\$(?:env:)?claude_config_dir|\$\{(?:env:)?claude_config_dir\}|%claude_config_dir%)\/settings(?:\.local)?\.json$/.test(norm)) return true;
  if (/(?:(?:^|\/)\.codex-accounts\/[^/]+|^(?:\$(?:env:)?codex_home|\$\{(?:env:)?codex_home\}|%codex_home%))\/(?:config\.toml$|hooks\.json$|rules(?:\/|$))/.test(norm)) return true;
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  const abs = resolvePath(raw, ws);
  if (configDir && abs !== null && abs === normalize(path.join(configDir, "settings.json"))) return true;
  if (!norm.endsWith(".claude/settings.json")) return false;
  // `~/.claude/settings.json`, `$HOME/…`, `%USERPROFILE%\…`: home is unknowable here, so outside the workspace.
  if (abs === null) return true;
  return abs === normalize(path.join(os.homedir(), ".claude", "settings.json")) || !withinDir(abs, normalize(ws));
}

/** `$PWD` / `${PWD}` at the start of a path: the one shell variable whose value is known (the workspace). */
export const PWD_VAR = /^\$(?:pwd|\{pwd\})(?=$|[\\/])/i;

/**
 * Lexically resolve a command-line path against the workspace. `null` = unknowable: home, any path that starts with a shell
 * variable (`$USERPROFILE/x`, `${HOME}/x`, `$env:X`, `$d\x`; only `$PWD` is known), `%VAR%`, UNC.
 */
export function resolvePath(p0: string, ws: string, keepCase = false): string | null {
  const pwd = PWD_VAR.exec(p0);
  const p = pwd ? ws + p0.slice(pwd[0].length) : p0;
  if (p.startsWith("~") || p.startsWith("$") || p.startsWith("%") || p.startsWith("\\\\")) {
    return null;
  }
  let s = p.replace(/\\/g, "/");
  // MSYS style `/d/vuhieu` → `d:/vuhieu`.
  const m = /^\/([a-zA-Z])(\/|$)/.exec(s);
  if (m) s = `${m[1]}:${s.slice(2)}`;
  // agy writes a Windows path as a URI path (`/C:/x`).
  else s = s.replace(/^\/([a-zA-Z]:)/, "$1");
  const absolute = s.startsWith("/") || /^[a-zA-Z]:/.test(s);
  return normalize(absolute ? s : `${ws.replace(/\\/g, "/")}/${s}`, keepCase);
}

/** Lowercased (unless `keepCase`), forward-slash, `.`/`..` folded. Case-insensitive like Windows paths. */
export function normalize(p: string, keepCase = false): string {
  let s = p.replace(/\\/g, "/");
  if (!keepCase) s = s.toLowerCase();
  let prefix = "";
  const drive = /^[a-zA-Z]:/.exec(s);
  if (drive) {
    prefix = drive[0];
    s = s.slice(2);
  }
  if (s.startsWith("/")) prefix += "/";
  const out: string[] = [];
  for (const seg of s.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return `${prefix}${out.join("/")}`.replace(/\/\//g, "/");
}

/** Component-wise prefix test (`c:/ws2` is not inside `c:/ws`). */
export function withinDir(abs: string, root: string): boolean {
  if (abs === root) return true;
  return abs.startsWith(root.endsWith("/") ? root : `${root}/`);
}

/** `abs` is in the project at `root`. The worktrees of other chats that lie in it are not (T-435.1). */
const inProject = (abs: string, root: string): boolean => withinDir(abs, root) && !inWorktrees(abs, root);

/** `abs` is in `root`, or its wildcards can stand for the names that lead there (T-302). */
function mayReach(abs: string, root: string): boolean {
  const names = root.split("/");
  return withinDir(abs, root) || (hasWildcard(abs) && canName(abs.split("/").slice(0, names.length), names));
}

/** Codex's login, in the main folder or an added account's (T-418.1). By its folder: a project may well have an `auth.json` of its own. */
const CODEX_LOGIN = /(?:^|\/)(?:\.codex|\.codex-accounts\/[^/]+|\$(?:env:)?codex_home|\$\{(?:env:)?codex_home\}|%codex_home%)\/+(?:\.\/+)*auth\.json$/;

/** Where the user put Codex's folder, when it is not `~/.codex`. */
const codexHome = (): string | undefined => (process.env.CODEX_HOME ? normalize(process.env.CODEX_HOME) : undefined);

/** A command that names `auth.json` and, in another word, a folder of Codex: `cd ~/.codex && cat auth.json`. The name alone is no secret. */
function namesCodexLogin(command: string): boolean {
  const text = command.replace(/\\/g, "/").toLowerCase();
  if (!/(?:^|[\s"'@=/<])auth\.json(?![\w.-])/.test(text)) return false;
  const home = codexHome();
  return /(?:^|[\s"'=/])\.codex(?:-accounts)?(?=[/\s"';&|)]|$)|codex_home/.test(text) || (home !== undefined && (text.includes(home) || text.includes(home.replace(/^([a-z]):/, "/$1"))));
}

/** A path with a segment matching the policy's `secret_patterns` (`.env`, keys…), or Codex's login. */
export function isSecret(p: string): boolean {
  const norm = p.replace(/\\/g, "/").toLowerCase();
  if (CODEX_LOGIN.test(norm)) return true;
  const home = codexHome();
  if (home && normalize(p.replace(/^[\\/]([A-Za-z])(?=[\\/])/, "$1:")) === `${home}/auth.json`) return true;
  return norm
    .split("/")
    .filter((s) => s !== "")
    .some((seg) => policy().secret_patterns.some((pat) => wild(pat, seg)));
}

/** `*` wildcard on one path segment. */
function wild(pat: string, s: string): boolean {
  const i = pat.indexOf("*");
  if (i === -1) return pat === s;
  const pre = pat.slice(0, i);
  const post = pat.slice(i + 1);
  return s.length >= pre.length + post.length && s.startsWith(pre) && s.endsWith(post);
}

/** Programs that exist only on Windows (cmd.exe built-ins, Windows tools): every short `/x` after them is a switch (T-237). */
const CMD_ALL_SWITCHES = new Set([
  "cmd", "xcopy", "robocopy", "findstr", "taskkill", "tasklist", "ipconfig", "attrib", "icacls", "takeown", "cipher", "schtasks",
  "shutdown", "reg", "chkdsk", "format", "bcdedit", "vssadmin", "msiexec", "msbuild", "dotnet", "nuget", "csc", "vbc", "cl", "nmake",
  "devenv", "start", "wmic", "whoami", "tree", "where", "fc", "comp", "mklink", "subst", "forfiles", "systeminfo", "sfc", "dism",
  "gpresult", "cscript", "wscript", "net",
]);
/**
 * Programs that also run in Git Bash or are PowerShell aliases, where `/c` is a path (`ls /c`, `cd /c`, `find /c`): only these
 * single-letter switches count, and only in a plain cmd.exe-looking line (`isCmdSwitch`). Keyed by the program as typed (no aliases).
 */
const CMD_SWITCH_NAMES: Record<string, string> = {
  rd: "sq", rmdir: "sq", del: "pfsqa", erase: "pfsqa", copy: "abdvnyzl", move: "y", dir: "abcdlnopqrstwx", find: "cvni", sort: "rlmto",
  more: "ecpst", timeout: "t", cd: "d", chdir: "d", pushd: "d",
};
/** Top-level Unix folders: never a switch, even after a Windows tool (`robocopy src /tmp`, `dotnet publish /tmp`). */
const UNIX_ROOTS = new Set(["tmp", "usr", "etc", "bin", "var", "dev", "opt", "lib", "mnt", "sys", "run", "srv"]);
/** Options whose next token is a folder: what follows is a path, not a switch (`dotnet publish -o /c`). */
const PATH_OPTIONS = new Set(["-o", "--output", "-output", "--out", "-out", "--outdir", "-outdir", "--dest", "--destination", "-destination", "--prefix", "--target-dir"]);

/** What `isCmdSwitch` asks about all arguments, counted once per command: a long line has thousands of them. */
interface ArgShape {
  /** One is a Unix-style option (`-name`). */
  unixOption: boolean;
  /** How many are neither a switch nor an option. */
  plain: number;
}

export function argShape(toks: string[]): ArgShape {
  const args = toks.slice(1);
  return { unixOption: args.some((x) => /^-[A-Za-z]/.test(x)), plain: args.filter((x) => !/^[/-]/.test(x)).length };
}

/**
 * `toks[i]` (= `t`) is a cmd.exe switch of `prog` (`/s`, `/q`, `/F`, `/IM`, `/w:C`) and not a short Unix / Git Bash path (`/c`, `/tmp`).
 * The shape alone cannot tell (T-237): it depends on the program. One with a path value (`/log:C:\x`) is read as that path by the
 * argument loop (T-236). A program outside both tables is not known to take switches, so its `/x` is a path (rules only raise a tier).
 */
export function isCmdSwitch(t: string, prog: string, toks: string[], i: number, shape: ArgShape): boolean {
  if (!t.startsWith("/")) return false;
  const rest = t.slice(1);
  const name = (rest.split(":")[0] ?? "").toLowerCase();
  if (name.length < 1 || name.length > 3 || !/^[a-z?]+$/.test(name) || rest.includes("/")) return false;
  if (name === "?" || rest.includes(":")) return true;
  if (UNIX_ROOTS.has(name)) return false;
  const all = CMD_ALL_SWITCHES.has(prog);
  const names = CMD_SWITCH_NAMES[prog];
  if (!all && names === undefined) return false;
  if (i > 1 && PATH_OPTIONS.has(toks[i - 1]!.toLowerCase())) return false;
  // `robocopy <src> <dst>`: Git Bash turns a lone `/c` into `C:/` before the program sees it, so the first two arguments are paths.
  if (prog === "robocopy" && i <= 2) return false;
  if (all) return true;
  if (name.length !== 1 || !names!.includes(name)) return false;
  // A Unix-style option (`find /c -name x`) means Git Bash, where `/c` is a folder.
  if (shape.unixOption) return false;
  // `cd /d` alone is drive D; `cd /d src` is the switch. `move a.txt /y` moves a file to \y in PowerShell; `copy /y a b` is the switch.
  if ((prog === "cd" || prog === "chdir" || prog === "pushd") && i === toks.length - 1) return false;
  if ((prog === "copy" || prog === "move") && shape.plain < 2) return false;
  return true;
}

/**
 * A value that starts with a Windows variable (`%TEMP%\x`, `%USERPROFILE%`). `%` followed by anything else is no path: git's
 * `--format=%h,%s` and `%h%n%s` are patterns (T-248). A variable glued to a letter (`%TEMP%x`) is not seen as one either.
 */
function isWinVarStart(s: string): boolean {
  return /^%[A-Za-z_][\w()]*%(?![\w%])/.test(s);
}

function looksLikePath(t0: string): boolean {
  if (t0.includes("://") || t0 === "") return false;
  const t = t0.replace(/^@+/, "");
  const l = t.toLowerCase();
  return (
    t.includes("/") ||
    t.includes("\\") ||
    t.startsWith("~") ||
    t.startsWith(".") ||
    l.startsWith("$home") ||
    l.startsWith("$env:") ||
    l.startsWith("${env:") ||
    isWinVarStart(t) ||
    /^[A-Za-z]:/.test(t) ||
    isSecret(t)
  );
}

/**
 * The pieces of a comma-separated value (`a.txt,C:\x` → `a.txt`, `C:\x`); empty when it has no comma (T-242). PowerShell passes an array that way
 * (`Get-Content -Path a,b`), and a whole value such as `a.txt,C:\x\secret` would read as one path inside the workspace. An empty piece is dropped, and so is
 * one that starts with `%` but is no `%VAR%` (`git log --pretty=format:%h,%an`).
 */
export function commaPieces(val: string): string[] {
  if (!val.includes(",")) return [];
  return val.split(",").filter((s) => s !== "" && (!s.startsWith("%") || isWinVarStart(s)));
}

/** Programs whose `NAME=value` after an option can be a separator (`awk -v OFS=/`), not a folder (T-244). */
const AWK_PROGRAMS = new Set(["awk", "gawk", "mawk", "nawk"]);

/** `rg -g` is left out on purpose: its glob can name a secret (`-g.env`) and `tar -T`/`-C`/`-X` take real paths (T-243).
 * Short options whose first letter takes a pattern or a separator, not a path: `sort -t/`, `sed -es/a/b/`, `cut -d/`, `awk -F/`, `grep -e/api/` (T-241). Keyed by program. */
const GLUED_NOT_PATH: Record<string, string> = { sed: "e", grep: "e", rg: "e", awk: "F", cut: "d", sort: "t" };

/**
 * `-o/tmp/x`, `-rf~/x`, `-d@.env`: a short option with its value glued on (T-241). The whole token resolves as a folder named `-o` inside
 * the workspace, so the value would escape every check. Returns the part from the first path start after the option letters, or null.
 * The first letter that takes a pattern (`GLUED_NOT_PATH`) eats the rest like getopt does. A drive needs its separator (`-Xlint:all` is no drive).
 */
function gluedValue(t: string, prog: string): string | null {
  const m = /^-([A-Za-z\d]+)((?:[A-Za-z]:[\\/]|[/\\~.$%@]).*)$/s.exec(t);
  if (!m) return null;
  const eats = GLUED_NOT_PATH[prog];
  if (eats !== undefined && m[1]!.includes(eats)) return null;
  const rest = m[2]!;
  if (rest === "/" || rest === "\\") return null;
  return looksLikePath(rest) ? rest : null;
}

/** Where the first of `flags` stands in `tokens`, or -1. */
function flagAt(tokens: string[], flags: string[]): number {
  return tokens.findIndex((t0, i) => {
    const t = t0.toLowerCase();
    // `--pre=`, `--co*`: a value glued on, or a name that may be shortened.
    return i > 0 && flags.some((f) => t === f || ((/[:=]$/.test(f) || f.startsWith("/")) && t.startsWith(f)) || (f.endsWith("*") && t.startsWith(f.slice(0, -1))));
  });
}
const hasFlag = (tokens: string[], flags: string[]) => flagAt(tokens, flags) > 0;

export function canonical(tok: string): string {
  const name = programName(tok);
  const { aliases } = policy();
  // Any word may come here: `constructor` is no alias.
  return Object.hasOwn(aliases, name) ? aliases[name]! : name;
}

/** Where the words of the rule stand in the segment, its flag too: options between them are skipped unless the rule word is one. Null: no match. */
export function rulePlaces(rule: CommandRule, prog: string, tokens: string[]): number[] | null {
  if (rule.match[0] !== prog) return null;
  const places = [0];
  let k = 1;
  for (const w of rule.match.slice(1)) {
    for (;;) {
      const t = tokens[k++]?.toLowerCase();
      if (t === undefined) return null;
      if (t === w) break;
      if (t.startsWith("-") && !w.startsWith("-")) continue;
      return null;
    }
    places.push(k - 1);
  }
  if (!rule.flags_any?.length) return places;
  const flag = flagAt(tokens, rule.flags_any);
  return flag < 0 ? null : [...places, flag];
}
const ruleMatches = (rule: CommandRule, prog: string, tokens: string[]) => rulePlaces(rule, prog, tokens) !== null;

const isDelete = (prog: string) => prog === "remove-item" || prog === "clear-content";

function isRecursive(tokens: string[]): boolean {
  return tokens.slice(1).some((t) => {
    const l = t.toLowerCase();
    return l === "/s" || l.startsWith("-r") || (l.startsWith("-") && !l.startsWith("--") && l.includes("r") && l.length <= 4) || l === "--recursive";
  });
}

/** Hosts of the `scheme://host[:port]/…` tokens of a command (lowercase, userinfo stripped). */
export function urlHosts(tokens: string[]): string[] {
  const out: string[] = [];
  for (const raw of tokens.slice(1)) {
    let t = raw.replace(/^["'(),;]+|["'(),;]+$/g, "");
    const eq = t.indexOf("=");
    if (eq !== -1 && !t.slice(0, eq).includes("://")) t = t.slice(eq + 1);
    const sep = t.indexOf("://");
    if (sep === -1) continue;
    const rest = t.slice(sep + 3);
    let auth = rest.split(/[/?#]/)[0] ?? "";
    const at = auth.lastIndexOf("@");
    if (at !== -1) auth = auth.slice(at + 1);
    let host = auth.startsWith("[") ? (auth.slice(1).split("]")[0] ?? "") : (auth.split(":")[0] ?? "");
    host = host.replace(/\.+$/, "").toLowerCase();
    if (host && !/[$%`{]/.test(host) && !out.includes(host)) out.push(host);
  }
  return out;
}

const isHooksKey = (s: string) => s.toLowerCase().includes("core.hookspath");

/** `git` global options before the subcommand: returns `[git, sub, args…]`, the directory it runs in, and what a setting or option among them may start (`""`: not known; T-304). */
export function gitGlobals(toks: string[], ws: string, v: Verdict): [string[], string, string[]] {
  let dir = ws;
  const starts: string[] = [];
  const setting = (kv: string, fromEnv: boolean) => {
    if (isHooksKey(kv)) v.add("GIT_NO_VERIFY");
    const run = settingStarts(kv, fromEnv);
    if (run !== null) starts.push(run);
  };
  let i = 1;
  while (i < toks.length) {
    const t = toks[i]!;
    if (!t.startsWith("-")) break;
    const l = t.toLowerCase();
    if (t === "-C") {
      const d = toks[i + 1];
      if (d !== undefined) dir = path.isAbsolute(d) ? d : path.join(dir, d);
      i += 2;
    } else if (t === "-c" || t === "--config-env") {
      const kv = toks[i + 1];
      if (kv !== undefined) setting(kv, t !== "-c");
      i += 2;
    } else if (["--git-dir", "--work-tree", "--namespace", "--super-prefix"].includes(t)) i += 2;
    else {
      if (l.startsWith("--config-env=")) setting(t.slice("--config-env=".length), true);
      // Git takes its own programs from there, the pager too.
      if (l.startsWith("--exec-path=")) starts.push("");
      i += 1;
    }
  }
  return [[toks[0]!, ...toks.slice(i)], dir, starts];
}

/** Pushes that land on the default branch (GIT_PUSH_DEFAULT) and hook bypass (GIT_NO_VERIFY). */
function gitGuard(g: string[], dir: string, v: Verdict): void {
  const sub = g[1]?.toLowerCase();
  if (sub === undefined) return;
  const args = g.slice(2);
  if (args.some((a) => a.toLowerCase() === "--no-verify")) v.add("GIT_NO_VERIFY");
  if (sub === "commit") {
    const takesValue = ["-m", "-F", "-C", "-c", "-t"];
    const shortN = args.some((a, i) => {
      const prevIsFlagValue = i > 0 && takesValue.includes(args[i - 1]!);
      return !prevIsFlagValue && a.length >= 2 && a.startsWith("-") && !a.startsWith("--") && /^[A-Za-z]+$/.test(a.slice(1)) && a.slice(1).includes("n");
    });
    if (shortN) v.add("GIT_NO_VERIFY");
  } else if (sub === "config") {
    const reads = args.some((a) => ["--get", "--get-all", "--get-regexp", "--list", "-l"].includes(a.toLowerCase()));
    if (!reads && args.some(isHooksKey)) v.add("GIT_NO_VERIFY");
  } else if (sub === "push") {
    // Away job: the branch is not looked up, `.git` belongs to the AI there (it may be a link to anywhere).
    if (v.away || pushesDefaultBranch(args, dir)) v.add("GIT_PUSH_DEFAULT");
  }
}

function pushesDefaultBranch(args: string[], dir: string): boolean {
  const positional: string[] = [];
  let all = false;
  let tagsOnly = false;
  let hasRepo = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const l = a.toLowerCase();
    if (l === "--all" || l === "--branches" || l === "--mirror") all = true;
    else if (l === "--tags") tagsOnly = true;
    else if (l === "--repo") {
      hasRepo = true;
      i++;
    } else if (["-o", "--push-option", "--receive-pack", "--exec"].includes(l)) i++;
    else if (l.startsWith("--repo=")) hasRepo = true;
    else if (a.startsWith("-")) {
      /* other flag */
    } else positional.push(a);
  }
  if (all) return true;
  const gitdir = gitDirOf(dir);
  const current = gitdir ? headBranch(gitdir) : null;
  const refspecs = hasRepo ? positional : positional.slice(1);
  const targets: string[] = [];
  if (refspecs.length === 0 && !tagsOnly && current) targets.push(current);
  for (const s0 of refspecs) {
    const spec = s0.replace(/^\++/, "");
    const c = spec.indexOf(":");
    let dst = c === -1 ? spec : spec.slice(c + 1);
    if (dst.startsWith("refs/heads/")) dst = dst.slice("refs/heads/".length);
    if (dst === "HEAD" || dst === "@") {
      if (current) targets.push(current);
    } else if (dst) targets.push(dst);
  }
  const prot = defaultBranches(gitdir);
  return targets.some((t) => prot.some((p) => p.toLowerCase() === t.toLowerCase()));
}

const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

/** `.git` directory for `start` or its nearest ancestor (follows the `gitdir:` file of a worktree). */
function gitDirOf(start: string): string | null {
  let d: string | null = start;
  while (d) {
    const g = path.join(d, ".git");
    if (isDir(g)) return g;
    if (isFile(g)) {
      const text = readFileSync(g, "utf8").trim();
      if (!text.startsWith("gitdir:")) return null;
      const p = text.slice("gitdir:".length).trim();
      return path.isAbsolute(p) ? p : path.join(d, p);
    }
    const parent = path.dirname(d);
    d = parent === d ? null : parent;
  }
  return null;
}

function headBranch(gitdir: string): string | null {
  try {
    const head = readFileSync(path.join(gitdir, "HEAD"), "utf8").trim();
    return head.startsWith("ref: refs/heads/") ? head.slice("ref: refs/heads/".length) : null;
  } catch {
    return null;
  }
}

function defaultBranches(gitdir: string | null): string[] {
  const out = ["main", "master"];
  if (!gitdir) return out;
  let common = gitdir;
  try {
    common = path.join(gitdir, readFileSync(path.join(gitdir, "commondir"), "utf8").trim());
  } catch {
    /* not a worktree */
  }
  try {
    const text = readFileSync(path.join(common, "refs/remotes/origin/HEAD"), "utf8").trim();
    if (text.startsWith("ref: refs/remotes/origin/")) out.push(text.slice("ref: refs/remotes/origin/".length));
  } catch {
    /* no origin/HEAD */
  }
  return out;
}

/** `gh api`: GET without fields reads; a method or fields write; `…/merge` or `mergePullRequest` merges. */
function ghApiCode(t: string[]): string {
  let method: string | null = null;
  const fields: string[] = [];
  let apiPath: string | null = null;
  for (let i = 2; i < t.length; i++) {
    const a = t[i]!;
    const l = a.toLowerCase();
    const next = t[i + 1];
    if (l === "-x" || l === "--method") {
      method = next?.toUpperCase() ?? null;
      i++;
    } else if (["-f", "--field", "--raw-field", "--input"].includes(l)) {
      fields.push(next ?? "");
      i++;
    } else if (["-h", "--header", "-q", "--jq", "-t", "--template", "--hostname", "--cache", "-p", "--preview"].includes(l)) i++;
    else if (l.startsWith("--method=")) method = l.slice("--method=".length).toUpperCase();
    else if (l.startsWith("-x") && l.length > 2 && !l.startsWith("--")) method = l.slice(2).toUpperCase();
    else if (l.startsWith("--field=") || l.startsWith("--raw-field=") || l.startsWith("--input=")) fields.push(a.slice(a.indexOf("=") + 1));
    else if (a.startsWith("-")) {
      /* other flag */
    } else if (apiPath === null) apiPath = a;
  }
  const p = (apiPath ?? "").toLowerCase();
  const body = fields.join(" ").toLowerCase();
  if (p === "graphql") {
    if (body.includes("mergepullrequest")) return "GH_MERGE";
    if (body.includes("mutation") || body.includes("query=@")) return "GH_WRITE";
    return "GH_READ";
  }
  const writes = method !== null ? method !== "GET" && method !== "HEAD" : fields.length > 0;
  if (!writes) return "GH_READ";
  return p.replace(/\/+$/, "").endsWith("/merge") ? "GH_MERGE" : "GH_WRITE";
}

const NETWORK_CODES = ["NET_ACCESS", "GIT_NETWORK", "PKG_INSTALL", "PKG_EXEC", "PKG_PUBLISH"];
export const NAV = ["cd", "set-location", "sl", "pushd", "popd", "push-location", "pop-location"];

/** `NAME=value` before a command (POSIX: `CI=1 npm test`). A value with `/` counts when the name is a plain variable name. */
export function isAssignment(t: string): boolean {
  return ASSIGNMENT.test(t) || (t.includes("=") && !t.startsWith("-") && !t.includes("/"));
}

/** Variables that name a program git, gh or a pager starts. */
const PROGRAM_VARS = [
  "git_pager", "pager", "editor", "visual", "git_editor", "git_sequence_editor", "git_external_diff", "git_ssh", "git_ssh_command", "git_proxy_command",
  "git_askpass", "ssh_askpass", "gh_pager", "gh_editor", "gh_browser", "browser", "manpager", "lessopen", "lessclose",
];
/** Variables whose value is run or loaded as code by the program they are set for. */
const CODE_VARS = new Set(["path", "ld_library_path", "node_options", "pythonstartup", "rubyopt", ...PROGRAM_VARS]);
/** Variables that hand git a setting, or name a file or folder that git or rg takes settings and programs from (T-304). */
const SETTING_VARS = /^(?:git_work_tree|git_config(?:_global|_system|_parameters|_count|_(?:key|value)_\d+)?|git_exec_path|git_allow_protocol|ripgrep_config_path)$/;
/** Variables that load code whatever the value is. `PERL5OPT='-Mstrict;…'` and `BUN_OPTIONS='--eval=…'` are code themselves (T-289). */
const ALWAYS_CODE_VARS = new Set(["ld_preload", "dyld_insert_libraries", "bash_env", "env", "prompt_command", "perl5opt", "perl5db", "bun_options"]);

/** The drives on which PowerShell keeps environment variables, functions and aliases: `env:X`, `-Path:env:X`, `Environment::X`, `function:ls`. */
const CODE_DRIVE = /(?:^|[:,\\/])(?:env|environment|function|alias)::?(?:\S|$)/i;

/**
 * `NAME=value` set for one command (`OUT=C:\\x npm run build`, `env GIT_PAGER="sh -c x" git log`): a value that names a path is
 * checked like the bare path, a variable that runs code (`PATH`, `GIT_PAGER`, `NODE_OPTIONS`) with a path or a command line
 * as its value is unparsed (asks, never remembered). `CI=1`, `GIT_PAGER=cat`, `NODE_OPTIONS=--max-old-space-size=4096` stay plain (T-239).
 */
function checkAssignment(tok: string, ws: string, v: Verdict, coreDir?: string): void {
  const eq = tok.indexOf("=");
  // `NAME+=x` adds to it, or sets it.
  const name = tok.slice(0, eq).toLowerCase().replace(/\+$/, "");
  const val = tok.slice(eq + 1);
  const pathy = looksLikePath(val);
  if (pathy) checkPath(val, ws, "read", v, undefined, coreDir);
  // PowerShell: `$env:X=…`, `${env:X}+=…`, `[string]$env:X=…`, `$env:X,$y=…`, and `$p='env:X'` for a later `Set-Content $p`.
  const envNames = [...tok.slice(0, tok.lastIndexOf("=")).matchAll(/\$\{?env:(\w+)/gi)].map((m) => m[1]!.toLowerCase());
  if (CODE_DRIVE.test(val)) v.add("UNPARSED");
  if ([name, ...envNames].some((n) => (SETTING_VARS.test(n) && !/^(?:|\$null|nul|\/dev\/null)$/i.test(val)) || (PROGRAM_VARS.includes(n) && (/^(?:git|gh)_/.test(n) ? !/^\$null$/i.test(val) && settingStarts(`x=${val}`) !== null : n !== name && (pathy || /\s/.test(val)))))) v.add("UNPARSED");
  // Where PowerShell looks for programs and modules: `$env:PATH='.\\bin'; rg x` (T-341).
  if (!v.away && envNames.some((n) => /^(?:path|pathext|psmodulepath)$/.test(n))) v.add("UNPARSED");
  if ([name, ...envNames].some((n) => ALWAYS_CODE_VARS.has(n)) || (CODE_VARS.has(name) && (pathy || /\s/.test(val)))) v.add("UNPARSED");
}

/**
 * `t` stands for what `xargs -I %` reads from stdin, not for a path. Only the placeholder itself, or a word starting with a
 * placeholder made of symbols (`%`, `{}`, `@@`): `-I x` must not hide `x/../..`.
 */
function isPlaceholder(t: string, placeholders: string[]): boolean {
  return placeholders.some((p) => p !== "" && (t === p || (!/[A-Za-z0-9._~$\\/-]/.test(p) && t.startsWith(p))));
}

const SCRIPT_EXT = /\.(?:sh|bash|zsh|ps1|cmd|bat|py|[cm]?[jt]s|rb|pl|php|lua)$/i;
const RUN_EXTS = ["", ".exe", ".cmd", ".bat", ".ps1", ".com"];

/**
 * A program given with a slash is a script of the project when it can be nothing else: `./x`, a full path, a script extension,
 * `node_modules/…`, a build output that may not be there yet (`target/debug/app`), or a file that is there (from one of `dirs`). Else the slash may be something a shell takes away: `rd/s/q src` and
 * `start/b x` in cmd.exe, `dock\er push` in Git Bash, `</dev/null npm publish` (T-257, T-285).
 */
function isScriptPath(first: string, cx: Judging): boolean {
  if (/^\d*</.test(first)) return false;
  // A whole line in quotes read as one program name (`cmd /c "node scripts/x.mjs list"`): the reading without the quotes judges it.
  if (/\s/.test(first)) return true;
  if (/^(?:\.{1,2}[\\/]|[\\/~$%]|[A-Za-z]:)|(?:^|[\\/])node_modules[\\/]|^(?:target|build|dist|out|bin)[\\/]/.test(first) || SCRIPT_EXT.test(first)) return true;
  return cx.dirs.some((d) => RUN_EXTS.some((ext) => cx.lookups-- > 0 && isFile(path.join(d, first + ext))));
}

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|sh|html|wasm)$/i;
const SOURCE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".cts", ".cjs"];
/** Package scripts many projects have that are named like a program the policy knows. */
const SCRIPT_NAMES = new Set(["start", "watch"]);

/** `folder` and the folders above it, up to the workspace. */
function upTo(folder: string, ws: string): string[] {
  const out: string[] = [];
  for (let d = folder; withinDir(normalize(d), normalize(ws)) && out.length < 20; d = path.dirname(d)) {
    out.push(d);
    if (path.dirname(d) === d) break;
  }
  return out;
}

/** Names of the scripts in the package.json that `bun run` reads in `folder`: the nearest one upwards. */
function packageScripts(folder: string, cx: Judging): string[] {
  let names = cx.scripts.get(folder);
  if (!names) {
    names = [];
    const file = upTo(folder, cx.ws).map((d) => path.join(d, "package.json")).find((f) => cx.lookups-- > 0 && isFile(f));
    try {
      if (file) names = Object.keys((JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { scripts?: object }).scripts ?? {});
    } catch {
      /* not readable: no scripts known */
    }
    cx.scripts.set(folder, names);
  }
  return names;
}

/**
 * The commands that `bun run <name> …` runs instead of a script or a file of the project: bun starts any program there is when it finds no
 * script of that name (T-303). An unknown name with nothing but options after it (`bun run dev`) is taken for a script: which folder the
 * shell is in is not always known. An away job is judged by the text alone.
 */
function bunPrograms(runs: BunRun[], cx: Judging): string[][] {
  const away = cx.v.away !== null;
  return runs.flatMap(({ options, scriptsOnly, words }) => {
    const name = words[0]!;
    // `bun run bun …` always asks (`inlineCode`), so it is not looked into: it could go on for ever. With a filter bun only runs package scripts.
    if (programName(name) === "bun" || scriptsOnly) return [];
    const at = options.map((o, i) => (o === "--cwd" ? options[i + 1] : /^--cwd=(.+)$/s.exec(o)?.[1])).find((d) => d !== undefined);
    const to = at === undefined ? null : resolvePath(at, cx.ws, true);
    const dirs = away ? [] : [...cx.dirs, ...(to !== null && withinDir(normalize(to), normalize(cx.ws)) ? [to] : [])];
    if (dirs.some((d) => packageScripts(d, cx).includes(name))) return [];
    const bare = words.slice(1).every((w) => w.startsWith("-"));
    // `bun run format src`: the disk tool wants a drive.
    if (programName(name) === "format" && !words.slice(1).some((w) => /^[a-z]:|^[\\/]{2}|[$%`]/i.test(w))) return [];
    if (isKnown(name)) return bare && (away || SCRIPT_NAMES.has(programName(name))) ? [] : [words];
    if (bare || SOURCE_EXT.test(name)) return [];
    const files = [...SOURCE_EXTS.map((ext) => name + ext), ...RUN_EXTS.map((ext) => `node_modules/.bin/${name}${ext}`)];
    return dirs.some((d) => upTo(d, cx.ws).some((u) => files.some((f) => cx.lookups-- > 0 && isFile(path.join(u, f))))) ? [] : [words];
  });
}

/** Commands of package tools that install nothing and change nothing, or their help. An option such as `pipenv --venv` only on its own: a command may follow it. */
const MODULE_READS = new Map<string, RegExp>(Object.entries({
  pip: /^$|^(?:list|show|freeze|check|help|debug|inspect|-h|--help|-V|--version)(?: |$)/,
  pipenv: /^$|^(?:(?:graph|requirements|scripts|verify)(?: |$)|(?:--venv|--where|--py|--envs|--support|--man|-h|--help|--version)$)/,
  conda: /^$|^(?:(?:list|info|search|env (?:list|export|-h|--help)|config --show(?:-sources)?)(?: |$)|(?:-h|--help|-V|--version)$)/,
  conda_env: /^$|^(?:(?:list|export)(?: |$)|(?:-h|--help)$)/,
  pdm: /^$|^(?:(?:list|show|search|outdated|info)(?: |$)|(?:-h|--help|-V|--version)$)/,
  // Alone it may set the project up; `hatch version` and `hatch env show` may build it.
  hatch: /^(?:config (?:show|find)|-h|--help|--version)$/,
}));
/** What `ruby -S` starts. `bundle` alone installs. */
const RUBY_READS: Record<string, RegExp> = {
  gem: /^$|^(?:(?:list|info|environment|env|contents|which|spec|specification|dep|dependency|outdated|li|query|stale|search|help)(?: |$)|(?:sources|-h|--help|-v|--version)$)/,
  bundle: /^(?:(?:list|ls|show|info|outdated|check|platform|licenses|help|config (?:list|get))(?: |$)|(?:env|config|version|-h|--help|-v|--version)$)/,
};
/** Options of these tools without a value, which may stand before the command. */
const PIP_FLAG = /^(?:-[qv]+|--(?:quiet|verbose|isolated|no-input|no-color|disable-pip-version-check))$/;
function onlyReads(reads: RegExp | undefined, args: string[]): boolean {
  const at = args.findIndex((a) => !PIP_FLAG.test(a));
  return reads !== undefined && reads.test(at < 0 ? "" : args.slice(at, at + 2).join(" "));
}

/** The programs that the words after `bun run`, `python -m` or `ruby -S` start, each with its arguments: judged like the same words typed alone (T-303). */
function startedPrograms(toks: string[], cx: Judging): string[][] {
  const runs = bunRuns(toks);
  const modules = pythonModules(toks);
  const gem = rubyGem(toks);
  // So many words may be the name that reading on says nothing: ask.
  if (Math.max(runs.length, modules.length) > MAX_NAMES) {
    cx.v.add("UNPARSED");
    return [];
  }
  // `python -m pip list` has always run by itself.
  return [
    ...bunPrograms(runs, cx),
    ...modules.filter(([module, ...args]) => isKnown(module!) && !onlyReads(MODULE_READS.get(canonical(module!)), args)),
    ...(gem && !onlyReads(RUBY_READS[gem[0]!], gem.slice(1)) ? [gem] : []),
  ];
}

/** What one `classify` call shares while it judges a command line and every line inside it. */
interface Judging {
  ws: string;
  shell?: Shell;
  v: Verdict;
  chatDir?: string;
  coreDir?: string;
  /** Set only for a line that does nothing but read (`plainlyReads`). */
  skills?: ((p: string) => boolean) | undefined;
  /** Lines judged so far, as they are written → how many codes the verdict had then. With no new code since, judging one again adds nothing. */
  judged: Map<string, number>;
  /** The same for lines judged in every reading. Not one map: a line judged as a reading of another line has readings of its own still to come. */
  expanded: Map<string, number>;
  /** The folders the command may be in: the workspace, then those it changes to. */
  dirs: string[];
  /** How many more files `isScriptPath` and `bunPrograms` may look for on the disk. */
  lookups: number;
  /** Texts between backticks looked at so far (`isHiddenCommand`). */
  ticked: Set<string>;
  /** Folder → scripts of its package.json. */
  scripts: Map<string, string[]>;
  /** Commands that another program starts (`bun run cp a b`): `shellView` does not know them. */
  started: Set<string>;
  /** Codes added after `judgeWrites`, which says less when a card is already sure: the user should still read where a command writes. */
  late: Set<string>;
  /** Folder → `hasDashFile`. */
  dashed: Map<string, boolean>;
  /** `asked`: a wildcard was held harmless because of what is on the disk. `lost`: the folder it stands for is not known (`cd da*`). */
  disk: { asked: boolean; lost: boolean };
  /** How much text inside may still be read (`insideLimit`). */
  left: number;
  /** Whether a command that reads a whole folder reads a secret file there. */
  reads: ReturnType<typeof secretScan>;
}

/** Length without what a reading may add or take away: blanks, quotes, backslashes. */
const size = (s: string) => s.replace(/[\s'"\\]+/g, "").length;

/**
 * Judge a line that a wrapper or a shell inside the command runs, in every reading of it. Each line once: `start start … x` has two
 * readings per level, so judging them all again took time that doubled with every `start` (T-285). `room`: the size of the line around it. Throws on a command nested too deep.
 */
function judgeInside(line: string, room: number, cx: Judging): void {
  if (cx.expanded.get(line) === cx.v.codes.length) return;
  cx.expanded.set(line, cx.v.codes.length);
  let longer: Set<string> | undefined;
  for (const l of insideReadings(line)) {
    if (cx.judged.get(l) === cx.v.codes.length) continue;
    // An unclosed quote can glue the readings of `start` into a line longer than the one around it, which would grow at each level:
    // ask instead of reading on.
    if (l !== line && size(l) >= room && !(longer ??= writtenOut(line)).has(l)) {
      cx.v.add("UNPARSED");
      continue;
    }
    cx.judged.set(l, cx.v.codes.length);
    cx.left -= l.length;
    if (cx.left < 0) throw new Error("the command nests too many commands to be judged");
    classifyCommand(l, cx);
  }
}

/** Codes that ordinary text gets when it is read as a command: its first word is no program, and it may name a path. */
const TEXT_CODES = new Set(["UNKNOWN_COMMAND", "UNPARSED", "FS_OUTSIDE_WS", "SECRET_READ"]);

/**
 * Whether `text`, which `line` has between backticks, is a command that would ask or be refused when typed alone, and not text with
 * PowerShell's `` `n `` around it (T-296). The judge itself says so, so every spelling it knows counts.
 */
function isHiddenCommand(text: string, line: string, room: number, cx: Judging): boolean {
  if (/(?:^|[;&|({!\n]|\b(?:then|do|else|if|elif|while|until)\b)\s*\$'/.test(text) || parse(text).segments.some((s) => expandedProgram(s.tokens, line))) return true;
  const own: Judging = { ...cx, v: new Verdict(), judged: new Map(), expanded: new Map(), ticked: new Set(cx.ticked), late: new Set(), dirs: [...cx.dirs] };
  own.v.away = cx.v.away;
  judgeInside(text, room, own);
  cx.left = own.left;
  cx.lookups = own.lookups;
  const more = own.v.codes.filter((c) => TIER_ORDER[tierOf(c)] >= TIER_ORDER.ask && !cx.v.codes.includes(c) && c !== "UNPARSED" && c !== "UNKNOWN_COMMAND");
  if (more.some((c) => !TEXT_CODES.has(c)) || (more.length > 0 && !own.v.codes.includes("UNKNOWN_COMMAND"))) return true;
  // `tail .env; foo`: only the part with the unknown word may be text.
  const parts = more.length > 0 ? text.split(/[;&|\n]+/).filter((p) => p.trim()) : [];
  return parts.length > 1 && (parts.length > 50 || parts.some((p) => isHiddenCommand(p, line, room, cx)));
}

/** Shell words that may stand before a program. */
const BEFORE = new Set(["then", "do", "else", "if", "elif", "while", "until", "!"]);

/**
 * The program of the command `toks` comes from an expansion that a POSIX shell makes: `$(echo rm) -rf y`, `${X:-rm} -rf y`, `r${Z}m -rf y`,
 * `$SHELL -c …`, and `$X -rf y` when `line` sets `X` the POSIX way (PowerShell writes `$X=`).
 */
function expandedProgram(toks: string[], line: string): boolean {
  const own = (words: string[]) => words.slice(Math.max(0, words.findIndex((t) => !BEFORE.has(t) && !isAssignment(t))));
  const words = own(toks);
  const [first = "", second = ""] = own(unwrapWrapper(words)?.inner ?? words);
  // `$0` alone is a regex replacement of PowerShell, and in bash a shell with nothing to run.
  if (/^\$$|^\$\{\w+[^\w}]/.test(first) || (second !== "" && /^\$\{?(?:SHELL|BASH|0)\b/.test(first)) || (/\$\{\w+\}\w/.test(first) && /^-\w/.test(second))) return true;
  const name = /^\$\{?(\w+)/.exec(first)?.[1];
  return name !== undefined && new RegExp(`(?:^|[\\s;&|(\`])${name}\\+?=`).test(line);
}

/** What `beyondReading` asks of the disk. `classify` asks after all when the line also writes: it may put the file there first. */
function onDisk(cx: Judging): NonNullable<ReadCall["disk"]> {
  const sure = () => (cx.disk.asked = true) && !cx.disk.lost && cx.dirs.length < 8;
  return {
    dashFile: () => !sure() || cx.dirs.some((d) => (cx.dashed.has(d) ? cx.dashed.get(d)! : (cx.dashed.set(d, hasDashFile(d)), cx.dashed.get(d)!))),
    has: (name) => !sure() || /^[\\/]|:|\.\./.test(name) || cx.dirs.some((d) => cx.lookups-- <= 0 || existsSync(path.join(d, name))),
  };
}

/** The folder has a file whose name starts like an option, or cannot be looked at. */
function hasDashFile(dir: string): boolean {
  try {
    return readdirSync(dir).some((n) => n.startsWith("-"));
  } catch {
    return true;
  }
}

/** `exe` is a shell that lies in the workspace, or may: `./bash` is a script of the project. */
function ownShell(exe: string, ws: string): boolean {
  if (!isOwnShell(exe)) return false;
  const abs = resolvePath(exe, ws);
  return abs !== null && inProject(abs, normalize(ws));
}

/** Classify a shell command line. `headRead`: the caller also judges what the `sh -c` at its start runs (`otherReadings`). `shell`: the one that runs it, when that is sure. */
function classifyCommand(cmd: string, cx: Judging, headRead = false, shell?: Shell): void {
  const { ws, v, chatDir, coreDir } = cx;
  const p = policy();
  const parsed = parse(cmd);
  if (parsed.segments.length === 0) {
    v.add("UNPARSED");
    return;
  }
  if (parsed.dynamic) v.add("UNPARSED");
  // After `--%` PowerShell takes quotes for text: a command may stand between them (T-341).
  if (!v.away && shell !== "posix" && /(?:^|\s)--%(?:\s|$)/.test(cmd)) cx.late.add("UNPARSED");
  const lower = cmd.toLowerCase();
  let downloaded = false;
  const anyDownloader =
    parsed.segments.some((s) => s.tokens[0] !== undefined && p.downloaders.includes(canonical(s.tokens[0]))) ||
    lower.includes("downloadstring") ||
    lower.includes("downloadfile") ||
    lower.includes("net.webclient");
  const decodes = lower.includes("frombase64string") || lower.includes("base64 -d") || lower.includes("base64 --decode") || lower.includes("certutil -decode");
  let hasNetwork = false;
  const root = normalize(ws);
  let ownSize = -1;
  const room = () => (ownSize < 0 ? (ownSize = size(cmd)) : ownSize);

  /** Words that the shell or the program may make of a command: judged once, as a line that no shell changes any more (T-341). */
  const alsoAs = (words: string[] | null) => {
    if (!words) return;
    const l = asLine(words);
    if (cx.judged.has(l)) return;
    cx.judged.set(l, v.codes.length);
    cx.left -= l.length;
    if (cx.left < 0) throw new Error("the command nests too many commands to be judged");
    classifyCommand(l, cx, false, "posix");
  };

  for (const [at, seg] of parsed.segments.entries()) {
    if (!v.away && (callsMethod(seg) || (shell !== "powershell" && runsVariable(seg)))) cx.late.add("UNPARSED");
    // Skip POSIX `VAR=value cmd` assignments; a value that names a path or runs code is checked (T-239).
    let k = 0;
    while (k < seg.tokens.length && isAssignment(seg.tokens[k]!)) {
      const runs = v.away ? null : assignmentRuns(seg.raw[k]!, seg.tokens.slice(k + 1), seg.paren === "glued" && k === seg.tokens.length - 1, shell);
      if (runs?.unsure) cx.late.add("UNPARSED");
      if (runs?.line) judgeInside(runs.line, room(), cx);
      // bash looks for the folder of a `cd` there first.
      if (/^cdpath\b/i.test(seg.tokens[k]!)) cx.disk.lost = true;
      checkAssignment(seg.tokens[k++]!, ws, v, coreDir);
    }
    let toks = seg.tokens.slice(k);
    // Look through wrappers (`timeout 5 rm -rf /c`, `env A=1 cmd`, `sudo -u x cmd`): the command inside is judged (T-239).
    // `sudo`/`doas` elevate (block) and still run the inner command.
    let placeholders: string[] = [];
    const wrapped = unwrapWrapper(toks);
    if (wrapped) {
      if (wrapped.elevates) v.add("SYSTEM_CHANGE");
      if (wrapped.unparsed) v.add("UNPARSED");
      for (const name of wrapped.names) {
        if (!name.includes("/") && !name.includes("\\")) continue;
        const abs = resolvePath(name, ws);
        v.add((abs !== null && inProject(abs, root)) || insideWall(name, abs, v) ? "RUN_SCRIPT" : "FS_OUTSIDE_WS");
      }
      for (const a of wrapped.assigns) checkAssignment(a, ws, v, coreDir);
      for (const o of wrapped.optionValues) if (looksLikePath(o.value)) checkPath(o.value, ws, o.write ? "write" : "read", v, undefined, coreDir);
      // `env -S "rm -rf /c"`: the string is a command line of its own.
      if (wrapped.split !== undefined) for (const l of [wrapped.split, ...splitLines(programName(wrapped.names.at(-1)!), wrapped.split)]) judgeInside(l, room(), cx);
      placeholders = wrapped.placeholders;
      k += wrapped.assigns.length;
      toks = wrapped.inner;
    }
    const first = toks[0];
    if (first === undefined) continue;
    const prog = canonical(first);
    if (!seg.piped) downloaded = false;

    // Program given as a path: a script/binary inside the workspace or outside it.
    if (first.includes("/") || first.includes("\\")) {
      const abs = resolvePath(first, ws);
      if (!(abs !== null && inProject(abs, root)) && !insideWall(first, abs, v)) v.add("FS_OUTSIDE_WS");
    }

    // Exec sinks fed from a pipe.
    if (p.exec_sinks.includes(prog)) {
      const readsStdin = prog === "invoke-expression" || toks.length === 1 || toks.slice(1).some((t) => ["-", "-s", "-Command", "-command"].includes(t)) || !namesScript(toks);
      if (seg.piped && readsStdin) v.add(downloaded ? "NET_DOWNLOAD_EXEC" : decodes ? "ENCODED_COMMAND" : "DYNAMIC_EXEC");
    }
    if (prog === "invoke-expression" && anyDownloader) v.add("NET_DOWNLOAD_EXEC");
    if ((prog === "powershell" || prog === "pwsh") && (hasFlag(toks, p.encoded_flags) || runsEncoded(toks))) v.add("ENCODED_COMMAND");

    // Version queries are always harmless.
    // `rm version` is none.
    const changes = toks[1]?.toLowerCase() === "version" && ["FS_DELETE", "WRITE_WS", "DYNAMIC_EXEC"].includes(p.commands.find((r) => ruleMatches(r, prog, toks))?.code ?? "");
    if (toks.length === 2 && !changes && (["--version", "-v", "-version", "version"].includes(toks[1]!.toLowerCase()) || toks[1] === "-V")) {
      v.add("VERSION");
      continue;
    }

    let ruleToks = toks;
    let gitCwd: string | null = null;
    /** Programs that a setting of git starts. */
    let starts: string[] = [];
    if (prog === "git") [ruleToks, gitCwd, starts] = gitGlobals(toks, ws, v);
    const ruleFor = (words: string[]) => p.commands.find((r) => ruleMatches(r, prog, words));
    // `python \-uc '…'`: Git Bash takes the backslash away.
    const unescaped = toks.map((t) => parsed.unescaped.get(t) ?? t);
    const spellings = unescaped.some((t, i) => t !== toks[i]) ? [toks, unescaped] : [toks];
    const inline = spellings.some(inlineCode);
    // `bun --cwd x add y`: the word after an option may be its value.
    const places = (words: string[]) => ((prog === "bun" || prog === "deno") && !inline ? runtimeCommands(words) : []);
    if (places(toks).length > MAX_NAMES) v.add("UNPARSED");
    const placed = (words: string[]) => places(words).map((w) => ruleFor([first, ...w])).find((r) => r);
    const rule = ruleFor(ruleToks) ?? placed(toks);
    if (spellings.length > 1) {
      const [words, , more] = prog === "git" ? gitGlobals(unescaped, ws, v) : [unescaped, "", []];
      const other = ruleFor(words) ?? placed(unescaped);
      if (other) v.add(other.code);
      starts = [...starts, ...more];
    }
    let code: string;
    if (prog === "gh" && ruleToks[1]?.toLowerCase() === "api") code = ghApiCode(ruleToks);
    else if (rule) code = rule.code;
    // `deno run https://…`, `uv run https://…`, `go run x@latest`: code from the network, like `npx` (T-316, T-322).
    else if (spellings.some((words) => remoteCode(words).length > 0)) code = "PKG_EXEC";
    else if (p.interpreters.includes(prog)) code = inline || hasFlag(toks, p.inline_flags) || toks.length === 1 ? "INLINE_CODE" : "RUN_SCRIPT";
    else if (NAV.includes(prog)) code = "READ_CMD";
    else if (first.includes("/") || first.includes("\\")) code = v.away || isScriptPath(first, cx) ? "RUN_SCRIPT" : "UNKNOWN_COMMAND";
    else code = "UNKNOWN_COMMAND";

    if (NAV.includes(prog)) {
      if (toks.slice(1).some(hasWildcard)) cx.disk.lost = true;
      const to = resolvePath(toks.slice(1).find((t) => !/^(?:[-/]\w*|--)$/.test(t)) ?? ".", cx.dirs.at(-1)!, true);
      // Only inside the workspace: the disk is looked at there, never on a network share.
      if (to !== null && cx.dirs.length < 8 && !cx.dirs.includes(to) && withinDir(normalize(to), root)) cx.dirs.push(to);
    }

    // Commands that were not known before T-322 only ask: with a secret file next to them (`uv run --env-file .env -w x a.py | tee log`) they are not refused.
    const onlyAsks = code !== "PKG_PUBLISH" && (/^(?:conda|conda_env|pipenv|pdm|hatch|bundle|gem)$/.test(prog) || (!rule && code === "PKG_EXEC" && prog !== "deno"));
    if (NETWORK_CODES.includes(code) && !onlyAsks) hasNetwork = true;
    if (p.downloaders.includes(prog)) downloaded = true;
    v.add(code);
    if (!v.away) {
      // Only what a wrapper leaves over keeps its words as typed.
      const same = toks.every((t, i) => t === seg.tokens[seg.tokens.length - toks.length + i]);
      const call: ReadCall = { parsed, at, prog, toks, raw: same ? seg.raw.slice(-toks.length) : toks.map((t) => (t.includes("$") ? `"${t}"` : requote(t))), shell, disk: onDisk(cx) };
      const ps = powershellWords(call);
      if (["READ_CMD", "GIT_READ"].includes(code)) {
        for (const c of beyondReading(call)) cx.late.add(c);
        alsoAs(ps);
        alsoAs(expandedWords(call));
      }
      if (ownShell(first, ws)) v.add("UNKNOWN_COMMAND");
      // `powershell -Command 'rg "x;y"'` typed in PowerShell loses the inner quotes.
      if (ps) for (const l of shellRuns(ps)) judgeInside(l, room(), cx);
    }
    // Also for a name the policy does not list (`python3.11 -uc '…'`).
    if (inline) v.add("INLINE_CODE");
    // `bash -c "…"` behind a wrapper or in a chain (`timeout 5 bash -c "rm -rf /c"`), `sh -ec "…"`, `cmd /k …`, `bash <<< '…'`: the line it runs is judged
    // too; it can only raise the tier (T-239, T-265, T-285). A `sh -c` read from its raw text already is left out: the splitter cuts `'a '\''b'\'' c'` in the
    // wrong place, which would only add noise.
    const raw = headRead && seg === parsed.segments[0] && !wrapped;
    if ((!raw && dashC(toks) === "") || stdinCode(toks) !== null) v.add("INLINE_CODE");
    for (const l of shellRuns(toks, raw)) judgeInside(l, room(), cx);
    // `git -c core.pager='rm -rf /c' log`: asks whatever it is, and is refused when the program itself would be.
    if (starts.length) v.add("DYNAMIC_EXEC");
    for (const l of new Set(starts)) if (l.trim()) judgeInside(l, room(), cx);
    // Without its backslashes `.\tool` is no name any more: that spelling counts for a program the policy knows.
    for (const words of [...startedPrograms(toks, cx), ...(spellings.length > 1 ? startedPrograms(unescaped, cx).filter((w) => isKnown(w[0]!)) : [])]) {
      const line = words.map(requote).join(" ");
      if (cx.started.size < MAX_NAMES) cx.started.add(line);
      judgeInside(line, room(), cx);
    }
    if (gitCwd !== null) gitGuard(ruleToks, gitCwd, v);
    if (code === "NET_ACCESS") {
      const hosts = urlHosts(toks);
      if (hosts.length === 0) v.netUnknown = true;
      for (const h of hosts) if (!v.netHosts.includes(h)) v.netHosts.push(h);
      // Local only as a lone command: a `VAR=` prefix, an earlier `export http_proxy=…`, or a second target the
      // parser splits off (`curl http://localhost/ {evil.com}`, PowerShell `(…)`) may still reach out.
      if (k > 0 || parsed.segments.length > 1 || parsed.dynamic || !localOnly(toks)) v.netNotLocal = true;
    }
    if ((RUNNER_CODES.includes(code) || onlyAsks) && toks.slice(1).some((t) => p.downloaders.includes(canonical(t)))) v.fetchHidden = true;

    // Paths named in the arguments.
    const how: PathUse = isDelete(prog) || code === "FS_DELETE" ? { delete: { recursive: isRecursive(toks) } } : code === "WRITE_WS" ? "write" : "read";
    let deleteTargets = 0;
    const progName = programName(first);
    const shape = argShape(toks);
    for (let ti = 1; ti < toks.length; ti++) {
      const t = toks[ti]!;
      if (isPlaceholder(t, placeholders)) continue;
      // `Set-Content env:PERL5OPT '…'`, `Set-Content function:ls '…'`, `cd env:`: sets what the commands after it run as code (T-289).
      if ((how === "write" || NAV.includes(prog)) && CODE_DRIVE.test(t)) v.add("UNPARSED");
      const escaped = parsed.unescaped.get(t);
      if (escaped !== undefined) checkEscaped(t, escaped, ws, how, v, chatDir ? { dir: chatDir, reads: false } : undefined, coreDir);
      // cmd.exe `/log:C:\x`, `/out:C:\x`, `/EXCLUDE:.env`: the value after the first colon is checked like the bare path, and before the
      // `=` split (`/g:C:\x\a=b`). `/w:5`, `/t:Build`, `/g:list.txt` are no path and stay switches. agy's `/C:/x` is a path, not a switch (T-236).
      const sw = /^\/[A-Za-z?]+:(.+)$/.exec(t);
      const swPath = sw && !/^\/[A-Za-z]:\//.test(t) && (looksLikePath(sw[1]!) || sw[1]!.startsWith("$")) ? sw[1]! : null;
      const head = swPath ?? t;
      let whole: string | null = head;
      // PowerShell `-Path:C:\x`, `-Path:$HOME/x`: the value follows the first colon; `-ErrorAction:Stop` is no path (T-235).
      const named = swPath === null ? /^-[A-Za-z]\w*:(.+)$/.exec(head) : null;
      if (named && (looksLikePath(named[1]!) || named[1]!.startsWith("$"))) whole = named[1]!;
      // An option with a value (`--out=/tmp`, `--define=OUT=C:\x`) is no path itself: only what follows a `=` is.
      else if (swPath === null && head.startsWith("-") && head.includes("=")) whole = null;
      // The whole token (`type C:\x\a=b`) and the part after every `=` (`/p:OutDir=C:\x`, `--define=A=B=C:\x`) are each a value (T-238).
      const src = whole ?? head;
      const values = whole === null ? [] : [whole];
      for (let eq = src.indexOf("="); eq !== -1; eq = src.indexOf("=", eq + 1)) {
        const after = src.slice(eq + 1);
        // `awk -v OFS=/`: the value is a separator, not the root folder (T-244). Only awk: `tar --directory=/` and `make PREFIX=/` name a real folder.
        if (AWK_PROGRAMS.has(progName) && /^[\\/]+$/.test(after)) continue;
        values.push(after);
      }
      // `cat <.env`: the file read is glued to the `<`.
      const input = /^\d*<([^<&(].*)$/s.exec(t)?.[1];
      if (input && !values.includes(input)) values.push(input);
      // A short option with its value glued on (`sort -o/tmp/x`, `curl -d@.env`) is checked as that value too, whatever the `=` and `:` forms above did (T-241).
      const glued = gluedValue(t, progName);
      if (glued !== null && !values.includes(glued)) values.push(glued);
      // A comma-separated list (`Get-Content a.txt,C:\x`, `--rootDirs=.,C:\x`): each piece is a value of its own too (T-242).
      for (const val of [...values]) for (const piece of commaPieces(val)) if (!values.includes(piece)) values.push(piece);
      for (const val of values) {
        // A value after `=` or `-Path:` is never a switch; a bare `/x` is one only for programs that take switches (T-237).
        if ((val.startsWith("-") && !val.includes("/") && !val.includes("\\")) || (val === t && isCmdSwitch(t, progName, toks, ti, shape))) continue;
        if (looksLikePath(val)) {
          deleteTargets++;
          checkPath(val, ws, how, v, { dir: chatDir, skills: cx.skills, reads: how === "read" && code === "READ_CMD" && READERS.has(prog) }, coreDir);
        } else if (typeof how === "object" && !val.startsWith("-")) {
          deleteTargets++;
          // `rm -rf $USERPROFILE`: a bare system variable is the system folder itself; any other variable stays unparsed.
          if (val.startsWith("$")) v.add(how.delete.recursive && isSystemVar(val) ? "FS_DELETE_SYSTEM" : "UNPARSED");
        } else if (NAV.includes(prog) && val.startsWith("$") && !PWD_VAR.test(val)) {
          // `cd $dir`: the folder is unknown, and later relative paths are read against the workspace (T-235).
          checkPath(val, ws, how, v, undefined, coreDir);
        }
      }
    }
    if (typeof how === "object" && deleteTargets === 0 && prog !== "git") v.add("UNPARSED");
  }

  for (const target of parsed.redirects) {
    const escaped = parsed.unescaped.get(target);
    if (escaped !== undefined) checkEscaped(target, escaped, ws, "write", v, chatDir ? { dir: chatDir, reads: false } : undefined, coreDir);
    checkPath(target, ws, "write", v, chatDir ? { dir: chatDir, reads: false } : undefined, coreDir);
    v.add("WRITE_WS");
  }

  if (passesOver(cmd)) v.add("UNPARSED");
  const hidden = inTicks(cmd);
  // Each is judged on its own.
  if (hidden.length > 1000) v.add("UNPARSED");
  for (const text of hidden.slice(0, 1000)) {
    if (cx.ticked.has(text)) continue;
    cx.ticked.add(text);
    if (!isHiddenCommand(text, cmd, room(), cx)) continue;
    v.add("UNPARSED");
    judgeInside(text, room(), cx);
  }

  // A download hidden in inline code or dynamic syntax: taint only, the tier comes from those codes (T-203).
  if (v.codes.some((c) => OPAQUE_CODES.includes(c)) && (anyDownloader || namesDownloader(lower))) v.fetchHidden = true;

  if (namesCodexLogin(cmd)) v.add("SECRET_READ");
  // Secrets sent over the network.
  if (hasNetwork && v.codes.includes("SECRET_READ")) {
    const uploads = parsed.segments.some((s) => hasFlag(s.tokens, p.upload_flags)) || parsed.segments.some((s) => s.tokens.some((t) => t.startsWith("@") || /^-[A-Za-z]+@/.test(t)));
    if (uploads || parsed.segments.some((s) => s.piped)) v.add("SECRET_EXFIL");
  }
}

/**
 * `lower` has a downloader (`curl`, `curl.exe`, `iwr`, `wget`, `Invoke-WebRequest`…) where a command starts:
 * line start, after `; & | ( { $( \` =` or a quote (`$r = Invoke-RestMethod …`), or after `-Command` / `-c` / `/c`. A word inside a commit
 * message (`git commit -m "$(cat <<EOF … fix curl …)"`) is not a command (T-203).
 */
function namesDownloader(lower: string): boolean {
  const p = policy();
  const names = [...p.downloaders, ...Object.keys(p.aliases).filter((k) => p.downloaders.includes(p.aliases[k]!))];
  const alt = names.map((n) => n.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")).join("|");
  return new RegExp(`(?:^|[;&|({\`\\n"'=]|\\$\\(|\\s-command\\s|\\s-c\\s|\\s/c\\s)\\s*(?:&\\s*)?(?:${alt})(?:\\.exe)?(?=$|[\\s"';|)&])`, "m").test(lower);
}

/** What "remember" keeps of a command: its words as typed (a rule is matched against the typed text, T-290), and whether anything may follow them. */
interface Remembered {
  words: string[];
  open: boolean;
}

/**
 * A single plain shell command as "remember" keeps it; null for pipelines, chains, redirects, dynamic syntax, and when the line
 * can be read as another command too: `ash -c "npm test"` would be remembered as `ash *`, which covers any command (T-256, T-265).
 */
function remembered(cmd: string): Remembered | null {
  const first = plainWords(unwrapShell(cmd));
  const same = (r: Remembered | null) => r !== null && r.open === first?.open && r.words.join(" ") === first.words.join(" ");
  return first && otherReadings(cmd).every((r) => same(plainWords(r))) ? first : null;
}

/** A word that means the same with and without quotes and is no pattern: only such words go into a saved rule. */
const RULE_WORD = /^[\p{L}\p{M}\p{N}_@+=:,.\/\\~-]+$/u;
/** `git` options before the subcommand: these take the next word, those take none. After any other one the subcommand is not sure. */
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);
const GIT_FLAGS = /^(?:-[pP]|--(?:paginate|bare|(?:no|literal|glob|noglob|icase)-[a-z-]+|(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path)=.+))$/;

/** How many words name the program and its subcommand (`git -C sub status` → 4); null when the subcommand is missing or not sure. */
function subcommandEnd(prog: string, toks: string[]): number | null {
  // `bun run npm install x`, `python -m pip install x`: the program inside, or the rule would cover whatever they start (T-303).
  if ((prog === "bun" && toks[1] === "run") || (/^(?:python[\d.]*|py)$/.test(prog) && toks[1] === "-m")) {
    const inner = toks.slice(2);
    // A wrapper is never remembered: `bun run timeout *` would cover any command.
    const end = inner[0] === undefined || inner[0].startsWith("-") || isWrapper(inner[0]) ? null : subcommandEnd(canonical(inner[0]), inner);
    return end === null || (prog !== "bun" && (runsModules(inner[0]!) || inner[0]!.includes(".__"))) ? null : end + 2;
  }
  if (pythonModules(toks).length > 0) return null;
  // `ruby *` would cover every program that ruby starts.
  if (rubyGem(toks)) return null;
  // `deno run -A https://x/y.ts a`: up to the address, or the rule would cover any (T-316). For `uv run -w x a.py` only the whole command.
  const remote = remoteCode(toks).filter((i) => prog === "deno" || !toks[i]!.startsWith("-")).at(-1);
  if (remote !== undefined) return remote + 1;
  if (!policy().subcommand_programs.includes(prog)) return 1;
  let i = 1;
  if (prog === "git") while (GIT_VALUE_OPTIONS.has(toks[i] ?? "") || GIT_FLAGS.test(toks[i] ?? "")) i += GIT_VALUE_OPTIONS.has(toks[i]!) ? 2 : 1;
  // `conda env *` would cover `conda env create` too.
  if (prog === "conda" && toks[1] === "env") i = 2;
  // `pnpm --filter x publish`, `cargo +nightly publish`: the word after an option may be its value.
  return toks[i] === undefined || /^[-+]/.test(toks[i]!) ? null : i + 1;
}

function plainWords(line: string): Remembered | null {
  const parsed = parse(line);
  if (parsed.dynamic || parsed.redirects.length || parsed.segments.length !== 1) return null;
  const toks = parsed.segments[0]!.tokens;
  const first = toks[0];
  if (first === undefined || first.includes("=")) return null;
  if (isWrapper(first) || stdinCode(toks) !== null) return null;
  const end = subcommandEnd(canonical(first), toks);
  // Without a sure subcommand only this very command is remembered.
  const words = end === null ? toks : toks.slice(0, end);
  return words.every((w) => RULE_WORD.test(w)) ? { words, open: end !== null } : null;
}

/** What is stored when the user remembers a shell approval: `npm install *`, `git -C sub status *`, or one exact command (`pnpm --filter x test`). */
export function shellPattern(cmd: string): string | null {
  const r = remembered(cmd);
  return r ? `${r.words.join(" ")}${r.open ? " *" : ""}` : null;
}

/** The whole command as a rule that covers nothing else; null when it is no plain command or has a word that a rule could not hold exactly. */
export function exactPattern(cmd: string): string | null {
  const parsed = parse(unwrapShell(cmd));
  const words = parsed.segments[0]?.tokens ?? [];
  return remembered(cmd) && words.every((w) => RULE_WORD.test(w)) ? words.join(" ") : null;
}

/** Does a remembered shell pattern (`npm install *`) cover this command? */
export function shellMatches(pattern: string, cmd: string): boolean {
  const want = pattern.replace(/\*+$/, "").trim().split(/\s+/).filter(Boolean);
  const words = remembered(cmd)?.words;
  return !!words && want.length > 0 && words.length === want.length && words.every((w, i) => w === want[i]);
}
