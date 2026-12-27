---
id: T-380
title: Giới hạn token và số vòng cho chat thường
type: feature
status: todo
area: [core, protocol, studio]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** so sánh 5ilence với ShanFlow và Quorum, bỏ qua mức hoàn thành và việc cho nhiều người dùng.
- 🤖 **Đề xuất:** học ba điểm: giới hạn token và số vòng, hẹn giờ chạy việc, gõ chữ xác nhận trước khi xoá.
- 👤 **Chọn:** "Giới hạn token và số vòng cho chat thường và Hẹn giờ chạy việc thôi" (hẹn giờ là T-010; không làm phần gõ chữ xác nhận).
- Nguồn: chat so sánh 5ilence, ShanFlow, Quorum · 2026-12-28

## Mục tiêu

User đặt trước mức token và số vòng cho một chat. Chạm mức thì AI dừng, nói đã làm tới đâu và hỏi có cho làm tiếp không, để một việc lớn không tự tiêu hết hạn mức khi user không nhìn.

## Phạm vi

**Làm (sơ bộ):** đặt mức cho từng chat và mức mặc định trong Settings; lõi tự đếm và tự dừng, giống nhau cho mọi AI; thẻ hỏi khi chạm mức; tính cả token của AI phụ do chat đó gọi.
**Không làm:** ước lượng chi phí trước khi chạy; việc vắng mặt (đã có giới hạn giờ riêng, `docs/security/permissions.md` → Việc vắng mặt).

## Bối cảnh

- `StartOptions.limits` (`packages/core/src/backends/types.ts`) đã có `maxTurns`, `maxUsd`, nhưng chỉ adapter Claude dùng; Codex không có tương đương (`docs/adapters/codex-app-server.md`). Vì vậy lõi phải tự đếm.

## Câu hỏi mở

- [ ] Một "vòng" là gì: một lần AI gọi model trong lượt, hay một lượt từ lúc user gửi tới lúc AI trả lời xong?
- [ ] Chạm mức giữa lúc AI đang làm: dừng ngay, hay cho xong bước đang chạy?
- [ ] Mức mặc định: tắt, hay có sẵn một mức cao?
