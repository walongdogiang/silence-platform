// Test cho scripts/todo-brief.mjs và scripts/todo-claims.mjs. Chạy: pnpm test:todo
import { test } from "node:test";
import assert from "node:assert/strict";
import { brief, suggestModel, modelFor, modelHint, suggestEffort, effortFor } from "./todo-brief.mjs";
import "./todo-store.test.mjs"; // CI chỉ gọi file này
import { emptyBook } from "./todo-store.mjs";
import { touchSession, claim, release, doctor, transcriptTail, isStale, holdingLine } from "./todo-claims.mjs";

const t0 = new Date("2026-11-25T10:00:00Z");
const hours = (h) => new Date(t0.getTime() + h * 36e5);

const task = (fm, body = "") => `---\n${fm}\n---\n\n${body}`;

test("suggestModel: Opus mặc định, Sonnet cho việc nhẹ", () => {
  assert.equal(suggestModel(task("type: feature\nsize: S")), "Opus");
  assert.equal(suggestModel(task("type: docs\nsize: M")), "Sonnet");
  assert.equal(suggestModel(task("type: chore\nsize: L")), "Sonnet");
  assert.equal(suggestModel(task("type: fix\nsize: S")), "Sonnet");
  assert.equal(suggestModel(task("type: fix\nsize: S", "## Câu hỏi mở\n\n- [ ] A hay B?\n")), "Opus");
  assert.equal(suggestModel(task("type: fix\nsize: M")), "Opus");
  assert.equal(suggestModel(""), "Opus");
});

test("field model/model-build ghi đè gợi ý theo type, tách pha suy nghĩ và build", () => {
  assert.equal(suggestModel(task("type: docs\nmodel: opus")), "Opus");
  assert.equal(suggestModel(task("type: feature\nmodel: Sonnet  # nhẹ")), "Sonnet");
  assert.equal(suggestModel(task("type: docs\nmodel: gpt")), "Sonnet");
  const t = task("type: feature\nmodel: opus\nmodel-build: sonnet");
  assert.equal(modelFor(t, "design"), "Opus");
  assert.equal(modelFor(t, "plan"), "Opus");
  assert.equal(modelFor(t, "build"), "Sonnet");
  assert.equal(modelFor(t, "verify"), "Sonnet");
  assert.equal(modelHint(t), "Opus/high, build Sonnet/medium");
  assert.equal(modelHint(task("type: feature\nmodel-build:")), "Opus/high");
});

test("T-215 effort: theo model của pha (Opus high, Sonnet medium); field effort/effort-build ghi đè, tách pha", () => {
  assert.equal(suggestEffort(task("type: feature\nsize: S")), "high");
  assert.equal(suggestEffort(task("type: docs\nsize: M")), "medium");
  assert.equal(suggestEffort(task("type: fix\nsize: S")), "medium");
  assert.equal(suggestEffort(task("type: fix\nsize: S", "## Câu hỏi mở\n\n- [ ] A hay B?\n")), "high");
  assert.equal(suggestEffort(""), "high");
  assert.equal(suggestEffort(task("type: docs\neffort: XHigh  # kiến trúc")), "xhigh");
  assert.equal(suggestEffort(task("type: docs\neffort: max")), "medium", "giá trị lạ thì bỏ qua");
  assert.equal(suggestEffort(task("type: docs\nmodel: opus")), "high", "trống thì theo model của pha");
  assert.equal(modelHint(task("type: feature\neffort: xhigh\nmodel-build: sonnet")), "Opus/xhigh, build Sonnet/xhigh", "effort-build trống = như effort");
  const t = task("type: feature\nmodel: opus\nmodel-build: sonnet\neffort: xhigh\neffort-build: medium");
  assert.equal(effortFor(t, "plan"), "xhigh");
  assert.equal(effortFor(t, "verify"), "medium");
  assert.equal(modelHint(t), "Opus/xhigh, build Sonnet/medium");
  assert.equal(modelHint(task("type: chore\neffort-build:")), "Sonnet/medium");
});

test("claim: mỗi phiên một việc, không giới hạn số việc, không lấy việc của phiên khác", () => {
  const b = emptyBook();
  assert.equal(claim(b, "T-001", "s1", { now: t0 }).ok, true);
  assert.equal(claim(b, "T-001", "s1", { now: t0 }).ok, true, "nhận lại việc của mình thì không sao");
  assert.match(claim(b, "T-002", "s1", { now: t0 }).msg, /đang giữ T-001/);
  assert.match(claim(b, "T-001", "s2", { now: t0 }).msg, /todo resume T-001/);
  assert.equal(claim(b, "T-002", "s2", { now: t0 }).ok, true);
  assert.equal(claim(b, "T-003", "s3", { now: t0 }).ok, true, "không giới hạn số việc đang làm");
  assert.equal(claim(b, "T-003", "", { now: t0 }).ok, false);
  assert.equal(claim(b, "x", "s3", { now: t0 }).ok, false);
});

test("takeover: chuyển việc, giữ started, đánh dấu phiên cũ để cảnh báo", () => {
  const b = emptyBook();
  touchSession(b, { session: "new", transcript: "new.jsonl", cwd: "D:/wt9" }, t0);
  claim(b, "T-001", "old", { now: t0, worktree: "D:/wt", branch: "fix/T-001-x" });
  const r = claim(b, "T-001", "new", { takeover: true, now: hours(5) });
  assert.equal(r.ok, true);
  assert.equal(b.claims["T-001"].session, "new");
  assert.equal(b.claims["T-001"].worktree, "D:/wt", "làm tiếp trên worktree cũ");
  assert.equal(b.claims["T-001"].branch, "fix/T-001-x");
  assert.equal(b.claims["T-001"].started, t0.toISOString());
  assert.equal(b.claims["T-001"].transcript, "new.jsonl");
  assert.deepEqual(b.moved.old, { task: "T-001", to: "new", at: hours(5).toISOString() });
});

test("release: chỉ phiên giữ việc mới trả được (khi có --session)", () => {
  const b = emptyBook();
  claim(b, "T-001", "s1", { now: t0 });
  assert.equal(release(b, "T-001", "s2").ok, false);
  assert.equal(release(b, "T-001", "s1").ok, true);
  assert.equal(b.claims["T-001"], undefined);
});

test("touchSession: cập nhật lastSeen của việc đang giữ, dọn phiên cũ không giữ việc", () => {
  const b = emptyBook();
  touchSession(b, { session: "gone" }, t0);
  touchSession(b, { session: "keep" }, t0);
  claim(b, "T-001", "keep", { now: t0 });
  touchSession(b, { session: "keep" }, hours(24 * 20));
  assert.equal(b.sessions.gone, undefined);
  assert.ok(b.sessions.keep);
  assert.equal(b.claims["T-001"].lastSeen, hours(24 * 20).toISOString());
  assert.equal(isStale(b.claims["T-001"], hours(24 * 20 + 47)), false);
  assert.equal(isStale(b.claims["T-001"], hours(24 * 20 + 49)), true);
});

