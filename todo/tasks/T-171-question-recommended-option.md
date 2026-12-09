---
id: T-171
title: Thẻ câu hỏi đánh dấu phương án khuyến nghị
type: feature
status: todo
phase:
area: [core, studio]
size: S
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** vì sao các nút trả lời trong app Claude có nút trắng và nút xám; 5ilence đã có quy định như vậy chưa.
- 🤖 **Trả lời:** chưa. Trong thẻ câu hỏi của 5ilence, mọi lựa chọn trông giống nhau. Claude không gửi trường "khuyến nghị" riêng, chỉ ghi chữ "(Recommended)" vào nhãn theo quy ước.
- 👤 **Hỏi:** có cần thêm prompt dặn mọi CLI luôn đưa một phương án khuyến nghị không.
- 🤖 **Đề xuất (sau phản biện):** làm bản nhỏ, chỉ để lõi đọc chữ. Chưa thêm prompt, vì Claude đã có quy ước này còn Codex và agy chưa có thẻ câu hỏi. Không chọn sẵn phương án, vì lỡ tay bấm `Enter` là đồng ý điều AI muốn, trái với nguyên tắc mặc định là hỏi.
- 👤 **Chọn:** bản nhỏ.
- Nguồn: chat «Ý nghĩa màu nút trả lời» (`local_2c5e90df`) · 2026-12-09

## Mục tiêu

Khi AI hỏi user và có một phương án khuyến nghị, user nhận ra phương án đó ngay khi nhìn thẻ câu hỏi, nhưng vẫn phải tự chọn.

## Phạm vi

**Làm:**
- Lõi (`AskUserQuestion` → sự kiện `question`): nhãn lựa chọn có đuôi "(Recommended)" hoặc "(Khuyến nghị)" thì bỏ đuôi đó khỏi nhãn và đánh dấu lựa chọn là khuyến nghị. Nhận cả chữ hoa lẫn chữ thường. Mỗi câu hỏi chỉ đánh dấu lựa chọn đầu tiên có đuôi này. Thêm một trường tuỳ chọn cho lựa chọn trong `packages/protocol`, nên phải sửa cả hai phía của hợp đồng (lõi và Studio).
- Studio `QuestionCard.tsx`: lựa chọn được đánh dấu hiện nhãn "Khuyến nghị" và được tô nổi. **Không chọn sẵn**, nút Gửi vẫn chỉ bật khi user đã chọn.
- Cập nhật spec `docs/frontend/chat.md` → Thẻ câu hỏi; thêm test cho lõi và Studio.

**Không làm:**
- Thêm prompt dặn các CLI. Quyết khi làm T-103.5 (nối `item/tool/requestUserInput` của Codex), sau khi xem câu hỏi của Codex có trường khuyến nghị hay không.
- Biến câu hỏi cuối tin nhắn thành nút bấm (việc khác, lớn hơn).
- Lõi tự cấp một công cụ hỏi riêng có trường khuyến nghị (chỉ đáng làm khi đã nối Codex và agy).

## Đọc trước

- `docs/frontend/chat.md` → Thẻ câu hỏi
- `packages/core/src/backends/claude/toolMap.ts` (`AskUserQuestion`), `packages/protocol/src/index.ts` (kiểu câu hỏi, 0.1.22), `apps/studio/src/**/QuestionCard.tsx`
- `docs/frontend/status.md:165`: nút chính của thẻ quyền là Duyệt (lý do không chọn sẵn)
