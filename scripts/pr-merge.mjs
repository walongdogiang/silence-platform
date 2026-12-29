#!/usr/bin/env node
// Cổng merge PR cho agent: chỉ squash merge khi PR đạt chính sách trong .claude/git-policy.json (đọc từ origin/main).
// Chạy: node scripts/pr-merge.mjs <số-PR> [--wait] [--dry-run] [--user-approved] [--session <id>]
//   --wait           chạy nền tới cùng: AI soát (PR lớn hoặc đụng `reviewPaths`), chờ CI, chờ `main` hết đỏ, merge, rồi chờ CI của `main`.
//                    Dừng ngay khi CI đỏ, xung đột, AI thấy lỗi nặng, cần hỏi user.
//   --session        mã phiên đang merge; ghi vào sự kiện `merged` của sổ chung (ADR 0006) và vào việc gỡ PR được giao.
//   --dry-run        kiểm tra (kể cả AI soát), không merge, không chạy lại CI.
//   --user-approved  chỉ dùng khi user đã nói rõ trong chat là duyệt. Chỉ bỏ qua file rủi ro cao, và mục AI soát xếp vào "cần
//                    user" nếu mục đó đã được in ra cho đúng commit này từ lần chạy trước. KHÔNG bỏ qua AI soát, CI xanh,
//                    `main` đỏ, xung đột, draft, base khác main.
// Exit: 0 = đã merge (hoặc dry-run đạt) · 1 = chưa sẵn sàng/lỗi · 2 = cần hỏi user · 3 = AI soát thấy lỗi nặng: sửa hoặc trả lời
//   (scripts/pr-review.mjs reply) rồi chạy lại · 4 = `main` hỏng, chat này nhận việc gỡ (dòng in ra nói PR này đã merge chưa) ·
//   5 = đã merge nhưng `main` chưa xanh hoặc chưa kiểm xong. Cách xử lý từng mã: skill task-git → Merge.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordEvent } from "./todo-claims.mjs";
import { taskIdIn } from "./todo-events.mjs";
import { cleanWorktrees, describe } from "./worktree-clean.mjs";
import { docsOnly, ghIn, mainReader, neverStarted, provesFix, settle, sleepSync, tested } from "./main-state.mjs";
import { describeRound, exhausted, gateFile, openFindings, review, roundsOf, verdict } from "./pr-review.mjs";
import { update } from "./todo-store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Check ngoài `ci-ok` chưa đạt (vd `docs-check`, workflow riêng nên `ci-ok` không gồm): red = đỏ hoặc bị huỷ,
 * pending = đang chạy. Cùng một check chạy lại thì chỉ xét lần mới nhất.
 */
export function otherChecks(pr) {
  const latest = new Map();
  for (const c of pr.statusCheckRollup ?? []) {
    const name = c.name ?? c.context;
    if (name === "ci-ok") continue;
    const key = `${c.workflowName ?? ""}/${name}`;
    const prev = latest.get(key);
    if (!prev || (c.startedAt ?? "") >= (prev.startedAt ?? "")) latest.set(key, { name, startedAt: c.startedAt, result: c.conclusion || c.state || "" });
  }
  const red = [];
  const pending = [];
  for (const { name, result } of latest.values()) {
    if (["SUCCESS", "SKIPPED", "NEUTRAL"].includes(result)) continue;
    (["", "PENDING", "EXPECTED"].includes(result) ? pending : red).push(name);
  }
  return { red, pending };
}

/**
 * Đánh giá PR theo chính sách. Trả { blockers, needsUser, toReview }, đều là danh sách lời.
 * blockers: không merge được dù user duyệt (CI, xung đột…). needsUser: phải hỏi user. toReview: vì sao phải có AI soát
 * (vượt ngưỡng cỡ, hoặc đụng `reviewPaths`: PR nhỏ ở vùng này từng lọt vì chỉ xét cỡ).
 * `revert`: PR gỡ đúng commit đang làm hỏng `main`: không cần soát, chỉ vùng bảo mật mới phải hỏi (user chọn 2026-12-26).
 */
