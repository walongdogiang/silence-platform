// Test cho scripts/pr-merge.mjs: từng hàm, và cả lệnh với gh, git và AI giả. Chạy: pnpm test:pr-merge
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { allFiles, assignRevert, evaluate, isExactRevert, revertTarget, run, shouldWait, waitForPr } from "./pr-merge.mjs";
import { addDecision, addReply, addRound } from "./pr-review.mjs";

const policy = JSON.parse(readFileSync(new URL("../.claude/git-policy.json", import.meta.url), "utf8"));

const okPr = (over = {}) => ({
  state: "OPEN",
  isDraft: false,
  baseRefName: "main",
  headRefName: "feat/t-1-x",
  mergeable: "MERGEABLE",
  statusCheckRollup: [{ name: "ci-ok", status: "COMPLETED", conclusion: "SUCCESS" }],
  files: [{ path: "apps/studio/src/a.ts" }],
  additions: 10,
  deletions: 5,
  ...over,
});

test("PR sạch: không chặn, không cần hỏi", () => {
  assert.deepEqual(evaluate(okPr(), policy), { blockers: [], needsUser: [], toReview: [] });
});

test("blockers: đã merge/đóng, draft, base khác main, nguồn là main, xung đột", () => {
  assert.equal(evaluate(okPr({ state: "MERGED" }), policy).blockers.length, 1);
  assert.equal(evaluate(okPr({ isDraft: true }), policy).blockers.length, 1);
  assert.equal(evaluate(okPr({ baseRefName: "dev" }), policy).blockers.length, 1);
  assert.equal(evaluate(okPr({ headRefName: "main" }), policy).blockers.length, 1);
  assert.equal(evaluate(okPr({ mergeable: "CONFLICTING" }), policy).blockers.length, 1);
});

test("ci-ok: thiếu, đang chạy, đỏ đều chặn; check khác xanh không thay được", () => {
  assert.equal(evaluate(okPr({ statusCheckRollup: [] }), policy).blockers.length, 1);
  assert.equal(evaluate(okPr({ statusCheckRollup: undefined }), policy).blockers.length, 1);
  const pending = [{ name: "ci-ok", status: "IN_PROGRESS", conclusion: "" }];
  assert.equal(evaluate(okPr({ statusCheckRollup: pending }), policy).blockers.length, 1);
  const red = [{ name: "ci-ok", status: "COMPLETED", conclusion: "FAILURE" }];
  assert.equal(evaluate(okPr({ statusCheckRollup: red }), policy).blockers.length, 1);
  const other = [{ name: "engine", status: "COMPLETED", conclusion: "SUCCESS" }];
  assert.equal(evaluate(okPr({ statusCheckRollup: other }), policy).blockers.length, 1);
});

test("check ngoài ci-ok (docs-check): đỏ, bị huỷ, đang chạy đều chặn dù ci-ok xanh; bỏ qua, trung tính thì không", () => {
  const ciOk = { name: "ci-ok", status: "COMPLETED", conclusion: "SUCCESS" };
  const docs = (conclusion, startedAt = "2026-01-01T00:00:00Z") => ({ name: "docs-check", workflowName: "docs-check", status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion, startedAt });
  const run = (...checks) => {
    const pr = okPr({ statusCheckRollup: [ciOk, ...checks] });
    return { blockers: evaluate(pr, policy).blockers, wait: shouldWait(pr) };
  };
  assert.deepEqual(run(docs("FAILURE")), { blockers: ["check đỏ: docs-check"], wait: false });
  assert.deepEqual(run(docs("CANCELLED")), { blockers: ["check đỏ: docs-check"], wait: false });
  assert.deepEqual(run(docs("")), { blockers: ["check đang chạy: docs-check"], wait: true });
  for (const c of ["SUCCESS", "SKIPPED", "NEUTRAL"]) assert.deepEqual(run(docs(c)), { blockers: [], wait: false });
  // Chạy lại: chỉ lần mới nhất tính, theo giờ chứ không theo thứ tự trong danh sách.
  assert.deepEqual(run(docs("SUCCESS", "2026-01-01T00:05:00Z"), docs("FAILURE")), { blockers: [], wait: false });
  // Status kiểu cũ (`context` / `state`).
  assert.deepEqual(run({ context: "ext", state: "PENDING" }), { blockers: ["check đang chạy: ext"], wait: true });
  assert.deepEqual(run({ context: "ext", state: "FAILURE" }), { blockers: ["check đỏ: ext"], wait: false });
  // Check khác đỏ khi ci-ok còn chạy: dừng ngay, không chờ hết CI.
  assert.equal(shouldWait(okPr({ statusCheckRollup: [{ name: "ci-ok", status: "IN_PROGRESS", conclusion: "" }, docs("FAILURE")] })), false);
});

