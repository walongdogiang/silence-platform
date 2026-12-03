---
id: T-102
title: Kiểm Codex app-server và agy ACP trước khi làm đa AI
type: research
status: todo
phase:
area: [core, docs]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-12-03
updated: 2026-12-03
---

## Ý bạn

- 👤 **Muốn:** các AI (Claude, Codex, agy) tự giao việc cho nhau trong 5ilence; làm cả ba CLI cùng đợt.
- 🤖 **Cảnh báo:** cả thiết kế dựa vào việc lõi điều khiển và chặn được từng lệnh của Codex/agy, điều này mới thấy qua PR và SDK bên thứ ba, chưa chạy thử.
- 👤 **Chọn:** viết ADR 0007 trước, tiêu chí đầu tiên của việc đa AI là kiểm Codex và agy.
- Nguồn: chat thảo luận đa AI (side session của «5ilence chat history storage») · 2026-12-03

## Mục tiêu

Chạy thử thật `codex app-server` và `agy` qua ACP trên máy Windows của user, để biết mỗi CLI có qua được **cổng vào** của [ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md) (Decision 1) không, rồi sửa ADR và bảng "Backend sau" theo kết quả.

## Phạm vi

**Làm:** script thử nhỏ (ngoài `packages/core`, có thể bỏ sau) trả lời từng câu ở mục **Chưa kiểm** của ADR 0007:
- Codex: tên request xin duyệt theo từng loại (lệnh, sửa file, MCP, đọc); `decline` có chặn thật; lệnh chỉ đọc có bỏ qua bước duyệt không (thử `approvalPolicy` các mức); `thread/resume` sau khi tắt tiến trình; gọi được một công cụ MCP do script cung cấp (config hoặc `dynamicTools`); đăng nhập bằng tài khoản ChatGPT.
- agy: `session/request_permission` có phủ mọi lệnh sửa/chạy; chạy không có terminal trên Windows; mở lại phiên; gọi MCP ngoài.
- Ghi kết quả vào ADR 0007 (mục Chưa kiểm → Đã kiểm) và [claude-sdk.md → Backend sau](../../docs/adapters/claude-sdk.md).

**Không làm:** adapter thật trong `packages/core` (thuộc T-103); Claude (đã có adapter).

**Cần user:** cài/đăng nhập Codex CLI và `agy` nếu máy chưa có; tự gõ `/search-claude agent sdk subscription third-party` cho phần điều khoản Claude.
