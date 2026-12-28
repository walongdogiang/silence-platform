---
id: T-301
title: Kiểm agy thật khi có lại hạn mức, và luật tìm chữ của agy
type: fix
status: todo
area: [core, docs]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-301, T-346, T-356 vì cùng chờ agy có lại hạn mức; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28

## Mục tiêu

Khi agy có lại hạn mức (khoảng 2027-01-01), chạy thật một lượt cho mọi thứ đang chờ agy rồi sửa chỗ hỏng.

## Phạm vi

Thứ tự: **T-356 trước** (bảo mật), rồi hai lượt kiểm. T-356 sửa luật bảo mật và `docs/security/` nên nêu rõ ở cổng duyệt.

### T-356

Bảo mật: đo xem công cụ tìm chữ của agy bỏ qua file nào rồi áp luật T-354 cho đúng. Giờ lõi chấm nó như `Grep` của Claude (bỏ file git bỏ qua), mà có dấu hiệu agy đọc cả file đó: `.env` trong `.gitignore` có thể bị đọc mà không hỏi (`backends/agy/toolMap.ts`, `risk/secretTrees.ts::grepTree`). Kèm ghi `Grep` và lệnh chuyển thư mục vào `docs/security/risk-catalog.md`. Cần agy còn hạn mức (khoảng 2027-01-01, như T-346). Phát sinh T-354, user chọn 2026-12-26 · model: opus

### T-301

Chạy thật nốt 3 ca agy của T-274 khi agy có quota (ghi lại cả file, file bị xoá, file vừa được tạo trong lúc thẻ chờ): trong `packages/core`, đặt `SILENCE_LIVE_CHANGED=agy` rồi `pnpm exec vitest run src/sessions/changedWhileAsking.live.test.ts`; hỏng thì sửa. Phần chặn ở lõi đã có test. Phát sinh T-274 · model: sonnet

### T-346

Kiểm số context và nút nén phiên (T-344) của agy thật qua 5ilence khi agy có lại hạn mức (khoảng 2027-01-01): `SILENCE_LIVE_CONTEXT=agy pnpm exec vitest run context.live` trong `packages/core`. Tiêu chí còn thiếu của T-343, user chọn merge trước 2026-12-26

### T-390

Nút trả lời nhanh với agy thật: `SILENCE_LIVE_REPLIES=agy pnpm exec vitest run replies.live` trong `packages/core`, chạy 3–5 lượt. agy hay quên như Codex thì nhắc mỗi tin (`REPLIES_NOTE`).
