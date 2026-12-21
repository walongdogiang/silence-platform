---
id: T-231
title: Thanh lịch sử ghi "Running" sau khi lượt đã xong
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
model-build: opus
depends: []
branch: fix/T-231-history-running
pr: 378
created: 2026-12-19
updated: 2026-12-21
---

## Mục tiêu

Khi một lượt đã xong, thanh lịch sử (danh sách chat) không còn ghi "Running" hay chấm đang chạy, kể cả ở chat không tách worktree.

## Nguyên nhân

Là **nhãn sai**, không phải trạng thái kẹt: chấm sao biến mất đúng lúc, nhưng tooltip và tên truy cập (`aria-label`) của chấm vẫn ghi "Running". `TooltipLayer` lấy `title` ra khỏi phần tử ngay khi thấy (đổi sang `data-tip` + `aria-label`). Khi chat xong, React đổi `title` thành `undefined` và gọi `removeAttribute("title")` trên phần tử không còn `title`: DOM không đổi nên không có sự kiện nào cho `TooltipLayer` biết, `data-tip` và nhãn cũ ở lại.

Sửa: `ChatHistoryPanel` truyền `title={dotTitle(id) ?? ""}`; `TooltipLayer.adoptTitle` coi `title=""` là lệnh xoá (`dropTip`: xoá cả `data-tip` lẫn nhãn do lớp này gắn). Quy ước ghi ở `docs/frontend/tokens.md` → Tooltip.

## Kế hoạch

1. [x] AI giả thêm từ khoá `later` — kiểm: `pnpm --filter @silence/core typecheck` → xanh
2. [x] Test e2e `apps/studio/e2e/history-running.spec.ts` tái hiện, 5 tình huống — chạy đỏ 4/5 trước khi sửa (chỉ tình huống "tin thường" xanh vì dùng sai locator `[title]`, đã đổi sang `data-tip`/`aria-label`; sau khi đổi locator đỏ cả 5)
3. [x] Sửa `ChatHistoryPanel.tsx` + `TooltipLayer.tsx`
4. [x] Docs: `docs/frontend/tokens.md`, `status.md`, `docs/testing-e2e.md` — kiểm: `pnpm check:docs` → OK
5. [x] Kiểm theo phạm vi, PR, merge

## Tiêu chí xong

- [x] test tái hiện đỏ trước khi sửa, xanh sau — kiểm: `pnpm exec playwright test --project=fake e2e/history-running.spec.ts` → 5 đỏ trước, 5 pass sau
- [x] sau khi lượt xong, thanh lịch sử không còn chấm hay tooltip "Running" (chat đang mở, chat chạy nền, sau Allow, sau Stop, chat đã tách worktree) — kiểm: cùng spec → 5 pass
- [x] Studio typecheck + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → sạch; `pnpm --filter @silence/studio test` → 660 pass
- [x] lõi typecheck xanh — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] bộ e2e AI giả không hỏng thêm — kiểm: `pnpm studio:e2e` → 44 pass
- [x] docs khớp — kiểm: `pnpm check:docs` → OK
- [ ] (user) mở Studio thật, chạy vài lượt ở hai chat, thanh lịch sử không còn "Running" sau khi xong

## Phát sinh

- Cùng kiểu lỗi ở các chỗ khác có `title={điều kiện ? chữ : undefined}` (`Composer.tsx:653`, `MarkdownMessage.tsx:97`, `ChatPane.tsx:598` và `:652`, `Explorer.tsx:338`, `ReviewersEditor.tsx:125`, `PermissionCard.tsx:122`): khi điều kiện chuyển từ đúng sang sai, tooltip cũ ở lại. Chưa kiểm từng chỗ có đổi trạng thái thật không. Cách làm: đổi sang `?? ""` từng chỗ, hoặc sửa `TooltipLayer` để thấy được lúc React gỡ `title`.

## Nhật ký

### 2026-12-21 · xong · Sonnet
- Phát hiện: nguyên nhân là nhãn sai ở `TooltipLayer`, không phải `runs` kẹt (đọc code ban đầu đúng: `runs` không kẹt).
- Đã thử, bỏ: locator `[title="Running"]` trong test: `title` bị lấy đi nên luôn trống, test xanh giả.