export function evaluate(pr, policy, { revert = false } = {}) {
  const blockers = [];
  const needsUser = [];
  const toReview = [];
  if (pr.state !== "OPEN") blockers.push(`PR không ở trạng thái OPEN (${pr.state})`);
  if (pr.isDraft) blockers.push("PR đang là draft");
  if (pr.baseRefName !== "main") blockers.push(`base là ${pr.baseRefName}, không phải main`);
  if (pr.headRefName === "main") blockers.push("nhánh nguồn là main");
  if (pr.mergeable === "CONFLICTING") blockers.push("PR có xung đột merge");

  const ci = (pr.statusCheckRollup ?? []).find((c) => (c.name ?? c.context) === "ci-ok");
  if (!ci) blockers.push("chưa thấy check ci-ok");
  else if ((ci.conclusion ?? ci.state) !== "SUCCESS") blockers.push(`ci-ok chưa xanh (${ci.status ?? ""} ${ci.conclusion ?? ci.state ?? ""})`.trim());
  const { red, pending } = otherChecks(pr);
  if (red.length) blockers.push(`check đỏ: ${red.join(", ")}`);
  if (pending.length) blockers.push(`check đang chạy: ${pending.join(", ")}`);

  const files = pr.files ?? [];
  const lines = (pr.additions ?? 0) + (pr.deletions ?? 0);
  const count = pr.changedFiles ?? files.length;
  if (!revert && count > policy.maxFilesAutoMerge) toReview.push(`${count} file > ${policy.maxFilesAutoMerge}`);
  if (!revert && lines > policy.maxLinesAutoMerge) toReview.push(`${lines} dòng > ${policy.maxLinesAutoMerge}`);
  if (!revert) {
    const hits = files.map((f) => f.path).filter((f) => !/\.test\.[a-z]+$/.test(f) && (policy.reviewPaths ?? []).some((p) => f.startsWith(p)));
    if (hits.length) toReview.push(`đụng vùng nhạy cảm: ${hits[0]}${hits.length > 1 ? ` và ${hits.length - 1} file khác` : ""}`);
  }
  const risky = revert ? (policy.securityPaths ?? policy.highRiskPaths) : policy.highRiskPaths;
  for (const f of files) {
    const hit = risky.find((p) => f.path.startsWith(p) || f.path.endsWith(`/${p}`) || f.path === p);
    if (hit) needsUser.push(`file rủi ro cao: ${f.path} (khớp ${hit})`);
  }
  return { blockers, needsUser, toReview };
}

/** Giới hạn chờ và nhịp hỏi GitHub của --wait. */
const WAIT_LIMIT_MS = 30 * 60_000;
const WAIT_STEP_MS = 20_000;

/**
 * --wait có nên chờ tiếp không. Chỉ chờ thứ tự đổi được: CI chưa xong, GitHub chưa tính xong xung đột.
 * PR xung đột thì GitHub không chạy CI, nên phải dừng ngay chứ không chờ ci-ok.
 */
export function shouldWait(pr) {
  if (pr.state !== "OPEN" || pr.isDraft || pr.baseRefName !== "main" || pr.mergeable === "CONFLICTING") return false;
  const ci = (pr.statusCheckRollup ?? []).find((c) => (c.name ?? c.context) === "ci-ok");
  const ciDone = Boolean(ci && (ci.conclusion || (ci.state && ci.state !== "PENDING" && ci.state !== "EXPECTED")));
  const { red, pending } = otherChecks(pr);
  if (red.length) return false;
  if (!ciDone) return true;
  return (ci.conclusion || ci.state) === "SUCCESS" && (pending.length > 0 || pr.mergeable === "UNKNOWN");
}

/**
 * Đọc PR tới khi hết lý do chờ hoặc quá hạn; trả bản đọc cuối. Lỗi mạng: thử lại, 5 lần liền thì ném ra.
 * read/sleep/now thay được để test.
 */
