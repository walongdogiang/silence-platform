// `main` có đang hỏng không, commit nào làm hỏng (T-352). Dùng bởi scripts/pr-merge.mjs; docs/ci.md → **`main` đỏ**.
// - Xét từng job (`studio`, `core-tests`…; các máy của một job gộp làm một): job bị bỏ qua không nói gì về `main`, nên một
//   PR chỉ đổi ghi chú không che được lần đỏ trước đó. Job `changes` hỏng thì các job sau bị bỏ qua oan: xét riêng ở `resultOf`.
// - Job bị huỷ tính như đỏ: GitHub ghi job quá `timeout-minutes` là `cancelled`.
// - Đỏ một lần chưa phải là hỏng: chạy lại. Đếm số lần job đó thật sự chạy mà hỏng, không đếm số lần chạy của cả lượt.
//   Hai lần hỏng ở hai test khác nhau là test chập chờn.
import { execFileSync } from "node:child_process";

/** Số lượt CI của `main` xem lại tối đa. */
const MAX_RUNS = 40;
/** Job chọn xem job nào chạy: xanh thì chưa có test nào chạy. */
const PICKER = "changes";
/** Job chỉ gom kết quả của các job khác. */
const SUMMARY = "ci-ok";

/** `changes` đã xanh: các job sau được chọn đúng, `skipped` của chúng là thật. */
const started = (run) => run.groups[PICKER] === "success";

/**
 * Kết quả của một job trong một lượt. Lượt chưa qua được `changes` không nói gì về các job sau; riêng dòng `changes` nói thay:
 * - `success`: CI đã khởi động và có job test chạy (đạt hay không do dòng của job đó nói);
 * - `skipped`: chỉ có ghi chú, không có gì để kiểm (lượt đang chạy: chưa biết);
 * - còn lại: CI không khởi động được, commit chưa được kiểm.
 */
function resultOf(run, job) {
  if (job !== PICKER) return started(run) ? run.groups[job] : "skipped";
  if (!started(run)) return run.groups[PICKER] ?? (run.done ? "failure" : "pending");
  return run.done && Object.entries(run.groups).some(([j, g]) => j !== PICKER && g !== "skipped") ? "success" : "skipped";
}

