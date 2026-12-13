---
id: T-007
title: 2.2 Studio chạy tiếp ở khay khi đóng cửa sổ
type: feature
status: done
phase: verify
area: [studio, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-007-tray
pr: 318
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 👤 **Hỏi:** việc tiếp theo trong Later cần thiết để hoàn thiện app.
- 🤖 **Đề xuất:** T-007, vì đóng cửa sổ hiện tắt cả lõi và ngắt việc đang chạy; lộ trình giai đoạn 2 chỉ xong khi "đóng cửa sổ thì việc vẫn chạy".
- 👤 **Chọn:** làm T-007, tự làm tới merge không hỏi; thiết kế Opus high, rà bằng phản biện độc lập tối đa 2 vòng.
- Nguồn: chat «việc tiếp theo trong Later» · 2026-12-14

## Mục tiêu

Bấm X (hoặc Alt+F4) khi AI đang chạy thì việc chạy tiếp: Studio ẩn xuống khay hệ thống, lõi và mọi chat (Claude, Codex, agy) không bị ngắt; mở lại từ khay thấy kết quả. Thoát hẳn chỉ qua menu khay.

## Phạm vi

**Làm:** đóng cửa sổ → ẩn xuống khay; icon khay (mở lại, thoát); hỏi trước khi thoát khi còn chat đang chạy; cài đặt bật/tắt "chạy ở khay khi đóng cửa sổ" (mặc định bật); báo một lần mỗi lần chạy app rằng 5ilence vẫn chạy ở khay; docs.
**Không làm:** tự chạy cùng Windows (xem Thiết kế); chặn mở hai Studio cùng lúc (xem Phát sinh); điều khiển chat từ menu khay.

## Đọc trước

- `apps/studio/src/main/index.ts` → `createWindow`, `app.on("window-all-closed")`, `notifyAway`, `callCoreReviewed` (đưa cửa sổ lên khi có thẻ duyệt cấu hình repo).
- `apps/studio/src/main/notify.ts` → `shouldNotify` (cửa sổ ẩn = báo).
- `apps/studio/src/renderer/App.tsx` → `runs` / `anyBusy` (~dòng 494), effect `keepAwake` (~dòng 1316) là mẫu đẩy trạng thái renderer → main.
- `apps/studio/src/renderer/prefs.ts`, `components/settings/GeneralSection.tsx`, `settingsIndex.ts`, `i18n.ts`.
- `apps/studio/e2e/fixtures.ts` → `launchStudio` (mỗi lần chạy có `--user-data-dir` riêng; `app.close()` của Playwright gọi `app.quit()`).

## Bối cảnh

- Lộ trình mốc 2.2: [`docs/adapters/migration.md`](../../docs/adapters/migration.md) → Giai đoạn 2.
- ADR 0004 (lõi TS ở khay), PRD → Việc cần làm 7.
- Hàng đợi lượt và giới hạn chạy cùng lúc nằm ở lõi (`core.set_limit`), không ở renderer.

## Thiết kế

Hiện trạng: `window-all-closed` → `core.dispose()` + `app.quit()`; mọi lượt đang chạy bị giết.

**Phương án**
- **a) Ẩn cửa sổ (khuyến nghị, đã chốt).** Sự kiện `close` của cửa sổ: nếu không phải đang thoát và cài đặt bật → `preventDefault()` + `win.hide()`. Renderer vẫn sống nên thẻ quyền, thông báo desktop, terminal, xem trước, hàng đợi, review tự động… chạy y như khi thu nhỏ. Tốn RAM của renderer khi ẩn (chấp nhận, như Slack/Discord).
- b) Huỷ cửa sổ, chỉ giữ main + lõi; mở lại thì tạo cửa sổ mới và nạp lại trạng thái. Nhẹ RAM hơn nhưng mọi logic đang ở renderer (thông báo "cần duyệt", thẻ, nhớ tab, chat đang chạy) phải chuyển xuống main/lõi; lớn hơn nhiều, dễ sót. Bỏ.
- c) Không làm gì, nhờ user thu nhỏ. Không đạt mục tiêu. Bỏ.

