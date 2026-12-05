---
id: T-118
title: File JSONL của lõi hỏng vĩnh viễn sau một dòng ghi dở (cúp điện, app bị tắt)
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
model-build:
depends: []
branch: fix/T-118-jsonl-torn-tail
pr: 175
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

## Thiết kế

- Sửa đuôi file một lần cho mỗi file trong mỗi tiến trình, ngay trong hàng đợi ghi của `appendJsonl` (trước `appendFile`).
- Chỉ xét dòng không rỗng cuối cùng (cùng cách chia dòng với `readJsonl`):
  - không phải JSON → cắt từ đầu dòng đó;
  - JSON hợp lệ nhưng thiếu `
` cuối (ghi đứt ngay trước ký tự xuống dòng) → giữ bản ghi, thêm `
`; không thì lần ghi sau cũng dính dòng;
  - còn lại → không ghi gì.
- Cắt theo byte (`Buffer`), ghi file tạm rồi `rename`: các dòng trước giữ nguyên từng byte.
- Sửa lỗi thì `append` báo lỗi, không nối vào dòng cụt. `appendFile` lỗi (vd đầy đĩa) → bỏ dấu "đã kiểm" để lần sau kiểm lại.
- Chi phí: đọc cả file một lần cho mỗi file mỗi tiến trình.

## Kế hoạch

- [x] 1. `packages/core/src/store/jsonl.test.ts` (mới): test tái hiện (dòng cụt; đuôi rác; dòng hợp lệ thiếu `
`), chạy thấy đỏ.
- [x] 2. `packages/core/src/store/jsonl.ts` → hàm `repairTail` + `Set` file đã kiểm, gọi trong `appendJsonl`; test xanh.
- [x] 3. Test thêm: file lành không đổi byte nào; file chỉ có một dòng cụt; test và typecheck lõi.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — dòng cụt rồi 2 lần ghi đọc lại đủ bản ghi mới; đuôi rác rồi 2 lần ghi cũng vậy — kiểm: `npm test --workspace @silence/core` → trước khi sửa: 6/8 đỏ; sau khi sửa: 8/8 xanh
- [x] Dòng cuối là JSON hợp lệ nhưng thiếu xuống dòng: ghi tiếp không mất bản ghi nào; file lành giữ nguyên byte — kiểm: `npm test --workspace @silence/core` → xanh (2 case trong `jsonl.test.ts`). Cả bộ: lần chạy đầy đủ 324 pass, 10 fail (quá 5 giây ở test chạy git/CLI giả), 6 skip; chạy lại 6 file đó với `--testTimeout=60000 --no-file-parallelism` → 69/69 pass
- [x] Typecheck lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` → exit 0

## Phát sinh

- Test lõi chạy git hay quá hạn 5 giây khi chạy cả bộ trên máy này (10/340); chạy riêng với hạn 60 giây thì xanh.
- `docs/codemap.md` dòng `store/jsonl.ts` chưa nhắc việc sửa đuôi file (`repairTail`): không sửa để tránh xung đột với việc chạy song song.
