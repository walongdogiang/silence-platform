---
id: T-119
title: Test lõi chạy git quá hạn 5 giây khi chạy cả bộ
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
depends: []
branch: fix/T-119-git-test-timeouts
pr: 181
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 👤 **Chọn:** gộp T-114 và T-083 (cùng một lỗi) vào T-119, làm ở một chat riêng.

## Mục tiêu

`npm test --workspace @silence/core` xanh trên máy đang tải nặng, không còn đỏ vì quá hạn.

## Phạm vi

**Làm:** file test lõi và `packages/core/vitest.config.ts`.
**Không làm:** code sản phẩm; làm test chạy nhanh hơn.

## Tái hiện

- Chạy `npm test --workspace @silence/core` (chạy cả bộ). Mong đợi: xanh. Thực tế (2026-12-05): 9 đỏ / 335 qua / 6 bỏ qua, đều `Test timed out in 5000ms`.
- 9 test đỏ nằm ở 6 file: `delegate` (1), `git/snapshot` (3), `lessons` (1), `sessions/manager` (1), `verify` (1), `worktrees` (2).
- Chạy lại với hạn 60 giây: 344/344 qua; test chưa có hạn riêng chậm nhất khoảng 8 giây.

## Thiết kế

- **Đề xuất:** `testTimeout: 30_000` trong `packages/core/vitest.config.ts`. Hạn riêng đã có ở từng test vẫn giữ.
- Bỏ: thêm hạn theo từng file (lỗi rải 6 file, lần sau đỏ ở file khác); giảm số test chạy song song (cả bộ chậm hơn).
- Đánh đổi: test treo thật thì 30 giây mới báo đỏ thay vì 5 giây.

## Kế hoạch

1. [x] Tái hiện: chạy cả bộ thấy đỏ.
2. [x] Thêm `testTimeout` vào `packages/core/vitest.config.ts`, kèm một dòng chú thích lý do. Kiểm: tiêu chí dưới.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước (9 đỏ), xanh sau, hai lần liên tiếp — kiểm: `npm test --workspace @silence/core` → 2 lần 344 pass, 6 skip (máy không chạy bộ test nào khác)
- [x] Typecheck xanh — kiểm: `npm run typecheck --workspace @silence/core` → exit 0
- [x] T-114, T-083 rời mục lục, có dòng trong `DONE.md` — kiểm: `node scripts/todo-claims.mjs doctor` → không còn dòng nào về T-114, T-083 (dòng "T-119 đang được giữ nhưng không ở Now" là bình thường tới khi release)

## Phát sinh

- Khi 3–4 bộ test lõi chạy cùng lúc (CPU 100%) vẫn còn test đỏ, không do hạn 30 giây: hạn riêng 60/120 giây ở `store`, `git/snapshot`, `sessions/rewind`; chờ marker 20 giây ở `terminal/terminals`; `permissions.test.ts` → `nextCard` chỉ chờ 200 vòng `setImmediate` (nguyên nhân dòng cuối suy từ code).
