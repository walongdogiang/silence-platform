---
id: T-139
title: Hàng nút ô nhập chat chuyển xuống dưới ô
type: feature
status: done
phase: verify
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: feat/T-139-composer-toolbar-below
pr: 198
created: 2026-12-06
updated: 2026-12-06
---

## Ý bạn

- 👤 **Hỏi:** chỉ Agent mới cần menu quyền (Auto/Manual/…), Ask và Plan thì không, phải không?
- 🤖 **Trả lời:** đúng, lõi ép Ask/Plan chỉ đọc ở mọi chế độ quyền; đề xuất làm mờ menu quyền ở Ask/Plan.
- 👤 **Yêu cầu:** "thiết kế lại cho tốt, thân thiện người dùng, UI hiện đại và tối ưu"; worktree chiếm chỗ, chỉ cho chọn lúc đầu rồi ẩn (như Claude).
- 👤 **Chọn:** bố cục phương án A nhưng đưa "Agent, Auto, Auto, Claude · Opus · Medium, vòng context" xuống dưới ô; trong ô còn kẹp giấy + nút gửi; ẩn mic/sóng âm tới khi làm giọng nói.
- Nguồn: chat «Ask/Plan có cần menu quyền» (`local_e1f6c0bd`) · 2026-12-06

## Mục tiêu

Ô nhập gọn: trong ô chỉ còn chữ, kẹp giấy và nút gửi; mọi lựa chọn chạy (mode, quyền, worktree, AI · model · effort, context) nằm ở một hàng mảnh dưới ô, và chỉ hiện khi đổi được thật.

## Phạm vi

**Làm:** hàng cài đặt dưới ô; nhãn Read-only thay menu quyền ở Ask/Plan; nút worktree chỉ hiện trước tin đầu; gộp AI + model + effort thành một nút (chọn AI là thanh đầu menu model); bỏ mic/sóng âm; spec + rule + codemap.
**Không làm:** gộp Plan vào menu quyền; giọng nói.

## Thiết kế

**Đã chốt** (user duyệt bản phác trong chat): xem `docs/frontend/composer.md` → Cấu trúc, Mode, Chọn AI, Kẹp giấy / nút gửi.
**Đã thử, bỏ:** bản kiểu Claude Code (`+` thay kẹp giấy, mode nằm dưới căn phải) và bản giữ nguyên thứ tự hai nút AI/model — user chọn bản trên.

## Tiêu chí xong

- [x] Hàng cài đặt nằm dưới ô (ngoài form), kẹp giấy + gửi trong ô; ô trống: nút gửi mờ, không mic/sóng âm — kiểm: `Composer.test.tsx` "Composer layout (T-139)" → xanh
- [x] Một nút "Claude · Opus · Medium", thanh chọn AI trong menu model — kiểm: `Composer.test.tsx` AI picker → xanh; ảnh app thật menu mở
- [x] Ask/Plan: nhãn Read-only, không có nút — kiểm: `PermissionCard.test.tsx` "Ask / Plan: a Read-only label" → xanh; ảnh app thật ở Ask
- [x] Worktree: nhãn ngắn, chỉ render khi chat chưa có tin (`App.tsx`) — kiểm: `Worktree.test.tsx` → xanh; ảnh app thật chat mới
- [x] tsc + vitest Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npm test --workspace @silence/studio` → 447 pass
- [x] Spec, rule, codemap cập nhật — kiểm: `npm run check:docs`, `npm run check:rules` → OK
- [ ] (user) Gửi một tin trong chat mới: nút worktree biến mất, các nút còn lại dồn lại

## Nhật ký

### 2026-12-06 23:50 · build + verify · Opus
- Quyết định: chọn AI dạng thanh 3 ô đầu menu model, bấm AI khác menu vẫn mở để chọn model ngay.
- Phát hiện: chạy `npm run studio` khi Studio của user đang mở thì cửa sổ mới có thể nạp UI ở cổng 5173 (bản chính); chụp bằng `electron-vite dev --remoteDebuggingPort` + CDP, origin 5174 có localStorage riêng nên không đụng thanh bên của user.
- Chưa kiểm bằng mắt: trạng thái sau tin đầu tiên (cần gửi tin thật); logic có ở `App.tsx` (`lines.length === 0 && !busy`).
