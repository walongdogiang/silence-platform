---
id: T-221
title: Tách nghĩa màu (accent / đang chờ / nguy hiểm) và tương phản giao diện sáng
type: feature
status: in-progress
phase: verify
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-221-color-semantics
pr:
created: 2026-12-14
updated: 2026-12-15
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá lại giao diện chat, thẻ, nút, bố cục (UX, dễ nhìn, quen như VS Code / Cursor / Claude desktop; nút dễ nhận ra, màu nền nút đúng nghĩa).
- 🤖 **Đề xuất:** 5 việc theo thứ tự, qua 2 vòng phản biện độc lập; đây là việc 2.
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước".
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14 · ảnh chụp `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (ngoài repo)

## Mục tiêu

Mỗi màu một nghĩa, user nhìn là biết: màu accent (user chọn 1 trong 6) chỉ cho hành động chính; "đang chờ bạn" có màu + icon riêng không đổi theo accent; đỏ chỉ cho hành động rủi ro / phá huỷ; chữ màu ở giao diện sáng đạt tương phản AA (4.5:1).

## Phạm vi

**Làm:**
- Hiện tại `--accent #e5a05b` gần trùng `--warning #e9b765` (`theme/tokens.css:34,43`); cùng màu cam cho nút chính, chế độ đang chọn, "waiting" (`styles.css:266` dùng `--accent`), nhãn Recommended. Accent green thì "waiting" trông như "xong"; accent rose gần đỏ lỗi.
- Token cố định `--attention` (kèm icon) cho chip "N waiting", dòng "Waiting for approval", chấm chờ ở lịch sử; khác `--warning` (đang dùng cho nhãn diff M `styles.css:3397`, Explorer `:4127-4131`, context sắp đầy `:2485`, mức caution) và khác cả 6 accent.
- Token `--accent-text` (và nếu cần `--attention-text`) cho chữ, sinh cho 6 accent × 2 theme; accent gán inline ở `appearance.ts:75-79` nên phải sinh ở đó, không viết đè trong `tokens.css`.
- Đỏ: Allow ở lệnh mức danger, Xoá, Bỏ worktree. Deny là nút phụ, không đỏ. Sọc thẻ duyệt đã theo mức rủi ro (`styles.css:1576-1583`) — giữ.
- Sửa `docs/frontend/tokens.md` (accent do user chọn; bảng nghĩa màu).

**Không làm:** đổi palette nền; đổi nút Dừng (giữ cùng kiểu nút Gửi như Claude/ChatGPT).

**Kiểm:** ảnh e2e trước/sau ở cả 6 accent × sáng/tối, đổi theme qua Settings → Appearance (không đặt `data-theme` bằng script).

## Thiết kế

- **Chữ màu accent** dùng token mới `--accent-text`, sinh ở `applyAppearance` (`theme/appearance.ts`): tối = chính accent; sáng = accent trộn dần với đen tới khi đạt 4.5:1 trên mọi nền sáng (nền app, workspace, sidebar, surface 1–3, ô nhập) của cả 5 palette. Ở giao diện sáng `--accent-soft` (đang chỉ dùng làm màu chữ) cũng lấy giá trị này. Nền/viền vẫn dùng `--accent`. Giao diện tối không đổi.
- **"Đang chờ bạn"**: token cố định `--attention` (hồng tím / magenta: khác cam cảnh báo, đỏ lỗi, xanh info/success và cả 6 accent), bản sáng đậm hơn cho đủ tương phản. Icon bàn tay giơ (lucide `Hand`) thay chấm tròn ở dòng "Waiting for approval" (`RunIndicator` phase `awaiting_permission`), ở chip "N waiting" và ở dòng chat đang chờ trong lịch sử / danh sách của chip.
- **Màu trạng thái ở sáng**: `--success` `--warning` `--error` `--info` có bản sáng đậm hơn (hiện dùng chung bản tối, chữ đỏ/vàng trên nền sáng chỉ ~2–2.5:1).
- **Đỏ**: Allow ở thẻ duyệt mức danger có nền `--error` (chữ tối). Xoá chat / Bỏ worktree / Rewind đã đỏ (`ConfirmDialog danger`) — giữ. Deny giữ nút phụ xám.
- Đã tự chọn: magenta cho `--attention`, icon `Hand`; nhãn Recommended giữ accent (chỉ đổi sang `--accent-text`).

