---
id: T-328
title: Khung bản mẫu trong Studio, xem nhiều màn cạnh nhau và chỉ vào chỗ cần sửa
type: feature
status: todo
area: [studio, core]
size: L
model: opus
effort: medium
depends: []
created: 2026-12-25
updated: 2027-01-01
---

## Ý bạn

- 👤 **Hỏi:** "tôi thấy chức năng claude như hình 1 khá hay, 5ilence có chức năng như này chưa, nếu chưa thêm vào 1 task để làm" (hình: khung Artifact của app Claude mở bên cạnh chat, một bảng lớn có nhiều màn, mỗi màn có nút chạy thử, tải về, toàn màn hình, và nút "Hỏi Claude").
- 🤖 **Trả lời:** chưa có. Tab Xem trước chỉ mở trang localhost, từng trang một; T-175 (chọn phần tử trên trang để chỉ cho agent) và T-164 (bình luận lên kết quả của agent) mới là ý định.
- 👤 **Muốn thêm (2026-12-27):** thấy khung này của Claude "khá hay và tiện lợi" (ảnh: chuyển giữa Bản 1 và Bản 2, danh sách màn để chạy thử, ẩn hiện bình luận, chỉnh cỡ và màu ngay trên khung). Nguồn: chat «Bố cục giao diện người dùng».
- 👤 **Chọn:** lập kế hoạch bằng Opus · medium, không high · 2027-01-01
- Nguồn: chat «Task UX/UI mobile trong todo» (`local_2e222b06-3a7f-4eac-87ac-7908b6f44646`) · 2026-12-25

## Mục tiêu

Khi bàn giao diện, AI đưa bản mẫu bấm thử được ngay cạnh chat và user chỉ thẳng vào chỗ cần sửa, thay vì tả bằng chữ hay chụp màn hình gửi lại. Chạy trên máy, dùng được với cả Claude, Codex và agy.

## Phạm vi

**Làm (sơ bộ):**
- Tab trong khung bên phải, mở bản mẫu AI vừa làm (file HTML trong thư mục của chat).
- Bảng nhiều màn: kéo, phóng to thu nhỏ, mỗi màn có chạy thử, toàn màn hình, tải ảnh.
- Chọn một màn hay một phần tử rồi bình luận; bình luận vào ô chat kèm vị trí và ảnh chụp.
- Tự tải lại khi AI sửa file.
- Nhiều bản trong một bảng để so sánh; danh sách màn chạy thử được; ẩn hiện bình luận.
- User tự chỉnh màu, cỡ, chữ của một phần tử; AI nhận đúng chỗ đã chỉnh, không ghi đè.
- Là một tab trong khung công cụ của T-372.4 (chờ con đó xong).

**Không làm:** chia sẻ link ra ngoài (cần máy chủ), vẽ tay từng hình như công cụ thiết kế.

## Bối cảnh

- [`docs/adapters/desktop-parity.md`](../../docs/adapters/desktop-parity.md) dòng Artifact: "Trang HTML cục bộ mở trong Xem trước", chưa làm. Phần chọn phần tử dùng chung với T-175 (đã gộp vào đây).
- Bản mẫu do AI viết là nội dung không tin cậy: chạy trong khung cách ly, không mạng, không với tới `window.silence`.

## Phần gộp từ T-175: xem trang AI đang lái, chọn phần tử

User chọn gộp 2026-12-28. Phần chọn phần tử dùng chung với khung bản mẫu; khi bắt đầu thì là một việc con riêng.

Tab Browser cho user xem trang agent đang lái và giành lái, chọn một phần tử trên trang để chỉ cho agent ("sửa nút này"); giữ tường chỉ localhost của T-152 (ý tưởng từ ShanFlow, 2026-12-09)
