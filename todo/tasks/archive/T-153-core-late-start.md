---
id: T-153
title: Menu model trống khi lõi khởi động chậm hơn giao diện
type: fix
status: done
phase: verify
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-153-model-menu-slow-core
pr: 223
created: 2026-12-07
updated: 2026-12-08
---

## Ý bạn

- 🤖 **Cảnh báo:** khi làm T-151 thấy menu model chỉ có "Default", nút hiện `claude-opus@cli`, tới khi chat đầu nói chuyện xong với Claude.
- 👤 **Yêu cầu:** làm ngay, song song với T-148 và T-149 (không đụng file của nhau).
- Nguồn: chat điều phối (`local_a8336900`) · 2026-12-08

## Mục tiêu

Studio mở lên mà lõi (packages/core) sẵn sàng chậm hơn cửa sổ thì giao diện vẫn biết lõi đã chạy: menu model có danh sách, danh sách phiên ngoài, giới hạn lượt chạy song song và các chức năng cần lõi đều hoạt động mà không phải đợi chat đầu xong.

## Phạm vi

**Làm:** cách giao diện biết lõi đã sẵn sàng lúc khởi động (`core.status`), test e2e tái hiện.
**Không làm:** `packages/core` (T-149 đang sửa); thông báo tua lại trong `App.tsx` và CSS rewind (T-148); tự khởi động lại lõi khi lõi chết.

## Đọc trước

- `apps/studio/src/main/index.ts` → `createWindow()` rồi `void connectCore()` (dòng ~205): cửa sổ mở trước, `core` chỉ khác `null` sau khi lõi trả `core.ping`.
- `apps/studio/src/main/coreRoute.ts` → `routeRpc`: `core.status` trả `{ running: core !== null }` ngay lúc hỏi.
- `apps/studio/src/renderer/App.tsx` → effect `core.status` (~dòng 596, chỉ chạy một lần lúc mount); mọi effect cần lõi phụ thuộc `coreOn`: `core.set_limit` (~609), `session.rewind_state` (~633), `session.external` (~653), `models.list` theo AI (~1141), `retryModelsIfEmpty` (~1119).
- `apps/studio/e2e/fixtures.ts` → `launchStudio`: đợi dòng log `[core] ready` rồi mới mở thư mục.

## Bối cảnh

- Studio e2e với AI giả: T-151 (`apps/studio/e2e/`, `npm run test:e2e --workspace @silence/studio`).

## Tái hiện

- **Các bước:** mở Studio; lõi trả `core.ping` sau khi renderer đã gọi `core.status` (máy chậm, hoặc lần đầu import lõi). Mở menu model trước khi gửi tin nào.
- **Mong đợi:** menu có danh sách model của Claude (alias trước khi chat đầu chạy).
- **Thực tế:** `core.status` trả `running: false` một lần, renderer không hỏi lại → `coreOn` mãi `false`. `models.list` lúc mount lỗi (lõi chưa chạy), effect theo AI và `retryModelsIfEmpty` bỏ qua vì `coreOn` false → menu chỉ có "Default". Chỉ hồi lại khi `turn_end` gọi `loadModels()` không kèm điều kiện. Cùng lý do: `session.external` trả rỗng, `core.set_limit` không gửi, Bypass bị khoá, "Undo rewind" sau mở lại không hiện.
- **Tái hiện chắc:** biến môi trường chỉ cho test `SILENCE_E2E_CORE_DELAY_MS` làm main đợi trước khi khởi động lõi.

## Thiết kế

Gốc lỗi: renderer chỉ biết lõi chạy hay không qua một câu hỏi lúc mở. Cách sửa:

- **a) `core.status` đợi lõi khởi động xong rồi mới trả lời** (khuyến nghị): main giữ promise của `connectCore()`; `core.status` `await` nó (lõi lỗi thì vẫn trả `running: false`, `connectCore` không ném). Chỉ sửa main, giữ nguyên hợp đồng RPC và renderer. Không xử lý trường hợp lõi chết giữa chừng (lỗi cũ, ghi Phát sinh).
- b) Main đẩy sự kiện `{ core_state: { running } }` qua kênh sự kiện khi lõi sẵn sàng và khi lõi chết; renderer nghe trong `onEvent`. Đúng cả khi lõi chết, nhưng sửa cả main lẫn renderer, đổi hành vi khi lõi chết (UI chuyển sang "lõi không chạy").
- c) Renderer hỏi lại `core.status` mỗi giây tới khi `true`. Bỏ: thăm dò liên tục, không xử lý lõi chết.

