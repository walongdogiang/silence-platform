---
id: T-014
title: 4.1 Kênh WebSocket của API lõi (loopback + token)
type: feature
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: opus
depends: []
branch: feat/T-014-remote-transport
pr: 284
created: 2026-12-12
updated: 2026-12-12
---

## Ý bạn

- Việc gom từ lộ trình: mốc 4.1 ở [`docs/adapters/migration.md`](../../docs/adapters/migration.md) → Giai đoạn 4, quyết định gốc ADR 0004 điểm 10 (Tailscale Serve + PWA).
- 👤 **Yêu cầu:** tự làm; đề xuất tự rà, dùng `/phan-bien` tới khi hết rủi ro, rồi báo model/effort để implement · 2026-12-12

## Mục tiêu

Một client ngoài Studio (sau này là PWA trên điện thoại qua `tailscale serve`) nói được với lõi bằng đúng JSON-RPC hiện có, qua WebSocket chỉ nghe `127.0.0.1`, có token. Xong thì: client có token xem được danh sách chat, mở một chat đang chạy, gửi prompt, nhận sự kiện; không có token thì không làm gì được; và kênh mới không mở thêm đường vòng qua chặn cứng hay Bypass.

## Phạm vi

**Làm:** server WebSocket trong lõi, tắt mặc định; token; danh sách method client từ xa được gọi; RPC bật/tắt cho client cục bộ; test; docs protocol + threat model.
**Không làm:** giao diện web/PWA và công tắc trong Settings (T-015); duyệt lệnh rủi ro từ xa (T-016); hướng dẫn `tailscale serve` (T-017); bind LAN (cấm).

## Đọc trước

- `packages/core/src/api/jsonrpc.ts` → `RpcServer.attach`, `CallContext`, `Transport`.
- `packages/core/src/api/transport.ts` → `portTransport` (mẫu cho `wsTransport`).
- `packages/core/src/host/utility.ts` (lõi chạy trong utility process của Electron, mỗi port một client).
- `packages/core/src/core.ts` → `createCoreWithSessions` (đăng ký method), `fs.watch` giữ một `notifyFs` duy nhất.
- `packages/core/src/sessions/manager.ts` → `create` (reopen chat đang sống thì thêm client, ~dòng 490), `prompt` (thêm client, ~1075), `emit` (~2914, xoá client khi `notify` ném lỗi).
- `packages/core/src/permissions/modes.ts` → `normalizeMode` nhận `bypass` qua RPC; manager bỏ chặn cứng khi `permMode === "bypass"` (~2679).
- `docs/adapters/protocol.md` → API lõi (bảng kênh truyền), `docs/threat-model.md` → Lõi lộ ra mạng, Pane Xem trước.

## Bối cảnh

- ADR 0004 điểm 2 (API không phụ thuộc kênh) và 10 (loopback + `tailscale serve`, không LAN, duyệt từ xa cần xác nhận thêm).
- `docs/PRD.md`: kênh chỉ loopback, có token.

## Thiết kế

**Bản 2 (đã chốt, sau tự rà + phản biện độc lập 2026-12-12).** Bản nháp 1 giữ bên dưới để thấy đã đổi gì.

**Đã chốt:**
- **Server trong lõi** (`ws`, chế độ `noServer`), chỉ nghe `127.0.0.1`, cổng cố định 47615 (`tailscale serve` cần cổng cố định), HTTP thường → 404, upgrade chỉ ở `/rpc`. Cổng bận → `error` trong trạng thái, không tự đổi cổng.
- **Tắt mặc định.** `remote.json` trong `coreDataDir()`: `{ enabled, tokenHash }`. Lõi khởi động: `enabled` và có `tokenHash` → mở server.
- **Token chỉ lưu sha256.** Plaintext trả về đúng một lần khi sinh/đổi; file bị đọc trộm (kể cả agent chạy cùng user) không dùng được. Kiểm ở sự kiện `upgrade`: subprotocol `auth.<token>` → sha256 → `timingSafeEqual`; sai/thiếu → 401 rồi huỷ socket, không upgrade. `handleProtocols` chọn `silence.v1`.
- **RPC cục bộ** (chỉ qua MessagePort, không có trong danh sách cho phép từ xa): `remote.status` → `{ enabled, listening, port, error? }`; `remote.set { enabled?, rotate? }` → như status + `token` khi vừa sinh. Tắt hoặc đổi token → `terminate()` mọi socket từ xa đang nối (`WebSocketServer.close()` của `ws` không tự đóng chúng). Công tắc/QR trong Settings là T-015.
- **Danh sách cho phép từ xa, kiểm trước dispatch** (`RpcServer.attach(transport, { origin, allow })`, method ngoài danh sách → `MethodNotFound`-kiểu lỗi riêng `-32011 not allowed remotely`): `core.ping`, `core.info`, `session.list`, `session.create`, `session.prompt`, `session.abort`, `session.answer`.
  - `session.create` từ xa **chỉ gắn vào chat đang sống** (`reopen_session_id` có trong `sessions`); lõi tự dựng params `{ workspace: cwdOf(id), reopen_session_id }`, bỏ mọi param khác. Không tạo chat mới, không mở lại chat đã dừng: chat như vậy chỉ có client từ xa nhận sự kiện, Studio không thấy bước nào và thẻ quyền treo vì điện thoại không duyệt được.
  - `session.prompt` từ xa: chỉ nhận `{ session_id, text, images }`; chat đang Bypass → từ chối.
  - `CallContext` thêm `origin?: "local" | "remote"` (chỉ `attach` đặt). `prompt` ghi `s.remoteTurn = ctx?.origin === "remote"` cho lượt đó (cả khi xếp hàng). Lúc quyết định quyền (`manager.ts` ~1963 và ~2678): lượt từ xa mà chat bị bật Bypass giữa chừng → coi như **Auto** (chặn cứng vẫn áp, thẻ hỏi hiện ở Studio).
  - Audit ghi `{ kind: "remote", detail: { method, session } }` cho `prompt` / `abort` / `answer` từ xa.
