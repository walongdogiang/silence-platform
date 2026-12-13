---
id: T-199
title: Nâng Electron và thư viện chạy trong app theo cảnh báo bảo mật (Dependabot)
type: fix
status: done
phase: verify
area: [studio, core]
size: M
model: opus
model-build: sonnet
depends: []
branch: fix/T-199-dependabot-alerts
pr: 304
created: 2026-12-13
updated: 2026-12-13
---

## Ý bạn

- 🤖 **Đề xuất:** làm T-199 trước (rủi ro bảo mật), thiết kế Opus, code Sonnet.
- 👤 **Yêu cầu:** làm T-199 tự động tới merge, tự rà + phản biện độc lập tối đa 3 vòng, không hỏi.
- Nguồn: chat «Việc tiếp theo» · 2026-12-13

## Mục tiêu

GitHub (Dependabot) báo 123 cảnh báo mở trên `main` (6 critical, 30 high). Lọc cái chạm phần chạy thật của Studio, nâng thư viện đó, để còn lại chỉ cảnh báo của công cụ dev.

## Phạm vi

**Làm:** Electron (nền chạy Studio, ~105 cảnh báo); `cross-spawn` (lõi dùng qua MCP SDK để chạy tiến trình con trên Windows, 4 cảnh báo); sửa code Studio theo API Electron đổi; docs liên quan.
**Không làm:** vite / vitest / esbuild / tinypool / @vitest/mocker (công cụ build và test, ~16 cảnh báo): cần nâng dây chuyền electron-vite 2 → 5, vite 5 → 7, vitest 2 → 4, nhiều thay đổi cấu hình; tách việc riêng (T-200).

## Bối cảnh

- Danh sách cảnh báo: `gh api repos/{owner}/{repo}/dependabot/alerts?state=open`.
- Studio chưa đóng gói: user chạy `pnpm studio` (electron-vite dev) hằng ngày, nên Electron trong `node_modules` chính là bản đang chạy.
- Đổi API Electron: https://github.com/electron/electron/blob/main/docs/breaking-changes.md (mục 34.0 → 45.0).

## Thiết kế

Kiểm từng bản ứng viên với mọi khoảng phiên bản lỗi của các cảnh báo đang mở (script tạm, không commit):

| Electron | Còn cảnh báo | Ghi chú |
|---|---|---|
| 39.8.10 | 12 | dòng cuối cài được bằng Node 20 theo `engines`, nhưng đã hết hỗ trợ |
| 43.9.2 / 44.12.2 / 45.7.0 | 0 | đang được hỗ trợ (3 dòng mới nhất); khai báo `engines.node >= 22.12` |

- **a) (Đã chốt)** Electron 33.4.11 → **45.7.0** (bản mới nhất) + `cross-spawn` 7.0.6 → 7.1.2 (chỉ đổi lockfile, nằm trong `^7.0.5` của MCP SDK). Dòng mới nhất sống lâu nhất trước khi hết hỗ trợ; đổi code chỉ một chỗ.
- b) Electron 43.9.2: tránh đổi clipboard (đổi ở 44) nhưng hết hỗ trợ sớm nhất (khi 46 ra), vẫn cần Node 22 như 45. Bỏ.
- c) Gộp luôn vite/vitest/electron-vite: một PR lớn, nhiều thay đổi cấu hình không liên quan Electron, khó lần lỗi. Bỏ, tách T-200.

Thay đổi Electron 34 → 45 đã rà với code Studio:
- `clipboard.writeImage` bị bỏ ở 44 (clipboard theo W3C, hàm trả Promise) → `await clipboard.write([new ClipboardItem({ "image/png": Blob })])` trong `apps/studio/src/main/index.ts` (handler `silence-copy-image`). Đã thử thật trên 45.7.0: ghi rồi đọc lại đúng PNG.
- Electron ≥ 42 không tự tải binary khi `pnpm install` nữa → `dev` phải gọi `ensure:electron` trước (e2e đã có). Không có bước này thì thư mục chính sau `git pull` + `pnpm install` mở `pnpm studio` sẽ lỗi "Electron failed to install correctly".
- `app.commandLine` đổi chữ hoa thành chữ thường (36): đã thử thật, giá trị `OverlayScrollbar` vẫn giữ nguyên.
- Preload sandbox mất `Buffer`/shim Node (45): preload của Studio chạy `sandbox: false`, không ảnh hưởng; pane Xem trước sandbox nhưng không có preload.
- `ELECTRON_RUN_AS_NODE` (cầu nối agy) vẫn chạy ở bản dev của Electron.
- Phản biện độc lập vòng 1 tìm thêm 2 chỗ, đã thử thật trên 45.7.0 và sửa:
  - Hộp chọn thư mục luôn mở ở Downloads từ Electron 43 (hệ điều hành thôi nhớ thư mục cũ) → renderer gửi workspace đang mở, main mở hộp ở thư mục cha (`main/pickFolder.ts::folderPickerStart`, chỉ nhận đường dẫn tuyệt đối).
  - Lõi (utility process) gặp Promise reject không bắt thì chỉ in cảnh báo và chạy tiếp từ Electron 37 (thử: tiến trình còn sống sau 3 giây); code lõi viết với giả định "Node sẽ dừng lõi" và Studio tự khởi động lại lõi khi nó chết (T-155) → `host/utility.ts` bắt `unhandledRejection`, in lỗi bằng ghi đồng bộ rồi thoát mã 1 (thử: in đủ stack, thoát 1).
