---
id: T-177
title: Bảng chú ý nhiều chat
type: feature
status: done
phase: verify
area: [studio, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-177-attention-board
pr: 293
created: 2026-12-09
updated: 2026-12-12
---

## Ý bạn

- 👤 **Muốn:** thanh tiêu đề đếm "n chờ bạn · n đang chạy · n đã dừng" cho cả workspace, bấm ra danh sách chat gần đây kèm câu AI đang hỏi; dòng chat ở lịch sử ghi lý do chờ thay vì chỉ chấm, thẻ quyền / duyệt plan thì không ghi chữ (ý tưởng từ ShanFlow, 2026-12-09).
- 👤 **Yêu cầu:** tự rà đề xuất bằng `/phan-bien` tới khi hết rủi ro, rồi đưa user duyệt trước khi làm (2026-12-12).
- Nguồn: chat «task tiếp theo» · 2026-12-12

## Mục tiêu

Chạy nhiều chat cùng lúc mà không phải mở từng chat để biết chat nào đang chờ mình. Xong thì: nhìn thanh tiêu đề là biết số chat chờ / đang chạy / vừa xong chưa xem, bấm ra danh sách để mở thẳng chat đó; ở lịch sử, chat đang hỏi có dòng câu hỏi.

## Phạm vi

**Làm:** chip đếm trên TitleBar + danh sách bấm ra; dòng lý do chờ ở lịch sử; câu hỏi (`AskUserQuestion`) và plan chờ duyệt cũng tính là "chờ bạn" (chấm copper); spec `docs/frontend/status.md`, `layout.md`, rule `frontend-shell.md`.
**Không làm:** thông báo đẩy, điện thoại, chat ở workspace khác, đổi lõi hay protocol.

## Đọc trước

- `apps/studio/src/renderer/App.tsx`: `perms`, `questions`, `runs` (state theo session, ~dòng 365–396); `runStates` (~2327); `pendingPlanRef` (501, 1022, 1759, 1768); `unread` của thread nền (947); `<TitleBar` (~2561), `<ChatHistoryPanel runStates` (~2697).
- `apps/studio/src/renderer/components/ChatHistoryPanel.tsx`: `stateOf`, `dotClass`, `dotTitle`, `row()`.
- `apps/studio/src/renderer/components/TitleBar.tsx`: `chrome-right`.
- `apps/studio/e2e/question.spec.ts` (fake core có kịch bản `question`).

## Bối cảnh

- Spec trạng thái: `docs/frontend/status.md` (Run indicator, chấm lịch sử). Khung: `docs/frontend/layout.md` (TitleBar, History). Rule: `.claude/rules/frontend-shell.md`.
- Renderer **đã** nhận sự kiện của mọi chat (nhiều chat chạy song song, roadmap 1.11): thẻ quyền, câu hỏi, plan, lượt chạy đều lưu theo session. Nên không cần đổi lõi/protocol.

## Thiết kế

Phương án:
- **a) Chỉ renderer (chọn).** Hàm thuần mới `attention.ts` là nguồn duy nhất cho chip TitleBar và chấm lịch sử.
- b) Gồm cả chuyển sang chat ở workspace khác: phải đổi workspace khi bấm, việc to hơn. Chỉ lấy phần rẻ: một dòng đếm "n more waiting in other folders" (không bấm được).
- c) Chỉ dòng lý do ở lịch sử, bỏ chip: không giúp khi ẩn thanh lịch sử. Không đạt ý user.

**Đã chốt:**
- `attention.ts → chatAttention({threads, workspace, activeId, runs, perms, questions, plans, now})` → trạng thái từng chat + số đếm + danh sách popover + số chat chờ ở workspace khác. Ưu tiên trên xuống:
  - `waiting` (không cần có lượt đang chạy): thẻ quyền còn hạn (thẻ có `countdown_s` hết giờ thì bỏ qua, vì lõi tự từ chối mà không báo) **hoặc** câu hỏi đang chờ **hoặc** plan chờ duyệt mà chat đó không có lượt chạy. Lượt đang dừng (`stopping`) thì thẻ quyền / câu hỏi không tính. `kind` = `perm | question | plan`; `reason` = câu hỏi đầu, chỉ khi `question`.
  - `running`: có lượt đang chạy (kể cả đang xếp hàng).
  - `new`: cờ `unread` (chat nền xong / lỗi, hoặc user tự đánh dấu chưa đọc), không phải chat đang mở, không chạy, không chờ.
