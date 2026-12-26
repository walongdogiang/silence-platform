// Test ghi sổ giữ việc khi nhiều tiến trình cùng chạy (T-318) và đường dẫn chủ worktree (T-284). Chạy: pnpm test:todo
// Mọi test chạy bản chép của scripts/ trong một repo git tạm: script tìm sổ theo chỗ nó nằm, nên sổ thật không bị đụng.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function tempDir(prefix) {
  const d = realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(d);
  return d;
}

/** Repo git tạm có scripts/ riêng → { dir, file: sổ, book(), left(): thứ còn sót cạnh sổ }. */
function sandbox() {
  const dir = tempDir("todo-store-");
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  mkdirSync(path.join(dir, "scripts"));
  for (const f of readdirSync(here)) if (/^(todo|worktree-clean).*\.mjs$/.test(f) && !f.endsWith(".test.mjs")) copyFileSync(path.join(here, f), path.join(dir, "scripts", f));
  const git = path.join(dir, ".git");
  const file = path.join(git, "todo-claims.json");
  return {
    dir,
    file,
    book: () => JSON.parse(readFileSync(file, "utf8")),
    left: () => readdirSync(git).filter((n) => n.startsWith("todo-claims.json.")),
  };
}

/** Chạy một script của repo tạm; trả { code, out, ms }. `input` = JSON hook ở stdin. */
function run(sb, args, { input = "", env = {}, cwd = sb.dir } = {}) {
  return new Promise((resolve) => {
    const t = Date.now();
    const p = spawn(process.execPath, args.map((a, i) => (i ? a : path.join(sb.dir, "scripts", a))), { cwd, env: { ...process.env, ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code, signal) => resolve({ code, signal, out, ms: Date.now() - t }));
    p.stdin.on("error", () => {});
    p.stdin.end(input);
  });
}

const claimCmd = (sb, task, session, opt) => run(sb, ["todo-claims.mjs", "claim", task, "--session", session], opt);
const hook = (sb, kind, session, extra = {}, opt = {}) =>
  run(sb, ["todo-hook.mjs", kind], { ...opt, input: JSON.stringify({ session_id: session, cwd: sb.dir, tool_name: "Bash", tool_input: { command: "ls" }, ...extra }) });

/** Env nạp một đoạn mã vào tiến trình con trước script (để dựng lỗi của hệ điều hành). */
function preload(sb, code) {
  const f = path.join(sb.dir, `preload-${made.length}-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(f, `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";\nconst real = fs.renameSync; const isBook = (to) => String(to).endsWith("todo-claims.json");\n${code}\nsyncBuiltinESMExports();\n`);
  return { NODE_OPTIONS: `--import=${pathToFileURL(f).href}` };
}

/** Dựng khoá do tiến trình `pid` giữ từ `ms` trước. */
function heldLock(sb, pid, ms) {
  mkdirSync(`${sb.file}.lock`);
  writeFileSync(path.join(`${sb.file}.lock`, `${pid}-${Date.now() - ms}-abc`), "");
}

/** pid chắc chắn đã chết. */
function deadPid() {
  return Number(execFileSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }));
}

/** Sổ có worktree của chat A (đang hoạt động) và chat B. Trả đường dẫn worktree. */
function ownedByA(sb) {
  const wt = tempDir("todo-wt-").replaceAll("\\", "/");
  const lastSeen = new Date().toISOString();
  const owner = { path: wt, chat: "chatA", session: "A", lastSeen, state: "running" };
  writeFileSync(sb.file, JSON.stringify({ claims: {}, sessions: { A: { chat: "chatA", lastSeen }, B: { chat: "chatB", lastSeen } }, moved: {}, master: null, worktrees: { [wt.toLowerCase()]: owner } }));
  return wt;
}

