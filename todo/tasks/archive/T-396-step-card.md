---
id: T-396
title: Thẻ các bước rõ hơn, và AI chia bước tốt hơn
type: feature
status: done
phase: verify
area: [studio, core, docs]
size: M
model: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-396-step-card
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Yêu cầu:** "tham khảo cách claude chia bước và hiển thị chúng rõ ràng, này do AI hay app chia bước, suy nghĩ sâu phần này nhé".
- 🤖 **Trả lời:** AI chia và đặt tên bước; app đưa công cụ, lời dặn và vẽ thẻ. ✓ chỉ là lời AI tự báo, nên app thêm phần tự đo.
- Nguồn: chat này (phiên hook `0200e352`) · 2026-12-28

## Mục tiêu

Nhìn thẻ là biết AI đang làm gì, mất bao lâu, và đã làm gì thật trong từng bước.

## Phạm vi

**Làm:** câu mở đầu, số bước và thời gian, việc đang làm, bấm xem chi tiết từng bước (Studio); luật chia bước; đo AI có dùng công cụ không.
**Không làm:** chi tiết từng bước trên điện thoại; app tự đánh dấu xong khi lượt kết thúc.

## Đọc trước

- Bản mẫu: https://claude.ai/artifact/S7CFUHt84VH1c13wbLC7Vb, màn 3, 4, 5. T-348 (thiết kế gốc).
- `steps/steps.ts`, `sessions/manager.ts::updateSteps`, `sessions/phone.ts`, `renderer/steps.ts`, `StepsCard.tsx`, `App.tsx` (`tool_start`, `tool_end`), `remote/chatState.ts`, `remote/Steps.tsx`.

## Thiết kế

- **Đo trước khi sửa:** việc nhiều bước mà lời nhờ không nhắc tới danh sách, Claude và Codex tự gọi `update_steps` mấy lần. Thấp thì nhắc theo từng tin như `REPLIES_NOTE` (Codex: 2/8 → 18/18).
- `update_steps` thêm `intro` (che bí mật khi ra điện thoại).
- **Thời gian:** lõi ghi từng lần vào bước `{ step, from, to? }`, không phải một mốc cho mỗi bước. Danh sách gửi lại thì nối theo chữ của bước; bước bị nhảy qua thì không ghi giờ; đóng ở `done` và cuối lượt; trừ lúc chờ user.
- **Chi tiết từng bước:** lõi gắn số bước vào từng `tool_start`; lời gọi cùng một tin với `update_steps` tính cho bước mới. Studio giữ `call_id`, `ok` để ghép lệnh với kết quả.
- **Dấu của bước đang dở khi lượt đã dừng:** vòng tròn ba chấm thay vòng rỗng (user hỏi có nên thêm, 2026-12-28); có việc nền đang chạy thì dòng dưới ghi đang chờ gì. Chờ user vẫn là dấu vàng.
- **Bước xong thành chữ mờ** (`--text-muted`) để bước đang làm nổi lên. Bốn dấu tròn (xong, đang chạy, ba chấm, chưa làm) cùng 14px, cùng nét 1,5px, không dùng cỡ lẻ (15px bị nhoè). Vòng nét đứt là SVG riêng thay `CircleDashed`: 8 đoạn dài 33°, khe 12°, đầu tròn, bán kính 6,25 (đo từ ảnh Claude user gửi; bản 24°/21° user bác vì trông như các chấm rời). Điện thoại dùng cùng hình.
- **Luật chia bước:** bước là một kết quả user nhận ra được, không phải thao tác; phải tìm hiểu trước thì đó là bước 1, biết rồi gửi lại danh sách; kiểm và giao là bước riêng; user đổi ý thì gửi danh sách mới.

## Kế hoạch

1. [x] Đo với AI thật; sửa `STEPS_HINT`, thêm lời nhắc nếu cần; đo lại.
2. [x] Lõi, protocol, điện thoại: `intro`, thời gian, số bước trên `tool_start`. Kiểm: `steps.test.ts`, `sessions/steps.test.ts`, `phone` test.
3. [x] Studio và điện thoại: thẻ mới. Kiểm: `StepsCard.test.tsx`, `steps.spec.ts`, ảnh mọi trạng thái.
4. [x] Docs (`status.md`, `phone.md`, `protocol.md`, `codemap.md`), soát code, PR.

## Tiêu chí xong

- [x] Claude và Codex tự lập danh sách cho việc từ ba bước, không lập cho câu hỏi — kiểm: `steps.live` trước và sau → việc nhiều bước: Claude 4/4 (trước 4/4), Codex 7/8 (trước 5/8); câu hỏi và việc nhỏ: 0 lần lập thừa. `steps.live` (Claude, Codex): 2 pass
- [x] Thời gian đúng khi danh sách đổi, nhảy bước, lùi bước, chờ user — kiểm: `steps.test.ts` → `track.test.ts`, `sessions/steps.test.ts` pass; sửa thêm: Studio được báo khi đồng hồ dừng và chạy tiếp vì thẻ duyệt
- [x] Chi tiết bước ghép đúng lệnh với kết quả, lệnh hỏng hiện là hỏng — kiểm: vitest Studio → `StepsCard.test.tsx`, `track.test.ts` pass
- [x] Thẻ đúng mọi trạng thái của bản mẫu — kiểm: `steps.spec.ts`, ảnh chụp → `steps.spec.ts`, `phone-changes.spec.ts` pass; đã xem ảnh sáng, tối, hẹp, điện thoại
- [ ] Toàn bộ test xanh (CI)
- [ ] (user) Dùng thử với việc thật

## Phát sinh

- Thẻ duyệt plan vẽ thanh tiến độ cố định 8% (`ChatPane.tsx`), không phải số thật.

## Nhật ký

### 2026-12-28 · tóm tắt · chuyển giao từ chat khác

- Codex hay quên lời dặn trong system prompt, nên nhắc thêm theo từng tin (`STEPS_NOTE`): 5/8 → 7/8 việc nhiều bước.
- Đồng hồ ở client tính tiếp từ `since`, nên lõi phải gửi lại sự kiện `steps` khi thẻ duyệt mở và đóng; thiếu thì giờ chờ bị cộng vào bước.
- Mũi tên của bước đứng trước giờ, không thì cột giờ lệch.
- Kèm một lỗi nhỏ của T-394 mà lần soát cuối nêu: lệnh bấm chạy đúng lúc chat đang đóng bị quên và chạy tiếp (`terminal/runs.ts`).

### 2026-12-28 · bàn giao (hết hạn mức) · PR #648 chờ merge

- PR 646 (T-394) đã merge, CI của `main` xanh. Code của T-396 đã xong, việc đã đóng trong nhánh.
- AI soát PR 648 lần 1: 6 lỗi, đã sửa. Lần 2: 1 lỗi nặng (lệnh Claude chạy nền bị ghi `passed`), đã sửa và thử với Claude thật; chưa được soát lại.
- Bước kế, ở worktree `T-396`: `node scripts/pr-merge.mjs 648 --wait --session <id>`. Không có file rủi ro cao. Còn lỗi thì sửa, không thì tự merge.
- Sau merge: release T-396, xoá thư mục ảnh mẫu `5ilence-worktrees/T-396-handoff`, nhắc user mục (user) và Phát sinh (thanh 8% của thẻ duyệt plan).
