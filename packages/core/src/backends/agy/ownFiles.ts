// The two files in agy's own folder that this chat's agy uses without a card (T-255, T-262): the plan it writes for its
// conversation, and the description of one of the chat's core tools or shared MCP tools, read before the call. agy asks for these too
// (`strict`), and its folder is core data: everything else in there (`settings.json` with `strict`, MCP, skills, other
// conversations) stays closed (`risk/classify.ts::inCoreData`). Unsure = no. docs/security/permissions.md → File riêng của agy.
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { AcpToolCall } from "../shared/acp/protocol.js";
import { PATH_KEYS, plainPath, type AgyCoreTools } from "./toolMap.js";

export interface AgyOwn {
  /** agy's folder (`--gemini-dir`). */
  dir: string;
  /** ACP session id: agy names the conversation's folder in `brain/` after it, also after `session/load` (seen on 1.6.0). */
  conversation: string;
  core?: AgyCoreTools;
}

/** agy's tools that write one file, named in `Path` (1.6.0). */
const WRITE_TOOLS = new Set(["write_file", "edit_file"]);
const PATH_KEY = new Set(PATH_KEYS.map((k) => k.toLowerCase()));
/** `implementation_plan.md`; no `%`, `:` or `~`, which a URI or Windows may read as another file, and no Windows device (`nul.md`). */
const PLAN_NAME = /^(?!(?:con|prn|aux|nul|(?:com|lpt)[\d¹²³])[ .])[\p{L}\p{N}_-][\p{L}\p{N} ._-]*\.md$/iu;

const slashed = (p: string) => (process.platform === "win32" ? plainPath(p).replace(/\\/g, "/") : p);

export function isOwnFile(t: AcpToolCall, own: AgyOwn): boolean {
  const { Path: named, ...rest } = t.rawInput ?? {};
  const writes = t.kind === "edit" && WRITE_TOOLS.has(t.name ?? "");
  if (typeof named !== "string" || (!writes && !(t.kind === "read" && t.name === "read_file"))) return false;
  const [above, name] = ["", ...slashed(named).split("/")].slice(-2) as [string, string];
  const folder = writes ? own.conversation : own.core?.shared?.has(above) ? above : (own.core?.server ?? "");
  const tool = name.slice(0, -".json".length);
  const known = writes ? PLAN_NAME.test(name) : name.endsWith(".json") && (folder === own.core?.server ? own.core.has(tool) : own.core?.shared?.hasTool(folder, tool) === true);
  if (!known || !/^[\w-]+$/.test(folder)) return false;
  const names = ["antigravity-cli", writes ? "brain" : "mcp", folder, name];
  // Compared as written, nothing resolved: `..`, a relative path or another spelling is no match. Letter case counts on
  // Windows too: a folder can be made case-sensitive there, and then `brain/ABC` may be a link beside `brain/abc`.
  const file = `${slashed(path.resolve(own.dir))}/${names.join("/")}`;
  const is = (p: unknown) => typeof p === "string" && slashed(p) === file;
  const others = Object.entries(rest).filter(([k, v]) => PATH_KEY.has(k.toLowerCase()) && v !== undefined && v !== null && v !== "");
  const locations = t.locations ?? [];
  const diffs = (t.content ?? []).filter((c) => c.type === "diff");
  return is(named) && others.every(([, v]) => is(v)) && locations.length > 0 && [...locations, ...diffs].every((x) => is(x.path)) && isPlainOnDisk(own.dir, names);
}

/** No link, junction or hard link stands between this name below `root` and the file on disk; what does not exist yet is fine. */
function isPlainOnDisk(root: string, names: string[]): boolean {
  try {
    let at = root;
    let found = 0;
    for (const name of names) {
      const next = path.join(at, name);
      const st = lstatSync(next, { throwIfNoEntry: false }); // sees a link whose target is gone, too
      if (!st) break;
      if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) return false;
      at = next;
      found++;
    }
    // `lstat` does not see a junction to a volume (`\\?\Volume{…}\`) as a link.
    return realpathSync.native(at) === path.join(realpathSync.native(root), ...names.slice(0, found));
  } catch {
    return false;
  }
}
