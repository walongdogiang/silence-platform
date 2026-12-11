---
id: T-015
title: 4.2 Renderer chạy trên web, PWA cho điện thoại
type: feature
status: todo
area: [studio, core]
size: L
model: opus
depends: [T-014]
created: 2026-12-12
updated: 2026-12-12
---

## Mục tiêu

Điện thoại mở được giao diện 5ilence như một web app (PWA), nối vào lõi qua kênh WebSocket của T-014 (`docs/adapters/protocol.md` → Kênh WebSocket). Roadmap: `docs/adapters/migration.md` mốc 4.2.

## Phạm vi

**Làm:** sơ bộ, chốt ở pha design. `size: L` nên tách việc con khi bắt đầu.
**Không làm:** duyệt lệnh rủi ro từ xa (T-016), hướng dẫn `tailscale serve` (T-017).

## Phát sinh từ T-014 (phải xử lý trong việc này)

- Điện thoại mới nối chưa có **lịch sử chat** và **câu hỏi đang chờ** (client từ xa chỉ nhận sự kiện mới): thêm lệnh đọc snapshot từ `chat.jsonl` (N bản ghi cuối + câu hỏi chờ).
- **Đọc file từ xa** (`fs.*`) bị khoá ở T-014 vì `workspace` do client tự khai nên đọc được `~/.ssh`: mở lại chỉ khi `workspace` bằng `cwd` của chat đang chạy và đường dẫn không khớp `isSecret`.
- **Câu gõ từ điện thoại chưa hiện ở Studio** (lõi chỉ ghi vào `chat.jsonl`, không phát sự kiện): thêm sự kiện và bong bóng ở Studio (đổi cả hai phía hợp đồng).
- Lượt gửi từ điện thoại chưa theo cài đặt review tự động và chọn AI của Studio (T-014 bỏ các param này).
- Công tắc bật/tắt kênh, hiện token một lần (QR) trong Settings, dùng `remote.status` / `remote.set`.
