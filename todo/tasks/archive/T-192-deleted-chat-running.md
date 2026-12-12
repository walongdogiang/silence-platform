---
id: T-192
title: Chat bị xoá giữa lượt không kẹt trạng thái "running"
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
branch: fix/T-192-deleted-chat-running
pr: 294
created: 2026-12-12
updated: 2026-12-12
---

## Mục tiêu

Xoá một chat đang chạy rồi để toast hết hạn (hoặc hoàn tác) không để lại trạng thái "running" mãi: không còn mục `runs[sid]` mồ côi, chip chú ý và lịch sử không hiện "running" sai, `anyBusy` (giữ máy thức) về false.

## Phạm vi

**Làm:** `apps/studio/src/renderer/App.tsx`: dọn trạng thái chạy của chat khi xoá hẳn; không bỏ sự kiện kết thúc lượt của chat vừa xoá.
**Không làm:** thẻ quyền/câu hỏi hết hiệu lực (T-193); đổi lõi.

## Đọc trước

- `App.tsx` `handle` (~dòng 952): `if (!here && !bg) return;` bỏ mọi sự kiện của session không còn trong `threads`, kể cả `done`/`error`.
- `App.tsx` `deleteThread` / `commitDelete` / `undoDelete` (~1848–1904); `endRunFor` (~504).
- `packages/core/src/sessions/manager.ts` `deleteOne` → `closeSession(live, "deleted")`.

## Tái hiện

1. Gửi prompt dài, trong lúc AI chạy xoá chat đó.
2. Đợi toast hoàn tác hết hạn (lõi xoá thật) hoặc để lượt tự xong khi chat đang ẩn.
3. Mong đợi: `runs` rỗng. Thực tế: `runs[sid]` còn mãi (sự kiện `done` bị bỏ ở dòng 952, hoặc lõi đóng phiên không gửi `done`); hoàn tác sau đó hiện chat "running" mãi.

## Kế hoạch

1. [x] Test e2e đỏ trước (`apps/studio/e2e/attention.spec.ts` hoặc file mới cạnh nó): xoá chat đang chạy → chờ toast hết hạn → chip chú ý không còn "running".
2. [x] `handle`: sự kiện `done`/`error` của session không có trong `threads` mà còn trong `runs` thì vẫn `endRunFor(sid)` (và dọn perm/question/plan của sid) trước khi return.
3. [x] `commitDelete` (và `clearHistory`): sau khi lõi xoá, dọn `runs`, `perms`, `questions`, `plans` của sid.
4. [x] Chạy tsc + vitest Studio + e2e mới; mở PR.

## Tiêu chí xong

- [x] test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm studio:e2e` → `delete-running.spec.ts` đỏ (nhận 1, mong 0), sau sửa xanh; cùng `smoke` và `attention` xanh (3 pass)
- [x] tsc Studio sạch — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → không lỗi
- [x] vitest Studio xanh — kiểm: `pnpm --filter @silence/studio test` → 539 pass
- [x] hoàn tác trong thời gian toast vẫn giữ chat đang chạy đúng (không dọn sớm) — kiểm: đọc code: `deleteThread`/`undoDelete` không đụng `runs`; chỉ `commitDelete` (sau khi lõi xoá thật) và `done`/`error` của chat đã xoá mới dọn (chưa có e2e riêng cho hoàn tác)

## Phát sinh

- Thẻ quyền/câu hỏi của chat đã xoá giờ cũng được dọn (`forgetSession`); phần thẻ hết hiệu lực của chat còn sống vẫn ở T-193.

## Nhật ký
