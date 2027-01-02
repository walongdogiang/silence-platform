---
id: T-424
title: AI chưa có tài khoản thì ô chọn AI cảnh báo, chọn vào thì có nút đăng nhập
type: feature
status: dropped
phase:
area: [core, studio]
size: M
model: opus
model-build:
effort:
effort-build:
depends: []
branch:
created: 2027-01-01
updated: 2027-01-02
---

## Ý bạn

- 👤 **Yêu cầu:** "AI nào chưa có tài khoản thì phải có icon cảnh báo và khi chọn sẽ có nút gợi ý đăng nhập"
- 👤 **Muốn:** vì "chưa có tài khoản thì không dùng được"; gửi ảnh Antigravity đang **Not signed in** (có hai tài khoản đã lưu, không cái nào đang dùng) mà ô chọn AI vẫn cho chọn như thường.
- Nguồn: phiên `9f586e72` · 2027-01-01

## Mục tiêu

Biết ngay trong ô chọn AI rằng một AI chưa dùng được vì chưa đăng nhập, và đăng nhập từ đó, thay vì gửi tin rồi mới thấy thẻ lỗi.

## Phạm vi

**Làm (sơ bộ):**
- Ô chọn AI: AI chưa đăng nhập có icon cảnh báo.
- Chọn AI đó: có nút đăng nhập. Đã có tài khoản lưu mà chưa dùng cái nào (như trong ảnh) thì gợi ý **Use** trước, không bắt đăng nhập lại.
- Đăng nhập xong: hết cảnh báo, không phải mở lại app.
- AI chưa biết trạng thái (chưa hỏi được, AI thêm bằng lệnh không báo, đăng nhập bằng cách khác như khoá API): không cảnh báo, không đoán.

**Không làm:** đăng nhập từ điện thoại; tài khoản theo từng chat (T-418); đổi AI khi hết hạn mức (T-415, T-419).

## Đọc trước

- `apps/studio/src/renderer/components/ModelMenu.tsx`: cột AI mới chỉ cảnh báo `needsVerify` (icon tam giác + lời giải thích, T-417).
- `AiInfo` (`apps/studio/src/renderer/types.ts`): `ai.list` báo `installed`, `needsVerify`; chưa có trạng thái đăng nhập.
- `components/settings/AccountsSection.tsx`, `SignInSteps.tsx`: thêm tài khoản, **Use**, "Not signed in" đã có sẵn.
- `errorCopy.ts` (`auth_required`): thẻ lỗi hiện sau khi gửi, ghi lệnh terminal.
- T-173 (archive): chỉ lo AI phụ (review, `delegate`), nhớ `login` 5 phút; chat chính để nguyên.
- T-418 sửa cùng ô chọn AI (chọn tài khoản), T-419 có nút Đăng nhập riêng cho AI dự phòng: dùng chung một cách.

## Câu hỏi mở

- [ ] Chưa đăng nhập thì có chặn gửi (như AI đã gỡ, `GoneAiBar`) hay chỉ cảnh báo?
- [ ] App điện thoại có hiện cảnh báo không?

## Nhật ký

### 2027-01-02 · Opus
- Gộp vào [T-437.2](../T-437-own-logins/T-437.2-sign-in-prompt.md): cùng màn hình, và phải có trước khi 5ilence thôi dùng đăng nhập của terminal.
