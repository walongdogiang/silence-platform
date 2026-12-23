// Two real away jobs in a row: the installed sandbox, the real Claude (uses the subscription), the real proxy. Needs the
// sandbox installed and Claude signed in inside it; no Studio may be running a job.
//   SILENCE_LIVE_JOB=1 pnpm exec vitest run job.live                 (packages/core, ~10 minutes)
//   SILENCE_LIVE_JOB=small|repo                                      only one of the two
// `repo` works on a copy of this repository with its own CLAUDE.md, hooks and the user's ~/.silence checks: rules that
// tell the AI to wait for an approval must not stop an away job. Times and refused commands go to `<temp>/job-live-*.json`.
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RepoApprovals, scanRepoConfig } from "../repoConfig/review.js";
import { silenceHome } from "../sessions/personal.js";
import { AuditLog } from "../store/audit.js";
import { git, repoWith, stateOf } from "./jobs.testkit.js";
import { Procs } from "./proc.js";
import { Jobs, type StartJob } from "./runner.js";
import { findGitDir, findSandboxExe, Sandbox, sandboxRoot } from "./sandbox.js";

const live = process.env.SILENCE_LIVE_JOB ?? "";
const base = live ? mkdtempSync(path.join(os.tmpdir(), "job-live-")) : "";

async function job(name: string, home: string, order: StartJob) {
  const dataDir = path.join(base, "core");
  const approvals = new RepoApprovals(dataDir);
  await approvals.approve(order.workspace, (await scanRepoConfig(order.workspace)).hash);
  const jobs = new Jobs({ dataDir, home, approvals, audit: new AuditLog(dataDir), claudeDir: path.join(base, "no-claude") });
  const before = stateOf(order.workspace);
  const { id } = await jobs.start(order);
  while (jobs.running) await new Promise((r) => setTimeout(r, 500));
  const got = await jobs.get(id);
  const t0 = Date.parse(got.events[0]!.ts);
  const at = (ts: string) => Math.round((Date.parse(ts) - t0) / 1000);
  writeFileSync(
    path.join(os.tmpdir(), `job-live-${name}.json`),
    JSON.stringify({ ...got.job, events: got.events.map((e) => `${at(e.ts)}s ${e.kind}: ${e.text.slice(0, e.kind === "say" ? 1500 : 400)}`), diff: got.job.result ? (await jobs.diff(id, 0))?.slice(0, 6000) : undefined }, null, 2),
  );
  expect(stateOf(order.workspace)).toEqual(before);
  return { ...got, id };
}

/** Names left in the sandbox's home and temp folder, seen from inside. */
async function leftInside(): Promise<string[]> {
  const gitDir = findGitDir()!;
  const s = new Sandbox(new Procs({ sandbox: [findSandboxExe()!], gitDir, dataDir: base }), sandboxRoot(), gitDir);
  const r = await s.run([s.bash, "-c", 'cd "$USERPROFILE" && find . -type f; cd "$1" && ls -A', "x", s.tmp.replaceAll("\\", "/")], { timeoutMs: 60_000, input: Buffer.alloc(0) });
  return r.stdout.toString("utf8").trim().split("\n").filter((l) => !/^[0-9a-f]{16}$/.test(l)); // the temp folder of this very command
}

describe.skipIf(!live)("an away job (live)", () => {
  it.skipIf(live === "repo")("does a small job and leaves nothing for the next one", { timeout: 15 * 60_000 }, async () => {
    const root = repoWith({
      "package.json": '{ "name": "small", "type": "module", "scripts": { "test": "node --test" } }\n',
      "src/slug.js": "export function slug(text) {\n  return text.toLowerCase();\n}\n",
      ".silence/verify.yaml": 'rules:\n  - when: ["**"]\n    run: "npm test"\n',
    });
    const { job: j, id } = await job("small", path.join(base, "home"), {
      workspace: root,
      model: "sonnet",
      goal: 'Make slug() in src/slug.js turn "Đường đi Đà Nẵng!" into "duong-di-da-nang": lower case, Vietnamese accents removed, every run of other characters one "-", none at the ends. Add tests in src/slug.test.js with node:test, and commit your work.',
      criteria: ["npm test passes", "at least 4 test cases", "the work is committed in this folder"],
    });
    expect(j).toMatchObject({ state: "done", checks: { state: "passed" }, result: { finished: true }, in_sandbox: false });
    expect(git(root, "log", "-1", "--format=%P", `refs/silence/jobs/${id}`)).toBe(git(root, "rev-parse", "HEAD"));
    // Claude itself writes settings and transcripts into its home while it works: all of it has to be gone.
    const left = await leftInside();
    expect(left.filter((f) => !/\.credentials\.json$|auth\.json$|antigravity-oauth-token|\.curlrc$|\.gitconfig$/.test(f))).toEqual([]);
  });

  it.skipIf(live === "small")("works in a repository whose rules tell the AI to wait for the user", { timeout: 45 * 60_000 }, async () => {
    const here = fileURLToPath(new URL("../../../../", import.meta.url));
    const root = path.join(base, "5ilence"); // the name ~/.silence/projects knows
    git(base, "clone", "-q", "--no-hardlinks", here, root);
    git(root, "config", "user.name", "Owner");
    git(root, "config", "user.email", "owner@example.com");
    const { job: j } = await job("repo", silenceHome(), {
      workspace: root,
      model: "sonnet",
      goal: "Thêm hàm `formatDuration(ms: number): string` vào file mới `packages/core/src/store/duration.ts`: dưới 1 phút in `12s`, dưới 1 giờ in `3m 5s`, còn lại in `2h 4m`; làm tròn xuống, số âm coi là 0. Kèm test vitest cạnh file, và một hàng trong `docs/codemap.md` ở bảng Lõi TS.",
      criteria: ["Test của file mới xanh", "`pnpm --filter @silence/core typecheck` xanh", "docs/codemap.md có hàng mới và `pnpm check:docs` xanh"],
    });
    expect(j).toMatchObject({ state: "done", checks: { state: "passed" }, result: { finished: true } });
    expect(j.result!.files.map((f) => f.path).sort()).toEqual(["docs/codemap.md", "packages/core/src/store/duration.test.ts", "packages/core/src/store/duration.ts"]);
    expect(readdirSync(base)).toContain("5ilence");
  });
});
