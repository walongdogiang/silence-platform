---
id: T-344
title: Nút "Nén phiên" trong bảng Context, cho cả ba AI
type: feature
status: todo
phase: plan
area: [core, studio]
size: M
model: opus
effort: high
effort-build: medium
depends: [T-343]
branch:
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Muốn:** AI nào thiếu chức năng thì 5ilence bù cho đủ như AI còn lại.
- 🤖 **Đề xuất:** nút "Nén phiên" như Claude; AI không nén được thì dùng tóm tắt chat có sẵn.
- 👤 **Chọn:** làm luôn sau T-343 · 2026-12-26

## Mục tiêu

User chủ động nén phiên của AI đang giữ chat trước khi nó đầy, bằng cách nén riêng của AI đó; các AI khác trong chat giữ nguyên.

## Phạm vi

**Làm:** RPC `session.compact`, `SessionHandle.compact` cho Claude, Codex, agy; AI không nén được thì nút mờ và chỉ sang Tóm tắt có sẵn; nút trong bảng Context.
**Không làm:** chỉnh ngưỡng tự nén; nén từ điện thoại; tự tóm tắt thay (xoá phiên của mọi AI).

## Bối cảnh

Đo thật 2026-12-26: Claude nhận tin `/compact` → `compact_boundary` rồi `result`. Codex `thread/compact/start` trả ngay, rồi `turn/started` … `contextCompaction` … `turn/completed`. agy nhận prompt `/compact` → `end_turn`; câu kế từ 17,6K còn 10,3K. agy mở với agent của lõi (`limited.ts`) không có lệnh `compact`.

## Thiết kế

**Đã chốt** (sau một vòng phản biện độc lập)
- `session.compact { session_id, cli }` → `{ ok: true }`. Từ chối khi lượt đang chạy, đang chờ, đang rewind, phiên mới tinh, hoặc `cli` khác AI giữ chat. Không cho client từ xa.
- Trước khi nén: cùng bước kiểm cấu hình repo và mở lại phiên hỏng như một lượt thường (hook nén của repo không được chạy khi chưa duyệt).
- `SessionHandle.compact?()` chỉ **bắt đầu** nén. Một cờ `s.compacting` ở `onEvent` lọc sự kiện: ghi `usage` vào audit, giữ `ready`, `quota`, `history.*`, đăng nhập hỏng; bỏ phần còn lại; xong ở `turn.end`. `decide` từ chối mọi lệnh.
- Thành công phải có sự kiện `compacted` (Claude `compact_boundary`, Codex mục `contextCompaction`); agy: `end_turn` và lệnh `compact` có trong danh sách lệnh của phiên.
- Hỏng, hết 5 phút, hay Stop: đóng handle, `s.reopen = true`; lượt sau mở lại phiên bằng tiến trình mới.
- Bản ghi `compact { cli }` làm mất số `context` cũ của AI đó, giữ `base`. agy: "đã nén, đo ở lượt sau".
- agy: lượt nén không gửi prompt "làm tiếp", không tiêu `firstPrompt`; nén xong gửi lại chỉ dẫn 5ilence ở tin kế.
- Rewind, fork qua một chỗ đã nén: dùng đường của chat nhiều AI (phiên mới + phần chuyển giao).

## Kế hoạch

1. [ ] Ba adapter: `compact()`; agy giữ danh sách lệnh; Codex đọc mục `contextCompaction` — test adapter.
2. [ ] `manager.ts` → `compact`, lọc sự kiện, Stop, đóng chat; `core.ts`, `coreRoute.ts`, protocol — `compact.test.ts`.
3. [ ] Rewind và fork sau khi nén — `compact.test.ts`.
4. [ ] Studio: nút, trạng thái, lỗi — vitest, e2e.
5. [ ] Docs.

## Tiêu chí xong

- [ ] Nén không sinh lượt, chữ hay kiểm chứng trong chat; lệnh công cụ bị từ chối — kiểm: `compact.test.ts`
- [ ] Hỏng, hết giờ, Stop, đóng chat giữa chừng: chat gửi tiếp được, không treo — kiểm: `compact.test.ts`
- [ ] Cấu hình repo đổi mà chưa duyệt thì không nén — kiểm: `compact.test.ts`
- [ ] Rewind sau khi nén cho đúng các lượt còn giữ — kiểm: `compact.test.ts`
- [ ] Nút: thường, đang nén, lỗi, đang chạy lượt, AI không nén được — kiểm: vitest Studio, e2e, ảnh chụp
- [ ] Nén thật ở ba AI — kiểm: chạy tay test live
- [ ] Toàn bộ test lõi và e2e (CI)
