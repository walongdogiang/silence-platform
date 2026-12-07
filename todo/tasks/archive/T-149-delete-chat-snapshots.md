---
id: T-149
title: Xoá chat không dọn ảnh chụp file (snapshot) dùng để tua code
type: fix
status: in-progress
phase: verify
area: [core]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-149-delete-chat-snapshots
pr:
created: 2026-12-07
updated: 2026-12-08
---

## Ý bạn

- 🤖 **Cảnh báo:** xoá chat để lại ảnh chụp file của chat đó trong git (phát hiện cùng T-148, 2026-12-07).
- 👤 **Yêu cầu:** làm ngay, song song với T-148 và T-153 (chỉ đụng `packages/core`).
- Nguồn: chat điều phối (`local_a8336900-86b2-4817-af12-39aea67332fe`) · 2026-12-08

## Mục tiêu

Xoá một chat (tay hoặc tự dọn chat cũ ở Settings → Data) thì mọi ảnh chụp tua code của chat đó cũng mất, không để ref rác trong repo của user.

## Phạm vi

**Làm:** xoá các ref `refs/silence/snap/<chat>/*` khi xoá chat, trong lõi.
**Không làm:** `apps/studio`, `packages/protocol` (không đổi kết quả RPC); chạy `git gc` (git tự dọn object không còn ref).

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `deleteOne` (~dòng 1541): đường xoá chung cho `session.delete` và `session.prune`.
- `packages/core/src/git/snapshot.ts` → `snapshotRef`, `snapshotNames`, `pruneSnapshots`.
- `packages/core/src/worktrees/worktrees.test.ts` → các test xoá chat (T-146), có sẵn `repo()`, `setup()`, `sh()`.

## Bối cảnh

Ảnh chụp là commit git dưới ref `refs/silence/snap/<chat>/<turn|turn-end|rewind-n>`, tạo bằng `takeSnapshot(cwd, chat, …)` ở đầu/cuối mỗi lượt và trước mỗi lần tua (`rewindCode.ts`). Chỉ có `pruneSnapshots` giữ 20 lượt mới nhất; không chỗ nào xoá theo chat. Ref `refs/silence/*` nằm ở thư mục git chung, nên còn lại cả khi worktree của chat bị xoá (T-146).

## Tái hiện

1. Repo git, tạo chat, có ít nhất một ảnh chụp (`takeSnapshot(root, chat, 1)`).
2. `session.delete` chat đó.
3. Mong đợi: `git for-each-ref refs/silence/snap/<chat>/` rỗng. Thực tế: ref còn nguyên.

## Thiết kế

**Đã chốt:** thêm `deleteSnapshots(root, session)` trong `snapshot.ts` (xoá mọi ref của chat bằng `update-ref -d`, dùng `snapshotNames`), gọi trong `deleteOne` sau khi xoá log và **trước** `tidyWorktree` (lúc thư mục chat còn tồn tại để chạy git). Lỗi git (không phải repo, thư mục đã mất) thì bỏ qua, không làm hỏng việc xoá chat. Ghi một dòng audit `snapshot.remove` kèm số ref đã xoá khi > 0.

Giới hạn đã biết: chat có thư mục đã bị xoá tay trước đó thì không chạy được git ở đó → ref của chat ấy vẫn còn (ghi ở Phát sinh nếu cần làm).

## Kế hoạch

1. [x] Test tái hiện, thấy **đỏ**: `worktrees.test.ts` thêm case "deleting a chat removes its rewind snapshots (T-149)": chat ở repo (worktree off) và chat có worktree riêng (worktree on), mỗi chat có ảnh chụp `1`, `1-end`, `rewind-1`; chat thứ ba giữ lại có ảnh chụp. Xoá hai chat đầu → ref của chúng hết, ref chat thứ ba còn. Kiểm: `npx vitest run src/worktrees/worktrees.test.ts` (trong `packages/core`) → đỏ.
2. [x] `snapshot.ts` → `deleteSnapshots(root, session): Promise<number>`; `manager.ts` → `deleteOne` gọi nó (bọc `.catch`), audit khi > 0. Kiểm: test bước 1 xanh.
3. [x] Test đơn vị nhỏ cho `deleteSnapshots` ở `snapshot.test.ts` (không phải repo → 0, không ném lỗi). Kiểm: `npm test --workspace @silence/core`.
4. [ ] Đóng việc trong PR (README, DONE, archive).

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `npx vitest run src/worktrees/worktrees.test.ts` → trước sửa đỏ (ref còn 3), sau sửa 14 pass
- [x] Xoá chat không đụng ảnh chụp của chat khác; thư mục không phải git không làm hỏng việc xoá — kiểm: cùng test + `snapshot.test.ts` → 23 pass
- [x] Typecheck lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` → không lỗi
- [x] Test lõi xanh — kiểm: `npm test --workspace @silence/core` → 465 pass, 12 skip

## Nhật ký

### 2026-12-08 · design/plan · Opus
- Quyết định: xoá ref trước `tidyWorktree` vì sau đó thư mục worktree có thể đã mất, không còn chỗ chạy git.
- Tự rà đề xuất (user cho tự làm, 2026-12-08): ref nằm ở git dir chung nên một thư mục bất kỳ của repo là đủ; lỗi xoá backend → return failed trước, ref giữ lại để thử lại; id kiểm bằng SAFE trước for-each-ref; xoá cả khi worktree bị giữ (dirty) vì không còn log để tua. Không thấy lỗ hổng thêm.
- Phát hiện: chat có thư mục đã bị xoá tay trước đó vẫn để lại ref (không có chỗ chạy git); hiếm, không làm trong việc này.
