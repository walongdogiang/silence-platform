---
id: T-202
title: Test trình duyệt của lõi hỏng ở afterAll vì đóng Edge không hạn chờ
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
depends: []
branch: fix/T-202-playwright-test-teardown
pr: 306
created: 2026-12-13
updated: 2026-12-13
---

## Ý bạn

- 👤 **Yêu cầu:** "Bắt đầu T-202 => làm task này, bạn tự động làm"; đề xuất tự rà (skill `phan-bien`, tối đa 3 vòng) rồi implement, không hỏi; tự merge, bật Auto-fix, dọn worktree, pull main.
- Nguồn: chat «/todo task tiếp theo» · 2026-12-13

## Mục tiêu

Chạy cả bộ test lõi ở máy không còn đỏ giả vì `src/browser/playwright.test.ts`.

## Thiết kế

- Nguyên nhân (suy ra bằng loại trừ, không tái hiện được theo ý): `afterAll` chỉ chờ `svc.shutdown()`; mỗi test đã đóng chat của mình nên chỉ còn `browser.close()`, không có hạn chờ. Edge đóng thường 0,5–3,7 s.
- Chọn: `engine.close()` chờ tối đa 5 s. Edge headless tự tắt khi tiến trình lõi thoát hoặc bị kill (đã thử cả hai).
- Bác: chỉ nâng timeout của test (Edge treo hẳn thì vẫn đỏ); lấy PID Edge để kill (thừa); giới hạn cả `ctx.close()` (chưa thấy lỗi ở đó).

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `vitest run src/browser/playwright.close.test.ts` → đỏ trước khi sửa, xanh sau
- [x] Test trình duyệt và Electron thật xanh — kiểm: `vitest run src/browser/` → 4 file xanh; `electron.test.ts` sau `install-electron` → 6/6
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → exit 0
- [x] Cả bộ lõi xanh ở máy (một lần) — kiểm: `pnpm --filter @silence/core test` → 51 file, 627 pass, 6 file và 13 test skip
- CI: không tick ở đây vì file này ghi trước khi CI chạy xong; `scripts/pr-merge.mjs` chỉ merge PR #306 khi `ci-ok` xanh.

## Nhật ký

### 2026-12-13 · build · Sonnet
- Phát hiện: không có mã chạy thật nào gọi `manager.shutdown()` (Studio kill tiến trình lõi), nên sửa này chỉ đổi hành vi ở test.
- Chưa chắc: lỗi chỉ xảy ra khi máy nặng nên một lần cả bộ xanh không chứng minh đã hết; thấy lại thì xem `ctx.close()`.
