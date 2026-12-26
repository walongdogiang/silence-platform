---
id: T-327
title: Thiết kế lại app điện thoại để làm việc từ xa gần như ở máy
type: feature
status: done
area: [core, studio, docs]
size: L
model: opus
effort: high
depends: []
created: 2026-12-25
updated: 2026-12-26
---

## Ý bạn

- 👤 **Yêu cầu:** thiết kế lại giao diện điện thoại: dễ dùng, gọn, thứ hay dùng ở trước, nhìn icon và màu là hiểu; hai giao diện sáng, tối; hai ngôn ngữ Anh, Việt; "dùng điện thoại cũng có thể làm việc được như khi làm việc ở máy tính bằng app".
- 👤 **Muốn:** tối giản, không màu thừa, thẻ và nút không kéo hết chiều ngang, code ẩn cho tới khi cần; "từ khi có AI, người dùng rất ít khi review lại thay đổi code".
- 🤖 **Đề xuất:** trang chính không menu, một việc cần bạn một lúc, danh sách chat phẳng; quyền mức Vừa (hoàn tác được thì một chạm, còn lại cần PIN); đổi ở T-327.4: không PIN.
- 👤 **Chọn:** chốt bản mẫu và kế hoạch, "trước mắt cứ vậy đi, khi tôi sử dụng thấy cần sửa gì thì nhắn tiếp".
- Nguồn: chat «Task UX/UI mobile trong todo» (`local_2e222b06-3a7f-4eac-87ac-7908b6f44646`) · 2026-12-25

## Mục tiêu

Từ điện thoại biết ngay chat nào cần mình, duyệt hoặc trả lời, giao việc mới, xem kết quả, mà không phải mở máy tính.

## Phạm vi

**Làm:** 7 việc con dưới đây, theo bản mẫu [5ilence trên điện thoại](https://claude.ai/artifact/5CihuJxg6jnjkZ8n7pSKMr) (riêng tư của user).
**Không làm:** Bypass từ điện thoại, gõ thẳng vào terminal, đổi quyền hay PIN từ điện thoại; đọc file bất kỳ (T-188), tìm trong nội dung chat, hạn mức AI (lõi không giữ số này; agy không báo).

## Thiết kế chung

- **Trang chính:** đầu trang là một thẻ "Cần bạn" (có `1/2` để sang việc kế), dưới là một danh sách chat, ô giao việc và nút tìm ở đáy. Không menu, không tab: danh sách chat chính là trang chính (Antigravity cũng vậy).
- **Dòng chat:** chấm bên trái, tên, một câu ngắn, icon PR bên phải.
  - Chấm: vàng = chờ bạn · xám nhấp nháy = đang chạy · xanh lá = xong, chưa xem · đỏ = lỗi · vòng xám rỗng = đang dừng · không chấm = đã xem.
  - PR: xanh lá = đang mở · tím = đã gộp · xám nét đứt = nháp · đỏ có `×` = đã đóng; kèm số khi có nhiều PR.
- **Icon trong thẻ:** tròn vàng `!` = chờ duyệt, bong bóng vàng `?` = AI hỏi, tam giác vàng = nên xem, thùng rác đỏ = xoá hẳn. Nút bấm là icon nét mảnh, trắng/đen theo nền; riêng Dừng đỏ, Ảnh xanh dương, Mở PR xanh lá, Xem thay đổi và Cần PIN cam.
- **Màu và nút:** nền xám đậm, viền mỏng, nút chính trắng (nền sáng: đen), nút phụ xám. **Nút khuyến nghị luôn ở đầu, bên trái.** Vùng chạm tối thiểu 44px.
- **Chat:** không hiện từng lệnh AI chạy; một dòng tiến độ, vài câu kết quả, một dòng `Đã sửa 3 file +18 −4` mở tại chỗ. Code dài hiện đoạn đầu và nút Toàn màn hình, không có thanh cuộn riêng.
- **Quyền:** duyệt bằng một chạm, không PIN (👤 2026-12-25, T-327.4); thứ điện thoại không hiện trọn được và chặn cứng thì chỉ duyệt ở máy. Không có "luôn cho phép" từ điện thoại. Mức lấy từ thẻ đang chờ trong lõi, không lấy từ điện thoại.
- **Bẫy đã tìm ra khi phản biện** (đọc trước khi làm con tương ứng):
  - Chat do điện thoại tạo: Studio bỏ sự kiện của chat không có trong danh sách của nó (`renderer/App.tsx`), nên lõi phải báo và Studio phải thêm chat đó.
  - Mở lại chat mà không nêu chế độ thì thành Auto (`normalizeMode`): phải nhớ chế độ quyền và work mode; không biết thì Manual.
  - `toAnswer` nhận cả `allow_always` và dạng cũ `remember`: nhánh từ xa tự dựng `allow_once` / `deny`.
  - Thông báo đẩy chỉ có một chỗ chờ và luôn mở `#jobs`: chat cần loại thông báo riêng.

## Việc con

- [x] T-327.1 Lõi cho điện thoại biết chat nào cần bạn, đang chạy, xong hay lỗi, PR tới đâu; che bí mật trong chat đang chạy · [chi tiết](T-327.1-chat-state.md)
- [x] T-327.2 Giao diện mới: trang chính, khung chat, kết quả, cài đặt, sáng và tối, máy tính ngoại tuyến (gộp T-310) · [chi tiết](T-327.2-phone-ui.md)
- [x] T-327.3 Tiếng Việt và tiếng Anh cho app điện thoại (PR 529; chưa thử trên iPhone thật)
- [x] T-327.4 Duyệt lệnh của chat thường từ điện thoại, thông báo khi chat chờ bạn (gộp T-016) · [chi tiết](T-327.4-phone-approve.md)
- [x] T-327.8 Mã ghép chỉ sống 10 phút: điện thoại đổi mã lấy khoá riêng, lõi chỉ lưu hash của khoá; một điện thoại một lúc (PR 523; chưa thử trên iPhone thật)
- [x] T-327.5 Tạo chat mới và mở lại chat cũ từ điện thoại, Studio cũng thấy; ô ở đáy trang chính thành ô tạo chat (PR 535; chưa thử trên iPhone thật)
- [x] T-327.6 Nút +: gửi ảnh, lệnh nhanh; nhắn khi lượt đang chạy (lõi xếp hàng tin); dừng tất cả (PR 543; chưa thử trên iPhone thật, chưa thử dừng một việc vắng mặt thật)
- [x] T-327.7 Xem thay đổi của chat thường, duyệt thẻ sửa file, dòng "Nên xem" do máy tự dò, các bước AI đang làm (`3/5`, lấy từ `update_steps` của T-348; chưa thử trên iPhone thật)

## Tiêu chí xong

- [ ] (user) Một ngày làm việc từ iPhone: biết việc cần mình, duyệt, trả lời, giao việc mới, xem kết quả, không phải mở máy tính vì thiếu chức năng.

## Nhật ký

- 2026-12-25 · Quyết định: bỏ menu trượt và thanh tab, vì menu lặp lại danh sách đã có ở trang chính.
