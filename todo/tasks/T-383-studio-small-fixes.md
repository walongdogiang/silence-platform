---
id: T-383
title: Ba lỗi nhỏ ở Studio: tách nhánh mất trí nhớ, tên chat đã xoá còn lại, Ctrl+J trong terminal
type: fix
status: todo
area: [studio, core]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "có thể gộp các việc nào lại chung với nhau để làm chung 1 lần"
- 🤖 **Đề xuất:** gộp T-383, T-384, T-373 vì đều nhỏ và cùng phải kiểm trên app thật; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "ghi cả 4 nhóm vào danh sách việc" · 2026-12-28

## Mục tiêu

Sửa ba lỗi nhỏ user gặp ở Studio trong một PR. Mỗi lỗi có test đỏ trước khi sửa.

## Phạm vi

### T-383

Tách nhánh một chat chưa mở lại từ lần chạy trước thì AI bắt đầu với trí nhớ trống, chỉ báo ở Output (`App.tsx` → `forkLiveSession`): mở lại phiên gốc rồi mới tách để AI nhớ; không được thì nói rõ ngay trong chat. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus

### T-384

Xoá chat xong mà app bị giết ngay thì tên chat đã xoá còn nằm trong danh sách: lõi đã xoá, nhưng danh sách Studio lưu (`localStorage`) chưa kịp xuống đĩa. `session.sync` báo thêm các mã trong `known` mà lõi đã xoá, Studio bỏ chúng khỏi danh sách; chat lõi chưa từng có thì giữ. Phát sinh T-381, user chọn 2026-12-28 · model: sonnet

### T-373

Ctrl+J (và phím tắt khác của app ghi `inTerminal`) không chạy khi con trỏ đang trong terminal: đo 2026-12-27 thì Ctrl+J không đóng khung công cụ, xterm có vẻ nuốt phím trước `App.tsx → onKey`. Thêm e2e đỏ trước (`e2e/terminal.spec.ts`). Phát sinh T-372.2, user chọn 2026-12-27 · type fix, size S · model: sonnet
