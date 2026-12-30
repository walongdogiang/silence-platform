---
id: T-414
title: AI chính tự giao việc đọc cho AI khác
type: feature
status: todo
phase:
area: [core, studio]
size: M
model:
effort:
depends: [T-413]
branch:
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 🤖 **Báo:** AI chính được dặn chỉ gọi AI khác để review khi user nhờ, tối đa 2 lần mỗi tin.
- 👤 **Chọn:** thêm vào danh sách, làm sau bảng phân vai (T-413) · 2026-12-31
- Nguồn: phiên `4e076fbc` · 2026-12-31

## Mục tiêu

Gặp việc lớn, AI chính tự nhờ AI ở vai tìm hiểu đọc code hay tra tài liệu, không chờ user nhắc, mà không tiêu hạn mức vô ích.

## Phạm vi

**Làm (sơ bộ):** đổi lời dặn và giới hạn số lần giao; vài AI đọc cùng lúc (ADR 0007 Decision 4: tối đa 3); công tắc bật tắt.
**Không làm:** giao quyền sửa file (T-136); để AI viết code tự quyết khi nào cần review (ADR 0007 Decision 7).

## Câu hỏi mở

- [ ] Mặc định bật hay tắt, và có được tự gửi nội dung sang hãng khác không?
- [ ] Câu trả lời của AI con làm chat bị coi là đã đọc nội dung ngoài (taint), nên lệnh sau hay bị hỏi hơn: chấp nhận, hay làm T-186 trước?
