// Test cho scripts/main-state.mjs. Chạy: pnpm test:pr-merge
import { test } from "node:test";
import assert from "node:assert/strict";
import { docsOnly, failedTests, groupJobs, judge, mainReader, neverStarted, provesFix, settle, tested } from "./main-state.mjs";

const ALL = { changes: "success", studio: "success", "core-tests": "success", "studio-e2e": "success", sandbox: "skipped" };
const DOCS = { changes: "success", studio: "skipped", "core-tests": "skipped", "studio-e2e": "skipped", sandbox: "skipped" };
/** Lượt CI thứ `n` của main (n lớn = mới hơn). */
const run = (n, groups = {}, over = {}) => ({ id: n, sha: `sha${n}`, title: `pr ${n}`, url: `u${n}`, createdAt: `2026-01-01T00:${String(n).padStart(2, "0")}:00Z`, attempt: 1, done: true, groups: { ...ALL, ...groups }, ...over });
const red = (n, over = {}) => run(n, { "core-tests": "failure" }, over);
/** Lượt đã chạy nhiều lần: mỗi phần tử là { groups, tests } của một lần, lần cuối là kết quả hiện tại. */
const tries = (n, ...past) => {
  const all = past.map(([groups, tests = {}]) => ({ groups: { ...ALL, ...groups }, tests }));
  return run(n, all.at(-1).groups, { attempt: all.length, past: all });
};
const CORE = { "core-tests": "failure" };
const twice = (n, a = ["t1"], b = ["t1"]) => tries(n, [CORE, { "core-tests": a }], [CORE, { "core-tests": b }]);

test("job: gộp các máy, một máy đỏ là đỏ; bỏ job gom", () => {
  const j = (name, conclusion, status = "completed") => ({ name, status, conclusion });
  assert.deepEqual(
    groupJobs([j("changes", "success"), j("core-tests (vitest, 1/3)", "success"), j("core-tests (vitest, 2/3)", "timed_out"), j("core-tests (vitest, 3/3)", null, "in_progress"), j("studio-e2e (Playwright, ${{ matrix.part }})", "skipped"), j("ci-ok", "failure")]),
    { changes: "success", "core-tests": "failure", "studio-e2e": "skipped" },
  );
});

test("PR chỉ có ghi chú không che lần đỏ trước nó", () => {
  const s = judge([run(3, DOCS), red(2), run(1)]);
  assert.equal(s.status, "rerun");
  assert.deepEqual(s.rerun, [2]);
});

test("mỗi job xét riêng: sandbox đỏ không bị lượt sau (bỏ qua sandbox) che", () => {
  const s = judge([run(3), tries(2, [{ sandbox: "failure" }], [{ sandbox: "failure" }]), run(1, { sandbox: "success" })]);
  assert.equal(s.status, "red");
  assert.deepEqual([s.red[0].job, s.red[0].culprit.id], ["sandbox", 2]);
});

test("đỏ hai lần là hỏng; commit gây hỏng là lượt đỏ cũ nhất sau lần xanh cuối", () => {
  const s = judge([twice(4), run(3, DOCS), twice(2), run(1)]);
  assert.equal(s.status, "red");
  assert.equal(s.red[0].culprit.sha, "sha2");
  assert.equal(s.red[0].last.sha, "sha4");
  assert.equal(s.red[0].unsure, false);
});

test("xanh khi chạy lại, hoặc hai lần hỏng hai test khác nhau: không phải hỏng", () => {
  assert.equal(judge([run(2, {}, { attempt: 2 }), run(1)]).status, "green");
  const s = judge([twice(2, ["a"], ["b"]), run(1)]);
  assert.equal(s.status, "green");
  assert.equal(s.flaky[0].id, 2);
  // Còn chung một test, hoặc không đọc được tên: không được coi là chập chờn.
  assert.equal(judge([twice(2, ["a", "b"], ["b"]), run(1)]).status, "red");
  assert.equal(judge([twice(2, ["a"], []), run(1)]).status, "red");
});

test("đang chạy lại thì chờ, không lấy lần xanh cũ hơn", () => {
  const again = red(2, { attempt: 2, done: false, groups: { ...ALL, "core-tests": "pending" } });
  assert.equal(judge([run(3, DOCS), again, run(1)]).status, "waiting");
});

