---
description: App điện thoại (PWA, T-015) — cài một lần (Tailscale), ghép mã, chat, xem và dừng việc vắng mặt, thông báo đẩy; lõi phát trên cổng điều khiển từ xa; giới hạn.
type: spec
code:
  - apps/studio/src/remote
  - apps/studio/vite.remote.config.ts
  - apps/studio/src/renderer/components/settings/PhoneSection.tsx
  - apps/studio/src/renderer/components/settings/PairingQr.tsx
  - packages/core/src/api/remote.ts
  - packages/core/src/push
  - packages/core/src/jobs/phone.ts
---
# App điện thoại

Web app nhỏ riêng cho điện thoại (T-015.2), không phải renderer Studio. Code `apps/studio/src/remote/`, build `pnpm --filter @silence/studio build:remote` → `apps/studio/out/remote/` (cũng chạy trong `build`; `dev` chỉ build khi file nguồn đổi, theo danh sách `out/remote/.inputs.json` mà bản build ghi lại). Lõi phát thư mục đó trên cổng điều khiển từ xa (`127.0.0.1:47615`, [adapters/protocol.md](../adapters/protocol.md) → Kênh WebSocket); điện thoại vào qua `tailscale serve` (mục dưới). Chữ trên app: tiếng Anh, viết thẳng trong code; riêng việc vắng mặt lấy câu chữ của Studio (`renderer/jobs.ts`, `i18n.ts`) để hai nơi nói như nhau.

## Cài một lần

| Bước | Làm | Tự kiểm |
| --- | --- | --- |
| 1 | Mở Tailscale trên máy tính và điện thoại, cùng tài khoản | `tailscale status` thấy cả hai |
| 2 | Studio → Settings → Phone: bật **Phone access** | dòng trạng thái ghi đang nghe `127.0.0.1:47615` |
| 3 | PowerShell quyền quản trị: `tailscale serve --bg 47615`. Lần đầu nó đưa link để bật HTTPS; bật rồi thì **tên máy nằm trong sổ chứng chỉ công khai**, tên lộ điều riêng tư thì đổi trước | `tailscale serve status` thấy `https://….ts.net` trỏ về cổng đó |
| 4 | `tailscale set --unattended=true` để Tailscale chạy cả khi đóng cửa sổ của nó | thoát Tailscale ở khay, `tailscale status` vẫn thấy cả hai |
| 5 | Điền địa chỉ `https://….ts.net` vào **Phone address**, tạo mã, quét bằng điện thoại | chấm xanh ở góc app |
| 6 | Thêm vào màn hình chính, mở từ đó. iPhone: chép mã ghép ở thẻ Notices **trước**, rồi dán trong app vừa thêm | thẻ Notices có nút **Turn on** |
| 7 | **Turn on**, rồi **Send a test** và khoá màn hình | thông báo hiện |

Dùng `serve`, không dùng `funnel` (`funnel` mở ra internet). Tailscale trên điện thoại phải đang bật thì mới mở được app; thông báo thì tới cả khi nó tắt.

## Ghép

- Studio → **Settings → Phone** (T-015.3, `components/settings/PhoneSection.tsx`):
  - **Phone access**: công tắc `remote.set {enabled}`, dòng trạng thái từ `remote.status` (Off / đang nghe `127.0.0.1:<cổng>` / lỗi như cổng bận).
  - **Phone address**: địa chỉ điện thoại mở (tên `tailscale serve`), lưu ở `localStorage` `silence.remote.base`, chỉ nhận http(s) không user:pass, query hay `#`.
  - **New pairing code**: bấm hai lần (lần hai: "Disconnect the paired phone and make a new code?") → `remote.set {enabled:true, rotate:true}`.
  - Lần bật đầu tiên hoặc mã mới: hàng **Pair your phone** hiện link `<địa chỉ>/#k=<mã>` (chưa có địa chỉ thì chỉ có mã), nút **Copy link** / **Copy code** / **Hide**. Có địa chỉ thì kèm mã QR của link (T-189, `PairingQr.tsx`, thư viện `qrcode-generator`, mức sửa lỗi M, vẽ bằng SVG đen trên nền trắng dù theme tối) để quét bằng camera điện thoại. Mã chỉ nằm trong state của mục này, đóng Settings là mất; muốn ghép lại thì tạo mã mới.
