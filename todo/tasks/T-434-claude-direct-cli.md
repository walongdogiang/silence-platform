---
id: T-434
title: Claude chạy bằng cách gọi thẳng CLI, thay Agent SDK
type: feature
status: todo
phase:
area: [core]
size: L
model:
model-build:
effort:
effort-build:
depends: []
branch:
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Hỏi:** "tại sao claude lại dùng agent sdk mà không dùng giống codex, agy, và cái nào tốt hơn, agent sdk có rủi ro gì không"
- 🤖 **Trả lời:** SDK cho sẵn bước xét quyền trước mỗi công cụ, dừng lượt, đổi model, mở lại chat. Rủi ro: chính sách gói trả phí chưa rõ, bản Claude Code đi kèm cũ hơn CLI trên máy, nâng cấp có thể làm hỏng lớp xét quyền.
- 🤖 **Đề xuất:** giữ SDK, vì gọi thẳng CLI phải viết lại phần kết nối mà chưa chắc tránh được rủi ro chính sách.
- 👤 **Yêu cầu:** "đưa việc đổi sang claude cli vào todo nhé"
- Nguồn: phiên `9f008761` · 2027-01-02

## Mục tiêu

5ilence tự mở `claude` đã cài trên máy, như đang làm với Codex và agy, không cần Agent SDK. Chat Claude vẫn đủ chức năng như trước và mọi công cụ vẫn bị xét quyền trước khi chạy.

## Phạm vi

**Pha design, làm thử trước khi viết lại:** tra tài liệu Claude CLI (`/search-claude`, user gõ) và chạy thử xem CLI có đủ các đường sau không. Thiếu đường xét quyền thì dừng, báo user.

- Xét quyền **mọi** lệnh gọi công cụ, kể cả của AI con và khi repo có luật allow; lõi chết hay lỗi thì lệnh bị chặn.
- Dừng lượt, đổi model và effort giữa chat, mở lại, tách nhánh, quay lại một tin.
- Công cụ của lõi (`delegate`, trình duyệt…) và MCP dùng chung: SDK chạy trong tiến trình, CLI cần đường khác.
- Câu hỏi có lựa chọn, kế hoạch, lệnh nền, số context, hạn mức.
- Nhiều tài khoản Claude.

**Làm (khi phép thử đạt):** thay SDK ở adapter chat (`packages/core/src/backends/claude/`), việc vắng mặt (`packages/core/src/jobs/claude.ts`), và danh sách / đổi tên / xoá phiên (`packages/core/src/core.ts`); tách việc con ở pha design.
**Chốt ở pha design:** bản `claude` nào được hỗ trợ khi CLI trên máy tự cập nhật; có giữ SDK làm đường lui trong lúc chuyển không; chính sách của Anthropic với cách gọi này có khác SDK không.
**Không làm:** đổi adapter Codex, agy.

## Đọc trước

- [Adapter Claude](../../docs/adapters/claude-sdk.md): bảng ánh xạ lệnh, thứ tự xét quyền, kết quả các phép thử.
- [ADR 0004](../../docs/adr/0004-backend-adapters.md) → Decision 4 ("Không gọi thẳng `claude -p`") và **Cách nối Claude**: lý do chọn SDK. Việc này đảo quyết định đó nên phải sửa ADR.
