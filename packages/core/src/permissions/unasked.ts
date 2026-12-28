// What to do about a call an AI made without asking (T-367.5): only for AIs added over ACP, which nobody checked one by one. It ran
// already, so nothing here prevents it; the question is whether the AI can go on. docs/security/permissions.md → AI thêm qua ACP.
import type { ToolCall } from "../backends/types.js";
import type { Verdict } from "../risk/classify.js";
import { policy } from "../risk/policy.js";
import { levelOf } from "./modes.js";
import { matchRules, ruleMatches, type RuleSet, UNREADABLE } from "./rules.js";

export type Unasked = { action: "go_on" } | { action: "stop"; why: string } | { action: "off" };

/**
 * `refused`: it was told no. `changed`: its input or its kind is not the one that was allowed. `late`: it was allowed without an input, which
 * came only at the end.
 */
export type UnaskedHow = "unasked" | "refused" | "changed" | "late";

/** An allow rule the user gave any AI for this command: a CLI that reads the same settings as Claude does not ask about it. */
function userAllows(call: ToolCall, v: Verdict, set: RuleSet): boolean {
  if (v.neverRemember() || levelOf(v) === "danger" || levelOf(v) === "hard_block") return false;
  const names = [call.raw.tool, "Bash", "PowerShell"];
  return set.rules.some((r) => r.behavior === "allow" && names.some((tool) => ruleMatches(r, { ...call, raw: { ...call.raw, tool } })));
}

/** Codes of a command whose real work is out of sight: Codex wraps a plain `find … & git status` in two shells (seen 2026-12-27). */
const HIDES = new Set(["INLINE_CODE", "DYNAMIC_EXEC"]);

/** Parameters that hold what a search looks for. An address there is not opened, whatever the tool is called and whatever kind it says it is. */
const WORDS = /quer|search|keyword|terms?$|pattern|regex|^q$/i;
/** Where a search looks, when there are words to look for; alone it may be a page to open. */
const WITHIN = /domain|site/i;
const ADDRESS_KEY = /ur[il]|href|link/i;
const isWords = (key: string) => WORDS.test(key) && !ADDRESS_KEY.test(key);

/** Is a value in `v` all of it the address of a page, other than among the words of a search? */
export function hasAddress(v: unknown): boolean {
  if (typeof v === "string") return /^\s*https?:\/\/\S+\s*$/i.test(v);
  if (typeof v !== "object" || v === null) return false;
  const searches = Object.keys(v).some(isWords);
  return Object.entries(v).some(([k, x]) => !isWords(k) && !(searches && WITHIN.test(k)) && hasAddress(x));
}

/** A search of the web or of files, also one that 5ilence cannot read or that does not say what it is: it has words to look for, and no page to open. */
export function isSearch(call: ToolCall): boolean {
  if (call.name === "web_search" || (call.kind === "search" && call.name !== UNREADABLE)) return true;
  if (!["fetch", "search", "mcp", "other"].includes(call.kind) || call.name === "web_fetch") return false;
  const input = call.name === UNREADABLE ? (call.raw.input as { request?: { rawInput?: unknown } }).request?.rawInput : call.raw.input;
  const keys = Object.keys(input ?? {});
  return keys.some(isWords) && !keys.some((k) => ADDRESS_KEY.test(k)) && !hasAddress(input) && !saysAddress(call);
}

/** An unreadable fetch that names the page all the same. Not what came back: a search gives addresses too. */
function saysAddress(call: ToolCall): boolean {
  const { rawInput, locations } = (call.raw.input as { request?: Record<string, unknown> }).request ?? {};
  return hasAddress([rawInput, locations]);
}

/**
 * `v`: the verdict on the call as in a chat without outside content, or a plain `git status` would count. The AI is turned off only for what
 * surely changed something without a yes. What nobody can tell ends the turn. A command that may only read does neither: `sed -n`, `diff`
 * and `jq` are commands the policy does not know, and AIs run them without asking.
 */
export function judgeUnasked(call: ToolCall, v: Verdict, set: RuleSet, how: UnaskedHow = "unasked"): Unasked {
  const acts = ["write", "edit", "shell"].includes(call.kind) || (call.kind === "fetch" && call.name !== "web_search");
  // A tool of a server or one nobody knows may do anything, a read may bring in another file: never on without a word.
  if (how === "refused") return acts ? { action: "off" } : { action: "stop", why: "after it was refused" };
  // It is gone, and only the user can make it worthless: they have to hear of it. A fetch nobody was asked about turns the AI off below.
  if (v.codes.includes("SECRET_ARG") && !(acts && how === "unasked")) return { action: "stop", why: "it did not ask, though it sent something that looks like a key" };
  if (how === "changed") return { action: "stop", why: "it is not what was allowed" };
  if (acts && how === "unasked") {
    if (call.kind === "write" || call.kind === "edit") return { action: "off" };
    if (call.kind === "fetch" && (call.name !== UNREADABLE || saysAddress(call))) return { action: "off" };
    if (call.name === UNREADABLE) return { action: "stop", why: "without asking, in a way 5ilence cannot read" };
    const mayOnlyRead = new Set([...policy().read_only_shell, ...policy().unasked_unsure]);
    const does = v.codes.filter((c) => !mayOnlyRead.has(c));
    if (does.length && !userAllows(call, v, set)) return does.every((c) => HIDES.has(c)) ? { action: "stop", why: "without asking, in a way 5ilence cannot read" } : { action: "off" };
  }
  const rule = matchRules(set, call);
  return rule?.behavior === "deny" ? { action: "stop", why: `your rule ${rule.text} forbids it` } : { action: "go_on" };
}