- **Kết nối hỏng không được làm sập lõi.** `wsTransport.send` không bao giờ ném: socket không `OPEN` → bỏ tin; `JSON.stringify` lỗi → log, bỏ tin. `onClose` → `sessions.detach(ctx)` xoá client khỏi mọi chat. `bufferedAmount` > 8 MiB → `terminate()`. `maxPayload` 16 MiB. JSON vào hỏng → `ParseError`.
- **Phạm vi hẹp lại:** điện thoại thấy danh sách chat và **sự kiện mới** từ lúc gắn vào; lịch sử chat và câu hỏi đang chờ trước lúc gắn → T-015.

**Đã thử, bỏ:**
- WebSocket ở main Studio chuyển tiếp sang MessagePort — lõi không biết client nào từ xa, trái ADR 0004 điểm 2.
- Token qua `?token=` — lọt lịch sử trình duyệt/log; tin `auth` đầu tiên — thêm trạng thái chưa xác thực, timeout.
- `fs.*` cho từ xa — `workspace` do client tự khai nên đọc được mọi file (`~/.ssh`, credentials), vòng qua `SECRET_READ`/`SECRET_EXFIL`. T-015 thêm lại khi giới hạn được vào `cwd` của chat đang sống + chặn `isSecret`.
- Lưu token plaintext — agent cùng user đọc được rồi gửi prompt vào chat khác dưới tên user.
- `ws` `verifyClient` — tài liệu `ws` khuyên dùng sự kiện `upgrade`.
- `wsTransport.send` ném lỗi để `emit` dọn client — lỗi ném trong `void dispatch().then()` thành unhandled rejection, Node giết lõi.

**Ràng buộc không được phá:** không bind ngoài `127.0.0.1`; client từ xa không duyệt quyền, không đổi chế độ quyền, không chạy terminal, không đọc file, không vào Bypass; Studio thấy mọi bước của mọi lượt từ xa.

**Rủi ro còn lại (ghi vào threat model):** tiến trình cùng user ghi được `remote.json` (thay hash, bật kênh) → sau khi lõi khởi động lại nó có token, gửi được prompt vào chat đang sống — vẫn qua Risk Engine, Studio thấy, audit ghi `remote`; T-016 phải dùng xác nhận không suy ra được từ file (PIN không lưu plaintext / WebAuthn). Khi 5ilence không nghe 47615, tiến trình khác chiếm cổng thì `tailscale serve` sẽ đưa token của điện thoại cho nó (suy đoán, thấp).

---

Bản nháp 1 (đã thay):

**Đặt server ở đâu**
- a. **Trong lõi (utility process)** — khuyến nghị. Đúng ADR 0004 điểm 2; lõi chạy headless sau này vẫn dùng được; T-015 phục vụ file PWA từ cùng cổng.
- b. Trong main của Studio, chuyển tiếp WebSocket sang một MessagePort mới — lõi không biết client từ xa là ai (không phân quyền được theo nguồn), gắn chặt vào Electron.
- c. Tiến trình riêng — thêm một thứ phải chạy/giám sát, không lợi gì.

**Thư viện:** `ws` (0 phụ thuộc, chuẩn de-facto). Node 22 chỉ có WebSocket client, không có server; tự viết RFC 6455 là rủi ro không đáng.

**Cách gửi token**
- a. **Subprotocol** — khuyến nghị: `new WebSocket(url, ["silence.v1", "auth.<token>"])`, kiểm trong `verifyClient` trước khi upgrade, server trả lại `silence.v1`. Trình duyệt làm được, sai là từ chối ở bắt tay, không có trạng thái "đã nối chưa xác thực".
- b. Tin đầu tiên `auth` — phải có timeout, hàng đợi trước xác thực; nhiều code hơn.
- c. Query `?token=` — lọt vào lịch sử trình duyệt, log proxy. Loại.

