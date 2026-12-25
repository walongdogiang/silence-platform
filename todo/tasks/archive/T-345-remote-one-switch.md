---
id: T-345
title: Một nút Remote control, 5ilence tự điều khiển Tailscale và ghép điện thoại bằng nút Allow
type: feature
status: done
phase: verify
area: [core, studio, docs]
size: M
model: opus
model-build: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-345-remote-one-switch
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Hỏi:** nút Remote Control như của app Claude có giúp tiện hơn và thay được việc quét mã cho điện thoại không.
- 🤖 **Trả lời:** Remote Control của Claude không thay được (T-182: chỉ cho Claude, không qua thẻ quyền và nhật ký của 5ilence); làm bản tương đương của 5ilence thì được.
- 👤 **Muốn:** "chỉ cần 1 nút bật, là app sẽ tự làm giúp người dùng kết nối"; điện thoại chỉ vào app bấm Connect; không phải tự vào Tailscale hay cấu hình.
- 🤖 **Đề xuất:** (1) giữ Tailscale, app tự điều khiển; (2) Tailscale Funnel, địa chỉ công khai; (3) máy chủ trung gian riêng.
- 👤 **Chọn:** "Giữ tailscale". Danh sách nhiều điện thoại "chưa cần thiết"; hỏi nhiều thiết bị cùng điều khiển một máy tính thì chặn hay cho phép.
- 👤 **Yêu cầu** (2026-12-26): bắt đầu làm; "thiết kế thuận tiện cho người dùng, UX/UI tốt, minimal, có thể tham khảo các app khác".
- Nguồn: chat về bảng Môi trường và Remote Control (phiên 525fdfb2) · 2026-12-26

## Mục tiêu

Hằng ngày user chỉ bật một công tắc ở Studio rồi mở app trên điện thoại là dùng được, không gõ lệnh, không chép mã, không tự mở Tailscale. Lần ghép đầu cần một lần **Allow** trên máy tính; các lần sau tự nối.

## Phạm vi

**Làm:**
- **Công tắc ở Studio** tự lo phần Tailscale: bật kết nối, `serve` cổng 47615, giữ chạy khi đóng cửa sổ, tự lấy địa chỉ (thay ô **Phone address** phải điền tay). Thiếu gì thì hiện đúng một nút (cài, đăng nhập, đồng ý bật HTTPS). Tắt công tắc thì gỡ `serve`, Tailscale để nguyên.
- **Ghép bằng Allow:** điện thoại bấm **Connect**, hiện một số; Studio hiện cùng số kèm **Allow** / **Deny**. QR chỉ còn chứa địa chỉ, không chứa mã.
- **Một điện thoại một lúc** (giữ như T-327.8): máy thứ hai xin ghép thì thẻ ở Studio nói rõ nó sẽ thay máy đang dùng; máy cũ giữ nguyên tới khi user bấm **Allow**.
- **Hướng dẫn lần đầu trên iPhone:** cài Tailscale, đăng nhập, VPN On Demand, thêm vào màn hình chính.

**Không làm:** nhiều điện thoại cùng lúc, chọn giữa nhiều máy tính, Funnel, máy chủ trung gian, bỏ bước Allow, đổi PIN đẩy GitHub (T-280.14).

## Đọc trước

