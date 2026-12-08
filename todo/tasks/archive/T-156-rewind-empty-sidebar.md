---
id: T-156
title: Chat tua lại hết vẫn ở thanh bên và mở lại được để bấm "Undo rewind"
type: fix
status: done
phase: verify
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-156-rewind-empty-sidebar
pr: 231
created: 2026-12-08
updated: 2026-12-08
---

## Ý bạn

- 🤖 **Cảnh báo:** khi kiểm T-148, tua lại toàn bộ hội thoại thì thanh bên ghi "No chats yet." dù tab chat vẫn mở; chưa rõ đóng tab rồi có mở lại chat đó để bấm "Undo rewind" được không.
- Nguồn: phát sinh của T-148 · 2026-12-08

## Mục tiêu

Một chat đã từng gửi tin vẫn là chat có lịch sử, kể cả khi tua lại hết: nó ở thanh bên, mở lại được (để bấm "Undo rewind"), và không bị coi là "chat mới chưa gửi gì".

## Phạm vi

**Làm:** renderer Studio — cách nhận biết "chat chưa gửi gì" (`ChatHistoryPanel.tsx`, `App.tsx`), test vitest + một test Playwright.
**Không làm:** lõi, adapter, đường Dừng (T-159), `stop.spec.ts`.

## Đọc trước

- `apps/studio/src/renderer/components/ChatHistoryPanel.tsx` → `groupThreads` (lọc `t.lines.length > 0`)
- `apps/studio/src/renderer/App.tsx` → `beginThread` (bỏ thread rỗng), `newChat` (dùng lại chat rỗng đang mở), effect đồng bộ `lines` → `threads`, `snapshotActive`, effect `reopenRef` (bỏ tab "chat rỗng"), `changeWorktreeMode` + `WorktreeMenu` (hiện khi `lines.length === 0`)
- `apps/studio/e2e/rewind.spec.ts` (T-148)

## Tái hiện

1. Gửi một tin, chờ trả lời. Menu chuột phải tin đó → Rewind to here → Rewind.
2. **Mong đợi:** chat vẫn ở thanh bên; đóng tab rồi bấm chat ở thanh bên thì mở lại, còn "Undo rewind".
3. **Thực tế:** thanh bên ghi "No chats yet."; đóng tab thì không còn chỗ nào mở lại chat đó (không bấm "Undo rewind" được nữa).

**Nguyên nhân:** renderer coi "chat chưa gửi gì" = `lines.length === 0`. Tua hết làm `lines` rỗng nên chat đã dùng bị coi như chat mới ở 5 chỗ:
- thanh bên ẩn nó (`groupThreads`) → lỗi user thấy;
- tạo chat mới (`beginThread`) xoá nó khỏi danh sách chat → mất hẳn;
- "New Agent" (`newChat`) dùng lại nó thay vì mở chat mới;
- hoàn tác xoá chat (`reopenRef`) coi nó là tab chỗ trống và xoá nó;
- công tắc worktree (`WorktreeMenu`) hiện lại; đổi thì xoá session cũ (`session.delete`) → mất lịch sử lõi và "Undo rewind".

## Thiết kế

**Đã chốt (user duyệt 2026-12-08, sau phản biện):** thêm cờ `started?: boolean` vào `ChatThread`, đặt `true` khi chat có dòng đầu tiên và không bao giờ tắt. Hàm `chatStarted(t)` = `t.started || t.lines.length > 0` (chat lưu bởi bản cũ có dòng vẫn tính). Hàm thuần `syncThread(t, lines, sessionId)` thay hai chỗ chép tay (effect đồng bộ + `snapshotActive`). 5 chỗ trên dùng `chatStarted` thay `lines.length`; công tắc worktree dùng `chatStarted` của chat đang mở.

**Thanh bên hiện gì:** giữ nguyên dòng chat như trước khi tua (tên cũ, xếp theo lần hoạt động cuối), không thêm nhãn.

**Giới hạn:** chat bị tua hết bằng bản cũ (trước bản sửa) không có cờ nên vẫn ẩn; không cứu được.

## Kế hoạch

1. [x] Test tái hiện: vitest `ChatHistoryPanel.test.ts` (đỏ trước: `groupThreads` bỏ chat đã tua hết) và nối vào test có sẵn `rewind.spec.ts` (thanh bên còn chat → đóng tab → mở lại từ thanh bên → còn "Undo rewind" và bấm được).
2. [x] `models.ts` → `ChatThread.started`; `ChatHistoryPanel.tsx` → `chatStarted`, `syncThread`, `groupThreads` dùng `chatStarted`.
3. [x] `App.tsx` → effect đồng bộ + `snapshotActive` dùng `syncThread`; `beginThread`, `newChat`, effect `reopenRef`, `changeWorktreeMode`, điều kiện hiện `WorktreeMenu` dùng `chatStarted`.
4. [x] Spec `docs/frontend/` nếu có câu "chat chưa gửi gì không vào lịch sử" → nói rõ chat đã tua hết vẫn ở lịch sử.
5. [x] Chạy kiểm.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `npx vitest run src/renderer/components/ChatHistoryPanel.test.ts --root apps/studio` → trước: 4 fail (`expected [] to deeply equal ['r']`); sau: 16 pass
- [x] Tua hết rồi đóng tab, mở lại từ thanh bên vẫn bấm được "Undo rewind" — kiểm: `npm run test:e2e --workspace @silence/studio -- rewind.spec.ts` → code cũ: fail (`.history-list .history-open` 0 thay vì 1); bản sửa: 1 pass
- [x] tsc + vitest Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npm test --workspace @silence/studio` → 71 file, 470 pass
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 30 file
- [ ] (user) Trên Studio thật: tua hết một chat, thanh bên vẫn còn chat đó.

## Nhật ký

### 2026-12-08 · design · Opus
- Phát hiện: đóng tab sau khi tua hết thì **không** mở lại được (thread còn trong state nhưng thanh bên ẩn; tạo chat mới thì `beginThread` xoá hẳn).
- Test vitest đỏ đúng lý do: `expected [] to deeply equal ['r']`.
- Worktree này sổ ghi của chat 448c5480 (T-149 đã xong, im 4 giờ); việc này dùng nhánh mới trong cùng thư mục.

### 2026-12-08 · build/verify · Opus
- Quyết định: Playwright nối vào test T-148 có sẵn thay vì test mới (phản biện: chưa chắc lõi khôi phục file sửa sau lượt nếu không qua Stop); đổi lại test vẫn dùng nút Dừng (T-159).
- Lõi không đổi; chỉ renderer.
