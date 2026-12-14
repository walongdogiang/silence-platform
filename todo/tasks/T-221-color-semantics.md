---
id: T-221
title: Tách nghĩa màu (accent / đang chờ / nguy hiểm) và tương phản giao diện sáng
type: feature
status: todo
phase:
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-14
updated: 2026-12-14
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
