---
id: T-212
title: Chặn mở hai Studio dùng chung dữ liệu lõi
type: feature
status: done
phase: verify
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-212-single-studio
pr: 320
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 🤖 **Đề xuất:** khi làm T-007 (Studio ẩn xuống khay): mở Studio lần hai trong lúc Studio cũ đang ẩn ở khay thì chạy thêm một lõi trên cùng dữ liệu; nên đưa cửa sổ cũ lên thay vì vậy.
- 👤 **Yêu cầu:** "Làm T-212: Tự động làm, không cần hỏi tôi"; thiết kế Opus high, rà bằng /phan-bien (subagent độc lập, tối đa 2 vòng), code effort medium, xong thì tự merge khi CI xanh.
- Nguồn: chat T-212 · 2026-12-14

## Mục tiêu

Mở Studio lần hai khi đã có một Studio chạy trên cùng thư mục dữ liệu lõi (`coreDataDir()`) → không chạy lõi thứ hai (hai lõi ghi chung `events.jsonl`, `audit.jsonl`, cùng phiên Claude), mà đưa cửa sổ Studio đang chạy lên (kể cả khi nó ẩn ở khay) rồi thoát. Studio thử nghiệm với `SILENCE_CORE_DATA` khác vẫn chạy song song được.

## Phạm vi

**Làm:** khoá một-Studio-mỗi-thư-mục-dữ-liệu trong main của Studio; Studio thứ hai báo Studio đầu hiện cửa sổ; test đơn vị + e2e; cập nhật spec `docs/frontend/layout.md` và `docs/codemap.md`.
**Không làm:** chặn lõi chạy ngoài Studio (CLI, test lõi); chuyển tham số dòng lệnh (mở thư mục, deep link) từ Studio thứ hai sang Studio đầu; tự chạy cùng Windows.

## Đọc trước

- `apps/studio/src/main/index.ts` — `app.whenReady` (đăng ký IPC, `createWindow`, `createTray`, `core.connect`), `showWindow`, `window-all-closed`.
- `apps/studio/src/main/core.ts` — `coreModuleUrl()` (nạp module lõi động), `startCore` (lõi kế thừa `process.env`).
- `packages/core/src/sessions/personal.ts::coreDataDir` — `SILENCE_CORE_DATA` hoặc `%LOCALAPPDATA%/silence/core`; xuất ở `packages/core/src/index.ts`.
- e2e: `apps/studio/e2e/fixtures.ts::launchStudio` (mỗi test một `SILENCE_CORE_DATA` + `--user-data-dir` riêng), `e2e/tray.spec.ts`.

## Thiết kế

Khoá dựng sẵn của Electron (`app.requestSingleInstanceLock`) khoá theo thư mục hồ sơ `userData`, không theo thư mục dữ liệu lõi. Hôm nay Studio thử nghiệm (`SILENCE_CORE_DATA` riêng) dùng chung `userData` với Studio chính, nên còn khôi phục nhầm tab và workspace của Studio chính (`silence.shell.openTabs`, `silence.shell.workspace` trong localStorage) trên một lõi khác.

- **d) Hồ sơ theo thư mục dữ liệu + khoá Electron (chốt, sau phản biện vòng 1).** Trước `ready`: thư mục dữ liệu lõi khác mặc định và không có `--user-data-dir` tường minh → `app.setPath("userData", <mặc định>-<hash 12>)` (giữ luôn, API có tài liệu). Rồi `app.requestSingleInstanceLock()`: thua → thoát ngay, không tạo cửa sổ/khay/lõi; thắng → `second-instance` gọi `showWindow()`. Electron tự cho Studio đầu quyền đưa cửa sổ lên trước (`AllowSetForegroundWindow`), không cần pipe, giao thức hay mẹo focus.
- a) Named pipe / Unix socket tự viết theo hash thư mục dữ liệu. **Bỏ** (phản biện vòng 1): phải tự lo giao thức, thử lại, socket mồ côi, race hai Studio cùng xoá socket trên Unix, chủ đang thoát vẫn trả lời, mẹo focus không chắc chắn.
- b) Đổi tạm `userData` rồi trả lại sau khi khoá. **Bỏ:** hành vi không có trong tài liệu.
- c) File khoá `wx` + pid. **Bỏ:** pid bị dùng lại sau crash; vẫn cần kênh báo hiện cửa sổ.

