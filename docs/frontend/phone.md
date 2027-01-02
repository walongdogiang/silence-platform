---
description: App điện thoại (PWA, T-015) — Remote control và Tailscale, ghép bằng Allow, tạo và mở lại chat, xem thay đổi, duyệt lệnh và sửa file, việc vắng mặt, đẩy lên GitHub bằng PIN, thông báo đẩy.
type: spec
code:
  - apps/studio/src/remote
  - apps/studio/vite.remote.config.ts
  - apps/studio/src/renderer/components/RemotePanel.tsx
  - apps/studio/src/renderer/remote.ts
  - apps/studio/src/renderer/components/settings/PhoneSection.tsx
  - apps/studio/src/renderer/components/settings/PairingQr.tsx
  - packages/core/src/api/remote.ts
  - packages/core/src/api/tailscale.ts
  - packages/core/src/push
  - packages/core/src/jobs/phone.ts
  - packages/core/src/sessions/phone.ts
  - packages/core/src/sessions/waiting.ts
  - packages/core/src/permissions/approval.ts
  - packages/core/src/permissions/phoneChange.ts
  - packages/core/src/stopAll.ts
  - packages/core/src/phone
---
# App điện thoại

Web app nhỏ riêng cho điện thoại (T-015.2), không phải renderer Studio. Code `apps/studio/src/remote/`, build `pnpm --filter @silence/studio build:remote` → `apps/studio/out/remote/` (cũng chạy trong `build`; `dev` chỉ build khi file nguồn đổi, theo danh sách `out/remote/.inputs.json` mà bản build ghi lại). Lõi phát thư mục đó trên cổng điều khiển từ xa (`127.0.0.1:47615`, [adapters/protocol.md](../adapters/protocol.md) → Kênh WebSocket); điện thoại vào qua `tailscale serve` (mục dưới). Chữ trên app: tiếng Anh và tiếng Việt (mục **Hai thứ tiếng**); riêng việc vắng mặt lấy câu chữ của Studio (`renderer/jobs.ts`, `i18n.ts`) để hai nơi nói như nhau.

## Bật lần đầu (T-345)

| Bước | Làm | Tự kiểm |
| --- | --- | --- |
| 1 | Studio: More → **Use from your phone** → bật **Remote control**. Thiếu gì của Tailscale thì khung hiện đúng một nút (cài, đăng nhập, cho phép HTTPS); xong bước nào nó tự đi tiếp | khung hiện mã QR |
| 2 | Điện thoại: cài Tailscale, đăng nhập cùng tài khoản | |
| 3 | Quét mã QR (chỉ là địa chỉ, không có bí mật). iPhone: bấm Chia sẻ → Thêm vào MH chính, mở 5ilence từ đó | màn **Connect** |
| 4 | Bấm **Connect** trên điện thoại; máy tính hiện cùng số thì bấm **Allow** | app vào danh sách chat; các lần sau tự nối |
| 5 | Settings của app → Notices: **Turn on**, rồi **Send a test** và khoá màn hình | thông báo hiện |
| 6 | iPhone, để khỏi tự mở Tailscale: Settings của app → **Connect without opening Tailscale** (chỉ cách bật VPN On Demand) | |

Cho phép HTTPS thì **tên máy nằm trong sổ chứng chỉ công khai**; tên lộ điều riêng tư thì đổi trước. Chỉ dùng `serve`, không bao giờ dùng `funnel` (mở ra internet). Tailscale trên điện thoại phải đang bật thì mới mở được app; thông báo thì tới cả khi nó tắt.

## Khung Remote control ở Studio

- Mở từ **More → Use from your phone** (`RemotePanel.tsx` → `RemotePopover`, `App` vẽ một lần): khung nổi cạnh cột chat, ngang dòng More; cột chat ẩn hay tự gập thì dưới nút hiện cột. Dòng More có chấm vàng khi có máy xin ghép hoặc điện thoại không vào được; đang nối thì mục trong More ghi Connected. Cùng khung đó đứng đầu **Settings → Phone**.
- Khung có công tắc, một câu và **chỉ một việc kế tiếp**. Mỗi lúc một trạng thái, trên thắng dưới (`renderer/remote.ts` → `panelState`):

| Trạng thái | Nút |
| --- | --- |
| Tắt | công tắc |
| Có điện thoại xin ghép: số to, "Allow only if your phone shows this number"; có máy cũ thì nói máy nào bị thay | Deny · Allow |
| 5ilence không nghe được cổng | Try again |
| Đang bật | – |
| Chưa cài Tailscale | Get Tailscale |
| Chưa đăng nhập, hoặc chờ quản trị mạng duyệt | Open Tailscale |
| HTTPS chưa bật | Allow HTTPS |
| Cổng 443 đang dùng cho thứ khác, hoặc đang mở ra internet (Funnel) | Try again |
| Tailscale tắt, hoặc không trỏ về 5ilence; Tailscale từ chối thì kèm lý do | Turn on / Try again |
| Đang mở phần ghép: QR địa chỉ; chưa thấy điện thoại nào của user trong Tailscale thì nhắc cài | Cancel |
| Chưa có điện thoại | Connect a phone |
| Đã ghép: đang nối hay không | Disconnect · Connect another phone |

- **Allow không bao giờ tự có focus**, và không nhận cú bấm trong nửa giây đầu: gõ Enter trong chat, hay bấm dở nút khác, không thành đồng ý.
- Có máy xin ghép thì khung tự mở (trừ khi Settings → Phone đang mở) và cửa sổ không ở phía trước thì báo như thẻ quyền. Bấm ra ngoài không đóng câu hỏi. Khung tự mở thì tự đóng khi hết câu hỏi, trừ khi user đã bấm trong khung.
- Lõi báo mỗi thay đổi bằng `remote.changed`; khung đang mở mà Tailscale chưa sẵn sàng thì hỏi lại mỗi 3 giây.

### Phần Tailscale (`packages/core/src/api/tailscale.ts`)

- **Chỉ bật và trỏ khi user vừa bấm** (công tắc, Turn on, Try again…): `up` không cờ (chỉ khi đang tắt) → `set --unattended=true` (Windows) → `serve --bg 47615` khi 443 `/` còn trống → đọc lại. Nhớ ý user trong bộ nhớ tới khi sẵn sàng, nên cài hay đăng nhập xong là tự đi tiếp. Bị Tailscale từ chối, hay user tắt Tailscale trong lúc đó, thì thôi, chờ user bấm lại.
- Mở Studio mà công tắc đang bật thì chỉ **đọc**: user đã tắt Tailscale thì 5ilence không bật lại.
- Không ghi đè `serve` của thứ khác, không đụng vào khi 443 có Funnel, không tự đăng nhập, không `down`.
- Tắt công tắc: đóng cổng và ngắt điện thoại **ngay**, rồi gỡ phần `serve` trỏ về 5ilence. Tailscale đang tắt thì để tới lần mở Studio sau (chỗ duy nhất 5ilence ghi mà không có cú bấm; `serve` tự đặt tay trỏ về cổng 47615 cũng bị gỡ khi công tắc tắt).
- Bật tắt nhanh thì chỉ lần cuối có hiệu lực (`NetKeeper`); công tắc không phải chờ Tailscale.
- **Chỉ Studio thật của user được đụng** (`host/utility.ts`): AI thật, thư mục dữ liệu mặc định, cổng 47615, không có `SILENCE_TAILSCALE=off`. Còn lại thì không có phần Tailscale, địa chỉ là `http://127.0.0.1:<cổng>`. E2e dùng bản giả đọc kịch bản từ file `SILENCE_E2E_TAILSCALE`.

