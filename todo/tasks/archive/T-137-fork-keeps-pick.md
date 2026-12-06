---
id: T-137
title: Fork chép AI · model · effort của chat gốc
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
depends: []
branch: fix/T-137-fork-keeps-pick
pr: 207
created: 2026-12-07
updated: 2026-12-07
---

## Mục tiêu

Fork một chat thì chat mới dùng đúng AI, model, effort (và AI review) của chat gốc, không phải mặc định chat mới (phát sinh T-132, T-133).

## Phạm vi

**Làm:** `forkPick` ở `chatPick.ts`; `forkLines`/`forkLiveSession`/`beginThread` ở `App.tsx` truyền pick + reviewers của chat gốc; cập nhật `docs/frontend/chat.md`.
**Không làm:** `session.fork` ở lõi (lõi fork phiên Claude; model gửi lại ở mỗi lượt qua `promptPick`).

## Kế hoạch

1. [x] Test đỏ `forkPick` trong `chatPick.test.ts`.
2. [x] Thêm `forkPick`, nối vào `forkLines` → `beginThread` + phiên dự phòng `createLiveSession`.
3. [x] Cập nhật docs.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước (3 fail), xanh sau — kiểm: `npx vitest run apps/studio/src/renderer/chatPick.test.ts`
- [x] tsc Studio sạch — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi
- [x] Test Studio xanh — kiểm: `npm test --workspace @silence/studio` → 461 pass
- [ ] (user) Fork một chat đang dùng Codex/model khác Claude: chat fork hiện đúng AI, model, effort đó.

## Nhật ký

### 2026-12-07 · Sonnet
- Quyết định: chép luôn danh sách AI review của chat gốc (đã ghi ở T-133). Không sửa lõi vì lõi không cần biết model của fork.
