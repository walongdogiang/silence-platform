---
id: T-420
title: Chạy 5ilence trên máy chủ Linux luôn bật, dùng từ điện thoại khi laptop tắt
type: research
status: todo
phase:
area: [core, studio]
size: M
model:
effort: medium
depends: []
branch:
created: 2026-12-31
updated: 2027-01-01
---

> ⚠️ **Nên làm ngay khi có thể** (user, 2026-12-31): laptop không đủ tin cậy để AI chạy suốt ngày. Đang ở Ideas theo lời user; có máy Linux hoặc xong việc đang làm thì đề xuất đưa lên Next.

## Ý bạn

- 👤 **Hỏi:** thầy lập trình khuyên chuyển máy chủ sang Linux: "nhẹ nhanh và phù hợp làm studio hơn"; áp dụng vào 5ilence được không.
- 🤖 **Trả lời:** không cần cho việc nhiều tài khoản (T-418 làm được trên Windows); lợi thật là máy luôn bật.
- 👤 **Yêu cầu:** ghi vào Ideas, chú ý nên làm ngay khi có thể. Laptop khá yếu để chạy AI suốt ngày; mạng chập chờn, cúp điện, mất wifi; có việc gấp ở ngoài mà laptop tắt thì không bật và nối từ điện thoại được.
- 👤 **Chọn:** lập kế hoạch bằng Opus · medium, không high · 2027-01-01
- Nguồn: phiên `74251dc0` · 2026-12-31

## Mục tiêu

Biết cách rẻ và an toàn nhất để giao việc, theo dõi và duyệt từ điện thoại khi laptop tắt, mất điện hay mất mạng, rồi mới quyết có làm. Mức Rủi ro: máy thuê giữ code và đăng nhập AI.

## Phạm vi

**Làm (sơ bộ), chỉ nghiên cứu:**
- Chạy thử lõi trên Linux không có Studio, nối từ app điện thoại; liệt kê chỗ hỏng.
- So các nơi chạy: máy chủ thuê, máy nhỏ ở nhà (vẫn chịu cúp điện, mất mạng), cloud có sẵn của từng AI (dùng tạm được không).
- Chi phí hằng tháng và cấu hình tối thiểu, theo số đo thật khi chạy 1–3 chat.
- Bảo mật: đăng nhập AI, khoá GitHub, sao lưu, đường vào máy, mất máy thì thu hồi thế nào.
- Chat và code giữa laptop với máy chủ: tách hẳn hay đồng bộ.

**Không làm:** viết bản chạy thật; thuê máy hay trả tiền thay user; bỏ bản Windows.

## Đọc trước

- Lõi đang mở trong Studio: `packages/core/src/host/utility.ts`, `apps/studio/src/main/core.ts` (khoá kho tài khoản do Studio gửi sang).
- Đường điện thoại: `packages/core/src/api/remote.ts`, `docs/frontend/phone.md` (Tailscale).
- Chỉ Windows hôm nay: sandbox cho việc vắng mặt (`docs/adr/0008-own-windows-sandbox.md`), kho tài khoản (`docs/security/accounts.md` → Giới hạn đã biết).
- Codex trên macOS/Linux tự chạy lệnh chỉ đọc mà không hỏi: `docs/security/permissions.md`.
- T-418: tránh thêm phần chỉ chạy trên Windows khi không bắt buộc.

## Câu hỏi mở

- [ ] User đã có máy Linux nào chưa, và chịu được bao nhiêu tiền mỗi tháng?
- [ ] Việc nào phải làm được khi laptop tắt: chỉ dự án trên GitHub, hay cả file chỉ có ở laptop?
