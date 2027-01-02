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
const DANGEROUS = new Set(["FS_DELETE", "GIT_DESTRUCTIVE", "WORKTREE_LOSS", "PKG_PUBLISH", "GH_MERGE"]);

/** The rest of one command, up to the next one on the line. */
const REST = String.raw`\b[^;&|]*?\s["']?`;
const says = (program: string, words: string) => new RegExp(String.raw`\b(?:${program})(?:\.exe|\.cmd)?${REST}(?:${words})`, "i");

/**
 * What destroys data under a name the policy files elsewhere ("changes GitHub", "unknown program", "inline code") or spelled in a way its rules
 * do not match (`pnpm --filter x publish`, `git push origin +main`), and `git submodule foreach`, which runs any command in every submodule.
 * Read from the text, by broad words: one in a quoted message only makes it ask once more. A help against the usual ways to write it, not a
 * wall: a command can always be written in a way no list knows, and the user reads it before the click (the user, 2027-01-02).
 */
const DESTROYS = [
  // The word itself, as a method, an option or a subcommand, not in the name of a file or a branch (`src/delete.ts`, `feat/delete-x`).
  /(?<![\w\/\\])(?:delete|destroy|erase|purge|wipe)(?:\w*\s*\(|(?![\w.\/\\]))/i,
  // The programs, also handed to another one (`find -exec rm`, `npx rimraf`, `forfiles /c "cmd /c del …"`); not the option `--rm`.
  /(?:^|[\s;&|({'"`\/\\])(?:rm|rmi|rmdir|rd|ri|del|rimraf|shred|unlink|dropdb|remove-item|clear-disk|clear-recyclebin)(?:\.exe|\.cmd)?(?=\s|$)/i,
  /\b(?:rm|rmdir|unlink)(?:Sync)?\s*\(|\brmtree\s*\(|\bos\.remove\s*\(/i,
  /\brobocopy\b.*\s\/(?:mir|purge|move?)\b/i,
  /\brsync\b.*\s--remove-source/i,
  says("git", String.raw`push\b[^;&|]*\s["']?(?:--force|--mirror|--delete|--prune|-[a-z]*[fd][a-z]*\b|[+:]\S)`),
  says("git", String.raw`(?:worktree\s+remove\b[^;&|]*\s(?:--force|-f)|update-ref\b[^;&|]*\s-d|filter-(?:branch|repo)|reflog\s+(?:expire|delete)|submodule\b.*\bforeach)\b`),
  says("gh", String.raw`merge\b`),
  says("npm|pnpm|yarn|bun|cargo|deno|poetry|uv|hatch|pdm|flit|vsce", String.raw`(?:publish|unpublish|yank)\b`),
  /\b(?:gem|nuget)\b[^;&|]*\spush\b|\btwine\b[^;&|]*\supload\b/i,
  says("docker|podman", String.raw`prune\b`),
  /\b(?:docker|podman)(?:\.exe|-compose)?\s[^;&|]*\bdown\b[^;&|]*\s(?:-v|--volumes)\b/i,
  says("kubectl|helm|terraform|tofu|pulumi|aws|az|gcloud|gsutil|rclone|firebase|heroku|flyctl|fly|vercel|netlify|wrangler|supabase|doctl", String.raw`(?:uninstall|remove|rb|terminate)\b`),
  /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|flushall|flushdb)\b/i,
  /\bprisma\s+migrate\s+reset\b|\bsupabase\s+db\s+reset\b/i,
];

/** What may stand next to a download without running it. Not `VERSION`: `.\x.exe --version` starts what was downloaded. */
const ONLY_FETCHES = new Set(["NET_ACCESS", "READ_CMD", "GIT_READ", "INTERNAL", "WRITE_WS", "FS_OUTSIDE_WS", "WRITE_UNCLEAR"]);

/**
 * A download on one line with anything that may run it (`iwr … -OutFile x.ps1; . .\x.ps1`, `bash -c "$(curl …)"`): the policy names only the
 * piped form. Whatever else the line does counts, so a harmless `curl … | some-tool` asks too.
 */
function runsDownload(codes: string[], command: string): boolean {
  if (codes.includes("NET_ACCESS")) return codes.some((c) => !ONLY_FETCHES.has(c));
  const hidden = codes.some((c) => ["INLINE_CODE", "DYNAMIC_EXEC", "UNPARSED"].includes(c));
  return hidden && /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|download(?:string|file))\b/i.test(command);
}

/** Folders a build or an install makes again. Not `build`, `release` or `tmp`: some projects keep sources or results there. */
const MADE_AGAIN = new Set(["dist", "out", "target", "coverage", "node_modules", ".next", ".nuxt", ".turbo", ".cache", ".vite", "__pycache__"]);

/**
 * A delete that costs nothing, asked for by the user not to ask (2027-01-02). One plain command and nothing else on the line, so every word of
 * it is read: folders of `MADE_AGAIN` by their path inside the project, or `git branch -d`, where git itself refuses a branch not merged.
 */
function losesNothing(command: string): boolean {
  if (/^\s*git\s+branch\s+-d(?:\s+\w[\w./-]*)+\s*$/.test(command)) return true;
  const said = /^\s*(?:rm|rmdir|remove-item|npx\s+rimraf|rimraf)((?:\s+-(?:r|f|rf|fr|recurse|force))*)((?:\s*,\s*|\s+)[\w.@\\/,\s-]+)$/i.exec(command);
  if (!said) return false;
  const paths = said[2]!.split(/[\s,]+/).filter((p) => p && !/^-(?:r|f|rf|fr|recurse|force)$/i.test(p));
  return paths.length > 0 && paths.every((p) => {
    const parts = p.replace(/[\\/]$/, "").split(/[\\/]/);
    return MADE_AGAIN.has(parts.at(-1)!) && parts.every((x, i) => /^[\w.@][\w.@-]*$/.test(x) && (x !== "." || i === 0) && x !== "..");
  });
}

export function judgeRun(command: string, ctx: Pick<RiskCtx, "workspace" | "chatDir" | "coreDir">, platform: NodeJS.Platform = process.platform): RunVerdict {
  const args = { command };
  const v = classify("shell", args, { ...ctx, tainted: false, mcpReadOnly: false, sent: args, shell: platform === "win32" ? "powershell" : "posix" });
  if (levelOf(v) === "hard_block") return { ask: "never", codes: v.shownCodes() };
  // Only these on the card: "unknown program" next to them would hide what matters.
  const codes = v.shownCodes().filter((c) => tierOf(c) === "block" || DANGEROUS.has(c));
  // By its codes too: whatever else the Risk Engine saw in it still asks.
  if (losesNothing(command) && codes.every((c) => c === "FS_DELETE" || c === "GIT_DESTRUCTIVE") && !v.codes.includes("FS_OUTSIDE_WS")) return { ask: "run", codes: [] };
  if (codes.length === 0 && runsDownload(v.codes, command)) codes.push("NET_DOWNLOAD_EXEC");
  return { ask: codes.length > 0 || DESTROYS.some((r) => r.test(command)) ? "ask" : "run", codes };
}
