---
id: T-166
title: Vá worktree sau khi tách: mở lại chat mất thẻ gộp, gộp báo thành công giả, gộp thẳng vào nhánh mặc định
type: fix
status: todo
phase:
area: [core, studio]
size: S
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** worktree của 5ilence hoạt động thế nào so với Claude desktop, chỗ nào tệ hơn.
- 🤖 **Trả lời:** việc tách worktree chạy được; chỗ yếu nằm sau khi tách. Phản biện độc lập (subagent) tìm thêm lỗi gộp báo thành công giả.
- 👤 **Yêu cầu:** đề xuất phải tốt trước khi chốt, rà độc lập.
- 👤 **Chọn:** tách việc nhỏ riêng cho 3 chỗ vá; phần luật tách để T-089.
- Nguồn: chat hỏi về worktree · 2026-12-09

## Mục tiêu

Code làm trong worktree của chat không bao giờ bị kẹt hay bị báo gộp sai. `model: opus` vì hai lỗi mới suy từ code, chưa tái hiện.

## Phạm vi sơ bộ

Bắt đầu bằng test tái hiện lỗi 1 và 2 (đỏ trước khi sửa); cả hai mới suy từ code ở `origin/main` 76a9b07, chưa chạy.

1. **Mở lại chat mất banner và thẻ gộp/bỏ.** Nhánh `reopen` trong `SessionManager.create` (`packages/core/src/sessions/manager.ts`, quanh dòng 467) không dựng lại `worktree`; danh sách worktree của renderer chỉ nằm trong bộ nhớ (`apps/studio/src/renderer/App.tsx`). `docs/frontend/chat.md` (mục mở lại chat) ghi "Chưa có: thẻ gộp/bỏ worktree cho chat đã mở lại". Hướng: dựng lại từ `findWorktree(cwd)` hoặc bản ghi audit `worktree.create`; `baseSha` lấy bằng `git merge-base` với base. Kiểm luôn chat fork từ chat có worktree (fork tạo với `worktree: "off"`, chắc cũng mất thẻ — suy đoán).
2. **Nút Gộp báo thành công giả khi agent đổi nhánh trong worktree.** `mergeWorktree` (`packages/core/src/worktrees/worktrees.ts`) commit vào nhánh đang checkout rồi merge `w.branch` (`silence/…`), nhánh này vẫn ở `baseSha` → "Already up to date", mã 0 → thẻ báo đã gộp, `baseSha` dời, thẻ biến mất. Hướng: nhánh đang checkout khác `w.branch` → từ chối, nói rõ nhánh nào; không có gì để gộp → không báo `ok`. Liên quan: `findWorktree` chỉ nhận nhánh `silence/`, nên xoá chat thì worktree này không được dọn, không có thông báo giữ lại.
3. **Gộp thẳng vào nhánh mặc định.** Thư mục chính đang ở nhánh mặc định (thường `main`) và repo có remote → thẻ nhắc nên push nhánh và mở PR thay vì gộp thẳng (gộp vào `main` ở máy làm lệch `origin/main`). Chữ trên thẻ là quyết định sản phẩm, chốt ở cổng duyệt.

Không làm (thuộc T-089): luật tách của chế độ Auto, cài đặt "luôn tách worktree" mặc định, nút push + mở PR.
