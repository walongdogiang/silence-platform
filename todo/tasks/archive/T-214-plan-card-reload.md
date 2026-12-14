---
id: T-214
title: Thẻ "Duyệt plan" hiện lại sau khi trang Studio nạp lại
type: fix
status: done
phase: verify
area: [core, studio]
size: S
model: opus
model-build: sonnet
depends: [T-213]
branch: fix/T-214-plan-card-reload
pr: 322
created: 2026-12-14
updated: 2026-12-14
---

# T-214 Thẻ "Duyệt plan" hiện lại sau khi trang Studio nạp lại

## Ý bạn

T-213 đã cho thẻ duyệt lệnh và thẻ câu hỏi hiện lại sau khi nạp lại trang; thẻ plan (nút "Approve plan") vẫn mất. User muốn thẻ việc và cổng duyệt ghi cả model lẫn effort cho pha đề xuất và pha code.

## Mục tiêu

Agent nộp plan ở chế độ Plan, rồi trang Studio nạp lại (Ctrl+R, main tự nạp lại sau crash, hoặc mở lại cửa sổ từ khay ở T-007) → thẻ plan và nút "Approve plan" hiện lại đúng chat đó, bấm được. Giờ thẻ mất; lượt đã xong nên không kẹt, nhưng user phải gõ tay "làm đi".

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `pending(ctx)` (T-213), chỗ phát sự kiện `plan` (`decide`: `submit_plan`; cuối lượt của CLI không có công cụ plan), `startTurn`, `rewind`, `summarizeTurns`, `close`.
- `packages/protocol/src/index.ts` → `SessionPendingResult`.
- `apps/studio/src/renderer/pendingRestore.ts` → `restorePlan`; `App.tsx` → `resync`, `plans`/`setPlanFor`, nhánh `ev.type === "plan"` trong `handle`.

## Bối cảnh

- Thẻ plan chỉ nằm trong bộ nhớ React (`plans`, mỗi chat một plan). Lõi phát sự kiện `plan` rồi quên; khác thẻ duyệt lệnh, không có lời hứa nào chờ trả lời.
- Renderer đóng thẻ plan khi: gửi tin mới (`send`, kể cả "Approve plan"), điện thoại gửi lượt (`user_prompt`), tua lại (rewind), tóm tắt, xoá chat. Không đóng khi lượt `done`.
- T-213 đã có `session.pending` + `resync(withRuns)` + chống đua bằng `seq`; việc này nối thêm plan vào cùng đường.

## Tái hiện

1. Chọn chế độ Plan, gửi một yêu cầu; agent nộp plan → thẻ có nút "Approve plan".
2. Ctrl+R.
3. Thẻ mất, chat như chưa có plan.

Test tái hiện (lõi): sau khi agent nộp plan ở chế độ Plan, `session.pending` phải trả plan đó → hiện chưa có trường `plans` nên đỏ.

## Thiết kế

Phương án:

- **a) Lõi nhớ plan đang chờ, trả qua `session.pending` (chọn).** Lõi là nguồn sự thật như T-213; điện thoại gửi lượt mới khi Studio đang đóng cửa sổ thì plan cũ tự hết hạn.
- b) Renderer lưu plan vào `localStorage`. Bỏ: ít code hơn nhưng lệch với lõi — điện thoại gửi lượt mới lúc cửa sổ đóng (T-007, lõi vẫn chạy ở khay) thì mở lại vẫn hiện plan cũ, bấm "Approve plan" sẽ bảo agent làm theo plan đã cũ.

Chi tiết a):

1. **Lõi nhớ plan.** `Session.plan?: { markdown: string }`. Một hàm nhỏ `showPlan(s, markdown)` vừa phát sự kiện `plan` vừa ghi `s.plan`; thay cả 3 chỗ đang `emit` plan (đúng như renderer hiện thẻ cho mọi sự kiện `plan`).
2. **Lõi xoá plan** ở những chỗ renderer cũng đóng thẻ: `startTurn` (lượt mới, gồm Approve và điện thoại), `rewind`, `summarizeTurns`, `close`/`delete` (phiên mất thì plan mất theo).
3. **`session.pending`** thêm `plans: Array<{ session_id, markdown }>` (chỉ chat có client là người gọi, như `cards`). Trường thêm, renderer cũ bỏ qua.
4. **Protocol** thêm `plans` vào `SessionPendingResult`.
5. **Renderer** — `restorePlan` trả thêm `plans`; chỉ khi trang vừa nạp (`withRuns`), vì sau khi trả lời một thẻ thì Studio chưa từng mất plan. Bỏ plan của chat khi: Studio không biết chat đó, đã hiện plan cho chat đó, hoặc có sự kiện sống mới hơn ảnh chụp (`seq` lớn hơn) loại `plan` hoặc `user_prompt` cho chat đó. Dựng lại qua cùng nhánh `plan` của `handle` với `replay: true` (chat nền vẫn bật chấm chưa đọc).

