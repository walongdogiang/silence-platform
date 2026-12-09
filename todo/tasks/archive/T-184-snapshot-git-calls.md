---
id: T-184
title: Mỗi lượt chat gọi git ít hơn (bản lưu)
type: chore
status: done
phase: verify
area: [core]
size: S
model: opus
model-build:
depends: [T-183]
branch: chore/T-184-snapshot-git-calls
pr: 267
created: 2026-12-10
updated: 2026-12-10
---

## Ý bạn

- 🤖 **Đề xuất:** việc nối tiếp T-183 — giảm số lần gọi git của bản lưu mỗi lượt chat (mỗi tiến trình ~80–100 ms trên Windows).
- 👤 **Yêu cầu:** "Do this task here", tự rà rồi làm tới merge · 2026-12-10

## Mục tiêu

`packages/core/src/git/snapshot.ts` gọi git ít hơn mỗi lượt chat mà không đổi hành vi bản lưu / quay lui (an toàn dữ liệu quan trọng hơn tốc độ).

## Phạm vi

**Làm:** `takeSnapshot` (thư mục git + HEAD một lệnh), `diffFiles` / `blobsAt` / `restorePaths` (bỏ `rev-parse --verify` thừa, `repoTop` một lần), xoá ref cũ một `update-ref --stdin`.
**Không làm:** cache vị trí repo giữa các lượt (rủi ro sai khi worktree bị xoá/tạo lại cùng đường dẫn); gộp hai `diff-tree` của `turnDiff`.

## Thiết kế

- **Đã chốt:**
  - `takeSnapshot`: `git rev-parse --absolute-git-dir --verify -q HEAD` thay hai lệnh. HEAD chưa có commit → exit 1 nhưng vẫn in thư mục git (đã thử); ngoài git → không in gì → `null` như cũ.
  - `diffFiles`, `blobsIn` (có path): truyền thẳng `<ref>^{tree}`; thiếu bản lưu thì `diff-tree` / `ls-tree` tự lỗi → `null` như cũ. `blobsAt` không có path vẫn kiểm `rev-parse` (giữ `null` khi thiếu). `turnDiff` vẫn đọc id cây một lần để hai `diff-tree` so cùng một bản.
  - `deleteRefs`: một `update-ref --stdin`; xoá ref đã mất không làm hỏng giao dịch (đã thử). Giao dịch lỗi (ref bị khoá) → xoá từng cái như trước, nên không mất khả năng dọn. Ref mới luôn ghi riêng trước khi dọn, nên lỗi dọn không làm mất bản lưu mới.
  - `restorePaths`: `repoTop` một lần (trước hai lần). Thứ tự lỗi đổi: ngoài git báo "not a git repo" trước "no snapshot" — không test / code nào dựa vào câu này (đã grep).
  - stdin của git: bỏ qua lỗi EPIPE (git thoát sớm) để thành lệnh thất bại, không làm sập tiến trình.
- **Đã thử, bỏ:** cache `repoTop` / thư mục git theo đường dẫn — sai khi worktree bị xoá rồi tạo lại cùng chỗ.

## Tiêu chí xong

- [x] Ít lệnh git hơn — kiểm: `GIT_TRACE2_EVENT` trên 4 file test (`snapshot`, `store`, `rewind`, `autoReview`) → 2.044 → ~1.770 tiến trình (−13%); `rev-parse -q --verify` 328 → < 145
- [x] Hành vi giữ nguyên — kiểm: `npx vitest run` 4 file trên → 56 pass (6 lần); thêm `worktrees`, `backfill`, `reopen`, `snapshot`, `store` → 58 pass
- [x] Typecheck lõi xanh — kiểm: `tsc -p tsconfig.json --noEmit` → không lỗi
- [x] Test lõi xanh trên CI — kiểm: `ci-ok` PR #267 xanh (job studio 2 phút 40 giây)

## Nhật ký

### 2026-12-10 · build + verify · Opus
- Thời gian 4 file: 153 s → ~122 s ở máy (nhiễu theo tải máy).
- Phát hiện: lần chạy đầu sau khi sửa, test "prunes start and end…" đỏ một lần (5 s), không tái hiện trong 7 lần sau (có và không có trace). Nghi git thoát sớm khi nhận stdin (EPIPE) hoặc khoá file ref bởi phần mềm diệt virus; đã chặn EPIPE. Gặp lại → mở việc fix kèm log lỗi.