- `docs/frontend/phone.md` → **Cài một lần**, **Ghép**; `docs/threat-model.md` → **Lõi lộ ra mạng**; ADR 0004 → **Điều khiển từ xa**.
- `packages/core/src/api/remote.ts` → `RemoteServer.set`, `pair`, `servePair` (một `keyHash` trong `remote.json`).
- `apps/studio/src/renderer/components/settings/PhoneSection.tsx`, `PairingQr.tsx`; `apps/studio/src/remote/pairing.ts`, `App.tsx` → `Pairing`.
- Tài liệu Tailscale (đọc 2026-12-26): [Serve](https://tailscale.com/docs/features/tailscale-serve), [VPN On Demand](https://tailscale.com/docs/features/client/ios-vpn-on-demand).

## Bối cảnh (đã kiểm 2026-12-26)

- Máy user: Tailscale 1.106.6 đã đăng nhập, HTTPS đã bật, unattended đã bật, `serve` đã trỏ 443 → `127.0.0.1:47615`; chỉ có Tailscale đang **Stopped**. Có một iPhone trong mạng.
- Mã nguồn Tailscale v1.106.6: Windows chỉ đòi quản trị khi `serve` một thư mục/file hay Unix socket (`ipn/localapi/serve.go`), trỏ cổng thì không; `tailscale up` **không cờ** chỉ bật mạng, không đổi cài đặt (`cli/up.go` → `checkForAccidentalSettingReverts`), thêm cờ bất kỳ là có thể báo lỗi. HTTPS chưa bật thì `serve` in link đồng ý rồi chờ hoặc thoát 0, nên phải đọc lại cấu hình sau khi chạy.
- `tailscale serve status --json` đọc được cả khi Tailscale đang tắt; `status --json` có `BackendState`, `AuthURL`, `CertDomains`, `Self.DNSName`, `Peer[].OS/Online/UserID`.
- Trên iPhone, Safari và app ở màn hình chính có kho lưu riêng (T-327.8): mã quét bằng camera không tự sang app được. Đó là lý do phải chép mã, và là lý do bỏ mã.

## Thiết kế

**Đã chốt với user:** giữ Tailscale; Allow một lần trên máy tính; một điện thoại một lúc.

### Studio: nút và khung "Remote control"

- Icon điện thoại trên TitleBar, cạnh Away jobs; chấm xanh khi điện thoại đang nối. Bấm mở khung nhỏ (~320px) gắn dưới nút: công tắc, một dòng trạng thái, và **chỉ một việc kế tiếp**.
- Cùng component đó đứng đầu Settings → Phone, thay hàng Phone access, Phone address, Pairing code. Phần "điện thoại được làm gì" (dự án, nhắn chat, duyệt lệnh, PIN) và thông báo giữ nguyên.
- Trạng thái (mỗi lúc một cái, trên thắng dưới):

| Trạng thái | Khung hiện | Nút |
| --- | --- | --- |
| Tắt | một câu nói để làm gì | công tắc |
| Có điện thoại xin ghép | số to `47`, "Allow only if your phone shows this number"; có máy cũ thì "This replaces your iPhone" | Allow · Deny |
| Đang bật | "Turning on…" | – |
| Chưa cài Tailscale | cần Tailscale, tự làm tiếp khi cài xong | Get Tailscale |
| Chưa đăng nhập, hoặc máy chờ quản trị mạng duyệt | | Open Tailscale |
| HTTPS chưa bật | tên máy sẽ nằm trong sổ chứng chỉ công khai | Allow HTTPS |
| Địa chỉ đang dùng cho thứ khác / đang mở ra internet (Funnel) | nói rõ, 5ilence không đụng vào | Try again |
| Tailscale đang tắt, hoặc chưa trỏ về 5ilence, hoặc hỏng khác | lý do | Turn on / Try again |
| Đang mở phần ghép (kể cả khi đã có máy) | QR địa chỉ; chưa thấy điện thoại trong Tailscale thì thêm một câu nhắc cài và đăng nhập cùng tài khoản | Cancel |
| Chưa có điện thoại, phần ghép đã đóng | "No phone yet" | Connect a phone |
| Đã ghép | "iPhone · Connected" hoặc "Not connected" | Disconnect · Connect another phone |

- Khung không tự lấy focus vào Allow (gõ Enter trong chat không được thành đồng ý). Có yêu cầu ghép thì khung tự mở; cửa sổ không ở phía trước thì báo như thẻ quyền.

### Điện thoại: một nút

- Màn ghép chỉ còn logo, một câu, nút **Connect**. Bấm xong hiện số to và "Press Allow on your computer", kèm Cancel. Xong thì vào thẳng app; các lần sau tự nối.
- iPhone mở trong Safari: hai bước (Chia sẻ → Thêm vào MH chính; mở app từ đó), nút phụ "Use it here instead". Bỏ ô dán và mọi mã.
- Từ chối, hết giờ, có máy khác đang xin, máy tính chưa mở phần ghép: máy tính không trả lời: mỗi cái một câu và nút Connect để thử lại. Có máy khác đang xin (kể cả chính trang Safari vừa bỏ dở) thì câu đó bảo bấm Deny trên máy tính.
- Settings của app (iPhone): một mục chỉ cách bật VPN On Demand để khỏi tự mở Tailscale.

### Lõi

- `packages/core/src/api/tailscale.ts` (mới): tìm `tailscale.exe` ở chỗ cài chuẩn, không theo PATH; đọc trạng thái; `connect(port)`; `disconnect(port)`. Chạy bằng `execFile`, không shell, mỗi lệnh có hạn giờ. Khi user bấm công tắc hoặc Turn on: `up` (không cờ, chỉ khi đang `Stopped`) → `set --unattended=true` → đọc `serve` → `serve --bg <cổng>` khi 443 `/` còn trống → đọc lại để chắc.
  - 443 `/` trỏ chỗ khác, có `TCPForward` hay `Foreground` ở 443, hoặc `AllowFunnel` bật cho 443: không ghi, báo.
  - Chưa đăng nhập: mở app Tailscale để user đăng nhập ở đó, không tự chạy `up` hay `login` (`up` báo lỗi khi có cài đặt riêng, `login` tạo hồ sơ mới). HTTPS chưa bật (`CertDomains` trống): đọc link `https://login.tailscale.com/…` ngay khi `serve` in ra rồi dừng lệnh đó, vì nó chờ tới khi user bật xong.
  - Tắt công tắc: ngắt điện thoại và đóng cổng **ngay** (như bây giờ), rồi gỡ `/` ở 443 (`serve --https=443 --set-path=/ off`) khi nó trỏ đúng cổng của ta. Tailscale để nguyên, không `down`. Lúc đó Tailscale đang tắt thì không gỡ được: lần sau mở Studio mà công tắc vẫn tắt và Tailscale đang chạy thì gỡ nốt.
  - Studio mở lên hay lõi chạy lại sau sự cố, công tắc đang bật: **chỉ đọc**; chưa sẵn sàng thì hiện Turn on. Tailscale tự nhớ trạng thái qua lần khởi động máy, nên bình thường vẫn sẵn sàng.
  - Một bộ chạy nền riêng đưa Tailscale về trạng thái **mới nhất** user muốn, không xếp hàng từng lần bấm: bật tắt nhanh thì chỉ lần cuối có hiệu lực, và `serial()` của `remote.ts` không phải chờ nó.
  - Chỉ ghi khi user vừa bấm (công tắc, Turn on, Try again), nhớ trong bộ nhớ tới khi sẵn sàng; nhờ vậy bước sau tự chạy tiếp khi user cài, đăng nhập hay bật HTTPS xong.
  - Theo dõi: chưa sẵn sàng thì đọc lại mỗi 3 giây (để tự đi tiếp khi user vừa cài, đăng nhập, bật HTTPS); sẵn sàng thì mỗi 60 giây.
- **Chỉ một Studio được đụng Tailscale:** bản chạy thật do `host/utility.ts` đưa vào, mặc định không có. Chỉ đưa khi là lõi thật, thư mục dữ liệu mặc định, cổng 47615 và không có `SILENCE_TAILSCALE=off` (đặt ở e2e chạy thật và `appEnv` của `browser/electron.ts`). Khoá một Studio mỗi thư mục dữ liệu lo phần còn lại. Lệnh `serve` để bật còn cần lõi này đang nghe được cổng. Không có bản thật thì bỏ các hàng về Tailscale và dùng địa chỉ `http://127.0.0.1:<cổng>`; AI giả (e2e) nhận bản Tailscale giả có kịch bản.
- **Ghép không mã** (`remote.ts`): `POST /pair { key, ask: true, device }` → 202 `{ number }`, điện thoại hỏi lại mỗi 1,5 giây bằng đúng thân đó tới khi 200 hoặc 403 (`closed` / `busy` / `denied` / `expired`). Mất câu trả lời thì hỏi lại vẫn đúng.
  - Chỉ nhận khi user đang mở phần ghép ở Studio: tự mở khi bật công tắc lúc chưa có điện thoại, hoặc bấm Connect a phone / Connect another phone; đóng khi Allow, Cancel, Disconnect, tắt công tắc hay hết 10 phút. Yêu cầu đang chờ vẫn được đủ 2 phút của nó.
  - Một yêu cầu một lúc, giữ chỗ cho máy hỏi trước, hết sau 2 phút (không bỏ vì im lặng: iPhone tự khoá màn hình sau 30 giây). Khoá vừa bị từ chối hay hết giờ được nhớ 2 phút để lần hỏi lại không thành yêu cầu mới. App giữ khoá đang xin trong `localStorage` như bây giờ, tải lại trang vẫn là yêu cầu đó. Cancel ở điện thoại gửi `{ key, cancel: true }` để trả chỗ.
  - Trang web lạ không xin được: `ask` cần `Content-Type: application/json` và `Origin` là đúng địa chỉ Tailscale của máy hoặc `127.0.0.1:<cổng>`.
  - `remote.answer { id, allow }` chỉ Studio gọi được; `id` để không bao giờ cho phép nhầm yêu cầu vừa thay. Allow mới ghi `keyHash`; tới lúc đó máy cũ vẫn dùng được. Khoá cũ trong `remote.json` còn nguyên.
  - Trang điện thoại cũ còn mở: hỏi chỉ với `key`, hay với `{code, key}`, vẫn nhận 403 `unknown` như trước. Bị ngắt thì trang cũ đòi mã không còn tồn tại; đóng hẳn app rồi mở lại (ghi ở `phone.md`).
- `remote.status` thêm `net`, `address`, `connected`, `device`, `asking`, `pairing_until`; đổi thì báo Studio bằng `remote.changed` (như `job.changed`; `main/index.ts` chuyển tiếp và đăng ký lại mỗi lần lõi khởi động).

**Đã cân nhắc, bỏ:**
- Đưa mã qua địa chỉ của icon màn hình chính trên iPhone (khỏi Connect và Allow): không có tài liệu, chưa thử được.
- Chọn đúng số trong ba số (như Google): chắc hơn Allow, nhưng user đã chọn Allow; phần ghép chỉ mở khi user bật nên yêu cầu lạ không tự hiện ra.
- Tự cài Tailscale bằng winget: hiện hộp quyền quản trị bất ngờ, và máy này không thử được.
- Tự tắt Tailscale khi tắt công tắc: cờ "ai đã bật" dễ sai, và user có thể đang dùng nó cho việc khác; gỡ `serve` là đủ kín.
- Tự `up` lúc mở Studio: sẽ giành lại thứ user vừa tắt.
- Hiện khung thông tin chat (thư mục, nhánh, PR) cùng lúc: ý riêng, không thuộc việc này.

## Kế hoạch

1. [x] Lõi Tailscale: `api/tailscale.ts` + `tailscale.test.ts` với bản chạy giả cho từng trạng thái — kiểm: vitest file đó.
2. [x] Ghép không mã: `api/remote.ts` (`servePair`, `ask`, `answer`, bỏ `PairCode`), `core.ts` (`remote.set`, `remote.answer`, `remote.changed`), `packages/protocol` — kiểm: `remote.test.ts`, `jsonrpc.test.ts`, core typecheck.
3. [x] Nối công tắc với Tailscale lúc bật, tắt, mở Studio; `host/utility.ts`, `browser/electron.ts`, e2e chạy thật: chặn bản thật — kiểm: `remote.test.ts`.
4. [x] Studio: `components/RemotePanel.tsx`, nút ở `TitleBar.tsx`, `PhoneSection.tsx`, `main/coreRoute.ts`, `main/index.ts`, `settingsIndex.ts`, `i18n.ts`, `styles.css` — kiểm: tsc, vitest Studio.
5. [x] Điện thoại: `pairing.ts`, `App.tsx` → `Pairing`, `Settings.tsx`, `text.ts` (Anh, Việt), `public/sw.js` (chữ "Phone access", "new code") — kiểm: `pairing.test.ts`, `sw.test.ts`.
6. [x] E2e: sửa `phoneApp.ts`, `phone.spec.ts`; ảnh chụp mọi trạng thái, sáng và tối, tự soát — kiểm: `test:e2e phone.spec.ts`, `phone-jobs.spec.ts`.
7. [x] Docs: `phone.md`, `layout.md`, `protocol.md`, `threat-model.md`, `security/permissions.md`, `codemap.md` — kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] Bật công tắc là máy tính sẵn sàng, không gõ lệnh; thiếu cài, đăng nhập hay HTTPS thì hiện đúng một nút — kiểm: `vitest run src/api/tailscale.test.ts` → xanh, `phone.spec.ts` với Tailscale giả
- [x] Không ghi đè `serve` của thứ khác, không mở ra internet, tắt thì gỡ đúng phần của 5ilence — kiểm: cùng file → xanh
- [x] Connect → số → Allow là ghép xong; máy thứ hai chỉ thay máy cũ sau Allow; điện thoại đã ghép không phải làm lại — kiểm: `vitest run src/api/remote.test.ts` → xanh (74 test cùng `tailscale.test.ts`)
- [x] Khung ở Studio và màn Connect chạy đúng cả luồng, Anh và Việt, sáng và tối — kiểm: `test:e2e phone.spec.ts` + ảnh → xanh, đã xem ảnh từng trạng thái
- [x] Typecheck lõi và Studio, vitest Studio, `check:docs` xanh
- [ ] Toàn bộ test lõi và e2e (CI)
- [ ] (user) Trên iPhone thật: bật công tắc, Connect, Allow; đóng app mở lại tự nối; thử VPN On Demand

