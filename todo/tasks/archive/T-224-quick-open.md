---
id: T-224
title: Ctrl+K: hộp tìm nhanh để nhảy tới chat và vài lệnh
type: feature
status: done
phase:
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-224-quick-open
pr: 353
created: 2026-12-14
updated: 2026-12-19
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá lại giao diện chat, thẻ, nút, bố cục (UX, dễ nhìn, quen như VS Code / Cursor / Claude desktop; nút dễ nhận ra, màu nền nút đúng nghĩa).
- 🤖 **Đề xuất:** 5 việc theo thứ tự, qua 2 vòng phản biện độc lập; đây là việc 5.
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước".
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14 · ảnh chụp `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (ngoài repo)

## Mục tiêu

User không phải đi tìm: Ctrl+K mở hộp tìm giữa trên, gõ tên chat → Enter mở chat đó; kèm vài lệnh hay dùng (New chat, Settings, Terminal, Preview).

## Phạm vi

**Làm:** hộp tìm kiểu Cursor / VS Code quick open; dùng lại tìm chat có sẵn (`chatSearch.ts`, lọc tiêu đề như ô Search lịch sử) và bảng lệnh `SHORTCUTS` (`appMenu.ts:61-77`); mục phím ở Settings → Shortcuts; spec `layout.md`.
**Không làm:** command palette đầy đủ (Ctrl+Shift+P), thanh trạng thái dưới đáy (đã cân nhắc, bỏ: lặp thông tin, tốn chỗ dọc).

## Tiêu chí xong

- [x] Lọc chat/lệnh đúng (ô trống 8 chat, chat mở xếp cuối, bỏ dấu, lọc qua tiêu đề hiển thị, khác folder/chưa gửi bị loại) — kiểm: `vitest run src/renderer/quickOpen.test.ts` → 8 pass
- [x] Ctrl+K có trong bảng phím, menu Go, Settings → Shortcuts; không chạy trong terminal — kiểm: `vitest run src/renderer/appMenu.test.ts` → pass
- [x] Typecheck + vitest Studio xanh — kiểm: `tsc --noEmit -p .` sạch; `pnpm --filter @silence/studio test` → 655 pass
- [x] Ctrl+K mở chat bằng tên không dấu, chạy lệnh Terminal, Esc đóng, mở được khi focus ở khung xem file — kiểm: `playwright test --project=fake quick-open.spec.ts menus.spec.ts` → 4 pass
- [x] Docs/rule hợp lệ — kiểm: `pnpm check:docs`, `pnpm check:rules` → OK
- [ ] (user) Xem hộp ở theme sáng/tối có dễ đọc không

## Phát sinh

- Chưa có test chứng minh cờ `capture` là cần (e2e Monaco mở được, nhưng chưa thử bản không có capture).
