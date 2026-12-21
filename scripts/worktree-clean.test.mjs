// Test cho decide() và parseWorktrees() trong scripts/worktree-clean.mjs. Chạy: pnpm test:worktree-clean
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, parseWorktrees, describe } from "./worktree-clean.mjs";

const base = { isMain: false, isCwd: false, branch: "feat/T-1-x", head: "aaa", dirty: false, ahead: 3, mergedHeads: [], heldBy: null, known: true };
const act = (over) => decide({ ...base, ...over }).action;

test("PR squash merge: đầu nhánh đúng là commit cuối của PR đã merge thì dọn (lỗi cũ: ahead > 0 nên không bao giờ dọn)", () => {
  assert.equal(act({ mergedHeads: ["aaa"] }), "remove");
});

test("nhánh có commit mới sau khi PR merge thì giữ", () => {
  assert.equal(act({ head: "bbb", mergedHeads: ["aaa"] }), "keep");
});

test("PR chưa merge, còn commit ngoài main thì giữ", () => {
  assert.equal(act({}), "keep");
  assert.match(decide(base).why, /3 commit chưa lên main/);
});

test("không đo được commit ngoài main (và không có PR merge) thì giữ", () => {
  assert.equal(act({ ahead: null }), "keep");
});

test("không có commit ngoài main: chỉ dọn khi biết chủ (chủ đã im); không rõ chủ thì giữ", () => {
  assert.equal(act({ ahead: 0 }), "remove");
  assert.equal(act({ ahead: 0, known: false }), "keep");
});

test("T-190: worktree trống do chính phiên gọi tạo/đang giữ thì giữ; PR đã merge của chính nó vẫn dọn", () => {
  assert.equal(act({ ahead: 0, mine: true }), "keep");
  assert.match(decide({ ...base, ahead: 0, mine: true }).why, /phiên này/);
  assert.equal(act({ ahead: 3, head: "aaa", mergedHeads: ["aaa"], mine: true }), "remove");
});

test("không bao giờ dọn: thư mục chính, thư mục phiên đang đứng, có thay đổi chưa commit, chat/việc khác giữ, tách HEAD", () => {
  const merged = { mergedHeads: ["aaa"], ahead: 0 };
  assert.equal(act({ ...merged, isMain: true }), "keep");
  assert.equal(act({ ...merged, isCwd: true }), "keep");
  assert.equal(act({ ...merged, dirty: true }), "keep");
  assert.equal(act({ ...merged, dirty: null }), "keep");
  assert.equal(act({ ...merged, heldBy: "việc T-9" }), "keep");
  assert.equal(act({ ...merged, branch: null }), "keep");
});

test("parseWorktrees: thư mục chính đứng đầu, đọc nhánh và commit, nhận cả đường dẫn Windows", () => {
  const text = [
    "worktree D:/r/main\nHEAD aaa\nbranch refs/heads/main",
    "worktree D:\\r\\wt\\T-1\nHEAD bbb\nbranch refs/heads/feat/T-1-x",
    "worktree D:/r/wt/det\nHEAD ccc\ndetached",
  ].join("\n\n") + "\n";
  assert.deepEqual(parseWorktrees(text), [
    { path: "D:/r/main", head: "aaa", branch: "main" },
    { path: "D:/r/wt/T-1", head: "bbb", branch: "feat/T-1-x" },
    { path: "D:/r/wt/det", head: "ccc", branch: null },
  ]);
});

test("describe: một dòng cho mỗi worktree, nói rõ đã dọn hay giữ vì sao", () => {
  const out = describe([
    { path: "D:/r/wt/T-1", branch: "feat/T-1-x", action: "remove", why: "PR đã merge", done: true },
    { path: "D:/r/wt/T-2", branch: "feat/T-2", action: "keep", why: "phiên này đang đứng trong đó", done: false },
  ]);
  assert.match(out[0], /Đã dọn T-1 và nhánh feat\/T-1-x/);
  assert.match(out[1], /Giữ T-2: phiên này đang đứng trong đó/);
});

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isLeftover } from "./worktree-clean.mjs";

test("isLeftover: chỉ còn thư mục rỗng/node_modules là xác; có file thường hoặc .git thì không", () => {
  const root = mkdtempSync(path.join(tmpdir(), "wt-clean-"));
  try {
    const skeleton = path.join(root, "a");
    mkdirSync(path.join(skeleton, "apps"), { recursive: true });
    mkdirSync(path.join(skeleton, "node_modules", "x"), { recursive: true });
    writeFileSync(path.join(skeleton, "node_modules", "x", "f.js"), "1"); // file trong node_modules không tính
    assert.equal(isLeftover(skeleton), true);
    writeFileSync(path.join(skeleton, "apps", "work.ts"), "uncommitted?");
    assert.equal(isLeftover(skeleton), false);
    const live = path.join(root, "b");
    mkdirSync(live);
    writeFileSync(path.join(live, ".git"), "gitdir: x");
    assert.equal(isLeftover(live), false);
    assert.equal(isLeftover(path.join(root, "missing")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

import { ownership } from "./worktree-clean.mjs";

test("T-190 ownership: chủ là phiên gọi hoặc phiên gọi đang claim worktree → mine; chủ khác chưa im → heldBy", () => {
  const now = new Date();
  const recent = now.toISOString();
  const key = "d:/r/wt/t-1";
  const book = {
    claims: {},
    sessions: {},
    worktrees: { [key]: { path: "D:/r/wt/T-1", chat: null, session: "S", branch: "chore/T-1-x", lastSeen: recent, state: "running" } },
  };
  assert.deepEqual(ownership(book, key, "S"), { heldBy: null, mine: true }, "worktree vừa tạo, chưa claim");
  assert.equal(ownership(book, key, null).mine, false);
  assert.match(ownership(book, key, null).heldBy, /chat S/, "không --session: chủ chưa im thì giữ (như cũ)");
  assert.match(ownership(book, key, "X").heldBy, /chat S/);
  const claimed = { claims: { "T-1": { session: "S", worktree: "D:/r/wt/T-1" } }, sessions: {}, worktrees: {} };
  assert.deepEqual(ownership(claimed, key, "S"), { heldBy: null, mine: true }, "phiên gọi đang giữ việc ở worktree này");
  assert.match(ownership(claimed, key, "X").heldBy, /việc T-1/);
  assert.deepEqual(ownership({ claims: {}, worktrees: {} }, key, "S"), { heldBy: null, mine: false });
});
