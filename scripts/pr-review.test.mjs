// Test cho scripts/pr-review.mjs: không gọi AI thật. Chạy: pnpm test:pr-merge
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { addDecision, addReply, addRound, buildPrompt, combine, describeRound, exhausted, MAX_BLOCKING_ROUNDS, readClaude, readCodex, roundsOf, verdict } from "./pr-review.mjs";
import { readCodexUsage, toUsage, usageReminder } from "./pr-review-usage.mjs";

const bug = (over = {}) => ({ severity: "blocking", file: "a.ts", line: 1, problem: "sai", scenario: "khi", ...over });
const answer = (over = {}) => ({ summary: "", findings: [], needsUser: [], couldNotCheck: [], ...over });
const round = (sha, over = {}) => ({ sha, by: ["claude"], note: null, findings: [], needsUser: [], couldNotCheck: [], ...over });
const lines = (...l) => l.map((x) => JSON.stringify(x)).join("\n");

test("Codex: lấy câu trả lời cuối và đếm lệnh đọc chạy được", () => {
  const cmd = (exit_code) => ({ type: "item.completed", item: { type: "command_execution", exit_code } });
  const say = (text) => ({ type: "item.completed", item: { type: "agent_message", text } });
  const out = `cảnh báo không phải JSON\n${lines(say("đang đọc"), cmd(0), cmd(1), cmd(null), say(JSON.stringify(answer({ findings: [bug()] }), null, 1)))}`;
  assert.deepEqual(readCodex(out), { result: answer({ findings: [bug()] }), reads: 1 });
  assert.deepEqual(readCodex(""), { result: null, reads: 0 });
});

test("Claude: lấy structured_output và đếm lần đọc không lỗi", () => {
  const use = (id, name) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name }] } });
  const res = (id, is_error) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error }] } });
  const end = { type: "result", is_error: false, structured_output: answer() };
  assert.deepEqual(readClaude(lines(use("1", "Read"), res("1"), use("2", "Grep"), res("2", true), use("3", "StructuredOutput"), res("3"), end)), { result: answer(), reads: 1 });
  assert.equal(readClaude(lines({ ...end, is_error: true })).result, null);
});

test("soát hỏng không phải là đạt: không đọc file nào, sai mẫu, hoặc Claude lỗi", () => {
  const good = { result: answer(), reads: 3 };
  assert.equal(combine({ result: answer(), reads: 0 }, good).ok, false);
  assert.equal(combine({ result: { findings: [] }, reads: 3 }, good).ok, false);
  assert.equal(combine({ result: null, reads: 3 }, good).ok, false);
  assert.equal(combine({ error: "hết hạn mức" }, good).ok, false);
});

test("Codex hỏng thì Claude là đủ, có ghi chú; cả hai được thì gộp lỗi của cả hai", () => {
  const claude = { result: answer({ findings: [bug()] }), reads: 2 };
  const alone = combine(claude, { result: answer({ findings: [bug({ file: "b.ts" })] }), reads: 0 });
  assert.deepEqual([alone.ok, alone.by, alone.findings.map((f) => f.file)], [true, ["claude"], ["a.ts"]]);
  assert.match(alone.note, /không đọc được file nào/);
  const both = combine(claude, { result: answer({ findings: [bug({ file: "b.ts" })], needsUser: ["nới quyền"] }), reads: 1 });
  assert.deepEqual([both.by, both.findings.map((f) => `${f.by}:${f.file}`), both.needsUser, both.note], [["claude", "codex"], ["claude:a.ts", "codex:b.ts"], ["nới quyền"], null]);
});

test("in dòng nhắc hạn mức Codex khi có", () => {
  assert.ok(describeRound(round("abc", { remind: "NHẮC USER: 96%" })).includes("NHẮC USER: 96%"));
  assert.equal(describeRound(round("abc", { remind: null })).length, 1);
});

test("kết luận chỉ cho đúng commit; lỗi nhỏ không cản; lỗi nặng phải sửa; quá số vòng hoặc nới quyền thì hỏi user", () => {
  assert.equal(verdict([], "s1").state, "none");
  assert.equal(verdict([round("s1")], "s2").state, "none");
  assert.equal(verdict([round("s1", { findings: [bug({ severity: "minor" })] })], "s1").state, "pass");
  assert.equal(verdict([round("s1", { findings: [bug()] })], "s1").state, "fix");
  assert.deepEqual(verdict([round("s1", { needsUser: ["x"] })], "s1").items, ["x"]);
  const many = Array.from({ length: MAX_BLOCKING_ROUNDS }, (_, i) => round(`s${i}`, { findings: [bug()] }));
  assert.equal(verdict(many, many.at(-1).sha).state, "ask");
  assert.equal(verdict(many.slice(0, -1), many.at(-2).sha).state, "fix");
  // Commit đẩy thêm mà không có lỗi nặng (sửa CI, ghép main) không tính vào số vòng.
  const quiet = [round("a"), round("b"), round("c"), round("d", { findings: [bug()] })];
  assert.equal(verdict(quiet, "d").state, "fix");
});

