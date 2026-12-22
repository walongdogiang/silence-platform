---
id: T-157
title: Hook git tự chạy pnpm install sau git pull khi thư viện đổi
type: chore
status: done
phase: verify
area: [agent-kit]
size: S
model: opus
depends: []
branch: chore/T-157-post-merge-install
created: 2026-12-08
updated: 2026-12-22
---

## Mục tiêu

Thư mục chính hay thiếu thư viện mới sau `git pull` (vd Playwright sau T-151). Pull xong mà file khai báo thư viện đổi thì tự cài.

## Thiết kế

- `post-merge` so `ORIG_HEAD` với `HEAD` trên mọi `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`; khác thì báo một dòng và chạy `pnpm install`. Luôn exit 0.
- **Đã chốt:** có `post-rewrite` cho `pull --rebase`, vì khi có commit riêng git chạy hook này thay cho `post-merge` (không có commit riêng thì vẫn là `post-merge`). Chỉ xử lý `rebase`, bỏ qua `commit --amend`; gọi lại `post-merge` nên không có logic thứ hai.
- **Đã chốt:** chạy ở mọi worktree, cài ở đúng worktree vừa merge; worktree chưa có `node_modules` thì bỏ qua.
- Giới hạn: pull bị xung đột rồi tự giải bằng `git commit` thì git không chạy `post-merge`; `merge --squash` không được tính. Hai trường hợp này tự chạy `pnpm install`.

## Tiêu chí xong

- [x] File thư viện đổi thì cài một lần, báo một dòng; không đổi thì im lặng; cài lỗi thì pull vẫn exit 0 và nhắc đóng Studio; `pull --rebase` cũng cài; worktree phụ cài đúng chỗ — kiểm: `pnpm test:git-hooks` → 10 pass
- [x] Với `pnpm` thật trong repo tạm: không lặp qua `prepare`, cài lỗi thì pull vẫn exit 0 — kiểm: chạy tay trên Windows, git 2.55 → đạt; hook tốn ~0,3 giây khi không có gì đổi
- [x] File hook có quyền chạy (100755) và xuống dòng LF — kiểm: `git ls-files -s .githooks`
- [x] Docs khớp — kiểm: `pnpm check:docs` xanh
- [ ] (user) Pull thư mục chính một lần để có hook

## Phát sinh

- `scripts/install-hooks.mjs` cảnh báo thừa trong worktree do app Claude tạo: app đặt `core.hooksPath` là đường dẫn đầy đủ tới `.githooks` của thư mục chính, hook vẫn chạy nhưng script báo "có thể không chạy".
