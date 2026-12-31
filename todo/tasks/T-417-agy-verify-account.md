---
id: T-417
title: Nhắc xác minh tài khoản khi Antigravity bắt xác minh
type: feature
status: todo
phase:
area: [core, studio]
size: S
model:
effort:
depends: []
branch:
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 👤 **Yêu cầu:** "bạn phải phải cảnh báo hoặc nhắc tôi xác nhận tài khoản agy đó nếu agy bắt xác nhận tài khoản đó, để được sử dụng agy"
- 🤖 **Trả lời:** 5ilence chưa nhận ra lỗi này; nếu agy chỉ trả lời "Verification required" thì chat coi là câu trả lời bình thường (đọc code, chưa thấy lúc chạy thật).
- 🤖 **Đề xuất:** thẻ báo kèm nút Xác minh và Try again, dấu "Cần xác minh" ở chỗ chọn AI, thông báo về điện thoại.
- 👤 **Chọn:** ghi vào danh sách, làm trước T-415; chưa viết code · 2026-12-31
- Nguồn: phiên `7867a346` · 2026-12-31

## Mục tiêu

Google bắt xác minh tài khoản thì user biết ngay là tài khoản nào, cần làm gì, và chạy tiếp được sau khi xác minh, thay vì tưởng agy đã trả lời xong.

## Phạm vi

**Làm (sơ bộ):**
- Nhận ra agy đòi xác minh; lượt đó kết thúc bằng lỗi, không phải "xong".
- Thẻ trong chat (Studio, điện thoại): lý do, email của tài khoản, nút **Xác minh** (Studio mở agy ở terminal để user lấy link của Google), nút **Try again** gửi lại tin vừa hỏng.
- Settings → Accounts và danh sách AI ghi "Cần xác minh"; AI đó không được đề xuất khi AI khác hết hạn mức (T-415).
- Thông báo về điện thoại khi việc dừng vì lý do này.

**Không làm:** tự mở hay tự bấm trong trang xác minh; ghi link xác minh vào nhật ký (link gắn với tài khoản).

## Đọc trước

- `packages/core/src/backends/agy/failure.ts` → `KINDS`, `splitFailure`: chưa có mẫu nào cho xác minh; `backends/agy/index.ts` → chỗ dùng `agyLoginHint`.
- `apps/studio/src/renderer/errorCopy.ts` → `authCopy`; `docs/frontend/chat.md` (bảng mã lỗi), `docs/adapters/agy-acp.md` → **Lượt hỏng**.
- Chữ đã thấy: màn Models & Quota của agy "Eligibility check failed: Account verification is required for your personal Antigravity plan…"; nhật ký `cli-*.log` của agy 1.6.7 "Account ineligible: Account verification is required…".
- ShanFlow 2.9.3 (chỉ lấy ý tưởng, giấy phép cấm chép): coi câu trả lời chỉ có "verification required" là lỗi xác minh, có nút mở agy để hiện link. Tra bằng skill `tham-khao`.

## Câu hỏi mở

- [ ] Qua ACP, lúc bị chặn agy trả đúng câu nào? Tài khoản đã xác minh lại nên chưa thử được; nhận cả hai câu ở trên và ghi rõ phần chưa kiểm thật.
- [ ] `agy usage --json` trả gì khi chưa xác minh: có dùng để biết sớm, trước khi user gửi tin, được không?
- [ ] Trên điện thoại, nút Xác minh làm gì khi agy phải mở ở máy tính?
