// What of a permission card the phone may approve (T-327.4, docs/frontend/phone.md): only what it shows in full. The core
// decides when it makes the card and never takes the phone's word for it.
import { realpathSync } from "node:fs";
import path from "node:path";
import type { ToolCall } from "../backends/types.js";
import { phoneText } from "../jobs/phone.js";
import type { Level } from "./modes.js";

/** `blocked`: a hard block, a countdown or Bypass. `text`: masked, with characters that do not show, or too long. */
export type ComputerOnly = "blocked" | "edit" | "tool" | "folder" | "text";

export interface PhoneApproval {
  /** What the call does, in the neutral words of the core and not masked: `phoneCard` does that. */
  input: Record<string, string>;
  /** The folder inside the chat's folder it runs in, when that is not the chat's own. */
  folder?: string;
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
const UNSEEN = /(?!\n|\t|\r\n)(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d\p{Extended_Pictographic})[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u3164\uffa0\u{e0100}-\u{e01ef}]/u;
const unclear = (t: string) => t.length > MAX_CHARS || t.split("\n").length > MAX_LINES || UNSEEN.test(t) || phoneText(t) !== t;

const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};

/** Something the CLI asks for that `input` does not say: more rights with a Codex command, a folder of an agy search under an unknown name. */
const unsaid = (call: ToolCall): boolean =>
  call.raw.input.additionalPermissions != null || (call.kind === "search" && typeof call.args.path !== "string" && Object.keys(call.raw.input).some((k) => /^[A-Z]/.test(k)));

export function phoneApproval(call: ToolCall, o: { cwd: string; level: Level; countdown: boolean; bypass: boolean }): PhoneApproval {
  const input: Record<string, string> = {};
  const shown = SHOWN[call.kind];
  for (const k of shown ? [...shown.needs, ...shown.also] : ["path", "url", "query"]) {
    const v = call.args[k];
    if (typeof v === "string" && v.trim()) input[k] = v;
  }
  // agy would name the folder of a command in the call itself.
  const at = [call.raw.input.Cwd, call.raw.input.cwd, call.at, call.cwd].find((p) => typeof p === "string" && p !== "") as string | undefined;
  const rel = path.relative(real(o.cwd), real(path.resolve(o.cwd, at ?? "")));
  const outside = rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  const computer: ComputerOnly | null =
    o.level === "hard_block" || o.countdown || o.bypass ? "blocked"
    : call.kind === "write" || call.kind === "edit" ? "edit"
    : !shown || !shown.needs.some((k) => k in input) || unsaid(call) ? "tool"
    : outside ? "folder"
    : [...Object.values(input), rel].some(unclear) ? "text"
    : null;
  return { input, ...(rel && !outside ? { folder: rel.replaceAll("\\", "/") } : {}), ...(computer ? { computer } : {}) };
}