Ví dụ: agent nộp plan "1. Sửa a.txt"; Ctrl+R → thẻ plan và "Approve plan" hiện lại; bấm → Studio chuyển sang Agent và gửi lời bảo làm theo plan.

**Không đổi:** cách duyệt plan, điện thoại, `session.history`. Lõi khởi động lại (thoát hẳn app) thì plan vẫn mất như thẻ duyệt lệnh.

## Kế hoạch

1. [x] Test tái hiện ở `packages/core/src/sessions/pendingCards.test.ts`: chế độ Plan, CLI giả nộp `ExitPlanMode` → `session.pending().plans` có plan đó; lượt mới → hết; tua lại → hết. Chạy thấy đỏ trước.
2. [x] Lõi `manager.ts`: `Session.plan`, `showPlan`, xoá ở `startTurn`/`rewind`/`summarizeTurns`/`close`, `pending()` trả `plans`. Kiểm: test bước 1 xanh + typecheck lõi.
3. [x] Protocol `SessionPendingResult.plans`.
4. [x] Renderer: `pendingRestore.ts` (`restorePlan` trả `plans`, luật ở Thiết kế 5) + test thuần trong `pendingRestore.test.ts`; `App.tsx` `resync` dựng lại qua `handle` với `replay`.
5. [x] E2E: CLI giả thêm kịch bản "plan" (`ExitPlanMode` với plan cố định) trong `packages/core/src/testing/fakeClaude.ts`; `apps/studio/e2e/approval-reload.spec.ts` thêm ca: chế độ Plan → gửi "plan" → Ctrl+R → "Approve plan" hiện lại → bấm → sang Agent. Docs `adapters/protocol.md` (trường `plans`), `frontend/layout.md` nếu có đoạn về T-213.

## Tiêu chí xong

- [x] Test tái hiện lõi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/pendingCards.test.ts` → đỏ: 3 fail (`plans` undefined); xanh: 9 pass
- [x] Test lõi của phần đã sửa xanh + typecheck — kiểm: `vitest run` pendingCards, manager, fakeClaude, jsonrpc; `pnpm --filter @silence/core typecheck` → pendingCards, manager, fakeClaude, jsonrpc xanh; typecheck sạch
- [x] Luật dựng lại plan đúng thứ tự sự kiện — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/pendingRestore.test.ts` → 10 pass
- [x] Studio typecheck + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .`; `pnpm --filter @silence/studio test` → tsc sạch; 89 file, 580 pass
- [x] Trên app thật: nạp lại trang khi có thẻ plan → "Approve plan" hiện lại, bấm chuyển sang Agent — kiểm: `pnpm studio:e2e` (gồm `approval-reload.spec.ts`) → `pnpm studio:e2e`: 24 bài cũ pass; bài mới pass sau khi sửa cách chọn nút và đợi lượt xong (`playwright test approval` → 4 pass)
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK
- [x] Test lõi toàn bộ xanh — kiểm: `ci-ok` của PR → job `studio (core + tsc + vitest)` của PR #322 pass; merge chỉ khi `ci-ok` xanh
- [ ] (user) Ctrl+R trong Studio thật khi một chat có plan chờ duyệt: thẻ hiện lại

## Phát sinh

- Sau khi nạp lại trang, ô chọn chế độ về "Agent" dù thẻ plan còn đó: gõ góp ý thẳng vào ô nhập sẽ chạy ở Agent (được sửa file) thay vì sửa plan. Có từ trước (chế độ không được lưu qua lần nạp lại). Nút "Approve plan" và "Comment / revise" vẫn đúng. User chọn thêm vào Later: T-216.
- Bấm "Approve plan" khi lượt nộp plan chưa kết thúc thì không có phản ứng gì (nút không mờ đi). Có từ trước.

## Nhật ký

### 2026-12-14 · design → plan · Opus
- Quyết định: phương án a (lõi nhớ plan, `session.pending.plans`), dựng lại chỉ khi trang vừa nạp.
- Effort đề xuất: design/plan Opus · high; build Sonnet · medium (theo khuôn T-213, kế hoạch đủ chi tiết).

### 2026-12-14 · build → verify · Sonnet (effort high)
- Phát hiện: chữ trả lời hiện trước `done`; e2e phải đợi nút Stop ẩn rồi mới bấm "Approve plan".
- Quyết định: CLI giả dùng từ khoá `propose` (không dùng `plan`: lời duyệt "Plan approved — implement." chứa chữ đó).
