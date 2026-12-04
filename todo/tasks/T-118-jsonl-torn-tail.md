---
id: T-118
title: File JSONL của lõi hỏng vĩnh viễn sau một dòng ghi dở (cúp điện, app bị tắt)
type: fix
status: todo
phase:
area: [core]
size: S
model: sonnet
model-build:
depends: []
branch:
pr:
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 👤 **Hỏi:** cúp điện hay app tắt đột ngột thì trạng thái lượt được cập nhật thế nào, ai cập nhật.
- 🤖 **Cảnh báo:** `appendJsonl` nối dòng mới vào sau một dòng ghi dở mà không kiểm; sau hai lần ghi, `readJsonl` báo lỗi và file không đọc được nữa.
- 🤖 **Đề xuất:** việc `fix` riêng (không gộp T-103.12, vì lỗi ở hàm ghi chung, có cả audit); cắt dòng cuối hỏng trước lần ghi đầu, không chỉ chèn xuống dòng.
- 👤 **Chọn:** hai mục riêng — việc fix này ở Next, thêm tiêu chí vào T-103.12.
- Nguồn: phiên `f9357224` · 2026-12-05

## Mục tiêu

Cúp điện hay tiến trình bị giết giữa lúc ghi không làm hỏng vĩnh viễn file JSONL nào của lõi: mất tối đa bản ghi đang ghi dở, các lần ghi sau vẫn đọc lại được.

## Phạm vi

**Làm:** `packages/core/src/store/jsonl.ts` — trước lần ghi đầu vào một file (mỗi tiến trình), dòng cuối không phải JSON hợp lệ (dòng cụt hoặc đuôi rác) thì cắt bỏ bằng ghi đè an toàn (tạm + đổi tên, như `rewriteJsonl`). Áp cho mọi kho dùng `appendJsonl`: `chat.jsonl` (`chatLog.ts`), `events.jsonl` (`eventLog.ts`), audit (`audit.ts`), duyệt cấu hình repo (`repoConfig/review.ts`), duyệt lệnh kiểm (`verify/verify.ts`).
**Không làm:** cho `readJsonl` bỏ qua dòng hỏng ở giữa file (giấu hỏng dữ liệu, audit mất tin cậy); `fsync`; điền bù lượt thiếu `turn_end` (T-103.12).

## Đọc trước

- `packages/core/src/store/jsonl.ts` → `appendJsonl`, `readJsonl` (dòng cuối hỏng bị bỏ khi đọc, dòng hỏng ở giữa thì throw), `rewriteJsonl`.

## Tái hiện

Đã chạy bằng script chép đúng logic `appendJsonl`/`readJsonl` (2026-12-05), chưa bằng test trong repo:

1. File `{"seq":1}\n{"seq":2,"ty` (dòng 2 cụt, không có `\n`) → đọc được 1 bản ghi (đúng).
2. Ghi `{seq:3}` → dính vào dòng cụt; đọc vẫn 1 bản ghi: **seq 3 mất**.
3. Ghi `{seq:4}` → đọc **throw** `line 2 is not valid JSON`: file không đọc được nữa.

Mong đợi: sau bước 3 đọc được seq 1, 3, 4. Đuôi rác (byte vô nghĩa sau mất điện) cũng phải qua được (suy đoán về NTFS, chưa kiểm).

## Tiêu chí xong

- [ ] Test tái hiện lỗi: đỏ trước, xanh sau — dòng cụt rồi 2 lần ghi đọc lại đủ bản ghi mới; đuôi rác rồi 2 lần ghi cũng vậy — kiểm: `npm test --workspace @silence/core`
- [ ] Typecheck lõi xanh — kiểm: `npm run typecheck --workspace @silence/core`
