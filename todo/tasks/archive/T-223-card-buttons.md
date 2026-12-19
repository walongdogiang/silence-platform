---
id: T-223
title: Nút trong thẻ đồng bộ (duyệt lệnh, câu hỏi, file bị chặn, worktree, repo trust, plan, lỗi)
type: feature
status: done
phase: verify
area: [studio]
size: M
model: opus
model-build: sonnet
depends: [T-221]
branch: feat/T-223-card-buttons
pr:
created: 2026-12-14
updated: 2026-12-19
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá lại giao diện chat, thẻ, nút, bố cục (UX, dễ nhìn, quen như VS Code / Cursor / Claude desktop; nút dễ nhận ra, màu nền nút đúng nghĩa).
- 🤖 **Đề xuất:** 5 việc theo thứ tự, qua 2 vòng phản biện độc lập; đây là việc 4.
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước".
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14 · ảnh chụp `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (ngoài repo)

## Mục tiêu

Mọi thẻ dùng cùng một bộ nút để user nhận ra ngay nút nào là chính, nút nào là phụ, nút nào nguy hiểm.

## Phạm vi

**Làm:**
- Dùng lại hệ nút của thẻ duyệt (`perm-btn` / `perm-allow` / `perm-ghost` / `perm-deny`, `PermissionCard.tsx`) cho các thẻ khác thay vì viết component mới; hiện có nhiều kiểu song song (`btn-light`/`btn-solid`, `primary`/`ghost`, `perm-*`, `icon-btn`).
- Quy tắc: một nút chính mỗi thẻ; nút phụ có viền (Deny hiện trông như chữ thường, `perm-ghost` `PermissionCard.tsx:432`; Skip; Cancel); nút icon trong thẻ có chữ (thẻ "file bị chặn" chỉ có icon VS Code); nút khoá thêm con trỏ cấm (hiện chỉ mờ 0.38–0.45).
- Màu theo nghĩa của T-221 (làm sau T-221).

**Không làm:** đổi màu token (T-221).

## Thiết kế (đã chốt, qua phản biện độc lập)

Quy tắc đầy đủ ở `docs/frontend/chat.md` → **Nút trong thẻ**. Tóm tắt: mọi thẻ chat dùng `perm-btn`; một nút chính `perm-allow`; nút phụ `perm-ghost` (có viền); nút phụ phá huỷ `perm-ghost danger` (Discard worktree); cỡ `sm` cho thẻ chữ nhỏ; nút trong thẻ có chữ (Right/Wrong, Open in VS Code); `:disabled` có con trỏ `not-allowed`. Bỏ: dời Apply sang trái, đổi con trỏ `.icon-btn` toàn app, thêm rule `.claude/rules`.

## Tiêu chí xong

- [x] Typecheck Studio — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → sạch
- [x] Vitest Studio xanh, có test bảng mới `cardButtons.test.tsx` — kiểm: `pnpm --filter @silence/studio test` → 646 pass
- [x] Playwright các luồng đụng tới — kiểm: `test:e2e vscode blocked-file discard-shared-worktree approval colors question` → 8 pass
- [x] Docs — kiểm: `pnpm check:docs` → OK
- [ ] `ci-ok` xanh trên PR
- [ ] (user) Mở Studio thật, nhìn thẻ lỗi, thẻ worktree, thẻ file bị chặn, thẻ Diff ở theme tối và sáng. Agent chưa xem ảnh chụp nên chưa kiểm bằng mắt (kích cỡ `sm` so với chữ trong thẻ).