- Link ghép `<địa chỉ>/#k=<token>`: app lưu token vào `localStorage` của origin đó rồi xoá phần `#` khỏi thanh địa chỉ. Phần `#` không tới server hay log của proxy. Mở link trong tab đang có app cũng nhận (sự kiện `hashchange`).
- Không có token → màn **Pair**: dán cả link hoặc chỉ mã. iOS: app đã "Add to Home Screen" có kho lưu riêng với Safari, nên dán mã trong app là đường chính.
- Token sai (vd Studio vừa tạo mã mới): WebSocket bị từ chối 2 lần liền trong khi trang vẫn tải được `manifest.webmanifest` → xoá token, về màn Pair với dòng "The computer refused the last code…". Lõi tắt (không tải được trang) thì chỉ thử lại.
- **Unpair this phone…** nằm riêng ở cuối màn chính và hỏi lại một lần; xoá token khỏi điện thoại, làm được cả khi mất kết nối (mã trên máy vẫn dùng được tới khi tạo mã mới, thẻ hỏi lại nói rõ điều này).

## Danh sách chat

`session.list {external:false}`, bỏ chat lưu trữ; mỗi hàng có thư mục và giờ cập nhật. Tải lại khi nối, khi về màn chính, khi app hiện lại và khi bấm **Refresh** ở thanh trên (T-191).

- **Chats**: chat đang mở trong lõi, bấm để vào.
- **Not started in Studio (n)**: đóng sẵn, chỉ để xem. Client từ xa chỉ gắn vào chat đang mở trong lõi (T-014); chat của lần chạy trước chỉ mở lại khi user **gửi một tin** ở Studio, xem nó ở Studio là chưa đủ. Tối đa 20 hàng; phần còn lại, và chat không có gì để nhận ra, chỉ đếm ("N more are not shown").
- Tên: tên chat → dòng đầu của tin đầu tiên (`first_message`, lõi che bí mật rồi cắt 40 ký tự; Codex và agy không tự đặt tên chat) → "Untitled chat".

## Việc vắng mặt (T-280.10)

- Mục **Away jobs** ở đầu màn chính (tối đa 20 việc). Bấm vào: đang chạy thì có bước, thời gian, tiêu chí, hoạt động gần nhất, nút **Stop…** (hỏi lại một lần); xong thì kết quả theo đúng thứ tự của Studio ([jobs.md](jobs.md) → Kết quả), diff từng file, bấm mới tải, không tô màu. Diff không khớp số dòng thì nói không hiện được, như Studio.
- App hỏi lại `job.list`, `job.get` mỗi 5 giây khi đang hiện trên màn hình; lõi không đẩy `job.changed` cho điện thoại.
- Không có: giao việc, trả lời, tạo nhánh, bỏ việc (làm ở Studio; T-280.7). Việc **Needs you** đã kết thúc: app chỉ người dùng về Studio → **Use as new job**; việc tạm dừng (`paused`, T-280.4) → **Continue** ở Studio, AI hỏi (T-280.6) → trả lời ở Studio.
- Đang chờ hạn mức của Claude, chờ mạng hay Claude quá tải (T-280.11): cùng câu với Studio, có giờ hạn mức có lại hoặc giờ thử lại; vẫn dừng được.
- **Che bí mật** (`packages/core/src/jobs/phone.ts`): lõi chỉ gửi các field đã chọn (không có tài khoản Claude, thư mục, ref), mọi chuỗi qua bộ che rộng hơn bộ của nhật ký, diff che theo từng dòng nên số dòng không đổi. File có tên trong `secret_patterns` (`.env`, `*.pem`…) không gửi diff. Còn hở: mật khẩu không theo mẫu nào (`const p = "abc"`).

