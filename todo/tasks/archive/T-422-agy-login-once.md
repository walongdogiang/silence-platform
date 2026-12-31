---
id: T-422
title: Thêm tài khoản Antigravity chỉ phải chọn tài khoản một lần, kể cả khi bị đòi xác minh
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model:
effort:
depends: [T-421]
branch: feat/T-422-agy-login-once
created: 2027-01-01
updated: 2027-01-01
---

## Ý bạn

- 👤 **Hỏi:** "bước 1 đã chọn 1113, mà bước 3 lại phải chọn lại 1113, có cách nào bỏ bước 3 không"; "tham khảo shanflow đang nhập agy cli có đơn giản hay rườm rà như 5ilence"
- 👤 **Chọn:** "Làm tới merge: Đổi lệnh đăng nhập, giữ cách cũ làm dự phòng, kiểm rồi tự merge" · 2027-01-01

## Bối cảnh

- `agy login` hỏi Google xem tài khoản có được dùng không trước khi lưu; bị đòi xác minh thì thoát, không lưu gì. Vì vậy T-421 phải đăng nhập lại.
- ShanFlow đăng nhập bằng `agy acp --login`. Thử thật với `hieuvule1113` trong thư mục tạm (agy 1.6.7): lưu được đăng nhập, nhưng **bắt dán mã** (user báo; lúc đầu tôi ghi nhầm là không).
- `authenticate` trong `agy acp`: thử thật với 1113, chọn tài khoản một lần, không dán mã, đăng nhập được lưu và trả lời được ngay.

## Thiết kế

1. Đăng nhập bằng `authenticate` của `agy acp`, lưu ngay, rồi hỏi thử như T-421. Bỏ `agy acp --login`: phải dán mã.
2. Bị đòi xác minh: lấy link từ lời agy nói trong lần hỏi thử (lỗi, câu trả lời, nhật ký). Không có thì chạy `agy login` một lần để lấy link.
3. **Continue** hỏi thử lại, không mở trình duyệt. Huỷ thì tài khoản vẫn được giữ, Settings nói còn phải xác minh.
4. Luật chung: cách mới không cho câu trả lời rõ (agy không có cách này, không ghi đăng nhập, câu lạ, đòi xác minh mà không có link, hay đăng nhập vừa lưu mà bảo chưa đăng nhập) → hỏi `agy login` đúng một lần. User bấm từ chối trong trình duyệt thì thôi.
5. Hai lệnh ghi hai file khác tên: kho nhớ bản nào của file nào, khi đổi tài khoản ghi lại đúng file đó, và chỉ để một file.

## Tiêu chí xong

- [x] Bị đòi xác minh rồi Continue thì không phải chọn lại tài khoản; không có link thì trình duyệt mở thêm đúng một lần — kiểm: `signIn.test.ts` → pass
- [x] agy không có cách mới thì như trước; đổi tài khoản qua lại giữa hai loại file — kiểm: `signIn.test.ts` → pass
- [x] Link không có trong sự kiện hay file — kiểm: `signIn.test.ts` → pass
- [x] Settings đúng các bước — kiểm: e2e `verify-sign-in`, `verify-account`, `accounts` → 4 pass
- [x] Đăng nhập thật bằng code mới, đưa vào dùng, trả lời được — kiểm: `agyLogin.live.test.ts` → pass với 1113, agy 1.6.7
- [ ] Toàn bộ test (CI)

## Nhật ký

### 2027-01-01 · Opus
- Chưa kiểm được: agy thật nói gì trong lần hỏi thử khi tài khoản bị đòi xác minh mà đăng nhập đã lưu (1113 lúc thử đã được Google nhận). Đoán sai thì còn đường dự phòng `agy login`.
- User (2027-01-01): "sửa luôn hai lỗi nhỏ đó rồi merge": agy im lặng hay báo `⚠` bằng câu lạ mà có nói tới xác minh (lỗi, câu trả lời, nhật ký) thì vẫn tới bước Verify.
- User chọn (2027-01-01): "Khoá nút xoá". Không xoá tài khoản khi lần đăng nhập của AI đó đang mở. Đã bỏ cách cho xoá giữa chừng rồi kết thúc lần đăng nhập: ba vòng soát liền vẫn ra kẽ hở giữa lưu, chuyển và xoá.