## Kế hoạch

- [x] 1. `theme/appearance.ts`: hàm tương phản + `accentTextFor(accent, theme)`; `applyAppearance` đặt `--accent-text` (và `--accent-soft` ở sáng). `tokens.css`: thêm `--accent-text`, `--attention`, bản sáng cho `--attention` và 4 màu trạng thái. Kiểm: test mới `theme/contrast.test.ts`.
- [x] 2. `styles.css`: mọi `color: var(--accent)` dùng làm chữ → `var(--accent-text)`; ba chỗ "waiting" → `--attention`; `.perm-level-danger .perm-allow` nền đỏ. Kiểm: `rg "color: var\(--accent\)" styles.css` chỉ còn chỗ là viền/nền.
- [x] 3. `RunIndicator`, `AttentionChip`, `ChatHistoryPanel`: icon `Hand` cho trạng thái chờ. Kiểm: vitest Studio.
- [x] 4. e2e `e2e/colors.spec.ts`: đổi theme/accent qua Settings → Appearance, chụp ảnh 6 accent × sáng/tối khi có chat đang chờ; khẳng định màu chip "waiting" không đổi theo accent và chữ accent đạt 4.5:1 ở sáng.
- [x] 5. `docs/frontend/tokens.md` (bảng nghĩa màu), `docs/frontend/status.md` nếu nhắc "copper = chờ".

## Tiêu chí xong

- [x] Chữ accent, attention và 4 màu trạng thái đạt ≥ 4.5:1 trên mọi nền sáng của 5 palette, 6 accent — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/theme/contrast.test.ts` → 17 pass
- [x] Màu "đang chờ" giống nhau ở cả 6 accent, khác accent, có icon — kiểm: `pnpm studio:e2e -- colors` → 1 pass, 12 ảnh; cùng attention/question/approval e2e → 8 pass
- [x] Allow ở lệnh mức danger có nền đỏ; Deny không đỏ — kiểm: `contrast.test.ts` (luật CSS + chữ trên nền đỏ ≥ 4.5:1) và `PermissionCard.test.tsx` (thẻ danger có `perm-level-danger`) → pass. Chưa có ảnh thẻ danger: agent giả chưa có lệnh danger
- [x] Typecheck + vitest Studio xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → 0 lỗi; `pnpm --filter @silence/studio test` → 638 pass
- [x] Docs xanh — kiểm: `pnpm check:docs` → OK 32 file; `pnpm check:rules` → OK
- [ ] (user) Xem ảnh 12 tổ hợp, thấy màu dễ phân biệt

## Nhật ký

### 2026-12-15 · design→build · Opus
- User yêu cầu "làm tới merge" ngay ở lệnh mở việc → coi là đã duyệt cổng; lựa chọn màu ghi ở Thiết kế để đổi được trước merge.

### 2026-12-15 · build→verify · Opus
- Quyết định: chữ accent ở sáng sinh lúc chạy (`accentTextFor`), mốc là nền sáng tối nhất `#e4dae8` (sidebar plum); test khẳng định đó đúng là nền tối nhất nên thêm palette mới sẽ báo đỏ.
- Phát hiện: `--error/--warning/--success/--info` dùng chung bản tối ở sáng (chữ đỏ ~2:1) → thêm bản sáng; bỏ luật làm đậm `.run-ind` riêng ở sáng.
- Đã xem ảnh tối/rose và sáng/copper: chip, dòng chờ, lịch sử cùng màu hồng tím + bàn tay; nhãn Recommended đọc rõ.
