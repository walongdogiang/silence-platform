// What clicking Run on a command card does (T-394, docs/security/permissions.md → Lệnh user chạy từ thẻ). The words come from an AI, which may
// repeat what a web page told it, so the Risk Engine judges them like the AI's own command. The same in every permission mode.
import { unseen } from "../permissions/approval.js";
import { impactOf, levelOf } from "../permissions/modes.js";
import type { ToolCall } from "../backends/types.js";
import { classify, type RiskCtx } from "../risk/classify.js";
import { policy, TIER_ORDER } from "../risk/policy.js";

/** `run`: at once. `first`: ask, until the user has run this very command in this project. `always`: ask each time. `never`: it does not run. */
export type RunAsk = "run" | "first" | "always" | "never";

export interface RunVerdict {
  ask: RunAsk;
  /** Reason codes to show, the deciding one first. */
  codes: string[];
}

export const MAX_COMMAND = 4000;

/** One line, as it is shown on the card: no control character, nothing that hides or reorders text. */
export function runnable(command: string): boolean {
  return command.trim() !== "" && command.length <= MAX_COMMAND && !/[\r\n\t]/.test(command) && !unseen(command);
}

/**
 * `git pull --ff-only`, `git fetch origin main`: getting code from a remote the repository already has. By its whole text, not by its code
 * (`GIT_NETWORK`): that one also covers `git submodule foreach <any command>`, `--upload-pack=<program>`, an address, and a push.
 */
function getsCode(command: string): boolean {
  return /^\s*git\s+(?:pull|fetch)(?:\s+(?:--(?:ff-only|rebase|no-rebase|prune|tags|all|quiet|verbose|autostash)|-[pqv]|\w[\w./-]*))*\s*$/.test(command);
}

/** `pnpm install`, `npm ci`: what the project already lists. A named package is a new one. */
function installsListed(command: string): boolean {
  return /^\s*(?:pnpm|npm|yarn|bun)(?:\.cmd)?\s+(?:install|i|ci)(?:\s+--?(?:frozen-lockfile|prefer-offline|offline|no-audit|no-fund))*\s*$/i.test(command);
}

/** `git submodule foreach <command>` starts any command in every submodule, and the policy judges only the `git submodule` around it. */
function inSubmodules(command: string): boolean {
  return /\bsubmodule\b.*\bforeach\b/.test(command);
}

export function judgeRun(command: string, ctx: Pick<RiskCtx, "workspace" | "tainted" | "chatDir" | "coreDir">, platform: NodeJS.Platform = process.platform): RunVerdict {
  const args = { command };
  const judge = (tainted: boolean) => classify("shell", args, { ...ctx, tainted, mcpReadOnly: false, sent: args, shell: platform === "win32" ? "powershell" : "posix" });
  const clean = judge(false);
  const reads = TIER_ORDER[clean.tier] <= TIER_ORDER.auto;
  // Outside text in the chat may have asked for this command; one that only reads shows its output to nobody but the user.
  const outside = ctx.tainted && !reads;
  const v = outside ? judge(true) : clean;
  const codes = v.shownCodes();
  const level = levelOf(v);
  if (level === "hard_block") return { ask: "never", codes };
  const call: ToolCall = { callId: "", name: "shell", kind: "shell", args, cwd: ctx.workspace, raw: { tool: "shell", input: args } };
  if (level === "danger" || v.neverRemember() || impactOf(v, call, false).deletes || inSubmodules(command) || outside) return { ask: "always", codes };
  const asks = v.codes.filter((c) => TIER_ORDER[policy().codes[c]?.tier ?? "ask"] >= TIER_ORDER.ask);
  const plain = asks.every((c) => (c === "GIT_NETWORK" && getsCode(command)) || (c === "PKG_INSTALL" && installsListed(command)));
  // A script file is as good as an unknown program: its name says nothing of what it does.
  return { ask: plain && !v.codes.includes("RUN_SCRIPT") ? "run" : "first", codes };
}
