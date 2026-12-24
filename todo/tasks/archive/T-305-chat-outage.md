---
id: T-305
title: Lượt chat chết vì mất mạng hoặc Claude quá tải kết thúc bằng lỗi
type: fix
status: done
phase: verify
area: [core, studio]
size: M
model: opus
model-build: sonnet
effort-build: medium
depends: [T-280.11]
branch: fix/T-305-chat-outage
created: 2026-12-24
updated: 2026-12-24
---

## Ý bạn

- 🤖 **Đề xuất** (chat làm T-280.11): chat thường coi lượt chết vì mất mạng hay quá tải là đã xong; sửa ở PR riêng vì user thấy được thay đổi.
- 👤 **Chọn:** duyệt phương án và chữ trên thẻ ở cổng duyệt.
- Nguồn: phiên T-280.11 giao sang · 2026-12-24

## Mục tiêu

Lượt chat với Claude chết vì mất mạng hoặc quá tải thì kết thúc bằng lỗi, có thẻ nói chuyện gì xảy ra và nút Retry; không chạy kiểm hay review, câu lỗi không thành câu trả lời của AI.

## Phạm vi

**Làm:** adapter Claude, mã lỗi `network`, thẻ lỗi ở Studio, AI giả của e2e, việc vắng mặt vẫn chờ như cũ.
**Không làm:** lỗi API khác (4xx); hiện tiến độ trong lúc Claude tự thử lại; Codex, agy.

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `onMessage` (`assistant`), `onResult`, `outageOf`.
- `sessions/manager.ts` → `NAMED_ERRORS`; `jobs/runner.ts` → hàm gửi tin; `renderer/errorCopy.ts`.
- T-280.11 (PR #473): bảng số đo. T-253 (PR #419): thẻ lỗi, Retry; ghi rõ chưa thử quá tải thật.

## Tái hiện

Mất mạng hoặc API trả 529 lúc chat: Claude Code (2.1.327) tự thử khoảng 3 phút rồi gửi `result.success` với `is_error: true`, `terminal_reason: "api_error"`. Mong đợi: lượt lỗi. Thực tế: `stop: "completed"`, câu lỗi vào `chat.jsonl` như lời AI, kiểm và review chạy trên lượt đó. T-253 dựa vào nhãn `overloaded`, thứ Claude thật không gửi ở cuối lượt.

## Thiết kế

- **Adapter:** `outageOf` có giá trị → một `error` (`network` | `overloaded`, `retryable`) rồi `turn.end` `stop: "error"`; `outage` giữ nguyên cho việc vắng mặt. Stop của user → `interrupted`, hết quota → `quota`, đều không có `error` này. Bỏ `error` sớm theo nhãn `overloaded` (không bao giờ thành hai thẻ).
- **Câu lỗi không phải lời AI:** tin mang nhãn `server_error` / `unknown` / `overloaded` được giữ tới `result`, vì chỉ `result` cho biết lượt chết hay Claude đã hồi phục. Chết: chữ vào `error`. Hồi phục: phát như thường, trước tin kế.
- **Chữ:** `message` của lõi là câu đọc được kèm câu lỗi gốc, vì điện thoại hiện nguyên `message`; Studio có chữ riêng, câu gốc ở "Technical details".
- **Việc vắng mặt** vẫn chờ theo `outage`; câu lỗi lấy từ `error` nên mỗi lần hỏng vẫn một dòng `problem`.
- **AI phụ** (`delegate`, review, tóm tắt) chạy bằng Claude: giờ báo hỏng thay vì nhận câu lỗi làm kết quả.

## Kế hoạch

1. [x] Test đỏ: `claude.test.ts`, `sessions/chatOutage.test.ts` (adapter thật + lõi thật, có lượt đối chứng chạy kiểm và review), `errorCards.test.ts`, `errorCopy.test.ts`.
2. [x] Lõi, protocol 0.1.32, `jobs/runner.ts`.
3. [x] Studio: `errorCopy.ts`, `i18n.ts`, `types.ts`; `fakeClaude.ts`; `e2e/error-cards.spec.ts`.
4. [x] Đo lại bằng Claude Code thật; docs.

## Tiêu chí xong

- [x] Test dùng hình dạng lỗi đã đo, đỏ trước, xanh sau — kiểm: `vitest run claude.test.ts errorCards.test.ts chatOutage.test.ts` → 6 đỏ trước khi sửa, xanh hết sau
- [x] Lượt đó không chạy kiểm hay review; cùng sửa đổi ở lượt bình thường thì có — kiểm: `chatOutage.test.ts`
- [x] Việc vắng mặt vẫn chờ và làm tiếp — kiểm: `vitest run jobs/durable.test.ts jobs/report.test.ts jobs/runner.test.ts` → 71 pass
- [x] Hai thẻ đúng chữ đã duyệt, Retry chạy lại được — kiểm: `test:e2e error-cards.spec.ts` → 4 pass, đã xem ảnh nền tối và sáng
- [x] Claude Code thật cho đúng kết quả đó — kiểm: `SILENCE_LIVE_API_ERRORS=1 vitest run apiErrors.live` → 5 pass (khoảng 4 phút)
- [x] Typecheck, test Studio, docs — kiểm: `core typecheck` sạch, `studio test` → 793 pass, `check:docs`, `check:rules`
- [ ] (CI) Toàn bộ test lõi và e2e

## Phát sinh

- Khoảng 3 phút Claude tự thử lại, chat chỉ hiện "Working": adapter bỏ qua `api_retry`. Có thể hiện "No connection, trying again".
- Lỗi API khác ở cuối lượt (4xx như `invalid_request`) vẫn được coi là lượt hoàn thành.
