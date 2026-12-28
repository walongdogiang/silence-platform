---
id: T-386
title: Hai lỗi nhỏ ở lõi: bài kiểm AI không nhận ra hết hạn mức, thông báo tới máy chủ MCP chờ mãi
type: fix
status: todo
area: [core]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "có thể gộp các việc nào lại chung với nhau để làm chung 1 lần"
- 🤖 **Đề xuất:** gộp T-385, T-386 vì cùng phát sinh từ T-367.11 và sửa ít chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "ghi cả 4 nhóm vào danh sách việc" · 2026-12-28

## Mục tiêu

Sửa hai lỗi nhỏ của lõi trong một PR. Mỗi lỗi có test đỏ trước khi sửa.

## Phạm vi

### T-386

Bài kiểm AI hiểu nhầm khi AI hết hạn mức: agy báo hết hạn mức bằng câu trả lời thường, nên `ais/check.ts` ghi `not_tried` thay vì `quota`; kiểm lại đúng lúc đó thì AI đang dùng được mất kết quả cũ. Nhận ra câu báo hết hạn mức (đã có `errorCode` cho lỗi) mà không nhầm câu trả lời thường. Phát sinh T-367.11, user chọn 2026-12-28 · model: opus

### T-385

Gửi thông báo tới máy chủ MCP có thể chờ mãi: trên Node 20, `AbortSignal.any([…, AbortSignal.timeout(ms)])` mất hạn chờ vì bộ đếm bị dọn khỏi bộ nhớ (đo 1/200 còn chạy). Còn ở `packages/core/src/mcp/client.ts` → `notify`; sửa như `ais/check.ts` (`AbortController` + `setTimeout`), kèm luật hoặc test chặn cách viết này. Phát sinh T-367.11, user chọn 2026-12-28 · model: sonnet