## Máy luôn liên lạc được (T-349)

- **Không tự ngủ** khi Remote control bật và máy đang cắm sạc; màn hình vẫn tắt được. Dùng pin thì ngủ theo cài đặt của Windows. Không chặn được: gập máy (nếu Windows đặt gập là ngủ), nút Sleep.
- **Máy khởi động lại:** bật Settings → General → **Start with Windows** ([layout.md](layout.md)). Vẫn phải có người đăng nhập Windows: AI chạy bằng tài khoản của user.
- **Lõi sập** thì tự lên lại, không bao giờ thôi thử ([composer.md](composer.md) → Lõi dừng). **Cổng 47615 bận** thì thử lại mỗi 30 giây.
- **App điện thoại chỉ giữ kết nối khi đang được xem.** Ẩn 30 giây thì ngắt và thôi thử nối; còn lệnh đang chờ trả lời thì đợi xong mới ngắt; đang mất kết nối thì thử tiếp 2 phút (thời gian tự gửi lại). Mở lại app là nối ngay. Một lần thử hỏng thì có nút **Connect now** tới khi nối được; bấm là bỏ lần thử đang treo và thử lại ngay. Thông báo đẩy không cần kết nối này.

## Ghép

- **Khoá do điện thoại tự sinh** (`pairing.ts`), lõi giữ hash trong `remote.json`. Điện thoại gửi `POST /pair { key, ask: true, device }`, hỏi lại mỗi 1,5 giây tới khi có câu trả lời; hai màn hình hiện cùng một số.
- **Chỉ xin được khi phần ghép đang mở ở Studio:** tự mở khi bật công tắc mà chưa có điện thoại, hoặc bấm Connect a phone / Connect another phone. Đóng khi Allow, Cancel, Disconnect, tắt công tắc, hết 10 phút. Mỗi lúc một máy xin, chờ tối đa 2 phút (không bỏ sớm: iPhone tự khoá màn hình sau 30 giây).
- **Một điện thoại:** Allow máy mới thì khoá cũ bị từ chối, máy cũ bị ngắt, thông báo của nó hết. Tới lúc đó máy cũ vẫn dùng được. Không ghi được đĩa thì không gì đổi, bấm lại được.
- **Disconnect** (`remote.set {unpair:true}`): khoá, kết nối, thông báo hết ngay. Dùng khi mất điện thoại.
- Màn **Connect** (`Connect.tsx`): từ chối, hết giờ, máy khác đang xin, máy tính chưa mở phần ghép, không trả lời: mỗi cái một câu, bấm Connect để thử lại. **Cancel** trả chỗ cho máy khác; Allow nhanh hơn Cancel thì điện thoại vào luôn.
- **iPhone:** Safari và app ở màn hình chính có kho lưu riêng, nên trang trong trình duyệt chỉ hai bước để thêm vào màn hình chính, kèm nút phụ **Use it here instead**.
- **Mất mạng giữa lúc ghép:** khoá đang xin nằm ở `localStorage` `silence.remote.asking`. Tải lại trang vẫn là câu hỏi đó; Allow rồi mà mất câu trả lời thì lần hỏi sau nhận được.
- **Khoá bị từ chối:** trình duyệt không cho biết vì sao WebSocket hỏng, nên app hỏi `POST /pair` chỉ với khoá. Chỉ khi chính lõi trả 403 thì app mới bỏ khoá, về màn Connect và nói vì sao. Không trả lời thì chỉ thử lại. Trang khác cùng trình duyệt vừa ghép lại thì dùng khoá mới của trang đó.
- **Điện thoại ghép bằng mã trước T-345** dùng tiếp, không phải làm gì. Trang cũ còn mở mà bị ngắt sẽ đòi mã không còn tồn tại: đóng hẳn app rồi mở lại. Máy ghép trước T-327.8 phải ghép lại một lần.
- **Unpair this phone…** nằm ở cuối Settings của app và hỏi lại một lần; xoá khoá khỏi điện thoại, làm được cả khi mất kết nối. Bản nháp của việc vắng mặt xoá theo; khoá bị từ chối thì bản nháp ở lại.

## Điện thoại được làm gì (T-280.7)

User chọn ở Studio → **Settings → Phone**, lõi giữ trong `phone.json` (`packages/core/src/phone/settings.ts`, RPC `phone.settings`, `phone.set`, chỉ Studio gọi được):

- **Projects for the phone:** danh sách dự án được tạo chat, mở lại chat cũ, giao việc và trả lời AI từ điện thoại. Nút **Allow «dự án đang mở»**; mỗi repo git một dòng, các worktree của nó tính chung. Bỏ dòng thì tạo và mở lại chat, giao, trả lời và đẩy lên GitHub đều hết; xem và dừng việc thì luôn được.
- **Messages to chats:** nhắn và trả lời câu hỏi trong chat thường; cùng với danh sách dự án ở trên thì tạo và mở lại được chat (T-327.5). Mặc định bật (user chọn 2026-12-24), cho phép dự án không đổi nó. Tắt thì app ẩn ô nhập, thẻ câu hỏi chỉ để đọc; xem và **Stop** vẫn được. App hỏi lại (`core.info`) mỗi khi nối lại, hiện lại hay mở chat.
- **Approve commands** (T-327.4): xem **Duyệt lệnh và sửa file**. Áp cho mọi chat đang mở, không phụ thuộc **Messages to chats**.
- **PIN for GitHub** (T-280.14): 6–12 chữ số, không nhận dãy một chữ số hay dãy liên tiếp. Chưa đặt thì điện thoại không đẩy được gì. Sai 5 lần thì khoá, hàng này nói rõ; đặt PIN mới là mở. Có PIN (kể cả đang khoá) thì có nút **Remove PIN…** (T-319), hỏi lại bằng `ConfirmDialog`: gỡ xong hàng về như chưa đặt, điện thoại chỉ mất việc đẩy lên GitHub, giao việc và nhắn tin giữ nguyên. Lúc gõ thì đọc được (đây là máy của user, gõ nhầm chỉ lộ ra trên điện thoại), lưu xong thì không xem lại được.
- File hỏng: không dự án nào, không nhắn được, không PIN, không bị ghi đè. Settings nói rõ và có **Reset**; reset xong thì nhắn chat vẫn tắt, PIN phải đặt lại.

