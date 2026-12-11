---
id: T-143
title: Dừng giữa hai vòng tự sửa / lúc review để lại cờ "interrupted" cho lượt sau
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-143-stop-interrupted-flag
pr: 280
created: 2026-12-06
updated: 2026-12-12
---

## Ý bạn

- 🤖 **Cảnh báo:** bấm Dừng giữa hai vòng tự sửa (verify) hoặc lúc review có thể để lại cờ "interrupted" của adapter cho lượt sau (phát sinh T-110)
- 👤 **Chọn:** làm T-143 (Khuyến nghị); tự rà đề xuất tới khi hết rủi ro rồi làm, tự merge
- Nguồn: chat «/todo task tiếp theo» · 2026-12-12

## Mục tiêu

Bấm Dừng khi lõi đang chạy kiểm (verify) hay đang chờ AI review — lúc CLI đã xong lượt và đang rảnh — không được làm hỏng lượt chat sau, và không được gửi thêm vòng sửa nào cho CLI.

## Phạm vi

**Làm:** `SessionManager` chỉ gọi `interrupt()` khi CLI đang chạy một lượt; không gửi vòng sửa verify sau Dừng.
**Không làm:** sửa adapter (Claude/Codex/agy); dừng giữa chừng lệnh kiểm đang chạy (xem Phát sinh).

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `abort` (điều kiện `s.running && s.sent`), `startTurn` (đặt `s.sent`), `afterTurn` (vòng sửa: `retry`, `handle.send(fixPrompt)`), `reviewTurn` (`handle.send(writerPrompt)`), nhánh `turn.end` của hàm map sự kiện, `finishTurn` (xoá `s.sent`)
- Adapter bật cờ khi `interrupt()`: `backends/claude/index.ts` (`interrupting`, chỉ xoá ở `turn.end`), `backends/codex/index.ts`, `backends/agy/index.ts` (cờ bật thì mọi yêu cầu quyền bị `CANCELLED`)
- Test: `packages/core/src/verify/verify.test.ts` → `describe("verify after a turn")`

## Tái hiện

- **Các bước:** lượt agent sửa file → CLI kết thúc lượt (`turn.end`) → lõi chạy lệnh kiểm (`afterTurn`) → user bấm Dừng khi lệnh kiểm còn chạy, lệnh kiểm hỏng.
- **Mong đợi:** không gọi `interrupt()` (CLI đang rảnh), không gửi vòng sửa, lượt kết thúc `interrupted`; lượt sau chạy bình thường.
- **Thực tế (suy từ code):** `s.sent` vẫn bật từ lúc gửi tin đầu (chỉ `finishTurn` xoá) → `abort` gọi `interrupt()` lên CLI rảnh → adapter bật `interrupting` và giữ tới `turn.end` kế. Thêm nữa `retry` chỉ xét `s.running` (Dừng không xoá) → lõi vẫn gửi vòng sửa cho CLI sau Dừng. Hậu quả: lượt sau báo `interrupted` dù xong (Claude/Codex: không kiểm, không review), agy còn huỷ mọi tool call của lượt sau.

## Thiết kế

- **Đã chốt:** `s.sent` nghĩa là "CLI đang chạy một lượt của mình": xoá ở `turn.end` (trước verify/review), bật lại ngay trước `handle.send` của vòng sửa verify và của tin review gửi cho người viết. `afterTurn` tính `retry` kèm `!s.aborted`, sau mọi `await`, để không có khe giữa kiểm và gửi.
- **Đã thử, bỏ:** chặn ở từng adapter (`interrupt()` không làm gì khi không có lượt mở) — sửa 3 adapter, mà không chặn được vòng sửa gửi sau Dừng; một chỗ ở lõi phủ mọi CLI.
- Ràng buộc: Dừng khi CLI đang chạy (lượt chính, vòng sửa, lượt xử lý review) vẫn phải gọi `interrupt()` (test T-110 hiện có).

## Kế hoạch

1. [x] Test tái hiện trong `verify.test.ts`: fake đếm `interrupt`; lệnh kiểm ghi file đánh dấu rồi chờ ~1,5 s rồi hỏng; Dừng khi thấy file đánh dấu → mong `interrupt` = 0, `sent` = 1, `done` = `interrupted`. Chạy thấy đỏ.
2. [x] Sửa `manager.ts` theo Thiết kế; test bước 1 xanh.
3. [x] Chạy `verify.test.ts`, `manager.test.ts`, `autoReview.test.ts` và typecheck lõi.

## Tiêu chí xong

- [x] Test tái hiện (verify + review): đỏ trước, xanh sau — kiểm: `vitest run src/verify/verify.test.ts src/review/autoReview.test.ts -t T-143` → đỏ trước sửa (`interrupt` = 1), xanh sau
- [x] Dừng khi CLI đang chạy vẫn gọi `interrupt()` — kiểm: `vitest run src/verify/verify.test.ts src/review/autoReview.test.ts src/sessions/manager.test.ts` → 77 pass
- [x] Typecheck lõi sạch — kiểm: `pnpm --filter @silence/core typecheck` → không lỗi
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR

## Phát sinh

- Bấm Dừng khi lõi đang chạy lệnh kiểm: các lệnh kiểm còn lại vẫn chạy hết rồi mới báo xong (không hại, chỉ tốn thời gian); có thể dừng vòng lặp kiểm khi `s.aborted`.

## Nhật ký

### 2026-12-12 · design + plan · Opus
- Quyết định: sửa ở lõi, không ở adapter (xem Thiết kế); tự rà theo yêu cầu user, không dừng cổng duyệt
- Phát hiện: lỗi thứ hai cùng gốc — vòng sửa verify vẫn gửi sau Dừng

### 2026-12-12 · build + verify · Opus
- Thêm test cho nhánh review (`autoReview.test.ts`): Dừng lúc AI review chạy chỉ dừng AI review, không dừng CLI viết code
