---
id: T-222
title: Thống nhất chữ và nhãn: Chat, chế độ, chip ô nhập, đồ chưa làm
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
- 🤖 **Đề xuất:** 5 việc theo thứ tự, qua 2 vòng phản biện độc lập; đây là việc 3.
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước".
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14 · ảnh chụp `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (ngoài repo)

## Mục tiêu

Một chức năng một tên, không có chữ gây nhầm, không hiện thứ chưa dùng được.

## Phạm vi

**Làm:**
- Một tên "Chat": hiện có "New Agent" (thanh lịch sử, `i18n.ts:685`), "New chat" (`:671`), "New Chat" (`:798`), "Agents Sidebar" (`:809`).
- Màn chào: thẻ "Plan / Code" (`:316-317`) → đúng chế độ Ask / Agent / Plan; gợi ý cứng "Plan adding tests for the core", "Review the files just opened" (`:319-320`) → câu chung cho mọi repo.
- Placeholder "Plan, Build, …" (`:645`) bỏ "Build" (không có chế độ Build).
- Bỏ chip "N Files" trên ô nhập (thực ra là cây file workspace, tới "401 Files" kèm thư mục và dòng "...truncated...", `workspaceFs.ts:84-92`); menu file (thêm ảnh, xem context usage) chuyển hẳn sang nút kẹp giấy — hiện kẹp giấy chỉ mở menu khi 0 file (`Composer.tsx:551-555`), phải sửa cùng; sửa `composer.md`.
- Hai chip "Auto" cạnh nhau ở chat trống (quyền, worktree): ghi rõ ("Worktree: Auto").
- Khối "Local / Developer" ở chân thanh lịch sử (`ChatHistoryPanel.tsx:760-766`, tĩnh) → trạng thái lõi + quota, hoặc bỏ.
- **Cần user chốt ở cổng duyệt** (đảo quyết định trong spec): ẩn Automations, chế độ Debug / Review mờ, tab Problems / Debug Console (`layout.md:57,86`, `composer.md:31`); bỏ chế độ "Review" vì trùng dòng Review (reviewer) trong menu model.
- Cập nhật selector e2e theo tên mới; chữ EN + VI.

**Không làm:** đổi bố cục lớn.