## Giao diện (T-327.2)

Nền xám đậm hoặc trắng, viền mỏng, nút chính trắng phẳng, không quầng sáng (nền sáng: đen), nút phụ xám. Bản mẫu và lý do: `todo/tasks/archive/T-327-phone-redesign/README.md`. Màu ở `styles.css`, icon ở `marks.tsx`.

- **Màu chỉ dùng khi có nghĩa**, và mỗi nghĩa còn có hình hoặc chỗ đứng riêng:
  - Chấm bên trái dòng: vàng = chờ bạn (việc nền đã kết thúc mà cần bạn: tới khi mở xem) · xám nhấp nháy = đang chạy · xanh lá = xong, chưa xem · đỏ = lỗi, chưa xem · vòng rỗng = đã dừng, chưa xem · không chấm = đã xem.
  - Icon PR bên phải: xanh lá = đang mở · xám nét đứt = nháp · tím = đã gộp · đỏ = đã đóng; nhiều PR thì kèm số, icon theo PR còn mở, không có thì PR mới nhất.
  - Trong thẻ: tròn vàng `!` = chờ duyệt hoặc cần bạn xem, bong bóng vàng `?` = AI hỏi, tam giác vàng = nên xem.
- **Nút khuyến nghị luôn ở đầu, bên trái**, kể cả trong hộp hỏi lại (khác Studio: Cancel trước). Vùng chạm tối thiểu 44px. Thẻ và nút không kéo hết chiều ngang.
- **Sáng, tối** (`look.ts`): theo điện thoại tới khi user chọn trong Settings của app; lưu ở `localStorage` `silence.remote.look`. Thanh trên cùng (`theme-color`) đổi theo.
- **Hai thứ tiếng** (T-327.3): theo ngôn ngữ của điện thoại (tiếng Việt, còn lại là tiếng Anh) tới khi user chọn ở hàng **Language** / **Ngôn ngữ** trong Settings của app; lưu ở `silence.remote.lang`, đổi là thấy ngay, cả thông báo. Nhãn trích trong trang này là chữ bản tiếng Anh.
  - Chữ của app ở `text.ts`, mỗi khoá đủ hai thứ tiếng; chữ dùng chung với Studio lấy từ bảng của Studio, bản Việt ở `studioText.ts` (thiếu thì hiện tiếng Anh). `i18n.ts`: `t`, `useLang`. Không viết chữ thẳng trong component: `i18n.test.ts` bắt.
  - Service worker không đọc được `localStorage`: ngôn ngữ nằm trong địa chỉ của nó (`sw.js?lang=vi`).
  - Tên nút của Studio giữ tiếng Anh (Remote control, Approve commands…), vì Studio chỉ có tiếng Anh.
  - Tiêu đề rủi ro trên thẻ quyền: tiếng Việt là câu của lõi, tiếng Anh tra theo mã (`risk.code`) như Studio.
  - **Chưa dịch** (chữ lõi hay chương trình khác viết): chi tiết của việc nền (vd. "it used 5 of 4 GB"), loại bí mật trong thẻ GitHub, nhật ký hoạt động, câu nguyên văn của git và GitHub, mô tả trong manifest.
- Lệnh trong thẻ hiện đủ, xuống dòng, không cắt: đoạn cuối có thể là đoạn nguy hiểm.

## Trang chính (`Home.tsx`, logic `homeState.ts`)

- **Needs you:** mỗi lúc một thẻ; `1/2` để sang thẻ kế. Gồm câu hỏi, thẻ quyền, plan của mọi chat đang mở (kể cả chat chưa mở trên điện thoại), việc nền đang tạm dừng, và việc nền đã kết thúc mà cần bạn. Thẻ đang xem không bị đổi khi có thẻ mới.
  - Câu hỏi đơn, một lựa chọn, tối đa 4 phương án: bấm là trả lời; phương án AI khuyên đứng đầu. Còn lại, hoặc bấm **Other…**: mở chat.
  - Việc nền tạm dừng (T-355): dừng để hỏi (`reason: "question"`) thì `?` và "A background job asks you something"; dừng vì lý do khác (hạn mức, mất mạng, hết đăng nhập…) thì `!` và "A background job waits for you". Như `JobStatus` của Studio.
  - Việc nền đã kết thúc mà cần bạn (`needs_you`, vd. hết 4 giờ; T-357): chấm vàng "Needs you" và thẻ `!`, như Studio; mở xem rồi thì hết chấm, hết thẻ và không còn đứng đầu danh sách. Câu hỏi của việc đã kết thúc không trả lời được nữa nên cũng là `!`.
  - Thẻ quyền: **Allow** / **Deny** ngay trên thẻ, xem **Duyệt lệnh và sửa file** dưới đây. Plan: chỉ xem, nhận ở máy tính.
- **Chats and jobs:** một danh sách cho chat đang mở trong lõi và tối đa 20 việc nền. Việc chờ hoặc đang chạy đứng trước, rồi theo giờ mới nhất. Chat đang chạy có nút **Stop** ngay trên dòng.
- **Đã xem hay chưa** do điện thoại nhớ (`silence.remote.seen`): mở chat hay việc là đã xem. Thứ kết thúc trước lần mở app đầu tiên không tính là mới.
- **Earlier chats (n)**: đóng sẵn; chat của lần chạy trước, chưa mở trong lõi. Bấm là đọc được lịch sử, gửi một tin là mở lại: mục **Chat mới và chat cũ**. Tối đa 20 hàng; phần còn lại, và chat không có gì để nhận ra, chỉ đếm.
- Tên: tên chat → dòng đầu của tin đầu tiên (`first_message`, lõi che bí mật rồi cắt 40 ký tự; Codex và agy không tự đặt tên chat) → "Untitled chat".
- **Tin chưa gửi được** (T-327.6): chat còn tin bị giữ lại, trừ khi vì user bấm Dừng, thành một thẻ "1 message was not sent" và nằm trong danh sách, kể cả chat không còn mở trên máy tính.
- **Nút Computer** ở góc phải trên: mục **Dừng tất cả**.
- **Ô ở đáy:** tạo chat mới (mục **Chat mới và chat cũ**). **Search** lọc theo tên, ở ngay trên điện thoại.
- Hỏi lõi: `session.states` và `job.list` mỗi 5 giây khi đang hiện trên màn hình; `session.list` đọc mọi chat trên đĩa nên chỉ hỏi khi có chat đổi trạng thái, khi nối lại và khi app hiện lại.
- Mất kết nối: chấm xám, "Offline", giờ thấy lần cuối; mọi nút gửi đi đều tắt, danh sách vẫn đọc được.
- **Settings của app** (`Settings.tsx`, bánh răng): sáng/tối, ngôn ngữ, thông báo, điện thoại được làm gì (chỉ xem; đổi trong Studio), cách bật VPN On Demand (chỉ iPhone), Unpair.

