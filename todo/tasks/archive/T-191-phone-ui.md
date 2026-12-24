---
id: T-191
title: App điện thoại: dọn màn chính, hiện AI của lượt kế, sửa hiển thị trên iPhone
type: feature
status: done
phase: verify
area: [studio, core, docs]
size: M
model: opus
model-build: sonnet
effort: high
effort-build: medium
depends: []
branch: feat/T-191-phone-ui
created: 2026-12-12
updated: 2026-12-24
---

## Ý bạn

- 👤 **Yêu cầu** (2026-12-12, chạy thử iPhone): màn chat hiện AI · model · effort lượt kế; thu gọn mục "Not open in Studio"; thêm giờ cập nhật; nút Refresh lên đầu.
- 👤 **Yêu cầu** (2026-12-24, app đã cài trên iPhone thật): bỏ tạm ngưng việc này, làm ở chat riêng, thêm 6 điểm từ ảnh chụp: dải trống ở đáy, ô nhập 15px, chat không tên, chữ mờ, thẻ Notices to, nút Unpair cạnh Refresh.
- 👤 **Muốn:** app chạy tốt trên cả iPhone lẫn Android.
- Nguồn: chat `local_074cff44-9adb-4d1e-a162-a0993c7a4a89` · 2026-12-24

## Mục tiêu

Mở app là thấy ngay thứ dùng được (việc vắng mặt, chat đang mở); biết lượt gửi từ điện thoại sẽ chạy AI nào; đọc và gõ thoải mái trên iPhone và Android.

## Phạm vi

**Làm:** màn chính, khung chat, màn Pair của `apps/studio/src/remote`; lõi trả lựa chọn lượt kế và gợi ý tên chat; spec.

**Không làm:** icon app, `manifest.webmanifest`, các dòng icon trong `index.html` (chat khác đang làm); mở chat không chạy trong Studio; tạo chat; duyệt lệnh (T-016); đọc file (T-188); giao việc (T-280.7).

## Đọc trước

- `apps/studio/src/remote/App.tsx` → `Connected`, `ChatList`, `Chat`, `Pairing`; `NoticesCard.tsx`; `Jobs.tsx` → `Stop` (mẫu thẻ hỏi lại); `styles.css`
- `packages/core/src/sessions/manager.ts` → `turnDefaults`, `history`, `list`, `prompt` (dòng `cli = …`, `pick = …`), `startTurn`, `emit`; `store/chatLog.ts` → `state`
- `apps/studio/src/renderer/reviewView.ts` → `cliName`; `components/MessageTime.tsx` → `formatAgo`
- `docs/frontend/phone.md`; `docs/adapters/protocol.md` → Kênh WebSocket; lý do cũ: `archive/T-015-pwa/T-015.2-phone-app.md`, `T-280-away-jobs-phone/T-280.10-phone-watch-job.md`

## Bối cảnh (đã kiểm 2026-12-24)

