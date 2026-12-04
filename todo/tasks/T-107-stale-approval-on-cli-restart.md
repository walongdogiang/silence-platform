---
id: T-107
title: Thẻ duyệt cũ hết hạn khi CLI sập hoặc khởi động lại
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
created: 2026-12-04
updated: 2026-12-04
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá repo free-claude-code (FCC), xem 5ilence có gì đáng học.
- 🤖 **Đề xuất:** FCC gắn mỗi lần mở CLI một mã "generation"; CLI chết/mở lại thì thẻ duyệt của đời cũ chuyển "hết hạn", không gửi câu trả lời vào tiến trình mới. 5ilence chưa thấy chỗ xử lý tương tự (adapter chỉ báo `backend_crashed`, chưa kiểm Studio).
- 👤 **Chọn:** ghi thành việc riêng.
- Nguồn: chat đánh giá free-claude-code · 2026-12-04

## Mục tiêu

Khi Claude, Codex hoặc agy sập hay được mở lại giữa lúc đang chờ duyệt, thẻ duyệt cũ trong Studio không treo và câu trả lời không đi vào tiến trình mới. Model `opus` vì chạm quyền (Auto/Manual) và race.

## Phạm vi

**Làm:** test tái hiện trước (adapter giả: yêu cầu duyệt đang chờ → tiến trình chết → user trả lời); thấy lỗi thì sửa ở lõi (`decide`/adapter) và Studio (thẻ chuyển "hết hạn", kèm lý do). Không có lỗi → ghi kết quả kiểm, đóng việc.
**Không làm:** đổi chế độ quyền, Risk Engine.

## Bối cảnh

- Code tham khảo (AGPL, chỉ học ý, không chép): `src/free_claude_code/application/code_sessions/service.py` của Alishahryar1/free-claude-code (`generation`, `expire_answer`).
- Adapter 5ilence: `packages/core/src/backends/{claude,codex,agy}/index.ts` (`onExit`, `backend_crashed`).