## Chat mới và chat cũ (T-327.5)

Chỉ trong dự án đã cho phép, và khi **Messages to chats** bật. Quyền và vì sao: [security/permissions.md](../security/permissions.md) → Chế độ quyền.

- **Ô ở đáy trang chính** (`NewChat.tsx`): chạm vào thì trên ô hiện dự án (có từ hai dự án thì chọn, app nhớ lần trước), nút **As a background job** và một câu nói chat làm trên file thật ở chế độ Auto. Gửi là lõi tạo chat, chạy lượt đầu, app mở chat đó; chat hiện ngay ở thanh bên của Studio đang mở dự án đó.
  - Chưa cho phép dự án nào: nói phải bật ở đâu, hỏi lại mỗi 5 giây. **Messages to chats** tắt: ô chỉ còn giao việc nền.
  - Mất kết nối giữa lúc gửi: như giao việc nền (`sendOnce.ts` dùng chung): tự gửi lại trong 2 phút, ngoài ra thì **Send again**; cùng `request_id` nên không thành hai chat. Chữ đang gõ còn nguyên khi iPhone đóng app.
  - Chat đã tạo mà tin đầu không chạy được: mở chat đó, chữ nằm sẵn trong ô, kèm lý do.
- **Chat bị ngắt giữa chừng (T-359):** 5ilence biến mất giữa lượt thì chat nằm ở danh sách chính, kể cả khi chưa mở trên máy tính, với chữ "Bị ngắt giữa chừng", tới khi có tin mới (tối đa 14 ngày). Trong chat có nút **Chạy tiếp**: gửi tin "Làm tiếp từ chỗ bị ngắt." như một tin bình thường, nên mở lại chat ở đúng chế độ ghi trên ô nhập. Tắt **Messages to chats** thì chỉ còn chữ, không có nút.
- **Chat dừng vì hết hạn mức (T-415.1):** nằm ở danh sách chính, kể cả khi chưa mở trên máy tính: "Hết hạn mức · tự chạy tiếp lúc 15:02". Trong chat có nút **Chạy tiếp** (gửi tin như nút của chat bị ngắt, theo **Messages to chats**) và **Không tự chạy** (luôn bấm được, như Stop).
  - **Đổi AI (T-415.5, `remote/LimitBar.tsx`):** mỗi AI khác một nút, **Chạy tiếp bằng Codex · còn 62%**, thứ tự và số như Studio (`switchOrder.ts`; hỏi lõi mỗi 30 giây khi màn hình hiện). Hạn mức chưa mở lại thì các nút này đứng trước, nút đầu nổi bật; đã mở lại hoặc không rõ giờ thì **Chạy tiếp** đứng trước. Không hiện khi tắt **Messages to chats**, chat ở Bypass, hay còn tin đang chờ.
  - Bấm là làm tiếp luôn trong chat đó, model mặc định của AI mới; Studio đổi theo. Mất mạng thì gửi lại như một tin, lõi chỉ nhận một lần. Bị từ chối thì hiện lý do, chữ của nút không rơi vào ô nhập.
- **Chat cũ:** mở ra thì đọc lịch sử, chưa có gì chạy. Trên ô nhập ghi tin gửi đi sẽ mở lại nó ở chế độ nào: đúng chế độ quyền và chế độ làm việc cũ; cũ là Bypass hoặc không rõ thì Manual. Dự án không còn được phép, hoặc thư mục không còn: chỉ có lý do, không có ô.
- Chat có từ trước khi lõi ghi `chat.jsonl` thì lịch sử trống, vẫn mở lại được.
- AI, model và effort: theo mặc định của Studio. Đổi trong Studio.

## Tin chờ (T-327.6)

Mọi tin từ điện thoại vào hàng của lõi trước (`packages/core/src/sessions/waiting.ts`, ghi ở `<dữ liệu lõi>/waiting/<chat>/`), rồi mới tới AI. Không chen ngang lượt đang chạy (user chọn 2026-12-26).

- **Chat rảnh:** gửi ngay. Không chạy được thì tin ra khỏi hàng, điện thoại giữ chữ và ảnh trong ô, kèm lý do.
- **Lượt đang chạy, hoặc hết chỗ chạy:** tin nằm dưới đoạn chat, viền đứt, ghi "Goes out when this turn is over" (hoặc "…when a slot is free"), nút **×** để bỏ. Lượt xong thì gửi một tin, mỗi tin một lượt, đúng thứ tự; nhiều chat cùng chờ thì tin cũ nhất trước. Tối đa 10 tin mỗi chat.
- **Studio** hiện cùng danh sách ngay trên ô nhập (`WaitingMessages.tsx`), bỏ và gửi được. Studio không có hàng chờ cho tin của chính nó.
- **Bị giữ lại** (`held`), không tự gửi nữa, có lý do cùng nút **Send now** / **Remove**:

| Khi | Tin đang chờ |
| --- | --- |
| Lượt trước lỗi, hết quota, hoặc chính tin đó không chạy được (vd. AI không nhận ảnh) | Giữ tất cả, nói lý do |
| User bấm **Stop**, ở đâu cũng vậy, hay **Stop everything** | Giữ những tin đã gửi trước đó; tin gửi sau khi bấm thì đi khi lượt dừng xong |
| Lượt trước để lại một plan chờ duyệt | Giữ: tin đó không được viết để trả lời plan |
| Đóng chat, lõi khởi động lại | Giữ; **Send now** mở lại chat như gửi tin vào chat cũ |
| Tắt **Messages to chats** hoặc Remote control, ngắt hay ghép điện thoại khác | Giữ; công tắc được hỏi lại đúng lúc tin sắp đi |
| Chat đang ở Bypass lúc tin sắp đi | Giữ |

- **Nút đổi AI và nút trả lời nhanh không vào hàng này.** Hết chỗ chạy thì lượt chờ trong lõi, tới phiên được xét lại quyền (T-429, [permissions.md](../security/permissions.md)). Bị huỷ thì chat hiện lý do, bấm lại được.
- **Thẻ quyền, câu hỏi đang chờ:** tin không trả lời thay thẻ; nó chờ hết lượt.
- **Studio gửi cùng lúc:** một lượt chạy trước, tin của điện thoại đi sau.
- **Mất mạng lúc gửi:** app tự gửi lại đúng tin đó trong 2 phút (`sendOnce.ts`), sau đó có **Send again**. Tin đang gửi hiện ngay dưới đoạn chat ("Sending…"), ô nhập trống để viết tiếp. Rời chat hay app bị đóng giữa chừng thì tin và chữ trong ô còn nguyên (`drafts.ts` → `SayDraft`), chờ user bấm gửi lại. Cùng `request_id` nên lõi chỉ nhận một lần, cả khi lõi vừa khởi động lại. Sửa chữ hay ảnh thì thành tin khác.
- Tin chờ nằm nguyên văn trên đĩa cho tới khi AI nhận hoặc user bỏ (`chat.jsonl` thì vẫn che bí mật như trước).