test("bị huỷ (kể cả quá giờ) tính như đỏ: chạy lại, tối đa hai lần, rồi coi là hỏng", () => {
  const off = [{ "core-tests": "cancelled" }];
  const s = [1, 2, 3].map((n) => judge([run(3, DOCS), tries(2, ...Array(n).fill(off)), run(1)]));
  assert.deepEqual(s.map((x) => x.status), ["rerun", "rerun", "red"]);
  assert.equal(s[2].red[0].unsure, true, "treo ba lần nhưng chưa test nào hỏng: chưa chắc");
});

test("chỉ đếm lần job thật sự chạy và hỏng: chạy lại vì CI không khởi động hay bị huỷ không tính", () => {
  const off = [{ ...DOCS, changes: "failure" }];
  for (const first of [off, [{ "core-tests": "cancelled" }]]) {
    const once = judge([tries(2, first, [CORE, { "core-tests": ["t1"] }]), run(1)]);
    assert.deepEqual([once.status, once.rerun], ["rerun", [2]]);
    const both = judge([tries(2, first, [CORE, { "core-tests": ["t1"] }], [CORE, { "core-tests": ["t1"] }]), run(1)]);
    assert.deepEqual([both.status, both.red[0].unsure], ["red", false]);
    assert.equal(judge([tries(2, first, [CORE, { "core-tests": ["t1"] }], [CORE, { "core-tests": ["t2"] }]), run(1)]).status, "green");
  }
});

test("job changes hỏng làm mọi job bị bỏ qua: vẫn là đỏ, và lượt đó không tính là đã kiểm", () => {
  const broken = run(2, { ...DOCS, changes: "failure" });
  assert.equal(judge([broken, run(1)]).status, "rerun");
  // PR chỉ có ghi chú vào ngay sau, hoặc lượt hỏng lúc khởi động nên không có job nào: vẫn không được lấy lần xanh cũ.
  assert.deepEqual(judge([run(3, DOCS), broken, run(1)]).rerun, [2]);
  assert.deepEqual(judge([run(3, DOCS), { ...run(2), groups: {} }, run(1)]).rerun, [2]);
  assert.equal(judge([run(3), broken, run(1)]).status, "green", "commit mới hơn đã đạt");
  // Đang chạy lại mà `changes` lại hỏng: các job sau đã `skipped` nhưng lượt chưa xong vì còn chờ `ci-ok`.
  assert.equal(judge([{ ...broken, attempt: 2, done: false }, run(1)]).status, "waiting");
  assert.equal(judge([{ ...run(2), groups: {}, attempt: 2, done: false }, run(1)]).status, "waiting");
  // Hết lần thử: chỉ báo CI không khởi động, không quy cho sandbox; PR có CI chạy được thì qua, dù sandbox bị bỏ qua.
  const off = [{ ...DOCS, changes: "failure" }];
  assert.deepEqual([neverStarted(broken), neverStarted(tries(2, off, off, off)), neverStarted(run(1))], ["again", "stuck", null]);
  const stuck = judge([run(3, DOCS), tries(2, off, off, off), run(1)]);
  assert.deepEqual([stuck.status, stuck.red.map((r) => r.job), stuck.red[0].culprit.id, stuck.red[0].unsure], ["red", ["changes"], 2, true]);
  assert.equal(provesFix(run(4), stuck), true);
  assert.equal(provesFix(run(4, DOCS), stuck), false);
  // Chưa lượt nào khởi động được.
  assert.deepEqual(judge([broken, { ...run(1), groups: {} }]).rerun, [2, 1]);
  assert.deepEqual([tested(broken), tested(run(1, DOCS)), tested(run(1)), tested({ ...run(1), groups: {} })], [false, false, true, false]);
});

test("chưa thấy test nào chạy thì không coi là xanh", () => {
  assert.equal(judge([]).status, "waiting");
  assert.equal(judge([run(1, DOCS)]).status, "waiting");
});

test("chập chờn xét riêng từng job: job hỏng không có tên test không được job khác bào chữa", () => {
  const s = judge([tries(2, [{ ...CORE, studio: "failure" }, { "core-tests": ["a"] }], [{ ...CORE, studio: "failure" }, { "core-tests": ["b"] }]), run(1)]);
  assert.deepEqual([s.status, s.red.map((r) => r.job)], ["red", ["studio"]]);
});

