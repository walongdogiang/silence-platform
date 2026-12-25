---
id: T-345
title: Một nút Remote control, 5ilence tự điều khiển Tailscale và ghép điện thoại bằng nút Allow
type: feature
status: todo
phase:
area: [core, studio, docs]
size: M
model: opus
model-build:
effort: high
effort-build: medium
depends: []
branch:
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Hỏi:** nút Remote Control như của app Claude có giúp tiện hơn và thay được việc quét mã cho điện thoại không.
- 🤖 **Trả lời:** Remote Control của Claude không thay được (T-182: chỉ cho Claude, không qua thẻ quyền và nhật ký của 5ilence); làm bản tương đương của 5ilence thì được.
- 👤 **Muốn:** "chỉ cần 1 nút bật, là app sẽ tự làm giúp người dùng kết nối"; điện thoại chỉ vào app bấm Connect; không phải tự vào Tailscale hay cấu hình.
- 🤖 **Đề xuất:** (1) giữ Tailscale, app tự điều khiển; (2) Tailscale Funnel, địa chỉ công khai; (3) máy chủ trung gian riêng.
- 👤 **Chọn:** "Giữ tailscale". Danh sách nhiều điện thoại "chưa cần thiết"; hỏi nhiều thiết bị cùng điều khiển một máy tính thì chặn hay cho phép.
- Nguồn: chat về bảng Môi trường và Remote Control (phiên 525fdfb2) · 2026-12-26

## Mục tiêu

Hằng ngày user chỉ bật một công tắc ở Studio rồi mở app trên điện thoại là dùng được, không gõ lệnh, không chép mã, không tự mở Tailscale. Lần ghép đầu cần một lần **Allow** trên máy tính; các lần sau tự nối.

## Phạm vi

**Làm:**
- **Công tắc ở Studio** tự lo phần Tailscale: bật kết nối, `serve` cổng 47615, giữ chạy khi đóng cửa sổ, tự lấy địa chỉ (thay ô **Phone address** phải điền tay). Thiếu gì thì hiện đúng một nút (cài, đăng nhập, đồng ý bật HTTPS). Tắt công tắc thì gỡ `serve`; chỉ tắt Tailscale nếu chính 5ilence đã bật nó.
- **Ghép bằng Allow:** điện thoại bấm **Connect**, hiện một số; Studio hiện cùng số kèm **Allow** / **Deny**. QR chỉ còn chứa địa chỉ, không chứa mã.
- **Một điện thoại một lúc** (giữ như T-327.8): máy thứ hai xin ghép thì thẻ ở Studio nói rõ nó sẽ thay máy đang dùng; máy cũ giữ nguyên tới khi user bấm **Allow**.
- **Hướng dẫn lần đầu trên iPhone:** cài Tailscale, đăng nhập, VPN On Demand, thêm vào màn hình chính.

**Không làm:** nhiều điện thoại cùng lúc, chọn giữa nhiều máy tính, Funnel, máy chủ trung gian, bỏ bước Allow, đổi PIN đẩy GitHub (T-280.14).

## Đọc trước

- `docs/frontend/phone.md` → **Cài một lần**, **Ghép**; `docs/threat-model.md` → **Lõi lộ ra mạng**; ADR 0004 → **Điều khiển từ xa**.
- `packages/core/src/api/remote.ts` → `RemoteServer.set`, `pair`, `servePair` (một `keyHash` trong `remote.json`).
- `apps/studio/src/renderer/components/settings/PhoneSection.tsx`, `PairingQr.tsx`; `apps/studio/src/remote/pairing.ts`, `App.tsx` → `Pairing`.
- Tài liệu Tailscale (đọc 2026-12-26): [Serve](https://tailscale.com/docs/features/tailscale-serve), [VPN On Demand](https://tailscale.com/docs/features/client/ios-vpn-on-demand).

## Bối cảnh

- Tài liệu Serve: chuyển tiếp cổng không cần quyền quản trị; `phone.md` lại ghi PowerShell quyền quản trị. Chưa thử trên máy.
- VPN On Demand: tự nối khi mở tên `*.ts.net` chỉ có khi luật của mạng đó là **Do Nothing**. Chưa thử trên iPhone thật; chưa rõ có chạy khi app nằm ở màn hình chính hay sau khi user tự tắt Tailscale.
- Tailscale trên Android không có VPN On Demand (tài liệu ghi chỉ iOS và macOS): cần cách khác hoặc nói rõ.

## Câu hỏi mở

- [ ] Yêu cầu ghép chưa có khoá nên ai trong mạng Tailscale cũng gửi được: giới hạn số lần và thời hạn, chỉ nhận khi user đang mở mục ghép hay bất kỳ lúc nào.
- [ ] Máy đã có cấu hình `serve` khác của user: không được ghi đè; báo và hỏi thế nào.
- [ ] Công tắc nằm ở đâu ngoài Settings → Phone.
