#!/usr/bin/env node
// Chặn file code đã quá dài tiếp tục dài thêm (T-399). CI chạy ở job `long-files` (.github/workflows/ci.yml).
//   node scripts/check-long-files.mjs [base]   so thư mục làm việc với `base`; bỏ trống là merge-base với origin/main
// Đỏ khi `dòng mới > max(LIMIT, dòng cũ + SLACK)`; file mới có dòng cũ = 0.
// PR gỡ (nhánh `revert/<sha>`) được trả thêm đúng số dòng mà `<sha>` đã bớt, để gỡ một lần tách file không làm kẹt `main`.
// Thoát: 0 đạt · 1 có file dài thêm · 2 không tính được (không bao giờ coi là đạt).
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { revertTarget } from "./pr-merge.mjs";

const LIMIT = 2000;
const SLACK = 10;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx|css|rs|html|ps1|sh)$/i;

let root = process.cwd();
const gitRaw = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const git = (...args) => gitRaw(...args).toString("utf8");
/** Các phần của một lệnh git chạy với `-z`. */
const fields = (...args) => git(...args).split("\0").slice(0, -1);

function countLines(buf) {
  let n = 0;
  for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++;
  return buf.length && buf[buf.length - 1] !== 10 ? n + 1 : n;
}

/** File đổi so với `base`: `{ file, from }`, `from` là tên ở `base` (null = file mới). */
function changes(base) {
  const out = [];
  const list = fields("diff", "--name-status", "-z", "-M", "--no-ext-diff", base);
  for (let i = 0; i < list.length; ) {
    const status = list[i++][0];
    if (status === "R") out.push({ from: list[i++], file: list[i++] });
    else {
      const file = list[i++];
      if (status !== "D") out.push({ file, from: status === "A" ? null : file });
    }
  }
  for (const file of fields("ls-files", "-z", "--others", "--exclude-standard")) out.push({ file, from: null });
  return out;
}

/** Nhánh `revert/<sha>`: số dòng `<sha>` đã bớt ở mỗi file (theo tên trước `<sha>`, là tên PR gỡ trả lại). */
function restored(base) {
  const branch = process.env.GITHUB_HEAD_REF || git("rev-parse", "--abbrev-ref", "HEAD").trim();
  const target = revertTarget(branch);
  const map = new Map();
  if (!target) return map;
  try {
    gitRaw("merge-base", "--is-ancestor", target, base);
  } catch {
    console.error(`check-long-files: ${target} không nằm trong lịch sử của ${base}, không được tính là gỡ.`);
    return map;
  }
  const list = fields("diff", "--numstat", "-z", "-M", "--no-ext-diff", `${target}^`, target);
  for (let i = 0; i < list.length; ) {
    // Chỉ hai tab đầu ngăn cột: tên file được phép có tab.
    const [added, deleted, ...rest] = list[i++].split("\t");
    let file = rest.join("\t");
    if (!file) {
      file = list[i];
      i += 2;
    }
    map.set(file, Math.max(0, Number(deleted) - Number(added)) || 0);
  }
  // File đổi tên sau `<sha>`: PR gỡ sửa nó dưới tên mới.
  const moved = fields("diff", "--name-status", "-z", "-M", "--diff-filter=R", "--no-ext-diff", target, base);
  for (let i = 0; i < moved.length; i += 3) if (map.has(moved[i + 1])) map.set(moved[i + 2], map.get(moved[i + 1]));
  return map;
}

/** Các file dài thêm quá mức: `{ file, before, after, max }`. */
function check(base) {
  const back = restored(base);
  const over = [];
  for (const { file, from } of changes(base)) {
    if (!CODE.test(file)) continue;
    const full = path.join(root, file);
    if (!lstatSync(full).isFile()) continue;
    const after = countLines(readFileSync(full));
    if (after <= LIMIT) continue;
    // Đổi từ file không phải code (vd `.md` thành `.ts`) là thêm một file code mới.
    const before = from === null || !CODE.test(from) ? 0 : countLines(gitRaw("cat-file", "blob", `${base}:${from}`));
    const max = Math.max(LIMIT, before + SLACK + (back.get(file) ?? 0));
    if (after > max) over.push({ file, before, after, max });
  }
  return over;
}

try {
  root = git("rev-parse", "--show-toplevel").trim();
  const base = process.argv[2]
    ? git("rev-parse", "--verify", "--end-of-options", `${process.argv[2]}^{commit}`).trim()
    : git("merge-base", "origin/main", "HEAD").trim();
  const over = check(base);
  if (over.length) {
    console.error(`check-long-files: file code quá ${LIMIT} dòng chỉ được thêm tối đa ${SLACK} dòng mỗi PR.`);
    for (const o of over) console.error(`- ${o.file}: ${o.before} → ${o.after} dòng (tối đa ${o.max})`);
    console.error(
      "Cách sửa: viết phần mới ở file riêng; cần dây nối trong file cũ thì chuyển một cụm liên quan ra khỏi file đó trong cùng PR. " +
        "Không chia PR nhỏ để lách. Chuyển file dài mà git không nhận ra là đổi tên (để lại file cũ, hoặc sửa hơn nửa) thì bị tính là file mới.",
    );
    process.exitCode = 1;
  } else console.log("check-long-files: đạt.");
} catch (e) {
  console.error(`check-long-files: không tính được: ${e.stderr?.toString().trim() || e.message}`);
  process.exitCode = 2;
}
