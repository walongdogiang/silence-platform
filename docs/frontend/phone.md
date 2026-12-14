---
description: App điện thoại (PWA, T-015) — ghép mã, danh sách chat, khung chat; lõi phát trên cổng điều khiển từ xa; hành vi và giới hạn.
type: spec
code:
  - apps/studio/src/remote
  - apps/studio/vite.remote.config.ts
  - apps/studio/src/renderer/components/settings/PhoneSection.tsx
  - apps/studio/src/renderer/components/settings/PairingQr.tsx
  - packages/core/src/api/remote.ts
---
# App điện thoại

Web app nhỏ riêng cho điện thoại (T-015.2), không phải renderer Studio. Code `apps/studio/src/remote/`, build `pnpm --filter @silence/studio build:remote` → `apps/studio/out/remote/` (cũng chạy trong `build`; `dev` chỉ build khi file nguồn đổi, theo danh sách `out/remote/.inputs.json` mà bản build ghi lại). Lõi phát thư mục đó trên cổng điều khiển từ xa (`127.0.0.1:47615`, [adapters/protocol.md](../adapters/protocol.md) → Kênh WebSocket); điện thoại vào qua `tailscale serve` (T-017). Chữ trên app: tiếng Anh, viết thẳng trong code (app không dùng bảng `i18n.ts` của Studio).

## Ghép

- Studio → **Settings → Phone** (T-015.3, `components/settings/PhoneSection.tsx`):
  - **Phone access**: công tắc `remote.set {enabled}`, dòng trạng thái từ `remote.status` (Off / đang nghe `127.0.0.1:<cổng>` / lỗi như cổng bận).
  - **Phone address**: địa chỉ điện thoại mở (tên `tailscale serve`), lưu ở `localStorage` `silence.remote.base`, chỉ nhận http(s) không user:pass, query hay `#`.
  - **New pairing code**: bấm hai lần (lần hai: "Disconnect the paired phone and make a new code?") → `remote.set {enabled:true, rotate:true}`.
  - Lần bật đầu tiên hoặc mã mới: hàng **Pair your phone** hiện link `<địa chỉ>/#k=<mã>` (chưa có địa chỉ thì chỉ có mã), nút **Copy link** / **Copy code** / **Hide**. Có địa chỉ thì kèm mã QR của link (T-189, `PairingQr.tsx`, thư viện `qrcode-generator`, mức sửa lỗi M, vẽ bằng SVG đen trên nền trắng dù theme tối) để quét bằng camera điện thoại. Mã chỉ nằm trong state của mục này, đóng Settings là mất; muốn ghép lại thì tạo mã mới.
- Link ghép `<địa chỉ>/#k=<token>`: app lưu token vào `localStorage` của origin đó rồi xoá phần `#` khỏi thanh địa chỉ. Phần `#` không tới server hay log của proxy. Mở link trong tab đang có app cũng nhận (sự kiện `hashchange`).
- Không có token → màn **Pair**: dán cả link hoặc chỉ mã. iOS: app đã "Add to Home Screen" có kho lưu riêng với Safari, nên dán mã trong app là đường chính.
- Token sai (vd Studio vừa tạo mã mới): WebSocket bị từ chối 2 lần liền trong khi trang vẫn tải được `manifest.webmanifest` → xoá token, về màn Pair với dòng "The computer refused the last code…". Lõi tắt (không tải được trang) thì chỉ thử lại.
- **Unpair this phone** xoá token khỏi điện thoại (mã trên máy vẫn dùng được tới khi tạo mã mới).

## Danh sách chat

`session.list {external:false}`, bỏ chat lưu trữ. **Open in Studio**: chat đang chạy trong lõi, bấm để mở. **Not open in Studio** (tối đa 20): mờ, ghi "open it in Studio first" (client từ xa chỉ gắn vào chat đang chạy, T-014).

## Khung chat

- Mở chat: `session.create {reopen_session_id}` rồi `session.history`. Lịch sử là nguồn chính: tải lại khi `done`, khi nối lại và khi app hiện lại; sự kiện trực tiếp chỉ vẽ lượt đang chạy (`chatState.ts`).
- Dòng: tin user (bong bóng phải), câu trả lời AI (Markdown như Studio: không HTML thô, không tải ảnh, chỉ mở link http(s)), dòng tool (tên + lệnh/đường dẫn), lỗi.
- Lượt gửi từ điện thoại chạy AI · model · effort và review đang chọn ở Studio cho chat đó (Studio gửi `session.turn_defaults` khi bộ chọn đổi), kể cả khi Studio chưa gửi lượt nào.
- Gửi: không vẽ trước; bong bóng đến từ sự kiện `user_prompt`. Đang có lượt chạy → nút **Stop** (`session.abort`), lỗi "already running" hiện câu dễ hiểu. Lượt chờ slot → "Waiting for a free slot…".
- Câu hỏi của AI: thẻ với nút lựa chọn, ô Other, **Send answer** / **Skip** (`session.answer`, cùng định dạng `questionAnswers` của Studio). Trả lời ở Studio thì thẻ trên điện thoại đóng (`question_resolved`); lõi tự đóng thẻ (Dừng, lượt kết thúc) cũng gửi `question_resolved`, và thẻ quyền hết hạn gửi `permission_expired` (T-193).
- Thẻ quyền: chỉ hiện "Waiting for your approval on the computer (tool)"; duyệt từ xa là T-016. Banner tắt khi AI chạy tiếp.
- Chấm kết nối ở thanh trên: xanh (open), vàng (connecting), xám (closed). Rớt kết nối thì thử lại sau 1, 2, 5, 10 s; app hiện lại hoặc có mạng lại thì thử ngay.

## Cài lên màn hình chính

`manifest.webmanifest` (standalone, icon 192/512) + meta Apple + `apple-touch-icon`. Không có service worker: điều khiển từ xa không cần chạy offline, và không có bản cache cũ lệch giao thức với lõi.

## Chưa có

Duyệt quyền (T-016), xem file (T-188), gửi ảnh, đổi AI/chế độ, tạo chat mới.
