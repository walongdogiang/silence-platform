// Test cho scripts/check-long-files.mjs: chạy script thật trong repo git tạm.
// Chạy: pnpm test:long-files
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-long-files.mjs");

test("job long-files được chọn như mọi job code: chỉ bước so độ dài là riêng của PR", () => {
  const ci = readFileSync(path.join(path.dirname(script), "..", ".github", "workflows", "ci.yml"), "utf8").replaceAll("\r", "");
  const job = /^ {2}long-files:\n((?: {4}.*\n|\n)+)/m.exec(ci)?.[1] ?? "";
  assert.match(job, /check-long-files\.mjs HEAD\^1/);
  // main-state.mjs coi lượt có job nào ngoài `changes` chạy là lượt đã kiểm code, nên job này chạy cho lượt chỉ có
  // ghi chú sẽ che một commit hỏng chưa được kiểm. Bỏ qua trên mọi lượt `main` thì nó không bao giờ xanh, mỗi lần
  // merge phải đọc hết lượt cũ. Vậy điều kiện của job đúng bằng bộ lọc `code`, không theo loại sự kiện.
  assert.match(job, /^ {4}needs: changes$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.code == 'true'$/m);
});

/** `n` dòng khác nhau (để git nhận ra đổi tên), `tag` để thêm dòng mới không trùng dòng cũ. */
const lines = (n, tag = "line") => Array.from({ length: n }, (_, i) => `${tag} ${i}\n`).join("");

function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), "long-files-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, "none"), GIT_CONFIG_NOSYSTEM: "1" };
  // CI của PR đặt GITHUB_HEAD_REF cho cả bước test: không để lọt vào repo tạm.
  delete env.GITHUB_HEAD_REF;
  for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX)$/.test(k)) delete env[k];
  const repo = path.join(root, "repo");
  mkdirSync(repo);
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  };
  const commit = (files, message = "c") => {
    for (const [file, text] of Object.entries(files)) {
      write(file, text);
      git("add", "--", file);
    }
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const check = (args = ["main"], extra = {}) => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: repo, env: { ...env, ...extra }, encoding: "utf8" });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  git("init", "-q", "-b", "main");
  commit({ "README.md": "x\n" });
  return { repo, git, write, commit, check };
}

/** Repo có sẵn `files` trên main, đang đứng ở nhánh `feat`. */
function branch(t, files) {
  const r = setup(t);
  if (Object.keys(files).length) r.commit(files);
  r.git("switch", "-qc", "feat");
  return r;
}

test("file quá 2.000 dòng: thêm 10 dòng đạt, thêm 11 dòng đỏ", (t) => {
  const r = branch(t, { "src/big.ts": lines(2500) });
  r.write("src/big.ts", lines(2500) + lines(10, "new"));
  assert.equal(r.check().status, 0, r.check().out);
  r.write("src/big.ts", lines(2500) + lines(11, "new"));
  const bad = r.check();
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /src\/big\.ts: 2500 → 2511 dòng \(tối đa 2510\)/);
});

test("vượt ngưỡng từ dưới 2.000 dòng", (t) => {
  const r = branch(t, { "a.ts": lines(1900), "b.ts": lines(1995) });
  r.write("a.ts", lines(2000));
  r.write("b.ts", lines(2005));
  assert.equal(r.check().status, 0, r.check().out);
  r.write("a.ts", lines(2001));
  r.write("b.ts", lines(2006));
  const bad = r.check();
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /a\.ts: 1900 → 2001/);
  assert.match(bad.out, /b\.ts: 1995 → 2006/);
});

test("file mới tối đa 2.000 dòng, đã commit hay chưa", (t) => {
  const r = branch(t, {});
  r.write("new.ts", lines(2000));
  assert.equal(r.check().status, 0, r.check().out);
  r.write("new.ts", lines(2001));
  assert.equal(r.check().status, 1, "chưa git add");
  r.git("add", "new.ts");
  assert.equal(r.check().status, 1, "đã git add");
  r.git("commit", "-qm", "new");
  assert.equal(r.check().status, 1, "đã commit");
});

test("đổi tên file dài không tính là file mới", (t) => {
  const r = branch(t, { "old.ts": lines(2500) });
  r.git("mv", "old.ts", "moved.ts");
  r.write("moved.ts", lines(2500) + lines(5, "new"));
  assert.equal(r.check().status, 0, r.check().out);
});

test("rút ngắn, xoá, và file không phải code thì đạt", (t) => {
  const r = branch(t, { "a.ts": lines(2500), "b.ts": lines(2500) });
  r.write("a.ts", lines(2400));
  r.git("rm", "-q", "b.ts");
  r.write("notes.md", lines(5000));
  r.write("data.json", lines(5000));
  assert.equal(r.check().status, 0, r.check().out);
});

