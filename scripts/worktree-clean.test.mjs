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

// T-363: dọn trên repo git tạm có worktree thật. Sổ nằm trong .git của repo tạm nên sổ thật không bị đụng.
import { describe as group, after } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, realpathSync, renameSync, symlinkSync, utimesSync } from "node:fs";
import { cleanWorktrees } from "./worktree-clean.mjs";

const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const HOUR = 3_600_000;
const ago = (h) => new Date(Date.now() - h * HOUR);

/** Repo tạm + một worktree nhánh fix/w1 (không có commit riêng) của chat "old", im `idle` giờ; HEAD đổi lần cuối `head` giờ trước. */
function repo({ idle = 5, head = 6, inside = false, owner = {} } = {}) {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "wt-clean-")));
  made.push(root);
  const dir = path.join(root, "r");
  const g = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  for (const f of ["AGENTS.md", "docs/a.md", "zz.md"]) writeFileSync(path.join(dir, f), "x\n");
  writeFileSync(path.join(dir, ".gitignore"), "node_modules\n.claude\n");
  g("init", "-q", "-b", "main");
  g("add", "AGENTS.md", "docs/a.md", "zz.md", ".gitignore");
  g("commit", "-qm", "x");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  const wt = inside ? path.join(dir, ".claude", "worktrees", "w1") : path.join(root, "r-worktrees", "w1");
  g("worktree", "add", "-q", "-b", "fix/w1", wt);
  const headFile = path.join(dir, ".git", "worktrees", "w1", "HEAD");
  utimesSync(headFile, ago(head), ago(head));
  const p = wt.replaceAll("\\", "/");
  const book = { claims: {}, sessions: {}, moved: {}, master: null, worktrees: { [p.toLowerCase()]: { path: p, session: "old", chat: "old", branch: "fix/w1", lastSeen: ago(idle).toISOString(), ...owner } } };
  const file = path.join(dir, ".git", "todo-claims.json");
  writeFileSync(file, JSON.stringify(book));
  const branches = () => g("branch", "--format=%(refname:short)").trim().split(/\r?\n/);
  return { root, dir, wt, home: path.dirname(wt), g, headFile, branches, clean: (o = {}) => cleanWorktrees({ cwd: dir, ...o }) };
}
const files = (wt) => ["AGENTS.md", "docs/a.md", "zz.md", ".git"].filter((f) => existsSync(path.join(wt, f)));

group("T-363: worktree được app cấp lại cho chat khác", () => {
  test("HEAD đổi sau lần cuối chủ trong sổ hoạt động → giữ", () => {
    const r = repo({ idle: 5, head: 0 });
    const [res] = r.clean();
    assert.equal(res.action, "keep");
    assert.match(res.why, /chat khác/);
    assert.equal(files(r.wt).length, 4);
  });

  test("nhánh khác nhánh chủ cũ đã ghi → giữ, dù chủ cũ còn hoạt động ở nơi khác sau đó", () => {
    const r = repo({ idle: 5, head: 6, owner: { branch: "feat/cu" } });
    assert.equal(r.clean()[0].action, "keep");
    assert.equal(files(r.wt).length, 4);
  });

  test("chủ im, không ai mở lại → vẫn dọn cả thư mục lẫn nhánh; liên kết node_modules không kéo theo dữ liệu thật", () => {
    const r = repo();
    const store = path.join(r.root, "store");
    mkdirSync(store);
    writeFileSync(path.join(store, "k"), "1");
    mkdirSync(path.join(r.wt, "node_modules"));
    symlinkSync(store, path.join(r.wt, "node_modules", "x"), "junction");
    const [res] = r.clean();
    assert.equal(res.done, true);
    assert.deepEqual(readdirSync(r.home), []);
    assert.deepEqual(r.branches(), ["main"]);
    assert.ok(existsSync(path.join(store, "k")));
  });

  test("phiên gọi là chủ thì giờ đổi HEAD không giữ lại worktree đã merge của chính nó", () => {
    assert.equal(act({ mergedHeads: ["aaa"], reused: true, mine: true }), "remove");
    assert.equal(act({ mergedHeads: ["aaa"], reused: true }), "keep");
  });
});

group("T-363: xoá không được dừng nửa chừng trong im lặng", () => {
  test("đường dẫn quá dài trong node_modules (git worktree remove hỏng nửa chừng trên Windows) → dọn sạch", () => {
    const r = repo();
    const deep = path.join(r.wt, "node_modules", "a".repeat(120), "b".repeat(120));
    mkdirSync(deep, { recursive: true });
    writeFileSync(path.join(deep, "f.js"), "1");
    const [res] = r.clean();
    assert.equal(res.done, true, res.why);
    assert.deepEqual(readdirSync(r.home), []);
  });

  test("một chương trình đang mở file trong thư mục → giữ, còn nguyên mọi file", { skip: process.platform !== "win32" && "chỉ Windows khoá file đang mở" }, async () => {
    const r = repo();
    const cmd = `$f=[IO.File]::Open('${path.join(r.wt, "docs", "a.md")}','Open','Read','Read'); 'ready'; [Console]::In.ReadLine() | Out-Null; $f.Close()`;
    const p = spawn("powershell", ["-NoProfile", "-Command", cmd], { stdio: ["pipe", "pipe", "ignore"] });
    try {
      await new Promise((ok) => p.stdout.once("data", ok));
      const [res] = r.clean();
      assert.equal(res.action, "keep");
      assert.match(res.why, /chưa xoá gì/);
      assert.equal(files(r.wt).length, 4);
      assert.deepEqual(r.branches(), ["fix/w1", "main"]);
    } finally {
      const closed = new Promise((ok) => p.once("close", ok));
      p.stdin.end("\n");
      await closed;
    }
    assert.equal(r.clean()[0].done, true, "hết bị giữ thì lần sau dọn được");
  });

  test("xoá dở (vd bị ngắt) → báo rõ còn sót ở đâu; lần chạy sau xoá nốt", () => {
    const r = repo();
    const [res] = r.clean({
      rm: () => {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      },
    });
    assert.equal(res.done, true);
    assert.equal(existsSync(r.wt), false);
    const [line] = describe([res]);
    assert.match(line, /chưa xoá hết/);
    assert.match(line, /w1\.removing-/);
    // Tiến trình này còn sống nên phần sót của nó chưa bị đụng; đổi sang pid đã chết như khi script đã thoát.
    const dead = execFileSync(process.execPath, ["-p", "process.pid"], { encoding: "utf8" }).trim();
    assert.equal(r.clean().length, 0);
    renameSync(res.left, path.join(r.home, `w1.removing-${dead}`));
    assert.equal(r.clean()[0].done, true);
    assert.deepEqual(readdirSync(r.home), []);
  });

  test("worktree bị khoá bằng git worktree lock → trả thư mục về chỗ cũ, còn nguyên", () => {
    const r = repo();
    r.g("worktree", "lock", r.wt);
    assert.equal(r.clean()[0].action, "keep");
    assert.equal(files(r.wt).length, 4);
    assert.deepEqual(readdirSync(r.home), ["w1"]);
  });

  test("worktree nằm trong thư mục chính đã mất .git → không đọc nhầm trạng thái của thư mục chính, giữ và nói là hỏng", () => {
    const r = repo({ inside: true });
    rmSync(path.join(r.wt, ".git"));
    writeFileSync(path.join(r.wt, "viec-do.md"), "chưa lưu");
    const [res] = r.clean();
    assert.equal(res.action, "keep");
    assert.match(res.why, /mất file \.git/);
    assert.ok(existsSync(path.join(r.wt, "viec-do.md")));
  });
});
