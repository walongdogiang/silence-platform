---
id: T-388
title: Cột phải của chat hiện gì và bố cục ra sao
type: feature
status: todo
area: [studio]
size: M
model: opus
effort: high
model-build: opus
effort-build: medium
depends: [T-372]
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Muốn:** cột phải hiện thông tin của chat đang mở, để "vừa làm việc với AI vừa theo dõi được", thân thiện khi dùng Studio hằng ngày.
- 👤 **Yêu cầu:** tham khảo app Claude: cột hiện sẵn, chỉ mất khi user ẩn hoặc mở khung công cụ (vd terminal).
- 👤 **Chọn:** đưa thông tin gì vào và bố cục ra sao cho dễ nhìn, không rối thì làm ở việc riêng này, sau.
- Nguồn: chat «Prompt caching Claude, Codex, Agy» (`4094139b`) · 2026-12-28

## Mục tiêu

Nhìn cột phải là biết chat đang thế nào mà không bị ngộp: chọn lại thông tin nào đáng có mặt, thứ tự, và cái nào chỉ hiện khi có chuyện.

## Phạm vi

**Làm:** bản mẫu cho user duyệt trước khi code; xét thêm mục Context và cache (số từ T-387); mọi trạng thái (chat mới, đang chạy, nhiều PR, cột hẹp).
**Không làm:** lời nhắc mất cache (T-387); app điện thoại.

## Bối cảnh

- Cột này đã có (T-351, T-372.1), hiện sẵn khi chat có tin nhắn và nhường chỗ cho khung công cụ: `docs/frontend/layout.md` → Cột chi tiết chat, `docs/frontend/status.md` → Khối của chat đang mở. Đang có: Changes, Background tasks, Outputs, Environment, Connectors.
- User đã bỏ Instructions, Memory và công tắc Remote control khỏi cột này (2026-12-27, T-351.2); app Claude có cả ba. Muốn thêm lại thì hỏi.

## Câu hỏi mở

- [ ] Khi khung công cụ mở, có giữ lại một dòng tóm tắt của cột này không.
