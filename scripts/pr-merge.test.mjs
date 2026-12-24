// Test cho evaluate() trong scripts/pr-merge.mjs. Chạy: pnpm test:pr-merge
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluate, mainCiWarning, shouldWait, waitForPr } from "./pr-merge.mjs";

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
  assert.deepEqual(evaluate(okPr(), policy), { blockers: [], needsUser: [] });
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

test("ngưỡng file/dòng: đúng ngưỡng thì qua, vượt thì hỏi user", () => {
  const files = (n) => Array.from({ length: n }, (_, i) => ({ path: `apps/studio/src/f${i}.ts` }));
  assert.equal(evaluate(okPr({ files: files(policy.maxFilesAutoMerge) }), policy).needsUser.length, 0);
  assert.equal(evaluate(okPr({ files: files(policy.maxFilesAutoMerge + 1) }), policy).needsUser.length, 1);
  const atLimit = okPr({ additions: policy.maxLinesAutoMerge, deletions: 0 });
  assert.equal(evaluate(atLimit, policy).needsUser.length, 0);
  const over = okPr({ additions: policy.maxLinesAutoMerge, deletions: 1 });
  assert.equal(evaluate(over, policy).needsUser.length, 1);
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

test("main đỏ: báo theo lượt đã xong gần nhất, bỏ qua lượt đang chạy và bị huỷ", () => {
  const run = (conclusion, status = "completed") => ({ status, conclusion, displayTitle: "fix: x", url: "https://example.invalid/1" });
  assert.match(mainCiWarning([run("", "in_progress"), run("cancelled"), run("failure"), run("success")]), /main đang đỏ \(failure\): fix: x/);
  assert.equal(mainCiWarning([run("success"), run("failure")]), null);
  assert.equal(mainCiWarning([run("cancelled")]), null);
  assert.equal(mainCiWarning([]), null);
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