export function waitForPr(read, { stop = () => false, sleep = sleepSync, now = Date.now } = {}) {
  const end = now() + WAIT_LIMIT_MS;
  let errors = 0;
  for (;;) {
    let pr = null;
    try {
      pr = read();
      errors = 0;
    } catch (e) {
      if (++errors >= 5) throw e;
    }
    if (pr && (stop(pr) || !shouldWait(pr) || now() >= end)) return pr;
    sleep(WAIT_STEP_MS);
  }
}

/** Các script của cổng: phải giống bản trên `main`, để worktree cũ không merge theo luật cũ. */
const GATE = ["scripts/pr-merge.mjs", "scripts/pr-review.mjs", "scripts/main-state.mjs"];
/** Chờ `main` hết đỏ trước khi merge, và chờ CI của `main` sau khi merge. */
const MAIN_LIMIT_MS = 60 * 60_000;
/** Chat nhận việc gỡ mà quá chừng này `main` vẫn đỏ thì chat khác được nhận. */
const REVERT_HOLD_MS = 2 * 3_600_000;

/**
 * Giao việc gỡ commit `sha` cho đúng một chat. Trả { mine, by }. Chat đã nhận gọi lại vẫn là của nó.
 */
export function assignRevert(file, sha, session, now = Date.now()) {
  return update(file, (book) => {
    book.reverts ??= {};
    for (const [k, v] of Object.entries(book.reverts)) if (now - v.at > 30 * 86_400_000) delete book.reverts[k];
    const held = book.reverts[sha];
    if (held && held.session !== session && now - held.at < REVERT_HOLD_MS) return { mine: false, by: held.session };
    if (held?.session !== session) book.reverts[sha] = { session, at: now };
    return { mine: true, by: session };
  });
}

/** Mã lượt `ci` của PR, lấy từ link của check `ci-ok`. */
export function ciRunId(pr) {
  const ci = (pr.statusCheckRollup ?? []).find((c) => (c.name ?? c.context) === "ci-ok");
  return ci?.detailsUrl?.match(/\/runs\/(\d+)/)?.[1] ?? null;
}

/** Commit mà nhánh `revert/<sha>` nói là gỡ. */
export const revertTarget = (branch) => /^revert\/([0-9a-f]{7,40})$/.exec(branch ?? "")?.[1] ?? null;

/**
 * PR có đúng là phần ngược của commit `target` không. Trừ `todo/` và codemap: hai chỗ đó giữ theo `main` khi gỡ, vì hầu như
 * PR nào cũng sửa chúng. `git(args, input?)` trả stdout.
 */
export function isExactRevert(git, target, base, head) {
  const paths = ["--", ".", ":(exclude)todo", ":(exclude)docs/codemap.md"];
  const id = (from, to) => git(["patch-id", "--verbatim"], git(["diff", "--no-ext-diff", "--binary", from, to, ...paths])).split(" ")[0].trim();
  const want = id(target, `${target}^`);
  return want !== "" && want === id(base, head);
}

