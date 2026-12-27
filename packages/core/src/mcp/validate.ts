// What the user types for a shared MCP server, checked before it is kept. Refusals say what to do and never repeat a value:
// it may be a key in the wrong field.
import { findLeaks } from "../jobs/leaks.js";
import { McpError, type McpTarget, type McpVar } from "./types.js";

const bad = (message: string): never => {
  throw new McpError("invalid", message);
};

/** Names that only differ here are one name to some AI. */
export const nameKey = (name: string): string => name.toLowerCase().replaceAll("-", "_");

/**
 * It becomes a part of `mcp__<name>__<tool>`, which permission rules read: `__` or a `_` at an end would move the border between the
 * two, `silence` is the core's own, and `claude_ai` is turned off as a whole.
 */
export function checkName(name: string, taken: string[]): void {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,30}[A-Za-z0-9])?$/.test(name) || nameKey(name).includes("__")) bad("a server name has 1 to 32 letters, digits, - or _, and begins and ends with a letter or digit");
  if (/^(?:silence|claude_ai)/.test(nameKey(name))) bad("this server name is reserved");
  if (taken.some((t) => nameKey(t) === nameKey(name))) bad("another server has this name");
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function checkUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return bad("this is not a web address");
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK.has(u.hostname))) bad("the address must begin with https:// (http:// only for this PC)");
  if (u.username || u.password) bad("put the login in a header, not in the address");
  if (u.hash) bad("the address cannot have a # part");
}

/** Set by the core for every request. */
const OUR_HEADERS = new Set(["accept", "connection", "content-length", "content-type", "host", "mcp-protocol-version", "mcp-session-id", "transfer-encoding", "last-event-id"]);

function checkVars(vars: McpVar[], what: "variable" | "header"): void {
  const seen = new Set<string>();
  for (const v of vars) {
    const ok = what === "variable" ? /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(v.name) : /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(v.name) && !OUR_HEADERS.has(v.name.toLowerCase());
    if (!ok) bad(`a ${what} has a name that cannot be used`);
    if (seen.has(v.name.toLowerCase())) bad(`a ${what} is given twice`);
    seen.add(v.name.toLowerCase());
    if (!v.value || v.value.length > 16_384) bad(`a ${what} has no value, or one that is too long`);
    if (what === "header" ? !/^[\x20-\x7e]+$/.test(v.value) : /[\0\r\n]/.test(v.value) && !v.value.includes("-----BEGIN")) bad(`a ${what} has a value with characters that cannot be sent`);
    if (v.value.includes("\0")) bad(`a ${what} has a value with characters that cannot be sent`);
  }
}

/** `--api-key x`, `--token=x`: other programs on the PC can read a command line. */
const SECRET_FLAG = /^--?(?:[\w-]*[-_])?(?:\w*key|\w*token|\w*secret|passw(?:or)?d|passphrase|pwd|credentials?|bearer|auth|pat)s?(?:=(.+))?$/i;
/** `--max-tokens=4096`, `--no-auth`, `--auth none` hold no key. */
const NO_SECRET = /^(?:-.*|\d{1,9}|true|false|yes|no|on|off|none)$/i;
function secretFlag(a: string, next: string | undefined): boolean {
  const m = SECRET_FLAG.exec(a);
  const value = m && (m[1] ?? next);
  return Boolean(value && !/^--?no-/i.test(a) && !NO_SECRET.test(value));
}
/** `docker run -e GITHUB_TOKEN=x`; without a value the variable is passed on, which is the way to do it. */
const SECRET_PAIR = /^(?:-\w|--[\w-]+=)?\w*(?:key|token|secret|passw(?:or)?d|passphrase|pwd|credential|bearer|auth)\w*=.+$/i;
const LOGIN_IN_URL = /[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@/i;
/** They read a line again as a command, and hide what really runs. */
const SHELLS = new Set(["cmd", "powershell", "pwsh", "bash", "sh", "zsh", "wsl", "cscript", "wscript", "mshta", "env", "dash", "ksh", "fish", "busybox", "conhost", "start", "forfiles", "rundll32", "sudo", "runas", "nohup"]);
/** Package managers fetch and run a package in many ways (`npm innit`, `corepack pnpm dlx`); only `npx` and `uvx` are read here. */
const MANAGERS = new Set(["npm", "pnpm", "pnpx", "yarn", "bunx", "corepack", "pipx", "conda", "pip"]);
/** What they run can be a file of this PC, or something they fetch. */
const FETCHES: Record<string, (args: string[]) => boolean> = {
  bun: (a) => a.some((x) => /^(?:x|create|c|init|exec)$/.test(x)),
  deno: (a) => a.some((x) => /^(?:npm|jsr|https?):/i.test(x) || x === "x"),
  // A project of this PC, whose packages its own lock file holds.
  uv: (a) => !a.includes("run") || a.some((x) => /^--with|^(?:tool|x)$|^https?:/i.test(x)),
};
const CONTAINERS = new Set(["docker", "podman", "nerdctl"]);

const programName = (command: string) => command.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(?:exe|cmd|bat|com|ps1)$/, "");

