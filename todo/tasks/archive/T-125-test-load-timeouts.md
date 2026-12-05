---
id: T-125
title: Test lõi không còn đỏ khi 3–4 bộ chạy cùng lúc
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
depends: []
branch: fix/T-125-test-load-timeouts
pr: 185
created: 2026-12-06
updated: 2026-12-06
---

## Ý bạn

- 👤 **Yêu cầu:** làm T-125 ở chat riêng, song song T-103.13 (rewind tóm tắt) và T-100 (Studio nạp lõi từ worktree).
- Nguồn: phát sinh T-119 · 2026-12-06

## Mục tiêu

`npm test --workspace @silence/core` xanh cả khi 3–4 bộ chạy cùng lúc (CPU 100%).

## Phạm vi

**Làm:** hạn giờ và cách chờ trong file test lõi.
**Không làm:** code sản phẩm; làm test chạy nhanh hơn. `sessions/rewind.test.ts` chỉ đổi số hạn (T-103.13 có thể thêm test vào cùng file).

## Tái hiện

4 lần `npx vitest run` cùng lúc trong `packages/core` (2026-12-06): cả 4 đỏ, mỗi bộ ~8,5 phút, 4–5 test đỏ / ~363 qua / 7 bỏ qua.

| Test đỏ | Số bộ đỏ | Hạn đang có | Chạy riêng, không tải thêm |
|---|---|---|---|
| `sessions/rewind` — 3 test "code rewind…" | 4/4 | 60 s | 11–27 s |
| `store/store` — "keeps the newest snapshots only" | 4/4 | 60 s | 44 s |
| `terminal/terminals` — shell thật (chờ marker) | 2–3/4 | 20 s (test 30 s) | 5 s |
| `worktrees/worktrees` — "after a merge the card…" | 1/4 | 30 s | 3 s |

- Không đỏ lần này: `git/snapshot` (120 s), `permissions` → `nextCard`.
- Số "chạy riêng" đo lúc chat khác có thể đang chạy việc của họ.

## Thiết kế

- **Đề xuất:** chỉ nâng hạn riêng của các test đã đỏ. Dưới tải test chậm khoảng 4–5 lần, nên: rewind và store → 300 s; terminal marker → 90 s (test 120 s); worktrees → 120 s.
- Thêm: `nextCard` chờ theo thời gian (tối đa 10 s, vẫn `setImmediate`) thay vì 200 vòng. Chưa tái hiện được đỏ; sửa phòng trước.
- Bỏ: nâng `testTimeout` chung (không đè được hạn riêng; test treo ở đâu cũng báo chậm); giảm số worker (cả bộ chậm hơn lúc bình thường).
- Đánh đổi: một trong các test này treo thật thì tới 5 phút mới báo đỏ.

## Kế hoạch

1. [x] Tái hiện: 4 bộ cùng lúc thấy đỏ.
2. [x] `sessions/rewind.test.ts`: 4 chỗ `}, 60_000)` → `300_000`. `store/store.test.ts` dòng ~104 → `300_000`.
3. [x] `terminal/terminals.test.ts`: chờ marker `20_000` → `90_000`, hạn test `30_000` → `120_000`. `worktrees/worktrees.test.ts` dòng ~82 → `120_000`.
4. [x] `permissions/permissions.test.ts` → `nextCard`: vòng lặp theo `Date.now()` (không bị giả: test dùng fake timers chỉ giả `setTimeout`/`clearTimeout`).
5. [x] Chạy kiểm ở tiêu chí.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước (cả 4 bộ đỏ), sau sửa 4 bộ cùng lúc xanh cả 4 — kiểm: 4 × `npm test --workspace @silence/core` song song → cả 4: 367 pass, 7 skip (~9 phút mỗi bộ)
- [x] Một bộ chạy riêng vẫn xanh — kiểm: `npm test --workspace @silence/core` → 367 pass, 7 skip, ~3 phút
- [x] Typecheck xanh — kiểm: `npm run typecheck --workspace @silence/core` → exit 0
- [x] Diff chỉ gồm file `*.test.ts` và `todo/` — kiểm: `git diff --stat origin/main`

## Nhật ký

### 2026-12-06 · kiểm · Sonnet
- Phát hiện: lượt kiểm đầu lộ thêm 2 test đỏ ngoài bảng Tái hiện: `git/snapshot` "prunes start and end…" (quá 120 s, 2/4 bộ) → 300 s; `sessions/reopen` "turn numbers go on…" (1/4 bộ) đọc `chat.jsonl` trước khi lõi ghi xong → chờ `sessions.settle()` (nguyên nhân suy từ lỗi và code).
- Lượt kiểm thứ hai xanh cả 5 bộ; chạy một lần, chưa lặp lại.
