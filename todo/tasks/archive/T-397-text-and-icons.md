---
id: T-397
title: Chữ dễ đọc hơn và icon mềm hơn trong toàn Studio
type: feature
status: done
phase: verify
area: [studio, docs]
size: S
model: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-397-text-and-icons
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Góp ý:** icon 5ilence "nhìn còn cứng quá, không được mềm mượt như claude… nét quá mỏng, không bo tròn góc", "và các icon khác nữa"; "chữ của Claude khá dễ nhìn, còn chữ của 5ilence nhìn khá cứng, khá mỏng".
- 🤖 **Trả lời:** cùng phông Segoe UI; khác ở cỡ chữ, khoảng ép chữ và nét icon.
- Nguồn: chat này (phiên hook `ed928340`) · 2026-12-28

## Mục tiêu

Chữ và icon của Studio dễ nhìn ngang app Claude trên máy của user.

## Phạm vi

**Làm:** cỡ chữ, khoảng chữ, nét và cỡ icon của Studio.
**Không làm:** đổi phông; app điện thoại; bố cục (T-372).

## Đọc trước

- Bản mẫu: https://claude.ai/artifact/S7CFUHt84VH1c13wbLC7Vb, màn 0. `theme/tokens.css`, `styles.css` (`body`, `.msg-ai`, `.msg-bubble`), `docs/frontend/tokens.md`.

## Thiết kế

Đo từ ảnh user gửi: chữ trả lời của Claude là Segoe UI 15px, dòng 21px, không ép chữ (dựng lại thì trùng ảnh); danh sách và thanh bên 14px; màu `#efefef` trên `#191919`, giống Studio. Icon khoảng 16px, nét khoảng 1,5px.

- **Chữ trong chat** (câu trả lời, tin của user, ô nhập): 14px → 15px, dòng 22px. Danh sách, menu giữ 14px; danh sách bước 13 → 14px.
- **Bỏ ép chữ:** mọi `--letter-spacing-*` về 0.
- **Nét icon** 1,5px ở mọi cỡ, bằng luật CSS cho `svg.lucide` theo cỡ (đầu `styles.css`). Nay icon 14px chỉ có nét 1,17px. Icon tự đặt nét riêng (✓ trong vòng tròn) giữ nguyên.
- **Cỡ icon** của nút trong chat và thẻ: 13–14 → 16px. Mũi tên nhỏ giữ 14px.

## Kế hoạch

1. [x] Token chữ, luật nét icon; đổi cỡ icon ở nút trong chat. Kiểm: `vitest related` và `contrast`.
2. [x] Ảnh trước và sau của mọi màn chính, sáng và tối, cửa sổ hẹp; soát chỗ chữ tràn, hàng bị lệch.
3. [x] `tokens.md`, PR.

## Tiêu chí xong

- [x] Chữ câu trả lời 15px, không ép chữ; nét icon 1,5px ở mọi cỡ — kiểm: đo trên Studio thật trong `look.spec.ts` → 1/1 đạt
- [x] Không chỗ nào tràn hay lệch ở 1366×728, 1100×720 và 700×720 — kiểm: ảnh của `look`, `colors`, `steps`, `replies` → 53 ảnh, soát bằng mắt các màn chính, không thấy lỗi
- [ ] Toàn bộ test Studio và e2e xanh (CI)
- [ ] (user) Nhìn trên máy thật

## Nhật ký

### 2026-12-28 · build · Opus

- Phát hiện: `look.spec.ts` ca tooltip đỏ một lần khi máy bận (tooltip không hiện sau 5 giây), chạy lại 2/2 xanh; không dính thay đổi này.
- Quyết định: không dùng `vector-effect` mà đặt nét theo cỡ icon, để nét vẫn phóng theo khi phóng to trang.
