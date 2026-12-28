---
id: T-387
title: Cho thấy cache của chat và báo trước việc làm mất cache
type: feature
status: todo
area: [core, studio]
size: M
model: opus
effort: high
model-build: opus
effort-build: medium
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Muốn:** mỗi chat cho thấy cache còn sống hay đã hết hạn, và app báo khi nào nên làm gì để đỡ tốn token.
- 🤖 **Đề xuất:** không tự nén chat; không nhắc nén khi cache còn sống (Claude đã tự nén); lời nhắc nằm trên ô nhập vì cột phải nhường chỗ khi mở khung công cụ.
- 👤 **Yêu cầu:** "những việc làm mất cache thì phải thông báo", giống hộp "Chuyển mô hình?" của app Claude, "có thể cải thiện tốt hơn".
- 🤖 **Cảnh báo:** lợi ích chỉ có khi user chat hằng ngày trong 5ilence; số đo dưới đây lấy từ app Claude.
- Nguồn: chat «Prompt caching Claude, Codex, Agy» (`4094139b`) · 2026-12-28

## Mục tiêu

User biết trước khi một thao tác khiến AI phải đọc lại cả chat, và biết chat đang mở còn cache hay không. Việc hiện và nhắc không gọi model, nên không tốn token.

## Phạm vi

**Làm:**
- Chỉ số của chat: Claude hiện thời gian còn lại của cache; Codex, agy hiện phần của lần gọi gần nhất được đọc từ cache (không đếm ngược).
- Báo trước, chỉ khi chat dài và cache còn sống: đổi model, đổi tài khoản, bật/tắt máy chủ MCP nếu đo thấy có mất cache. Lời báo nói số token phải đọc lại, và có "không hỏi lại".
- Nhắc khi quay lại chat dài đã hết cache, kèm nút Summarize có sẵn (hỏi trước khi làm). Ngưỡng dự kiến 150 nghìn token.
- Lời nhắc có cả trên app điện thoại.

**Không làm:** tự nén; giữ ấm cache bằng tin tự gửi; đổi thời hạn cache của agent con; bố cục cột phải (T-388).

## Bối cảnh

Đo trên ~35 000 lần gọi của chat Claude trong repo này, 21 ngày tới 2026-12-28 (script tạm, không commit):

- Nghỉ 5–60 phút: 0/1 470 lần mất cache. Nghỉ quá 1 giờ: 184/220 lần mất, khoảng 9% chi phí đầu vào theo giá API; 179 lần do chính user nhắn lại.
- Đổi model: gần như lần nào cũng mất, khoảng 117 nghìn token mỗi lần, khoảng 4% chi phí. Đổi về model cũ trong 55 phút vẫn phải đọc lại phần lớn chat (39/43 lần). Đổi effort: 0/276 lần mất.
- Tóm tắt khi quay lại chat nguội: ước tính giảm tối đa 8–10% chi phí đầu vào, nếu lần nào có lợi cũng làm.
- Mở lại phiên Claude ở tiến trình mới giữ cache (chạy thử). Codex có lần còn cache sau 38 phút, có lần mất sau 20 phút, nên không đếm ngược được.
- Nén khi cache đã hết hạn gần như không lợi: AI vẫn phải đọc lại cả chat. Summarize đọc `chat.jsonl` nên rẻ hơn.
- Cache không dùng chung giữa các tổ chức ([tài liệu API](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)), nên đổi tài khoản được coi là mất cache (suy ra, chưa đo).
- T-176 từng kết luận không cần cảnh báo mất cache vì đếm theo số lượt (0,8%); điều mới là tính theo chi phí thì lớn hơn nhiều.

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `onResult`: usage là tổng cả lượt, có thể gồm agent con. Thời hạn thật (5 phút hay 1 giờ) nằm ở `usage.cache_creation` của từng tin `assistant` thuộc chat chính.
- `packages/core/src/backends/claude/index.ts` → `setModel`, `syncMcp`; `sessions/manager.ts` → `summarizeTurns`.
- `docs/frontend/composer.md` → Context, Nén phiên; `components/ContextPanel.tsx`.
- Hành vi hộp "Chuyển mô hình?" của app Claude chưa tra: `/search-claude switch model prompt cache warning`.

## Câu hỏi mở

- [ ] Tóm tắt làm AI quên bao nhiêu: thử trên 3 chat cũ, hỏi lại 5 chi tiết mỗi chat, trước khi viết code.
- [ ] Bật/tắt máy chủ MCP giữa chat có làm mất cache trong 5ilence không.
- [ ] agy: đo khi có lại hạn mức (T-301).
