---
id: T-162
title: Taint giữ cho cả chat, không hết khi sang lượt mới
type: fix
status: done
phase: verify
area: [core, docs, studio]
size: S
model: opus
depends: []
branch: fix/T-162-taint-per-chat
pr: 271
created: 2026-12-09
updated: 2026-12-10
---

## Ý bạn

- 🤖 **Đề xuất:** T-162 là việc nên làm tiếp vì là lỗ bảo mật thật (bảng việc trống).
- 👤 **Chọn:** T-162; agent tự đề xuất, tự phản biện tới khi hết rủi ro rồi làm, tự merge, không hỏi.
- Nguồn: chat «task tiếp theo» · 2026-12-10

## Mục tiêu

AI đọc nội dung từ ngoài (trang web, MCP, câu trả lời của AI khác) thì lệnh shell sau đó phải hỏi user (`TAINTED_CONTEXT`). Trước đây cờ này bị xoá đầu mỗi lượt, trong khi nội dung đó vẫn nằm trong hội thoại: lượt sau một prompt injection chạy được `git status`, `npm test`… mà không hỏi.

## Phạm vi

**Làm:** taint theo chat (sống qua lượt, mở lại, fork, rewind); AI con của `delegate`/review tự taint; chữ thẻ quyền; spec.
**Không làm:** nút bỏ taint trên UI, nới taint của `delegate` (xem Phát sinh).

## Tái hiện

Test `manager.test.ts` "outside content taints the chat…": lượt 1 WebFetch, lượt 2 `git status` → trước sửa chạy luôn không thẻ hỏi (test treo, đỏ); sau sửa có thẻ với `TAINTED_CONTEXT`.

## Thiết kế

- Record mới `taint {turn, source}` trong `chat.jsonl`, ghi một lần khi chat chuyển sang taint (`SessionManager.taint`, qua `chat()` nên nằm sau record `user` của lượt). `ChatLog.state().tainted`.
- Bỏ `s.tainted = false` đầu lượt. Mở lại: đọc `state.tainted`. Rewind hội thoại: tính lại sau `truncate`. Fork: tính từ bản chép; chép lỗi thì giữ taint của chat nguồn. `copyConversation` chép `taint`.
- AI con (`runSide`): `tool.end` untrusted → taint view của nó (không ghi vào chat cha).
- Đã thử, bỏ: cờ `untrusted` trên record `tool` (phản biện độc lập đề xuất) — công cụ của lõi (`delegate`, `browser_*`) taint trong `run`, không gắn được chắc với một `tool.end`; record riêng gọn hơn.
- Phản biện độc lập (subagent) tìm ra 4 lỗ trong bản đầu: fork không nạp taint, rewind lệch cờ, AI con không tự taint, thiếu `taint` trong bộ lọc chép — đã sửa cả 4.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `vitest run src/sessions/manager.test.ts -t T-162` → trước: timeout (không thẻ hỏi); sau: pass
- [x] Taint sống qua lượt, rewind về trước lượt bị taint thì hết, fork chép đúng theo điểm cắt — kiểm: `rewind.test.ts -t T-162` → pass
- [x] Chat mở lại sau khởi động lại vẫn taint; chat sạch vẫn sạch — kiểm: `reopen.test.ts -t T-162` → pass
- [x] AI con đọc nội dung ngoài thì không chạy lệnh shell chỉ đọc nữa — kiểm: `delegate.test.ts` → 11 pass
- [x] Typecheck lõi + test lõi liên quan — kiểm: `pnpm --filter @silence/core typecheck`; 8 file (manager, reopen, rewind, chatLog, delegate, switchCli, summarize, backfill) → 118 pass
- [x] Studio — kiểm: `tsc --noEmit` sạch; `pnpm --filter @silence/studio test` → 507 pass
- [x] Docs — kiểm: `pnpm check:docs` → OK
- [ ] Test lõi xanh toàn bộ — kiểm: `ci-ok` của PR
- [ ] (user) Trên Studio: nhờ AI đọc một trang web, lượt sau nhờ chạy `git status` → có thẻ hỏi "Outside content in this chat"

## Phát sinh

- Review tự động: AI review đọc nội dung ngoài rồi đưa phát hiện cho AI viết, chat cha không bị taint.
- Lõi chết đúng lúc giữa lúc taint và lúc ghi record (ghi không chờ) → mở lại mất taint; cửa sổ vài ms.
- Không có cách thấy/bỏ taint trên UI ngoài rewind/fork; chat dùng `delegate` một lần thì mọi lệnh shell sau đều hỏi — cân nhắc chỉ taint khi AI con đã đọc nội dung ngoài.

## Nhật ký

### 2026-12-10 · Opus
- Xong trong một phiên: thiết kế → phản biện độc lập → sửa → kiểm.