## Thông báo

- Máy tính gửi thẳng tới dịch vụ đẩy của trình duyệt (Google, Apple, Mozilla, Microsoft), nội dung mã hoá, chỉ là một trong bốn chữ `done` / `need` / `fail` / `test`. Dịch vụ đẩy biết lúc nào có thông báo, không biết nó nói gì. Không có tên việc.
- **Khi nào:** việc xong, cần bạn (kể cả tạm dừng), hoặc hỏng. Lõi tự chết giữa việc lần đầu thì việc tự làm tiếp nên không gửi; lần hai thì gửi "cần bạn". Không gửi khi bắt đầu chờ hạn mức hay chờ mạng, khi user bấm dừng hay thoát Studio. Gửi cả khi user đang ngồi ở máy.
- **Không thể có thông báo** khi máy tắt, mất điện hay 5ilence đã đóng: không còn gì chạy để gửi. Thẻ Notices nói rõ điều này. Mất mạng thì lõi gửi lại tới 12 giờ, kể cả sau khi mở lại; thông báo mới thay thông báo đang chờ.
- **Một điện thoại:** bật ở máy khác thì máy trước hết nhận. Mã ghép mới xoá luôn đăng ký; Phone access tắt thì không gửi. **Unpair** huỷ đăng ký ở cả hai phía.
- Chỗ của thẻ **Notices** chọn một lần cho mỗi lần vào màn chính, để nút không chạy khỏi ngón tay: đang bật và không lỗi thì là một dòng dưới các chat, mở ra mới thấy lời nhắc và nút; còn lại là thẻ đầy đủ dưới Away jobs. Dòng đó tự mở khi có gì sai, không bao giờ tự đóng.
- Thẻ **Notices** (`notices.ts` → `inTheWay`) nói từng thứ đang vướng: chưa phải địa chỉ https, iPhone chưa thêm vào màn hình chính, trình duyệt không hỗ trợ, bị chặn trong cài đặt. Đang bật thì có **Send a test** / **Turn off**; hãng từ chối thì hiện nguyên lý do. Studio → Settings → Phone có một dòng trạng thái và lỗi gần nhất.
- Bấm thông báo → mở việc **kết thúc gần nhất** (`#jobs`, hoặc tin từ service worker khi app đang mở).
- Mỗi lần nối lại, app so đăng ký của mình với lõi (`push.status`): lõi quên thì gửi lại, khoá khác hay đăng ký đã chết thì huỷ và hiện **Turn on**.

## Khung chat