const NPM_EXACT = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/i;
const PY_NAME = String.raw`[A-Za-z0-9][\w.-]*(?:\[[\w,.-]+\])?`;
const PY_EXACT = new RegExp(`^${PY_NAME}(?:@|==)\\d+(?:\\.\\d+)*(?:(?:a|b|rc|\\.post|\\.dev)\\d+)?$`);

/** A package without a version is another program tomorrow. Dependencies of the package are not held by this. */
function checkPinned(program: string, args: string[]): void {
  const npx = program === "npx";
  let pinned = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (npx && (a === "-y" || a === "--yes")) continue;
    const pick = npx ? /^(?:-p|--package)(?:=(.*))?$/.exec(a) : /^--from(?:=(.*))?$/.exec(a);
    const pkg = pick ? (pick[1] ?? args[++i] ?? "") : a;
    if (!pick && a.startsWith("-")) bad(`${program}: only ${npx ? "-y and --package" : "--from"} can stand before the package`);
    if (!pick && pinned) return; // `--package x@1.0.0 command`
    if (!(npx ? NPM_EXACT : PY_EXACT).test(pkg)) bad(`${program}: give the package with its exact version, like name@1.2.3`);
    if (!pick) return;
    pinned = true;
  }
  bad(`${program}: the ${pinned ? "command" : "package"} is missing`);
}

async function checkCommand(command: string, args: string[]): Promise<void> {
  if (!command.trim() || command !== command.trim() || /["%\r\n\0]/.test(command)) bad("the command is empty or has characters that cannot be used; arguments go in their own field");
  if (args.length > 100 || args.some((a) => a.length > 4_000 || /[\r\n\0]/.test(a))) bad("too many arguments, or one that is too long or has a line break");
  const program = programName(command);
  if (SHELLS.has(program)) bad("give the program itself, not a shell that starts it");
  if (MANAGERS.has(program) || FETCHES[program]?.(args)) bad("use npx or uvx with the exact version of the package, or the program itself");
  if (CONTAINERS.has(program) && !args.some((a) => /@sha256:[0-9a-f]{64}$/.test(a))) bad("give the container image with its digest, like name@sha256:…: a tag can be another image tomorrow");
  if (program === "npx" || program === "uvx") checkPinned(program, args);
  if (args.some((a, i) => secretFlag(a, args[i + 1]) || (!SECRET_FLAG.test(a) && SECRET_PAIR.test(a)) || LOGIN_IN_URL.test(a)) || (await findLeaks([command, ...args].join("\n"), true))?.length !== 0) bad("an argument looks like a key or password: other programs can read a command line, so give it as a variable");
}

export async function checkTarget(t: McpTarget): Promise<void> {
  if (t.type === "http") {
    checkUrl(t.url);
    checkVars(t.headers, "header");
  } else {
    await checkCommand(t.command, t.args);
    checkVars(t.env, "variable");
  }
}