**Chi tiết (d), sau phản biện vòng 2:**
- Hồ sơ của Studio dùng thư mục dữ liệu khác mặc định: `<thư mục dữ liệu>/studio-profile` (không hash, không realpath). Xoá thư mục dữ liệu thử nghiệm là xoá luôn hồ sơ, không để hồ sơ rác trong `%APPDATA%`. Lõi chỉ đọc tên cố định trong thư mục dữ liệu (`sessions/`, `chats/`, `agy/`, file json/jsonl), không quét gốc, nên thư mục `studio-profile` không ảnh hưởng.
- Module mới `apps/studio/src/main/singleStudio.ts` (không phụ thuộc Electron): `sameDir(a, b, platform)` (resolve; Windows không phân biệt hoa thường, bỏ dấu `\` cuối) và `studioUserData(dataDir, defaultDataDir, platform)` → `null` khi cùng thư mục mặc định, ngược lại `<dataDir>/studio-profile`.
- `core.ts::loadCoreDataDirs()`: nạp động `<coreDir()>/dist/sessions/personal.js` (chỉ dùng module có sẵn của Node) → `{ dataDir: coreDataDir(process.env), defaultDir: coreDataDir(env bỏ SILENCE_CORE_DATA) }`. Lõi thấy `{...process.env, SILENCE_REMOTE_WEB}` nên cùng kết quả.
- `index.ts`, mức trên cùng (ESM, top-level await), trước `app.whenReady`: không có `--user-data-dir` tường minh → `setPath("userData", …)` khi `studioUserData` khác `null` (nạp lỗi → giữ nguyên, log); `app.isReady()` đã true → log lỗi (bắt sớm việc `setPath` quá muộn). `primary = app.requestSingleInstanceLock()`; thua → log một dòng `another Studio uses <dir>; brought it up. Set SILENCE_CORE_DATA to run separately.`, `app.quit()`, `whenReady` return ngay; thắng → `app.on("second-instance", showWindow)`.
- **Ràng buộc:** Studio có `SILENCE_CORE_DATA` khác chạy song song được; e2e hiện có (mỗi test `--user-data-dir` riêng) không đổi.
- **Giới hạn chấp nhận:** `--user-data-dir` tường minh khác nhau với cùng thư mục dữ liệu vẫn lọt khoá (chỉ dev/e2e); hai cách viết khác nhau của cùng thư mục (junction, `subst`) cho hai hồ sơ khác nhau; Studio thứ hai mở đúng lúc Studio đầu đang thoát (~1 s), hoặc lúc `electron-vite dev` khởi động lại main, có thể thoát theo, user mở lại; Studio thử nghiệm lần đầu sau việc này mở với hồ sơ trống. `pnpm studio` từ worktree trên thư mục dữ liệu mặc định giờ không mở mà đưa Studio chính lên (đúng ý: chung dữ liệu); muốn chạy riêng thì đặt `SILENCE_CORE_DATA`.

## Kế hoạch

1. [x] `singleStudio.ts` + `singleStudio.test.ts`: `sameDir`, `studioUserData` (cùng mặc định → null; khác hoa thường/dấu `\` cuối trên win32 → null; khác → `<dir>/studio-profile`; posix phân biệt hoa thường). Kiểm: vitest file đó.
2. [x] `core.ts::loadCoreDataDirs`, `index.ts` mức trên cùng: setPath + khoá + `second-instance` + guard trong `whenReady`. Kiểm: `tsc` Studio.
3. [x] e2e `apps/studio/e2e/single-studio.spec.ts` (fixture trả thêm `env` và `studioDir`): (a) Studio đầu ẩn xuống khay, chạy Electron thứ hai cùng `--user-data-dir` + `SILENCE_CORE_DATA` → thoát mã 0 trong 20 s, cửa sổ Studio đầu hiện lại; (b) không `--user-data-dir`: `userData` = `<data>/studio-profile`, Studio thứ hai cùng thư mục dữ liệu thoát mã 0; Studio với thư mục dữ liệu khác vẫn chạy. Tiến trình phụ có timeout và bị kill trong `finally`. Kiểm: `pnpm studio:e2e` riêng spec này.
4. [x] Docs: `docs/frontend/layout.md` (bỏ "chưa có: chặn mở hai Studio", thêm hành vi), `docs/codemap.md` (dòng khay T-007), README mục chạy Studio thử nghiệm nếu có nhắc `SILENCE_CORE_DATA`. Kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] Hồ sơ theo thư mục dữ liệu đúng (unit) — kiểm: `pnpm --filter @silence/studio exec vitest run src/main/singleStudio.test.ts` → 5 pass
- [x] Typecheck + toàn bộ vitest Studio xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .`, `pnpm --filter @silence/studio test` → tsc sạch, 570 pass
- [x] Studio thứ hai cùng dữ liệu thoát và đưa Studio đầu (đang ẩn) lên; Studio khác dữ liệu chạy song song — kiểm: e2e `single-studio.spec.ts` → 2 pass
- [x] e2e khay cũ không vỡ — kiểm: e2e `tray.spec.ts` → 2 pass
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 31 file
- [ ] (user) Mở Studio, đóng xuống khay, mở Studio lần nữa từ shortcut/lệnh → cửa sổ cũ hiện lên **trên cùng và có focus**, không có Studio thứ hai

## Nhật ký

### 2026-12-14 · design · Opus
- Quyết định: phương án (a), xem Thiết kế.
- Bước kế: phản biện thiết kế bằng subagent, rồi Kế hoạch + Tiêu chí.

### 2026-12-14 · build/verify · Opus
- Quyết định: phương án (d) sau 2 vòng phản biện (vòng 1 bỏ pipe tự viết; vòng 2 đưa hồ sơ vào thư mục dữ liệu, thêm e2e không `--user-data-dir`).
- Phát hiện: top-level await trong main ESM chạy xong trước `ready` (e2e kiểm `userData` = `<data>/studio-profile`).