## Nút + (T-327.6)

`Add.tsx`, ở cả khung chat và ô tạo chat. **Photo**, **Command** (đặt `/` vào ô), **Run tests**, **Commit and open PR**, **Summarize chat**.

- **Run tests**, **Summarize chat** gửi ngay một tin thường bằng ngôn ngữ của app; chữ đang gõ trong ô giữ nguyên. **Commit and open PR** chỉ điền vào ô để user bấm gửi; lệnh push của AI vẫn qua thẻ duyệt như mọi lệnh. Ở trang chính mọi mục đều chỉ điền vào ô, không có Summarize.
- **Ảnh** (`images.ts`): tối đa 4 ảnh một tin. App vẽ lại từng ảnh trước khi gửi: cạnh dài 1600px, JPEG (PNG khi nhỏ), tổng tối đa 3 triệu ký tự, nên vị trí chụp trong file ảnh không đi theo. Trình duyệt không mở được ảnh (vd. HEIC trên Android) thì nói rõ. AI không nhận ảnh thì lõi trả `no_images`, ảnh và chữ còn trong ô. Việc nền không nhận ảnh.
- Ảnh từ điện thoại được đánh số nối tiếp cả chat như ở Studio, lúc tin đi ra (T-372.16). Bong bóng trên điện thoại chỉ ghi có mấy ảnh: lõi không giữ ảnh trong lịch sử chat.
- App bị đóng khi ảnh chưa gửi: chữ còn, ảnh mất, app nói phải thêm lại.

## Dừng tất cả (T-327.6)

Nút **Computer** ở trang chính mở bảng: bao nhiêu việc chờ bạn, bao nhiêu đang chạy, nút **Stop everything** (hỏi lại một lần) → `core.stop_all`.

- Dừng mọi chat đang chạy hay xếp hàng và việc nền đang chạy. Tin chờ được giữ lại, không gửi. Việc nền đang **tạm dừng** thì để nguyên: nó không chạy gì, và dừng nó là kết thúc hẳn.
- Lõi chờ tối đa 10 giây; cái nào chưa dừng thì app nêu tên. Bấm lại được.
- Không cần công tắc nào, như **Stop**.

## Việc vắng mặt (T-280.10, T-280.7)

- Nằm chung danh sách với chat ở trang chính, dòng ghi **Background · …** (chữ "việc nền" trên điện thoại = việc vắng mặt). Bấm vào: đang chạy thì có bước, thời gian, tiêu chí, hoạt động gần nhất, nút **Stop…** (hỏi lại một lần); xong thì kết quả theo đúng thứ tự của Studio ([jobs.md](jobs.md) → Kết quả), các file nằm trong một dòng `Edited 3 files +128 −14` mở ra mới thấy, diff từng file bấm mới tải, không tô màu. Diff không khớp số dòng thì nói không hiện được, như Studio.
- App hỏi lại `job.list`, `job.get` mỗi 5 giây khi đang hiện trên màn hình; lõi không đẩy `job.changed` cho điện thoại.
- **Giao việc** (`JobForm.tsx`; chạm ô ở đáy trang chính rồi **As a background job**, chữ đã gõ thành Goal): dự án → AI (Claude mặc định, Codex hoặc Antigravity, T-280.5) → tình trạng của AI đó → Goal, 1–5 tiêu chí. Vì user không thấy máy tính, tình trạng nói việc sẽ bắt đầu từ nhánh và commit nào, commit đó đã ở GitHub chưa (theo lần fetch cuối, chỉ là gợi ý), bao nhiêu file chưa commit ở lại. Bận vì việc khác thì có **Show that job**, hỏi lại mỗi 5 giây.
  - **Model và effort** theo việc gần nhất của dự án đó với cùng AI; bỏ dấu tích thì dùng mặc định của AI. Đổi sang model khác thì giao một việc ở Studio trước.
  - **Mất kết nối giữa lúc giao:** app tự gửi lại đúng yêu cầu đó khi có mạng lại, trong 2 phút và khi trang chưa tải lại. Ngoài ra thì hiện "This may not have been sent" và **Send again**. Mỗi yêu cầu có mã (`request_id`), lõi không chạy nó hai lần; sửa chữ nào thì thành yêu cầu mới.
- **Việc tạm dừng:** AI hỏi thì có ô trả lời và **Answer and continue**; còn lại **Continue**; cả hai có **End…** (hỏi lại một lần). Câu trả lời đi kèm lần hỏi đang thấy, nên không rơi nhầm vào câu hỏi sau. Hết đăng nhập AI thì phải đăng nhập ở máy tính trước.
- **Bản nháp** (`drafts.ts`, `localStorage`): đề bài theo dự án, câu trả lời theo lần hỏi; còn nguyên khi iPhone đóng app nền.
- Lõi trả lỗi bằng **mã**, câu chữ ở `text.ts` (`no.<mã>`, tra bằng `jobErrors.ts`): câu của lõi có tên thư mục trên máy.
- Không có: tạo nhánh, bỏ việc (làm ở Studio). Việc **Needs you** đã kết thúc hẳn: app chỉ người dùng về Studio → **Use as new job**.
- Đang chờ hạn mức của AI, chờ mạng hay AI quá tải (T-280.11): cùng câu với Studio, có giờ hạn mức có lại hoặc giờ thử lại; vẫn dừng được.
- **Che bí mật** (`packages/core/src/jobs/phone.ts`): lõi chỉ gửi các field đã chọn (không có tài khoản AI, thư mục, ref), mọi chuỗi qua bộ che rộng hơn bộ của nhật ký, diff che theo từng dòng nên số dòng không đổi. File có tên trong `secret_patterns` (`.env`, `*.pem`…) không gửi diff. Còn hở: mật khẩu không theo mẫu nào (`const p = "abc"`).

### Đẩy lên GitHub (`JobPush.tsx`, T-280.14)

Thẻ **GitHub** ở đầu kết quả, khi việc đã kết thúc hẳn. Lõi chặn gì và vì sao: [security/permissions.md](../security/permissions.md) → Việc vắng mặt.