test("ngưỡng file/dòng: đúng ngưỡng thì qua, vượt thì AI soát chứ không hỏi user", () => {
  const files = (n) => Array.from({ length: n }, (_, i) => ({ path: `apps/studio/src/f${i}.ts` }));
  assert.equal(evaluate(okPr({ files: files(policy.maxFilesAutoMerge) }), policy).toReview.length, 0);
  assert.equal(evaluate(okPr({ files: files(policy.maxFilesAutoMerge + 1) }), policy).toReview.length, 1);
  const atLimit = okPr({ additions: policy.maxLinesAutoMerge, deletions: 0 });
  assert.equal(evaluate(atLimit, policy).toReview.length, 0);
  const over = okPr({ additions: policy.maxLinesAutoMerge, deletions: 1 });
  assert.equal(evaluate(over, policy).toReview.length, 1);
  assert.equal(evaluate(over, policy).needsUser.length, 0);
  assert.equal(evaluate(over, policy, { revert: true }).toReview.length, 0);
});

test("PR nhỏ đụng vùng nhạy cảm vẫn phải soát; chỉ đổi test, PR gỡ, hoặc chính sách cũ chưa có reviewPaths thì không", () => {
  const why = (p, pol = policy, opt) => evaluate(okPr({ files: [{ path: "docs/a.md" }, { path: p }] }), pol, opt).toReview.length;
  for (const p of ["packages/core/src/risk/new.ts", "packages/core/src/store/redactPem.ts", "packages/core/src/sessions/manager.ts", "packages/core/src/sessions/rewindCode.ts", "packages/core/src/repoConfig/review.ts", "packages/core/src/backends/acp/index.ts", "packages/core/policy/default_policy.yaml", "native/sandbox/src/main.rs", "scripts/worktree-clean.mjs"]) assert.equal(why(p), 1, p);
  for (const p of ["packages/core/src/risk/risk.test.ts", "packages/core/src/metrics/a.ts", "apps/studio/src/renderer/App.tsx"]) assert.equal(why(p), 0, p);
  assert.equal(why("packages/core/src/risk/new.ts", policy, { revert: true }), 0);
  assert.equal(why("packages/core/src/risk/new.ts", { ...policy, reviewPaths: undefined }), 0);
});

test("đường dẫn rủi ro cao phải hỏi user, kể cả khi diff nhỏ", () => {
  for (const p of [
    "AGENTS.md",
    "CLAUDE.md",
    "docs/security/risk-catalog.md",
    ".github/workflows/ci.yml",
    ".githooks/pre-push",
    ".claude/settings.json",
    ".claude/git-policy.json",
    ".claude/skills/task-git/SKILL.md",
    "scripts/pr-merge.mjs",
    "scripts/pr-review.mjs",
    "scripts/main-state.mjs",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
  ]) {
    const r = evaluate(okPr({ files: [{ path: p }] }), policy);
    assert.equal(r.needsUser.length, 1, `${p} phải bị coi là rủi ro cao`);
    assert.deepEqual(r.blockers, []);
  }
});

test("file thường không bị coi là rủi ro (kể cả tên gần giống)", () => {
  for (const p of ["docs/security-notes.md", "packages/core/src/core.ts", "README.md", "apps/studio/AGENTS.mdx"]) {
    assert.equal(evaluate(okPr({ files: [{ path: p }] }), policy).needsUser.length, 0, p);
  }
});

test("lockfile trong thư mục con vẫn bị coi là rủi ro", () => {
  const r = evaluate(okPr({ files: [{ path: "apps/studio/pnpm-lock.yaml" }] }), policy);
  assert.equal(r.needsUser.length, 1);
});

test("blockers và needsUser độc lập: CI đỏ + file rủi ro báo cả hai", () => {
  const red = [{ name: "ci-ok", status: "COMPLETED", conclusion: "FAILURE" }];
  const r = evaluate(okPr({ statusCheckRollup: red, files: [{ path: "AGENTS.md" }] }), policy);
  assert.equal(r.blockers.length, 1);
  assert.equal(r.needsUser.length, 1);
});

