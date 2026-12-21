---
id: T-247
title: Tooltip không còn giữ nhãn cũ khi `title` bị gỡ
type: fix
status: done
phase: verify
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-247-tooltip-title-removal
pr: 379
created: 2026-12-21
updated: 2026-12-21
---

## Mục tiêu

Gỡ `title` bằng `undefined` hay `""` đều xoá ngay cả tooltip (kể cả khi đang hiện) lẫn nhãn trợ năng (`aria-label` / `aria-description`) do `TooltipLayer` gắn. Chỗ gọi không cần biết quy ước `title=""` của T-231.

## Nguyên nhân

`TooltipLayer` gỡ `title` khỏi phần tử ngay khi thấy rồi chép sang `data-tip`. Khi React gỡ `title` thì gọi `removeAttribute("title")` lên phần tử đã không còn `title`: DOM không đổi nên `MutationObserver` không báo. 8 chỗ viết `title={cond ? text : undefined}`: `ChatPane.tsx` ×2, `Composer.tsx`, `Explorer.tsx`, `MarkdownMessage.tsx`, `ReviewersEditor.tsx`, `PermissionsSection.tsx`, `PermissionCard.tsx`.

## Thiết kế

**Đã chốt:** trong `adoptTitle`, gắn cho từng phần tử một `removeAttribute` bọc ngoài (một lần, WeakSet). Gỡ `"title"` khi phần tử không còn `title` mà tip đến từ `title` (WeakSet `titleTip`) thì gọi `dropTip`. `data-tip` do component tự đặt không bị đụng. Tip đang hiện tắt nhờ `data-tip` có trong `attributeFilter` của observer.
**Đã thử, bỏ:** sửa từng chỗ gọi sang `?? ""` vì chỗ mới viết sau lại dính lại.

## Kế hoạch

1. [x] Test đỏ: `ChatHistoryPanel.tsx` về `title={dotTitle(id)}`; thêm ca 6 vào `e2e/history-running.spec.ts` (rê chuột lên chấm, tip "Running" hiện, lượt xong thì tip tắt) — kiểm: `playwright test --project=fake e2e/history-running.spec.ts` → đỏ
2. [x] Sửa `TooltipLayer.tsx` — kiểm: cùng spec → 6 pass
3. [x] Docs: `tokens.md`, `status.md`, `testing-e2e.md` — kiểm: `pnpm check:docs`
4. [x] Kiểm theo phạm vi, PR, merge

## Tiêu chí xong

- [x] test tái hiện đỏ trước khi sửa, xanh sau — kiểm: `playwright test --project=fake e2e/history-running.spec.ts` → đỏ trước, 6 pass sau → đỏ 6/6 trước (ca 1–5 đổi sang `undefined`, ca 6 mới), 6 pass sau
- [x] tooltip đang hiện tắt ngay khi `title` thành `undefined` — kiểm: ca 6 của spec trên → ca 6 pass
- [x] chấm lịch sử dùng `title={dotTitle(id)}` vẫn không còn "Running" sau 5 cách kết thúc lượt — kiểm: ca 1–5 của spec trên → ca 1–5 pass
- [x] Studio typecheck + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .`; `pnpm --filter @silence/studio test` → `tsc` sạch; vitest 660 pass
- [x] bộ e2e AI giả không hỏng thêm — kiểm: `pnpm studio:e2e` → 45 pass (lần đầu 44 pass + 1 ca `discard-shared-worktree` đỏ lúc cả bộ chạy; chạy riêng xanh, chạy lại cả bộ xanh 45/45)
- [x] docs khớp — kiểm: `pnpm check:docs` → OK: 32 file docs
- [ ] (user) mở Studio thật, rê chuột lên nút có tooltip theo điều kiện (vd model bị khoá trong menu model): tooltip khớp trạng thái mới

## Nhật ký

### 2026-12-21 · bước 0 · Sonnet
- Quyết định: sửa ở `TooltipLayer` (user chọn ở T-231); phát hiện thêm `PermissionsSection.tsx` thành 8 chỗ, không phải 7.
- Bước kế: bước 1 (test đỏ).

### 2026-12-21 · xong · Sonnet
- Quyết định: bọc `removeAttribute` của từng phần tử đã lấy `title` (WeakSet), không đổi 8 chỗ gọi; chấm lịch sử về `title={dotTitle(id)}`.
- Phát hiện: ca 6 phải dùng một chat duy nhất, hàng mà dịch chỗ thì chuột rời chấm và tip tự tắt (xanh giả).
- Phát hiện: `discard-shared-worktree.spec.ts` đỏ một lần khi chạy cả bộ (không liên quan, chạy lại xanh).