**Token:** 32 byte ngẫu nhiên base64url, sinh lần đầu bật, lưu `remote.json` trong `coreDataDir()` (cùng `enabled`, `port`). So bằng `timingSafeEqual` trên sha256.

**Bật/tắt:** tắt mặc định (không mở cổng khi user chưa bật; hai Studio/e2e chạy song song không đụng cổng). RPC chỉ client cục bộ gọi được: `remote.status` → `{ enabled, listening, port, url, token, error? }`, `remote.set { enabled, port? }` (ghi `remote.json`, mở/đóng server ngay). Cổng cố định (mặc định 47615) vì `tailscale serve` trỏ vào cổng cố định; cổng bận → `error`, không tự đổi cổng. Chỉ nghe `127.0.0.1`, HTTP thường trả 404, upgrade chỉ ở `/rpc`.

**Phân quyền theo nguồn:** `CallContext` thêm `origin: "local" | "remote"`. Client từ xa chỉ gọi được method trong danh sách cho phép (một hằng, T-015/T-016 nới dần):
- Cho: `core.ping`, `core.info`, `session.list`, `session.create` (reopen + tạo mới), `session.prompt`, `session.abort`, `session.answer`, `session.title`, `session.context`, `session.search`, `models.list`, `fs.tree`, `fs.list`, `fs.read`, `fs.read_image`, `fs.git_status`.
- Không cho (lý do): `session.permission` / `session.set_permission` (duyệt từ xa cần xác nhận thêm, T-016); `terminal.*` (chạy shell không qua Risk Engine); `fs.watch` (chỉ giữ một client, client từ xa sẽ cướp thông báo của Studio); `remote.*`, `repo_config.approve`, `lesson.apply`, `worktree.*`, xoá/lưu trữ/rewind/fork, `core.set_limit`, `core.data_dir`.
- `session.create` từ xa với `permission: "bypass"` → từ chối; `session.prompt` từ xa vào chat đang Bypass → từ chối (Bypass bỏ chặn cứng, AGENTS.md chỉ cho user tự bật trên máy).

**Kết nối hỏng:** `wsTransport.send` ném lỗi khi socket không `OPEN` (để `emit` xoá client chết); `bufferedAmount` vượt ngưỡng (vd 8 MiB) → đóng kết nối thay vì phình RAM; `maxPayload` 16 MiB; JSON hỏng → lỗi `ParseError`.

## Kế hoạch