1. **Open draft PR…** gọi `job.push_check`, chưa gửi gì. Thứ tự và câu chữ như Studio ([jobs.md](jobs.md) → Đẩy lên GitHub): repo (nhãn **công khai**), nhánh, nhánh đích, commit PR hiện thêm, chữ của PR **nguyên văn**, workflow có thể chạy ngay. Thêm một câu cố định: chỗ diff trên app hiện `[REDACTED]` và file app không hiện được vẫn lên GitHub nguyên văn.
2. Chỉ duyệt được ở Studio, app nói vì sao và kể tên: commit của user chưa ở GitHub, file tự chạy, quá 300 file. Có chữ giống mật khẩu, không nối được GitHub… thì như Studio, có **Check again**.
3. Ô **PIN from Studio**: bàn phím số vẽ trong trang (không bật bàn phím của điện thoại), chữ bị che, không phải ô mật khẩu để điện thoại không mời lưu. Hỏi mỗi lần, gửi xong là xoá khỏi ô, không lưu ở điện thoại. Sai thì nói còn mấy lần; khoá hay chưa đặt thì chỉ về Studio, không có ô.
4. Đẩy xong hay hỏng, thẻ đọc từ hồ sơ việc nên mất kết nối giữa chừng vẫn biết. Năm trạng thái, xét theo thứ tự: đang đẩy (`pushing`, hỏi lại mỗi 5 giây) · xong, có link PR · nhánh đã lên mà chưa có PR · hỏng, vì sao (`push_error`) · không rõ (lõi tắt giữa chừng: có `push` mà không gì khác) → **Look again**, lần xem đó hỏi GitHub.

Mất kết nối giữa lúc đẩy thì yêu cầu vẫn có thể tới muộn: app không nói "chưa đẩy gì", mà hỏi lại mỗi 5 giây trong một phút. Đẩy hỏng thì lý do nguyên văn của git và GitHub nằm ở **What the AI said and did**, đã che; lần xem hỏng thì phải xem ở Studio.

## Duyệt lệnh và sửa file (T-327.4, T-327.7)

`Permission.tsx`, dùng ở trang chính và trong chat. Mức do lõi quyết lúc tạo thẻ: `packages/core/src/permissions/approval.ts`.

- **Allow** chạy đúng bước đó, một lần, một chạm, không PIN (user chọn 2026-12-25), kể cả lệnh xoá hay push. Không có "luôn cho phép". Cần công tắc **Approve commands** trong Studio (`phone.json` → `approve`, mặc định tắt).
- **Deny** luôn bấm được, như nút Stop.
- **Chỉ duyệt ở máy** (`computer`), app nói lý do và chỉ còn Deny: chặn cứng, thẻ đếm ngược, chat Bypass; MCP và công cụ mở trình duyệt hay app; lệnh chạy ngoài thư mục của chat; chữ bị che, có ký tự ẩn, quá 2.000 ký tự hay 60 dòng. Lý do chung: chỉ duyệt được thứ điện thoại hiện trọn.
- **Sửa file** (`permissions/phoneChange.ts`): thẻ có tên file, `+2 −1` và thay đổi. Tới 24 dòng thì hiện hết, **Allow** ngay dưới. Dài hơn thì hiện 14 dòng đầu và nút **See all to allow**: mở toàn màn hình, **Allow** nằm sau dòng cuối. Chỉ duyệt ở máy, mỗi loại một câu lý do:

| Mã | Khi nào |
| --- | --- |
| `edit` | Lõi không chắc file sẽ thành gì: đoạn cần thay không có trong file, file không phải UTF-8 hay quá 512 KB, đổi tên file, notebook, Claude chỉ xoá chữ ngay trước chỗ xuống dòng (có thể mất cả dấu xuống dòng), agy không gửi nội dung, kiểu xuống dòng của các dòng khác cũng đổi |
| `folder` | Ngoài thư mục của chat, hoặc đi qua một liên kết. Không gửi nội dung, kể cả khi thẻ chỉ duyệt ở máy vì lý do khác (chặn cứng, đếm ngược, Bypass, `edit`; T-361) |
| `runs` | File tự chạy, khai báo gói cài hay cấu hình build và lệnh kiểm: danh sách của `jobs/watch.ts` (xét từ gốc repo), thêm `.git`, `node_modules`, `conftest.py` |
| `secret` | Có chỗ bị che, hoặc tên file thuộc loại chứa bí mật (khi đó không gửi nội dung) |
| `long` | Quá 120 dòng (tính cả 3 dòng xung quanh) hay 8.000 ký tự |
| `hidden` | Có ký tự không hiện ra được |

- Dùng được với cả ba AI. File bị ai đó đổi trong lúc thẻ chờ thì không ghi gì, như ở Studio (T-274).
- App nói `shown: true` khi cho phép sửa file. Trang mở từ trước bản này không hiện thay đổi, nên lõi từ chối và bảo mở lại app.
- Kiểu xuống dòng và dòng trống cuối file không hiện.
- Lệnh hiện trọn, không cuộn riêng, nút nằm dưới. Chữ mô tả do AI viết không hiện. Lệnh chạy ở thư mục con thì có tên thư mục (Claude: thư mục mà shell của nó đang đứng, `ToolCall.at`).
- Thẻ mới hiện ra, hay thẻ dịch lên chỗ thẻ khác, thì **Allow** mờ 0,6 giây: cú chạm dành cho thẻ trước không rơi vào thẻ chưa đọc.
- Đã trả lời ở máy trước thì lời từ điện thoại không có tác dụng: thẻ biến mất, app nói "Your tap changed nothing".

## Thông báo