- **Dải trống ở đáy và tên app nhoè: từ iOS, không phải bố cục của app.** Khung giả lập 390×844 không có dải trống, tên app sắc nét.
  - WebKit [313800](https://bugs.webkit.org/show_bug.cgi?id=313800): `black-translucent` + `viewport-fit=cover` → vùng web thấp hơn màn hình đúng bằng thanh trạng thái (62 trên 874), dải dưới không vẽ được bằng CSS.
  - WebKit [336512](https://bugs.webkit.org/show_bug.cgi?id=336512): app thêm sau khi bỏ meta đó thì trang bắt đầu dưới thanh trạng thái và chạm đáy (màn dọc).
  - WebKit [301994](https://bugs.webkit.org/show_bug.cgi?id=301994) (#20, #21): iOS 27.2.1 phủ lớp mờ từ thanh trạng thái lấn xuống trang, cũng với `black-translucent`.
  - iOS chỉ đọc meta lúc thêm icon (316008, 336512) → phải thêm lại app.
  - **Chưa chứng minh trên máy của user**: chưa biết bản iOS; phải xem lại sau khi thêm lại app.
- **Chữ phụ:** đo 2,74:1 (tối) và 2,20:1 (sáng) ở hàng mờ; `--muted` không mờ là 5,1–6,8:1. Thêm: chữ trắng trên nút xanh ở theme tối chỉ 2,43:1.
- **Chat không tên:** máy user có 16 chat, 11 không có bản ghi `title`; 8 trong số đó chưa có tin nào, 3 có tin (1 Codex, 2 Antigravity: chỉ Claude tự đặt tên).

## Thiết kế

**Thanh trạng thái iPhone**
- a) **(chọn)** đổi meta sang `default`, user thêm lại app một lần. Có báo cáo đo được là hết dải trống; lớp mờ chỉ lấn vào trang nằm dưới thanh trạng thái nên cũng kỳ vọng hết.
- b) giữ trong suốt, bù chiều cao bằng CSS: các báo cáo nói `100vh`, `100lvh`, `-webkit-fill-available` đều không vẽ tới được. Bỏ.
- Header vẫn giữ `env(safe-area-inset-top)`: bằng 0 thì không sao; iOS vẫn báo số cũ thì header cao thêm một đoạn, không che chữ.

**Màn chính**, từ trên xuống
1. Header: logo, tên, nút **Refresh** (biểu tượng, vùng chạm 44px, tắt khi đang tải hay mất kết nối), chấm kết nối.
2. Away jobs.
3. **Chats**: tên, thư mục · giờ cập nhật.
4. **Not started in Studio (n)**: `<details>` đóng sẵn. Mở ra: câu "To use one here, send a message in it in Studio first.", tối đa 20 dòng có tên hoặc tin đầu (không viền, không mờ); còn lại (quá 20, hoặc không có gì để nhận ra) thì một dòng "N more are not shown. See them in Studio."
5. Notices khi đang bật (xem dưới).
6. Cuối trang, cách riêng: **Unpair this phone…** → thẻ hỏi lại như Stop (Cancel trước, nút đỏ bên phải), cuộn thẻ vào tầm nhìn: "This removes the code from this phone. The code keeps working until you make a new one in Studio. Notices on this phone end too." Vẫn gỡ được khi mất kết nối, nút tắt trong lúc chờ tối đa 3 giây.

Danh sách tải lại cả khi app hiện lại (`visibilitychange`, chỉ khi đang nối và đang ở màn chính), để giờ không cũ; lượt tải này không làm tắt nút Refresh.

"Mở trong Studio" là lời sai sẵn có: chat của lần chạy trước chỉ chạy lại khi user **gửi tin** ở Studio (`App.tsx` của Studio → `showThread`; `liveOrClosed` trong `manager.ts`). Sửa cả câu lúc danh sách rỗng.

**Notices**: component `Home` chọn vị trí và dạng **một lần**, khi biết trạng thái đầu tiên của lượt vào màn chính, rồi giữ tới khi rời màn. Vẽ ở một trong hai chỗ; không dùng CSS `order` (bắt `.list` thành flex, hàng bị bóp).
- Chưa bật, đang vướng, hoặc có lỗi: thẻ đầy đủ sau Away jobs. Bật xong thì vẫn ở đó, có **Send a test**.
- Đang bật từ trước: `<details>` một dòng dưới các chat; chữ bên phải theo trạng thái thật ("On", "Off", "Blocked"…). Mở ra có lời cảnh báo cũ, **Send a test**, **Turn off**. Trạng thái không còn "on" hoặc có lỗi thì tự mở; code không bao giờ tự đóng.
- Giữ `role=region` tên "Notices".

**Tên chat** (`chatName`, dùng cả ở header màn chat): `title` → `first_message` → "Untitled chat".
- `ChatState` thêm `first?`: dòng đầu của tin user đầu tiên. `session.list` chỉ thêm `first_message` cho client **từ xa**, khi `title` trống: che bằng `phoneText` cả dòng **rồi mới** cắt 40 ký tự. `title` giữ nguyên.
- Bỏ: ẩn chat trống bằng cờ `empty`. Chat nối từ phiên Claude cũ không có bản ghi tin nào trong 5ilence nên sẽ bị coi là trống. Dòng "N more are not shown" đúng cho mọi trường hợp.

**AI của lượt kế**: `session.history` trả thêm `next: { cli, model?, effort? }`, tính lúc trả về (sau `await`), bằng hàm dùng chung với `prompt`:
`cli = defaults.cli ?? backend`; `pick = defaults.pick ?? (cli === backend ? s.pick : {})`. Không dùng `s.model`. `prompt` vẫn ưu tiên `p.cli` và `turnPick(p)`; phép so `cli === backend` dùng CLI thật của lượt (`p.cli` trước).
- `turnDefaults` làm `next` đổi → `emit` sự kiện `next_turn {cli, model?, effort?}` (Studio bỏ qua loại nó không biết).
- App: một dòng nhỏ trên ô nhập, "Next turn: Claude · Opus · High", **ẩn khi lượt đang chạy hay chờ** (tin đang chờ giữ lựa chọn lúc gửi); `done` tải lại lịch sử nên hiện lại đúng. `applyEvent` đặt `running` khi có `token`, `thinking`, `tool_start`, `permission`, `question`, `queued`, `dequeued`; trước sự kiện đầu tiên của lượt từ Studio thì điện thoại chưa biết, chấp nhận. **Stop** xong thì tải lại lịch sử, để không kẹt ở "đang chạy" (tóm tắt chat không gửi `done`). Lý do: hiện nay lượt gửi **từ Studio** trong lúc điện thoại đang mở chat không làm điện thoại biết là đang chạy (nút vẫn là Send, bấm thì lỗi). Model trống → "default model"; tên ngắn của Claude viết hoa, id khác để nguyên; không có effort thì bỏ phần đó; lõi cũ không trả `next` thì không hiện dòng. Điện thoại vẫn không gọi được `session.turn_defaults`.

**Chữ:** `textarea`, `input` 16px; bỏ `opacity` ở hàng chat; nút xanh ở theme tối dùng chữ tối (7,7:1); đặt màu `::placeholder` theo `--muted`. Khung chat: `.chat > * { flex-shrink: 0 }` (lỗi sẵn có, đã đo: chat dài hơn màn hình thì dòng tool bị bóp còn 0px).

## Kế hoạch

1. [x] Lõi: `nextTurn(s)` dùng cho `prompt` và `history`; sự kiện `next_turn` trong `turnDefaults`; kiểu ở `ClientEvent` và `packages/protocol/src/index.ts` · `sessions/manager.ts` · test trong `api/remote.test.ts`: chưa có lựa chọn; có đủ; chỉ đổi CLI (không mang model của CLI cũ sang); sự kiện chỉ khi giá trị đổi; bản ghi `user` của lượt gửi từ điện thoại khớp `next`
2. [x] Lõi: `ChatState.first`, `first_message` cho client từ xa · `store/chatLog.ts`, `sessions/manager.ts` → `list` và `firstMessage`, `core.ts` → `session.list` · test `store/chatLog.test.ts`, `api/remote.test.ts` (có che bí mật, che trước khi cắt; client cục bộ không có field)
3. [x] App: `chatName`, `nextLabel`, giờ cập nhật là hàm thuần trong `chatState.ts`; `applyEvent` nhận `next_turn`, `fromHistory` chép `next`; lượt không có `user_prompt` vẫn thành đang chạy, kể cả đang chờ slot hay mở đầu bằng thẻ quyền · test `chatState.test.ts`
4. [x] App: màn chính, Notices, thẻ Unpair, dòng lượt kế · `App.tsx`, `NoticesCard.tsx`, `styles.css`
5. [x] iOS: meta `default`, chỉ dòng đó trong `index.html`
6. [x] e2e: chuyển `phone`, `camera`, `rpc` sang `e2e/phoneApp.ts` dùng chung (cổng là tham số); test mới trong `phone.spec.ts`; sửa test Notices trong `phone-jobs.spec.ts` ("đang bật từ trước" thử bằng mở một việc rồi quay lại); ảnh sáng và tối, cuộn tới phần cần xem trước khi chụp (`fullPage` không chụp được phần cuộn trong `.list`), xem từng ảnh
7. [x] Docs: `docs/frontend/phone.md` (danh sách, thông báo, khung chat, iPhone phải thêm lại app), `docs/adapters/protocol.md` (`next`, `next_turn`, `first_message`), `docs/codemap.md`

## Tiêu chí xong

- [x] Dòng "Next turn" khớp AI · model · effort của lượt gửi từ điện thoại, đổi ở Studio thì đổi theo, ẩn khi lượt đang chạy, kể cả lượt gửi từ Studio — kiểm: `vitest run src/api/remote.test.ts` (core); e2e `phone.spec.ts` so dòng chữ với bản ghi `user` trong `chat.jsonl` → core `remote.test.ts` trong 104 pass; e2e so dòng chữ với bản ghi `user` → pass
- [x] Màn chính: chat không dùng được thu gọn sẵn, có giờ cập nhật, Refresh ở trên cùng; chat không tên hiện tin đầu đã che bí mật; giờ mới lại khi app hiện lại — kiểm: `vitest run src/store/chatLog.test.ts src/api/remote.test.ts` (core), `chatState.test.ts`, e2e `phone.spec.ts` → core 104 pass, `chatState.test.ts` pass, e2e `phone.spec.ts` pass
- [x] Notices một dòng khi đang bật; mở ra thấy (`toBeVisible`) lời cảnh báo, thử, tắt; thẻ đầy đủ phía trên khi chưa bật hoặc vướng; bật xong không nhảy chỗ — kiểm: e2e `phone-jobs.spec.ts` → e2e `phone-jobs.spec.ts` → 4 pass
- [x] Unpair hỏi lại, Cancel không làm gì, gỡ được cả khi mất kết nối — kiểm: e2e `phone.spec.ts` → e2e `phone.spec.ts` → pass
- [x] Ô nhập 16px; chữ ở màn chính và màn chat ≥ 4,5:1 cả sáng lẫn tối (trừ nút đang tắt) — kiểm: e2e đọc kiểu đã tính → e2e `faintTexts` (đo mọi chữ, sáng và tối) → không chữ nào dưới 4,5:1, 3 ô nhập 16px
- [x] Ảnh 390×844, sáng và tối, của mọi trạng thái đã đổi được xem từng ảnh; kiểm theo phạm vi xanh — kiểm: `test:e2e phone.spec.ts phone-jobs.spec.ts`, `tsc --noEmit -p .`, `pnpm --filter @silence/studio test`, `pnpm --filter @silence/core typecheck`, `pnpm check:docs` → đã xem 16 ảnh; e2e 8 pass; Studio 796 pass; typecheck lõi, `tsc`, `check:docs` sạch
- [ ] (CI) toàn bộ test lõi và e2e
- [ ] (user) iPhone, sau khi thêm lại app: hết dải trống ở đáy (màn chính và ô nhập), tên app rõ nét, bấm ô nhập không phóng to

## Phát sinh

- `theme-color` trong `index.html` là một màu tối cố định: ở giao diện sáng, thanh trên của Android (và có thể của iPhone sau khi đổi meta) vẫn tối. Dòng đó gần phần icon chat khác đang sửa nên không đụng ở đây.
- Dòng công cụ lấy từ lịch sử lặp tên: "**shell** shell echo slow" (`chatState.ts` → `fromHistory`: `summary` của lõi đã có tên ở đầu).
- Màn Pair hiện ảnh vỡ thay cho logo khi máy tính không kết nối được (vd vừa Unpair lúc mất mạng).

## Nhật ký

### 2026-12-24 · design + plan · Opus
- Phát hiện: xem Bối cảnh. Đo bằng trang thử với dữ liệu giả và lõi giả; chưa thử được trên iOS (máy là Windows).
- Quyết định: thêm lại app nên làm một lần, sau khi cả PR này và PR icon của chat khác đã lên bản user dùng, vì icon mới cũng cần thêm lại.
- Phản biện độc lập vòng 1 (1 nặng, 6 vừa, đã đối chiếu code rồi sửa kế hoạch): lời "mở trong Studio" sai; dòng lượt kế sai khi tin đang chờ và khi chỉ đổi CLI; cờ `empty` ẩn nhầm chat; thẻ Notices nhảy chỗ; `first_message` chưa che đủ; vài tiêu chí không chứng minh được hành vi. Cắt: lọc sự kiện theo client, `theme-color` lúc chạy.
- Vòng 2 (0 nặng, 6 vừa + 1 lỗi sẵn có, đã đối chiếu và sửa): lượt từ Studio không làm điện thoại biết đang chạy; CSS `order`; lời Unpair nói quá (mã vẫn dùng được); số chat không hiện; giờ cũ; thẻ Notices khi rời trạng thái bật; dòng tool bị bóp.
- Vòng 3 (0 nặng, 2 vừa, đã sửa): lượt từ Studio đang chờ hoặc mở đầu bằng thẻ quyền; kẹt ở "đang chạy" sau khi tóm tắt chat. Ba vòng là trần; hai chỗ sửa cuối này chưa được rà lại, có test trong bước 3.
- Bước kế: chờ user duyệt ở cổng; chưa có code sản phẩm nào. Trùng vùng với T-305 (`manager.ts`, `protocol/src/index.ts`): kéo `origin/main` trước bước 1.

### 2026-12-24 · build + verify · Opus
- Quyết định: thẻ Notices còn lỗi thì lần vào sau vẫn là thẻ đầy đủ; gửi thử lại được mới thu về một dòng.
- Phát hiện: AI giả chỉ có danh sách model thật trước lượt đầu, sau đó Studio về "default model"; test đổi model phải làm trước lượt đầu.
