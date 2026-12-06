---
id: T-123
title: Điền bù chat.jsonl cho Codex/agy sau khi lõi khởi động lại giữa lượt
type: feature
status: done
phase: verify
area: [core]
size: M
model: opus
model-build: sonnet
depends: [T-103.12]
branch: feat/T-123-codex-agy-history
pr: 208
created: 2026-12-06
updated: 2026-12-07
---

## Ý bạn

User (2026-12-07) chọn làm song song 3 việc, tự làm tới merge: "bạn tự làm, khi ra đề xuất bạn tự verify lại đề xuất xem đã tối ưu chưa rồi bạn tự đánh giá và làm, không cần hỏi tôi, tự merge, tự cho phép (nếu không phải các hành động rủi ro, nguy hiểm)". Cổng duyệt coi như đã qua sau khi agent tự rà.

## Mục tiêu

Lõi chết giữa lượt của chat Codex hoặc agy: mở lại chat thì các câu trả lời và lệnh CLI đã làm sau lúc lõi chết hiện đủ trong chat, như Claude (T-103.12). Hôm nay hai CLI này chỉ đóng lượt `lost`, mất phần đó.

## Đọc trước

- `packages/core/src/sessions/backfill.ts` (`planBackfill`, `backfill`), `backfill.test.ts`
- `packages/core/src/backends/claude/history.ts` (mẫu chuyển lịch sử)
- `packages/core/src/backends/types.ts` → `HistoryItem`, `Backend.history`

## Thiết kế

Đã kiểm thật (2026-12-07, Codex 0.173.0, agy 1.5.25, script thử trong scratchpad):

- **Codex** `thread/read {threadId, includeTurns: true}` ở tiến trình `app-server` mới trả `thread.turns[]`, mỗi lượt có `status` và `items[]` cùng dạng `item/completed` trực tiếp. Mã `agentMessage` (`msg_…`) giữ nguyên → khớp `ref` đã ghi. Lệnh bị từ chối không có trong lịch sử (không sao: chỉ thêm cái thiếu).
- **agy** `session/load` phát lại `user_message_chunk`, `agent_message_chunk`, `tool_call` (trạng thái cuối) trước khi trả lời; **không** có mã tin, không có lý do dừng. Mã tin trực tiếp `${sessionId}:${n}` đếm lại từ 1 mỗi tiến trình → không dùng được để khớp.

Chọn:
- `codex/history.ts` `toCodexHistory(turns)`: `userMessage` → user (bỏ `PLAN_TURN_NOTE`), `agentMessage` → assistant (`ref` = item id), item công cụ qua `itemStart`/`itemEnd` có sẵn, `dynamicToolCall` → tên công cụ lõi. Lượt `completed` → `stop: "end_turn"` ở câu trả lời cuối. `CodexBackend.history` mở app-server ngắn như `listModels`.
- `agy/history.ts` `toAgyHistory(updates, sessionId)`: gom chunk thành tin như `flushMessage` (cắt ở công cụ và ở tin user), công cụ qua `shown`; tin "5ilence refused these calls" không tính là tin user (là lời nhắc lõi tự gửi tiếp). `ref` tổng hợp `history:n`; không có `stop` → lượt đóng `lost` nhưng câu trả lời vẫn được chép. `AgyBackend.history` mở `agy acp` ngắn, `session/load`, gom update tới khi có trả lời.
- `backfill.ts`, chung cho mọi CLI: khớp câu trả lời đã ghi theo `ref` **hoặc** cùng chữ (agy); `ref` đầu tiên không có trong lịch sử thì tìm lượt theo chữ prompt; prompt khớp khi **chứa** chữ đã gõ (agy dán hướng dẫn 5ilence trước tin đầu); file sửa lấy cả `args.paths` (Codex `fileChange`); đọc lịch sử lỗi hoặc quá 30 s → coi như không có lịch sử (lượt vẫn được đóng `lost`, trước đây lỗi làm lượt treo mở).

Đã cân, bỏ: đổi mã tin trực tiếp của agy cho ổn định qua tiến trình — sửa adapter đang chạy, vẫn không khớp với lịch sử vì agy không trả mã; so chữ đơn giản hơn.

## Kế hoạch

1. [x] Test đỏ: `planBackfill` khớp theo chữ khi `ref` khác, prompt có tiền tố, `paths`; `backfill` không treo khi `history` ném lỗi — `backfill.test.ts`
2. [x] Sửa `backfill.ts` cho xanh
3. [x] `codex/history.ts` + `CodexBackend.history` + test (FakeServer `thread/read`) — `codex.test.ts`
4. [x] `agy/history.ts` + `AgyBackend.history` + test (FakeServer `session/load` phát update) — `agy.test.ts`
5. [x] Docs adapter (`docs/adapters/codex-app-server.md`, `agy-acp.md`) + codemap nếu cần
6. [x] typecheck + test lõi, PR, merge

## Tiêu chí xong

- [x] Codex: lịch sử `thread/read` thành `HistoryItem`, chép đủ câu trả lời/lệnh còn thiếu, lượt xong → `end_turn` — kiểm: vitest `codex.test.ts` → 25 pass; gọi thật `CodexBackend.history` trên thread thử (0.173.0) → user, 2 câu trả lời, lệnh `echo hi`, `end_turn`
- [x] agy: lịch sử `session/load` thành `HistoryItem`, chép phần thiếu không trùng phần đã ghi — kiểm: vitest `agy.test.ts` + `backfill.test.ts` (khớp theo chữ) xanh; gọi thật `AgyBackend.history` (1.5.25) → user, 2 câu trả lời, lệnh `git --version`
- [x] Đọc lịch sử lỗi/treo không để lượt mở — kiểm: `backfill.test.ts` "reading the history fails" đỏ trước, xanh sau (13 pass)
- [x] typecheck + toàn bộ test lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` sạch; `npm test --workspace @silence/core` → 452 pass, 10 skip
- [ ] (user) Thử thật: tắt Studio giữa lượt Codex/agy, mở lại, chat hiện phần CLI đã làm tiếp

## Nhật ký

### 2026-12-07 · design → build · Opus
- Quyết định: so chữ cho agy thay vì sửa mã tin trực tiếp (xem Thiết kế)
- Phát hiện: `backfill` ném lỗi khi `history` lỗi → lượt không được đóng; sửa luôn vì adapter mới mở tiến trình con, dễ lỗi hơn

### 2026-12-07 · verify · Opus
- Phát hiện: thêm prompt so khớp `includes` thay `startsWith` và tìm theo chữ khi `ref` đầu không có trong lịch sử — áp chung, Claude cũng được (trước đây đóng `lost`)
- Phát sinh: đọc lịch sử lỗi nay bị nuốt (lượt đóng `lost`), không còn dòng audit `backfill {error}`; chấp nhận vì lượt không còn treo