- Máy tính gửi thẳng tới dịch vụ đẩy của trình duyệt (Google, Apple, Mozilla, Microsoft), nội dung mã hoá, chỉ là một trong bảy chữ `done` / `need` / `fail` / `chat` / `halt` / `acct` / `test`. Dịch vụ đẩy biết lúc nào có thông báo, không biết nó nói gì. Không có tên việc.
- **Khi nào:** việc xong, cần bạn (kể cả tạm dừng), hoặc hỏng. Lõi tự chết giữa việc lần đầu thì việc tự làm tiếp nên không gửi; lần hai thì gửi "cần bạn". Không gửi khi bắt đầu chờ hạn mức hay chờ mạng, khi user bấm dừng hay thoát Studio. Gửi cả khi user đang ngồi ở máy.
- **Chat chờ bạn** (T-327.4): thẻ quyền, câu hỏi hay plan chờ quá 60 giây thì gửi `chat`; trả lời trước đó thì không. Vài thẻ cùng lúc là một thông báo. Bấm vào mở trang chính. Không đè tin về việc vắng mặt; mất mạng thì gửi lại khi vẫn còn chat chờ, không giữ qua lần tắt lõi.
- **Có chat bị ngắt (T-359):** 5ilence mở lại được 1 phút mà chat vẫn chưa được làm tiếp thì báo "Có chat bị ngắt giữa chừng. Mở ra để cho chạy tiếp.", một lần cho mỗi lượt bị ngắt (`cut-off.json`, ghi khi dịch vụ đẩy đã nhận), kể cả khi do user bấm Quit. Hiện cạnh thông báo khác, không thay chúng; bấm vào mở màn hình chính.
- **Tài khoản cần xác minh (T-417):** Google đòi xác minh tài khoản Antigravity mà sau 60 giây chưa ai bấm Verify hay Check ở máy tính thì gửi `acct`, một lần cho mỗi lần bị đòi, không kèm email. Bấm vào mở màn hình chính. Trong chat: lý do, "làm trên máy tính", và **Try again** gửi lại đúng tin vừa hỏng mà điện thoại này đã gửi. Không có nút khi tin gửi từ Studio, có ảnh hay có `[REDACTED]`, vì điện thoại không giữ bản gốc; cũng không khi tin đó đang bị giữ ở danh sách chờ, nơi đã có nút Send.
- **AI chưa đăng nhập (T-437.2):** một dòng trên ô nhập, ở chat và ở chat mới khi bắt đầu viết: AI nào, và đăng nhập trên máy tính ở Settings → Accounts. Vẫn gửi được. Lỗi `auth_required` trong chat cũng nhắc như vậy. Không đăng nhập từ điện thoại. Lõi không báo thay đổi cho điện thoại, nên app đang mở thì hỏi lại mỗi 60 giây, còn AI chưa đăng nhập thì mỗi 15 giây.
- **Không thể có thông báo** khi máy tắt, mất điện hay 5ilence đã đóng: không còn gì chạy để gửi. Thẻ Notices nói rõ điều này. Mất mạng thì lõi gửi lại tới 12 giờ, kể cả sau khi mở lại; thông báo mới thay thông báo đang chờ.
- **Một điện thoại:** bật ở máy khác thì máy trước hết nhận. Ghép máy mới hay **Disconnect phone** thì xoá đăng ký; Phone access tắt thì không gửi. **Unpair** huỷ đăng ký ở cả hai phía.
- Thẻ **Notices** nằm trong Settings của app: đang bật và không lỗi thì là một dòng, mở ra mới thấy lời nhắc và nút; còn lại là thẻ đầy đủ. Chọn một lần cho mỗi lần vào, để nút không chạy khỏi ngón tay; dòng đó tự mở khi có gì sai, không tự đóng. Chưa bật thì cuối trang chính có một dòng dẫn tới.
- Thẻ **Notices** (`notices.ts` → `inTheWay`) nói từng thứ đang vướng: chưa phải địa chỉ https, iPhone chưa thêm vào màn hình chính, trình duyệt không hỗ trợ, bị chặn trong cài đặt. Đang bật thì có **Send a test** / **Turn off**; hãng từ chối thì hiện nguyên lý do. Studio → Settings → Phone có một dòng trạng thái và lỗi gần nhất.
- Bấm thông báo → mở việc **kết thúc gần nhất** (`#jobs`, hoặc tin từ service worker khi app đang mở).
- Mỗi lần nối lại, app so đăng ký của mình với lõi (`push.status`): lõi quên thì gửi lại, khoá khác hay đăng ký đã chết thì huỷ và hiện **Turn on**.

## Thay đổi của một lượt (T-327.7)

`Changes.tsx`. Dưới câu trả lời của mỗi lượt có một dòng `Edited 3 files +18 −4`; mở ra là danh sách file, bấm file mới tải thay đổi (`session.turn_diff`). Không có code nào hiện trước khi bấm. Quá 24 dòng thì hiện 14 dòng đầu và nút **Full screen**; việc nền dùng chung phần này.

- Nguồn là bản ghi `turn_files` của lõi (so hai điểm hoàn tác đầu và cuối lượt), nên gồm cả file do lệnh, chat khác hay chính user sửa trong lúc đó. Thư mục không phải git thì không có dòng này.
- **Worth a look** ("Nên xem"), tam giác vàng, đứng trên dòng đó và chỉ hiện khi có. Lõi dò theo tên file và loại thay đổi (`sessions/phone.ts` → `lookWhy`), không gọi model: file tự chạy hoặc là liên kết · file khai báo gói cài · test bị sửa hoặc bỏ (test mới thì không) · file bị xoá. Những file đó đứng đầu danh sách. Dò theo tên nên có thể sót.
- Máy tính chỉ giữ thay đổi của 20 lượt gần nhất; lượt cũ hơn, và lượt chép sang khi tách chat, chỉ còn danh sách. Lượt có từ trước bản này không có số dòng.
- Che bí mật xét cả file trước và sau, nên chìa khoá có dòng mở đầu nằm ngoài đoạn hiện ra vẫn bị che. File tên như `.env` không gửi nội dung.
- Ai đọc được lịch sử chat thì xem được: chat đang mở, hoặc chat đã đóng trong dự án được phép.

## Các bước AI đang làm (T-327.7)

Danh sách của T-348 ([status.md](status.md) → Danh sách bước), đã che bí mật. Khi lượt đang chạy, dòng trạng thái là `3/5 · Viết test`, bấm mở cả danh sách (`Steps.tsx`): câu mở đầu, dấu như Studio, giờ từng bước, việc đang làm nằm dưới bước đang chạy (T-396; việc đã làm trong từng bước không gửi sang điện thoại); trang chính ghi `Working · 3/5 · …`. Chờ mạng, chờ chỗ chạy hay có thẻ đang chờ thì hiện điều đó thay cho bước. Lượt xong thì dòng này mất.

## Thẻ lệnh (T-394)

Lệnh AI đưa cho user (khối code một dòng, nhãn shell) là thẻ có nút **Let the AI run it** và Copy (`CommandCard.tsx`). Điện thoại không chạy lệnh: nút hỏi lại rồi gửi AI một tin thường nhờ chạy, nên lệnh đi qua quyền của chat như mọi lệnh của AI. Chỉ có nút khi gửi tin được ngay (như nút trả lời nhanh). `terminal.*` không nằm trong `REMOTE_ALLOW`.

## Khung chat

