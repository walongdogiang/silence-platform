---
id: T-216
title: Ô chọn chế độ giữ Plan / Ask sau khi trang Studio nạp lại
type: fix
status: in-progress
phase: verify
area: [studio, core]
size: S
model: sonnet          # effort medium
model-build: sonnet    # effort medium
depends: []
branch: fix/T-216-mode-after-reload
pr:
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 🤖 **Cảnh báo:** khi làm T-214, ô chọn chế độ không được khôi phục sau Ctrl+R.
- 👤 **Chọn:** ghi thành việc riêng ở Later, rồi giao làm.
- Nguồn: phiên T-214 (`local_d9221b8d-c693-41b4-abf6-ea8d4cde16cc`) · 2026-12-14

## Mục tiêu

Sau khi trang Studio nạp lại, ô chọn chế độ hiện đúng chế độ lõi đang giữ cho chat đang mở, để góp ý gõ vào ô nhập không chạy ở Agent khi chat đang Plan / Ask.

## Phạm vi

**Làm:** khôi phục ô chọn chế độ một lần khi trang vừa nạp.
**Không làm:** chế độ riêng cho từng chat (đổi chat vẫn giữ nguyên ô chọn như hiện nay); nhớ chế độ đã chọn mà chưa gửi tin nào; nhớ qua lần lõi khởi động lại.

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `pending`, `setMode`, case `"mode"`.
- `apps/studio/src/renderer/pendingRestore.ts` → `restorePlan`; `App.tsx` → `resync`, `send`, `mode`.

## Tái hiện

Chọn Plan → gửi tin → Ctrl+R. Mong đợi: ô vẫn "Plan". Thực tế (đọc code): ô về "Agent", tin kế gọi `session.set_mode agent`.

## Thiết kế

Nguyên nhân: `mode` là state của renderer, khởi tạo "agent"; `session.pending` không trả chế độ của chat.

- a) **(đề xuất)** `session.pending` trả thêm chế độ từng chat; lúc nạp, ô chọn lấy chế độ của chat đang mở.
- b) Studio tự nhớ giá trị ô chọn (`sessionStorage`): nhớ cả lựa chọn chưa gửi, nhưng không theo lõi (vd Claude tự vào Plan ở chat nền).
- c) Mỗi chat một chế độ, ô chọn đổi theo chat: thay đổi sản phẩm, lớn hơn.

Ràng buộc: live `mode_changed` mới hơn (theo `seq`) thắng câu trả lời; user đã tự chọn hoặc đã gửi trong lúc chờ thì không ghi đè.

## Câu hỏi mở

- [x] Chọn a (user duyệt 2026-12-14: "ok, làm tới merge").

## Kế hoạch

1. [x] Test đỏ: case e2e "Plan và Ask còn nguyên sau reload" trong `apps/studio/e2e/approval-reload.spec.ts` · kiểm: chạy thấy đỏ.
2. [x] `manager.ts::pending` + `SessionPendingResult` (protocol) thêm `modes: [{session_id, mode}]` · kiểm: test mới trong `manager.test.ts`.
3. [x] `pendingRestore.ts::restorePlan` trả `modes` (chỉ khi vừa nạp, `mode_changed` mới hơn thắng); `App.tsx::resync` đặt ô chọn cho chat đang mở nếu user chưa đụng · kiểm: `pendingRestore.test.ts`.
4. [x] `docs/adapters/protocol.md` (mục T-213), dòng `docs/codemap.md` · kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] e2e: chat Plan và chat Ask, reload → ô chọn vẫn Plan / Ask; đỏ trước, xanh sau — kiểm: `pnpm studio:e2e` → 26 pass (trước khi sửa: đỏ)
- [x] Lõi trả đúng chế độ cho chat của client này — kiểm: `vitest run pendingCards.test.ts manager.test.ts` → 51 pass
- [x] Studio: `mode_changed` mới hơn thắng, không khôi phục khi chỉ trả lời thẻ — kiểm: `pnpm --filter @silence/studio test` → 582 pass
- [x] Kiểu đúng — kiểm: `tsc` lõi + Studio → không lỗi
- [x] Docs — kiểm: `pnpm check:docs`, `check:rules` → OK
- [ ] (user) Studio thật: chọn Plan, gửi một tin, Ctrl+R → ô vẫn "Plan".

## Nhật ký

### 2026-12-14 · build · Sonnet
- Phát hiện: câu trả lời `session.pending` tới trước khi Studio mở lại chat (`sessionIdRef` còn rỗng) → giữ `modes` lại, áp khi chat đầu tiên mở.
- Phát hiện: tin nhắn e2e có chữ "ask" kích hoạt kịch bản hỏi quyền của AI giả.
