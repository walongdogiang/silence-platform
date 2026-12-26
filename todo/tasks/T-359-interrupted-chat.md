---
id: T-359
title: Báo chat bị ngắt giữa chừng và nút Chạy tiếp, trên Studio và điện thoại
type: feature
status: todo
phase:
area: [studio, core]
size: M
model: opus
model-build:
effort: high
effort-build:
depends: []
branch:
created: 2026-12-27
updated: 2026-12-27
---

## Ý bạn

- 👤 **Hỏi:** máy tính tắt đột ngột giữa chừng thì Claude có nút thử lại hoặc tự chạy tiếp sau khi mở lại, còn 5ilence xử lý thế nào.
- 🤖 **Trả lời:** việc vắng mặt tự làm tiếp một lần; chat thường thì đứng yên, không báo bị ngắt, user phải tự gửi "làm tiếp" (đọc code, chưa tắt máy thử).
- 🤖 **Đề xuất:** chat dở hiện dòng "Bị ngắt giữa chừng" kèm nút **Chạy tiếp** trên Studio và điện thoại, sửa chỗ điện thoại báo sai "Đã xong". Chưa cho chat thường tự chạy tiếp: lệnh đang dở (đẩy code, sửa dữ liệu) có thể bị chạy lần hai.
- 👤 **Yêu cầu:** "Thêm vào todo"
- Nguồn: chat «Task bị gián đoạn trên 5ilence» (`local_54021302-849d-4099-aec3-cba72741e0bd`) · 2026-12-27

## Mục tiêu

Mở lại 5ilence sau khi máy tắt, mất điện hay app chết: user thấy ngay chat nào đang dở và bấm một nút là AI làm tiếp trong cùng hội thoại, cả khi chỉ cầm điện thoại.

## Phạm vi

**Làm:**
- Chat có lượt chưa kết thúc từ lần chạy trước: hiện "Bị ngắt giữa chừng" trong chat và trong danh sách, kèm nút **Chạy tiếp** (Studio và điện thoại).
- **Chạy tiếp** mở lại đúng phiên và thư mục cũ, giữ phần AI đã làm; khác Retry (cắt lượt đó khỏi hội thoại rồi gửi lại từ đầu). Dặn AI xem lại lệnh dở trước khi chạy lại.
- Điện thoại: lượt bị ngắt sau khi AI đã trả lời một phần đang được tính là "Đã xong" cho tới khi chat được mở lại; phải là bị ngắt. Chat cũ từ trước khi có bản ghi `turn_end` không được báo nhầm.
- Studio hiện lại đoạn cuối chưa kịp lưu lúc mất điện, lấy từ nhật ký chat và lịch sử của CLI.

**Không làm:** chat thường tự chạy tiếp (có thể thêm công tắc sau, mặc định tắt); đổi cách việc vắng mặt làm tiếp.

## Đọc trước

- Điền bù và đóng lượt dở, chỉ chạy lúc mở lại chat: `packages/core/src/sessions/backfill.ts`, `SessionManager.backfillChat`; lý do cũ: [T-103.12](archive/T-103-multi-ai/T-103.12-chat-backfill.md), [T-122](archive/T-122-lost-dispatch-note.md).
- Chỗ tính "Đã xong" / "Đã dừng" cho điện thoại: `packages/core/src/store/chatLog.ts` (cuối hàm đọc trạng thái, nhánh `open.answered`), `store/chatEnd.ts`; [T-327.1](archive/T-327-phone-redesign/T-327.1-chat-state.md).
- Studio lưu chat trễ 800 ms, đặt lại theo từng chữ: `apps/studio/src/renderer/App.tsx` (`flushHistory`); đọc lại từ lõi: `readChat`.
- Lõi chết khi app còn mở đã có thẻ lỗi: `App.tsx` (nhánh `core_state`), `docs/frontend/composer.md` → Lõi dừng.
- Mẫu làm tiếp có sẵn: `packages/core/src/jobs/runner.ts` (`goOnAlone`, `takeUp`).