test("--wait: chỉ chờ khi CI chưa xong hoặc GitHub chưa tính xong xung đột", () => {
  const ci = (over) => [{ name: "ci-ok", status: "COMPLETED", conclusion: "SUCCESS", ...over }];
  assert.equal(shouldWait(okPr()), false);
  assert.equal(shouldWait(okPr({ statusCheckRollup: [] })), true);
  assert.equal(shouldWait(okPr({ statusCheckRollup: ci({ status: "IN_PROGRESS", conclusion: "" }) })), true);
  assert.equal(shouldWait(okPr({ mergeable: "UNKNOWN" })), true);
  assert.equal(shouldWait(okPr({ statusCheckRollup: ci({ conclusion: "FAILURE" }) })), false);
  assert.equal(shouldWait(okPr({ statusCheckRollup: ci({ conclusion: "FAILURE" }), mergeable: "UNKNOWN" })), false);
  // Xung đột: GitHub không chạy CI, chờ là treo.
  assert.equal(shouldWait(okPr({ statusCheckRollup: [], mergeable: "CONFLICTING" })), false);
  for (const over of [{ state: "MERGED" }, { state: "CLOSED" }, { isDraft: true }, { baseRefName: "dev" }])
    assert.equal(shouldWait(okPr({ statusCheckRollup: [], ...over })), false);
});

/** Đồng hồ giả: mỗi lần sleep thì giờ nhảy đúng chừng đó. */
const fakeClock = () => {
  let t = 0;
  return { now: () => t, sleep: (ms) => void (t += ms) };
};

test("--wait: đọc lại tới khi CI xong, bỏ qua lỗi mạng lẻ", () => {
  const pending = okPr({ statusCheckRollup: [] });
  const steps = [pending, new Error("mạng"), pending, okPr()];
  let n = 0;
  const read = () => {
    const s = steps[n++];
    if (s instanceof Error) throw s;
    return s;
  };
  assert.equal(waitForPr(read, fakeClock()), steps[3]);
  assert.equal(n, 4);
});

test("--wait: dừng khi quá hạn, khi lỗi liên tiếp, khi cần hỏi user", () => {
  const pending = okPr({ statusCheckRollup: [] });
  const clock = fakeClock();
  assert.equal(waitForPr(() => pending, clock), pending);
  assert.equal(clock.now(), 30 * 60_000);
  assert.throws(() => waitForPr(() => { throw new Error("gh hỏng"); }, fakeClock()), /gh hỏng/);
  const asked = fakeClock();
  assert.equal(waitForPr(() => pending, { ...asked, stop: () => true }), pending);
  assert.equal(asked.now(), 0);
});

test("PR gỡ commit làm hỏng main: chỉ hỏi user ở vùng bảo mật", () => {
  const ask = (p) => evaluate(okPr({ files: [{ path: p }] }), policy, { revert: true }).needsUser.length;
  assert.equal(ask("pnpm-lock.yaml"), 0);
  for (const p of ["packages/core/src/risk/a.ts", "packages/core/src/permissions/a.ts", "packages/core/policy/x.json", "docs/security/permissions.md", ".claude/settings.json", ".github/workflows/ci.yml", "scripts/pr-merge.mjs"])
    assert.equal(ask(p), 1, p);
});

