#!/usr/bin/env node
// Dọn worktree của việc đã xong (T-167, T-168): xoá thư mục + nhánh local khi chắc chắn không mất công việc nào.
// Chạy: node scripts/worktree-clean.mjs [--dry-run] [--branch <nhánh>] [--session <id>]
//   không có --branch: quét mọi worktree phụ. --session: phiên đang chạy, được dọn worktree do chính nó giữ.
// Squash merge không để commit của nhánh trên main, nên "không có commit ngoài origin/main" không bao giờ đạt.
// Thay bằng: PR của nhánh đã MERGED và đầu nhánh đúng là commit cuối của PR đó (không có gì thêm sau merge).
// Không bao giờ xoá: thư mục chính, thư mục phiên đang đứng, có thay đổi chưa commit, việc/chat khác đang giữ.
// Lỗi (Windows khoá thư mục, gh không dùng được) thì giữ lại và nói rõ; không bao giờ làm hỏng lệnh gọi nó.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claimsPath } from "./todo-claims.mjs";
import { readBook, update } from "./todo-store.mjs";
import { isIdle, mainRootOf, normPath, sameOwner, toplevelOf, worktreesHome, wtKey } from "./todo-owner.mjs";

/**
 * Quyết định cho một worktree. `w`: { isMain, isCwd, branch, head, dirty, ahead, mergedHeads, heldBy, known, mine }.
 * `ahead` = số commit ngoài origin/main (null = không đo được); `mergedHeads` = commit cuối của các PR đã merge của nhánh.
 * `mine` = phiên gọi (--session) là chủ hoặc đang giữ việc ở worktree này.
 */
export function decide(w) {
  const keep = (why) => ({ action: "keep", why });
  if (w.isMain) return keep("thư mục chính của repo");
  if (!w.branch) return keep("không ở nhánh nào");
  if (w.isCwd) return keep("phiên này đang đứng trong đó");
  if (w.heldBy) return keep(`${w.heldBy} đang giữ`);
  if (w.dirty !== false) return keep("còn thay đổi chưa commit (hoặc không đọc được)");
  // Worktree trống của chính phiên gọi: vừa tạo bằng `todo-claims.mjs worktree`, chưa commit gì (T-190). --session chỉ
  // để dọn worktree đã merge của mình (pr-merge), không phải worktree đang dùng.
  if (w.ahead === 0 && w.mine) return keep("phiên này tạo/đang giữ, chưa có commit");
  // Worktree trống không có chủ trong sổ có thể là chat vừa mở (chưa commit): chỉ xoá khi biết chủ và chủ đã im.
  if (w.ahead === 0) return w.known ? { action: "remove", why: "không có commit ngoài origin/main" } : keep("không rõ chủ, có thể chat vừa mở");
  if (w.head && (w.mergedHeads ?? []).includes(w.head)) return { action: "remove", why: "PR đã merge, nhánh không có gì thêm" };
  return keep(w.ahead == null ? "không đo được commit ngoài origin/main" : `${w.ahead} commit chưa lên main`);
}

/** Danh sách worktree từ `git worktree list --porcelain`; phần tử đầu là thư mục chính. */
export function parseWorktrees(text) {
  return String(text)
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const f = (k) => block.match(new RegExp(`^${k} (.+)$`, "m"))?.[1].trim() ?? null;
      return { path: normPath(f("worktree")), head: f("HEAD"), branch: f("branch")?.replace(/^refs\/heads\//, "") ?? null };
    })
    .filter((w) => w.path);
}

function git(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 }).trim();
  } catch {
    return null;
  }
}

function mergedHeadsOf(mainRoot, branch) {
  try {
    const out = execFileSync("gh", ["pr", "list", "--head", branch, "--state", "merged", "--json", "headRefOid", "--limit", "20"], {
      cwd: mainRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30000,
    });
    return JSON.parse(out).map((p) => p.headRefOid);
  } catch {
    return [];
  }
}

/**
 * Thư mục chỉ còn "xác" của worktree đã gỡ: không có file thường nào ngoài node_modules (Windows: `git worktree remove` gỡ
 * đăng ký nhưng để lại liên kết node_modules, nên thư mục nằm lại). Duyệt bằng lstat, không đi theo liên kết.
 */
export function isLeftover(dir) {
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    return false;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return false;
  for (const name of readdirSync(dir)) {
    if (name === ".git") return false; // còn là worktree (hoặc repo) thật
    if (name === "node_modules") continue;
    const child = path.join(dir, name);
    const cs = lstatSync(child);
    const emptyDir = cs.isDirectory() && !cs.isSymbolicLink() && isLeftover(child);
    if (!emptyDir) return false;
  }
  return true;
}

/**
 * Ai đang giữ worktree này: việc đang nhận hoặc chat chủ chưa im (trừ chính phiên `session`) → `heldBy`;
 * `mine` = phiên `session` là chủ worktree hoặc đang giữ việc ở đó.
 */
