---
id: T-213
type: fix
size: M
area: packages/core/src/sessions, packages/core/src/core.ts, packages/protocol, apps/studio/src/main/coreRoute.ts, apps/studio/src/renderer
status: done
branch: fix/T-213-pending-cards-reload
phase: verify
model: opus
model-build: sonnet
updated: 2026-12-14
---

# T-213 Thẻ duyệt đang chờ hiện lại sau khi trang Studio nạp lại

## Mục tiêu

Trang Studio nạp lại (Ctrl+R, hoặc main tự nạp lại sau crash từ T-007) thì thẻ duyệt lệnh và thẻ câu hỏi đang chờ hiện lại, bấm được, lượt chạy tiếp. Giờ thẻ mất, lượt kẹt tới khi bấm Dừng hoặc trả lời từ điện thoại. Phát sinh T-007.

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `askUser` (tạo thẻ quyền, `s.pending`), `ask`/`s.questions` (thẻ câu hỏi), `permission`, `answer`, `history`, `denyPending`, `emit`, `runningCount`.
- `packages/core/src/core.ts` → đăng ký RPC `session.*`; `api/remote.ts` → `REMOTE_ALLOW`.
- `apps/studio/src/main/coreRoute.ts` → `PASS` (RPC renderer được gọi).
- `apps/studio/src/renderer/App.tsx` → `perms`/`questions`/`runs`, `handle` (sự kiện `permission`, `question`, `permission_expired`, `question_resolved`, `done`, `core_state`).

## Bối cảnh

- Main giữ kết nối tới lõi; renderer nạp lại không làm lõi mất gì. Lõi vẫn giữ lời hứa chờ trả lời trong `s.pending` (quyền) và `s.questions` (câu hỏi).
- Renderer giữ thẻ và trạng thái "đang chạy" (`runs`) chỉ trong bộ nhớ React → nạp lại là mất. Không có RPC nào để hỏi lại.
- `s.pending` chỉ giữ `resolve` + `callId`, không giữ nội dung thẻ (lệnh, mức rủi ro, diff) → không dựng lại được thẻ.
- `session.history` (cho điện thoại) đã trả `questions` đang chờ và `running`, nhưng không có thẻ quyền; đọc cả `chat.jsonl`, nặng, theo từng chat.

## Tái hiện

1. Gửi lệnh làm agent chạy một lệnh vàng (thẻ duyệt hiện).
2. Ctrl+R trong Studio.
3. Thẻ biến mất, chat trông như rảnh; lượt ở lõi vẫn chờ.

Test tái hiện (lõi): gọi RPC hỏi thẻ đang chờ khi có một thẻ quyền treo → hiện chưa có RPC nên đỏ.

## Thiết kế

Phương án:

- **a) RPC mới `session.pending` ở lõi (chọn).** Lõi giữ nguyên sự kiện thẻ (quyền + câu hỏi) khi phát; renderer gọi một lần khi trang nạp xong, dựng lại thẻ và trạng thái đang chạy. Lõi là nguồn sự thật duy nhất.
- b) Mở rộng `session.history` thêm thẻ quyền, renderer gọi cho từng chat. Bỏ: phải biết chat nào để gọi, đọc `chat.jsonl` từng chat, nặng.
- c) Main ghi lại sự kiện thẻ rồi phát lại sau `did-finish-load`. Bỏ: trả lời thẻ quyền (`session.permission`) không phát sự kiện nào, main phải bắt cả RPC để biết thẻ đã đóng → chép lại vòng đời của lõi, dễ lệch.

Chi tiết a):

1. **Lõi giữ sự kiện.** `Pending` thêm `event` (đúng payload `permission` đã phát), `at` (thứ tự hỏi), `expiresAt?` (ms, khi có đếm ngược). `PendingQuestion` thêm `at`. Session thêm `turnAt?` (ms): đặt khi `prompt` đánh dấu chạy, xoá ở mọi chỗ lượt kết thúc / lỗi khi bắt đầu. Tóm tắt (`summarizeTurns`) đặt `running` mà không đặt `turnAt` → không bị tính là lượt.
2. **Số thứ tự sự kiện.** Lõi đánh `seq` tăng dần, chung cho cả lõi, vào mọi thông báo `session.event` (`{ session_id, event, seq }`). Trường thêm, client cũ bỏ qua.
3. **RPC `session.pending {}`** (đồng bộ, chụp trạng thái trong một lần) → `{ seq; running: Array<{ session_id, started_at }>; cards: Array<{ session_id, event }> }`.
   - `seq`: số của sự kiện cuối cùng đã phát lúc chụp.
   - Chỉ các chat mà người gọi là client (`ctx` ∈ `s.clients`).
   - `running`: chat có lượt thật (`s.running && s.turnAt`), `started_at` = `turnAt`.
   - `cards`: thẻ quyền và câu hỏi, cũ trước. Thẻ đếm ngược trả `risk.countdown_s` = số giây còn lại (làm tròn lên); quá hạn thì bỏ.
   - Chỉ client cục bộ (`localOnly`), không vào `REMOTE_ALLOW`.
