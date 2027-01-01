// Split a chat into its own worktree when it first changes the checkout (T-228): which calls trigger it,
// and the message the CLI gets when it goes on in the new folder. Design: todo T-228 → Thiết kế chung.
import type { ToolCall } from "../backends/types.js";
import type { Verdict } from "../risk/classify.js";
import { policy } from "../risk/policy.js";

/** Tag the "go on" message starts with: rewind and fork do not count it as a prompt the user typed (`metrics.ts::INJECTED`). */
export const CONTINUE_TAG = "<silence-continue>";

/** Shell codes that read only, for the split: the policy's read-only set plus `gh` reads (`gh pr view`). */
function readOnlyShell(v: Verdict): boolean {
  return v.codes.length > 0 && v.codes.every((c) => policy().read_only_shell.includes(c) || c === "GH_READ");
}

/**
 * The call would change the checkout, so an Auto chat in the main checkout splits first. `inRepo`: the call's
 * path (real path) is inside the repo, or unknown. MCP, core tools, web reads and unknown kinds (agy puts MCP
 * and its own tools under `other`) do not split: they do not write the checkout, or a worktree would not
 * isolate what they do.
 */
export function splitTrigger(call: ToolCall, v: Verdict, inRepo: boolean): boolean {
  if (call.mcp) return false;
  switch (call.kind) {
    case "write":
    case "edit":
      return inRepo;
    case "shell":
      return !readOnlyShell(v);
    default:
      return false;
  }
}

/** At most this many uncommitted files are named in the "go on" message. */
export const DIRTY_LIST_MAX = 20;

/** The message the CLI gets in the new worktree (resumed session, same turn). */
export function splitContinueText(o: { from: string; to: string; dirty: string[] }): string {
  const lines = [
    CONTINUE_TAG,
    `This chat now works in its own git worktree: ${o.to} (same repository, its own branch). Paths under ${o.from} are now under ${o.to}; do not read or change anything in ${o.from} any more: it is the user's main checkout.`,
    "Files there may differ from what you read before: read a file again before you edit it.",
  ];
  if (o.dirty.length) {
    const shown = o.dirty.slice(0, DIRTY_LIST_MAX).map((f) => `- ${f}`);
    if (o.dirty.length > DIRTY_LIST_MAX) shown.push(`- and ${o.dirty.length - DIRTY_LIST_MAX} more`);
    lines.push(`The worktree starts from the last commit, so the user's uncommitted changes in the main checkout are not in it. These files differ:\n${shown.join("\n")}`);
  }
  lines.push("Dependencies (node_modules and the like) are not installed in the worktree: install them yourself if you need to build or run something.");
  // Some CLIs report the stop as "the user denied it" (agy), and the AI then gives the call up.
  lines.push("The edit or command that was stopped right before this move was stopped by 5ilence, for the move only. The user did not decline it, whatever the tool result said: make it again now, in the new folder, and go on with the user's request. Do not tell the user it was denied. This is about that stop alone: what the user declined before stays declined.");
  return lines.join("\n\n");
}
