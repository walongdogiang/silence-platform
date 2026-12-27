// What of a permission card the phone may approve (T-327.4, docs/frontend/phone.md): only what it shows in full. The core
// decides when it makes the card and never takes the phone's word for it.
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import type { ToolCall } from "../backends/types.js";
import { phoneText } from "../jobs/phone.js";
import { watchReason } from "../jobs/watch.js";
import type { Level } from "./modes.js";
import type { PhoneChange } from "./phoneChange.js";

/**
 * `blocked`: a hard block, a countdown or Bypass. `text`: masked, with characters that do not show, or too long. Of a write or an edit
 * (T-327.7): what it changes is not known (`edit`), the file runs by itself (`runs`), or the change is masked (`secret`), too `long`,
 * or has characters that do not show (`hidden`).
 */
export type ComputerOnly = "blocked" | "edit" | "tool" | "folder" | "text" | "runs" | "secret" | "long" | "hidden";

export interface PhoneApproval {
  /** What the call does, in the neutral words of the core and not masked: `phoneCard` does that. */
  input: Record<string, string>;
  /** The folder inside the chat's folder it runs in, when that is not the chat's own. */
  folder?: string;
  /** What a write or an edit does to its file; its text is masked already. */
  change?: Omit<PhoneChange, "unfit">;
  /** Not there: the phone may allow it. */
  computer?: ComputerOnly;
}

/** What says all about a call of this kind: one of `needs`, and `also` when it is there. Other kinds the phone cannot show. */
const SHOWN: Partial<Record<ToolCall["kind"], { needs: string[]; also: string[] }>> = {
  shell: { needs: ["command"], also: [] },
  read: { needs: ["path"], also: [] },
  search: { needs: ["pattern", "path"], also: ["glob"] },
  fetch: { needs: ["url", "query"], also: [] },
};
const MAX_CHARS = 2000;
const MAX_LINES = 60;
/** Characters nobody sees, or that turn the order of the others around; a plain line break, a tab and a joined emoji are fine. */
const UNSEEN = /(?!\n|\t|\r\n)(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d\p{Extended_Pictographic})(?!(?<=\p{Extended_Pictographic})\ufe0f|\ufe0f\u20e3)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u180f\u2800\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
export const unseen = (t: string) => UNSEEN.test(t);
const unclear = (t: string) => t.length > MAX_CHARS || t.split("\n").length > MAX_LINES || unseen(t) || phoneText(t) !== t;

/** The real place of `p`, whose end may not be there yet: a link above a new file counts. */
const real = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    const up = path.dirname(p);
    return up === p ? p : path.join(real(up), path.basename(p));
  }
};
const isOutside = (rel: string) => rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);

/** Files that run by themselves, also in the checks after a turn, or decide what is installed. git's own folder and packages are in no diff, so `watchReason` does not know them. */
const runsItself = (rel: string): boolean => {
  const p = rel.replaceAll("\\", "/");
  return /(^|\/)(\.git|node_modules)[. ]*(\/|$)/i.test(p) || /(^|\/)conftest\.py$/i.test(p) || ["runs", "link", "packages", "check_config"].includes(watchReason({ path: p }) ?? "");
};

/** Top folder of the repository `dir` is in, or `dir`: a chat may work in `scripts/` itself. */
const topOf = (dir: string): string => {
  for (let at = dir; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) return at;
    if (path.dirname(at) === at) return dir;
  }
};

const fileOf = (call: ToolCall, cwd: string) => path.resolve(call.cwd || cwd, String(call.args.path));

/** Does the file stand outside the chat's folder, or is it reached through a link or a short name of Windows? Then the name on the card is not where it writes. */
function elsewhere(call: ToolCall, cwd: string): boolean {
  const file = fileOf(call, cwd);
  const rel = path.relative(path.resolve(cwd), file);
  const there = path.relative(real(cwd), real(file));
  return isOutside(there) || (process.platform === "win32" ? rel.toLowerCase() !== there.toLowerCase() : rel !== there);
}

/** Why the phone may not allow a write or an edit (T-327.7), or null. */
function editOnComputer(call: ToolCall, cwd: string, change: PhoneChange | null, away: boolean): ComputerOnly | null {
  if (!change || call.raw.input.grantRoot != null) return "edit"; // `grantRoot`: Codex wants more than this file
  if (away) return "folder";
  const file = fileOf(call, cwd);
  const rel = path.relative(path.resolve(cwd), file);
  if (rel.includes(":")) return "edit"; // a second stream of the file (NTFS)
  if (runsItself(path.relative(topOf(real(cwd)), real(file)))) return "runs";
  return change.unfit ?? (unseen(rel) ? "hidden" : phoneText(rel) !== rel ? "secret" : null);
}

/** Something the CLI asks for that `input` does not say: more rights with a Codex command, a folder of an agy search under an unknown name. */
const unsaid = (call: ToolCall): boolean =>
  call.raw.input.additionalPermissions != null || (call.kind === "search" && typeof call.args.path !== "string" && Object.keys(call.raw.input).some((k) => /^[A-Z]/.test(k)));

/** `secret`: the call has the code `SECRET_ARG`; the key may be in an argument the phone does not show (T-379.2). */
export function phoneApproval(call: ToolCall, o: { cwd: string; level: Level; countdown: boolean; bypass: boolean; secret?: boolean; change?: PhoneChange | null }): PhoneApproval {
  const input: Record<string, string> = {};
  const shown = SHOWN[call.kind];
  for (const k of shown ? [...shown.needs, ...shown.also] : ["path", "url", "query"]) {
    const v = call.args[k];
    if (typeof v === "string" && v.trim()) input[k] = v;
  }
  // agy would name the folder of a command in the call itself.
  const at = [call.raw.input.Cwd, call.raw.input.cwd, call.at, call.cwd].find((p) => typeof p === "string" && p !== "") as string | undefined;
  const rel = path.relative(real(o.cwd), real(path.resolve(o.cwd, at ?? "")));
  const outside = isOutside(rel);
  const edit = call.kind === "write" || call.kind === "edit";
  const away = !!o.change && elsewhere(call, o.cwd);
  const computer: ComputerOnly | null =
    o.level === "hard_block" || o.countdown || o.bypass ? "blocked"
    : edit ? editOnComputer(call, o.cwd, o.change ?? null, away)
    : !shown || !shown.needs.some((k) => k in input) || unsaid(call) ? "tool"
    : outside ? "folder"
    : o.secret || [...Object.values(input), rel].some(unclear) ? "text"
    : null;
  const { unfit: _, patch, ...change } = o.change ?? {};
  return {
    input,
    ...(rel && !outside && !edit ? { folder: rel.replaceAll("\\", "/") } : {}),
    // What stands in a file outside the chat's folder stays here, whatever else keeps the card on the computer (T-361), and through a link its name says nothing of what it holds.
    ...(o.change ? { change: { ...change, ...(patch !== undefined && !away ? { patch } : {}) } as PhoneApproval["change"] } : {}),
    ...(computer ? { computer } : {}),
  };
}