4. **Protocol** thêm kiểu kết quả và `seq`. **Main** thêm `session.pending` vào `PASS`.
5. **Renderer** — hàm `resync()` gọi `session.pending`, lỗi thì bỏ qua:
   - Gọi khi trang nạp xong (mount), và sau khi trả lời một thẻ (quyền hoặc câu hỏi): renderer chỉ giữ một thẻ mỗi chat, nên thẻ thứ hai đang chờ (vd từ AI con `delegate`) hiện ra sau khi trả lời thẻ trước.
   - **Chống đua bằng `seq`:** trong lúc chờ, ghi lại các sự kiện sống tới (seq, chat, loại, request_id). Sự kiện có `seq` ≤ `seq` của ảnh chụp thì ảnh chụp đã tính → ảnh chụp thắng. Sự kiện có `seq` lớn hơn thì mới hơn → thắng ảnh chụp: `done`/`error` của chat → bỏ run và thẻ của chat đó trong ảnh chụp; `permission_expired`/`question_resolved` → bỏ đúng thẻ đó; `permission`/`question` mới → giữ thẻ sống, không ghi đè.
   - Chat trong `running` mà Studio biết (thread có) và chưa có run: bắt đầu run từ `started_at` và đặt `startedAt` của track lượt bằng nó (để dòng "worked Xs" cuối lượt đúng).
   - Thẻ: chọn thẻ cũ nhất của mỗi chat chưa có thẻ đang hiện, đưa qua cùng đường xử lý sự kiện `permission`/`question` với cờ `replay`: **không** gửi lại thông báo desktop / nháy taskbar; vẫn bật chấm chưa đọc cho chat nền.
6. **Không đổi:** cách trả lời thẻ, điện thoại, `session.history`, thẻ duyệt cấu hình repo của main.

Phản biện độc lập vòng 1 (2026-12-14) tìm ra 4 lỗi, đã sửa ở trên: tóm tắt bị tính là lượt (run kẹt mãi); chống đua theo "đã kết thúc trong lúc chờ" bỏ nhầm thẻ hợp lệ của lượt mới → dùng `seq`; run dựng lại thiếu giờ bắt đầu; chỉ hiện được một thẻ mỗi chat.

Ví dụ: agent chờ duyệt `npm install`; Ctrl+R → thẻ `npm install` hiện lại ở chat đó, chat có vòng chạy và nút Dừng; bấm Allow → lượt chạy tiếp.

Phản biện độc lập vòng 2 tìm thêm 3 lỗi, đã sửa: `error` không kết thúc lượt ở lõi nên chỉ bỏ run, giữ thẻ; run chỉ dựng lại khi trang vừa nạp (sau khi trả lời thẻ chỉ dựng thẻ, để không dựng lại run Studio đã cố ý kết thúc); trả lời thẻ quyền (`session.permission`) giờ phát `permission_expired` để client khác (trang đang hỏi lại, điện thoại) đóng thẻ. Sự kiện không có `seq` (thông báo riêng của main) coi như mới hơn. Hai lần hỏi cùng lúc: mỗi lần một danh sách sự kiện riêng.

## Kế hoạch

1. [x] Test tái hiện ở lõi `packages/core/src/sessions/pendingCards.test.ts` — đỏ trước (`method not found: session.pending`).
2. [x] Lõi `manager.ts`: `Pending.event/at/expiresAt`, `PendingQuestion.at`, `Session.turnAt`, `eventSeq` trong `emit`, `pending(ctx)`; `permission()` phát `permission_expired`. `core.ts` đăng ký `session.pending` (`localOnly`).
3. [x] Protocol: `SessionEventNotification`, `SessionPendingResult`; main `coreRoute.ts` → `PASS`.
4. [x] Renderer: `pendingRestore.ts` (`restorePlan`, thuần, có test); `App.tsx` `resync` khi nạp trang và sau khi trả lời thẻ, cờ `replay` không gửi lại thông báo.
5. [x] E2E `apps/studio/e2e/approval-reload.spec.ts`; docs `adapters/protocol.md`, `frontend/layout.md`, `codemap.md`.

## Tiêu chí xong

- [x] Test tái hiện lõi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/pendingCards.test.ts` → trước: 4 đỏ `method not found`; sau: 6 pass
- [x] Test lõi của phần đã sửa xanh — kiểm: `vitest run` pendingCards, staleApproval, permissions, remote, jsonrpc, browser, delegate, fakeClaude, verify, manager → 163 pass (sau khi cập nhật danh sách lệnh trong `jsonrpc.test.ts`); `pnpm --filter @silence/core typecheck` sạch
- [x] Logic dựng lại đúng thứ tự sự kiện — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/pendingRestore.test.ts` → 6 pass
- [x] Studio typecheck + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` sạch; `pnpm --filter @silence/studio test` → 89 file, 574 pass (trước khi thêm 2 test cuối của `pendingRestore`)
- [x] Trên app thật: nạp lại trang khi có thẻ duyệt → thẻ và nút Stop hiện lại, bấm Allow lượt chạy tiếp — kiểm: `pnpm studio:e2e` → 24 pass (gồm `approval-reload.spec.ts`)
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK
- [ ] Test lõi toàn bộ xanh — kiểm: `ci-ok` của PR
- [ ] (user) Ctrl+R trong Studio thật khi một chat đang chờ duyệt: thẻ hiện lại, không có thông báo desktop lần hai

## Phát sinh

- Thẻ "Duyệt plan" (Approve plan) cũng mất sau khi nạp lại trang; lượt đã xong nên không kẹt, chỉ mất nút. Đã thêm vào Later: T-214.

## Nhật ký

### 2026-12-14 · design → verify · Opus
- Quyết định: phương án a (RPC `session.pending`, lõi là nguồn sự thật), chống đua bằng `seq` của lõi; 2 vòng phản biện độc lập, 7 lỗi đã sửa (ghi ở Thiết kế).
- Đã thử, bỏ: hỏi thẻ câu hỏi khi thẻ quyền đang chờ cùng chat trong test → treo, vì lõi chỉ hỏi từng thẻ một mỗi lượt (trừ AI con `delegate`).
- E2E chưa chạy bản đỏ (không có sửa); test tái hiện đỏ ở lõi.
