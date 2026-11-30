---
id: T-101
title: Huy hiệu PR gắn vào từng chat ở thanh bên Studio
type: feature
status: todo
phase:
area: [studio, core]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Hỏi:** icon tím / xanh lá cạnh chat trong thanh bên Claude desktop là gì (trạng thái PR: tím = đã merge, xanh lá = đang mở, kèm số PR và "Conflict" khi hover).
- 👤 **Muốn:** "giao diện hóa để user nhìn thấy và thuận tiện theo dõi như claude desktop"; tận dụng Claude CLI, CLI không có thì 5ilence tự viết; tham khảo cách desktop xử lý.
- 🤖 **Trả lời:** chưa có dữ kiện CLI có tính năng này hay không; cần tra bằng `/search-claude` ở pha design.
- Chat gốc: phiên cb6daf27 · 2026-11-30

## Mục tiêu

Mỗi chat trong thanh bên Studio hiện huy hiệu PR mà chat đó tạo ra hoặc gắn vào: số PR, trạng thái (mở / nháp / xung đột / CI đỏ / đã merge / đã đóng), nhiều PR thì hiện số đếm; hover ra danh sách PR (tiêu đề, repo, +/-), bấm mở PR trên GitHub. Chỉ **xem**, không tự sửa (tự sửa là T-009).

## Phạm vi sơ bộ

- **Pha design, tra trước (user gõ):** `/search-claude pull request status session sidebar desktop CLI` — CLI có lưu PR gắn với phiên không (transcript, `/ship`, `/steward`), desktop gắn PR vào chat ra sao. Chép khối "Claude làm gì + link" vào đây.
- **Đã biết (có link):** CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native ([đối chiếu](../../docs/adapters/desktop-parity.md), mục T-009).
- **Quan sát (chưa có tài liệu):** desktop cho agent các công cụ gắn PR vào phiên (`bind_pr`), đọc trạng thái (`get_status`), bật theo dõi CI; tức là PR gắn với **phiên**, không suy từ nhánh. Cần kiểm lại khi tra.
- Hướng nếu CLI không có: lõi phát hiện PR khi agent chạy `gh pr create` (hoặc nhánh của worktree có PR), gắn vào chat; poll `gh pr view --json state,mergeable,statusCheckRollup`, không gọi model.
- Liên quan: T-009 (theo dõi PR + tự sửa, [ADR 0003](../../docs/adr/0003-pr-watch.md): chủ của Watch là PR, chat là nơi xem `linked_sessions`), T-019 (bảng Việc có cột PR/CI). Huy hiệu nên dùng chung nguồn trạng thái PR với T-009 để không poll hai lần.
