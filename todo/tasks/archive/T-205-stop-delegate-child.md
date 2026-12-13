---
id: T-205
title: Bấm Dừng phải chặn cả AI con của delegate
type: fix
size: S
area: core
status: done
branch: fix/T-205-stop-delegate-child
pr: 312
model: opus
model-build: opus
updated: 2026-12-13
phase: verify
---

## Mục tiêu

Bấm Dừng thì AI con (`delegate`, review tự động) cũng dừng: không hiện thẻ hỏi duyệt mới, thẻ đang chờ thành "stopped" (không phải "expired"). Phát sinh từ T-105.

## Tái hiện

AI con quyết định trên bản sao `view = { ...s, … }` chụp lúc nó bắt đầu, nên giữ `aborted` và `cardGen` cũ. Sau Dừng, lệnh kế của con vẫn hiện thẻ (test treo chờ thẻ thứ hai).

## Thiết kế

- `SessionManager.sideView(s, id)`: cùng bản sao như trước, nhưng `aborted` và `cardGen` là getter đọc thẳng từ chat cha. Dùng cho cả `runChild` và review tự động.
- `runChild` thêm `abortable: true` (như review): Dừng lúc CLI con còn đang khởi động thì con kết thúc luôn (phản biện độc lập chỉ ra).

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `vitest run src/delegate/delegate.test.ts -t T-205` → trước: treo 30 s (thẻ thứ hai); sau: 13/13 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Review tự động và thẻ cũ không đổi — kiểm: `vitest run src/review/auto.test.ts src/review/autoReview.test.ts src/sessions/staleApproval.test.ts` → 48 pass
- [x] Spec quyền mục Dừng ghi AI con — kiểm: `pnpm check:docs` → OK
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR

## Phát sinh

- Bản sao của AI con còn giữ cũ chế độ quyền (đổi Bypass → Manual giữa lúc con chạy không tới con) và luật (thẻ "Luôn cho phép" của con chỉ làm mới luật của bản sao, chat cha dùng luật cũ tới lượt sau). Theo phản biện độc lập; chưa kiểm bằng test.

## Nhật ký

### 2026-12-13 · build+verify · Opus
- Phản biện độc lập (subagent): ship; không ai gán `view.aborted`/`view.cardGen`; reset `aborted` ở lượt mới không tệ hơn trước.
