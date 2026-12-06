---
id: T-103
title: Đa AI - các AI tự giao việc cho nhau (Claude, Codex, agy)
type: feature
status: done
area: [core, studio, docs]
size: L
model: opus
depends: [T-033, T-102]
created: 2026-12-03
updated: 2026-12-06
---

## Ý bạn

- 👤 **Muốn:** 5ilence là app duy nhất nối Claude CLI, Codex CLI, Antigravity CLI; mục đích là "các AI tự giao việc cho nhau", chọn AI từng lượt chỉ là ví dụ.
- 👤 **Chọn:** ai quyết giao việc theo chế độ quyền (Manual hỏi từng lần, Auto AI tự quyết…); dùng đa AI cho cả phản biện chéo, san quota, thế mạnh riêng; làm cả ba CLI cùng đợt.
- 🤖 **Đề xuất:** học T3 Code (công cụ `delegate`, delta khi đổi hãng, mã giao việc), một tầng cha → con, con chỉ đọc chạy song song, con được sửa chạy lần lượt; chỉ user duyệt quyền.
- 👤 **Chọn:** viết ADR 0007 + thêm việc, xếp sau T-033.
- 🤖 **Trả lời:** đọc Cognition, Google Research: nhiều AI cùng sửa một tính năng thì kém đi; một AI sửa, AI khác đọc/review thì có lợi.
- 👤 **Chọn:** bắt đầu, review làm sớm; duyệt danh sách 7 việc con (2026-12-04).
- Nguồn: chat thảo luận đa AI (side session của «5ilence chat history storage») · 2026-12-03

- 👤 **Chọn:** AI master viết code, AI khác chỉ góp ý/review; hoãn T-103.6 (giao AI khác sửa file), đóng T-103 (2026-12-06).

## Mục tiêu

Làm đúng [ADR 0007](../../../../docs/adr/0007-multi-ai-orchestration.md): trong một chat của 5ilence, AI chính giao được việc cho AI của hãng khác (và cùng hãng), nhận kết quả, mọi lệnh của mọi AI qua cổng quyền của lõi. Thay ý tưởng T-018 (backend thứ hai).

## Phạm vi

**Làm** (chia thành việc con bên dưới):
- Lưu chat ở `chat.jsonl` do lõi giữ; chuyển tiêu đề, xoá, rewind, đếm context (T-032.x) khỏi file chat của Claude. Gộp vào đây: T-096 (rewind "chỉ trả code", "tóm tắt từ đây / tới đây"), T-098 (đếm lượt sau restart làm Checkpoint Restore so nhầm snapshot).
- Công cụ `delegate` + mã giao việc + luật quyền theo chế độ, chạy trước với Claude → Claude.
- Adapter Codex (`app-server`).
- Adapter `agy` (ACP); làm song song với adapter Codex.
- Chuyển giao ngữ cảnh khi đổi CLI (delta có giới hạn, nhãn tác giả, đánh dấu dữ liệu).
- Review ở phiên mới + review khác hãng, ghi kết quả từng lần.
- Hết quota: trạng thái "hết lượt", đề xuất giao cho CLI khác.

**Không làm (để sau):** `team.yaml` theo vai trò (gộp T-013 đổi model theo bước, cảnh báo quota), chiếu skill/hồ sơ/MCP sang CLI khác, hộp thư giữa các agent, SessionStore của Agent SDK.

## Thiết kế chung

- Theo [ADR 0007](../../../../docs/adr/0007-multi-ai-orchestration.md), hai đợt (Decision 10): đợt 1 chỉ đọc (review), đợt 2 giao việc được sửa file, chỉ khi đợt 1 đã dùng ổn hằng ngày.
- Một bên ghi tại một thời điểm, **lõi cưỡng chế** (không trông AI tự giác); review tối đa 2 vòng cho một lần sửa; người viết lọc góp ý theo điều user đã chốt. Ghi vào ADR ở T-103.1.
- Ghi nhận lần giao việc (`dispatch`, `dispatch_end`) vào nhật ký sự kiện lõi hiện có (`events.jsonl`) cho tới khi T-103.4 đưa vào `chat.jsonl`.
- Song song được: .2 với .3 (hai thư mục adapter); .4 với .1 (khác vùng file).

