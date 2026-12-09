---
id: T-174
title: Commit message do AI viết khi gộp worktree
type: feature
status: done
area: [core]
size: S
branch: feat/T-174-ai-commit-msg
pr: 261
created: 2026-12-09
updated: 2026-12-09
---

## Mục tiêu

Gộp worktree thì commit dùng message Conventional Commits viết từ diff + tên chat, thay `5ilence: <tên chat>`; lỗi thì về message cũ.

## Tiêu chí xong

- [x] Thành công dùng message của model; lỗi / hết giờ / rỗng / sai dạng / có bí mật thì về message cũ — kiểm: `pnpm --filter @silence/core test` → `commitMessage.test.ts` 9 pass
- [x] Diff bị cắt ở 12 000 ký tự, dòng/tệp/tên chat giống bí mật không gửi đi — cùng test
- [x] typecheck + toàn bộ test lõi xanh → 543 pass
- [x] `docs/codemap.md` cập nhật

## Nhật ký

Bật bằng `aiCommitMessage` (core.ts: chỉ host `electron-utility`) hoặc khi `oneShot` được tiêm, nên test cũ không gọi model thật. Code: `packages/core/src/worktrees/commitMessage.ts`.
