---
id: T-110
title: Nút Dừng không dừng ngay khi lượt vừa bắt đầu
type: fix
status: in-progress
phase: verify
area: [core]
size: M
model: opus
model-build:
depends: []
branch: fix/T-110-stop-turn
pr:
created: 2026-12-05
updated: 2026-12-07
---

## Ý bạn

- 🤖 **Cảnh báo:** thấy khi thử T-103.10 trên Studio thật: bấm Dừng lúc Claude vừa khởi động thì lượt treo "Stopping…" hơn 1 phút, agent vẫn xin quyền tiếp; lượt chỉ hết (`interrupted`) sau khi từ chối các thẻ quyền · 2026-12-05
- 👤 **Chọn:** làm T-110 ở chat này, song song với T-141 ở chat khác · 2026-12-07

## Mục tiêu

Bấm Dừng ở bất kỳ lúc nào của lượt (kể cả lúc lõi còn đang chuẩn bị, CLI chưa nhận tin) thì lượt dừng trong vài giây và không hiện thêm thẻ xin quyền.

## Phạm vi

**Làm:** đường `session.abort` trong lõi: Dừng lúc lượt đang chuẩn bị, lệnh tới sau khi đã bấm Dừng.
**Không làm:** T-112 (hook PreToolUse của Claude mất cờ `interrupt` khi từ chối); giao diện Studio (nút, chữ "Stopping…").

## Đọc trước

- `packages/core/src/sessions/manager.ts`: `prompt` (đặt `s.running = true` trước `startTurn`), `startTurn` (đặt lại `s.aborted = false` **sau** các bước `await`), `abort`, `decideInner`, `denyPending`.
- `packages/core/src/backends/claude/index.ts`: `interrupt()` đặt cờ `interrupting`, chỉ xoá ở `onResult`.
- Test mẫu: `manager.test.ts` → "abort while a permission is pending denies it and interrupts the backend".

## Tái hiện

Suy từ code, chưa chạy lại trên Studio thật.

- Các bước: gửi tin cho Claude, bấm Dừng ngay (trong lúc lõi còn chờ snapshot git / đổi CLI / đọc `chat.jsonl` ở đầu `startTurn`).
- Mong đợi: lượt dừng ngay, CLI không nhận tin.
- Thực tế (suy từ code):
  1. `abort` đặt `s.aborted = true` và gọi `handle.interrupt()` khi CLI chưa có lượt nào để dừng (bị bỏ qua). Sau đó `startTurn` đặt lại `s.aborted = false` rồi vẫn gửi tin: lượt chạy như thường.
  2. `decideInner` không xem `s.aborted`, nên lệnh tới sau khi bấm Dừng vẫn hiện thẻ xin quyền.
  3. Cờ `interrupting` của adapter Claude còn bật, nên lượt đó (và có thể cả lượt sau) kết thúc là `interrupted`, nhưng chỉ sau khi agent làm xong.

## Thiết kế

**Đã chốt:**
- Ghi nhận Dừng ngay từ đầu lượt: `prompt` đặt lại `s.aborted = false` lúc vào (đồng bộ, trước mọi `await`), `startTurn` bỏ dòng đặt lại. Sau các bước chuẩn bị, nếu `s.aborted` thì không gửi tin cho CLI; lượt kết thúc `interrupted`.
- Chỉ gọi `handle.interrupt()` khi tin đã gửi cho CLI (cờ mới `s.sent`, bật ngay trước `handle.send`), để không để lại cờ `interrupting` cho lượt sau.
- Sau khi bấm Dừng, lệnh mới bị từ chối ngay (không thẻ), lý do "the user stopped the turn", ghi audit `by: "user"`.

**Ràng buộc không được phá:** hàng đợi (`queued`) vẫn như cũ; review tự động không chạy sau lượt bị dừng; test abort hiện có vẫn xanh.

## Kế hoạch

1. [x] Test đỏ tái hiện: Dừng trong lúc `startTurn` còn chờ (snapshot giả chậm) → mong `done {stop: "interrupted"}`, CLI không nhận tin, không có sự kiện `permission`; và lượt kế tiếp kết thúc `completed` · `manager.test.ts` · kiểm: chạy thấy đỏ.
2. [x] Test đỏ: sau `session.abort`, hook gọi thêm một lệnh cần duyệt → bị từ chối ngay, không có sự kiện `permission` · `manager.test.ts`.
3. [x] Sửa `prompt` / `startTurn` / `abort` (cờ `s.sent`, đặt lại `aborted` lúc vào `prompt`, bỏ gửi khi đã dừng) · `manager.ts` · kiểm: test bước 1 xanh.
4. [x] `decideInner` từ chối khi `s.aborted` · `manager.ts` · kiểm: test bước 2 xanh.
5. [x] Typecheck + toàn bộ test lõi; không đổi chỗ hàm nên `docs/codemap.md` giữ nguyên; sửa `docs/frontend/status.md` (mô tả Dừng cũ của Engine).

## Tiêu chí xong

- [x] Test tái hiện Dừng lúc chuẩn bị: đỏ trước, xanh sau — kiểm: `npx vitest run src/sessions/manager.test.ts` → trước sửa đỏ (CLI nhận "first"), sau sửa 31 pass
- [x] Lệnh tới sau khi bấm Dừng bị từ chối ngay, không thẻ quyền — kiểm: test "a tool call that comes after Stop…" → trước sửa treo (timeout 5 s), sau sửa xanh
- [x] Dừng trước khi gửi không làm lượt sau báo `interrupted` — kiểm: cùng test bước 1 (lượt kế `completed`, `interrupt` không bị gọi)
- [x] Typecheck và toàn bộ test lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` → sạch; `npm test --workspace @silence/core` → 443 pass, 10 skip
- [ ] (user) Trên Studio thật: gửi tin cho Claude, bấm Dừng ngay → dừng trong vài giây, không còn thẻ xin quyền

## Phát sinh

- Dừng giữa hai vòng tự sửa sau kiểm (verify) hoặc lúc review đưa lỗi cho agent: CLI đang rảnh nhưng `s.sent` vẫn bật, nên `interrupt()` có thể để lại cờ "interrupted" cho lượt sau (cả ba adapter chỉ xoá cờ khi lượt kết thúc). Chưa thấy thật; suy từ code.
- `docs/security/permissions.md` (mục Stop) còn nói "Engine"; sửa cần user đồng ý vì là `docs/security/`.

## Nhật ký

### 2026-12-07 · design → plan · Opus
- Phát hiện: nguyên nhân suy từ code (mục Tái hiện), chưa chạy lại trên Studio; test bước 1 sẽ xác nhận.
- Bước kế: chờ cổng duyệt, rồi bước 1.

### 2026-12-07 · bước 1–5 · Opus
- Phát hiện: test đỏ xác nhận cả ba nguyên nhân ở Tái hiện (CLI nhận tin dù đã Dừng; lượt kết thúc `interrupted` chỉ nhờ cờ kẹt của adapter; lệnh sau Dừng treo chờ thẻ).
- Quyết định: lệnh sau Dừng trả `interrupt: true` để nhánh `canUseTool` của Claude cũng dừng; nhánh hook PreToolUse vẫn mất cờ này (T-112).
- Phát hiện: lượt bị dừng trước khi gửi vẫn tới CLI ở lượt sau qua bản ghi chat (`buildDelta`): "[turn 1 · claude] stopped: interrupted". Đúng ý, test kiểm theo đó.
