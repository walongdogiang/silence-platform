---
id: T-443
title: Ghi góp ý về 5ilence ngay trong app, và kho thông tin về 5ilence để AI trả lời câu hỏi
type: feature
status: todo
phase:
area: [studio, core, docs]
size: M
model:
model-build:
effort:
effort-build:
depends: []
branch:
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Muốn:** đang làm việc trong 5ilence mà thấy tính năng nào chưa ổn thì ghi chú góp ý ngay trong 5ilence.
- 👤 **Muốn:** có một thư mục chứa thông tin, dữ liệu về 5ilence; người dùng hỏi về 5ilence ("tính năng này chạy sao", "có chưa") thì AI vào đó đọc rồi trả lời.
- Nguồn: chat thêm việc này vào todo · 2027-01-02

## Mục tiêu

Góp ý không bị quên vì phải rời app để ghi. Hỏi AI bất kỳ trong 5ilence về chính 5ilence thì được câu trả lời đúng với bản đang chạy, ở dự án nào cũng vậy.

## Phạm vi

**Làm:**
- Chỗ ghi góp ý ngay trong app, xem lại và lấy ra làm việc được.
- Thư mục thông tin 5ilence đi kèm app (tính năng nào có, dùng ra sao, cái nào chưa có), AI của mọi chat đọc được.

**Không làm:** gửi góp ý ra dịch vụ bên ngoài.

**Để pha thiết kế quyết:**
- Góp ý được lưu ở đâu, và có tự thành việc trong `todo/` không.
- Thông tin 5ilence viết tay hay sinh từ `docs/`, và làm sao để không cũ so với app.
- Hai phần làm độc lập được: có thể tách thành hai việc con.
- Đọc trước: `packages/core/src/delegate/delegate.ts` (phần 5ilence nối vào lời dặn AI), `docs/README.md`.
