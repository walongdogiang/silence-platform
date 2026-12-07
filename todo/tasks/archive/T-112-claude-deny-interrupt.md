---
id: T-112
title: Adapter Claude — "từ chối và dừng lượt" qua hook PreToolUse dừng được Claude
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
model-build:
depends: []
branch: fix/T-112-claude-deny-interrupt
pr: 215
created: 2026-12-05
updated: 2026-12-07
---

## Ý bạn

- 🤖 **Cảnh báo:** adapter Claude bỏ mất cờ `interrupt` khi từ chối qua hook PreToolUse (phát sinh T-103.9, nhắc lại ở T-110).
- 👤 **Yêu cầu:** làm T-112 song song với T-138+T-120 và T-121; tự verify đề xuất tới khi tối ưu rồi implement, tự merge · 2026-12-07
- Nguồn: chat điều phối (`local_7af79e97`) · 2026-12-07

## Mục tiêu

Khi lõi từ chối một lệnh kèm "dừng lượt" (hiện là mọi lệnh tới sau khi user bấm Dừng, T-110), Claude dừng lượt ngay, không gọi model thêm lần nào, và lượt sau chạy bình thường.

## Phạm vi

**Làm:** hook PreToolUse trong `packages/core/src/backends/claude/index.ts`, test giả lập + test chạy thật, mô tả trong `docs/adapters/claude-sdk.md`.
**Không làm:** `sessions/manager.ts`, protocol, Studio; nhánh `canUseTool` (giữ nguyên `interrupt: true`).

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `options()` (hook `preToolUse`, `canUseTool`), `onResult` (xoá cờ `interrupting`).
- `packages/core/src/sessions/manager.ts` → `decideInner` bước 0 (`s.aborted` → `deny` + `interrupt: true`), `abort`.

## Tái hiện

- Các bước: `SILENCE_LIVE_CLAUDE=1 npx vitest run src/backends/claude/claude.live.test.ts -t T-112` (trong `packages/core`), lõi trả `deny` + `interrupt: true` cho lệnh đầu tiên.
- Mong đợi: lượt dừng sau lệnh bị từ chối, `turn.end` = `interrupted`.
- Thực tế (chạy thật, trước khi sửa): Claude gọi model thêm một lần để viết câu trả lời ("The `echo one` command was blocked…"), lượt kết thúc `completed`.

## Thiết kế

**Đã chốt:** khi `Decision` là `deny` có `interrupt`, hook trả thêm `continue: false, stopReason: <lý do>` (vẫn giữ `permissionDecision: deny`) và bật cờ `interrupting` để `turn.end` báo `interrupted`; cờ được xoá ở `onResult` như với `interrupt()`.

**Đã thử, bỏ:**
- Adapter tự gọi `q.interrupt()` khi gặp deny + interrupt: thêm một yêu cầu điều khiển gửi CLI, dễ để lại trạng thái "interrupted" cho lượt sau nếu tới muộn (lo ngại của T-110/T-143); `continue: false` dừng ngay trong lượt nên không cần.

**Tự rà đề xuất:**
- Vòng 1 — `continue: false` có thật sự kết thúc lượt? Chạy thật: có, `result` tới ngay (`stop_reason: tool_use`), không có tin trả lời của model. Lần chạy có hai lệnh song song trong cùng tin: cả hai qua hook, cả hai bị từ chối, rồi lượt dừng → test thật kiểm "không có câu trả lời chữ" thay vì "chỉ một lệnh".
- Vòng 2 — trạng thái adapter cho lượt sau: cờ `interrupting` bật trong hook, xoá ở `onResult`; hook chỉ chạy giữa lượt nên luôn có `result` theo sau (đã thấy thật). Lượt kế: `completed`, trả lời "ok" (thật + giả lập). `s.sent`/`aborted` ở lõi không đổi.
- Vòng 3 — chế độ quyền: chỉ nhánh `deny` có `interrupt` đổi; lõi chỉ trả cờ này ở bước 0 của `decideInner` (sau Dừng, mọi chế độ kể cả Bypass). Từ chối thường, chặn cứng, Ask/Plan không mang cờ → đầu ra hook y như cũ (test giả lập kiểm không có `continue`). `permissionDecision: deny` vẫn giữ nên lệnh không bao giờ chạy.
- Vòng 4 — đụng nhau với Dừng của lõi: `abort` đã gọi `handle.interrupt()` trước; một lượt chỉ có một `result` nên cờ chỉ xoá một lần, không kẹt. Không vòng nào ra điểm mới.

## Kế hoạch

1. [x] Test đỏ tái hiện: chạy thật (`claude.live.test.ts`) + giả lập (`claude.test.ts`) · kiểm: cả hai đỏ trước khi sửa.
2. [x] Hook trả `continue: false` + bật `interrupting` · `index.ts` → `options()` · kiểm: hai test xanh.
3. [x] Typecheck + toàn bộ test lõi; cập nhật `docs/adapters/claude-sdk.md`; `npm run check:docs` → OK.

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `npx vitest run src/backends/claude/claude.test.ts -t T-112` → trước sửa đỏ (thiếu `continue: false`), sau sửa xanh
- [x] Claude thật dừng lượt, không gọi model thêm, lượt sau bình thường — kiểm: `SILENCE_LIVE_CLAUDE=1 npx vitest run src/backends/claude/claude.live.test.ts -t T-112` → trước sửa đỏ (`completed`, Claude viết câu trả lời), sau sửa xanh (`interrupted`, lượt 2 `completed` "ok")
- [x] Typecheck và toàn bộ test lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` → sạch; `npm test --workspace @silence/core` → 457 pass, 12 skip
- [ ] (user) Trên Studio thật: gửi tin cho Claude, bấm Dừng lúc nó đang chạy lệnh → không còn câu trả lời "lệnh bị chặn…" sau khi dừng

## Phát sinh

- Lệnh của subagent (tool `Task`) bị từ chối kèm dừng: chưa kiểm `continue: false` trong subagent có dừng cả lượt chính không; khi bấm Dừng lõi vẫn gọi `interrupt()` nên hiện không gây hại.

## Nhật ký

### 2026-12-07 · bước 1–3 · Opus
- Phát hiện: lần chạy thật thứ hai Claude gửi hai lệnh song song trong một tin; cả hai qua hook trước khi lượt dừng.
- Quyết định: bật `interrupting` ngay trong hook để `turn.end` báo `interrupted` (khớp `canUseTool` + `interrupt()`).
