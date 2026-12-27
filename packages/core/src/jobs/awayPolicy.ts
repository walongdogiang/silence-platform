// What an away job may do (T-280.3, docs/security/permissions.md → Việc vắng mặt). Nobody is there to ask, so
// a call is either refused with a reason or runs; the sandbox is what holds it. Judged by text alone: the
// folders it names belong to the AI, and this process must never open them.
import type { Decision, ToolCall } from "../backends/types.js";
import { matchRules, shellSegments, type RuleSet } from "../permissions/rules.js";
import path from "node:path";
import { classify, type Verdict } from "../risk/classify.js";
import { policy } from "../risk/policy.js";

export type AwayRow = "hard_block" | "away_deny" | "away_allow";

/** The row a code is in; `null` = in none, so it is refused. */
export function awayRow(code: string): AwayRow | null {
  const p = policy();
  return p.hard_block.includes(code) ? "hard_block" : p.away_deny.includes(code) ? "away_deny" : p.away_allow.includes(code) ? "away_allow" : null;
}

export interface AwayScope {
  /** The clone, as the sandbox sees it. */
  workspace: string;
  /** Folders the sandbox can reach: its home and temp folder, the tools, Git, Windows, Program Files. */
  roots: string[];
  /** The only tools this AI may use, by its own names; not said: any (T-280.5). A name nobody knows would run as an unknown command. */
  tools?: ReadonlySet<string>;
  /** The user's rules, read once from the main repository. */
  rules: RuleSet;
}

export interface AwayAnswer {
  decision: Decision;
  verdict: Verdict;
  /** Codes that refused the call (empty when a user rule or the kind of tool did). */
  refused: string[];
}

const DELIVERY = "this folder has no remote. 5ilence takes the files from this folder itself and the user decides what to push. Do not try to push, fetch or open a pull request.";
/** Said to the model instead of the policy's hint, which talks about asking the user. */
const WHY: Record<string, string> = {
  GIT_NETWORK: DELIVERY,
  GIT_PUSH_DEFAULT: DELIVERY,
  GH_READ: "GitHub is not reachable from an away job.",
  GH_WRITE: DELIVERY,
  GH_MERGE: DELIVERY,
  PKG_PUBLISH: "an away job never publishes anything.",
  MCP_READ: "MCP tools are off in an away job.",
  MCP_CALL: "MCP tools are off in an away job.",
  FS_OUTSIDE_WS: "that path is outside the sandbox and closed to you. Stay in this folder or the temp folder.",
  SECRET_READ: "files that hold secrets are not read in an away job.",
};
const NO_ONE = "Nobody is there to answer. Decide yourself; if you really cannot go on, end your turn with state \"stuck\" and the question.";

const TASK_LOOKS = new Set<unknown>(["list", "status", "kill"]);
/** Where a command starts, when it is not the clone: Codex can name a folder for each (T-280.5). */
const elsewhere = (call: ToolCall, s: AwayScope): string | null => (call.root !== undefined && path.win32.relative(s.workspace, call.cwd) !== "" ? call.cwd : null);
/** Relative paths count from the folder the command starts in. */
const judge = (call: ToolCall, args: ToolCall["args"], s: AwayScope): Verdict => classify(call.name, args, { workspace: elsewhere(call, s) ?? s.workspace, tainted: false, mcpReadOnly: call.mcp?.readOnly ?? false, sent: call.raw.input, away: { roots: s.roots } });
const refusedCodes = (v: Verdict): string[] => v.codes.filter((c) => awayRow(c) !== "away_allow");

export function decideAway(call: ToolCall, s: AwayScope): AwayAnswer {
  const verdict = judge(call, call.args, s);
  const deny = (reason: string, refused: string[] = []): AwayAnswer => ({ decision: { action: "deny", reason }, verdict, refused });
  const at = elsewhere(call, s);
  const below = (dir: string, to: string) => ((r) => r !== "" && !r.startsWith("..") && !path.win32.isAbsolute(r))(path.win32.relative(dir, to));
  // The top of the sandbox's own folders does not count: `rm -r .` there takes the sign-in, or the whole job.
  if (at !== null && !s.roots.some((dir) => below(dir, at))) return deny(`refused in an away job (FS_OUTSIDE_WS): it would start in ${at}. Start commands in the job's folder.`, ["FS_OUTSIDE_WS"]);
  if (call.kind === "shell" && (typeof call.args.command !== "string" || !call.args.command.trim())) return deny("refused in an away job: 5ilence did not see which command this is.");
  if (s.tools && !s.tools.has(call.raw.tool)) return deny(`${call.name} is off in an away job. Use only: ${[...s.tools].join(", ")}.`);
  // agy's own tool for its running commands (T-280.5). What is typed into one is a command nobody saw: `bash`, and then `git push`.
  if (call.raw.tool === "manage_task" && !TASK_LOOKS.has(call.args.Action)) return deny("typing into a running command is off in an away job: end it, and start it again with everything it needs on its command line.");
  if (call.kind === "question") return deny(NO_ONE);
  if (call.kind === "plan") return deny(`There is no Plan mode in an away job: the work is approved, do it. ${NO_ONE}`);
  const rule = matchRules(s.rules, call);
  if (rule && rule.behavior !== "allow") {
    if (rule.unsure) return deny(`this command may touch a file of the user's rule ${rule.text}: which file it uses cannot be read from its text, and nobody is there to ask. Write the file names out, without variables, wildcards or a list from a pipe.`);
    return deny(rule.behavior === "deny" ? `denied by the user's rule ${rule.text}. Do not retry it.` : `the user's rule ${rule.text} asks before this, and nobody is there to ask. Go on without it.`);
  }
  const refused = refusedCodes(verdict);
  if (!refused.length) return { decision: { action: "allow" }, verdict, refused };
  const code = refused[0]!;
  const why = WHY[code] ?? policy().codes[code]?.hint ?? "not allowed in an away job.";
  return deny(`refused in an away job (${code}): ${why}${rest(call, s)}`, refused);
}

/** A line of several commands is refused as a whole: say which parts may run by themselves (Codex and Claude join commit and push). */
function rest(call: ToolCall, s: AwayScope): string {
  if (call.kind !== "shell" || typeof call.args.command !== "string") return " Do not retry it.";
  const segments = shellSegments(call.args.command);
  const fine = segments.filter((c) => !refusedCodes(judge(call, { command: c }, s)).length);
  if (!fine.length || fine.length === segments.length) return " Do not retry it.";
  return ` Nothing on this line was run. Run the other parts again without the refused one: ${fine.map((c) => `\`${c.length > 160 ? `${c.slice(0, 160)}…` : c}\``).join(", ")}`;
}