test("mọi loại file code đều tính", (t) => {
  const r = branch(t, {});
  const files = ["a.tsx", "b.mjs", "c.cjs", "d.js", "e.jsx", "f.css", "g.rs", "h.html", "i.ps1", "j.sh"];
  for (const f of files) r.write(f, lines(2001));
  const bad = r.check();
  for (const f of files) assert.match(bad.out, new RegExp(`${f.replace(".", "\\.")}: 0 → 2001`), f);
});

test("đổi file không phải code thành file code thì tính là file mới", (t) => {
  const r = branch(t, { "data.md": lines(3000) });
  r.git("mv", "data.md", "data.ts");
  const bad = r.check();
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /data\.ts: 0 → 3000/);
});

test("file xuống dòng kiểu Windows và tên có dấu", (t) => {
  const crlf = (text) => text.replaceAll("\n", "\r\n");
  const r = branch(t, { "dài lắm.ts": lines(2500) });
  r.write("dài lắm.ts", crlf(lines(2500) + lines(10, "new")));
  assert.equal(r.check().status, 0, r.check().out);
  r.write("dài lắm.ts", crlf(lines(2500) + lines(11, "new")));
  const bad = r.check();
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /dài lắm\.ts: 2500 → 2511/);
});

test("dòng cuối không xuống dòng vẫn được đếm", (t) => {
  const r = branch(t, { "a.ts": lines(2500) });
  r.write("a.ts", lines(2500) + lines(10, "new") + "cuối");
  assert.equal(r.check().status, 1, r.check().out);
});

test("mặc định so với origin/main", (t) => {
  const r = setup(t);
  r.commit({ "a.ts": lines(2500) });
  r.git("update-ref", "refs/remotes/origin/main", "HEAD");
  r.commit({ "a.ts": lines(2511) });
  assert.equal(r.check([]).status, 1, r.check([]).out);
});

test("không tính được thì thoát 2, không coi là đạt", (t) => {
  const r = setup(t);
  assert.equal(r.check(["khong-co"]).status, 2);
  assert.equal(r.check([]).status, 2, "không có origin/main");
});

/** `bad` bớt 100 dòng của a.ts và xoá b.ts; commit sau đó sửa tiếp a.ts, nên gỡ `bad` không còn khớp từng byte. */
function broken(t) {
  const r = setup(t);
  r.commit({ "a.ts": lines(2500), "b.ts": lines(2300, "other") });
  r.git("rm", "-q", "b.ts");
  const bad = r.commit({ "a.ts": lines(2400) }, "bad");
  r.commit({ "a.ts": "sua sau\n" + lines(2400).slice("line 0\n".length) }, "later");
  const restore = (extra = 0) => {
    r.write("a.ts", "sua sau\n" + lines(2500 + extra).slice("line 0\n".length));
    r.write("b.ts", lines(2300, "other"));
  };
  return { ...r, bad, restore };
}

test("nhánh revert/<sha> được trả lại số dòng commit đó đã bớt, cộng 10", (t) => {
  const r = broken(t);
  r.git("switch", "-qc", `revert/${r.bad}`);
  r.restore();
  assert.equal(r.check().status, 0, r.check().out);
  r.restore(10);
  assert.equal(r.check().status, 0, r.check().out);
  r.restore(11);
  const over = r.check();
  assert.equal(over.status, 1, over.out);
  assert.match(over.out, /a\.ts: 2400 → 2511 dòng \(tối đa 2510\)/);
});

test("gỡ được cả khi file đã đổi tên sau commit bị gỡ", (t) => {
  const r = broken(t);
  r.git("mv", "a.ts", "z.ts");
  r.git("commit", "-qm", "rename");
  r.git("switch", "-qc", `revert/${r.bad}`);
  r.write("z.ts", "sua sau\n" + lines(2500).slice("line 0\n".length));
  assert.equal(r.check().status, 0, r.check().out);
});

test("CI đứng ở commit rời: tên nhánh đọc từ GITHUB_HEAD_REF", (t) => {
  const r = broken(t);
  r.git("switch", "-q", "--detach");
  r.restore();
  assert.equal(r.check(["main"], { GITHUB_HEAD_REF: `revert/${r.bad}` }).status, 0);
  assert.equal(r.check(["main"]).status, 1);
});

test("không phải nhánh gỡ, hoặc commit ngoài lịch sử main, thì không được thêm", (t) => {
  const r = broken(t);
  r.git("switch", "-qc", "feat");
  r.restore();
  assert.equal(r.check().status, 1, r.check().out);
  r.git("switch", "-qc", `revert/${"0".repeat(40)}`);
  assert.equal(r.check().status, 1, r.check().out);
});
