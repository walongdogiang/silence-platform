---
id: T-419
title: AI dự phòng tự làm tiếp khi AI của chat hết hạn mức (mặc định tắt)
type: feature
status: todo
phase:
area: [core, studio]
size: M
model:
effort: medium
depends: [T-415, T-418]
branch:
created: 2026-12-31
updated: 2027-01-01
---

## Ý bạn

- 👤 **Yêu cầu:** tự đổi AI khi hết hạn mức "phải trong setting, khi nào tôi bật thì cho phép", user chọn AI, model, effort (vd Codex, model A, medium), "phải có nút bật tắt, mặc định tắt"; chọn được tài khoản của AI đó, mặc định là tài khoản đang đăng nhập.
- 🤖 **Cảnh báo:** đổi sang hãng khác là gửi nội dung chat cho hãng đó; AI mới chỉ nhận phần lịch sử được chuyển sang.
- 👤 **Chọn:** hiện tại một AI dự phòng cho mọi chat; giữ chế độ quyền của chat; làm sau T-418 · 2026-12-31
- 👤 **Chọn:** lập kế hoạch bằng Opus · medium, không high · 2027-01-01
- Nguồn: phiên `7867a346`, tách sang `74251dc0` · 2026-12-31

## Mục tiêu

User bật sẵn thì chat hết hạn mức tự chuyển sang AI dự phòng và làm tiếp ngay, không phải chờ vài giờ, kể cả khi vắng mặt. Mức Rủi ro: tự gửi nội dung sang hãng khác khi không ai trông.

## Phạm vi

**Làm (sơ bộ):**
- Settings → AI roles, mục **AI dự phòng**: công tắc (mặc định tắt), AI, model, effort, tài khoản. Tài khoản mặc định = mặc định của AI đó (T-418). Cạnh công tắc ghi rõ nội dung chat sẽ gửi cho hãng nào.
- Chưa đăng nhập hay cần xác minh (T-417): có nút Đăng nhập / Xác minh tại chỗ; xong mới bật được.
- Hết hạn mức: chuyển đúng chat đó, làm tiếp trong cùng chat, có dòng ghi đã chuyển từ đâu sang đâu và vì sao. Chat khác và tài khoản mặc định không đổi.
- Không chuyển được (dự phòng cũng hết hạn mức, đăng xuất, cần xác minh, hoặc chính là AI và tài khoản vừa hết): quay về cách chờ của T-415 và nói lý do. Một lần dừng chỉ đi một đường: chuyển trước, không chuyển được mới chờ.
- Có tác dụng cả khi user dùng điện thoại; bật và chọn chỉ ở Studio.
- Sửa ADR 0007 Decision 8.

**Không làm:** danh sách nhiều AI dự phòng; tự đổi sang tài khoản khác của chính AI vừa hết hạn mức (user bấm).

## Đọc trước

- `docs/adr/0007-multi-ai-orchestration.md` → Decision 8; T-413 (bảng phân vai, `roles.json` ở dữ liệu lõi vì AI không ghi được).
- `docs/frontend/composer.md` → **Hết quota**; đường đổi AI giữa chat có sẵn (T-103.5); `cutOffNote` (T-359).

## Câu hỏi mở

- [ ] AI chính có lại hạn mức: đang tạm chọn ở lại AI dự phòng và hiện nút "Quay lại Claude"; user chưa xác nhận.