- Plan theo từng chat như `perms`: state `plans: Record<sid, markdown>` thay cho `plan` + `pendingPlanRef` (ref không vẽ lại; giữ hai bản song song sẽ lệch). Chat bắt đầu lượt mới (`send`, `user_prompt` từ điện thoại) thì xoá plan của chat đó (chờ user chốt ở cổng).
- `showThread` xoá `unread` (ba đường mở chat không qua `selectThread`: đóng tab, xoá chat, tự chọn tab).
- `runStates` bị xoá; `ChatHistoryPanel` nhận `attention` (state + kind + reason). Chấm copper cho mọi `waiting`; tooltip riêng cho quyền / câu hỏi / plan. Chat chờ câu hỏi có dòng thứ hai mờ, một dòng, cắt `…`.
- Chip: đầu `chrome-right` (đã `no-drag`). `2 waiting · 1 running · 3 new`; phần bằng 0 ẩn; tất cả bằng 0 thì ẩn chip. Chỉ "waiting" màu copper. Nút có `aria-haspopup="menu"`, `aria-expanded`, `aria-label` đủ chữ; không `aria-live`.
- Popover dùng lại `ChatMenu` (`chatMenu.tsx`: vị trí cố định, Esc, bấm ngoài, ↑↓, `role="menu"` nên Preview tự ẩn khi bị đè). Thêm `detail` (dòng phụ) vào `MenuItem`. Tối đa 8 dòng: waiting → running → new, rồi mới nhất trước; dòng phụ = câu hỏi hoặc thời gian tương đối. Cuối danh sách: "n more waiting in other folders" khi có.
- Chữ UI chỉ tiếng Anh (T-117, `i18n.ts` chỉ có `en`).

**Đã thử, bỏ:**
- `done = unread` gọi là "stopped": chữ sai nghĩa (phần lớn là xong bình thường) → gọi "new".
- State `bgPlans` song song với ref: ba chỗ sửa ref, dễ lệch → plan theo chat.
- Popover tự viết: phải tự lo overlay Preview, phím, focus → dùng lại `ChatMenu`.

**Ràng buộc:** không đổi lõi/protocol; renderer không gọi model; e2e chỉ đường câu hỏi (fake core không có kịch bản plan, plan kiểm bằng unit test).

## Câu hỏi mở

- [x] (cổng) Gửi tin mới trong một chat có thẻ plan thì thẻ plan đóng lại — user duyệt 2026-12-12.
- [x] (cổng) Nhãn số thứ ba: "new" (chat xong chưa xem) thay cho "stopped" — user duyệt 2026-12-12.

## Kế hoạch

