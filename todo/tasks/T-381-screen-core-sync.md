---
id: T-381
title: Màn hình và lõi không lệch tin nhắn khi CLI treo hoặc mất điện
type: fix
status: todo
area: [core, studio]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-381, T-382 vì cùng sửa một chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28

## Mục tiêu

Màn hình lấy lại đúng tin từ lõi sau khi CLI treo, tải lại cửa sổ hoặc mất điện. Thiết kế một cách khôi phục chung cho cả hai phần.

## Phạm vi

### T-381

Lõi giới hạn thời gian chờ của `session.rewind` và `session.fork`: CLI treo thì màn khoá của Studio (`BusyVeil`) ở lại tới khi thoát app. Quá giờ thì báo lỗi và mở khoá, nhưng việc cắt đến muộn không được làm màn hình và lõi đếm tin lệch nhau; tải lại cửa sổ (Ctrl+R) lúc lõi đang cắt cũng lệch như vậy. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus

### T-382

Mất điện hoặc app bị giết thì màn hình có thể thiếu tin của hơn 16 giây cuối: Chromium hoãn ghi `localStorage` xuống đĩa (đo 2026-12-27), còn lõi giữ đủ trong `chat.jsonl`. Mở lại app thì lấy phần thiếu từ lõi, hoặc ghi xuống đĩa ngay. `cut-off.spec.ts` (test đầu) đỏ trên máy user vì lỗi này, xanh là đạt. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus

**Không làm:** T-383 (tách nhánh chat cũ thì AI mất trí nhớ), nguyên nhân khác.