export function ownership(book, key, session) {
  const claims = Object.entries(book.claims ?? {}).filter(([, c]) => wtKey(c.worktree) === key);
  const owner = book.worktrees?.[key];
  const mine = !!session && (claims.some(([, c]) => c.session === session) || (!!owner && sameOwner(book, owner, session)));
  const other = claims.find(([, c]) => c.session !== session);
  if (other) return { heldBy: `việc ${other[0]}`, mine };
  if (owner && owner.session !== session && !isIdle(owner)) return { heldBy: `chat ${String(owner.chat ?? owner.session).slice(0, 8)}`, mine };
  return { heldBy: null, mine };
}

/**
 * Quét worktree phụ (hoặc chỉ nhánh `onlyBranch`) và dọn cái đạt. Trả danh sách { path, branch, action, why, done, error }.
 * `cwd` mặc định là thư mục đang chạy lệnh (để không xoá thư mục mình đang đứng).
 */
export function cleanWorktrees({ onlyBranch = null, session = null, dryRun = false, cwd = process.cwd() } = {}) {
  const mainRoot = mainRootOf(cwd);
  if (!mainRoot) return [];
  const file = claimsPath(mainRoot);
  const book = readBook(file); // không đọc được sổ → dừng: coi như trống thì sẽ xoá worktree chat khác đang giữ
  const here = wtKey(toplevelOf(cwd));
  const [main, ...others] = parseWorktrees(git(mainRoot, ["worktree", "list", "--porcelain"]) ?? "");
  const results = [];
  const gone = [];
  for (const w of others) {
    if (onlyBranch && w.branch !== onlyBranch) continue;
    const key = wtKey(w.path);
    const status = git(w.path, ["status", "--porcelain"]);
    const aheadText = git(w.path, ["rev-list", "--count", "origin/main..HEAD"]);
    const info = {
      isMain: key === wtKey(main?.path),
      isCwd: key === here,
      branch: w.branch,
      head: w.head,
      dirty: status === null ? null : status !== "",
      ahead: aheadText === null ? null : Number(aheadText),
      mergedHeads: w.branch ? mergedHeadsOf(mainRoot, w.branch) : [],
      ...ownership(book, key, session),
      known: !!book.worktrees?.[key],
    };
    const d = decide(info);
    const r = { path: w.path, branch: w.branch, ...d, done: false };
    if (d.action === "remove" && !dryRun) {
      // Không --force: git tự từ chối khi còn file chưa commit; Windows khoá thư mục thì lỗi, ta giữ lại.
      if (git(mainRoot, ["worktree", "remove", w.path]) === null) {
        r.action = "keep";
        r.why = "không xoá được thư mục (đang mở ở nơi khác?); dọn sau";
      } else {
        r.done = true;
        // Xoá phần sót (liên kết node_modules): rmSync không đi theo liên kết, dữ liệu thật không bị đụng (đã thử).
        if (existsSync(w.path)) rmSync(w.path, { recursive: true, force: true });
        if (w.branch) git(mainRoot, ["branch", "-D", w.branch]);
        gone.push(key);
      }
    }
    results.push(r);
  }
  // Thư mục mồ côi (không còn đăng ký worktree) chỉ còn xác: xoá. Chỉ khi quét toàn bộ, không khi dọn theo một nhánh.
  if (!onlyBranch) {
    const registered = new Set([main, ...others].map((w) => wtKey(w.path)));
    const homes = [worktreesHome(mainRoot), `${mainRoot}/.claude/worktrees`].filter(Boolean);
    for (const home of homes) {
      if (!existsSync(home)) continue;
      for (const e of readdirSync(home, { withFileTypes: true })) {
        const dir = normPath(`${home}/${e.name}`);
        if (!e.isDirectory() || registered.has(wtKey(dir)) || wtKey(dir) === here || !isLeftover(dir)) continue;
        const r = { path: dir, branch: null, action: "remove", why: "thư mục mồ côi, chỉ còn node_modules", done: false };
        if (!dryRun) {
          try {
            rmSync(dir, { recursive: true, force: true });
            r.done = true;
          } catch {
            r.action = "keep";
            r.why = "không xoá được thư mục mồ côi (đang mở ở nơi khác?); dọn sau";
          }
        }
        results.push(r);
      }
    }
  }
  // Sửa trên bản mới nhất: từ lúc đọc `book` đã qua nhiều lệnh git, gh; chat khác có thể vừa nhận việc (T-318).
  if (gone.length)
    try {
      update(file, (b) => {
        for (const key of gone) delete b.worktrees[key];
      });
    } catch (e) {
      console.error(`Đã dọn nhưng chưa xoá được chủ worktree khỏi sổ: ${e?.message ?? e}`);
    }
  return results;
}

/** Một dòng báo cho mỗi worktree; rỗng khi không có gì để nói. */
export function describe(results) {
  return results.map((r) => {
    const name = path.posix.basename(r.path);
    if (r.done) return r.branch ? `Đã dọn ${name} và nhánh ${r.branch} (${r.why}).` : `Đã dọn ${name} (${r.why}).`;
    if (r.action === "remove") return `Sẽ dọn ${name} (${r.why}).`;
    return `Giữ ${name}: ${r.why}.`;
  });
}

function main() {
  const argv = process.argv.slice(2);
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : null;
  };
  const results = cleanWorktrees({ onlyBranch: arg("--branch"), session: arg("--session"), dryRun: argv.includes("--dry-run") });
  const lines = describe(results);
  console.log(lines.length ? lines.join("\n") : "Không có worktree phụ nào để xét.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
