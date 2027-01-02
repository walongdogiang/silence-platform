---
id: T-438
title: AI trả lời được mọi thông tin tài khoản AI: email, gói, hạn mức
type: feature
status: todo
phase:
area: [core]
size: M
model:
model-build:
effort:
effort-build:
depends: [T-418.3]
branch:
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Hỏi:** Claude desktop trả lời được email, gói, hạn mức của tài khoản đang chạy; "làm sao để 5ilence cũa trả lời được như vậy"
- 🤖 **Đề xuất:** 5ilence giữ thông tin, AI hỏi qua công cụ `current_account` (PR 726); AI không tự đọc `~/.claude.json`, không tạo thêm file ở `~/.5ilence`. AI khác thì che email.
- 👤 **Bác** phần che email: "tôi muốn AI khác được toàn quyền xem mọi thông tin, trừ những thông tin nhạy cảm bảo mật thì chỉ AI của chính nó được xem"
- 👤 **Chọn:** "Xem được, không che email"
- 👤 **Yêu cầu:** hạn mức phải chia theo tài khoản, không theo AI (T-418.3).
- Nguồn: phiên `9f008761` · 2027-01-02

## Mục tiêu

Ở chat dùng AI nào, user hỏi về tài khoản của bất kỳ AI nào trong 5ilence cũng có câu trả lời đúng, vd "tài khoản nào còn nhiều hạn mức nhất?".

## Phạm vi

**Làm:** mở rộng `current_account`.
- **Mọi AI xem được, không hiện thẻ hỏi:** danh sách tài khoản của mọi AI; mỗi tài khoản có tên user đặt, email, gói, hạn mức đã dùng, giờ đặt lại, và chat này đang dùng tài khoản nào. Có ngày tạo, tên tổ chức thì cũng trả.
- **Chỉ AI của chính tài khoản đó xem được:** mã tài khoản, mã tổ chức.
- **Không AI nào nhận:** token, mật khẩu, khoá đăng nhập.
- Hạn mức kèm lúc đo; số cũ hay không có thì nói rõ, không đoán.

**Chốt ở pha design:** đọc gói của từng AI ở đâu (Claude: hồ sơ trong `.claude.json` của đúng thư mục tài khoản; agy: `tier_display_name` trong file đăng nhập; Codex: chưa kiểm); mục nào khác tính là nhạy cảm.
**Không làm:** AI tự đọc file tài khoản; AI đổi tài khoản; màn hình mới.

## Đọc trước

- `packages/core/src/accounts/accountTool.ts`, `accounts/accounts.ts` → `runsAs`, `list`; hạn mức theo tài khoản: [T-418.3](T-418-account-per-chat/T-418.3-limits-per-account.md).
- `docs/security/permissions.md` → `current_account`: đang ghi "không kể tài khoản khác", phải sửa (đường dẫn rủi ro cao, cần user duyệt lúc merge).
- [T-437](T-437-own-logins.md) cũng đổi chỗ đăng nhập: xem việc nào làm trước.