test("brief: hiện phiên này, ai giữ việc ở Now, gợi ý model cho việc tiếp theo", () => {
  const md = [
    "Mã tiếp theo: T-010",
    "## Now",
    "- T-001 Việc A · [chi tiết](tasks/T-001-a.md)",
    "## Next",
    "- T-002 Việc B · blocked-by: T-001",
    "- T-003 Việc C · [chi tiết](tasks/T-003-c.md)",
  ].join("\n");
  const files = {
    "tasks/T-001-a.md": task("type: feature\nphase: build\npr: 70", "## Tiêu chí xong\n\n- [x] a\n- [ ] b\n"),
    "tasks/T-003-c.md": task("type: docs\nsize: S"),
  };
  const book = emptyBook();
  claim(book, "T-001", "other-session", { now: t0, worktree: "D:/wt" });
  const out = brief(md, (p) => files[p] ?? null, { session: "me", book, now: hours(3) });
  assert.match(out, /Phiên này: me/);
  assert.match(out, /T-001 Việc A \(pha build · tiêu chí 1\/2 · PR #70 · phiên other-se đang giữ, 3 giờ trước · model: Opus\/high\)/);
  assert.match(out, /Sau đó: T-003 Việc C \(model: Sonnet\/medium\)/);
  const mine = brief(md, (p) => files[p] ?? null, { session: "other-session", book, now: hours(3) });
  assert.match(mine, /phiên này đang giữ/);
});

test("doctor: bắt lệch giữa mục lục, file task và sổ giữ việc", () => {
  const md = [
    "Mã tiếp theo: T-003",
    "## Now",
    "- T-001 A · [chi tiết](tasks/T-001-a.md)",
    "## Next",
    "- T-004 D · [chi tiết](tasks/T-004-missing.md)",
    "## Later",
    "- T-001 A lặp",
  ].join("\n");
  const files = { "tasks/T-001-a.md": task("status: todo") };
  const book = emptyBook();
  claim(book, "T-009", "s1", { now: t0 });
  const issues = doctor(md, book, (p) => files[p] ?? null, hours(72)).join("\n");
  assert.match(issues, /T-001 nằm ở cả Now và Later/);
  assert.match(issues, /T-004: link tasks\/T-004-missing.md không tồn tại/);
  assert.match(issues, /T-001 ở Now nhưng status: todo/);
  assert.match(issues, /Mã tiếp theo T-003 không lớn hơn/);
  assert.match(issues, /T-009 đang được phiên s1 giữ nhưng không ở Now/);
  assert.match(issues, /T-009: phiên s1 im/);
  assert.match(issues, /T-001 ở Now nhưng không phiên nào giữ/);
});

test("transcriptTail: chỉ lấy chữ của user/agent, bỏ tool và system-reminder", () => {
  const lines = [
    { type: "custom-title" },
    { type: "user", message: { content: "Làm T-001 <system-reminder>bỏ</system-reminder>" } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash" }, { type: "text", text: "Đã sửa X" }] } },
    { type: "user", message: { content: [{ type: "tool_result", content: "log dài" }] } },
    { type: "user", isCompactSummary: true, message: { content: "tóm tắt" } },
    { type: "assistant", message: { content: [{ type: "text", text: "y".repeat(700) }] } },
  ].map((l) => JSON.stringify(l));
  const tail = transcriptTail([...lines, "không phải json"].join("\n"), 10, 600);
  assert.deepEqual(tail.slice(0, 2), ["USER: Làm T-001", "AGENT: Đã sửa X"]);
  assert.equal(tail.length, 3);
  assert.ok(tail[2].endsWith("…") && tail[2].length < 620);
  assert.equal(transcriptTail(lines.join("\n"), 1).length, 1);
});

// ── Sổ sự kiện chung (T-022, ADR 0006) ──
import { makeEvent, relevantFor, areasOverlap, matchArea, pushLines, PUSH_LIMIT } from "./todo-events.mjs";
import { overlaps, pullEvents } from "./todo-claims.mjs";
import { mergedEvent } from "./pr-merge.mjs";

const ev = (input, at = t0) => {
  const r = makeEvent(input, at);
  assert.ok(r.ok, r.msg);
  return r.event;
};

test("makeEvent: từ chối kind lạ, trường lạ, thiếu trường, mã sai, text dài, đường dẫn tuyệt đối", () => {
  assert.equal(makeEvent({ kind: "progress", session: "s" }).ok, false);
  assert.equal(makeEvent({ kind: "note", session: "s", to: "T-1", text: "x", diff: "…" }).ok, false);
  assert.equal(makeEvent({ kind: "note", session: "s", text: "x" }).ok, false);
  assert.equal(makeEvent({ kind: "claim", session: "s", task: "T1" }).ok, false);
  assert.equal(makeEvent({ kind: "note", session: "s", to: "bob", text: "x" }).ok, false);
  assert.equal(makeEvent({ kind: "note", session: "s", to: "T-1", text: "x".repeat(201) }).ok, false);
  assert.equal(makeEvent({ kind: "contract_changed", session: "s", areas: "D:/x", text: "x" }).ok, false);
  assert.equal(makeEvent({ kind: "merged", session: "s", pr: "abc" }).ok, false);
  const e = ev({ kind: "merged", session: "s", pr: "#77", files: ["a\\b.ts"], task: undefined });
  assert.deepEqual([e.pr, e.files, "task" in e], [77, ["a/b.ts"], false]);
});

test("areasOverlap / matchArea: theo tiền tố tĩnh và glob", () => {
  assert.ok(areasOverlap("packages/protocol/**", "packages/**"));
  assert.ok(areasOverlap(["scripts/todo-claims.mjs"], "scripts/*.mjs"));
  assert.ok(!areasOverlap("apps/studio/**", "packages/core/**"));
  assert.ok(matchArea("packages/protocol/src/a.ts", ["packages/protocol/**"]));
  assert.ok(matchArea("scripts/x.mjs", ["scripts/*.mjs"]));
  assert.ok(!matchArea("scripts/sub/x.mjs", ["scripts/*.mjs"]));
  assert.ok(matchArea("docs/adr/0006.md", ["docs/adr"]));
  assert.ok(!matchArea("docs/adrx.md", ["docs/adr"]));
});

test("relevantFor: merge đụng vùng → cần rebase; phiên gây ra không tự nhận; note tới đúng việc/master", () => {
  const events = [
    ev({ kind: "merged", session: "B", pr: 5, task: "T-2", files: ["packages/protocol/a.ts"] }, hours(1)),
    ev({ kind: "merged", session: "B", pr: 6, task: "T-2", files: ["apps/x.ts"] }, hours(2)),
    ev({ kind: "note", session: "B", to: "T-1", text: "đổi tên hàm foo" }, hours(3)),
    ev({ kind: "note", session: "B", to: "master", text: "T-2 xong" }, hours(4)),
    ev({ kind: "merged", session: "A", pr: 7, task: "T-1", files: ["packages/protocol/b.ts"] }, hours(5)),
  ];
  const a = relevantFor(events, { session: "A", task: "T-1", areas: ["packages/protocol/**"] }, t0.toISOString());
  assert.deepEqual(a.items.map((i) => i.ev.pr ?? i.ev.text), ["đổi tên hàm foo", 5]);
  assert.match(a.items[1].why, /rebase/);
  assert.equal(a.others, 2); // PR #6 không đụng vùng; note --to master không phải của A
  assert.equal(a.last, hours(5).toISOString());
  const m = relevantFor(events, { session: "M", isMaster: true }, t0.toISOString());
  assert.ok(m.items.some((i) => i.ev.text === "T-2 xong"));
  assert.equal(relevantFor(events, { session: "A", task: "T-1" }, a.last).items.length, 0);
});

test("pullEvents: chỉ báo một lần nhờ con trỏ; touchSession giữ con trỏ; in ≤ PUSH_LIMIT dòng + dòng đếm", () => {
  const book = emptyBook();
  touchSession(book, { session: "A" }, t0);
  claim(book, "T-1", "A", { areas: ["scripts/**"], now: t0 });
  const events = [1, 2, 3, 4, 5].map((h) => ev({ kind: "note", session: "B", to: "all", text: `n${h}` }, hours(h)));
  const first = pullEvents(book, events, "A", hours(6));
  assert.equal(first.length, PUSH_LIMIT + 1);
  assert.match(first.at(-1), /\+2 sự kiện khác/);
  touchSession(book, { session: "A" }, hours(7));
  assert.deepEqual(pullEvents(book, events, "A", hours(7)), []);
  assert.deepEqual(pushLines({ items: [], others: 9 }), []);
});

test("overlaps: claim --areas trùng vùng việc khác → cảnh báo, vẫn nhận", () => {
  const book = emptyBook();
  assert.ok(claim(book, "T-1", "A", { areas: ["packages/protocol/**"], now: t0 }).ok);
  assert.ok(claim(book, "T-2", "B", { areas: "packages/**", now: t0 }).ok);
  assert.equal(overlaps(book, "T-2", book.claims["T-2"].areas).length, 1);
  assert.equal(overlaps(book, "T-2", ["apps/**"]).length, 0);
});

test("mergedEvent: mã việc từ nhánh rồi tiêu đề, files từ PR, hợp schema", () => {
  const e = mergedEvent({ number: 9, headRefName: "feat/T-022-x", title: "feat: y (T-099)", files: [{ path: "scripts/a.mjs" }] }, "S");
  assert.deepEqual([e.task, e.files, e.session], ["T-022", ["scripts/a.mjs"], "S"]);
  assert.equal(mergedEvent({ number: 9, headRefName: "fix/x", title: "fix: y (T-099)" }).task, "T-099");
  assert.ok(makeEvent(mergedEvent({ number: 9, headRefName: "fix/x", title: "fix" })).ok);
});

test("brief: hiện master và sự kiện từ lần trước", () => {
  const book = emptyBook();
  book.master = { session: "M", since: t0.toISOString() };
  const out = brief("## Now\n\n## Next\n", () => null, { session: "A", book, events: ["[todo] gửi bạn: x"], now: t0 });
  assert.match(out, /Master: phiên M/);
  assert.match(out, /Từ lần trước — gửi bạn: x/);
});

// ── Sửa sau review (T-022, phương án a) ──
import { mergeEventsFromCommits, nextTaskId, contractFiles } from "./todo-events.mjs";
import { reserveId } from "./todo-claims.mjs";

test("mergeEventsFromCommits: bắt merge không qua pr-merge, bỏ PR đã ghi, bỏ commit không có (#n)", () => {
  const known = [ev({ kind: "merged", session: "S", pr: 77, files: ["a.ts"] })];
  const commits = [
    { sha: "aaaaaaa", subject: "feat: x (T-021) (#77)", files: ["a.ts"] },
    { sha: "bbbbbbb", subject: "fix: y (#79)", files: ["packages/protocol/p.ts"] },
    { sha: "ccccccc", subject: "chore: push thẳng", files: ["b.ts"] },
    { sha: "ddddddd", subject: "fix: y lại (#79)", files: [] },
  ];
  const out = mergeEventsFromCommits(commits, known, t0);
  assert.deepEqual(out.map((e) => [e.pr, e.sha, e.session]), [[79, "bbbbbbb", null]]);
});

test("relevantFor: merge đụng hợp đồng chung → báo mọi phiên; cùng PR ghi hai lần chỉ báo một lần", () => {
  const events = [
    ev({ kind: "merged", session: "B", pr: 79, files: ["packages/protocol/p.ts"] }, hours(1)),
    ev({ kind: "merged", session: null, pr: 79, sha: "bbbbbbb", files: ["packages/protocol/p.ts"] }, hours(2)),
    ev({ kind: "merged", session: null, pr: 80, files: ["apps/studio/x.tsx"] }, hours(3)),
  ];
  const r = relevantFor(events, { session: "A", task: "T-1", areas: [] }, t0.toISOString());
  assert.equal(r.items.length, 1);
  assert.match(r.items[0].why, /hợp đồng chung đổi \(packages\/protocol\/p\.ts\)/);
  assert.equal(r.others, 1);
  assert.deepEqual(contractFiles(["AGENTS.md", "docs/AGENTS.md", "scripts/x.mjs"]), ["AGENTS.md", "scripts/x.mjs"]);
});

test("nextTaskId / reserveId: không trùng khi README local cũ hơn main, nhánh có mã lớn hơn, hai phiên giữ liên tiếp", () => {
  const stale = "Mã tiếp theo: T-022\n- T-020 a";
  const main = "Mã tiếp theo: T-023\n- T-020 a";
  assert.equal(nextTaskId({ readmeLocal: stale }), "T-022");
  assert.equal(nextTaskId({ readmeLocal: stale, readmeMain: main }), "T-023");
  assert.equal(nextTaskId({ readmeLocal: stale, readmeMain: main, refNames: "origin/feat/T-030-x" }), "T-031");
  const book = emptyBook();
  assert.equal(reserveId(book, "A", { readmeLocal: stale, readmeMain: main }, t0), "T-023");
  assert.equal(reserveId(book, "B", { readmeLocal: stale, readmeMain: main }, t0), "T-024");
  assert.equal(book.reserved["T-024"].session, "B");
});

// ── T-020: chủ worktree theo chat ──
import { guardGit } from "./todo-owner.mjs";

test("tái hiện sự cố 25/11: chat B đổi nhánh rồi chat A commit trong cùng worktree → chặn", () => {
  const book = emptyBook();
  const W = "D:/vuhieu/5ilence-wt2";
  book.sessions.A = { chat: "chatA", lastSeen: t0.toISOString() };
  book.sessions.B = { chat: "chatB", lastSeen: t0.toISOString() };
  book.worktrees = { [W.toLowerCase()]: { chat: "chatA", session: "A", path: W, lastSeen: t0.toISOString(), state: "running" } };
  const b = guardGit(book, { session: "B", targets: [{ op: "switch", wt: W }] }, hours(0.2));
  assert.equal(b.decision, "deny");
  assert.match(b.reason, /chat/);
});

import { chatIdFromTranscript, ensureChat, parseGitCommand, normPath, setOwner, strayWorktrees, worktreesHome } from "./todo-owner.mjs";

test("mã chat: chung tin đầu = một chat; fork = chat mới; transcript hỏng = không biết", () => {
  const tr = '{"type":"custom-title","sessionId":"s1"}\n{"type":"user","uuid":"root-1","sessionId":"s1"}\n{"uuid":"x2"}';
  assert.equal(chatIdFromTranscript(tr), "root-1");
  assert.equal(chatIdFromTranscript('{"uuid":'), null);
  const book = emptyBook();
  const read = () => tr;
  assert.equal(ensureChat(book, { session: "s1", transcript: "a" }, read), "root-1");
  assert.equal(ensureChat(book, { session: "s2", transcript: "b" }, read), "root-1"); // mở lại
  assert.equal(ensureChat(book, { session: "s3", transcript: "c", source: "fork" }, read), "s3");
  assert.equal(ensureChat(book, { session: "s4", transcript: "d" }, () => ""), null);
});

test("parseGitCommand: chỉ lệnh đổi trạng thái; thư mục từ -C, cd, Set-Location, cwd", () => {
  const cwd = "D:\\vuhieu\\5ilence";
  assert.deepEqual(parseGitCommand("git status && git log -3 && git diff", cwd), []);
  assert.deepEqual(parseGitCommand('cd /d/vuhieu/5ilence-worktrees/T-020 && git add a && git commit -F "m.txt"', cwd), [
    { op: "commit", dir: "D:/vuhieu/5ilence-worktrees/T-020" },
  ]);
  assert.deepEqual(parseGitCommand("git -C ../5ilence-wt2 switch fix/x", cwd), [{ op: "switch", dir: "D:/vuhieu/5ilence-wt2" }]);
  assert.deepEqual(parseGitCommand("Set-Location 'D:\\vuhieu\\x'; git push -u origin feat/a", cwd), [{ op: "push", dir: "D:/vuhieu/x" }]);
  assert.deepEqual(parseGitCommand("git -c core.x=1 worktree remove D:/a", cwd), [{ op: "worktree remove", dir: "D:/a" }]);
  assert.deepEqual(parseGitCommand("git worktree list; echo git commit", cwd), []);
  assert.equal(normPath("d:\\A\\b\\"), "D:/A/b");
});

test("guardGit: cùng chat mở lại cho chạy; chủ im ≥ 2 giờ → hỏi; không biết chat → hỏi; lệnh không đụng worktree có chủ → cho chạy", () => {
  const W = "D:/w/T-1";
  const mk = () => {
    const b = emptyBook();
    b.sessions = { A: { chat: "c1" }, A2: { chat: "c1" }, B: { chat: "c2" }, U: {} };
    b.worktrees = { [W.toLowerCase()]: { path: W, chat: "c1", session: "A", lastSeen: t0.toISOString() } };
    return b;
  };
  const t = [{ op: "commit", wt: W }];
  assert.equal(guardGit(mk(), { session: "A2", targets: t }, hours(1)).decision, "allow");
  assert.equal(guardGit(mk(), { session: "B", targets: t }, hours(1.9)).decision, "deny");
  assert.equal(guardGit(mk(), { session: "B", targets: t }, hours(2.1)).decision, "ask");
  assert.equal(guardGit(mk(), { session: "U", targets: t }, hours(1)).decision, "ask");
  assert.equal(guardGit(mk(), { session: "B", targets: [{ op: "commit", wt: "D:/w/other" }, { op: "push", wt: null }] }, hours(1)).decision, "allow");
});

test("setOwner: không cướp chủ khi chưa được phép; chuyển chủ thì báo chat cũ và chuyển việc đang giữ", () => {
  const book = emptyBook();
  book.sessions = { A: { chat: "c1" }, B: { chat: "c2" } };
  book.claims["T-1"] = { session: "A", worktree: "D:\\w\\T-1", lastSeen: t0.toISOString() };
  assert.ok(setOwner(book, { session: "A", wt: "D:/w/T-1", branch: "feat/T-1" }, t0).took);
  assert.equal(setOwner(book, { session: "B", wt: "d:/W/t-1" }, hours(1)).took, false);
  const r = setOwner(book, { session: "B", wt: "D:/w/T-1", transfer: true }, hours(3));
  assert.equal(r.from.session, "A");
  assert.equal(book.worktrees["d:/w/t-1"].chat, "c2");
  assert.equal(book.worktrees["d:/w/t-1"].branch, "feat/T-1");
  assert.equal(book.moved.A.to, "B");
  assert.equal(book.claims["T-1"].session, "B");
});

import { takeWorktree } from "./todo-claims.mjs";

test("takeWorktree (T-130): claim --takeover chuyển cả chủ worktree; claim thường không cướp", () => {
  const mk = () => {
    const book = emptyBook();
    book.sessions = { A: { chat: "c1" }, B: { chat: "c2" } };
    book.claims["T-1"] = { session: "A", worktree: "D:\w\T-1", lastSeen: t0.toISOString() };
    setOwner(book, { session: "A", wt: "D:/w/T-1", branch: "feat/T-1" }, t0);
    return book;
  };
  const plain = mk();
  assert.equal(takeWorktree(plain, { session: "B", wt: "D:/w/T-1", takeover: false }, hours(3)).took, false);
  assert.equal(plain.worktrees["d:/w/t-1"].chat, "c1");
  const taken = mk();
  const r = takeWorktree(taken, { session: "B", wt: "D:/w/T-1", branch: "feat/T-1", takeover: true }, hours(3));
  assert.equal(r.took, true);
  assert.equal(taken.worktrees["d:/w/t-1"].chat, "c2");
  assert.equal(taken.moved.A.to, "B");
});

test("strayWorktrees + worktreesHome: thư mục không còn là worktree, chủ im lâu không giữ việc", () => {
  assert.equal(worktreesHome("D:/vuhieu/5ilence"), "D:/vuhieu/5ilence-worktrees");
  const book = emptyBook();
  book.worktrees = {
    "d:/h/t-1": { path: "D:/h/T-1", chat: "c1", lastSeen: t0.toISOString() },
    "d:/h/t-2": { path: "D:/h/T-2", chat: "c2", lastSeen: t0.toISOString() },
  };
  book.claims["T-2"] = { session: "x", worktree: "D:\\h\\T-2" };
  const out = strayWorktrees({ dirs: ["D:/h/T-1", "D:/h/T-2", "D:/h/old"], listed: ["D:/h/T-1", "D:/h/T-2"], book, now: hours(3) });
  assert.deepEqual(out.map((o) => o.path), ["D:/h/old", "D:/h/T-1"]);
});

test("strayWorktrees: thư mục chính có chủ im lâu vẫn không bị tính là thừa", () => {
  const book = emptyBook();
  book.worktrees = { "d:/vuhieu/5ilence": { path: "D:/vuhieu/5ilence", chat: "c1", lastSeen: t0.toISOString() } };
  const args = { dirs: [], listed: ["D:/vuhieu/5ilence"], book, now: hours(37) };
  assert.deepEqual(strayWorktrees(args).map((o) => o.path), ["D:/vuhieu/5ilence"]); // không truyền mainRoot: lỗi cũ
  assert.deepEqual(strayWorktrees({ ...args, mainRoot: "D:\\vuhieu\\5ilence" }), []);
});

test("claim: cùng chat mở lại nhận lại việc không cần takeover; takeover từ chat khác còn hoạt động bị từ chối trừ --force", () => {
  const book = emptyBook();
  book.sessions = { A: { chat: "c1" }, A2: { chat: "c1" }, B: { chat: "c2" } };
  assert.ok(claim(book, "T-1", "A", { now: t0 }).ok);
  const r = claim(book, "T-1", "A2", { now: hours(0.1) });
  assert.ok(r.ok);
  assert.match(r.msg, /cùng chat/);
  assert.equal(book.claims["T-1"].session, "A2");
  assert.equal(book.moved.A, undefined);
  assert.equal(claim(book, "T-1", "B", { takeover: true, now: hours(1) }).ok, false);
  assert.ok(claim(book, "T-1", "B", { takeover: true, force: true, now: hours(1) }).ok);
  assert.equal(book.moved.A2.to, "B");
  const b2 = emptyBook();
  b2.sessions = { A: { chat: "c1" }, B: { chat: "c2" } };
  claim(b2, "T-1", "A", { now: t0 });
  assert.ok(claim(b2, "T-1", "B", { takeover: true, now: hours(3) }).ok);
});

import { handle, gitTargets } from "./todo-hook.mjs";

test("hook: pre trả deny/ask đúng khuôn docs; post ghi chủ; sửa file không cướp chủ; stop = chờ user", () => {
  const deps = {
    mainRootOf: () => "D:/r/main",
    toplevelOf: (d) => (String(d).replaceAll("\\", "/").startsWith("D:/r/wt/T-1") ? "D:/r/wt/T-1" : String(d).startsWith("D:/r/main") ? "D:/r/main" : null),
    branchOf: () => "feat/T-1",
  };
  const book = emptyBook();
  const tr = { A: '{"uuid":"c1"}', B: '{"uuid":"c2"}' };
  const inp = (s, extra) => ({ session_id: s, transcript_path: s, cwd: "D:/r/main", ...extra });
  book.sessions = { A: { chat: "c1" }, B: { chat: "c2" } };
  // A commit trong worktree → thành chủ
  handle("post", inp("A", { tool_name: "Bash", tool_input: { command: "cd D:/r/wt/T-1 && git commit -m x" } }), book, deps, t0);
  assert.equal(book.worktrees["d:/r/wt/t-1"].chat, "c1");
  // B định switch trong đó → deny, khuôn hookSpecificOutput
  const pre = handle("pre", inp("B", { tool_name: "Bash", tool_input: { command: "git -C D:/r/wt/T-1 switch main" } }), book, deps, hours(0.5));
  assert.deepEqual(Object.keys(pre.output.hookSpecificOutput).sort(), ["hookEventName", "permissionDecision", "permissionDecisionReason"]);
  assert.equal(pre.output.hookSpecificOutput.permissionDecision, "deny");
  // lệnh git trong thư mục chính / lệnh đọc → không ra gì
  assert.equal(handle("pre", inp("B", { tool_name: "Bash", tool_input: { command: "git commit -m y" } }), book, deps, hours(0.5)).output, undefined);
  assert.equal(handle("pre", inp("B", { tool_name: "Bash", tool_input: { command: "git -C D:/r/wt/T-1 log" } }), book, deps, hours(0.5)).output, undefined);
  // B sửa file trong worktree của A → không cướp chủ
  handle("post", inp("B", { tool_name: "Edit", tool_input: { file_path: "D:\r\wt\T-1\a.ts" } }), book, deps, hours(0.6));
  assert.equal(book.worktrees["d:/r/wt/t-1"].chat, "c1");
  // A trả lời xong → chờ user
  handle("stop", inp("A", {}), book, deps, hours(0.7));
  assert.equal(book.worktrees["d:/r/wt/t-1"].state, "waiting");
  // 3 giờ sau B được user cho phép (ask) → post chuyển chủ
  assert.equal(handle("pre", inp("B", { tool_name: "Bash", tool_input: { command: "git -C D:/r/wt/T-1 switch main" } }), book, deps, hours(4)).output.hookSpecificOutput.permissionDecision, "ask");
  handle("post", inp("B", { tool_name: "Bash", tool_input: { command: "git -C D:/r/wt/T-1 switch main" } }), book, deps, hours(4));
  assert.equal(book.worktrees["d:/r/wt/t-1"].chat, "c2");
  assert.equal(book.moved.A.to, "B");
  assert.deepEqual(gitTargets("git worktree remove D:/r/wt/T-1", "D:/r/main", deps), [{ op: "worktree remove", wt: "D:/r/wt/T-1" }]);
  void tr;
  // Chủ ghi qua Write (không qua lệnh git) vẫn có nhánh
  const b3 = emptyBook();
  b3.sessions = { C: { chat: "c3" } };
  handle("post", inp("C", { tool_name: "Write", tool_input: { file_path: "D:/r/wt/T-1/b.txt" } }), b3, deps, t0);
  assert.equal(b3.worktrees["d:/r/wt/t-1"].chat, "c3");
  assert.equal(b3.worktrees["d:/r/wt/t-1"].branch, "feat/T-1");
});

// T-036: số liệu thật T-126 (2026-12-06). Đổi model trong app → phiên mới d95→fb8, SessionStart `source: "fork"`,
// transcript mới chép lịch sử và có `derived-from` nêu phiên cha. Phiên cũ không hoạt động gì sau đó.
test("T-036: chat mở lại sau đổi model được commit và nhận lại việc trong worktree của mình; fork thật cha còn chạy thì không", () => {
  const dir = mkdtempSync(nodePath.join(tmpdir(), "t036-"));
  const OLD = "d95ba80b-2869-4934-8fca-33281abc7407";
  const NEW = "fb8cf176-8595-4688-af46-fdf85512974c";
  const LAUNCH = "6f2317e0-ea95-4999-8bd9-b2bbd8cf9e89";
  const msg = (sid) => `{"parentUuid":null,"type":"user","uuid":"fdf933d2-b1c4-4dec-9188-f3354dcccb5c","sessionId":"${sid}"}`;
  const oldTr = nodePath.join(dir, `${OLD}.jsonl`);
  const newTr = nodePath.join(dir, `${NEW}.jsonl`);
  wf(oldTr, `{"type":"derived-from","v":1,"sessionId":"${OLD}","sessions":[{"type":"claude_code_session","id":"${LAUNCH}","via":"launch","started":"${OLD}"}]}\n${msg(OLD)}\n`);
  wf(
    newTr,
    `{"type":"custom-title","customTitle":"T-126","sessionId":"${NEW}"}\n` +
      `{"type":"derived-from","v":1,"sessionId":"${NEW}","sessions":[{"type":"claude_code_session","id":"${LAUNCH}","via":"launch","started":"${OLD}"},{"type":"claude_code_session","id":"${OLD}","via":"fork"},{"type":"claude_code_session","id":"${LAUNCH}","via":"launch","started":"${NEW}"}]}\n` +
      `${msg(NEW)}\n`,
  );
  const W = "D:/r/wt/T-126";
  const deps = { mainRootOf: () => "D:/r/main", toplevelOf: (d) => (String(d).startsWith(W) ? W : null), branchOf: () => "fix/T-126" };
  const commit = { tool_name: "PowerShell", tool_input: { command: `git -C ${W} commit -m x` } };
  const setup = () => {
    const book = emptyBook();
    const old = { session_id: OLD, transcript_path: oldTr, cwd: W };
    handle("post", { ...old, ...commit }, book, deps, t0); // phiên cũ tạo worktree, commit
    assert.ok(claim(book, "T-126", OLD, { worktree: W, now: t0 }).ok);
    handle("stop", old, book, deps, hours(0.1)); // phiên cũ trả lời xong
    // Đổi model: phiên mới bắt đầu (SessionStart, source fork)
    ensureChat(book, { session: NEW, transcript: newTr, source: "fork" }, undefined, hours(0.11));
    return { book, old, neu: { session_id: NEW, transcript_path: newTr, cwd: W } };
  };

  // Mở lại: commit được, nhận lại việc không cần --takeover; phiên cũ sống lại thì bị chặn
  {
    const { book, old, neu } = setup();
    assert.equal(handle("pre", { ...neu, ...commit }, book, deps, hours(0.2)).output, undefined);
    handle("post", { ...neu, ...commit }, book, deps, hours(0.2));
    assert.equal(book.worktrees[W.toLowerCase()].session, NEW);
    assert.equal(book.moved[OLD], undefined);
    const r = claim(book, "T-126", NEW, { now: hours(0.2) });
    assert.ok(r.ok, r.msg);
    assert.equal(book.claims["T-126"].session, NEW);
    assert.equal(handle("pre", { ...old, ...commit }, book, deps, hours(0.3)).output.hookSpecificOutput.permissionDecision, "deny");
  }

  // Fork thật: phiên cha còn chạy sau khi phiên con bắt đầu → vẫn chặn, không nhận việc
  {
    const { book, old, neu } = setup();
    handle("pre", { ...old, tool_name: "Bash", tool_input: { command: "ls" } }, book, deps, hours(0.15));
    assert.equal(handle("pre", { ...neu, ...commit }, book, deps, hours(0.2)).output.hookSpecificOutput.permissionDecision, "deny");
    assert.equal(claim(book, "T-126", NEW, { now: hours(0.2) }).ok, false);
  }

  // Fork thật chỉ hỏi bên lề (không đụng worktree): chat cha làm tiếp bình thường
  {
    const { book, old, neu } = setup();
    handle("pre", { ...neu, tool_name: "Bash", tool_input: { command: "git status" } }, book, deps, hours(0.2));
    assert.equal(book.worktrees[W.toLowerCase()].session, OLD);
    assert.equal(handle("pre", { ...old, ...commit }, book, deps, hours(0.3)).output, undefined);
  }
});

test("hook: JSON hỏng / thiếu session → exit 0, không in gì", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const stdin of ["{hỏng", "", '{"tool_name":"Bash"}']) {
    const r = spawnSync(process.execPath, ["scripts/todo-hook.mjs", "pre"], { input: stdin, encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  }
});

import { strayLine } from "./todo-brief.mjs";

test("strayLine: một dòng nhắc dọn (tự xoá cái đạt, hỏi cái không đạt), không có thì im", () => {
  assert.equal(strayLine([]), null);
  assert.match(strayLine([{ path: "D:/h/old", why: "không còn là worktree" }]), /old \(không còn là worktree\).*worktree-clean\.mjs.*chỉ hỏi user cái script giữ lại/);
});

import { sdkLine, SDK_LAG } from "./todo-brief.mjs";

test("sdkLine: nhắc khi Agent SDK kém CLI từ SDK_LAG bản hoặc khác dãy số, còn lại im (T-331)", () => {
  assert.equal(sdkLine("0.3.358", `2.1.${358 + SDK_LAG - 1} (Claude Code)\n`), null);
  assert.match(sdkLine("0.3.358", `2.1.${358 + SDK_LAG} (Claude Code)\n`), /\(0\.3\.358\).*\(2\.1\.372\).*claude-sdk\.md/);
  assert.equal(sdkLine("0.3.358", "2.1.354 (Claude Code)"), null); // CLI cũ hơn SDK
  assert.match(sdkLine("0.3.358", "2.2.0 (Claude Code)"), /2\.2\.0/);
  assert.equal(sdkLine("0.3.358", ""), null);
  assert.equal(sdkLine(undefined, "2.1.400"), null);
});

import { pickBoard, behindLine } from "./todo-brief.mjs";

test("pickBoard: thư mục chỉ chậm origin/main thì đọc origin/main; có commit riêng hoặc đã kịp thì đọc thư mục", () => {
  assert.equal(pickBoard({ behind: 3, ahead: 0 }), "origin");
  assert.equal(pickBoard({ behind: 0, ahead: 0 }), "local");
  assert.equal(pickBoard({ behind: 3, ahead: 2 }), "local");
  assert.equal(pickBoard({ behind: 0, ahead: 1 }), "local");
  assert.equal(pickBoard(), "local");
  assert.match(behindLine(4), /chậm 4 commit.*đọc từ origin\/main.*git pull --ff-only/);
});

test("holdingLine: nhắc việc phiên đang giữ kèm tên từ mục lục; không giữ việc thì null", () => {
  const book = emptyBook();
  assert.equal(holdingLine(book, "s1", ""), null);
  assert.ok(claim(book, "T-072", "s1", { now: t0 }).ok);
  const readme = "## Next\n\n- T-072 Dòng trạng thái cuối lượt · [chi tiết](tasks/T-072.md) · blocked-by: T-071\n";
  assert.equal(holdingLine(book, "s1", readme), "[todo] Phiên này đang giữ T-072: Dòng trạng thái cuối lượt. Cuối lượt: dòng 🏁/⏳/⛔ (CLAUDE.md → Kết thúc lượt).");
  assert.match(holdingLine(book, "s1", ""), /^\[todo\] Phiên này đang giữ T-072\. /);
  assert.equal(holdingLine(book, "s2", readme), null);
});

// ── Việc cha / việc con (T-039) ──
import { TASK_ID_FULL, taskIdIn, parentOf, mergeEventsFromCommits as mergeEv } from "./todo-events.mjs";
import { children, nextChild, findTaskFile, reserveChildId } from "./todo-claims.mjs";
import { parseItem } from "./todo-brief.mjs";
import { mkdtempSync, mkdirSync, writeFileSync as wf } from "node:fs";
import { tmpdir } from "node:os";
import nodePath from "node:path";

test("mã con: nhận T-070.2 ở claim, event, note --to, merged; từ chối T-070.0 / T-070.01 / T-070.1.1", () => {
  for (const ok of ["T-070", "T-070.1", "T-070.12"]) assert.ok(TASK_ID_FULL.test(ok), ok);
  for (const bad of ["T-070.0", "T-070.01", "T-070.1.1", "T-070.", "T070.1"]) assert.equal(TASK_ID_FULL.test(bad), false, bad);
  assert.equal(taskIdIn("feat/T-070.2-core-fs"), "T-070.2");
  assert.equal(taskIdIn("xong T-070."), "T-070");
  assert.equal(taskIdIn("T-070.1.1"), undefined);
  assert.equal(parentOf("T-070.2"), "T-070");
  const b = emptyBook();
  assert.ok(claim(b, "T-070.2", "s1", { now: t0 }).ok);
  assert.equal(claim(b, "T-070.0", "s2", { now: t0 }).ok, false);
  assert.ok(release(b, "T-070.2", "s1").ok);
  assert.ok(makeEvent({ kind: "claim", session: "s", task: "T-070.2" }).ok);
  assert.equal(makeEvent({ kind: "claim", session: "s", task: "T-070.1.1" }).ok, false);
  assert.ok(makeEvent({ kind: "note", session: "s", to: "T-070.2", text: "x" }).ok);
  assert.equal(mergedEvent({ number: 5, headRefName: "feat/T-070.2-core-fs", title: "feat: x" }).task, "T-070.2");
  assert.equal(mergedEvent({ number: 5, headRefName: "fix/x", title: "feat: x (T-070.3) (#5)" }).task, "T-070.3");
  assert.equal(mergeEv([{ sha: "a".repeat(40), subject: "feat: x (T-070.2) (#7)", files: [] }], [], t0)[0].task, "T-070.2");
  assert.deepEqual(parseItem("T-033 Bật lõi · blocked-by: T-070.2, T-038").blockedBy, ["T-070.2", "T-038"]);
});

test("note --to T-070 tới phiên giữ việc con T-070.k; --to T-070.2 chỉ tới con đó", () => {
  const n = (to) => ev({ kind: "note", session: "other", to, text: "x" }, hours(1));
  const me = (task) => ({ session: "me", task, areas: [] });
  assert.equal(relevantFor([n("T-070")], me("T-070.2"), t0.toISOString()).items.length, 1);
  assert.equal(relevantFor([n("T-070.2")], me("T-070.2"), t0.toISOString()).items.length, 1);
  assert.equal(relevantFor([n("T-070.2")], me("T-070.3"), t0.toISOString()).items.length, 0);
  assert.equal(relevantFor([n("T-070")], me("T-0701"), t0.toISOString()).items.length, 0);
});

const parentMd = (
  status = "in-progress",
  list = "- [x] T-070.1 Kiểm kê · [chi tiết](T-070.1-inventory.md)\n- [ ] T-070.2 Lõi nhận fs · [chi tiết](T-070.2-core-fs.md) · blocked-by: T-070.1\n- [ ] T-070.3 Bật mặc định · [chi tiết](T-070.3-on.md) · blocked-by: T-070.2, T-038\n",
) => task(`status: ${status}\nsize: L`, `## Mục tiêu\n\nx\n\n## Việc con\n\n${list}\n## Tiêu chí xong\n\n- [ ] chung\n`);

test("children / nextChild: đọc ## Việc con, con kế tiếp bỏ qua con bị chặn", () => {
  const kids = children(parentMd());
  assert.deepEqual(
    kids.map((k) => [k.id, k.done, k.link]),
    [["T-070.1", true, "T-070.1-inventory.md"], ["T-070.2", false, "T-070.2-core-fs.md"], ["T-070.3", false, "T-070.3-on.md"]],
  );
  assert.deepEqual(kids[2].blockedBy, ["T-070.2", "T-038"]);
  assert.equal(nextChild(kids).id, "T-070.2");
  const k2 = kids.map((k) => (k.id === "T-070.2" ? { ...k, done: true } : k));
  assert.equal(nextChild(k2, (id) => id === "T-038"), null, "T-070.3 chờ T-038 còn mở");
  assert.equal(nextChild(k2, () => false).id, "T-070.3");
  assert.deepEqual(children(task("status: todo")), []);
});

test("brief: việc cha hiện con k/n, con kế tiếp, model của con kế, con đang giữ; blocked-by mã con", () => {
  const row = "- T-070 Xoá Engine Rust · [chi tiết](tasks/T-070-remove-engine/README.md)";
  const md = ["Mã tiếp theo: T-080", "## Now", row, "## Next", "- T-033 Bật lõi · blocked-by: T-070.2", "- T-071 Việc khác"].join("\n");
  const files = {
    "tasks/T-070-remove-engine/README.md": parentMd(),
    "tasks/T-070-remove-engine/T-070.2-core-fs.md": task("type: chore"),
  };
  const book = emptyBook();
  claim(book, "T-070.2", "other-session", { now: t0 });
  const out = brief(md, (p) => files[p] ?? null, { session: "me", book, now: hours(1) });
  assert.match(
    out,
    /Đang làm \(Now\): T-070 Xoá Engine Rust \(tiêu chí 0\/1 · con 1\/3 · tiếp: T-070\.2 Lõi nhận fs · T-070\.2 phiên other-se đang giữ, 1 giờ trước · model: Sonnet\/medium\)/,
  );
  assert.match(out, /Sau đó: T-071 Việc khác/, "T-033 còn bị chặn vì T-070.2 chưa tick");
  const md2 = ["## Now", "## Next", row].join("\n");
  assert.match(brief(md2, (p) => files[p] ?? null, {}), /Việc tiếp theo: T-070 Xoá Engine Rust \(tiêu chí 0\/1 · con 1\/3 · tiếp: T-070\.2 Lõi nhận fs · model: Sonnet\/medium\)/);
});

test("holdingLine: việc con lấy tên từ danh sách con của cha", () => {
  const book = emptyBook();
  claim(book, "T-070.2", "s1", { now: t0 });
  const readme = "## Now\n\n- T-070 Xoá Engine Rust · [chi tiết](tasks/T-070-x/README.md)\n";
  const read = (p) => (p === "tasks/T-070-x/README.md" ? parentMd() : null);
  assert.match(holdingLine(book, "s1", readme, read), /đang giữ T-070\.2: Lõi nhận fs — con của T-070 Xoá Engine Rust\./);
  assert.match(holdingLine(book, "s1", "", () => null), /đang giữ T-070\.2: con của T-070\./);
});

test("reserveChildId: không trùng danh sách con (local + main), nhánh, chỗ phiên khác đã giữ", () => {
  const book = emptyBook();
  assert.equal(reserveChildId(book, "s1", "T-070", { parentLocal: parentMd() }, t0), "T-070.4");
  assert.equal(reserveChildId(book, "s2", "T-070", { parentLocal: parentMd() }, t0), "T-070.5", "phiên kế không trùng chỗ vừa giữ");
  assert.equal(reserveChildId(book, "s1", "T-070", { parentMain: "- [ ] T-070.9 x", refNames: "origin/feat/T-070.11-y" }, t0), "T-070.12");
  assert.equal(reserveChildId(emptyBook(), "s1", "T-07", { parentLocal: parentMd() }, t0), "T-07.1", "T-070.x không phải con của T-07");
  assert.equal(reserveChildId(emptyBook(), "s1", "T-080", {}, t0), "T-080.1");
});

test("findTaskFile: việc thường, việc cha (thư mục/README.md), việc con, cả trong archive", () => {
  const dir = mkdtempSync(nodePath.join(tmpdir(), "todo-"));
  const t = nodePath.join(dir, "tasks");
  mkdirSync(nodePath.join(t, "T-070-remove-engine"), { recursive: true });
  mkdirSync(nodePath.join(t, "archive", "T-060-old"), { recursive: true });
  for (const f of ["T-012-x.md", "T-0700-y.md", "T-070-remove-engine/README.md", "T-070-remove-engine/T-070.1-a.md", "T-070-remove-engine/T-070.10-b.md", "archive/T-060-old/README.md", "archive/T-060-old/T-060.1-c.md"])
    wf(nodePath.join(t, f), "");
  const rel = (id) => {
    const f = findTaskFile(dir, id);
    return f && nodePath.relative(t, f).replaceAll("\\", "/");
  };
  assert.equal(rel("T-012"), "T-012-x.md");
  assert.equal(rel("T-070"), "T-070-remove-engine/README.md");
  assert.equal(rel("T-070.1"), "T-070-remove-engine/T-070.1-a.md");
  assert.equal(rel("T-070.10"), "T-070-remove-engine/T-070.10-b.md");
  assert.equal(rel("T-070.2"), null);
  assert.equal(rel("T-0700"), "T-0700-y.md");
  assert.equal(rel("T-060.1"), "archive/T-060-old/T-060.1-c.md");
});

test("doctor: con mồ côi, con sai thư mục, mã con trùng, cha đóng còn con mở, việc L ở Now chưa tách; con đang giữ cần cha ở Now", () => {
  const md = [
    "Mã tiếp theo: T-090",
    "## Now",
    "- T-070 Xoá Engine · [chi tiết](tasks/T-070-x/README.md)",
    "- T-080 Việc to · [chi tiết](tasks/T-080-big.md)",
    "## Next",
    "- T-075 Cha khác · [chi tiết](tasks/T-075-y/README.md)",
  ].join("\n");
  const files = {
    "tasks/T-070-x/README.md": parentMd(),
    "tasks/T-080-big.md": task("status: in-progress\nsize: L"),
    "tasks/T-075-y/README.md": task("status: todo", "## Việc con\n\n- [ ] T-070.2 lặp · [chi tiết](T-075.2-z.md)\n"),
    "tasks/archive/T-060-old/README.md": task("status: done", "## Việc con\n\n- [x] T-060.1 a\n- [ ] T-060.2 b\n"),
  };
  const dirs = {
    tasks: [
      { name: "T-070-x", dir: true },
      { name: "T-075-y", dir: true },
      { name: "T-080-big.md", dir: false },
      { name: "T-070.9-lac.md", dir: false },
      { name: "archive", dir: true },
    ],
    "tasks/T-070-x": ["README.md", "T-070.1-inventory.md", "T-070.2-core-fs.md", "T-070.3-on.md", "T-070.4-thua.md", "T-071.1-sai.md"].map((name) => ({ name })),
    "tasks/T-075-y": [{ name: "README.md" }],
    "tasks/archive": [{ name: "T-060-old", dir: true }],
    "tasks/archive/T-060-old": [{ name: "README.md" }],
  };
  const book = emptyBook();
  claim(book, "T-070.2", "s1", { now: t0 });
  claim(book, "T-075.1", "s2", { now: t0 });
  const issues = doctor(md, book, (p) => files[p] ?? null, hours(1), (p) => dirs[p] ?? null).join("\n");
  assert.match(issues, /tasks\/T-070\.9-lac\.md: việc con nằm ngoài thư mục việc cha/);
  assert.match(issues, /T-070\.4: file T-070\.4-thua\.md không có trong ## Việc con của T-070 \(mồ côi\)/);
  assert.match(issues, /T-071\.1-sai\.md: việc con của T-071 nằm trong thư mục của T-070/);
  assert.match(issues, /Mã con T-070\.2 trùng/);
  assert.match(issues, /T-070\.2 nằm trong danh sách con của T-075: sai mã hoặc sai cha/);
  assert.match(issues, /T-060 đã đóng nhưng còn việc con chưa xong: T-060\.2/);
  assert.match(issues, /T-080 cỡ L ở Now nhưng chưa tách việc con/);
  assert.doesNotMatch(issues, /T-070 cỡ L/, "T-070 đã có việc con");
  assert.match(issues, /T-075\.1 đang được phiên s2 giữ nhưng việc cha T-075 không ở Now/);
  assert.doesNotMatch(issues, /T-070\.2 đang được/);
  assert.doesNotMatch(issues, /T-070 ở Now nhưng không phiên nào giữ/, "con đang giữ = cha có người giữ");
  assert.match(issues, /T-080 ở Now nhưng không phiên nào giữ/);
});

test("claim lần hai trong worktree ghi lại worktree và nhánh (trước đây giữ thư mục chính)", () => {
  const b = emptyBook();
  assert.ok(claim(b, "T-039", "s1", { now: t0 }).ok);
  assert.equal(b.claims["T-039"].worktree, null);
  const r = claim(b, "T-039", "s1", { now: hours(1), worktree: "D:/wt/T-039", branch: "feat/T-039-x" });
  assert.match(r.msg, /đã giữ T-039/);
  assert.deepEqual([b.claims["T-039"].worktree, b.claims["T-039"].branch], ["D:/wt/T-039", "feat/T-039-x"]);
  claim(b, "T-039", "s1", { now: hours(2) });
  assert.equal(b.claims["T-039"].worktree, "D:/wt/T-039", "claim không kèm worktree thì giữ nguyên");
});

test("ví dụ trong skill todo và mẫu việc cha khớp với script (T-039)", async () => {
  const { readFileSync: rf } = await import("node:fs");
  const skill = rf(new URL("../.claude/skills/todo/reference.md", import.meta.url), "utf8");
  const line = skill.match(/^\s*`(- \[ \] T-070\.2 [^`]+)`/m)?.[1];
  assert.ok(line, "skill có dòng ví dụ ## Việc con");
  assert.deepEqual(children(`## Việc con\n\n${line}\n`).map((k) => [k.id, k.link, k.blockedBy]), [["T-070.2", "T-070.2-core-fs.md", ["T-070.1"]]]);
  assert.equal(taskIdIn("feat/T-070.2-core-fs"), "T-070.2");
  const tpl = rf(new URL("../todo/tasks/_template-parent.md", import.meta.url), "utf8");
  assert.deepEqual(children(tpl).map((k) => [k.id, k.blockedBy]), [["T-000.1", []], ["T-000.2", ["T-000.1"]]]);
});