**Chi tiết a)** (đã sửa sau phản biện vòng 1)
- Cờ `quitting` đặt ở `before-quit` **và** ở sự kiện `query-session-end` / `session-end` của cửa sổ (Windows tắt máy / đăng xuất không bắn `before-quit`). Đóng khi `quitting` → cho đóng như cũ (`window-all-closed` → dispose lõi → quit). Nhờ vậy `app.quit()` của Playwright, Ctrl+C dev server, tắt máy vẫn thoát bình thường, không hỏi.
- Tray (`Tray` + `nativeImage` từ `resources/icon.png`, thu 16×16): tạo khi app sẵn sàng, cả khi cài đặt tắt. Bấm trái → hiện + focus. Menu: "Open 5ilence", "Quit 5ilence". Tooltip cố định "5ilence".
- **Số chat đang chạy hỏi lõi, không lấy từ renderer** (renderer reload/crash thì `runs` về rỗng → thoát mà không hỏi). RPC mới của lõi `session.running` → `{ count }` = số chat có lượt đang chạy, đang chuẩn bị hoặc đang xếp hàng. Main gọi lúc bấm Quit (hạn 2 s); lỗi/quá hạn → hỏi chung "Chats may still be running".
- Thoát từ menu khay khi `count > 0` → hộp thoại ("N chats are still running. Quitting stops them.", Quit / Cancel). Cài đặt tắt mà bấm X khi `count > 0` → cùng hộp thoại (trước đây thoát luôn). `app.quit()` từ nơi khác không hỏi.
- Renderer đẩy cài đặt xuống main qua IPC `silence-tray-prefs` `{ closeToTray: boolean }` (cùng mẫu `keepAwake`); main kiểm kiểu, sai kiểu thì giữ mặc định `true`.
- Renderer crash khi đang ẩn thì thông báo "cần duyệt" (do renderer gửi) im lặng → `render-process-gone` (trừ `clean-exit`) thì main `reload()` trang, tối đa 3 lần / 10 phút để không lặp.
- Lần đầu ẩn trong một lần chạy app: một thông báo desktop "5ilence is still running in the tray" (bấm thì mở lại), để user không tưởng app đã tắt rồi mở Studio thứ hai (hai lõi cùng dữ liệu).
- Mọi chỗ main đưa cửa sổ lên (bấm thông báo, thẻ duyệt cấu hình repo) gọi chung `showWindow()` (restore nếu thu nhỏ, `show`, `focus`), vì cửa sổ ẩn thì `focus()` không đủ.
- Logic thuần (quyết định khi đóng, câu hỏi thoát, kiểm kiểu IPC, giới hạn reload) tách ra `apps/studio/src/main/tray.ts` để test bằng vitest.

**Đã bỏ sau phản biện vòng 1:** `backgroundThrottling: false` (đếm ngược thẻ quyền do lõi giữ, IPC không bị bóp; tắt nó còn làm `visibilitychange` không bắn nên lưu lịch sử khi ẩn thành code chết); `activate` của macOS (Windows là chính, khay vẫn mở lại được); số chat trên tooltip.
- Biết trước: thông báo desktop tắt mà chỉ bật nháy taskbar thì cửa sổ ẩn không báo gì; điện thoại (T-015) vẫn duyệt được khi ẩn. Ghi vào docs.

**Thêm sau phản biện vòng 2** (không còn lỗi chặn):
- Sau khi tự nạp lại trang vì crash: một thông báo desktop "Studio reloaded after a crash" để user mở xem, vì thẻ quyền đang chờ không hiện lại sau reload (lỗi có sẵn, cả Ctrl+R; ghi Phát sinh).
- `session.running` không chờ `settle()`; không vào `PASS` của `coreRoute.ts` (chỉ main gọi) và không vào `REMOTE_ALLOW`. Lõi không chạy (`core.current` null) → coi là 0 chat chạy.
- `preventDefault()` gọi đồng bộ trong `close`, trước lời gọi lõi và hộp thoại; chọn Quit thì đặt `quitting` rồi `app.quit()`.

**Đã cân nhắc, bỏ khỏi việc này**
- Tự chạy cùng Windows: app chưa đóng gói (chạy bằng `pnpm studio` = electron-vite dev server); mục đăng nhập Windows trỏ vào `electron.exe` thì cần bản build `out/` còn mới, dễ mở bản cũ hoặc hỏng. Làm khi có bản cài đặt → thêm dòng Later.
- Khoá một Studio (`requestSingleInstanceLock`): khoá theo `userData`, mà user chạy Studio thứ hai để thử (dữ liệu lõi riêng) cùng `userData` → sẽ bị chặn. Ghi Phát sinh.

**Ràng buộc không được phá:** renderer không tự quyết thoát; main kiểm lại mọi giá trị IPC; Playwright `app.close()` vẫn thoát không hỏi.

## Kế hoạch