test("lượt mới đang chạy không cản; lượt chưa xong nằm trước lần đỏ thì chờ để biết commit nào", () => {
  const busy = (n) => run(n, { "core-tests": "pending" }, { done: false });
  assert.equal(judge([busy(3), run(2)]).status, "green");
  assert.equal(judge([twice(3), busy(2), run(1)]).status, "waiting");
});

test("không thấy lần xanh nào: chưa chắc commit nào", () => {
  const s = judge([twice(3)]);
  assert.deepEqual([s.red[0].unsure, s.open], [true, true]);
});

test("PR sửa được main: CI tạo sau commit hỏng và đúng job đang đỏ chạy xanh", () => {
  const s = judge([twice(4), run(3)]);
  assert.equal(provesFix(run(5), s), true);
  assert.equal(provesFix(run(2), s), false, "CI tạo trước commit hỏng");
  assert.equal(provesFix(run(5, { "core-tests": "skipped" }), s), false, "job đang đỏ bị bỏ qua");
  assert.equal(provesFix(null, s), false);
  assert.equal(provesFix(run(5), judge([run(1)])), false, "main không đỏ thì không có gì để chứng minh");
});

test("chỉ có ghi chú: như bộ lọc của ci.yml", () => {
  assert.equal(docsOnly(["docs/ci.md", "todo/README.md"]), true);
  assert.equal(docsOnly(["docs/ci.md", "scripts/a.mjs"]), false);
  assert.equal(docsOnly(["docs/security/risk-catalog.md"]), false);
  assert.equal(docsOnly([]), false);
});

test("tên test hỏng: vitest, Playwright, cargo; kể cả khi gh in ESC thành ^[", () => {
  const at = "job\tstep\t2026-01-01T00:00:00.0000000Z ";
  assert.deepEqual(
    failedTests(
      [
        `${at}^[[41m^[[1m FAIL ^[[22m^[[49m src/a.test.ts^[[2m > ^[[22mone`,
        `${at}\u001b[41m FAIL \u001b[49m src/a.test.ts\u001b[2m > \u001b[22mone`,
        `${at}  1) [fake] › e2e\\jobs.spec.ts:1:1 › give a job ─────────`,
        `${at} FAIL  src/b.test.ts [ src/b.test.ts ]`,
        `${at}test net::blocks ... FAILED`,
        `${at}  ✓ a failed start is told`,
      ].join("\n"),
    ),
    { job: ["src/a.test.ts > one", "[fake] › e2e\\jobs.spec.ts:1:1 › give a job", "src/b.test.ts [ src/b.test.ts ]", "net::blocks"] },
  );
});

test("không đọc được log thì ném lỗi và lần sau đọc lại, không nhớ là không có tên test", () => {
  let broken = true;
  const r = { id: 7, head_sha: "s", display_title: "t", html_url: "u", created_at: "2026-01-01T00:07:00Z", run_attempt: 2, status: "completed" };
  const gh = (args) => {
    if (args[0] === "run") {
      if (broken) throw new Error("mạng");
      return `core-tests (1/3)\tx\t2026-01-01T00:00:00Z  FAIL  a.test.ts > ${args[4]}`;
    }
    if (args[1].includes("/jobs")) return JSON.stringify({ jobs: [["changes", "success"], ["core-tests (1/3)", "failure"]].map(([name, conclusion]) => ({ name, status: "completed", conclusion })) });
    return JSON.stringify({ workflow_runs: [r] });
  };
  const reader = mainReader(gh, "o/r");
  assert.throws(() => reader.state(), /mạng/);
  broken = false;
  assert.equal(reader.state().flaky[0].id, 7);
  // Log không có thật: sau ba lần thì thôi đọc, coi là hỏng thật chứ không kẹt mãi.
  broken = true;
  const stuck = mainReader(gh, "o/r");
  const seen = [1, 2, 3, 4, 5].map(() => {
    try {
      return stuck.state().status;
    } catch {
      return "lỗi";
    }
  });
  assert.deepEqual([seen[0], seen.at(-1)], ["lỗi", "red"]);
});