- Mở chat: `session.create {reopen_session_id}` rồi `session.history`. Lịch sử là nguồn chính: tải lại khi `done`, khi nối lại và khi app hiện lại; sự kiện trực tiếp chỉ vẽ lượt đang chạy (`chatState.ts`).
- Dòng: tin user (bong bóng phải), câu trả lời AI (Markdown như Studio: không HTML thô, không tải ảnh, chỉ mở link http(s)), lỗi. Các lệnh AI chạy liền nhau gộp thành một dòng `5 steps, 1 failed`, mở ra mới thấy từng lệnh (`blocks`); lệnh đang chạy hiện ở dòng trạng thái cuối chat (`toolNow`).
- Lượt đang chạy mà ô nhập có chữ hay ảnh thì có cả **Stop** và **Send** (tin vào hàng, mục **Tin chờ**), không nút nào thay chỗ nút kia: bấm để gửi mà thành dừng là mất việc.
- Lượt gửi từ điện thoại chạy AI · model · effort và review đang chọn ở Studio cho chat đó (Studio gửi `session.turn_defaults` khi bộ chọn đổi), kể cả khi Studio chưa gửi lượt nào. Dòng **Next turn: Claude · Opus · High** trên ô nhập nói trước điều đó (`next` của `session.history`, rồi sự kiện `next_turn`); chỉ xem, đổi ở Studio. Ẩn khi lượt đang chạy hay chờ, vì tin đang chờ giữ lựa chọn lúc gửi. Tên và tính năng của AI lấy từ `ai.list` (hỏi khi nối, khi app hiện lại, khi đổi trang; T-367.3).
- Tin kế khiến AI đọc lại cả chat dài (T-387): một dòng ngay trên **Next turn** nói lý do và số token, cùng luật với dải nhắc của Studio (`renderer/cacheNotice.ts`, từ `cache` của `session.history`). Không có nút: tóm tắt và đổi model làm ở Studio.
- AI của chat đã bị bỏ, hoặc phải kiểm lại ở Studio (T-367.3, T-367.8; điện thoại không được báo là cái nào): dòng đó thành "… can't be used now. Send the next message from Studio: it says why, or lets you pick another AI.", không gửi được; app hỏi lại mỗi 5 giây tới khi chat đi tiếp ở Studio. AI không nhận ảnh: dòng **Photo** mờ và ghi lý do, ảnh có sẵn thì chặn gửi.
- Lượt gửi từ Studio không có `user_prompt`: điện thoại biết nó đang chạy từ sự kiện đầu tiên.
- Gửi: không vẽ trước; bong bóng đến từ sự kiện `user_prompt`, hoặc `waiting` khi tin phải chờ. Lịch sử tải ngay sau `done` có thể chưa có tin vừa đi: `fromHistory` giữ bong bóng đó theo `request`. Đang có lượt chạy → nút **Stop** (`session.abort`). Lượt của Studio chờ slot → "Waiting for a free slot…".
- Dòng "Working…" của lượt đang chạy đổi thành "No connection. Trying again (attempt 3)" hoặc "The AI is overloaded. Trying again (attempt 3)" khi Claude tự thử lại (sự kiện `retrying`, `runLine`; cùng chữ và điều kiện với Studio: [status.md](status.md)). Về "Working…" khi Claude chạy tiếp, khi bấm **Stop**, hay khi đang chờ user trả lời câu hỏi hoặc duyệt quyền; mất khi lượt kết thúc. Lịch sử không giữ dòng này: mở lại chat, nối lại hay app hiện lại giữa chừng thì là "Working…" tới lần thử kế.
- Câu hỏi của AI: thẻ với nút lựa chọn, ô Other, **Send answer** / **Skip** (`session.answer`, cùng định dạng `questionAnswers` của Studio). Trả lời ở Studio thì thẻ trên điện thoại đóng (`question_resolved`); lõi tự đóng thẻ (Dừng, lượt kết thúc) cũng gửi `question_resolved`, và thẻ quyền hết hạn gửi `permission_expired` (T-193).
- **Nút trả lời nhanh (T-390):** `Replies.tsx`, dưới câu trả lời cuối, cùng dữ liệu và luật với Studio ([chat.md](chat.md) → Nút trả lời nhanh). Lấy từ lịch sử (`offer` trong `chatState.ts`) nên hiện sau khi lượt đóng xong, cả khi lượt xong lúc điện thoại đang tắt. Nút cao ≥ 44px, câu khuyên đứng đầu, bên trái. Ẩn khi tắt **Messages to chats**, mờ khi mất kết nối.
  - Bấm là gửi `session.prompt` có `reply_to`; không bao giờ vào hàng **Tin chờ**. Mất mạng lúc gửi thì tự gửi lại như tin thường (cùng `request_id`, giữ `reply_to` cả khi iPhone đóng app); chat đã sang chuyện khác thì lõi từ chối (`reply_over`), app báo và không đổ chữ vào ô nhập.
- Thẻ quyền: cùng thẻ với trang chính (**Duyệt lệnh và sửa file**). Thẻ tắt khi đúng thẻ đó đóng (`permission_expired`); mở chat muộn vẫn thấy, vì lịch sử có các thẻ đang chờ (T-327.1).
- **Che bí mật (T-327.1):** mọi chữ của chat tới điện thoại đã che như việc vắng mặt; Studio vẫn thấy nguyên văn. Câu trả lời đang chảy tới **từng dòng**, không từng chữ, vì bí mật bị cắt đôi thì không nhận ra được. Câu hỏi có chữ bị che (`locked`) thì chỉ đọc, app bảo trả lời ở máy tính.
- **Kết nối chết mà không báo** (`client.ts`, T-280.7): app hỏi `core.ping` khi hiện lại, khi có mạng lại, và mỗi 10 giây trong lúc còn lệnh đang chờ. 5 giây không trả lời thì bỏ socket đó, báo lỗi cho mọi lệnh đang chờ và nối lại; lần sau chờ lâu hơn (20, 60 giây) để mạng chậm đang tải lịch sử dài không bị ngắt mãi. Đang gửi ảnh mà phần chờ gửi còn vơi đi thì tính là còn sống.
- Chấm kết nối ở thanh trên: xanh (open), vàng (connecting), xám (closed). Rớt kết nối thì thử lại sau 1, 2, 5, 10 s; app hiện lại hoặc có mạng lại thì thử ngay.

## Cài lên màn hình chính

`manifest.webmanifest` (standalone, icon 192/512) + meta Apple + `apple-touch-icon`. Service worker (`public/sw.js`) chỉ để hiện thông báo và để nói vì sao không mở được app (máy tính tắt, 5ilence đóng, Tailscale trên điện thoại tắt). Nó **không cache gì**, nên không có bản cũ lệch giao thức với lõi.

Icon (`src/remote/public/icon-*.png`, 180/192/512): số 5 của `apps/studio/resources/icon.png`, giữ nguyên, trên nền **Xanh đêm** (xanh băng ở giữa, xanh than ở viền; user chọn 2026-12-24). Nền phải đặc: icon trong suốt thì iPhone tô nền trắng. Bản dự phòng **Hồng đỏ đậm** nằm ở `apps/studio/resources/phone-icon-rose/`; muốn đổi thì chép ba file đó đè lên `public/`. iPhone có thể giữ icon cũ tới khi xoá app khỏi màn hình chính rồi thêm lại.

**Thanh trạng thái iPhone (T-191):** `apple-mobile-web-app-status-bar-style` là `default`, không dùng `black-translucent`. Với kiểu trong suốt, iOS làm trang thấp hơn màn hình đúng bằng thanh trạng thái (dải trống ở đáy, CSS không vẽ tới: [WebKit 313800](https://bugs.webkit.org/show_bug.cgi?id=313800)) và có bản phủ lớp mờ lên đầu trang ([301994](https://bugs.webkit.org/show_bug.cgi?id=301994)). iOS chỉ đọc thẻ này lúc thêm icon: đổi nó thì phải xoá app khỏi màn hình chính và thêm lại (tạo mã mới ở Studio, quét, làm theo ba bước, rồi bật lại Notices).

**Cỡ chữ ô nhập** tối thiểu 16px: nhỏ hơn thì iPhone phóng to trang khi chạm vào.

## Chưa có

Đổi AI/chế độ, đọc file bất kỳ (T-188), xem thay đổi của lượt đang chạy (chỉ có thẻ duyệt).
