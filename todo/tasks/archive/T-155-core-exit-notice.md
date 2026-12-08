---
id: T-155
title: Lõi chết giữa chừng thì giao diện biết và lõi tự khởi động lại
type: fix
status: done
phase: verify
area: [studio]
size: M
model: opus
model-build:
depends: [T-153]
branch: fix/T-155-core-exit-notice
pr: 240
created: 2026-12-08
updated: 2026-12-09
---

## Ý bạn

- 🤖 **Đề xuất:** khi tiến trình lõi thoát giữa chừng, main báo trạng thái lõi cho renderer và/hoặc tự khởi động lại lõi (phát sinh T-153).
- 👤 **Yêu cầu:** làm trọn T-155 song song với T-165, T-107; tự chọn thiết kế nhỏ nhất, tự rà tới khi hết rủi ro rồi làm và tự merge, chỉ hỏi việc nguy hiểm.
- Nguồn: chat điều phối 3 việc song song · 2026-12-09

## Mục tiêu

Lõi (utility process) chết giữa phiên thì người dùng thấy ngay: lượt đang chạy kết thúc với lỗi rõ ràng, thẻ duyệt của lõi chết biến mất, một dải báo "lõi đã dừng" hiện trên ô chat; lõi tự khởi động lại (có giới hạn), và nút **Restart core** khi hết lượt thử. Lệnh bấm trong lúc lõi đang khởi động lại thì chờ, không lỗi ngay.

## Phạm vi

**Làm:** Studio main (`main/core.ts`, `main/coreSupervisor.ts` mới, `main/index.ts`), renderer (`App.tsx` nhận trạng thái, `components/CoreBanner.tsx` mới, i18n, CSS), spec `docs/frontend/`, codemap, e2e.
**Không làm:** preload (dùng kênh `silence-event` và `rpc` sẵn có), lõi `packages/core`, Explorer (T-165 đang sửa), thẻ duyệt khi CLI sập (T-107).

## Đọc trước

- `apps/studio/src/main/index.ts` → `connectCore`, `routedRpc` (T-153: `coreStarting`).
- `apps/studio/src/main/core.ts` → `startCore`.
- `packages/core/src/api/jsonrpc.ts` → `RpcClient` (lệnh đang chờ chỉ bị huỷ khi cổng báo `close`).
- `apps/studio/src/renderer/App.tsx` → `onEvent` (nhánh `error`), `core.status`.

## Tái hiện

1. Mở Studio, gửi một tin chạy lâu (fake AI: `slow`).
2. Giết tiến trình "5ilence core" (Task Manager).
- **Mong đợi:** lượt kết thúc với lỗi, giao diện báo lõi dừng, lõi lên lại, gửi tin tiếp được.
- **Thực tế:** main chỉ ghi `[core] exited` ra console; nút Stop quay mãi; mọi nút cần lõi báo "the core is not running" khi bấm; phải tắt mở app.

## Thiết kế

**Đã chốt:** (b) báo trạng thái + tự khởi động lại có giới hạn + nút khởi động lại tay. Bỏ (a) chỉ báo + nút tay: người dùng phải bấm mỗi lần dù lõi lên lại được ngay; bỏ (c) tự khởi động lại không giới hạn: vòng lặp sập.

- **Main — `CoreSupervisor`** (module thuần, tiêm `start`, hẹn giờ, đồng hồ để test):
  - Lõi thoát ngoài ý muốn → `current = null`, báo `{ running: false, restarting, code }`, hẹn khởi động lại sau 1 s.
  - Giới hạn: tối đa 3 lần tự khởi động lại trong 10 phút (tính cả lần khởi động lại hỏng). Hết lượt → `restarting: false`, chờ nút.
  - Khởi động đầu hỏng: giữ như cũ (dòng lỗi "Core: …" trong chat), không tự thử lại; có nút.
  - `ready()`: promise lệnh RPC chờ (T-153). Đặt ngay lúc lõi thoát nếu sẽ tự khởi động lại, nên lệnh bấm trong 1 s chờ cũng đợi thay vì lỗi.
  - `restart()` (nút): chỉ khi lõi đang dừng và không có lần khởi động nào đang chạy → không bao giờ có hai lõi.
  - `dispose()` khi thoát app: huỷ hẹn giờ, dừng lõi; lần khởi động đang dở mà xong sau đó thì dừng luôn.
  - Lõi thoát lúc đang khởi động (trước `core.ping`) → chỉ tính là lần khởi động hỏng, không xử lý hai lần.
- **Main — `startCore`**: handle có thêm `exited` (promise mã thoát); khởi động hỏng (ping lỗi / quá 10 s) thì kill tiến trình vừa fork (không để lõi lạc).
- **Main — lệnh đang chờ**: `routedRpc` và `silence-core` đua lệnh với `exited` → lõi chết thì lệnh bị từ chối ngay với "the core stopped (exit code N)" thay vì treo (không trông vào việc cổng có báo `close`).
- **Hợp đồng main ↔ renderer** (không đổi preload):
  - Main → renderer: kênh `silence-event` sẵn có, payload `{ core_state: { running, restarting, code? } }` (renderer cũ bỏ qua payload không có `event`).
  - `core.status` trả thêm `restarting`; trang mở lại / tải lại hỏi `core.status` nên không lỡ trạng thái.
  - Renderer → main: `rpc("core.restart")`, main trả lời tại chỗ (không qua lõi).