test("lịch sử CI ngẫu nhiên: xanh thì có bằng chứng, hỏng thật thì đã hỏng hai lần, và luôn có đường ra", () => {
  let seed = 7;
  const roll = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >> 8) % n);
  const pick = (...a) => a[roll(a.length)];
  const jobs = ["studio", "core-tests", "sandbox"];
  const isRed = (g) => g !== "success" && g !== "skipped";
  /** Một lượt thật: chạy lại khi lần trước còn đỏ, job đã xanh thì giữ nguyên. */
  const history = (n) => {
    const docs = roll(3) === 0;
    const skipSandbox = roll(3) > 0;
    const past = [];
    for (let i = 0; i < 1 + roll(5); i++) {
      const before = past.at(-1)?.groups;
      const groups = { changes: before?.changes === "success" ? "success" : pick("success", "success", "failure", "cancelled") };
      for (const j of jobs)
        groups[j] = groups.changes !== "success" || docs || (j === "sandbox" && skipSandbox) ? "skipped" : before?.[j] === "success" ? "success" : pick("success", "success", "failure", "cancelled");
      past.push({ groups: roll(20) ? groups : {}, tests: Object.fromEntries(jobs.map((j) => [j, [pick("a", "b")]])) });
      if (!Object.values(past.at(-1).groups).some(isRed) && past.at(-1).groups.changes) break;
    }
    const done = roll(5) > 0;
    const { groups } = past.at(-1);
    const now = done ? groups : Object.fromEntries(Object.entries(groups).map(([j, g]) => [j, isRed(g) && roll(2) ? "pending" : g]));
    return run(n, {}, { id: n, attempt: past.length, done, groups: now, past });
  };
  const failures = (r, j) => r.past.filter((p) => p.groups.changes === "success" && p.groups[j] === "failure");
  for (let k = 0; k < 40_000; k++) {
    const n = 1 + roll(6);
    const runs = Array.from({ length: n }, (_, i) => history(n - i));
    const s = judge(runs);
    const why = () => JSON.stringify({ s, runs });
    const begun = (r) => r.groups.changes === "success";
    if (s.status === "green") {
      // Lượt đã xong mới nhất có gì để kiểm thì phải là lượt CI khởi động được.
      const first = runs.find((r) => r.done && (!begun(r) || jobs.some((j) => r.groups[j] !== "skipped")));
      assert.ok(first && begun(first), why());
      for (const j of jobs) {
        const at = runs.findIndex((r) => r.done && begun(r) && r.groups[j] !== "skipped");
        if (at < 0) continue;
        const names = failures(runs[at], j).slice(-2).map((p) => p.tests[j][0]);
        assert.ok(runs[at].groups[j] === "success" || (names.length === 2 && names[0] !== names[1]), why());
        assert.ok(!runs.slice(0, at).some((r) => !r.done && r.attempt > 1 && begun(r) && isRed(r.groups[j])), why());
      }
    }
    if (s.status === "red") {
      assert.ok(s.red.length, why());
      for (const r of s.red) assert.ok(r.unsure || failures(r.culprit, r.job).length >= 2, why());
      assert.ok(provesFix(run(59, { sandbox: "success" }), s), why());
    }
    if (s.status === "rerun") assert.ok(s.rerun.length, why());
  }
});

test("settle: chạy lại mỗi lượt đúng một lần rồi chờ; --dry-run không chạy lại; lỗi mạng lẻ thì thử lại", () => {
  let t = 0;
  const clock = { now: () => t, sleep: (ms) => void (t += ms) };
  const states = [judge([red(2), run(1)]), judge([red(2), run(1)]), new Error("mạng"), judge([twice(2), run(1)])];
  const asked = [];
  const reader = (list) => {
    let i = 0;
    return {
      state: () => {
        const s = list[Math.min(i++, list.length - 1)];
        if (s instanceof Error) throw s;
        return s;
      },
      rerun: (id) => asked.push(id) > 0,
    };
  };
  assert.equal(settle(reader(states), { limit: 1e9, ...clock }).status, "red");
  assert.deepEqual(asked, [2]);
  assert.equal(settle(reader(states), { limit: 1e9, act: false, ...clock }).status, "rerun");
  assert.deepEqual(asked, [2]);
  assert.equal(settle(reader(states.slice(0, 1)), { limit: 100_000, ...clock }).status, "rerun", "quá giờ thì trả trạng thái đang có");
  // GitHub từ chối chạy lại thì vòng sau thử lại.
  let tries = 0;
  const stubborn = { state: () => (tries < 3 ? states[0] : states[3]), rerun: () => ++tries >= 3 };
  assert.equal(settle(stubborn, { limit: 1e9, ...clock }).status, "red");
  assert.equal(tries, 3);
  assert.throws(() => settle(reader([new Error("hỏng")]), { limit: 1e9, ...clock }), /hỏng/);
});
