---
id: T-103
title: Đa AI - các AI tự giao việc cho nhau (Claude, Codex, agy)
type: feature
status: todo
area: [core, studio, docs]
size: L
model: opus
depends: [T-033, T-102]
created: 2026-12-03
updated: 2026-12-03
---

## Ý bạn

- 👤 **Muốn:** 5ilence là app duy nhất nối Claude CLI, Codex CLI, Antigravity CLI; mục đích là "các AI tự giao việc cho nhau", chọn AI từng lượt chỉ là ví dụ.
- 👤 **Chọn:** ai quyết giao việc theo chế độ quyền (Manual hỏi từng lần, Auto AI tự quyết…); dùng đa AI cho cả phản biện chéo, san quota, thế mạnh riêng; làm cả ba CLI cùng đợt.
- 🤖 **Đề xuất:** học T3 Code (công cụ `delegate`, delta khi đổi hãng, mã giao việc), một tầng cha → con, con chỉ đọc chạy song song, con được sửa chạy lần lượt; chỉ user duyệt quyền.
- 👤 **Chọn:** viết ADR 0007 + thêm việc, xếp sau T-033.
- Nguồn: chat thảo luận đa AI (side session của «5ilence chat history storage») · 2026-12-03

## Mục tiêu

Làm đúng [ADR 0007](../../../docs/adr/0007-multi-ai-orchestration.md): trong một chat của 5ilence, AI chính giao được việc cho AI của hãng khác (và cùng hãng), nhận kết quả, mọi lệnh của mọi AI qua cổng quyền của lõi. Thay ý tưởng T-018 (backend thứ hai).

## Phạm vi

**Làm** (danh sách con sơ bộ, tách chính thức ở pha design của việc cha):
- Lưu chat ở `chat.jsonl` do lõi giữ; chuyển tiêu đề, xoá, rewind, đếm context (T-032.x) khỏi file chat của Claude. Gộp vào đây: T-096 (rewind "chỉ trả code", "tóm tắt từ đây / tới đây"), T-098 (đếm lượt sau restart làm Checkpoint Restore so nhầm snapshot).
- Công cụ `delegate` + mã giao việc + luật quyền theo chế độ, chạy trước với Claude → Claude.
- Adapter Codex (`app-server`).
- Adapter `agy` (ACP); làm song song với adapter Codex.
- Chuyển giao ngữ cảnh khi đổi CLI (delta có giới hạn, nhãn tác giả, đánh dấu dữ liệu).
- Review ở phiên mới + review khác hãng, ghi kết quả từng lần.
- Hết quota: trạng thái "hết lượt", đề xuất giao cho CLI khác.

**Không làm (để sau):** `team.yaml` theo vai trò (gộp T-013 đổi model theo bước, cảnh báo quota), chiếu skill/hồ sơ/MCP sang CLI khác, hộp thư giữa các agent, SessionStore của Agent SDK.
