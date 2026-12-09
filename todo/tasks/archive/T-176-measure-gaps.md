---
id: T-176
title: Đo rồi mới làm (cache prompt, bấm Dừng, câu trả lời dở)
type: research
status: done
phase: verify
area: [core]
size: S
model: sonnet
branch: chore/T-176-measure-gaps
created: 2026-12-10
updated: 2026-12-10
---

## Ý bạn

- 👤 **Muốn:** đo trước, chỉ làm khi số liệu cho thấy có chỗ đau (ý tưởng từ ShanFlow, 2026-12-09).
- 👤 **Chọn:** làm T-176 trước, đề xuất tự rà bằng phản biện rồi tự làm, tự merge (chat T-176, 2026-12-10).

## Kết luận

1. **Mất cache prompt: không đáng làm cảnh báo.** Đo trên 132 chat Claude dài (≥ 50 lượt, 17 295 lượt, `~/.claude/projects` của repo này): tỉ lệ đọc từ cache 96,5–99,5 % ở mọi chat. Lượt mất cache giữa chừng liên tục (không nghỉ): 55 / 17 295 (0,3 %). Mất do nghỉ quá 5 phút (cache hết hạn): 93 (0,5 %). Hạn chế: số đo từ Claude Code, cùng engine với Agent SDK nhưng không phải chat chạy trong Studio.
2. **Bấm Dừng khi AI chưa nhận tin: tin không được trả về ô soạn.** Lõi làm đúng: không gửi tin cho CLI và lượt sau không bị đánh dấu "đã dừng" (test `manager.test.ts` "stop while the turn is still being prepared"). Tin vẫn nằm trong khung chat; Studio chưa có chức năng trả về ô soạn (`App.tsx` `stop()` chỉ gọi `session.abort`). Chưa có chỗ đau được ghi nhận → không mở việc mới.
3. **Câu trả lời dở khi Dừng: được giữ.** Chạy thật Agent SDK, ngắt sau 5 mẩu chữ: SDK gửi một tin `assistant` chứa phần đã viết (77 ký tự) rồi mới báo lỗi kết thúc, và lõi ghi tin `assistant` vào `chat.jsonl`. Test mới khoá hành vi này. **Chưa kiểm:** lõi chết giữa lúc đang viết (chữ chỉ có ở luồng `text.delta`, không vào `chat.jsonl`); phần này do khâu nhặt lại từ lịch sử CLI (T-103.12) lo, chưa thử trên chat thật.

## Đã làm

- Test `packages/core/src/sessions/manager.test.ts`: "Stop in the middle of an answer…".
- Số đo cache là script tạm (không commit).

## Tiêu chí xong

- [x] Ba câu hỏi có kết luận kèm dữ kiện (trên)
- [x] Test khoá hành vi câu trả lời dở — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/manager.test.ts` → 38 pass; typecheck lõi sạch
