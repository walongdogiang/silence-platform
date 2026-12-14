---
id: T-224
title: Ctrl+K: hộp tìm nhanh để nhảy tới chat và vài lệnh
type: feature
status: todo
phase:
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá lại giao diện chat, thẻ, nút, bố cục (UX, dễ nhìn, quen như VS Code / Cursor / Claude desktop; nút dễ nhận ra, màu nền nút đúng nghĩa).
- 🤖 **Đề xuất:** 5 việc theo thứ tự, qua 2 vòng phản biện độc lập; đây là việc 5.
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước".
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14 · ảnh chụp `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (ngoài repo)

## Mục tiêu

User không phải đi tìm: Ctrl+K mở hộp tìm giữa trên, gõ tên chat → Enter mở chat đó; kèm vài lệnh hay dùng (New chat, Settings, Terminal, Preview).

## Phạm vi

**Làm:** hộp tìm kiểu Cursor / VS Code quick open; dùng lại tìm chat có sẵn (`chatSearch.ts`, lọc tiêu đề như ô Search lịch sử) và bảng lệnh `SHORTCUTS` (`appMenu.ts:61-77`); mục phím ở Settings → Shortcuts; spec `layout.md`.
**Không làm:** command palette đầy đủ (Ctrl+Shift+P), thanh trạng thái dưới đáy (đã cân nhắc, bỏ: lặp thông tin, tốn chỗ dọc).