- Phản biện vòng 2: diff dùng được; sửa thêm: handler chỉ thoát khi không có listener `unhandledRejection` nào khác (đúng như Node mặc định), e2e copy ảnh trả lại chữ trong clipboard của user sau khi chạy. CI chạy Studio trên `windows-latest`, Node 22 mới nhất (≥ 22.12).
- Giữ hoãn vite/vitest (phản biện đồng ý) nhưng T-200 nên làm ngay sau: dev server của vite chạy mỗi khi mở `pnpm studio`.
- Node: Electron ≥ 40 khai báo `engines.node >= 22.12` (máy user Node 20.20.2, CI Node 22). Cài và tải binary trên Node 20 đã thử chạy được, pnpm không chặn. README nâng yêu cầu lên Node 22.12+; user nên nâng Node khi tiện.

## Kế hoạch

1. [x] Nâng Electron 45.7.0 (`apps/studio/package.json`) + `cross-spawn` 7.1.2 (lockfile) — kiểm: `pnpm why -r cross-spawn` → 7.1.2; `require('electron/package.json').version` → 45.7.0.
2. [x] Ghi ảnh clipboard theo API mới — `apps/studio/src/main/index.ts` → handler `silence-copy-image` — kiểm: tsc Studio sạch; e2e mới `e2e/copy-image.spec.ts` xanh.
3. [x] `dev` gọi `ensure:electron` trước electron-vite — `apps/studio/package.json` — kiểm: `node node_modules/electron/install.js` chạy được (tải khi thiếu; 0,46 giây khi đã có); `pnpm studio` thật để user kiểm (tiêu chí `(user)`).
4. [x] Docs: README (Node 22.12+, lần đầu tải Electron), `docs/testing-e2e.md` (lý do `ensure:electron`); `docs/adapters/claude-sdk.md` nhắc Electron 33.4 là bản ghi spike cũ, giữ nguyên — kiểm: `pnpm check:docs` → OK 31 file.
5. [x] Thêm T-200 (công cụ dev) và T-201 (`findElectron`) vào Later.
6. [x] Sửa theo phản biện: hộp chọn thư mục (`main/pickFolder.ts` + test), lõi thoát khi Promise reject không bắt (`host/utility.ts`) — kiểm: probe trên Electron 45 (thoát 1, in stack), vitest Studio.

## Tiêu chí xong

- [x] Không còn cảnh báo mở nào của Electron và `cross-spawn` cho bản trong lockfile — kiểm: script khoảng phiên bản (186 khoảng) trên 45.7.0 / 7.1.2 → 0 khớp; sau merge xem lại `gh api …/dependabot/alerts?state=open`.
- [x] Studio typecheck + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → sạch; `pnpm --filter @silence/studio test` → 86 file, 556 pass.
- [x] Lõi typecheck xanh, test chạy Electron thật xanh — kiểm: `pnpm --filter @silence/core typecheck` → sạch; `vitest run src/browser/electron.test.ts src/terminal/terminals.test.ts` → 13 pass (gồm 2 test mở app Electron thật).
- [x] Studio chạy trên Electron 45 qua Playwright (AI giả) — kiểm: `pnpm studio:e2e` → 19 pass (gồm `copy-image.spec.ts` mới, terminal node-pty, lõi chết rồi khởi động lại).
- [ ] Test lõi xanh trên CI — kiểm: `ci-ok` của PR.
- [ ] (user) Mở `pnpm studio` ở thư mục chính sau khi pull: app lên, copy ảnh trong khung xem ảnh dán được, terminal gõ được.

## Phát sinh

- `ELECTRON_SKIP_BINARY_DOWNLOAD` trong `.github/workflows/ci.yml` không còn tác dụng từ Electron 42 (vô hại); sửa workflow cần user đồng ý.
- `onlyBuiltDependencies: electron` trong `pnpm-workspace.yaml` thừa từ Electron 42 (không còn bước cài); vô hại.
- `packages/core/src/browser/electron.ts::findElectron` cần `path.txt`: dự án của user dùng Electron ≥ 42 mà chưa chạy Electron lần nào sẽ bị báo nhầm "chưa cài Electron" (phản biện vòng 1).
