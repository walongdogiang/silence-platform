// A tool call of any AI over ACP → neutral ToolCalls (T-367.5, docs/adapters/acp.md). Nobody checked these AIs one by one, so a call is
// read by what it carries (a command, a diff, a server and a tool), never by the name or the `kind` the AI gives it: `kind` is optional
// and only a label. What cannot be read for sure, or says two things at once, is `unreadable`: the user gets the whole request to read.
import path from "node:path";
import { UNREADABLE } from "../../permissions/rules.js";
import { hasAddress } from "../../permissions/unasked.js";
import { unwrapShell } from "../../risk/unwrap.js";
import { type AcpToolCall, callOutput } from "../shared/acp/protocol.js";
import type { SharedCall } from "../shared/acp/sharedServers.js";
import { oneQuotedScript } from "../shared/oneQuotedScript.js";
import { CORE_TOOL_SERVER, type ToolCall, type ToolKind } from "../types.js";

/** Whose call it is, and the chat's folder. */
export interface CallOf {
  /** Id of the AI (`acp-foo`): it leads `raw.tool`, so a rule saved for one AI never opens another. */
  ai: string;
  cwd: string;
  /** What of the core is behind a server and a tool, under the names this session has for them. */
  own?: (server: string, tool: string, args: Record<string, unknown>) => OwnTool | undefined;
}

/** A tool of the core itself, or one of a shared MCP server (T-367.9, T-379.6). */
export type OwnTool = { core: string } | { shared: SharedCall };

type Args = Record<string, unknown>;
type Shape = Pick<ToolCall, "kind" | "name" | "args"> & Partial<ToolCall> & { input?: Args };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isObject = (v: unknown): v is Args => typeof v === "object" && v !== null && !Array.isArray(v);
const inputOf = (t: AcpToolCall): Args => (isObject(t.rawInput) ? t.rawInput : {});
/** Says nothing: missing, off or empty. */
const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) ? v.length === 0 : isObject(v) && Object.keys(v).length === 0);
/** `file_path`, `filePath` and `FilePath` are one name. */
const plain = (key: string) => key.replace(/[_-]/g, "").toLowerCase();
const words = (list: string) => new Set(list.split(" "));

const COMMAND = words("command cmd commandline shellcommand script argv");
/** What else a command may come with and still be all that runs. */
const COMMAND_NOTES = words("description explanation reason justification title timeout timeoutms timeoutsec yieldtimems maxoutputtokens login tty isbackground runinbackground background");
const FOLDER = words("cwd workdir workingdir workingdirectory");
const PATH = words("path filepath file filename absolutepath targetfile targetpath notebookpath");
const PATTERN = words("pattern regex query search searchterm");
/** Only a search in what files hold has one of these. */
const CONTENT_SEARCH = words("regex query search searchterm glob include outputmode headlimit caseinsensitive ignorecase multiline");
// `n`, `i`, `a`, `b`, `c`: the options of `rg` as Claude names them.
const SEARCH_NOTES = words("description explanation type limit offset maxresults headlimit outputmode caseinsensitive ignorecase casesensitive multiline context action respectgitignore filepattern include includes n i a b c");
const READ_NOTES = words("description explanation type offset limit line lines startline endline linestart lineend maxlines encoding pages");
/** What a change of files may come with; anything else may be one more file. */
const EDIT_NOTES = words("description explanation reason instruction instructions type oldstring oldstr oldtext oldcontent replaceall recursive");
const QUERY_NOTES = words("numresults maxresults limit count alloweddomains blockeddomains");
const URL_NOTES = words("url prompt description format type action query timeout maxlength maxchars");
const MOVE_FROM = words("from source src sourcepath oldpath frompath path filepath");
const MOVE_TO = words("to destination dest destinationpath newpath topath");
const NEW_TEXT = words("content newstring newstr newtext contents");
const MCP_KEYS = words("server tool arguments");
/** Names its files in its own text: judged by nobody. */
const PATCH = words("patch diff patchtext");

/** The values of the parameters named in `names`, without the empty ones. */
const pick = (input: Args, names: Set<string>): unknown[] => Object.entries(input).filter(([k, v]) => names.has(plain(k)) && !isEmpty(v)).map(([, v]) => v);
const has = (input: Args, names: Set<string>) => pick(input, names).length > 0;
const others = (input: Args, ...known: Array<Set<string>>) => Object.entries(input).filter(([k, v]) => !isEmpty(v) && !known.some((n) => n.has(plain(k))));

