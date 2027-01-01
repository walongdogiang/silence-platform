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

/** The rest of one command, up to the next one on the line. */
const REST = String.raw`\b[^;&|]*?\s["']?`;
const says = (program: string, words: string) => new RegExp(String.raw`\b(?:${program})(?:\.exe|\.cmd)?${REST}(?:${words})`, "i");

/**
 * What destroys data under a name the policy files elsewhere ("changes GitHub", "unknown program", "inline code") or spelled in a way its rules
 * do not match (`pnpm --filter x publish`, `git push origin +main`), and `git submodule foreach`, which runs any command in every submodule.
 * Read from the text, options in between or not: a word in a quoted message only makes it ask once more.
 */
const DESTROYS = [
  // Deleting, as a program or handed to another one (`find -exec rm`, `npx rimraf`, `aws s3 rm`, `docker volume rm`); not the option `--rm`.
  /(?:^|[\s;&|({'"`\/\\])(?:rm|rmi|rmdir|rimraf|shred|unlink|dropdb|remove-item|clear-disk|clear-recyclebin)(?:\.exe|\.cmd)?(?=\s|$)/i,
  /\b(?:rm|rmdir|unlink)(?:Sync)?\s*\(|\brmtree\s*\(|\bos\.remove\s*\(|\]::Delete\s*\(/i,
  /\brobocopy\b.*\s\/(?:mir|purge|move?)\b/i,
  /\brsync\b.*\s--(?:delete|remove-source)/i,
  says("git", String.raw`push\b[^;&|]*\s["']?(?:--force|--mirror|--delete|--prune|-[a-z]*[fd][a-z]*\b|[+:]\S)`),
  says("git", String.raw`(?:worktree\s+remove\b[^;&|]*\s(?:--force|-f)|update-ref\b[^;&|]*\s-d|filter-(?:branch|repo)|reflog\s+(?:expire|delete)|submodule\b.*\bforeach)\b`),
  says("gh", String.raw`(?:delete|delete-asset|merge)\b`),
  /\bgh(?:\.exe)?\b.*\sapi\b.*(?:-X[\s=]*|--method[\s=]+)["']?DELETE\b/i,
  says("npm|pnpm|yarn|bun|cargo|deno|poetry|uv|hatch|pdm|flit|vsce", String.raw`(?:publish|unpublish|yank)\b`),
  /\b(?:gem|nuget)\b[^;&|]*\spush\b|\btwine\b[^;&|]*\supload\b/i,
  says("docker|podman", String.raw`prune\b`),
  /\b(?:docker|podman)(?:\.exe|-compose)?\s[^;&|]*\bdown\b[^;&|]*\s(?:-v|--volumes)\b/i,
  says("kubectl|helm|terraform|tofu|pulumi|aws|az|gcloud|gsutil|rclone|firebase|heroku|flyctl|fly|vercel|netlify|wrangler|supabase|doctl", String.raw`(?:delete|destroy|uninstall|remove|rb|purge|terminate)\b`),
  /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from|flushall|flushdb)\b/i,
  /\bprisma\s+migrate\s+reset\b|\bsupabase\s+db\s+reset\b/i,
];

/** A download and something started on the same line (`iwr … -OutFile x.ps1; .\x.ps1`, `bash -c "$(curl …)"`): the policy names only the piped form. */
function runsDownload(codes: string[], command: string): boolean {
  const starts = ["RUN_SCRIPT", "INLINE_CODE", "DYNAMIC_EXEC"].some((c) => codes.includes(c)) || /\b(?:start-process|saps|start|msiexec|invoke-item|ii|eval|(?:ba|z|da)?sh\s+-\w*c)\s|<\(/i.test(command);
  return starts && (codes.includes("NET_ACCESS") || /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|download(?:string|file))\b/i.test(command));
}

export function judgeRun(command: string, ctx: Pick<RiskCtx, "workspace" | "chatDir" | "coreDir">, platform: NodeJS.Platform = process.platform): RunVerdict {
  const args = { command };
  const v = classify("shell", args, { ...ctx, tainted: false, mcpReadOnly: false, sent: args, shell: platform === "win32" ? "powershell" : "posix" });
  if (levelOf(v) === "hard_block") return { ask: "never", codes: v.shownCodes() };
  // Only these on the card: "unknown program" next to them would hide what matters.
  const codes = v.shownCodes().filter((c) => tierOf(c) === "block" || DANGEROUS.has(c));
  if (codes.length === 0 && runsDownload(v.codes, command)) codes.push("NET_DOWNLOAD_EXEC");
  return { ask: codes.length > 0 || DESTROYS.some((r) => r.test(command)) ? "ask" : "run", codes };
}
