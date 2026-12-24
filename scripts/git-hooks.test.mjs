// Test cho .githooks/post-merge và post-rewrite: pull thật trong repo tạm, với `pnpm` giả chỉ ghi lại lần gọi.
// Cuối file: scripts/install-hooks.mjs chỉ cảnh báo khi core.hooksPath không trỏ tới .githooks của repo.
// Chạy: pnpm test:git-hooks
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const hooks = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".githooks").replaceAll("\\", "/");

/** Repo `up` (nơi có commit mới) và `work` (nơi pull, đã bật hook). `pull()` trả mã thoát, log và số lần gọi pnpm. */
function setup(t, { installExit = 0, installed = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "git-hooks-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const bin = path.join(root, "bin");
  const calls = path.join(root, "calls.txt");
  mkdirSync(bin);
  // Ghi thư mục chạy và GIT_DIR: hook phải đứng ở gốc worktree và không để lọt biến của git.
  writeFileSync(path.join(bin, "pnpm"), `#!/bin/sh\necho "$* dir=$(basename "$PWD") gitdir=$GIT_DIR" >> "$CALLS"\nexit ${installExit}\n`);
  chmodSync(path.join(bin, "pnpm"), 0o755);

  const env = { ...process.env, CALLS: calls.replaceAll("\\", "/"), GIT_CONFIG_GLOBAL: path.join(root, "none"), GIT_CONFIG_NOSYSTEM: "1" };
  for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX)$/.test(k)) delete env[k];
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  env[pathKey] = bin + path.delimiter + env[pathKey];

  const run = (cwd, ...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env, encoding: "utf8" });
  const git = (cwd, ...args) => {
    const r = run(cwd, ...args);
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r;
  };
  const up = path.join(root, "up");
  const work = path.join(root, "work");
  const commit = (cwd, file, text = String(Math.random())) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-qm", file);
  };
  mkdirSync(up);
  git(up, "init", "-q", "-b", "main");
  commit(up, "package.json", "{}");
  git(root, "clone", "-q", up, work);
  git(work, "config", "core.hooksPath", hooks);
  if (installed) mkdirSync(path.join(work, "node_modules"));

  const count = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);
  const pull = (...args) => {
    const r = run(work, "pull", "-q", ...args);
    return { status: r.status, log: r.stderr, calls: count() };
  };
  return { up, work, env, commit, git, pull, count };
}

for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "apps/studio/package.json"]) {
  test(`pull đổi ${file}: chạy pnpm install một lần ở gốc repo, báo một dòng`, (t) => {
    const r = setup(t);
    r.commit(r.up, file);
    const p = r.pull();
    assert.equal(p.status, 0);
    assert.deepEqual(p.calls, ["install dir=work gitdir="]);
    assert.equal(p.log.match(/post-merge:/g)?.length, 1, p.log);
  });
}

test("pull không đổi thư viện, và pull khi không có gì mới: im lặng", (t) => {
  const r = setup(t);
  r.commit(r.up, "pnpm-lock.yaml");
  assert.equal(r.pull().calls.length, 1);
  // Không có gì mới: ORIG_HEAD vẫn là của lần pull trước, hook không được cài lại.
  for (const file of [null, "src/a.ts"]) {
    if (file) r.commit(r.up, file);
    const p = r.pull();
    assert.equal(p.status, 0);
    assert.equal(p.calls.length, 1);
    assert.doesNotMatch(p.log, /post-merge/);
  }
});

test("cài lỗi: pull vẫn thành công, nhắc đóng Studio rồi chạy lại", (t) => {
  const r = setup(t, { installExit: 1 });
  r.commit(r.up, "pnpm-lock.yaml");
  const p = r.pull();
  assert.equal(p.status, 0);
  assert.match(p.log, /CHƯA cài được.*Studio.*pnpm install/);
});

test("pull tạo merge commit: commit riêng ở máy không che mất thay đổi thư viện", (t) => {
  const r = setup(t);
  r.commit(r.work, "mine.txt");
  r.commit(r.up, "pnpm-lock.yaml");
  const p = r.pull("--no-rebase", "--no-edit");
  assert.equal(p.status, 0, p.log);
  assert.equal(p.calls.length, 1);
});

test("pull --rebase: có hay không có commit riêng đều cài đúng một lần", (t) => {
  const r = setup(t);
  r.commit(r.up, "pnpm-lock.yaml");
  assert.equal(r.pull("--rebase").calls.length, 1);
  r.commit(r.work, "mine.txt");
  r.commit(r.up, "src/a.ts");
  assert.equal(r.pull("--rebase").calls.length, 1);
  r.commit(r.up, "pnpm-lock.yaml");
  assert.equal(r.pull("--rebase").calls.length, 2);
});

test("commit --amend không cài; worktree chưa có node_modules thì không tự cài", (t) => {
  const r = setup(t);
  r.commit(r.up, "pnpm-lock.yaml");
  assert.equal(r.pull().calls.length, 1);
  r.git(r.work, "commit", "-q", "--amend", "-m", "x");
  assert.equal(r.count().length, 1);

  const fresh = setup(t, { installed: false });
  fresh.commit(fresh.up, "pnpm-lock.yaml");
  assert.equal(fresh.pull().calls.length, 0);
});

test("merge trong worktree phụ: cài ở chính worktree đó", (t) => {
  const r = setup(t);
  r.git(r.work, "worktree", "add", "-q", "-b", "task", "../wt");
  const wt = path.join(r.work, "..", "wt");
  mkdirSync(path.join(wt, "node_modules"));
  r.commit(r.up, "pnpm-lock.yaml");
  r.git(r.work, "fetch", "-q");
  r.git(wt, "merge", "-q", "origin/main");
  assert.deepEqual(r.count(), ["install dir=wt gitdir="]);
});

test("install-hooks: đường dẫn đầy đủ tới .githooks của repo thì im lặng, chỗ khác thì cảnh báo", (t) => {
  const r = setup(t);
  r.commit(r.work, ".githooks/pre-push", "#!/bin/sh\n");
  r.git(r.work, "worktree", "add", "-q", "-b", "task", "../wt");
  const wt = path.join(r.work, "..", "wt");
  const script = fileURLToPath(new URL("install-hooks.mjs", import.meta.url));
  const install = (cwd, hooksPath) => {
    r.git(r.work, "config", "core.hooksPath", hooksPath);
    const p = spawnSync(process.execPath, [script], { cwd, env: r.env, encoding: "utf8" });
    assert.equal(p.status, 0, p.stderr);
    assert.equal(r.git(r.work, "config", "core.hooksPath").stdout.trim(), hooksPath, "không ghi đè");
    return p.stderr;
  };
  for (const cwd of [r.work, wt]) {
    assert.equal(install(cwd, path.join(r.work, ".githooks")), "");
    assert.match(install(cwd, hooks), /có thể không chạy/); // .githooks của repo khác
    assert.match(install(cwd, path.join(r.work, "missing", ".githooks")), /có thể không chạy/);
  }
  assert.equal(install(wt, path.join(wt, ".githooks")), "");
  rmSync(path.join(r.work, ".githooks"), { recursive: true });
  assert.match(install(wt, path.join(r.work, ".githooks")), /có thể không chạy/); // thư mục hook đã mất
});
