---
id: T-437
title: 5ilence có đăng nhập riêng cho mọi AI, không chạy bằng đăng nhập của terminal nữa
type: feature
status: todo
phase:
area: [core, studio]
size: L
model:
effort:
depends: [T-418.3]
branch:
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Muốn:** "tài khoản trong terminal và 5ilence không ảnh hưởng và đồng bộ nhau, terminal tài khoản A, 5ilence tài khoản B không sao, và 2 cái thay đổi cũng không đổi cái kia"; trong 5ilence vẫn mở được terminal.
- 👤 **Hỏi:** "tại sao 5ilence từ hối trùng terminal, bỏ luật này không"
- 🤖 **Trả lời:** luật đó để khỏi có hai hàng cho cùng một tài khoản khi hàng terminal còn; bỏ hàng terminal thì bỏ luật. Hiện Claude và Codex trên máy user đang chạy bằng đăng nhập của terminal, agy thì không.
- 👤 **Muốn (2026-12-31):** "ở cmd tôi đang nhập claude bằng tài khoản A, thì trong 5ilence tôi muốn sử dụng claude, tôi phải đang nhập tài khoản A,B,C,... chứ 5ilence không mặc định lấy tài khoản có sẵn của cli". Lúc đó agent hứa ghi việc cho cả ba AI, nhưng T-418 chỉ nhận phần Codex.
- 👤 **Chọn:** "chưa có tài khoản nào thì user phải đăng nhập mới được dùng, chứ không tự động dung terminal của máy xài".
- 👤 **Chọn:** tách khỏi PR của T-418.3; làm trước T-418.4, để nút chọn tài khoản không có hàng terminal.
- Nguồn: phiên `c67b4705` · 2026-12-31, phiên `85939749` · 2027-01-02

## Mục tiêu

Terminal và 5ilence mỗi bên giữ tài khoản của mình; đăng nhập, đổi hay đăng xuất ở bên này không đổi gì ở bên kia. Mức Rủi ro: đụng đăng nhập, lịch sử chat và chat cũ đang chạy bằng terminal.

## Phạm vi

**Làm (sơ bộ):**
- Claude, Codex, agy trong 5ilence chỉ chạy bằng tài khoản đã thêm trong Settings → Accounts. Bỏ hàng "Terminal account" ở Settings, ô chọn của chat và điện thoại.
- Bỏ luật từ chối tài khoản trùng với terminal (`same_account`): thêm được đúng tài khoản terminal đang dùng, với đăng nhập riêng.
- Chưa có tài khoản nào: chat báo cần đăng nhập, có nút đăng nhập tại chỗ; không lặng lẽ dùng đăng nhập của terminal.
- Chuyển tiếp cho người đang chạy bằng terminal: hướng dẫn đăng nhập một lần cho từng AI. Chat cũ giữ lịch sử.
- Terminal mở trong 5ilence vẫn dùng đăng nhập của máy, như một terminal ngoài.
- Bỏ phần theo dõi terminal đổi người (T-387, T-418.3) khi không còn chat nào chạy bằng terminal.

**Không làm:** chép đăng nhập của terminal sang 5ilence (hai bản token, một bên làm mới thì bên kia có thể bị đăng xuất); tách lịch sử chat, skill, cài đặt dùng chung với thư mục chính.

## Đọc trước

- `docs/security/accounts.md`; `accounts/slots.ts` → `useShared`, `usesShared`, `adopt`; `sessions/inUse.ts` → `TERMINAL`. Studio `SignInSteps.tsx` (`same_account`), `AccountsSection.tsx`. T-378: vì sao hàng terminal từng phải có.
- AI user tự thêm (T-367) không có kho tài khoản: vẫn dùng đăng nhập của chính nó.

## Câu hỏi mở

- [ ] Một tài khoản đăng nhập ở hai nơi (terminal và 5ilence) có chạy song song lâu dài được không, hay một bên bị đăng xuất: chưa thử với Claude và Codex thật. Thử trước khi chốt thiết kế.