/** Tên job bỏ phần trong ngoặc: `core-tests (vitest, 1/3)` → `core-tests`. */
const baseName = (name) => name.replace(/\s*\(.*$/s, "").trim();

/** Kết quả của từng job, các máy gộp lại: failure > cancelled > pending > success > skipped. */
export function groupJobs(jobs) {
  const rank = ["skipped", "success", "pending", "cancelled", "failure"];
  const out = {};
  for (const j of jobs) {
    const name = baseName(j.name);
    if (name === SUMMARY) continue;
    const c = j.status !== "completed" ? "pending" : ["success", "skipped", "cancelled"].includes(j.conclusion) ? j.conclusion : j.conclusion === "neutral" ? "success" : "failure";
    if (!(name in out) || rank.indexOf(c) > rank.indexOf(out[name])) out[name] = c;
  }
  return out;
}

/** Bỏ mã màu; `gh` in ký tự ESC thành chữ `^[`. */
const plain = (s) => s.replace(/(?:\u001b|\^\[)\[[0-9;]*m/g, "");

/** Lượt này có thật sự kiểm code và đạt không: có job test chạy, không job nào khác xanh hay bỏ qua. */
export const tested = (run) => run.done && resultOf(run, PICKER) === "success" && Object.values(run.groups).every((g) => g === "success" || g === "skipped");

/** CI không khởi động được, hoặc job bị huỷ hay quá giờ, chừng này lần thì thôi chạy lại. */
const MAX_TRIES = 3;
/** Kết quả của một job ở từng lần chạy của lượt, cũ → mới, bỏ những lần nó không chạy. */
const triesOf = (run, job) => (run.past ?? [{ groups: run.groups }]).map((p) => ({ ...p, g: resultOf({ groups: p.groups, done: true }, job) })).filter((p) => p.g !== undefined && p.g !== "skipped");

/**
 * Lần đỏ của job trong một lượt đã rõ chưa: `again` (chạy lại) · `flaky` · `broken` (hỏng hai lần) · `stuck` (hết lần thử mà
 * chưa hỏng đủ hai lần: treo, bị huỷ, hoặc CI không khởi động được — thường không phải lỗi của commit).
 */
function redness(run, job) {
  const tries = triesOf(run, job);
  if (job === PICKER) return tries.filter((t) => t.g !== "success").length >= MAX_TRIES ? "stuck" : "again";
  const [a, b] = tries.filter((t) => t.g === "failure").slice(-2).map((t) => t.tests?.[job] ?? []);
  // Không biết tên test thì không kết luận là chập chờn.
  if (b) return a.length && b.length && !a.some((t) => b.includes(t)) ? "flaky" : "broken";
  return tries.filter((t) => t.g !== "success").length >= MAX_TRIES ? "stuck" : "again";
}

/** CI của lượt này không khởi động được: `again` = còn đáng chạy lại, `stuck` = hết lần thử. Khởi động được thì null. */
export const neverStarted = (run) => (run.done && !started(run) ? redness(run, PICKER) : null);

/** Tên các test hỏng của từng job trong log của `gh run view --log-failed` (vitest, Playwright, cargo): { job: [tên] }. */
export function failedTests(log) {
  const out = {};
  for (const raw of String(log).split(/\r?\n/)) {
    const line = plain(raw).replace(/^.*?\d{4}-\d\d-\d\dT[\d:.]+Z /, "");
    const m =
      /^\s*FAIL\s+(\S.+?)\s*$/.exec(line) ?? // cả file không nạp được: `FAIL  a.test.ts [ a.test.ts ]`
      /(Unhandled (?:Errors?|Rejection))/.exec(line) ??
      /^\s*\d+\) (\[[^\]]+\] › .+?)\s*─*\s*$/.exec(line) ??
      /^test (\S+) \.\.\. FAILED/.exec(line);
    if (!m) continue;
    const names = (out[baseName(raw.split("\t")[0])] ??= []);
    if (!names.includes(m[1])) names.push(m[1]);
  }
  return out;
}

/**
 * Kết luận từ các lượt CI của `main`, mới → cũ. Lượt: { id, sha, title, url, createdAt, attempt, done, groups, past? };
 * `past` = từng lần chạy, cũ → mới, { groups, tests: { job: [test hỏng] } }; chỉ có khi đã chạy lại mà vẫn đỏ.
 * Trả { status, red, rerun, flaky, open }:
 * - `green` · `waiting` (đang chạy lại; lượt nằm trước lần đỏ chưa xong nên chưa biết commit nào; hoặc chưa thấy test nào chạy) ·
 *   `rerun` (đỏ mới một lần: chạy lại các lượt `rerun`) · `red` (hỏng thật).
 * - `red`: [{ job, last, culprit, unsure }]; `culprit` = lượt đỏ cũ nhất sau lần xanh cuối. `unsure`: không thấy lần xanh nào,
 *   hoặc chưa lượt nào hỏng đủ hai lần (`stuck`). Commit gây hỏng sớm nhất đứng đầu.
 * - `open`: có job chưa gặp kết quả chắc chắn, đọc thêm lượt cũ hơn thì có thể biết.
 */
export function judge(runs) {
  const names = [PICKER, ...Object.keys(runs.find((r) => r.done && started(r))?.groups ?? {}).filter((job) => job !== PICKER)];
  const red = [];
  const rerun = new Set();
  const flaky = new Map();
  let waiting = false;
  let open = false;
  let evidence = false; // CI đã từng chạy test, hoặc đã từng không khởi động được
  for (const job of names) {
    const streak = [];
    let green = false;
    let stuck = false;
    for (const r of runs) {
      const g = resultOf(r, job);
      if (!r.done) {
        // Lượt mới chưa xong thì chưa nói gì. Lượt chạy lại từng đỏ; lượt nằm trước một lần đỏ có thể chính nó đã hỏng.
        if ((r.attempt > 1 && g !== "success" && g !== "skipped") || streak.length) waiting = true;
        continue;
      }
      if (g === undefined || g === "skipped") continue;
      if (job === PICKER) evidence = true;
      if (g === "success") {
        green = true;
        break;
      }
      const how = redness(r, job);
      if (how === "flaky") {
        flaky.set(r.id, r);
        green = true;
        break;
      }
      streak.push(r);
      if (how === "again") rerun.add(r.id);
      stuck ||= how === "stuck";
    }
    if (!green) open = true;
    if (streak.length) red.push({ job, last: streak[0], culprit: streak.at(-1), unsure: !green || stuck });
  }
  red.sort((a, b) => a.culprit.createdAt.localeCompare(b.culprit.createdAt));
  const status = waiting || !evidence ? "waiting" : rerun.size ? "rerun" : red.length ? "red" : "green";
  return { status, red, rerun: [...rerun], attempts: Object.fromEntries(runs.map((r) => [r.id, r.attempt])), flaky: [...flaky.values()], open };
}

/**
 * CI của PR có chứng minh PR sửa được `main` không: lượt đó tạo sau commit gây hỏng (GitHub chạy CI của PR trên bản đã
 * ghép với `main`), và mọi job đang đỏ đều chạy xanh trong đó. Giờ tạo, không phải giờ chạy lại: chạy lại dùng bản ghép cũ.
 */
export function provesFix(prRun, state) {
  if (!prRun || !state.red.length) return false;
  return state.red.every((r) => resultOf(prRun, r.job) === "success" && prRun.createdAt > (r.unsure ? r.last : r.culprit).createdAt);
}

/** File mà CI bỏ qua job code: giống bộ lọc `code` và `studio_docs` của ci.yml. */
export function docsOnly(files) {
  return files.length > 0 && files.every((f) => (f.startsWith("docs/") || f.endsWith(".md")) && f !== "docs/security/risk-catalog.md");
}

/** Đọc GitHub. `gh(args)` trả stdout. Lượt đã xong được nhớ lại, nên hỏi lại nhiều lần không tốn thêm. */
export function mainReader(gh, repo) {
  const known = new Map();
  const jobsOf = (id, attempt) => groupJobs(JSON.parse(gh(["api", `repos/${repo}/actions/runs/${id}/${attempt ? `attempts/${attempt}/` : ""}jobs?per_page=100`])).jobs);
  // Không đọc được log thì ném lỗi cho `settle` thử lại: coi ngay là không có tên test thì sẽ gỡ nhầm một commit tốt. Ba lần
  // liền vẫn không được là log không có thật (vd máy CI mất): không kết luận chập chờn.
  const misses = new Map();
  const testsOf = (id, attempt) => {
    const key = `${id}/${attempt}`;
    try {
      return failedTests(gh(["run", "view", String(id), "--attempt", String(attempt), "--log-failed"]));
    } catch (e) {
      misses.set(key, (misses.get(key) ?? 0) + 1);
      if (misses.get(key) >= 3) return {};
      throw e;
    }
  };
  const full = (r) => {
    const key = `${r.id}/${r.run_attempt}`;
    if (known.has(key)) return known.get(key);
    const done = r.status === "completed";
    const run = { id: r.id, sha: r.head_sha, title: r.display_title, url: r.html_url, createdAt: r.created_at, attempt: r.run_attempt, done, groups: jobsOf(r.id) };
    if (done && r.run_attempt > 1 && (!started(run) || Object.values(run.groups).some((g) => g !== "success" && g !== "skipped")))
      run.past = Array.from({ length: r.run_attempt }, (_, i) => i + 1).map((n) => {
        const groups = n === r.run_attempt ? run.groups : jobsOf(r.id, n);
        return { groups, tests: started({ groups }) && Object.values(groups).includes("failure") ? testsOf(r.id, n) : {} };
      });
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
    /** Chạy lại các job hỏng, không được thì cả lượt (lượt không có job nào); false khi GitHub từ chối cả hai. */
    rerun(id) {
      for (const only of [["--failed"], []]) {
        try {
          gh(["run", "rerun", String(id), ...only]);
          return true;
        } catch {
          // đang chạy lại rồi, mất mạng, hoặc không có job hỏng nào
        }
      }
      return false;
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
        const key = `${id}/${s.attempts[id]}`;
        // GitHub từ chối (mạng, hoặc chat khác vừa chạy lại) thì vòng sau thử lại, nếu lúc đó vẫn cần.
        if (asked.has(key) || !reader.rerun(id)) continue;
        asked.add(key);
        log(`CI của main đỏ, chạy lại phần hỏng: lượt ${id}`);
      }
    }
    sleep(step);
  }
}

/** `gh` ở một thư mục. */
export function ghIn(cwd) {
  return (args) => execFileSync("gh", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}
