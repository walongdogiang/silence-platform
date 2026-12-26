// `main` có đang hỏng không, commit nào làm hỏng (T-352). Dùng bởi scripts/pr-merge.mjs; docs/ci.md → **`main` đỏ**.
// - Xét từng job (`studio`, `core-tests`…; các máy của một job gộp làm một): job bị bỏ qua hay bị huỷ không nói gì về
//   `main`, nên một PR chỉ đổi ghi chú không che được lần đỏ trước đó.
// - Đỏ một lần chưa phải là hỏng: chạy lại một lần. Hai lần hỏng ở hai test khác nhau là test chập chờn.
import { execFileSync } from "node:child_process";

/** Số lượt CI của `main` xem lại tối đa. */
const MAX_RUNS = 25;
/** Job không kiểm code: chọn job nào chạy, và gom kết quả. */
const NOT_TESTS = new Set(["changes", "ci-ok"]);

/** Tên job bỏ phần trong ngoặc: `core-tests (vitest, 1/3)` → `core-tests`. */
const baseName = (name) => name.replace(/\s*\(.*$/s, "").trim();

/** Kết quả của từng job, các máy gộp lại: failure > cancelled > pending > success > skipped. */
export function groupJobs(jobs) {
  const rank = ["skipped", "success", "pending", "cancelled", "failure"];
  const out = {};
  for (const j of jobs) {
    const name = baseName(j.name);
    if (NOT_TESTS.has(name)) continue;
    const c = j.status !== "completed" ? "pending" : ["success", "skipped", "cancelled"].includes(j.conclusion) ? j.conclusion : j.conclusion === "neutral" ? "success" : "failure";
    if (!(name in out) || rank.indexOf(c) > rank.indexOf(out[name])) out[name] = c;
  }
  return out;
}

/** Bỏ mã màu; `gh` in ký tự ESC thành chữ `^[`. */
const plain = (s) => s.replace(/(?:\u001b|\^\[)\[[0-9;]*m/g, "");

/** Tên các test hỏng trong log của `gh run view --log-failed` (vitest, Playwright, cargo). */
export function failedTests(log) {
  const names = new Set();
  for (const raw of String(log).split(/\r?\n/)) {
    const line = plain(raw).replace(/^.*?\d{4}-\d\d-\d\dT[\d:.]+Z /, "");
    const m =
      /^\s*FAIL\s+(\S.*? > .+?)\s*$/.exec(line) ??
      /^\s*\d+\) (\[[^\]]+\] › .+?)\s*─*\s*$/.exec(line) ??
      /^test (\S+) \.\.\. FAILED/.exec(line);
    if (m) names.add(m[1]);
  }
  return [...names];
}

/** Chạy hai lần, mỗi lần hỏng test khác: test nào cũng đã đạt một lần, nên code không hỏng. Không biết tên test → không kết luận. */
const isFlaky = (run) => {
  const [a, b] = run.tests ?? [[], []];
  return a.length > 0 && b.length > 0 && !a.some((t) => b.includes(t));
};

/**
 * Kết luận từ các lượt CI của `main`, mới → cũ. Lượt: { id, sha, title, url, createdAt, attempt, done, groups, tests? };
 * `tests` = [tên test hỏng lần đầu, lần cuối], chỉ có khi đã chạy lại mà vẫn đỏ.
 * Trả { status, red, rerun, flaky, open }:
 * - `green` · `waiting` (đang chạy lại, hoặc lượt nằm trước lần đỏ chưa xong nên chưa biết commit nào) ·
 *   `rerun` (đỏ mới một lần: chạy lại các lượt `rerun`) · `red` (hỏng thật).
 * - `red`: [{ job, last, culprit, unsure }]; `culprit` = lượt đỏ cũ nhất sau lần xanh cuối. `unsure`: có lượt bị huỷ ở giữa,
 *   hoặc không thấy lần xanh nào. Commit gây hỏng sớm nhất đứng đầu.
 * - `open`: có job chưa gặp kết quả chắc chắn, đọc thêm lượt cũ hơn thì có thể biết.
 */
export function judge(runs) {
  const names = Object.keys(runs.find((r) => r.done && Object.keys(r.groups).length)?.groups ?? {});
  const red = [];
  const rerun = new Set();
  const flaky = new Map();
  let waiting = false;
  let open = names.length === 0;
  for (const job of names) {
    const streak = [];
    let unsure = false;
    let green = false;
    for (const r of runs) {
      const g = r.groups[job];
      if (!r.done) {
        // Lượt mới chưa xong thì chưa nói gì. Lượt chạy lại từng đỏ; lượt nằm trước một lần đỏ có thể chính nó đã hỏng.
        if ((r.attempt > 1 && g !== "success" && g !== "skipped") || streak.length) waiting = true;
        continue;
      }
      if (g === undefined || g === "skipped") continue;
      if (g === "cancelled" && r.attempt === 1) {
        if (streak.length) unsure = true;
        continue;
      }
      if (g === "success") {
        green = true;
        break;
      }
      if (g === "failure" && r.attempt > 1 && isFlaky(r)) {
        flaky.set(r.id, r);
        green = true;
        break;
      }
      streak.push(r);
      // Lần chạy lại bị huỷ thì lần đỏ đầu vẫn chưa có lời giải.
      if (r.attempt === 1 || g === "cancelled") rerun.add(r.id);
    }
    if (!green) open = true;
    if (streak.length) red.push({ job, last: streak[0], culprit: streak.at(-1), unsure: unsure || !green });
  }
  red.sort((a, b) => a.culprit.createdAt.localeCompare(b.culprit.createdAt));
  const status = waiting ? "waiting" : rerun.size ? "rerun" : red.length ? "red" : "green";
  return { status, red, rerun: [...rerun], flaky: [...flaky.values()], open };
}

/**
 * CI của PR có chứng minh PR sửa được `main` không: lượt đó tạo sau commit gây hỏng (GitHub chạy CI của PR trên bản đã
 * ghép với `main`), và mọi job đang đỏ đều chạy xanh trong đó. Giờ tạo, không phải giờ chạy lại: chạy lại dùng bản ghép cũ.
 */
export function provesFix(prRun, state) {
  if (!prRun || !state.red.length) return false;
  return state.red.every((r) => prRun.groups[r.job] === "success" && prRun.createdAt > (r.unsure ? r.last : r.culprit).createdAt);
}

/** File mà CI bỏ qua job code: giống bộ lọc `code` và `studio_docs` của ci.yml. */
export function docsOnly(files) {
  return files.length > 0 && files.every((f) => (f.startsWith("docs/") || f.endsWith(".md")) && f !== "docs/security/risk-catalog.md");
}

/** Đọc GitHub. `gh(args)` trả stdout. Lượt đã xong được nhớ lại, nên hỏi lại nhiều lần không tốn thêm. */
export function mainReader(gh, repo) {
  const known = new Map();
  const jobsOf = (id) => groupJobs(JSON.parse(gh(["api", `repos/${repo}/actions/runs/${id}/jobs?per_page=100`])).jobs);
  const testsOf = (id, attempt) => {
    try {
      return failedTests(gh(["run", "view", String(id), "--attempt", String(attempt), "--log-failed"]));
    } catch {
      return []; // log đã bị GitHub xoá hay chưa có: không kết luận là chập chờn
    }
  };
  const full = (r) => {
    const key = `${r.id}/${r.run_attempt}`;
    if (known.has(key)) return known.get(key);
    const done = r.status === "completed";
    const run = { id: r.id, sha: r.head_sha, title: r.display_title, url: r.html_url, createdAt: r.created_at, attempt: r.run_attempt, done, groups: jobsOf(r.id) };
    if (done && r.run_attempt > 1 && Object.values(run.groups).includes("failure")) run.tests = [testsOf(r.id, 1), testsOf(r.id, r.run_attempt)];
    if (done) known.set(key, run);
    return run;
  };
  return {
    /** Trạng thái của `main` lúc này. */
    state() {
      const list = JSON.parse(gh(["api", `repos/${repo}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=${MAX_RUNS}`])).workflow_runs;
      const runs = [];
      let s = judge(runs);
      for (const r of list) {
        runs.push(full(r));
        s = judge(runs);
        if (!s.open) break;
      }
      return s;
    },
    /** Lượt CI của `main` cho một commit; null khi GitHub chưa tạo. */
    runOf(sha) {
      const r = JSON.parse(gh(["api", `repos/${repo}/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}`])).workflow_runs[0];
      return r ? full(r) : null;
    },
    /** Một lượt CI theo mã (lượt của PR). */
    run: (id) => full(JSON.parse(gh(["api", `repos/${repo}/actions/runs/${id}`]))),
    /** Chạy lại các job hỏng. Chat khác vừa chạy lại thì GitHub từ chối: lần đọc sau sẽ thấy. */
    rerun(id) {
      try {
        gh(["run", "rerun", String(id), "--failed"]);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Đọc `main` tới khi có kết luận (`green` / `red`), chạy lại lần đỏ đầu; quá `limit` ms thì trả trạng thái đang có.
 * `act: false` (--dry-run): chỉ đọc một lần. Lỗi mạng: thử lại, 5 lần liền thì ném ra.
 */
export function settle(reader, { limit, act = true, step = 30_000, sleep = sleepSync, now = Date.now, log = () => {} }) {
  const end = now() + limit;
  const asked = new Set();
  let errors = 0;
  for (;;) {
    let s = null;
    try {
      s = reader.state();
      errors = 0;
    } catch (e) {
      if (++errors >= 5) throw e;
    }
    if (s) {
      if (!act || s.status === "green" || s.status === "red" || now() >= end) return s;
      for (const id of s.status === "rerun" ? s.rerun : []) {
        if (asked.has(id)) continue;
        asked.add(id);
        log(`CI của main đỏ lần đầu, chạy lại phần hỏng: lượt ${id}${reader.rerun(id) ? "" : " (GitHub chưa nhận, có thể chat khác vừa chạy lại)"}`);
      }
    }
    sleep(step);
  }
}

/** `gh` ở một thư mục. */
export function ghIn(cwd) {
  return (args) => execFileSync("gh", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}