test("hết số vòng vá: chặn commit mới; báo nhầm được soát lại một lần; quyết định của user đếm lại từ đầu", () => {
  const bad = (sha, over) => round(sha, { findings: [bug()], ...over });
  assert.equal(exhausted([], "a"), false);
  assert.equal(exhausted([bad("a")], "b"), false);
  assert.equal(exhausted([bad("a"), bad("b")], "c"), true);
  // Vòng cuối sạch thì commit sau (sửa CI) vẫn được soát.
  assert.equal(exhausted([bad("a"), bad("b"), round("c")], "d"), false);
  assert.equal(exhausted([bad("a"), bad("b", { reply: "báo nhầm" })], "b"), false);
  assert.equal(exhausted([bad("a"), bad("b", { reply: "đã sửa" })], "c"), true);
  assert.equal(exhausted([bad("a"), bad("b", { reply: "báo nhầm" }), bad("b", { reply: "vẫn báo nhầm" })], "b"), true);
  // Báo nhầm ở một commit mới sau vòng sạch: đếm đã quá 2 vẫn được soát lại một lần.
  assert.equal(exhausted([bad("a"), bad("b", { reply: "báo nhầm" }), round("b"), bad("c", { reply: "báo nhầm" })], "c"), false);
  const decided = [bad("a"), bad("b", { decision: "bỏ phần đọc lệnh" })];
  assert.equal(exhausted(decided, "c"), false);
  assert.equal(verdict([...decided, bad("c")], "c").state, "fix");
  assert.equal(verdict([...decided, bad("c"), bad("d")], "d").state, "ask");
});

test("sổ: ghi vòng, trả lời làm vòng đó hết hiệu lực, PR cũ bị xoá", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pr-gate-"));
  try {
    const file = path.join(dir, "pr-gate.json");
    assert.equal(addReply(file, "7", "x"), false);
    addRound(file, "1", round("old"), new Date("2026-01-01"));
    addRound(file, "7", round("s1", { findings: [bug()] }), new Date("2026-06-01"));
    assert.deepEqual(roundsOf(file, "1"), []);
    assert.equal(verdict(roundsOf(file, "7"), "s1").state, "fix");
    assert.equal(addReply(file, "7", "báo nhầm vì …"), true);
    assert.equal(verdict(roundsOf(file, "7"), "s1").state, "none");
    // Chưa hết số vòng thì chưa có gì để user chọn: không ghi, để chat không tự đếm lại từ đầu.
    assert.equal(addDecision(file, "7", "làm lại gọn hơn"), false);
    addRound(file, "7", round("s2", { findings: [bug()] }), new Date("2026-06-01"));
    assert.equal(addDecision(file, "7", "làm lại gọn hơn"), true);
    assert.equal(roundsOf(file, "7")[1].decision, "làm lại gọn hơn");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lời nhắc: có diff; vòng sau có lỗi nặng vòng trước và lời trả lời", () => {
  const first = buildPrompt({ message: "feat: x", diff: "+dòng mới" });
  assert.match(first, /\+dòng mới/);
  assert.doesNotMatch(first, /earlier_findings/);
  const again = buildPrompt({ message: "m", diff: "d", earlier: { findings: [bug({ problem: "lỗi cũ" }), bug({ severity: "minor", problem: "nhỏ" })], reply: "đã sửa" } });
  assert.match(again, /lỗi cũ/);
  assert.match(again, /đã sửa/);
  assert.doesNotMatch(again, /"nhỏ"/);
  assert.match(buildPrompt({ message: "m", diff: "d", earlier: { findings: [bug()], decision: "giữ giới hạn này" } }), /<user_decision>\ngiữ giới hạn này/);
});

const limits = (primary, secondary = null) => ({ rateLimits: { primary: { usedPercent: primary, resetsAt: 1801214503 }, secondary } });
const who = { account: { email: "a@example.com" } };

test("nhắc từ 95%, kèm tên tài khoản; dưới ngưỡng hoặc không đọc được thì im", () => {
  assert.equal(usageReminder(toUsage(limits(94), who)), null);
  assert.equal(usageReminder(null), null);
  assert.match(usageReminder(toUsage(limits(95), who)), /a@example\.com đã dùng 95%.*codex login/);
  assert.match(usageReminder(toUsage(limits(100), null)), /không rõ tên/);
});

test("lấy khung giờ dùng nhiều nhất; không có số thì null", () => {
  assert.equal(toUsage(limits(10, { usedPercent: 97, resetsAt: null }), who).usedPercent, 97);
  assert.equal(toUsage({ rateLimits: null }, who), null);
  assert.equal(toUsage(null, who), null);
});

/** Codex giả: trả lời từng yêu cầu theo `answers`; thiếu thì im. */
const fake = (answers) => () => {
  const c = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stdin = new EventEmitter();
  c.kill = () => {};
  c.stdin.write = (l) => {
    const { id, method } = JSON.parse(l);
    if (method in answers) queueMicrotask(() => c.stdout.emit("data", `${JSON.stringify({ id, ...answers[method] })}\n`));
  };
  return c;
};

test("đọc từ Codex; lỗi, im lặng hoặc chưa cài thì null chứ không treo", async () => {
  const ok = { initialize: { result: {} }, "account/rateLimits/read": { result: limits(96) }, "account/read": { result: who } };
  assert.deepEqual(await readCodexUsage("codex", { run: fake(ok) }), { usedPercent: 96, resetsAt: 1801214503000, account: "a@example.com" });
  assert.equal(await readCodexUsage("codex", { run: fake({ ...ok, "account/rateLimits/read": { error: { message: "chưa đăng nhập" } } }) }), null);
  assert.equal(await readCodexUsage("codex", { run: fake({}), limitMs: 20 }), null);
  assert.equal(await readCodexUsage(null), null);
});
