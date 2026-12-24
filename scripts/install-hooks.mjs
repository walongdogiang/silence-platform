#!/usr/bin/env node
// Bật hook trong `.githooks/` (pre-push chặn push thẳng main — docs/adr/0003-pr-watch.md;
// post-merge / post-rewrite tự cài thư viện sau khi pull).
// Chạy tự động qua `pnpm install` (script `prepare`). Không phải repo git thì bỏ qua;
// core.hooksPath đã trỏ chỗ khác thì chỉ cảnh báo, không ghi đè.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

try {
  git("rev-parse", "--git-dir");
} catch {
  process.exit(0);
}

let current = "";
try {
  current = git("config", "--get", "core.hooksPath");
} catch {
  // chưa đặt
}

/** App Claude đặt đường dẫn đầy đủ tới `.githooks` của thư mục chính khi tạo worktree: hook vẫn chạy, coi như đã bật. */
function isOwnHooks(dir) {
  try {
    const top = git("rev-parse", "--show-toplevel");
    const main = path.dirname(path.resolve(git("rev-parse", "--git-common-dir")));
    const target = realpathSync.native(path.resolve(top, dir));
    return [top, main].some((root) => target === path.join(realpathSync.native(root), ".githooks"));
  } catch {
    return false; // thư mục không tồn tại: hook không chạy, phải cảnh báo
  }
}

if (current === ".githooks" || (current && isOwnHooks(current))) process.exit(0);
if (current) {
  console.warn(`install-hooks: core.hooksPath đang là "${current}", không đổi. Hook trong .githooks (chặn push main, tự cài thư viện sau khi pull) có thể không chạy.`);
  process.exit(0);
}
git("config", "core.hooksPath", ".githooks");
console.log("install-hooks: đã bật .githooks (chặn push thẳng main, tự cài thư viện sau khi pull).");
