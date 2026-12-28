---
id: T-396
title: Thẻ các bước rõ hơn, và AI chia bước tốt hơn
type: feature
status: in-progress
phase: build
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

1. [ ] Đo với AI thật; sửa `STEPS_HINT`, thêm lời nhắc nếu cần; đo lại.
2. [x] Lõi, protocol, điện thoại: `intro`, thời gian, số bước trên `tool_start`. Kiểm: `steps.test.ts`, `sessions/steps.test.ts`, `phone` test.
3. [ ] Studio và điện thoại: thẻ mới. Kiểm: `StepsCard.test.tsx`, `steps.spec.ts`, ảnh mọi trạng thái.
4. [ ] Docs (`status.md`, `phone.md`, `protocol.md`, `codemap.md`), soát code, PR.

## Tiêu chí xong

- [ ] Claude và Codex tự lập danh sách cho việc từ ba bước, không lập cho câu hỏi — kiểm: `steps.live` trước và sau
- [ ] Thời gian đúng khi danh sách đổi, nhảy bước, lùi bước, chờ user — kiểm: `steps.test.ts`
- [ ] Chi tiết bước ghép đúng lệnh với kết quả, lệnh hỏng hiện là hỏng — kiểm: vitest Studio
- [ ] Thẻ đúng mọi trạng thái của bản mẫu — kiểm: `steps.spec.ts`, ảnh chụp
- [ ] Toàn bộ test xanh (CI)
- [ ] (user) Dùng thử với việc thật

## Phát sinh

- Thẻ duyệt plan vẽ thanh tiến độ cố định 8% (`ChatPane.tsx`), không phải số thật.

## Nhật ký

### 2026-12-28 21:55 · bước 1–3 · Opus · bàn giao (hết hạn mức, tài khoản khác làm tiếp)

- User đã duyệt cả ba việc T-397, T-394, T-396 cùng bản mẫu: tự merge khi CI xanh, kể cả phần `docs/security/` của T-394. T-397 đã merge (PR 645), CI của `main` xanh.
- **T-394 (PR 646) chưa merge.** AI soát lần 1 thấy 2 lỗi nặng, 2 lỗi nhỏ; đã sửa và push `29418115`. Lệnh chờ merge đã dừng. Sau khi xử lý lần soát 2, làm tiếp: ở worktree `T-394`, `node scripts/pr-merge.mjs 646 --wait --user-approved --session <id>`. Hai mục "cần user" của lần 1 (lệnh quen chạy ngay; lệnh lạ hỏi lần đầu rồi nhớ theo dự án) user đã duyệt ở cổng. Mục mới thì phải hỏi. Sau lần sửa đó chưa chạy lại e2e `command-card.spec.ts`; test `src/terminal` và thẻ lệnh thì xanh.
- **Kết quả soát lần 2 của PR 646 (đã có, exit 3), chưa xử lý:** 1 lỗi nặng, 3 lỗi nhỏ; xem đủ bằng `node scripts/pr-review.mjs show 646`.
  - Nặng (`git fetch --upload-pack <chương trình>` chạy ngay): **báo nhầm**, đã thử biểu thức `getsCode` với đúng lệnh đó → `false`, tức vẫn hỏi. Thêm ca này vào `runs.test.ts`, rồi trả lời bằng `node scripts/pr-review.mjs reply 646 --file <f>`.
  - Nhỏ, theo đọc code thì có thật, nên sửa: (1) `runs.ts` lệnh có `2>` mà cmdlet sau hỏng vẫn báo xong; (2) lõi khởi động lại thì "Ask the AI to fix it" bấm không có gì xảy ra; (3) `git submodule foreach` nên hỏi mỗi lần, không nhớ.
  - Mục "cần user" thứ nhất trùng điều user đã duyệt ở cổng; mục thứ hai là lỗi báo nhầm ở trên.
- Nhánh T-396 chứa sẵn commit của T-394 (tới `1c029996`, chưa có bản sửa `29418115`): đợi 646 merge rồi `git merge origin/main` trước khi mở PR.
- Đã code: lõi (`steps/track.ts`, `intro`, `work` trong sự kiện `steps`, protocol 0.1.65), thẻ mới ở Studio (`StepsCard.tsx`, `StepMark.tsx`), điện thoại (`remote/Steps.tsx`), lời dặn chia bước mới. Typecheck lõi và Studio sạch; test liên quan: Studio 161, lõi 129 đạt.
- Đo "tự lập danh sách" (`steps/use.live.test.ts`, việc nhiều bước): lời dặn cũ Claude 4/4, Codex 3/4; lời dặn mới Claude 4/4, Codex 2/4. Việc nhỏ và câu hỏi: không AI nào lập thừa. Đã thêm `STEPS_NOTE` nhắc Codex theo từng tin, **chưa có số đo sau khi thêm** (chạy `SILENCE_LIVE_STEP_USE=codex SILENCE_LIVE_TIMES=4 … use.live`; kết quả ở `%TEMP%/step-use-codex.txt`).
- Chưa làm: dòng chú thích "5 of 8 jobs" ở `STEPS_NOTE` sửa theo số đo cuối; e2e `steps.spec.ts` (đã đổi chữ `5 steps done`, chưa chạy; nên thêm `intro` và `work` vào sự kiện test gửi) và soát ảnh sáng, tối, hẹp, điện thoại; docs (`status.md`, `phone.md`, `protocol.md`, `codemap.md` có `StepMark.tsx`, `track.ts`); `steps.live`; đóng việc, PR, merge.
- Ảnh bản mẫu đã duyệt: `D:/vuhieu/5ilence-worktrees/T-396-handoff/` (artifact có thể không mở được từ tài khoản khác); xoá thư mục này khi xong. Bản mẫu chỉ dùng để so hình, không commit.
- Bước kế: xử lý lần soát 2 của PR 646 và cho merge, rồi đo lại Codex.