1. [x] `apps/studio/src/renderer/attention.ts` + `attention.test.ts`: `chatAttention` theo Thiết kế. Kiểm: vitest file đó, có case: quyền, câu hỏi, plan khi chạy / khi không chạy, stopping, thẻ quyền hết hạn, unread của chat đang mở, chat workspace khác, xếp hạng popover và giới hạn 8.
2. [x] `App.tsx`: `plans` theo chat thay `plan` + `pendingPlanRef` (mọi chỗ `setPlan`, `stashPlan`/`showThread`, `approvePlan`); xoá plan của chat khi bắt đầu lượt (`send`, `user_prompt`); `showThread` xoá `unread`; gắn hạn cho thẻ quyền có `countdown_s`; tính `chatAttention` một lần mỗi render; xoá `runStates`. Kiểm: `tsc`, vitest Studio.
3. [x] `ChatHistoryPanel.tsx`: prop `attention` thay `runStates`/`runState`/`runId`; tooltip theo `kind`; dòng câu hỏi. Sửa `Worktree.test.tsx` theo prop mới. Kiểm: vitest.
4. [x] `chatMenu.tsx`: `detail` cho `MenuItem`. `components/AttentionChip.tsx` + `AttentionChip.test.tsx`, gắn vào `TitleBar.tsx`. Khoá `en` mới trong `i18n.ts`, CSS trong `styles.css`. Kiểm: vitest (ẩn khi 0, phần 0 ẩn, bấm mở menu, bấm dòng gọi mở chat, dòng workspace khác).
5. [x] `e2e/attention.spec.ts`: chat A chạy kịch bản `question`, mở chat mới B → chip "1 waiting", dòng lịch sử của A có câu hỏi, bấm chip → bấm dòng A → về A, thẻ câu hỏi hiện. Kiểm: `pnpm studio:e2e`.
6. [x] Docs: `docs/frontend/status.md` (mục mới Bảng chú ý; sửa Run pulse "chấm lịch sử"), `docs/frontend/layout.md` (TitleBar, History), `.claude/rules/frontend-shell.md`. Kiểm: `pnpm check:docs`, `pnpm check:rules`.

## Tiêu chí xong

- [x] Trạng thái từng chat đúng cho mọi case ở bước 1 — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/attention.test.ts` → 8 pass
- [x] Chip và popover đúng (ẩn khi 0, mở chat khi bấm, dòng workspace khác) — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/components/AttentionChip.test.tsx` → 4 pass
- [x] Trên app thật: chat nền đang hỏi hiện ở chip, ở lịch sử kèm câu hỏi, bấm mở đúng chat — kiểm: `pnpm studio:e2e` (`attention.spec.ts` và các spec cũ) → 15 pass
- [x] Typecheck + toàn bộ vitest Studio xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test` → tsc sạch, 539 pass
- [x] Spec và rule khớp hành vi mới — kiểm: `pnpm check:docs`, `pnpm check:rules` → OK
- [ ] CI xanh — kiểm: `ci-ok` của PR
- [ ] (user) Chạy 2–3 chat thật, thấy chip đếm đúng và bấm mở đúng chat

## Phát sinh

- Chat bị xoá giữa lượt giữ `runs[sid]` mãi; hoàn tác xoá thì hiện "running" mãi (có từ trước).
- Thẻ quyền có đếm ngược vẫn hiện sau khi lõi tự từ chối; câu hỏi vẫn hiện sau khi bấm Dừng tới khi lượt kết thúc (lõi không gửi `question_resolved`).

## Nhật ký

### 2026-12-12 · design · Opus
- Phát hiện: renderer đã có đủ dữ liệu, không đụng lõi/protocol. `runStates` hiện chỉ coi thẻ quyền là "waiting", bỏ sót câu hỏi và plan.
- Bước kế: phản biện độc lập bản nháp, rồi Kế hoạch + Tiêu chí, cổng duyệt.

### 2026-12-12 · plan · Opus
- Phản biện độc lập (subagent, đọc code) ra 8 điểm; đã kiểm lại các điểm chính bằng code (`setPlan` chỉ xoá ở 7 chỗ, `i18n.ts` chỉ `en`, `OVERLAY_SELECTOR` có `role="menu"`). Đã sửa thiết kế: plan theo chat, waiting không cần lượt chạy, đổi "stopped" → "new", dùng lại `ChatMenu`, chỉ tiếng Anh, dòng đếm workspace khác. Hai lỗi có từ trước vào Phát sinh.
- Tự rà vòng 2: không ra lỗi mới.
- Bước kế: cổng duyệt.

### 2026-12-12 · build/verify · Opus
- Quyết định: chip chỉ hiện khi workspace đang mở có số > 0 (chat chờ ở thư mục khác chỉ có dòng trong danh sách); chat "new" trong danh sách dùng chấm trung tính để khác chấm copper của "waiting".
- Quyết định: `attentionItems` tách thành hàm thuần vì vitest Studio không có DOM; bấm/mở chat kiểm bằng Playwright.
- Phát hiện: Studio không có DOM test env (chỉ `renderToStaticMarkup`).
