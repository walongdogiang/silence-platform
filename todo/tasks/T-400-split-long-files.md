---
id: T-400
title: Tách dần manager.ts rồi App.tsx thành các file nhỏ
type: chore
status: todo
phase:
area: [core, studio]
size: L
model: opus
model-build: 
effort:
effort-build:
depends: [T-372, T-399]
branch:
created: 2026-12-29
updated: 2026-12-30
---

## Ý bạn

- 👤 **Hỏi:** `manager.ts` 5.902 dòng, `App.tsx` 4.138 dòng thì nên làm thế nào.
- 🤖 **Đề xuất:** tách từng cụm, `manager.ts` trước, `App.tsx` sau, chờ T-372 xong để không xung đột.
- 🤖 **Cảnh báo:** lợi chính là các chat bớt sửa đụng nhau; token chỉ đỡ một phần vì AI vốn đọc từng đoạn.
- 👤 **Chọn:** thêm vào todo.
- Nguồn: chat «Hạn mức sử dụng 5 giờ» · 2026-12-29

## Mục tiêu

Hai chat làm hai việc khác nhau ít phải sửa cùng một file. Từ 2026-12-15 tới 2026-12-29, 87 trong 315 commit chạm ít nhất một trong hai file này.

## Phạm vi

**Làm:** mỗi PR chuyển một cụm ra file riêng, không đổi hành vi, test cũ giữ nguyên và xanh; cập nhật `docs/codemap.md`. Cụm gợi ý ở `manager.ts` (lớp `SessionManager`): hàng đợi tin nhắn, thư mục riêng của chat (worktree), tua lại. `App.tsx`: hàm `App()` dài ~3.800 dòng, hơn 100 `useState`, gom trạng thái theo cụm trước rồi mới tách.
**Không làm:** đổi tính năng, sửa lỗi hay viết lại cùng lúc với việc chuyển code.

**Đã chuyển:** tua lại (Rewind) sang `sessions/rewindChat.ts`, làm trước riêng cụm này theo lời user 2026-12-30.

Việc cỡ L: pha design chia thành việc con, mỗi việc con một PR.
