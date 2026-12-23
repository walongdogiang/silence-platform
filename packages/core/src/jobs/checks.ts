// The project's checks of an away job (T-280.3), run behind the wall in the AI's folder. The commands come from the
// user's own `verify.yaml`, else from the one in the commit the job started from, never from the folder the AI works in.
// They need no approval: the sandbox holds them like everything else of the job. Same file format and choice of
// commands as after a chat turn (verify/verify.ts), which this does not change.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { redact } from "../store/redact.js";
import { loadVerify, planChecks, splitSequence, type CheckResult, type VerifyConfig } from "../verify/verify.js";
import type { Sandbox } from "./sandbox.js";

export const REPO_VERIFY_FILE = ".silence/verify.yaml";
const OUTPUT_TAIL = 6000;

/** The file is there and cannot be read: no job starts, or it would end as if nothing had to be checked. */
export class VerifyBroken extends Error {}

/** `committed`: the repo's own file in the starting commit. `dir`: a folder of the core for this job. */
export async function awayVerify(home: string, project: string, committed: string | null, dir: string): Promise<VerifyConfig | null> {
  const user = path.join(home, "projects", project, "verify.yaml");
  const text = existsSync(user) ? await readFile(user, "utf8") : committed;
  if (text === null) return null;
  try {
    const doc: unknown = parseYaml(text);
    if (doc !== null && typeof doc !== "object") throw new Error("not a list of rules");
  } catch (e) {
    throw new VerifyBroken(`${existsSync(user) ? user : REPO_VERIFY_FILE}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
  const at = path.join(dir, "verify");
  if (committed !== null) {
    await mkdir(path.join(at, ".silence"), { recursive: true });
    await writeFile(path.join(at, REPO_VERIFY_FILE), committed);
  }
  return loadVerify(home, project, at);
}

/** One command, part by part, stopping at the first failure. Throws only `SandboxError`. */
async function runOne(command: string, timeoutSec: number, sandbox: Sandbox, env: Record<string, string>): Promise<CheckResult> {
  const started = Date.now();
  const deadline = started + timeoutSec * 1000;
  let output = "";
  let code: number | null = 0;
  for (const part of splitSequence(command)) {
    // Exit with the native command's code, or 1 when a cmdlet failed.
    const ps = `${part}; if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }; exit 0`;
    const r = await sandbox.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps], { cwd: sandbox.repo, env, serve: true, timeoutMs: Math.max(1000, deadline - Date.now()) });
    const said = [r.stdout.toString("utf8").trim(), r.stderr.trim(), r.timedOut ? `timed out after ${timeoutSec}s` : r.tooBig ? "stopped: too much output" : ""].filter(Boolean).join("\n");
    output = `${output}${output ? "\n" : ""}${said}`;
    code = r.code;
    if (code !== 0) break;
  }
  const text = redact(output.trim());
  return { command, ok: code === 0, exit_code: code, ms: Date.now() - started, output: text.length > OUTPUT_TAIL ? `…${text.slice(-OUTPUT_TAIL)}` : text };
}

/** Run what `cfg` asks for the changed files. Empty: nothing had to run, which is not "passed". */
export async function runAwayChecks(cfg: VerifyConfig | null, changed: string[], sandbox: Sandbox, env: Record<string, string>, onDone: (r: CheckResult) => void): Promise<CheckResult[]> {
  if (!cfg) return [];
  const plan = planChecks(cfg, changed);
  const out: CheckResult[] = plan.pairErrors.map((e) => ({ command: "pairs", ok: false, ms: 0, output: e }));
  out.forEach(onDone);
  for (const c of plan.commands) {
    const r = await runOne(c.run, c.timeoutSec, sandbox, env);
    out.push(r);
    onDone(r);
  }
  return out;
}