const git = (args, input) => execFileSync("git", args, { cwd: root, encoding: "utf8", input, maxBuffer: 256 * 1024 * 1024, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
/** Thế giới bên ngoài của lệnh này; test thay bằng bản giả. */
const world = () => ({ gh: ghIn(root), git, file: gateFile(root), review, sleep: sleepSync, now: Date.now, record: recordEvent, clean: cleanWorktrees });
const list = (items) => items.map((i) => `\n- ${i}`).join("");
const PR_FIELDS = "number,state,isDraft,baseRefName,headRefName,headRefOid,mergeable,statusCheckRollup,changedFiles,additions,deletions,title";

/** Dừng với mã thoát và lời; `main()` in ra. */
class Stop extends Error {
  constructor(code, text) {
    super(text);
    this.code = code;
  }
}

/** Lời cho chat nhận việc gỡ, hoặc null khi chat khác đang gỡ. `merged`: PR này đã merge chưa. */
function revertOrder(state, { file, session, num, merged }) {
  const { job, culprit, unsure } = state.red[0];
  const { mine } = assignRevert(file, culprit.sha, session);
  if (!mine) return null;
  return [
    `MAIN HỎNG (job ${job}), chạy lại vẫn đỏ. PR #${num} ${merged ? "ĐÃ merge" : "CHƯA merge"}.`,
    `Commit gây hỏng${unsure ? " (chưa chắc, tự kiểm trước khi gỡ)" : ""}: ${culprit.sha.slice(0, 10)} ${culprit.title} · ${culprit.url}`,
    "Chat này nhận việc gỡ: skill task-git → Gỡ PR làm hỏng main.",
  ].join("\n");
}

/** Chờ `main` cho phép merge PR code. PR chứng minh sửa được lỗi thì qua ngay. */
function mainGate(pr, reader, o) {
  const { sleep, now } = o.w;
  const end = now() + (o.wait ? MAIN_LIMIT_MS : 0);
  const id = ciRunId(pr);
  for (;;) {
    const first = settle(reader, { limit: 0, act: false, step: 10_000, sleep, now });
    if (first.red.length && id && provesFix(reader.run(id), first)) {
      console.log(`main đang đỏ (${first.red.map((r) => r.job).join(", ")}); CI của PR này chạy xanh đúng phần đó trên bản đã ghép với main nên được merge.`);
      return;
    }
    const s = first.status === "green" ? first : settle(reader, { limit: Math.max(0, end - now()), act: o.wait && !o.dryRun, log: console.log, sleep, now });
    for (const f of s.flaky) console.log(`⚠️ Test chập chờn trên main (hai lần chạy hỏng hai test khác nhau): ${f.past.flatMap((p) => Object.values(p.tests).flat()).join(" · ")} · ${f.url}`);
    if (s.status === "green") return;
    if (s.status !== "red" || !o.wait || o.dryRun)
      throw new Stop(1, `CHƯA MERGE ĐƯỢC: main đang đỏ hoặc đang chạy lại (${s.red.map((r) => `${r.job}: ${r.culprit.title} ${r.culprit.url}`).join("; ") || "chưa có kết luận"}). Chạy lại với --wait để chờ.`);
    const order = revertOrder(s, { ...o, merged: false });
    if (order) throw new Stop(4, order);
    if (now() >= end) throw new Stop(1, "CHƯA MERGE ĐƯỢC: main vẫn hỏng, chat khác đang gỡ. Chạy lại sau.");
    sleep(60_000);
  }
}

const STOP_PATCHING =
  "HAI VÒNG SOÁT VẪN CÒN LỖI NẶNG: dừng vá. Tìm nguyên nhân chung, thiết kế lại (thường là bỏ bớt phần gây lỗi), rồi hỏi user. User chọn xong thì ghi: node scripts/pr-review.mjs decide <số PR> --file <file>, sửa, push, chạy lại. Mọi lỗi nặng của vòng cuối đều báo nhầm thì trả lời bằng reply, không đổi code: được soát lại một lần.";

/** AI soát PR ở commit cuối; dừng khi có lỗi nặng, hết số vòng vá, hoặc cần user. `seen`: commit mà user đã được xem kết quả soát. */
async function reviewGate(pr, reasons, { file, num, seen, w }) {
  const sha = pr.headRefOid;
  if (exhausted(roundsOf(file, num), sha) && verdict(roundsOf(file, num), sha).state === "none") throw new Stop(2, STOP_PATCHING);
  if (verdict(roundsOf(file, num), sha).state === "none") {
    console.log(`PR cần soát (${reasons.join(", ")}): AI độc lập đang soát commit ${sha.slice(0, 8)}…`);
    const r = await w.review({ root, file, pr: num, sha });
    if (!r.ok) throw new Stop(1, `CHƯA MERGE ĐƯỢC: AI chưa soát được (${r.why}). Chạy lại sau.`);
  }
  const v = verdict(roundsOf(file, num), sha);
  console.log(describeRound(v.round).join("\n"));
  if (v.state === "fix") throw new Stop(3, "AI SOÁT THẤY LỖI NẶNG: kiểm từng lỗi, sửa rồi push, hoặc trả lời lỗi báo nhầm (scripts/pr-review.mjs reply), rồi chạy lại.");
  if (v.state === "ask" && seen !== sha) throw new Stop(2, `CẦN HỎI USER trước khi merge (AI soát nêu):${list(v.items)}${exhausted(roundsOf(file, num), sha) ? `\n${STOP_PATCHING}` : ""}`);
}

/** Sau khi merge: chờ CI của `main` cho đúng commit này. Trả mã thoát. */
function watchMain(sha, reader, o) {
  const { sleep, now } = o.w;
  const end = now() + MAIN_LIMIT_MS;
  console.log("Đang chờ CI của main cho commit vừa merge…");
  let errors = 0;
  let stuck = false;
  for (;;) {
    try {
      const run = reader.runOf(sha);
      errors = 0;
      if (run?.done) {
        if (tested(run)) {
          console.log("CI của main xanh.");
          return 0;
        }
        // Commit mới hơn có thể đã xanh, nhưng phần chỉ commit này đụng (vd sandbox) thì chưa ai kiểm: chạy lại đúng lượt này.
        const off = neverStarted(run);
        stuck = off === "stuck";
        if (off !== "again") break;
        reader.rerun(run.id);
      }
    } catch (e) {
      if (++errors >= 5) throw e;
    }
    if (now() >= end) {
      console.error("ĐÃ MERGE, nhưng CI của main chưa xong sau thời gian chờ.");
      return 5;
    }
    sleep(30_000);
  }
  const s = settle(reader, { limit: MAIN_LIMIT_MS, log: console.log, sleep, now });
  if (s.status === "green" && stuck) {
    console.error("ĐÃ MERGE. main xanh ở commit mới hơn, nhưng CI của commit này không khởi động được nên phần chỉ nó đụng tới chưa ai kiểm: chạy lại lượt CI đó khi GitHub ổn.");
    return 5;
  }
  if (s.status === "green") {
    // Lượt của commit này không bị bỏ qua (`judge`), nên xanh nghĩa là nó, hoặc một commit mới hơn có chứa nó, đã đạt.
    console.log("CI của main chưa đạt ở lần đầu nhưng giờ đã xanh (chạy lại, hoặc commit mới hơn đạt): không gỡ.");
    return 0;
  }
  const order = s.status === "red" ? revertOrder(s, { ...o, merged: true }) : null;
  if (order) {
    console.error(order);
    return 4;
  }
  console.error(s.status === "red" ? "ĐÃ MERGE. main đang hỏng, chat khác đã nhận việc gỡ." : "ĐÃ MERGE, nhưng CI của main chưa có kết luận sau thời gian chờ.");
  return 5;
}

/**
 * Mọi file của PR, kể cả tên cũ của file đổi tên. `gh pr view --json files` chỉ trả 100 file đầu, nên file rủi ro cao ở cuối
 * danh sách sẽ lọt. Không đọc đủ → không merge.
 */
export function allFiles(gh, repo, num, expected) {
  const rows = gh(["api", "--paginate", `repos/${repo}/pulls/${num}/files?per_page=100`, "--jq", ".[] | [.filename, .previous_filename] | @json"]).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  if (rows.length !== expected) throw new Stop(1, `CHƯA MERGE ĐƯỢC: chỉ đọc được ${rows.length}/${expected} file của PR. Chạy lại; vẫn vậy thì chia PR.`);
  return [...new Set(rows.flat().filter(Boolean))].map((f) => ({ path: f }));
}

/** Chính sách và script của cổng lấy theo `origin/main`: PR không tự nới được cổng, worktree cũ không dùng luật cũ. */
function loadPolicy(pr, git) {
  git(["fetch", "--quiet", "origin", "main"]);
  const stale = git(["diff", "--name-only", "origin/main", "--", ...GATE]).split(/\r?\n/).filter(Boolean);
  const own = new Set((pr.files ?? []).map((f) => f.path));
  if (stale.some((f) => !own.has(f))) throw new Stop(1, `Script merge ở thư mục này khác bản trên main (${stale.join(", ")}): chạy git merge origin/main, hoặc chạy lệnh này từ một worktree mới.`);
  return JSON.parse(git(["show", "origin/main:.claude/git-policy.json"]));
}

/** PR này gỡ đúng commit đang làm hỏng `main`? */
function revertsCulprit(pr, reader, { git, sleep, now }) {
  const target = revertTarget(pr.headRefName);
  if (!target) return false;
  const culprit = settle(reader, { limit: 0, act: false, step: 10_000, sleep, now }).red.find((r) => !r.unsure && r.culprit.sha.startsWith(target))?.culprit.sha;
  if (!culprit) return false;
  git(["fetch", "--quiet", "origin", `pull/${pr.number}/head`]);
  return isExactRevert(git, culprit, git(["merge-base", "origin/main", pr.headRefOid]).trim(), pr.headRefOid);
}

/** Chạy lệnh; trả mã thoát hoặc ném `Stop`. */
export async function run(argv, w = world()) {
  const { gh, git, file } = w;
  const num = argv.find((a) => /^\d+$/.test(a));
  const dryRun = argv.includes("--dry-run");
  const userApproved = argv.includes("--user-approved");
  const wait = argv.includes("--wait");
  const at = argv.indexOf("--session");
  const session = (at >= 0 ? argv[at + 1] : null) ?? process.env.CLAUDE_CODE_SESSION_ID ?? null;
  if (!num) throw new Stop(1, "Dùng: node scripts/pr-merge.mjs <số-PR> [--wait] [--dry-run] [--user-approved] [--session <id>]");
  const repo = JSON.parse(gh(["repo", "view", "--json", "nameWithOwner"])).nameWithOwner;
  const reader = mainReader(gh, repo);
  const filesAt = new Map();
  const read = () => {
    const p = JSON.parse(gh(["pr", "view", num, "--json", PR_FIELDS]));
    if (!filesAt.has(p.headRefOid)) filesAt.set(p.headRefOid, allFiles(gh, repo, num, p.changedFiles));
    return { ...p, files: filesAt.get(p.headRefOid) };
  };

  let pr = read();
  const policy = loadPolicy(pr, git);
  console.log(`PR #${pr.number}: ${pr.title}`);
  // User chỉ duyệt được điều đã được in ra: kết quả soát có trong sổ trước khi lệnh này chạy.
  const seen = userApproved && verdict(roundsOf(file, num), pr.headRefOid).state === "ask" ? pr.headRefOid : null;
  const o = { w, wait, dryRun, file, session: session ?? "?", num, seen };
  const notReady = (blockers) => new Stop(1, `CHƯA MERGE ĐƯỢC:${list(blockers)}`);
  for (;;) {
    const head = pr.headRefOid;
    const revert = revertsCulprit(pr, reader, w);
    const ev = evaluate(pr, policy, { revert });
    if (ev.blockers.length && !shouldWait(pr)) throw notReady(ev.blockers);
    // Cần user hay AI soát thì làm trước, không bắt chờ hết CI.
    if (ev.needsUser.length && !userApproved) throw new Stop(2, `CẦN HỎI USER trước khi merge:${list(ev.needsUser)}`);
    // PR từng còn lỗi nặng thì vẫn phải soát, dù đã thu nhỏ dưới ngưỡng hay rời vùng nhạy cảm.
    if (!revert && !ev.toReview.length && openFindings(roundsOf(file, num))) ev.toReview.push("lần soát trước còn lỗi nặng");
    if (ev.toReview.length) await reviewGate(pr, ev.toReview, o);
    pr = wait ? waitForPr(read, { stop: (p) => p.headRefOid !== head, sleep: w.sleep, now: w.now }) : read();
    if (pr.headRefOid !== head) continue; // có commit mới: xét lại từ đầu
    const { blockers } = evaluate(pr, policy, { revert });
    if (blockers.length) throw notReady(blockers);
    if (!docsOnly((pr.files ?? []).map((f) => f.path))) {
      const started = w.now();
      mainGate(pr, reader, o);
      // Đã chờ lâu thì PR có thể đã đổi.
      if (w.now() - started > 60_000) {
        pr = read();
        continue;
      }
    }
    if (ev.needsUser.length) console.log(`Rủi ro đã được user duyệt:${list(ev.needsUser)}`);
    break;
  }
  if (dryRun) {
    console.log("OK (dry-run): đủ điều kiện merge.");
    return 0;
  }
  try {
    gh(["pr", "merge", num, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
  } catch (e) {
    // `gh` có thể merge xong rồi mới lỗi (vd không xoá được nhánh local): hỏi lại, đừng báo là chưa merge.
    if (JSON.parse(gh(["pr", "view", num, "--json", "state"])).state !== "MERGED") throw e;
  }
  console.log("Đã squash merge và xoá nhánh.");
  try {
    const r = w.record(mergedEvent(pr, session));
    if (!r.ok) console.error(`Không ghi được sự kiện merged: ${r.msg}`);
  } catch (e) {
    console.error(`Không ghi được sự kiện merged: ${e?.message ?? e}`);
  }
  // Tải origin/main mới về ngay (ref dùng chung mọi worktree): hook đầu phiên đọc todo/ từ đó, không cần mạng hay pull.
  try {
    git(["fetch", "--quiet", "origin", "main"]);
  } catch {
    console.error("Không tải được origin/main sau merge; phiên sau có thể thấy bảng việc cũ tới lần fetch kế.");
  }
  let code = 0;
  if (wait && !docsOnly((pr.files ?? []).map((f) => f.path))) {
    try {
      code = watchMain(JSON.parse(gh(["pr", "view", num, "--json", "mergeCommit"])).mergeCommit.oid, reader, o);
    } catch (e) {
      console.error(`ĐÃ MERGE, nhưng không theo dõi được CI của main: ${e?.message ?? e}`);
      code = 5;
    }
  }
  // Dọn worktree + nhánh local của PR vừa merge (T-168), sau khi theo dõi `main` vì các lệnh trên chạy trong thư mục đó.
  // `gh --delete-branch` không xoá được khi nhánh đang mở trong một worktree. Phiên đang đứng trong worktree đó thì không
  // tự xoá được: chạy lại từ thư mục chính.
  try {
    const lines = describe(w.clean({ onlyBranch: pr.headRefName, session }));
    for (const l of lines) console.log(l);
    if (lines.some((l) => l.includes("đang đứng trong đó")))
      console.log("Dọn sau từ thư mục chính của repo: node scripts/worktree-clean.mjs");
  } catch (e) {
    console.error(`Không dọn được worktree: ${e?.message ?? e}`);
  }
  return code;
}

async function main() {
  try {
    process.exitCode = await run(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Stop ? e.message : `Lỗi: ${e?.stderr || e?.message || e}`);
    process.exitCode = e instanceof Stop ? e.code : 1;
  }
}

/** Sự kiện `merged` cho sổ chung (ADR 0006): mã việc lấy từ tên nhánh, không có thì từ tiêu đề. */
export function mergedEvent(pr, session = null) {
  const task = taskIdIn(pr.headRefName) ?? taskIdIn(pr.title);
  return {
    kind: "merged",
    session,
    pr: pr.number,
    task,
    files: (pr.files ?? []).map((f) => f.path),
    text: (pr.title ?? "").slice(0, 200),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