- Mở chat: `session.create {reopen_session_id}` rồi `session.history`. Lịch sử là nguồn chính: tải lại khi `done`, khi nối lại và khi app hiện lại; sự kiện trực tiếp chỉ vẽ lượt đang chạy (`chatState.ts`).
- Dòng: tin user (bong bóng phải), câu trả lời AI (Markdown như Studio: không HTML thô, không tải ảnh, chỉ mở link http(s)), dòng tool (tên + lệnh/đường dẫn; `summary` trong lịch sử có sẵn tên ở đầu nên `fromHistory` bỏ tên đó đi), lỗi.
- Lượt gửi từ điện thoại chạy AI · model · effort và review đang chọn ở Studio cho chat đó (Studio gửi `session.turn_defaults` khi bộ chọn đổi), kể cả khi Studio chưa gửi lượt nào. Dòng **Next turn: Claude · Opus · High** trên ô nhập nói trước điều đó (`next` của `session.history`, rồi sự kiện `next_turn`); chỉ xem, đổi ở Studio. Ẩn khi lượt đang chạy hay chờ, vì tin đang chờ giữ lựa chọn lúc gửi.
- Lượt gửi từ Studio không có `user_prompt`: điện thoại biết nó đang chạy từ sự kiện đầu tiên.
- Gửi: không vẽ trước; bong bóng đến từ sự kiện `user_prompt`. Đang có lượt chạy → nút **Stop** (`session.abort`), lỗi "already running" hiện câu dễ hiểu. Lượt chờ slot → "Waiting for a free slot…".
- Dòng "Working…" của lượt đang chạy đổi thành "No connection. Trying again (attempt 3)" hoặc "Claude is overloaded. Trying again (attempt 3)" khi Claude tự thử lại (sự kiện `retrying`, `runLine`; cùng chữ và điều kiện với Studio: [status.md](status.md)). Về "Working…" khi Claude chạy tiếp, khi bấm **Stop**, hay khi đang chờ user trả lời câu hỏi hoặc duyệt quyền; mất khi lượt kết thúc. Lịch sử không giữ dòng này: mở lại chat, nối lại hay app hiện lại giữa chừng thì là "Working…" tới lần thử kế.
- Câu hỏi của AI: thẻ với nút lựa chọn, ô Other, **Send answer** / **Skip** (`session.answer`, cùng định dạng `questionAnswers` của Studio). Trả lời ở Studio thì thẻ trên điện thoại đóng (`question_resolved`); lõi tự đóng thẻ (Dừng, lượt kết thúc) cũng gửi `question_resolved`, và thẻ quyền hết hạn gửi `permission_expired` (T-193).
- Thẻ quyền: chỉ hiện "Waiting for your approval on the computer (tool)"; duyệt từ xa là T-016. Banner tắt khi AI chạy tiếp.
- Chấm kết nối ở thanh trên: xanh (open), vàng (connecting), xám (closed). Rớt kết nối thì thử lại sau 1, 2, 5, 10 s; app hiện lại hoặc có mạng lại thì thử ngay.

## Cài lên màn hình chính

`manifest.webmanifest` (standalone, icon 192/512) + meta Apple + `apple-touch-icon`. Service worker (`public/sw.js`) chỉ để hiện thông báo và để nói vì sao không mở được app (máy tính tắt, 5ilence đóng, Tailscale trên điện thoại tắt). Nó **không cache gì**, nên không có bản cũ lệch giao thức với lõi.

Icon (`src/remote/public/icon-*.png`, 180/192/512): số 5 của `apps/studio/resources/icon.png`, giữ nguyên, trên nền **Xanh đêm** (xanh băng ở giữa, xanh than ở viền; user chọn 2026-12-24). Nền phải đặc: icon trong suốt thì iPhone tô nền trắng. Bản dự phòng **Hồng đỏ đậm** nằm ở `apps/studio/resources/phone-icon-rose/`; muốn đổi thì chép ba file đó đè lên `public/`. iPhone có thể giữ icon cũ tới khi xoá app khỏi màn hình chính rồi thêm lại.

**Thanh trạng thái iPhone (T-191):** `apple-mobile-web-app-status-bar-style` là `default`, không dùng `black-translucent`. Với kiểu trong suốt, iOS làm trang thấp hơn màn hình đúng bằng thanh trạng thái (dải trống ở đáy, CSS không vẽ tới: [WebKit 313800](https://bugs.webkit.org/show_bug.cgi?id=313800)) và có bản phủ lớp mờ lên đầu trang ([301994](https://bugs.webkit.org/show_bug.cgi?id=301994)). iOS chỉ đọc thẻ này lúc thêm icon: đổi nó thì phải xoá app khỏi màn hình chính và thêm lại (chép mã ghép trong Safari trước, rồi dán lại và bật lại Notices).

**Cỡ chữ ô nhập** tối thiểu 16px: nhỏ hơn thì iPhone phóng to trang khi chạm vào.

## Chưa có

Duyệt quyền (T-016), giao việc vắng mặt và trả lời nó (T-280.7), xem file (T-188), gửi ảnh, đổi AI/chế độ, tạo chat mới.
