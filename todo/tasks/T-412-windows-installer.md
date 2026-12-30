---
id: T-412
title: Bản cài đặt Windows cho 5ilence
type: feature
status: todo
phase:
area: [studio]
size: L
model:
model-build:
effort:
effort-build:
depends: []
branch:
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 👤 **Hỏi:** "todo còn những task nào để có thể user sử dụng 5ilence hoàn thiện"
- 🤖 **Cảnh báo:** danh sách chưa có việc làm bản cài đặt; app đang chạy từ mã nguồn (`pnpm studio`), repo chưa có công cụ đóng gói.
- 👤 **Yêu cầu:** "Thêm vào đi"
- Nguồn: phiên `412608ee` · 2026-12-31

## Mục tiêu

Cài 5ilence như một app Windows bình thường: chạy bộ cài, mở từ Start menu, dùng được mà không cần mã nguồn hay `pnpm`.

## Phạm vi

**Làm:** đóng gói Studio (kèm lõi và app điện thoại) thành bộ cài Windows; kèm `silence-sandbox.exe` (làm cùng T-365); cài bản mới đè bản cũ không mất chat và cài đặt.
**Chốt ở pha design:** tự cập nhật; tự chạy cùng Windows ([lộ trình 2.2](../../docs/adapters/migration.md) để việc này sau khi có bản cài đặt); ký số bộ cài (không ký thì Windows cảnh báo lúc cài).
