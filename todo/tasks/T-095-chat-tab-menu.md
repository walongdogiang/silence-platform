---
id: T-095
title: Menu chuột phải trên tab chat
type: feature
status: todo
phase:
area: [studio]
size: S
model: sonnet
model-build: sonnet
depends: []
branch:
pr:
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Hỏi:** menu chuột phải trên tab chat của Cursor là gì.
- 👤 **Yêu cầu:** đánh giá mục nào cần cho 5ilence khi tương tác với chat, tham khảo docs, lên kế hoạch.
- 🤖 **Đề xuất:** gắn menu lên tab, dùng lại hành động của menu ⋯ lịch sử; thêm nhóm đóng tab; bỏ Split, New Window, Give Feedback, Close Saved, Keep Open, Git history, Xoá.
- 👤 **Chọn:** phương án a (bản nhỏ nhất), Ghim theo nghĩa lịch sử (đưa lên nhóm Đã ghim), không phải ghim tab kiểu VS Code.
- Nguồn: chat về menu chuột phải tab Cursor · 2026-11-30

## Mục tiêu

Thao tác với một chat ngay trên tab đang nhìn, không phải mở lịch sử. Xong thì chuột phải (hoặc Shift+F10 / phím Menu) trên tab mở menu có đủ các mục dưới, cùng hành vi với menu ⋯ ở lịch sử.

## Phạm vi

**Làm:**
- Tách phần dựng danh sách hành động của menu ⋯ (`ChatHistoryPanel.tsx`, khoảng dòng 420) thành hàm dùng chung cho lịch sử và tab.
- Menu trên `ChatTabBar.tsx`: Đổi tên · Fork · Ghim | Copy Markdown · Copy session ID | Đóng · Đóng các tab khác · Đóng tab bên phải · Đóng tất cả | Lưu trữ. Cùng kiểu menu đang dùng (lật khi sát mép, Esc, chữ cái tắt).
- Đổi tên ngay trên tab (double-click cũng được; Enter lưu, Esc huỷ), cùng đường `session.rename` như lịch sử.
- Chuột giữa đóng tab.
- Chữ trong `i18n.ts` (VI/EN); cập nhật `docs/frontend/layout.md` và `.claude/rules/frontend-shell.md`; test vitest cho nhóm đóng tab và hàm dùng chung.

**Không làm:** Xoá trong menu tab (giữ ở lịch sử); xuất transcript ra file; mở lại tab vừa đóng; Split / tách cửa sổ (danh mục clone xếp Later); ghim tab kiểu VS Code.
