// What to do about a call an AI made without asking (T-367.5): only for AIs added over ACP, which nobody checked one by one. It ran
// already, so nothing here prevents it; the question is whether the AI can go on. docs/security/permissions.md → AI thêm qua ACP.
import type { ToolCall } from "../backends/types.js";
import type { Verdict } from "../risk/classify.js";
import { policy } from "../risk/policy.js";
import { levelOf } from "./modes.js";
import { matchRules, ruleMatches, type RuleSet, UNREADABLE } from "./rules.js";

export type Unasked = { action: "go_on" } | { action: "stop"; why: string } | { action: "off" };

/** An allow rule the user gave any AI for this command: a CLI that reads the same settings as Claude does not ask about it. */
function userAllows(call: ToolCall, v: Verdict, set: RuleSet): boolean {
  if (v.neverRemember() || levelOf(v) === "danger" || levelOf(v) === "hard_block") return false;
  const names = [call.raw.tool, "Bash", "PowerShell"];
  return set.rules.some((r) => r.behavior === "allow" && names.some((tool) => ruleMatches(r, { ...call, raw: { ...call.raw, tool } })));
}

/**
 * `v`: the verdict on the call as in a chat without outside content, or a plain `git status` would count. Whatever surely changes
 * something turns the AI off. A command that may only read does not: `sed -n`, `diff` and `jq` are commands the policy does not know,
 * and AIs run them without asking.
 */
export function judgeUnasked(call: ToolCall, v: Verdict, set: RuleSet, refused = false): Unasked {
  // It was told no and did it all the same: no doubt about the command, and no rule, speaks for it.
  if (refused && (["write", "edit", "shell"].includes(call.kind) || (call.kind === "fetch" && call.name !== "web_search"))) return { action: "off" };
  const readable = call.name !== UNREADABLE;
  const sure = new Set([...policy().read_only_shell, ...policy().unasked_unsure]);
  const changes =
    call.kind === "write" || call.kind === "edit" ? true
    : call.kind === "fetch" ? call.name !== "web_search"
    : call.kind === "shell" ? readable && !v.codes.every((c) => sure.has(c)) && !userAllows(call, v, set)
    : false;
  if (changes) return { action: "off" };
  const rule = matchRules(set, call);
  return rule?.behavior === "deny" ? { action: "stop", why: `your rule ${rule.text} forbids it` } : { action: "go_on" };
}