test("PR gỡ phải đúng là phần ngược của commit; todo/ và codemap không tính", () => {
  assert.equal(revertTarget("revert/abc1234"), "abc1234");
  assert.equal(revertTarget("fix/abc1234"), null);
  const dir = mkdtempSync(path.join(os.tmpdir(), "pr-revert-"));
  const git = (args, input) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8", input, stdio: ["pipe", "pipe", "ignore"] });
  const commit = (files) => {
    for (const [f, text] of Object.entries(files)) writeFileSync(path.join(dir, f), text);
    git(["add", "."]);
    git(["commit", "-qm", "c"]);
    return git(["rev-parse", "HEAD"]).trim();
  };
  try {
    git(["init", "-q"]);
    execFileSync(process.execPath, ["-e", "fs.mkdirSync('todo')"], { cwd: dir });
    commit({ "a.txt": "1\n2\n3\n", "todo/README.md": "x\n" });
    const bad = commit({ "a.txt": "1\nHỎNG\n3\n", "todo/README.md": "y\n" });
    const base = commit({ "b.txt": "khác\n" });
    const good = commit({ "a.txt": "1\n2\n3\n", "todo/README.md": "làm lại\n" });
    const extra = commit({ "b.txt": "lén sửa\n" });
    assert.equal(isExactRevert(git, bad, base, good), true);
    assert.equal(isExactRevert(git, bad, base, extra), false);
    assert.equal(isExactRevert(git, bad, base, base), false);
    git(["checkout", "-q", base]);
    assert.equal(isExactRevert(git, bad, base, commit({ "a.txt": "1\n  2\n3\n" })), false, "khác thụt đầu dòng");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Sổ tạm cho một test. */
const withBook = async (fn) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pr-gate-"));
  try {
    await fn(path.join(dir, "pr-gate.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("danh sách file: đủ mọi trang, có tên cũ của file đổi tên; thiếu file thì dừng", () => {
  const gh = () => '["a.ts",null]\n["b.ts","scripts/pr-merge.mjs"]\n';
  assert.deepEqual(allFiles(gh, "o/r", "9", 2).map((f) => f.path), ["a.ts", "b.ts", "scripts/pr-merge.mjs"]);
  assert.throws(() => allFiles(gh, "o/r", "9", 201), /2\/201 file/);
});

test("việc gỡ giao cho đúng một chat; quá hạn thì chat khác nhận", () =>
  withBook((file) => {
    assert.equal(assignRevert(file, "s", "A", 1000).mine, true);
    assert.deepEqual(assignRevert(file, "s", "B", 2000), { mine: false, by: "A" });
    assert.equal(assignRevert(file, "s", "A", 3000).mine, true);
    assert.equal(assignRevert(file, "s", "B", 1000 + 3 * 3_600_000).mine, true);
  }));

/** GitHub giả: `runs` = các lượt CI của main, mới → cũ, mỗi lượt { id, sha, attempt, tests: "success" | "failure", at }. */
const fakeWorld = (file, { pr, prs, runs = [{ id: 1, sha: "m1" }], after = {}, rerunTo, review, gate = "" }) => {
  let t = 0;
  let reads = 0;
  let last;
  let merged = false;
  const calls = { merged: 0, reruns: [], reviews: 0 };
  const cell = (r) => ({ id: r.id, head_sha: r.sha, display_title: `pr ${r.id}`, html_url: `u${r.id}`, created_at: r.at ?? `2026-01-01T00:0${r.id}:00Z`, run_attempt: r.attempt ?? 1, status: "completed", conclusion: r.tests ?? "success" });
  const w = {
    file,
    now: () => t,
    sleep: (ms) => void (t += ms),
    record: () => ({ ok: true }),
    clean: () => [],
    git: (args) => (args[0] === "show" ? JSON.stringify(policy) : args[0] === "diff" ? gate : ""),
    review: async ({ sha }) => {
      calls.reviews++;
      const r = review?.(sha) ?? {};
      if (r.why) return { ok: false, why: r.why };
      addRound(file, "9", { sha, by: ["claude"], note: null, findings: [], needsUser: [], couldNotCheck: [], ...r });
      return { ok: true };
    },
    gh: (args) => {
      const all = args.join(" ");
      if (all.includes("nameWithOwner")) return JSON.stringify({ nameWithOwner: "o/r" });
      if (all.includes("mergeCommit")) return JSON.stringify({ mergeCommit: { oid: "merged" } });
      if (all.endsWith("--json state")) return JSON.stringify({ state: merged ? "MERGED" : "OPEN" });
      if (args[0] === "pr" && args[1] === "view") {
        last = prs ? prs[Math.min(reads++, prs.length - 1)] : pr;
        return JSON.stringify({ ...last, files: undefined, changedFiles: last.files.length });
      }
      if (all.includes("/pulls/9/files")) return last.files.map((f) => JSON.stringify([f.path, null])).join("\n");
      if (args[0] === "pr" && args[1] === "merge") {
        calls.merged++;
        calls.mergeArgs = args;
        if (after.run) runs.unshift(...[after.run].flat());
        merged = true;
        if (after.error) throw new Error(after.error);
        return "";
      }
      if (args[0] === "run" && args[1] === "rerun") {
        calls.reruns.push(Number(args[2]));
        const r = runs.find((x) => x.id === Number(args[2]));
        r.attempt = (r.attempt ?? 1) + 1;
        if (rerunTo) r.tests = rerunTo;
        if (rerunTo) delete r.changes;
        return "";
      }
      if (args[0] === "run" && args[1] === "view") return "x\t2026-01-01T00:00:00Z  FAIL  a.test.ts > one";
      const jobs = /runs\/(\d+)\/(?:attempts\/\d+\/)?jobs/.exec(all);
      if (jobs) return JSON.stringify({ jobs: [{ name: "changes", status: "completed", conclusion: runs.find((r) => r.id === Number(jobs[1]))?.changes ?? "success" }, { name: "core-tests (1/1)", status: "completed", conclusion: [...runs, { id: 50, tests: "success" }].find((r) => r.id === Number(jobs[1])).tests ?? "success" }] });
      const head = /head_sha=(\w+)/.exec(all);
      if (all.includes("workflows/ci.yml/runs")) return JSON.stringify({ workflow_runs: runs.filter((r) => !head || r.sha === head[1]).map(cell) });
      if (/runs\/50$/.test(all)) return JSON.stringify(cell({ id: 50, sha: "h", at: pr.ciAt }));
      throw new Error(`gh giả chưa biết: ${all}`);
    },
  };
  return { w, calls };
};
const codePr = (over = {}) => okPr({ number: 9, title: "feat: x", headRefOid: "h1", ciAt: "2026-01-01T00:00:30Z", statusCheckRollup: [{ name: "ci-ok", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://x/actions/runs/50/job/1" }], ...over });
const bigPr = (over = {}) => codePr({ additions: 5000, ...over });
/** Mã thoát của lệnh, kèm lời khi dừng. */
const exec = async (w, ...flags) => {
  try {
    return { code: await run(["9", "--session", "A", ...flags], w), text: "" };
  } catch (e) {
    if (e.code === undefined || typeof e.code !== "number") throw e;
    return { code: e.code, text: e.message };
  }
};
const heavy = { findings: [{ by: "claude", severity: "blocking", file: "a.ts", line: 1, problem: "p", scenario: "s" }] };

test("lệnh: PR nhỏ merge thẳng, không gọi AI; khoá đúng commit cuối", () =>
  withBook(async (file) => {
    const { w, calls } = fakeWorld(file, { pr: codePr() });
    assert.equal((await exec(w)).code, 0);
    assert.deepEqual([calls.merged, calls.reviews], [1, 0]);
    assert.equal(calls.mergeArgs.at(-1), "h1");
  }));

test("lệnh: PR lớn phải qua AI soát, --user-approved không bỏ được", () =>
  withBook(async (file) => {
    const bad = fakeWorld(file, { pr: bigPr(), review: () => heavy });
    assert.equal((await exec(bad.w, "--user-approved")).code, 3);
    // Đã có kết quả cho commit này: không soát lại, vẫn dừng.
    assert.equal((await exec(bad.w, "--user-approved")).code, 3);
    assert.deepEqual([bad.calls.merged, bad.calls.reviews], [0, 1]);
    const fixed = fakeWorld(file, { pr: bigPr({ headRefOid: "h2" }) });
    assert.equal((await exec(fixed.w)).code, 0);
    assert.deepEqual([fixed.calls.merged, fixed.calls.reviews], [1, 1]);
  }));

test("lệnh: hai vòng còn lỗi nặng thì dừng vá; push thêm hay --user-approved không lách được; có quyết định của user thì soát tiếp", () =>
  withBook(async (file) => {
    const at = (sha, review) => fakeWorld(file, { pr: codePr({ headRefOid: sha, files: [{ path: "packages/core/src/risk/a.ts" }] }), review });
    assert.equal((await exec(at("h1", () => heavy).w)).code, 3);
    const second = await exec(at("h2", () => heavy).w);
    assert.equal(second.code, 2);
    assert.match(second.text, /dừng vá/);
    const third = at("h3");
    assert.equal((await exec(third.w)).code, 2);
    assert.equal((await exec(third.w, "--user-approved")).code, 2);
    assert.deepEqual([third.calls.reviews, third.calls.merged], [0, 0]);
    assert.equal(addDecision(file, "9", "bỏ phần đọc lệnh"), true);
    assert.equal((await exec(third.w)).code, 0);
    assert.deepEqual([third.calls.reviews, third.calls.merged], [1, 1]);
  }));

test("lệnh: vòng thứ hai chỉ là báo nhầm thì trả lời trên cùng commit, được soát lại một lần", () =>
  withBook(async (file) => {
    addRound(file, "9", { sha: "h0", by: ["claude"], note: null, needsUser: [], couldNotCheck: [], ...heavy });
    let n = 0;
    const { w, calls } = fakeWorld(file, { pr: bigPr(), review: () => (n++ ? {} : heavy) });
    assert.equal((await exec(w)).code, 2);
    addReply(file, "9", "báo nhầm vì …");
    assert.equal((await exec(w)).code, 0);
    assert.deepEqual([calls.reviews, calls.merged], [2, 1]);
  }));

test("lệnh: PR còn lỗi nặng rồi thu nhỏ dưới ngưỡng vẫn phải soát; vòng cuối sạch thì PR nhỏ đi thẳng", () =>
  withBook(async (file) => {
    assert.equal((await exec(fakeWorld(file, { pr: bigPr(), review: () => heavy }).w)).code, 3);
    const small = fakeWorld(file, { pr: codePr({ headRefOid: "h2" }) });
    assert.deepEqual([(await exec(small.w)).code, small.calls.reviews], [0, 1]);
    const clean = fakeWorld(file, { pr: codePr({ headRefOid: "h3" }) });
    assert.deepEqual([(await exec(clean.w)).code, clean.calls.reviews], [0, 0]);
    // Hết số vòng rồi thu nhỏ: vẫn dừng.
    for (const sha of ["a", "b"]) addRound(file, "9", { sha, by: ["claude"], note: null, needsUser: [], couldNotCheck: [], ...heavy });
    const shrunk = fakeWorld(file, { pr: codePr({ headRefOid: "h4" }) });
    assert.deepEqual([(await exec(shrunk.w)).code, shrunk.calls.merged], [2, 0]);
  }));

test("lệnh: AI không soát được thì không merge", () =>
  withBook(async (file) => {
    const { w, calls } = fakeWorld(file, { pr: bigPr(), review: () => ({ why: "Claude: hết hạn mức" }) });
    const r = await exec(w, "--user-approved");
    assert.deepEqual([r.code, calls.merged], [1, 0]);
    assert.match(r.text, /hết hạn mức/);
  }));

test("lệnh: --user-approved không duyệt thay điều AI vừa tìm ra; user xem rồi duyệt thì qua", () =>
  withBook(async (file) => {
    const { w, calls } = fakeWorld(file, { pr: bigPr(), review: () => ({ needsUser: ["Điện thoại duyệt được lệnh nguy hiểm"] }) });
    const r = await exec(w, "--user-approved");
    assert.equal(r.code, 2);
    assert.match(r.text, /Điện thoại duyệt/);
    assert.equal((await exec(w)).code, 2);
    assert.equal((await exec(w, "--user-approved")).code, 0);
    assert.deepEqual([calls.merged, calls.reviews], [1, 1]);
  }));

test("lệnh: commit mới trong lúc chờ CI thì soát lại commit đó", () =>
  withBook(async (file) => {
    const pending = [{ name: "ci-ok", status: "IN_PROGRESS", conclusion: "" }];
    const shas = [];
    const { w } = fakeWorld(file, { prs: [bigPr({ statusCheckRollup: pending }), bigPr({ statusCheckRollup: pending }), bigPr({ headRefOid: "h2" })], review: (sha) => void shas.push(sha) });
    assert.equal((await exec(w, "--wait", "--dry-run")).code, 0);
    assert.deepEqual(shas, ["h1", "h2"]);
  }));

test("lệnh: script merge khác bản trên main thì dừng, trừ khi chính PR sửa nó (khi đó cần user)", () =>
  withBook(async (file) => {
    const gate = "scripts/pr-merge.mjs\n";
    assert.equal((await exec(fakeWorld(file, { pr: codePr(), gate }).w)).code, 1);
    const own = codePr({ files: [{ path: "scripts/pr-merge.mjs" }] });
    assert.equal((await exec(fakeWorld(file, { pr: own, gate }).w)).code, 2);
    assert.equal((await exec(fakeWorld(file, { pr: own, gate }).w, "--user-approved")).code, 0);
  }));

test("lệnh: main đỏ hai lần thì PR code dừng và một chat nhận việc gỡ; PR ghi chú vẫn qua", () =>
  withBook(async (file) => {
    const runs = () => [{ id: 3, sha: "bad", tests: "failure" }, { id: 2, sha: "ok" }];
    const a = fakeWorld(file, { pr: codePr(), runs: runs() });
    const r = await exec(a.w, "--wait");
    assert.deepEqual([r.code, a.calls.reruns, a.calls.merged], [4, [3], 0]);
    assert.match(r.text, /CHƯA merge[\s\S]*bad/);
    // Chat khác: chờ chat đang gỡ, không nhận thêm.
    const b = fakeWorld(file, { pr: codePr(), runs: runs() });
    const end = b.w.now;
    assert.equal((await (async () => { try { return await run(["9", "--session", "B", "--wait"], b.w); } catch (e) { return e.code; } })()), 1);
    assert.ok(end() >= 60 * 60_000);
    const docs = fakeWorld(file, { pr: codePr({ files: [{ path: "docs/a.md" }] }), runs: runs() });
    assert.deepEqual([(await exec(docs.w, "--wait")).code, docs.calls.reruns], [0, []]);
  }));

test("lệnh: main đỏ rồi xanh khi chạy lại thì merge tiếp; không có --wait thì không chạy lại", () =>
  withBook(async (file) => {
    const runs = () => [{ id: 3, sha: "bad", tests: "failure" }, { id: 2, sha: "ok" }];
    const a = fakeWorld(file, { pr: codePr(), runs: runs(), rerunTo: "success", after: { run: { id: 4, sha: "merged" } } });
    assert.deepEqual([(await exec(a.w, "--wait")).code, a.calls.reruns, a.calls.merged], [0, [3], 1]);
    const b = fakeWorld(file, { pr: codePr(), runs: runs() });
    assert.deepEqual([(await exec(b.w)).code, b.calls.reruns], [1, []]);
  }));

test("lệnh: PR có CI tạo sau commit hỏng và xanh đúng job đó thì được merge khi main đỏ", () =>
  withBook(async (file) => {
    const runs = [{ id: 3, sha: "bad", tests: "failure", attempt: 2 }, { id: 2, sha: "ok" }];
    const { w, calls } = fakeWorld(file, { pr: codePr({ ciAt: "2026-01-01T00:09:00Z" }), runs, after: { run: { id: 4, sha: "merged" } } });
    assert.deepEqual([(await exec(w, "--wait")).code, calls.merged], [0, 1]);
  }));

test("lệnh: PR vừa merge làm main đỏ hai lần thì exit 4 đúng commit; chập chờn thì exit 0; CI của main không chạy thì exit 5", () =>
  withBook(async (file) => {
    const broken = fakeWorld(file, { pr: codePr(), after: { run: { id: 4, sha: "merged", tests: "failure" } } });
    const lines = [];
    const err = console.error;
    console.error = (l) => lines.push(l);
    try {
      assert.deepEqual([(await exec(broken.w, "--wait")).code, broken.calls.reruns], [4, [4]]);
    } finally {
      console.error = err;
    }
    assert.match(lines.join("\n"), /ĐÃ merge[\s\S]*merged/);
    const flaky = fakeWorld(file, { pr: codePr(), rerunTo: "success", after: { run: { id: 4, sha: "merged", tests: "failure" } } });
    assert.equal((await exec(flaky.w, "--wait")).code, 0);
    // CI của commit này không khởi động được: phải chạy lại đúng nó, dù lượt khác đã xanh.
    const off = fakeWorld(file, { pr: codePr(), rerunTo: "success", after: { run: { id: 4, sha: "merged", tests: "skipped", changes: "failure" } } });
    assert.deepEqual([(await exec(off.w, "--wait")).code, off.calls.reruns], [0, [4]]);
    // Thử hết ba lần vẫn không khởi động được: lượt mới hơn xanh cũng không được nói là đã kiểm.
    const never = fakeWorld(file, { pr: codePr(), after: { run: [{ id: 5, sha: "newer" }, { id: 4, sha: "merged", tests: "skipped", changes: "failure" }] } });
    assert.deepEqual([(await exec(never.w, "--wait")).code, never.calls.reruns], [5, [4, 4]]);
    // gh merge xong rồi mới lỗi: vẫn là đã merge.
    const late = fakeWorld(file, { pr: codePr(), after: { error: "không xoá được nhánh local", run: { id: 4, sha: "merged" } } });
    assert.equal((await exec(late.w, "--wait")).code, 0);
    assert.equal((await exec(fakeWorld(file, { pr: codePr() }).w, "--wait")).code, 5);
  }));