1. [x] Lõi: `SessionManager.runningCount()` + RPC `session.running` → `{ count }` (`packages/core/src/sessions/manager.ts`, `core.ts`); test trong ca hàng đợi `src/worktrees/worktrees.test.ts`, danh sách method `src/api/jsonrpc.test.ts`.
2. [x] Logic thuần `apps/studio/src/main/tray.ts` + `tray.test.ts`: `closeAction`, `quitNeedsConfirm`, `quitPrompt`, `trayPrefs`, `runningCount`, `within`, `crashReload`.
3. [x] Main `apps/studio/src/main/index.ts`: cờ `quitting` (`before-quit`, `query-session-end`, `session-end`); `close` → `closeAction`; tạo `Tray` (mở / thoát); Quit hỏi `session.running` (2 s); `showWindow()` dùng chung; thông báo một lần khi ẩn; reload khi crash + thông báo; IPC `silence-tray-prefs`; `window-all-closed` giữ như cũ.
4. [x] Renderer: pref `closeToTray` (mặc định `true`) trong `prefs.ts`; công tắc ở Settings → General (`GeneralSection.tsx`, `settingsIndex.ts`, `i18n.ts`); effect đẩy pref (`App.tsx`, cạnh `keepAwake`); preload `trayPrefs`; kiểu `global.d.ts`.
5. [x] E2e `apps/studio/e2e/tray.spec.ts` (AI giả): đóng cửa sổ khi chat đang chạy → cửa sổ ẩn, app còn sống, lượt chạy xong khi ẩn; mở lại thấy câu trả lời; `app.close()` thoát.
6. [x] Docs: `docs/adapters/protocol.md` (`session.running`), `docs/frontend/layout.md` (đóng cửa sổ / khay), `docs/adapters/migration.md` 2.2, `docs/codemap.md` (`tray.ts`).

## Tiêu chí xong

- [x] Đóng cửa sổ khi đang chạy: cửa sổ ẩn, lượt chạy tiếp tới xong, app không thoát — kiểm: `pnpm studio:e2e` (`tray.spec.ts`) → 21 pass (2 test mới)
- [x] Quyết định khi đóng / thoát, giới hạn reload, kiểm kiểu IPC đúng — kiểm: `pnpm --filter @silence/studio exec vitest run src/main/tray.test.ts` → 9 pass
- [x] Lõi đếm đúng chat đang chạy / xếp hàng — kiểm: `pnpm --filter @silence/core exec vitest run src/worktrees/worktrees.test.ts src/api/jsonrpc.test.ts` → ca hàng đợi pass, jsonrpc 10 pass
- [x] Typecheck + vitest Studio + typecheck lõi xanh (tsc sạch, Studio 565 pass) — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .`, `pnpm --filter @silence/studio test`, `pnpm --filter @silence/core typecheck`
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 31 file
- [x] Test lõi xanh trên CI — kiểm: `ci-ok` của PR #318 → xanh
- [ ] (user) Trên Studio thật: bấm X khi chat chạy, icon ở khay, bấm icon mở lại; Quit từ khay khi chat chạy thì hỏi; tắt công tắc ở Settings → General thì X thoát như cũ.

## Phát sinh

- Tự chạy cùng Windows: làm khi có bản cài đặt (app chưa đóng gói).
- Chặn mở hai Studio dùng chung dữ liệu lõi (`requestSingleInstanceLock` theo `userData` sẽ chặn cả Studio thử nghiệm của user; cần khoá theo thư mục dữ liệu lõi).
- Sau reload trang (crash hoặc Ctrl+R) thẻ quyền đang chờ không hiện lại: renderer không hỏi lõi các yêu cầu duyệt còn treo (có sẵn từ trước).
- Quit ngay sau khi lượt vừa xong có thể mất ảnh chụp cuối lượt (`s.closing` còn đang ghi) — hiếm, không đếm vào `session.running` vì `closing` không bao giờ được xoá.

## Nhật ký

### 2026-12-14 · design → build · Opus
- Quyết định: ẩn cửa sổ thay vì huỷ (renderer giữ mọi logic thông báo/thẻ); số chat chạy hỏi lõi, không lấy từ renderer.
- Phản biện độc lập 2 vòng: vòng 1 ra 3 lỗi (đếm từ renderer sai sau reload, `backgroundThrottling` làm hỏng `visibilitychange`, tắt máy Windows không bắn `before-quit`) → đã sửa; vòng 2 không còn lỗi chặn.
- User duyệt trước (tự làm tới merge, không hỏi) trong chat.

### 2026-12-14 · build → verify · Opus
- Phát hiện: Playwright `-- tray.spec.ts` vẫn chạy cả bộ e2e; cả 21 xanh.
- Bước kế: mở PR, chờ `ci-ok`, tick dòng test lõi, đóng việc trong PR rồi merge.