- **Renderer**: nhận `running: false` → `coreOn = false`, mọi lượt đang chạy kết thúc với dòng lỗi "The core stopped during this turn…", xoá mọi thẻ duyệt/câu hỏi (thuộc lõi đã chết); `running: true` → `coreOn = true` (các effect theo `coreOn` tự nạp lại model, giới hạn lượt, lịch sử ngoài). Dải `CoreBanner` trên ô chat khi lõi dừng. Gửi tin vào chat cũ sau khi lõi lên lại: đường "unknown session" → `reopen_session_id` đã có.
- **Chữ (Đã tự chọn):** "The core stopped unexpectedly (exit code N). Restarting…" · "The core stopped (exit code N). Chats, files and settings need it." + nút "Restart core" · "The core is not running." khi không có mã · dòng chat "The core stopped during this turn. Send again to continue."

**Tự rà (checklist: race lúc khởi động lại, lệnh đang chờ bị từ chối sạch, vòng lặp sập, hai đầu hợp đồng, spec + rule, test):**
- Vòng 1 thấy: lệnh bấm trong 1 s chờ sẽ lỗi → đặt `ready` ngay lúc thoát; lõi thoát trước ping gây xử lý hai lần → chỉ xử lý thoát của handle đang `current`; ping hỏng để lại tiến trình → kill trong `startCore`; `silence-core` dùng biến `core` cũ → qua supervisor; renderer không lỡ trạng thái khi đang tải → `core.status` có `restarting`; thẻ duyệt mồ côi → xoá khi lõi dừng.
- Vòng 2 thấy: nút bấm khi đang tự khởi động lại → `restart()` trả về lần đang chạy, không fork thêm; thoát app giữa hẹn giờ → `dispose()` huỷ hẹn giờ và dừng lần khởi động xong muộn; hẹn giờ 10 s trong `startCore` giữ tiến trình sống → xoá hẹn giờ.
- Vòng 3: không thấy gì mới.
- Rủi ro còn lại (chấp nhận, ghi Phát sinh): tiến trình CLI con của lõi chết có thể sống tiếp trên Windows; Explorer mất `fs.watch` sau khi lõi lên lại; lõi chết đúng lúc đang chuẩn bị lượt (trước khi `session.prompt` trả lời) có thể hiện hai dòng lỗi.

## Kế hoạch

1. [x] Test đỏ: `main/coreSupervisor.test.ts` (lõi thoát → báo + tự khởi động lại; hết lượt; nút; dispose; thoát trước ping; lệnh chờ trong lúc hẹn giờ) — chạy thấy đỏ (module chưa có).
2. [x] `main/coreSupervisor.ts` + `main/core.ts` (`exited`, kill khi hỏng) → test xanh.
3. [x] `main/index.ts`: dùng supervisor, `core.status`/`core.restart`, đua lệnh với `exited`, gửi `core_state`.
4. [x] Renderer: `CoreBanner.tsx` (+ test), `App.tsx` nhận `core_state`, i18n, CSS.
5. [x] E2E `e2e/core-exit.spec.ts`: giết lõi khi lượt `slow` chạy → lượt kết thúc, dải báo hiện rồi mất, tin sau trả lời.
6. [x] Docs: `docs/frontend/` (dải báo), rule frontend nếu có, `docs/codemap.md`, `docs/testing-e2e.md`.

## Tiêu chí xong

- [x] Test tái hiện (supervisor): đỏ trước, xanh sau — kiểm: `npm test --workspace @silence/studio` → đỏ (module chưa có), sau: 73 file / 485 test pass
- [x] Lõi chết khi đang chạy lượt: lượt kết thúc, dải báo hiện, lõi tự lên lại, tin sau trả lời — kiểm: `npm run studio:e2e -- core-exit` → 3/3 pass (`--repeat-each=3`); cả bộ e2e 6/6 pass
- [x] Không vòng lặp sập: tối đa 3 lần tự khởi động lại / 10 phút, rồi nút — kiểm: test supervisor (`stops restarting after 3 tries`) pass
- [x] tsc Studio sạch — kiểm: `npx tsc --noEmit -p apps/studio` → không lỗi
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → 30 file OK; `npm run check:rules` → 6 rule OK
- [ ] (user) Giết "5ilence core" trong Task Manager khi đang chat: thấy dải báo, lõi lên lại, chat tiếp được.

## Phát sinh

- Explorer không gọi lại `fs.watch` sau khi lõi lên lại → tự làm mới cây file dừng tới khi đổi workspace (Explorer đang do T-165 sửa).
- Lõi chết thì tiến trình CLI con (Claude/Codex/agy) trên Windows có thể sống tiếp và vẫn sửa file; lõi mới không biết chúng.

## Nhật ký

### 2026-12-09 · design → build · Opus
- Quyết định: thiết kế (b) như trên; không đổi preload để tránh đụng T-165.
- Bước kế: bước 2.

### 2026-12-09 · bước 2–6 · Opus
- Phát hiện (e2e): bản đầu bỏ quên callback thoát của supervisor trong `index.ts` → lõi chết không ai biết; e2e bắt được, unit test không (chỉ test module).
- Phát hiện: chat mở lại sau khi lõi chết được lõi điền bù lượt dở (T-103.12), nên AI giả có khi chạy lại kịch bản `slow`; e2e chấp nhận cả hai câu trả lời.
- Quyết định: e2e này đặt giới hạn 120 s (hai lượt + khởi động lại; một lần chạy mất 48 s trên máy bận).
