// Put a clone of this repository where trial/ai.mjs works, the way an away job will get it: a git
// bundle through stdin, never a path. Then install its packages through the proxy.
//   node trial/repo.mjs
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EXE, runArgs, start, withProxy } from "./cli.mjs";

const TMP = "C:\\ProgramData\\silence-sbx\\tmp";
const bundle = path.join(tmpdir(), `sbx-${process.pid}.bundle`);
const made = spawnSync("git", ["bundle", "create", bundle, "HEAD"], { encoding: "utf8", cwd: import.meta.dirname });
if (made.status) throw new Error(made.stderr);
const bytes = readFileSync(bundle);
rmSync(bundle);

EXE.bash = "D:\\Git-work\\Git\\bin\\bash.exe";
const script = [
  "set -e",
  "rm -rf job",
  "mkdir job",
  "cat > job/in.bundle",
  "git clone -q job/in.bundle job/repo",
  "cd job/repo",
  "git switch -q -c trial",
  "git config user.name 5ilence",
  "git config user.email sandbox@localhost",
  "git log --oneline -1",
  "node C:/ProgramData/silence-sbx/tools/npm/pnpm/bin/pnpm.cjs install --frozen-lockfile 2>&1 | tail -4",
].join("; ");
process.exitCode = await withProxy("claude", (password) => new Promise((ok) => {
  const p = start(runArgs("bash", ["-c", script], { password, cwd: TMP }), ["pipe", "inherit", "inherit"]);
  p.on("exit", (code) => ok(code ?? 1));
  p.stdin.end(bytes);
}));
