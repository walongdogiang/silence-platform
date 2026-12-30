---
id: T-415
title: Hết hạn mức thì chat tự chạy tiếp bằng tài khoản hoặc AI dự phòng
type: feature
status: todo
phase:
area: [core, studio]
size: M
model:
effort: high
depends: [T-413]
branch:
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 🤖 **Báo:** hết hạn mức thì user phải tự bấm đổi tài khoản hoặc AI rồi gửi lại; điện thoại không đổi được.
- 🤖 **Cảnh báo:** đổi quyết định cũ "không tự đổi tài khoản hay AI" (T-103.7, ADR 0007 Decision 8: chỉ khi user đã cho phép trong bảng phân vai); đổi sang hãng khác là gửi nội dung chat cho hãng đó.
- 👤 **Chọn:** thêm vào danh sách, làm sau bảng phân vai (T-413) · 2026-12-31
- Nguồn: phiên `4e076fbc` · 2026-12-31

## Mục tiêu

User đặt sẵn thứ tự dự phòng, ví dụ Claude A → Claude B → Codex. Chat hết hạn mức thì tự làm tiếp theo thứ tự đó, cả khi user vắng mặt hay đang dùng điện thoại. Mức Rủi ro: đụng tài khoản và nhiều chat cùng lúc.

## Phạm vi

**Làm (sơ bộ):** thứ tự dự phòng trong Settings → AI roles, mặc định trống = như hiện nay; lõi tự đổi và chạy tiếp; chat ghi rõ đã đổi sang đâu, vì sao.
**Không làm:** việc vắng mặt trong sandbox (đăng nhập riêng, T-408).

## Câu hỏi mở

- [ ] Tài khoản dùng chung cho mọi chat của một AI: chat khác đang chạy thì chờ, hay sang AI kế tiếp?
- [ ] Chạy tiếp việc đang dở mà không lặp lại lệnh đã chạy: dùng lại lời dặn của chat bị ngắt (T-359)?