/** `/C:/x` → `C:/x`. */
const plainPath = (p: string) => (/^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p);

/** One place, however it is written. */
function placeOf(p: string, cwd: string): string {
  const abs = path.resolve(cwd, plainPath(p)).replace(/\\/g, "/");
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

/** Every file a call names, each once: its arguments, then its locations. `null`: one of them is no path. */
function namedPaths(t: AcpToolCall, cwd: string): string[] | null {
  const all = [...pick(inputOf(t), PATH), ...(t.locations ?? []).map((l) => l?.path).filter((p) => !isEmpty(p))];
  if (!all.every((p): p is string => typeof p === "string")) return null;
  const seen = new Map(all.map((p) => [placeOf(p, cwd), plainPath(p)] as const).reverse());
  return [...seen.values()].reverse();
}

/**
 * What an update adds to what is known of a call: only changed fields are sent, `null` and a missing field change nothing. Claude sends
 * the first `tool_call` with an empty `rawInput`; an empty one says nothing either. A new `content` stands for the whole old one.
 */
export function merged(old: AcpToolCall | undefined, t: AcpToolCall): AcpToolCall {
  const out: Args = { ...old };
  for (const [k, v] of Object.entries(t)) if (v !== undefined && v !== null && !(k === "rawInput" && isEmpty(v) && !isEmpty(old?.rawInput))) out[k] = v;
  // An update may bring other marks than the first message did.
  if (isObject(old?._meta) && isObject(t._meta)) out._meta = { ...old._meta, ...t._meta };
  return out as AcpToolCall;
}

const clean = (v: string, bad: RegExp, max = 64) => v.replace(bad, "_").slice(0, max) || "?";

/** The MCP server and tool a call goes to: `mcp__server__tool` (Claude), or `server` and `tool` in its input (Codex). */
function mcpOf(t: AcpToolCall): { server: string; tool: string; args: Args } | undefined {
  const input = inputOf(t);
  const name = str(t.name);
  if (name.startsWith("mcp__")) {
    const [server, ...tool] = name.slice("mcp__".length).split("__");
    return { server: server || "?", tool: tool.join("__") || "?", args: input };
  }
  if (!str(input.server) || !str(input.tool)) return undefined;
  const { server, tool, arguments: args, ...rest } = input;
  const more = Object.fromEntries(Object.entries(rest).filter(([, v]) => !isEmpty(v)));
  // One name twice: which one the server gets is not known, so both stay, and the card shows both (T-379.2).
  const flat = isObject(args) && !Object.keys(more).some((k) => Object.hasOwn(args, k));
  return { server: str(server), tool: str(tool), args: { ...(flat ? args : isEmpty(args) ? {} : { arguments: args }), ...more } };
}

/** A call the core runs and judges itself when it comes, as rules, cards and logs know it: by the real names. */
export function ownToolCall(own: OwnTool, args: Args, callId: string, cwd: string): ToolCall {
  if ("core" in own) return { callId, kind: "agent", name: own.core, args, raw: { tool: `mcp__${CORE_TOOL_SERVER}__${own.core}`, input: args }, cwd };
  const { id, server, tool } = own.shared;
  const name = `mcp__${server}__${tool}`;
  return { callId, kind: "mcp", name, args, raw: { tool: name, input: args }, mcp: { server, tool, readOnly: false, shared: id }, cwd };
}

/**
 * The tool of the core this call says it goes to, and nothing else with it. `sure`: only when the program of the AI says so, by the
 * name of the tool or by its mark for an MCP call (Codex, which sends no name). A server and a tool in the input alone may be the model's own
 * words in a call of any other tool: good enough for a call that ended, which is held to the one that came (`cameToCore`), and never a
 * reason to let one through.
 */
export function ownCall(t: AcpToolCall, of: CallOf, sure = false): ToolCall | undefined {
  const mcp = of.own && mcpOf(t);
  if (!mcp || saysMore(t) || t.kind === "switch_mode") return undefined;
  if (!str(t.name).startsWith("mcp__") && ((sure && t._meta?.is_mcp_tool_call !== true) || str(t.name) || others(inputOf(t), MCP_KEYS).length)) return undefined;
  const own = of.own!(mcp.server, mcp.tool, mcp.args);
  // No tool of the core takes a command; one of a shared server may.
  if (!own || ("core" in own && has(mcp.args, COMMAND))) return undefined;
  return ownToolCall(own, mcp.args, str(t.toolCallId), of.cwd);
}

const mcpName = (server: string, tool: string) => `mcp__${clean(server, /[^\w-]/g)}__${clean(tool, /[^\w-]/g, 128)}`;

/**
 * `mcp__silence__…` is how the core names its own tools, and rules and work modes let those through. The AI knows them by another name
 * (`ownName`), so a call that would get this one goes to somebody else: it is refused (as agy T-264, Codex T-267).
 */
export function hasReservedName(t: AcpToolCall): boolean {
  const mcp = mcpOf(t);
  return mcp !== undefined && mcpName(mcp.server, mcp.tool).startsWith(`mcp__${CORE_TOOL_SERVER}__`);
}

const diffsOf = (t: AcpToolCall) => (Array.isArray(t.content) ? t.content : []).filter((c) => c?.type === "diff");
const EDITS = new Set(["edit", "delete", "move"]);
/** `other` is also what a call without a kind is. */
const isPlain = (t: AcpToolCall) => !t.kind || t.kind === "other";

/** An MCP call that also changes a file or runs a command. `command` may be an argument of the tool, unless the call also says that it runs one. */
const saysMore = (t: AcpToolCall) => diffsOf(t).length > 0 || EDITS.has(str(t.kind)) || (has(inputOf(t), COMMAND) && (t.kind === "execute" || !str(t.name).startsWith("mcp__")));

/** What a call that cannot be read is about, as strict as its parts allow: Ask and Plan let reading through by this. */
function kindOf(t: AcpToolCall): ToolKind {
  if (has(inputOf(t), COMMAND) || t.kind === "execute") return "shell";
  // A new text in a call that says it only looks.
  if (diffsOf(t).length || EDITS.has(str(t.kind)) || has(inputOf(t), NEW_TEXT) || has(inputOf(t), PATCH)) return "edit";
  // One more parameter does not make a page a file.
  if ((t.kind === "read" || t.kind === "search") && givesAddress(t)) return "fetch";
  if (t.kind === "read" || t.kind === "search" || (isPlain(t) && urlOf(inputOf(t)))) return isWeb(inputOf(t)) ? "fetch" : (t.kind as ToolKind);
  return t.kind === "fetch" ? t.kind : "other";
}

/** The whole request for the card, under one key: Studio shows only the command of an input that has one. */
function unreadable(t: AcpToolCall): Shape[] {
  const { kind, title, name, rawInput, locations, content } = t;
  const request = Object.fromEntries(Object.entries({ kind, name, title, rawInput, locations, content }).filter(([, v]) => !isEmpty(v)));
  return [{ kind: kindOf(t), name: UNREADABLE, args: {}, input: { request } }];
}

function shell(t: AcpToolCall, cwd: string): Shape[] {
  const input = inputOf(t);
  const [command, ...more] = pick(input, COMMAND);
  if (typeof command !== "string" || !command.trim() || more.length || others(input, COMMAND, COMMAND_NOTES, FOLDER).length) return unreadable(t);
  const folders = pick(input, FOLDER);
  if (folders.length > 1 || folders.some((f) => typeof f !== "string")) return unreadable(t);
  const at = folders.length ? path.resolve(cwd, plainPath(folders[0] as string)) : cwd;
  const rel = path.relative(path.resolve(cwd), at);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return unreadable(t);
  return [{ kind: "shell", name: "shell", args: { command: oneQuotedScript(command) }, input, ...(rel ? { cwd: at, root: cwd } : {}) }];
}

const sameText = (a: string, b: string) => a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");

/** One call per file of the diffs. A file that is named but has no diff is changed in a way the card would not show. */
function edits(t: AcpToolCall, cwd: string): Shape[] {
  const input = inputOf(t);
  const diffs = diffsOf(t);
  const named = namedPaths(t, cwd);
  if (!named || others(input, PATH, NEW_TEXT, EDIT_NOTES).length || !diffs.every((d) => str(d.path) && typeof d.newText === "string" && (isEmpty(d.oldText) || typeof d.oldText === "string"))) return unreadable(t);
  const files = new Set(diffs.map((d) => placeOf(d.path!, cwd)));
  if (files.size !== diffs.length || named.some((p) => !files.has(placeOf(p, cwd)))) return unreadable(t);
  if (t.kind === "delete" && diffs.every((d) => d.newText === "")) return each(diffs.map((d) => ({ kind: "edit", name: "edit", args: { path: plainPath(d.path!), delete: true } })), t);
  if (t.kind === "delete" || t.kind === "move") return unreadable(t);
  // Not in the diff: it changes the first place only, and the AI all of them.
  const all = Object.entries(input).find(([k]) => plain(k) === "replaceall")?.[1];
  // Every new text the input has must be the one of the diff: the card shows the diff alone.
  const agrees = ([k, v]: [string, unknown]) =>
    typeof v === "string" && diffs.length === 1 && (/^contents?$/.test(plain(k)) ? sameText(v, diffs[0]!.newText!) : diffs[0]!.newText!.replace(/\r\n/g, "\n").includes(v.replace(/\r\n/g, "\n")));
  if (!Object.entries(input).filter(([k, v]) => NEW_TEXT.has(plain(k)) && !isEmpty(v)).every(agrees)) return unreadable(t);
  return each(
    diffs.map((d): Shape => {
      const file = plainPath(d.path!);
      if (isEmpty(d.oldText)) return { kind: "write", name: "write", args: { path: file, content: d.newText! }, input: { path: file, content: d.newText! } };
      const args = { path: file, old: d.oldText!, new: d.newText!, ...(isEmpty(all) ? {} : { replaceAll: all }) };
      return { kind: "edit", name: "edit", args, input: args };
    }),
    t,
  );
}

/** Several calls of one request: it runs once all are allowed, so each names all files it writes. */
function each(calls: Shape[], t: AcpToolCall): Shape[] {
  if (!calls.length) return unreadable(t);
  const all = calls.map((c) => str(c.args.path));
  return calls.length === 1 || !["write", "edit"].includes(calls[0]!.kind) ? calls : calls.map((c) => ({ ...c, alsoWrites: all }));
}

/** `known`: the other parameters such a call may have. One nobody knows may name another file. */
function byPath(t: AcpToolCall, cwd: string, known: Array<Set<string>>, one: (p: string) => Shape): Shape[] {
  if (others(inputOf(t), PATH, ...known).length) return unreadable(t);
  return each((namedPaths(t, cwd) ?? []).map(one), t);
}

function move(t: AcpToolCall, cwd: string): Shape[] {
  const input = inputOf(t);
  const [from, to] = [pick(input, MOVE_FROM), pick(input, MOVE_TO)];
  if (others(input, MOVE_FROM, MOVE_TO, EDIT_NOTES).length || from.length !== 1 || to.length !== 1 || typeof from[0] !== "string" || typeof to[0] !== "string") return unreadable(t);
  const ends = new Set([placeOf(from[0], cwd), placeOf(to[0], cwd)]);
  if ((t.locations ?? []).some((l) => !isEmpty(l?.path) && !ends.has(placeOf(str(l.path), cwd)))) return unreadable(t);
  return [{ kind: "edit", name: "edit", args: { path: plainPath(from[0]), moveTo: plainPath(to[0]) } }];
}

/** Is one of its values the address of a page? Not the words of a search: those are looked for, not opened. */
const givesAddress = (t: AcpToolCall): boolean => hasAddress([t.rawInput, t.locations]);

/** Codex reports the web as a `search` with an `action` (T-367.1). */
const isWeb = (input: Args) => urlOf(input) !== "" || isObject(input.action);

/** The address of a page, only from a field for it: a search in the code may well be for a URL. */
const urlOf = (input: Args): string => str(input.url) || (isObject(input.action) ? str(input.action.url) : "");

function fetch(t: AcpToolCall): Shape[] {
  const input = inputOf(t);
  const url = urlOf(input);
  // A method, a body or a second address: the card would show the first address only.
  const action = isObject(input.action) ? input.action : {};
  if (others(action, PATTERN, words("type url queries")).length || (str(input.url) && str(action.url) && input.url !== action.url)) return unreadable(t);
  if (url) return others(input, URL_NOTES).length ? unreadable(t) : [{ kind: "fetch", name: "web_fetch", args: { url } }];
  const [query] = [...pick(input, PATTERN), ...(isObject(input.action) ? pick(input.action, PATTERN) : [])];
  return typeof query === "string" && !others(input, PATTERN, URL_NOTES, QUERY_NOTES).length ? [{ kind: "fetch", name: "web_search", args: { query } }] : unreadable(t);
}

function search(t: AcpToolCall, cwd: string): Shape[] {
  const input = inputOf(t);
  const paths = namedPaths(t, cwd);
  // A parameter nobody knows may be the folder, or a text to write; without any the call may be a search of the web.
  if (!paths || others(input, PATTERN, PATH, CONTENT_SEARCH, SEARCH_NOTES).length || (!has(input, PATTERN) && !paths.length)) return unreadable(t);
  const pattern = pick(input, PATTERN).find((v): v is string => typeof v === "string") ?? "";
  const glob = Object.entries(input).filter(([k]) => /^(?:glob|includes?|filepattern)$/.test(plain(k))).flatMap(([, v]) => v).filter((v) => typeof v === "string" && v).join(" ");
  // Names or contents: when the call does not say which, a pattern that could be a path is judged as both.
  const both = !has(input, CONTENT_SEARCH) && /[\\/*~$]|\.\./.test(pattern);
  return (paths.length ? paths : [undefined]).flatMap((p): Shape[] => {
    const at = p === undefined ? {} : { path: p };
    return [{ kind: "search", name: "grep", args: { pattern, ...at, ...(glob ? { glob } : {}) } }, ...(both ? [{ kind: "search" as const, name: "glob", args: { pattern, ...at } }] : [])];
  });
}

function shapes(t: AcpToolCall, cwd: string): Shape[] {
  // ACP allows any JSON there. A text or a list has no names that say what it is: nothing else of the call may speak for it.
  if (!isEmpty(t.rawInput) && !isObject(t.rawInput)) return unreadable(t);
  const input = inputOf(t);
  const mcp = mcpOf(t);
  const command = has(input, COMMAND);
  const diff = diffsOf(t).length > 0;
  if (mcp) {
    if (saysMore(t)) return unreadable(t);
    const name = mcpName(mcp.server, mcp.tool);
    return [{ kind: "mcp", name, args: mcp.args, input: mcp.args, mcp: { server: mcp.server, tool: mcp.tool, readOnly: false } }];
  }
  if (command) return diff ? unreadable(t) : shell(t, cwd);
  if (diff) return edits(t, cwd);
  switch (t.kind) {
    case "execute":
      return unreadable(t);
    case "read": {
      if (urlOf(input)) return fetch(t);
      // A tool for files that takes addresses as well: it is a page that comes in, or a card would say that a file is read.
      const named = namedPaths(t, cwd) ?? [];
      if (named.some((p) => hasAddress(p))) return named.length > 1 || others(input, PATH, READ_NOTES).length ? unreadable(t) : [{ kind: "fetch", name: "web_fetch", args: { url: named[0]!.trim() } }];
      return byPath(t, cwd, [READ_NOTES], (p) => ({ kind: "read", name: "read", args: { path: p } }));
    }
    case "search":
      return isWeb(input) ? fetch(t) : givesAddress(t) ? unreadable(t) : search(t, cwd);
    case "fetch":
      return fetch(t);
    case "edit":
      return byPath(t, cwd, [NEW_TEXT, EDIT_NOTES], (p) => ({ kind: "edit", name: "edit", args: { path: p } }));
    case "delete":
      return byPath(t, cwd, [EDIT_NOTES], (p) => ({ kind: "edit", name: "edit", args: { path: p, delete: true } }));
    case "move":
      return move(t, cwd);
    default:
      // A label the AI left out does not make a new text for a file something else.
      if (has(input, PATCH)) return unreadable(t);
      if (has(input, PATH) && has(input, NEW_TEXT)) return byPath(t, cwd, [NEW_TEXT, EDIT_NOTES], (p) => ({ kind: "edit", name: "edit", args: { path: p } }));
      if (isPlain(t) && urlOf(input)) return fetch(t);
      // Nothing but a title: it may be a command.
      if (isPlain(t) && isEmpty(t.rawInput)) return unreadable(t);
      return [{ kind: "other", name: "other", args: input, input: { ...(str(t.name) ? { tool: t.name } : {}), ...(str(t.title) ? { title: t.title } : {}), ...input } }];
  }
}

/** An MCP name that had to be cleaned may stand for two tools: then no allow rule can be saved for it (`ruleFor`). */
function toolOf(s: Shape): string {
  if (s.mcp) return s.name === `mcp__${s.mcp.server}__${s.mcp.tool}` ? s.name : "mcp";
  if (s.args.delete === true) return "delete";
  if (s.args.moveTo !== undefined) return "move";
  return ["write", "edit", "web_search"].includes(s.name) ? s.name : s.kind;
}

/** The calls behind one request, in the order they are asked about; it may run only when each is allowed. Never empty. */
export function toolCalls(t: AcpToolCall, of: CallOf): ToolCall[] {
  const own = ownCall(t, of);
  if (own) return [own];
  const id = str(t.toolCallId);
  const all = shapes(t, of.cwd);
  return all.map(({ input, ...s }, n) => ({
    callId: all.length > 1 ? `${id}#${n}` : id,
    cwd: of.cwd,
    ...s,
    raw: { tool: `${of.ai}__${toolOf(s)}`, input: input ?? { ...inputOf(t), ...s.args } },
  }));
}

/** Can the call be read already? Claude names a tool first and sends its arguments later. */
export const isReadable = (calls: ToolCall[]) => calls.every((c) => c.name !== UNREADABLE);

/** Does the call change something, or could it? An unreadable read could not. */
export const canChange = (c: ToolCall) => ["write", "edit", "shell"].includes(c.kind) || (c.kind === "fetch" && c.name !== "web_search");

/**
 * Does it hand the address of a page to something that is no shell, and not as the words of a search, whatever the call is named (MCP, a tool nobody knows)? Then
 * it may well open it (T-367.11). Not what it gave back: a file it read may have addresses in it.
 */
export function takesAddress(t: AcpToolCall, calls: ToolCall[]): boolean {
  return calls.some((c) => !["shell", "write", "edit"].includes(c.kind) && c.name !== "web_search") && givesAddress(t);
}

/** The same value whatever the order of its keys. */
const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical) : isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v);

/**
 * How the finished call `t` stands to the request that was allowed. Only what the AI itself wrote down is compared, its input and its kind,
 * and nothing is read into it: Claude and Codex keep both to the end, while the diff may come back with other lines around it (measured
 * 2026-12-27). `late`: the request had no input, so there is nothing to hold the call to.
 */
export function sinceAllowed(request: AcpToolCall, t: AcpToolCall): "same" | "late" | "changed" {
  if ((request.kind && t.kind && request.kind !== t.kind) || (request.name && t.name && request.name !== t.name)) return "changed";
  const [before, now] = [request, t].map((x) => (isEmpty(x.rawInput) ? "" : JSON.stringify(canonical(x.rawInput))));
  if (before !== now) return isEmpty(request.rawInput) ? "late" : "changed";
  return !request.kind && t.kind && t.kind !== "other" ? "late" : "same";
}

/**
 * Name and arguments of the chat row. Never the AI's own name for a tool alone: the core acts on some names (`update_steps` is shown as the
 * list of steps and nowhere else), and `tool …` is none of them.
 */
export function row(t: AcpToolCall, of: CallOf): { name: string; args: Args } {
  const calls = toolCalls(t, of);
  const first = calls[0]!;
  const label = str(t.title) || str(t.name);
  if (hasReservedName(t)) return { name: `tool ${clean(str(t.name) || label, /[^\w.-]/g)}`, args: first.args };
  if (first.name === UNREADABLE) return { name: first.kind === "other" ? `tool ${clean(label, /[^\w.-]/g)}` : first.kind, args: label ? { description: label } : {} };
  if (first.kind === "shell") return { name: "shell", args: { command: unwrapShell(str(first.args.command)) } };
  if (first.kind === "other") return { name: `tool ${clean(str(t.name) || label, /[^\w.-]/g)}`, args: { ...first.args, ...(label ? { description: label } : {}) } };
  if (first.kind === "write" || first.kind === "edit") return { name: calls.some((c) => c.name === "edit") ? "edit" : "write", args: calls.length > 1 ? { paths: calls.map((c) => c.args.path) } : first.args };
  return { name: first.name, args: first.args };
}

/** A search with words and no folder: it may have been one of the web. */
const maybeWeb = (t: AcpToolCall, calls: ToolCall[]) => calls[0]!.kind === "search" && calls[0]!.args.path === undefined && Object.keys(inputOf(t)).some((k) => /^(?:query|search|searchterm)$/.test(plain(k)));

/** What a finished call gave. Pages, searches of the web, MCP and tools nobody knows bring text from outside. */
export function result(t: AcpToolCall, of: CallOf): { output: string; files?: string[]; untrusted: boolean } {
  const calls = toolCalls(t, of);
  const files = calls.filter((c) => c.kind === "write" || c.kind === "edit").flatMap((c) => [c.args.path, c.args.moveTo]).filter((p): p is string => typeof p === "string");
  const output = callOutput(t);
  // `status` stands in for no output at all.
  const said = output !== "" && output !== str(t.status);
  return { output, ...(files.length ? { files } : {}), untrusted: calls.some((c) => c.kind === "fetch" || c.kind === "mcp" || ((c.kind === "other" || c.name === UNREADABLE) && said)) || (said && maybeWeb(t, calls)) };
}