- **a') Mọi RPC gửi tới main trong lúc lõi đang khởi động đều đợi khởi động xong** (đã chốt): `routedRpc` `await` promise của `connectCore()` trước khi định tuyến. Như (a) nhưng còn sửa luôn các lệnh gọi sớm khác (`models.list` lúc mount, mở thư mục, tạo chat) thay vì để chúng lỗi "core not running"; không cần sửa renderer.

**Đã chốt:** a' (user cho tự quyết sau khi tự rà, 2026-12-08). Tự rà:
- Treo? `startCore` có timeout 10 s cho `core.ping`; `connectCore` bắt mọi lỗi nên promise luôn resolve → lệnh chờ tối đa ~10 s rồi chạy hoặc lỗi như cũ.
- Thứ tự lệnh: các lệnh chờ cùng một promise được chạy lại theo thứ tự gọi.
- Lõi chết sau khi đã chạy: promise đã xong → lỗi ngay như cũ (lỗi cũ "UI vẫn tưởng lõi chạy" ghi Phát sinh).
- Reload cửa sổ khi lõi đã chạy: trả ngay.
- Lúc đang khởi động UI vẫn coi lõi chưa chạy (`coreOn` false) như trước, chỉ là câu trả lời tới muộn.
- **Đã thử, bỏ:** (a) chỉ cho `core.status` đợi: `models.list` lúc mount vẫn lỗi và in dòng lỗi vào chat, phải sửa thêm renderer.

## Kế hoạch

1. [x] Test tái hiện đỏ: `apps/studio/src/main/index.ts` đọc `SILENCE_E2E_CORE_DELAY_MS` (chỉ số nguyên dương, mặc định 0) và đợi trước `startCore`. `apps/studio/e2e/core-late.spec.ts`: launch với delay ~3 s (fixtures nhận thêm `env`), chưa gửi tin, mở menu model → thấy model Claude (không chỉ "Default"). Kiểm: `npm run test:e2e --workspace @silence/studio -- core-late` **đỏ**.
2. [x] Sửa theo a': `index.ts` giữ `coreStarting = connectCore()`; `routedRpc` `await coreStarting` trước `routeRpc`. Kiểm: spec bước 1 **xanh**.
3. [x] Hồi quy: cả bộ e2e giả, `tsc`, vitest Studio.
4. [x] Docs: `docs/codemap.md` hoặc spec frontend nếu có dòng nói `core.status` trả ngay (grep `core.status` trong `docs/`).

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `npm run test:e2e --workspace @silence/studio -- core-late` → trước sửa đỏ (menu chỉ có menuitem "Default"), sau sửa xanh
- [x] Bộ e2e AI giả vẫn xanh — kiểm: `npm run test:e2e --workspace @silence/studio` → 4 passed, 3 lần liên tiếp (lần chạy đầu ngay sau build lạnh: 2 passed, 2 failed, không tái hiện lại được); Claude thật `--project=live` → 1 passed
- [x] Typecheck Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → exit 0
- [x] vitest Studio xanh — kiểm: `npm test --workspace @silence/studio` → 71 file, 466 test pass
- [ ] (user) Mở Studio thật, chưa gửi tin, mở menu model → có danh sách model Claude

## Phát sinh

- Lõi chết giữa chừng thì UI vẫn tưởng lõi chạy → đã thêm Later T-155.
- Đã bỏ cách lách `win.reload()` trong `e2e/live/stop.spec.ts` (không còn cần).

## Nhật ký

### 2026-12-08 · design · Opus
- Phát hiện: `models.list` lúc mount lỗi khi lõi chưa chạy và in dòng lỗi vào chat; chỉ `turn_end` gọi lại không điều kiện → đó là lý do "tới khi chat đầu xong".
- Bước kế: cổng duyệt (chọn a/b), rồi bước 1.

### 2026-12-08 · build/verify · Opus
- Quyết định: chốt a' sau tự rà (user cho tự quyết); cổng `coreStarting` chỉ đợi `startCore`, không đợi `core.info` (`core.info` không có timeout, treo thì sẽ treo mọi RPC).
- Phát hiện: lần chạy e2e đầu ngay sau build lạnh có 2 test hỏng, 3 lần sau đều xanh.
