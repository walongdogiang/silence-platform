// Test cho scripts/pr-review.mjs: không gọi AI thật. Chạy: pnpm test:pr-merge
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { addReply, addRound, buildPrompt, combine, MAX_BLOCKING_ROUNDS, readClaude, readCodex, roundsOf, verdict } from "./pr-review.mjs";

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

test("kết luận chỉ cho đúng commit; lỗi nhỏ không cản; lỗi nặng phải sửa; quá số vòng hoặc nới quyền thì hỏi user", () => {
  assert.equal(verdict([], "s1").state, "none");
  assert.equal(verdict([round("s1")], "s2").state, "none");
  assert.equal(verdict([round("s1", { findings: [bug({ severity: "minor" })] })], "s1").state, "pass");
  assert.equal(verdict([round("s1", { findings: [bug()] })], "s1").state, "fix");
  assert.deepEqual(verdict([round("s1", { needsUser: ["x"] })], "s1").items, ["x"]);
  const many = Array.from({ length: MAX_BLOCKING_ROUNDS + 1 }, (_, i) => round(`s${i}`, { findings: [bug()] }));
  assert.equal(verdict(many, many.at(-1).sha).state, "ask");
  // Commit đẩy thêm mà không có lỗi nặng (sửa CI, ghép main) không tính vào số vòng.
  const quiet = [round("a"), round("b"), round("c"), round("d", { findings: [bug()] })];
  assert.equal(verdict(quiet, "d").state, "fix");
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
});