// Phần lớn thời gian là chờ tiến trình con: chạy vài test cùng lúc cho nhanh.
describe("sổ giữ việc, nhiều tiến trình", { concurrency: 3 }, () => {
  test("T-318: nhiều phiên cùng nhận việc khi hook đang ghi sổ → không mất lượt nhận nào", async () => {
    const sb = sandbox();
    const jobs = [];
    for (let i = 1; i <= 16; i++) {
      jobs.push(claimCmd(sb, `T-${100 + i}`, `s${i}`));
      jobs.push(hook(sb, i % 2 ? "pre" : "post", `h${i}`));
    }
    const res = await Promise.all(jobs);
    assert.deepEqual(res.filter((r) => r.code !== 0).map((r) => r.out), []);
    const b = sb.book();
    assert.deepEqual(Object.keys(b.claims).sort(), Array.from({ length: 16 }, (_, i) => `T-${101 + i}`));
    // Không đòi hook nào cũng ghi được: máy quá tải thì hook bỏ lần ghi của nó sau HOOK_WAIT_MS, đúng thiết kế.
    for (let i = 1; i <= 16; i++) assert.equal(b.claims[`T-${100 + i}`].session, `s${i}`);
    assert.deepEqual(sb.left(), []);
  });

  test("T-318: nhiều phiên cùng nhận một việc → đúng một phiên được, sổ ghi đúng phiên đó", async () => {
    const sb = sandbox();
    const res = await Promise.all(Array.from({ length: 12 }, (_, i) => claimCmd(sb, "T-200", `s${i}`)));
    const won = res.flatMap((r, i) => (r.code === 0 ? [`s${i}`] : []));
    assert.equal(won.length, 1, `được nhận: ${won.join(", ")}`);
    assert.equal(sb.book().claims["T-200"].session, won[0]);
    for (const r of res.filter((x) => x.code !== 0)) assert.match(r.out, /đang do phiên/);
  });

  test("T-318: EPERM tạm thời khi đổi tên thì thử lại và nhận được", async () => {
    const sb = sandbox();
    const env = preload(sb, `let n = 0; fs.renameSync = (a, b) => { if (isBook(b) && n++ < 3) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }); return real(a, b); };`);
    const r = await claimCmd(sb, "T-300", "s1", { env });
    assert.equal(r.code, 0, r.out);
    assert.equal(sb.book().claims["T-300"].session, "s1");
    assert.deepEqual(sb.left(), []);
  });

  test("T-318: ghi thất bại hẳn → claim báo lỗi, không báo đã nhận, không để lại file tạm hay khoá", async () => {
    const sb = sandbox();
    const env = preload(sb, `fs.renameSync = (a, b) => { if (isBook(b)) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }); return real(a, b); };`);
    const r = await claimCmd(sb, "T-301", "s1", { env });
    assert.equal(r.code, 1);
    assert.doesNotMatch(r.out, /Đã nhận/);
    assert.match(r.out, /EPERM/);
    assert.deepEqual(sb.left(), []);
    assert.equal((await claimCmd(sb, "T-301", "s2")).code, 0, "phiên khác nhận được ngay sau đó");
  });

  test("T-318: tiến trình bị giết giữa lúc ghi → chat khác nhận được ngay, sổ cũ còn nguyên", async () => {
    const sb = sandbox();
    assert.equal((await claimCmd(sb, "T-400", "s0")).code, 0);
    const env = preload(sb, `fs.renameSync = (a, b) => { if (isBook(b)) process.kill(process.pid, "SIGKILL"); return real(a, b); };`);
    assert.notEqual((await claimCmd(sb, "T-401", "s1", { env })).code, 0);
    const r = await claimCmd(sb, "T-402", "s2");
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(Object.keys(sb.book().claims).sort(), ["T-400", "T-402"]);
  });

  test("T-318: lần ghi chậm của script dọn worktree không đè lượt nhận vừa xong", async () => {
    const sb = sandbox();
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "x"], { cwd: sb.dir });
    execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], { cwd: sb.dir });
    const wt = path.join(`${sb.dir}-worktrees`, "w1");
    made.push(`${sb.dir}-worktrees`);
    execFileSync("git", ["worktree", "add", "-q", "-b", "fix/w1", wt], { cwd: sb.dir, stdio: "ignore" });
    const key = wt.replaceAll("\\", "/").toLowerCase();
    writeFileSync(sb.file, JSON.stringify({ claims: {}, sessions: {}, moved: {}, master: null, worktrees: { [key]: { path: wt.replaceAll("\\", "/"), session: "old", chat: "old", lastSeen: "2026-01-01T00:00:00.000Z" } } }));
    // Worktree tạo trước lần cuối chủ hoạt động: mới hơn thì script coi là chat khác vừa mở (T-363)
    const old = new Date("2025-12-31T00:00:00Z");
    utimesSync(path.join(sb.dir, ".git", "worktrees", "w1", "HEAD"), old, old);
    // Một chat khác nhận việc sau khi script đã đọc sổ và trước khi nó ghi lại: chèn ngay lúc nó gỡ worktree.
    const claims = path.join(sb.dir, "scripts", "todo-claims.mjs");
    const f = path.join(sb.dir, "preload-clean.mjs");
    writeFileSync(
      f,
      `import cp from "node:child_process"; import { syncBuiltinESMExports } from "node:module";\nconst real = cp.execFileSync;\ncp.execFileSync = (cmd, args, o) => { const r = real(cmd, args, o); if (cmd === "git" && args[1] === "remove") real(process.execPath, [${JSON.stringify(claims)}, "claim", "T-500", "--session", "s1"], { cwd: ${JSON.stringify(sb.dir)}, env: { ...process.env, NODE_OPTIONS: "" } }); return r; };\nsyncBuiltinESMExports();\n`,
    );
    // Sổ không đọc được thì không dọn gì
    const good = readFileSync(sb.file, "utf8");
    writeFileSync(sb.file, "{hỏng");
    assert.notEqual((await run(sb, ["worktree-clean.mjs"])).code, 0);
    assert.ok(existsSync(wt));
    writeFileSync(sb.file, good);
    const r = await run(sb, ["worktree-clean.mjs"], { env: { NODE_OPTIONS: `--import=${pathToFileURL(f).href}` } });
    assert.match(r.out, /Đã dọn w1/);
    assert.equal(sb.book().claims["T-500"]?.session, "s1");
    assert.equal(sb.book().worktrees[key], undefined);
  });

  test("T-284: thư mục ngoài repo không thuộc chat nào; mục cũ `.` không chặn git ở đó", async () => {
    const sb = sandbox();
    const out = tempDir("ngoai-repo-");
    const lastSeen = new Date().toISOString();
    writeFileSync(
      sb.file,
      JSON.stringify({ claims: {}, sessions: { A: { chat: "chatA", lastSeen }, B: { chat: "chatB", lastSeen } }, moved: {}, master: null, worktrees: { ".": { path: ".", chat: "chatA", session: "A", lastSeen, state: "running" } } }),
    );
    const command = `cd "${out.replaceAll("\\", "/")}" && git init && git commit -m x`;
    const pre = await hook(sb, "pre", "B", { tool_input: { command } });
    assert.equal(pre.out, "");
    await hook(sb, "post", "B", { tool_input: { command } });
    assert.deepEqual(Object.keys(sb.book().worktrees), []);
  });

  test("T-318: sổ đang bị khoá → hook vẫn chặn đúng, không treo, không ghi; khoá bỏ lại thì lệnh gỡ được", async () => {
    const sb = sandbox();
    const wt = ownedByA(sb);
    const before = readFileSync(sb.file, "utf8");
    heldLock(sb, process.pid, 0);
    // `worktree remove` nêu thẳng đích nên không cần dựng worktree git thật.
    const pre = await hook(sb, "pre", "B", { tool_input: { command: `git worktree remove "${wt}"` } });
    assert.equal(pre.code, 0);
    assert.equal(JSON.parse(pre.out).hookSpecificOutput.permissionDecision, "deny");
    assert.ok(pre.ms < 10_000, `hook chạy ${pre.ms} ms, Claude Code cắt ở 10 giây`);
    assert.equal(readFileSync(sb.file, "utf8"), before);
    assert.deepEqual(sb.left(), ["todo-claims.json.lock"], "không gỡ khoá của tiến trình đang chạy");

    for (const [pid, ms, why] of [
      [deadPid(), 0, "chủ khoá đã chết"],
      [process.pid, 60_000, "pid còn sống nhưng giữ quá lâu"],
    ]) {
      rmSync(`${sb.file}.lock`, { recursive: true, force: true });
      heldLock(sb, pid, ms);
      const r = await claimCmd(sb, `T-${600 + ms}`, `s${ms}`);
      assert.equal(r.code, 0, `${why}: ${r.out}`);
      assert.deepEqual(sb.left(), []);
    }
  });

  test("T-318: nhiều phiên cùng thấy một merge mới trên main → ghi đúng một sự kiện, phiên nào cũng còn trong sổ", async () => {
    const sb = sandbox();
    const commit = (msg) => {
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", msg], { cwd: sb.dir });
      execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], { cwd: sb.dir });
    };
    const beat = (s) => run(sb, ["todo-claims.mjs", "heartbeat"], { input: JSON.stringify({ session_id: s, cwd: sb.dir }) });
    commit("start");
    await beat("s0"); // lần đầu chỉ đặt mốc
    commit("fix: x (T-9) (#12)");
    await Promise.all(["s1", "s2", "s3", "s4", "s5"].map(beat));
    const evs = readFileSync(path.join(path.dirname(sb.file), "todo-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(evs.map((e) => [e.kind, e.pr, e.task]), [["merged", 12, "T-9"]]);
    assert.equal(sb.book().mainSeen, execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.dir, encoding: "utf8" }).trim());
  });

  test("T-318: đầu phiên fork mà sổ đang bận → chờ lâu hơn hook thường, vẫn ghi được dấu fork (chỉ hook này nhận `source`)", async () => {
    const sb = sandbox();
    mkdirSync(path.join(sb.dir, "todo"));
    writeFileSync(path.join(sb.dir, "todo", "README.md"), "## Now\n\n## Next\n");
    heldLock(sb, process.pid, 0);
    const free = setTimeout(() => rmSync(`${sb.file}.lock`, { recursive: true, force: true }), 3000);
    const r = await run(sb, ["todo-brief.mjs"], { input: JSON.stringify({ session_id: "f1", cwd: sb.dir, source: "fork" }) });
    clearTimeout(free);
    assert.doesNotMatch(r.out, /Chưa ghi được sổ/);
    assert.ok(sb.book().sessions.f1.forkStarted);
  });

  test("T-318: sổ hỏng → claim báo lỗi và giữ nguyên file, không ghi đè bằng sổ trống", async () => {
    const sb = sandbox();
    writeFileSync(sb.file, '{"claims": {"T-1": {"session": "s0"');
    const r = await claimCmd(sb, "T-700", "s1");
    assert.equal(r.code, 1);
    assert.match(r.out, /Sổ giữ việc hỏng/);
    assert.equal(readFileSync(sb.file, "utf8"), '{"claims": {"T-1": {"session": "s0"');
    assert.deepEqual(sb.left(), []);
  });

  test("T-318: đầu phiên dọn file tạm cũ của tiến trình đã chết; không đụng file mới, file của tiến trình đang chạy, file khác", async () => {
    const sb = sandbox();
    mkdirSync(path.join(sb.dir, "todo"));
    writeFileSync(path.join(sb.dir, "todo", "README.md"), "## Now\n\n## Next\n");
    const dead = deadPid();
    const git = path.dirname(sb.file);
    const old = new Date(Date.now() - 2 * 3_600_000);
    const put = (name, when = old) => {
      writeFileSync(path.join(git, name), "x");
      utimesSync(path.join(git, name), when, when);
    };
    put(`todo-claims.json.${dead}.tmp`);
    mkdirSync(path.join(git, `todo-claims.json.${dead}.lock.tmp`));
    utimesSync(path.join(git, `todo-claims.json.${dead}.lock.tmp`), old, old);
    const keep = [`todo-claims.json.${dead + 1_000_000}.tmp`, `todo-claims.json.${process.pid}.tmp`, "todo-claims.json.bak", "todo-claims.json.ghi-chu.tmp", `todo-events.jsonl.${dead}.tmp`];
    put(keep[0], new Date());
    for (const k of keep.slice(1)) put(k);
    const r = await run(sb, ["todo-brief.mjs"], { input: JSON.stringify({ session_id: "s1", cwd: sb.dir }) });
    assert.match(r.out, /Phiên này: s1/);
    assert.ok(sb.book().sessions.s1);
    const left = readdirSync(git).filter((n) => /^todo-(claims\.json|events\.jsonl)\./.test(n));
    assert.deepEqual(left.sort(), keep.sort());
  });

  test("T-284: thư mục chính của một repo khác không có chủ; worktree của chat khác vẫn bị chặn", async () => {
    const sb = sandbox();
    const wt = ownedByA(sb);
    const other = tempDir("repo-thu-").replaceAll("\\", "/");
    execFileSync("git", ["init", "-q", other]);
    await hook(sb, "post", "A", { tool_input: { command: `git -C "${other}" commit -m x` } });
    assert.deepEqual(Object.keys(sb.book().worktrees), [wt.toLowerCase()]);
    assert.equal((await hook(sb, "pre", "B", { tool_input: { command: `git -C "${other}" commit -m y` } })).out, "");
    // Worktree phụ thật của repo này, do A giữ
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "x"], { cwd: sb.dir });
    const w2 = `${sb.dir.replaceAll("\\", "/")}-worktrees/w2`;
    made.push(`${sb.dir}-worktrees`);
    execFileSync("git", ["worktree", "add", "-q", "-b", "fix/w2", w2], { cwd: sb.dir, stdio: "ignore" });
    await hook(sb, "post", "A", { tool_input: { command: `cd "${w2}" && git commit -m x` } });
    assert.equal(sb.book().worktrees[w2.toLowerCase()].path, w2);
    const pre = await hook(sb, "pre", "B", { tool_input: { command: `cd "${w2}" && git commit -m y` } });
    assert.equal(JSON.parse(pre.out).hookSpecificOutput.permissionDecision, "deny");
  });
});