1. [x] Thêm `ws` + `@types/ws` vào `packages/core`. Kiểm: `pnpm install`, typecheck.
2. [x] `api/jsonrpc.ts`: `CallContext.origin?`; `RpcServer.attach(transport, opts?: { origin, allow?: Set<string> })` từ chối method ngoài `allow` trước dispatch (lỗi `-32011`); `onClose` của transport gọi `opts.onClose?.(ctx)`. Kiểm: thêm case vào `api/jsonrpc.test.ts`.
3. [x] `api/remote.ts` (mới): `RemoteServer` — đọc/ghi `remote.json` (`enabled`, `tokenHash`), `status()`, `set({enabled, rotate})`, `listen()` trên `127.0.0.1:port` (port truyền vào, test dùng 0), upgrade `/rpc` + kiểm token, `wsTransport` (không ném, backpressure, JSON parse), `terminate` khi tắt/đổi token. Hằng `REMOTE_ALLOW`. Kiểm: `api/remote.test.ts` với client `ws` thật.
4. [x] `sessions/manager.ts`: `detach(ctx)`; `isLive(id)`; `s.remoteTurn` đặt trong mỗi `prompt` theo `ctx.origin` (prompt cục bộ kế tiếp xoá); hàm `modeOf(s)` (Bypass + lượt từ xa → Auto) dùng ở hai chỗ quyết định (~1963, ~2678). Kiểm: case mới trong test của manager về quyền (file test hiện có gần nhất với decide).
5. [x] `core.ts`: tạo `RemoteServer` (tự `start()` chỉ khi host `electron-utility` hoặc test truyền `remote: { port }`), đăng ký `remote.status` / `remote.set` (từ chối nếu `ctx.origin === "remote"`, phòng hờ), bọc `session.create` / `session.prompt` cho origin remote (chỉ chat sống, lọc params, từ chối Bypass), audit `remote`. `host/utility.ts` không đổi ngoài việc lõi tự mở server khi `enabled`. Kiểm: test tích hợp trong `api/remote.test.ts` dùng `createCoreWithSessions` + backend giả.
6. [x] Docs: `docs/adapters/protocol.md` (bảng kênh + method `remote.*`, danh sách cho phép, lỗi `-32011`), `docs/threat-model.md` (Lõi lộ ra mạng, Pane Xem trước: lõi giờ có cổng loopback có token; rủi ro còn lại ở trên), `docs/codemap.md` (remote → `api/remote.ts`). Kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] Tắt mặc định: lõi mới không mở cổng nào — kiểm: `remote.test.ts` "is off by default" + "the real Studio core starts it…" → pass
- [x] Chỉ nghe `127.0.0.1`; HTTP thường 404; sai/thiếu token → bắt tay bị từ chối (401), không có tin RPC nào được xử lý — kiểm: `remote.test.ts` "listens on 127.0.0.1 only…", "refuses plain HTTP…" → pass
- [x] Đúng token: `session.list`, gắn vào chat đang sống, `session.prompt` chạy và client từ xa nhận `session.event`; Studio (client cục bộ) cũng nhận đủ sự kiện của lượt đó — kiểm: `remote.test.ts` "with the token…" → pass (kèm audit `kind: "remote"`)
- [x] Client từ xa bị từ chối: method ngoài danh sách (`terminal.start`, `fs.read`, `session.permission`, `session.set_permission`, `remote.set`), `session.create` chat mới / chat không sống, prompt vào chat Bypass; lượt từ xa khi chat bị bật Bypass giữa chừng vẫn bị chặn cứng — kiểm: `remote.test.ts` "refuses what a remote client must not do", "never runs a remote turn in Bypass…" → pass; tạm bỏ `modeOf` thì test Bypass đỏ (đã thử)
- [x] `remote.json` chỉ có hash; token trả một lần; tắt hoặc đổi token đóng mọi kết nối đang mở — kiểm: `remote.test.ts` "listens on 127.0.0.1 only…", "a new token or turning off…" → pass
- [x] Ngắt kết nối giữa chừng (đang chờ trả lời, đang stream) không làm lõi chết và client bị xoá khỏi chat — kiểm: `remote.test.ts` "a client that drops…" + `jsonrpc.test.ts` "a response that cannot be sent…" → pass
- [x] Typecheck + test các file đã sửa xanh; docs hợp lệ — kiểm: `pnpm --filter @silence/core typecheck` → sạch; `vitest run src/api src/permissions/permissions.test.ts src/sessions/manager.test.ts src/sessions/reopen.test.ts` → 96 pass; `pnpm check:docs` → OK 30 file; `pnpm --filter @silence/core build` → sạch
- [x] Toàn bộ test lõi xanh — kiểm: `ci-ok` của PR #284 → 5/5 check xanh

## Phát sinh

- Lịch sử chat + câu hỏi đang chờ cho client mới gắn vào (snapshot đọc `chat.jsonl`) → T-015.
- `fs.*` từ xa giới hạn theo `cwd` chat đang sống + `isSecret` → T-015.
- Lượt gửi từ điện thoại chưa theo cài đặt review tự động / chọn AI của Studio → T-015.
- `docs/security/permissions.md` có thể cần một dòng "lượt từ xa không chạy Bypass" — sửa `docs/security/` cần user đồng ý.
- Câu user gõ từ điện thoại chưa hiện ở Studio (lõi chỉ ghi `user` vào `chat.jsonl`, không phát sự kiện cho client); Studio vẫn thấy mọi bước công cụ và câu trả lời → T-015 thêm sự kiện + bong bóng ở Studio (đổi cả hai phía hợp đồng).
- T-016: xác nhận duyệt từ xa không được suy ra từ file đọc được bởi tiến trình cùng user.

## Nhật ký

### 2026-12-12 · design + plan · Opus
- Quyết định: bản 2 sau 3 vòng rà — tự rà (Bypass qua `session.create`, `fs.read` đọc mọi file), phản biện độc lập bằng subagent (lõi sập khi socket đóng giữa chừng, chat tạo từ xa Studio không thấy, Bypass bật giữa lượt, token plaintext, `ws.close()` không đóng socket cũ), vòng 3 chỉ ra câu gõ từ điện thoại không hiện ở Studio → để T-015.
- Bước kế: user chọn model/effort, rồi build từ bước 1 của Kế hoạch (worktree `D:/vuhieu/5ilence-worktrees/T-014`, chưa commit gì).

### 2026-12-12 · build + verify · Opus
- Quyết định: kiểm token ở sự kiện `upgrade` (không `verifyClient`), `handleProtocols` chọn `silence.v1`; `attach` bắt mọi lỗi gửi trả lời để không thành unhandled rejection.
- Phát hiện: chưa kiểm trên Electron thật (utility process mở cổng loopback) — chưa có client nào trong app; T-015 sẽ chạy thật.
- Bước kế: chờ `ci-ok` của PR, tick dòng test lõi, đóng việc trong PR rồi merge.