## Nhật ký

### 2026-12-26 · plan · Opus
- Phản biện độc lập vòng 1: 2 nặng, 6 vừa, đã sửa hết vào Thiết kế: phần ghép đóng mà không có nút mở lại; Studio thứ hai gỡ cấu hình của Studio thật; lệnh Tailscale chậm chặn cả hàng đợi; trang web lạ gửi được yêu cầu ghép; iPhone khoá màn hình làm mất yêu cầu; không ai theo dõi khi user vừa đăng nhập xong; tự bật lại Tailscale user đã tắt.
- Vòng 2: 1 nặng, 5 vừa, đã sửa: tắt rồi bật nhanh thành bật mà không nghe; tắt lúc Tailscale đang dừng; Allow xong phần ghép vẫn mở; Cancel không trả chỗ; Studio mở lại giữa lúc cài thì không có nút; Studio không có bản Tailscale thật thì khung chưa định nghĩa. Bản sửa này chưa rà độc lập lại; sẽ rà trên code thật trước khi mở PR.
- Dở: chưa có code, chưa commit gì. **User chưa duyệt cổng**: đã xem thẻ duyệt và được gửi bản mẫu, chưa trả lời. Phiên mới hỏi duyệt một lần rồi mới code.
- Bản mẫu bấm thử: `remote-control-mockup.html` ở gốc worktree này (chưa commit, đừng commit; xoá trước khi mở PR). Chữ, nút và thứ tự trạng thái làm theo bản đó và bảng ở Thiết kế.
- User dặn: code effort medium, git effort low; UI minimal, thuận tiện. Không đụng Tailscale thật của user khi test.
- `pnpm install` đã chạy xong ở worktree này.
- Bước kế: được duyệt thì chuyển dòng T-345 sang Now trong `todo/README.md`, `phase: build`, làm bước 1 của Kế hoạch.

### 2026-12-26 · build, verify · Opus
- Nhận chuyển giao từ phiên 525fdfb2 (user xác nhận). User đã duyệt cổng.
- Khác thiết kế: chưa sẵn sàng thì đọc mỗi 3 giây khi user vừa bấm (tối đa 10 phút), khi khung đang mở, hoặc trong khoảng một phút khi trạng thái có vẻ tạm (đang lên, lỗi, chưa đăng nhập); còn lại 60 giây. Mỗi lần đọc là một tiến trình.
- Chỉ `up` ngay sau cú bấm: đang chờ mà user tắt Tailscale thì ý muốn cũ bị bỏ, không bật lại.
- Rà độc lập trên code: 7 điểm (1 nặng), đã sửa hết. Nặng nhất là điểm ở dòng trên; kế là Cancel ở điện thoại đến ngay sau Allow làm máy cũ mất chỗ mà máy mới không có khoá.
- Tailscale thật chưa chạy lần nào trong test (cấm); chỉ user thử được: tiêu chí `(user)`.