## Việc con

- [x] T-103.1 Công cụ `delegate` chỉ đọc, Claude giao Claude review ở phiên mới; thẻ giao việc trong Studio; sửa ADR · [chi tiết](T-103.1-delegate-review.md)
- [x] T-103.2 Adapter Codex (`app-server`), Codex nhận việc review · [chi tiết](T-103.2-codex-adapter.md) · blocked-by: T-103.1
- [x] T-103.3 Adapter agy (ACP, `strict`), agy nhận việc review · [chi tiết](T-103.3-agy-adapter.md) · blocked-by: T-103.1
- [x] T-103.4 Lõi tự lưu chat (`chat.jsonl`): kho, ghi từng lượt, `link`, chuyển `dispatch`, đếm lượt liên tục (gộp T-098) · [chi tiết](T-103.4-chat-store.md)
- [x] T-103.10 Danh sách, tên, lưu trữ, xoá chat đọc từ `chat.jsonl`; nhập chat cũ · [chi tiết](T-103.10-chat-list.md) · blocked-by: T-103.4
- [x] T-103.11 Rewind trên `chat.jsonl` + bản chụp git, thêm "chỉ trả code" (T-096 phần 1) · [chi tiết](T-103.11-rewind-chat-store.md) · blocked-by: T-103.4
- [x] T-103.14 Studio cho rewind: menu "chỉ trả code", hộp danh sách khi có xung đột, "Hoàn tác rewind" · [chi tiết](T-103.14-rewind-studio.md) · blocked-by: T-103.11
- [x] T-103.12 Điền bù `chat.jsonl` từ lịch sử CLI sau restart giữa lượt · [chi tiết](T-103.12-chat-backfill.md) · blocked-by: T-103.4
- [x] T-103.13 Rewind "tóm tắt từ đây / tới đây" (T-096 phần 2) · [chi tiết](T-103.13-rewind-summarize.md) · blocked-by: T-103.11, T-103.5
- [x] T-103.9 Lõi cưỡng chế Plan, Risk Engine bóc vỏ lệnh, code dùng chung của adapter · [chi tiết](T-103.9-core-mode-enforcement.md)
- [x] T-103.5 Chọn AI cho chat/lượt, chuyển ngữ cảnh khi đổi AI · [chi tiết](T-103.5-switch-cli.md) · blocked-by: T-103.2, T-103.4, T-103.9
- [x] T-103.6 Giao việc được sửa file, lõi chạy lại lệnh kiểm · bỏ (hoãn, master viết code; mở lại: T-136) · [chi tiết](T-103.6-delegate-edit.md)
- [x] T-103.7 Hết quota: "hết lượt", đề xuất giao AI khác · [chi tiết](T-103.7-quota-handoff.md) · blocked-by: T-103.2
- [x] T-103.8 Review tự động ở mốc do lõi quyết (sau lượt sửa nhiều file), cài đặt Tắt/Khi sửa nhiều file/Mỗi lượt sửa, dừng khi gần hết quota · [chi tiết](T-103.8-auto-review.md) · blocked-by: T-103.2

## Tiêu chí xong

- [x] Trong một chat, AI chính giao review cho Claude, Codex, agy và nhận kết quả; mọi lệnh của AI con qua `decide` của lõi — kiểm: test lõi của từng adapter → `npx vitest run src/delegate src/backends/codex/codex.test.ts src/backends/agy/agy.test.ts`: 44 pass (2026-12-06)
- [x] Hai AI không sửa file cùng lúc trong một chat — kiểm (đổi 2026-12-06, T-103.6 hoãn): AI con chạy Ask nên lõi từ chối sửa file, `delegate` quyền `edit` bị từ chối → `delegate.test.ts` (trong 44 pass ở trên)
- [x] (user) Dùng đợt 1 (review) hằng ngày trên Studio thật trước khi bắt đầu T-103.6 — user xác nhận 2026-12-06
