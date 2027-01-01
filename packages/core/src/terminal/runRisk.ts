// What clicking Run on a command card does (T-394, docs/security/permissions.md → Lệnh user chạy từ thẻ). The words come from an AI, which may
// repeat what a web page told it. But the user reads the line and clicks: a click runs it. Only what destroys work or data, or hands the machine
// over, asks again, each time. Not asked for being unknown, nor for outside text in the chat (the user, 2027-01-02). The same in every permission mode.
import { unseen } from "../permissions/approval.js";
import { levelOf } from "../permissions/modes.js";
import { classify, type RiskCtx } from "../risk/classify.js";
import { tierOf } from "../risk/policy.js";

/** `run`: at once. `ask`: each time. `never`: it does not run. */
export type RunAsk = "run" | "ask" | "never";

export interface RunVerdict {
  ask: RunAsk;
  /** Why it asks or does not run, the deciding one first. Empty with `ask`: only `DESTROYS` knows it, which has no code. */
  codes: string[];
}

export const MAX_COMMAND = 4000;

/** One line, as it is shown on the card: no control character, nothing that hides or reorders text. */
export function runnable(command: string): boolean {
  return command.trim() !== "" && command.length <= MAX_COMMAND && !/[\r\n\t]/.test(command) && !unseen(command);
}

/** Besides the codes of tier `block`: work, files or a release that do not come back. */
const DANGEROUS = new Set(["FS_DELETE", "GIT_DESTRUCTIVE", "PKG_PUBLISH", "GH_MERGE"]);

/**
 * What destroys data under a name the policy files elsewhere ("changes GitHub", "unknown program", "inline code"), and `git submodule foreach`,
 * which runs any command in every submodule while the policy judges only the `git submodule` around it. Read from the text: a word in a
 * quoted message only makes it ask once more.
 */
const DESTROYS = [
  /\bgh(?:\.exe)?\s+[\w-]+\s+(?:delete|delete-asset)\b/i,
  /\bgh(?:\.exe)?\s+api\b.*(?:-X[\s=]*|--method[\s=]+)["']?DELETE\b/i,
  /\b(?:docker|podman)(?:\.exe)?\s.*(?<![-\w])(?:prune|rm|rmi)\b/i,
  /\b(?:docker|podman)(?:\.exe|-compose)?\s.*\bdown\b.*\s(?:-v|--volumes)\b/i,
  /\b(?:kubectl|helm)\s.*\b(?:delete|uninstall)\b/i,
  /\b(?:terraform|tofu|pulumi)\s.*\bdestroy\b/i,
  /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from)\b/i,
  /\bprisma\s+migrate\s+reset\b|\bsupabase\s+db\s+reset\b/i,
  /\b(?:rm|rmdir|unlink)(?:Sync)?\s*\(|\brmtree\s*\(|\bos\.remove\s*\(|\]::Delete\s*\(/i,
  /\bsubmodule\b.*\bforeach\b/i,
];

export function judgeRun(command: string, ctx: Pick<RiskCtx, "workspace" | "chatDir" | "coreDir">, platform: NodeJS.Platform = process.platform): RunVerdict {
  const args = { command };
  const v = classify("shell", args, { ...ctx, tainted: false, mcpReadOnly: false, sent: args, shell: platform === "win32" ? "powershell" : "posix" });
  if (levelOf(v) === "hard_block") return { ask: "never", codes: v.shownCodes() };
  // Only these on the card: "unknown program" next to them would hide what matters.
  const codes = v.shownCodes().filter((c) => tierOf(c) === "block" || DANGEROUS.has(c));
  return { ask: codes.length > 0 || DESTROYS.some((r) => r.test(command)) ? "ask" : "run", codes };
}
