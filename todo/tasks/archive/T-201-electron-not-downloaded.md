---
id: T-201
title: Trình duyệt Electron của lõi báo đúng khi Electron chưa tải bản chạy
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-201-electron-not-downloaded
pr: 307
created: 2026-12-13
updated: 2026-12-13
---

## Ý bạn

- 👤 **Yêu cầu:** làm T-201: lõi nhận ra dự án có Electron nhưng chưa tải bản chạy, rồi chỉ đúng cách tải hoặc tự tải; có test; chạy `electron.test.ts` ở máy.
- Nguồn: phiên làm T-202 giao (`local_7f883f1a-9003-425e-b073-1ada0984305a`) · 2026-12-13

## Mục tiêu

`browser_open_app` không báo "chưa cài Electron" với dự án đã cài Electron mà bản chạy chưa được tải; lỗi nói đúng việc cần làm.

## Phạm vi

**Làm:** `browser/electron.ts::findElectron` và test của nó.
**Không làm:** lõi tự tải Electron; đổi quyền / Risk Engine; `apps/studio/e2e/live/electron-app.spec.ts`.

## Đọc trước

- `packages/core/src/browser/electron.ts::findElectron`; gọi từ `browser/playwright.ts::openApp`.
- `docs/security/permissions.md` mục "App Electron của project": lõi chỉ **đọc** file của gói, không chạy mã project, không tải.

## Tái hiện

1. Worktree mới, `pnpm install` (Electron 45.7.0: `package.json` không còn `postinstall`, không có `path.txt`, không có `dist/`).
2. Agent gọi `browser_open_app`.
- **Mong đợi:** báo Electron đã cài nhưng chưa tải, kèm lệnh tải.
- **Thực tế:** "This project has no Electron installed … Install the project's dependencies first" (đọc từ code).

## Thiết kế

**Đã chốt (a, user duyệt 2026-12-13):** lõi chỉ nhận ra và chỉ cách tải. Trong vòng dò, `node_modules/electron/package.json` có mà `path.txt` không → dừng ở gói **gần nhất** (đúng cách Node tìm gói), lỗi đưa lệnh `node "<đường dẫn tuyệt đối của gói>/install.js"`. Trường hợp có `path.txt` mà thiếu file chạy dùng cùng lệnh.

- Không gợi ý `npx install-electron`: chạy sai thư mục thì npx đi tìm gói trên npm registry.
- Lệnh đó được Risk Engine xếp `logged` / `RUN_SCRIPT` (đã thử bằng `classify`): chế độ Auto tự chạy, hiện trong chat và audit; Manual thì hỏi.
- (b) lõi tự chạy `install.js`: chạy mã trong `node_modules` của project ngay trong lõi, không qua cổng quyền, trái quy định ở `permissions.md`.

## Kế hoạch

1. [x] Test đỏ trong `browser/electron.test.ts`: gói không có `path.txt`; gói gần nhất chưa tải thắng gói đã tải ở trên; có `path.txt` thiếu file chạy → lỗi chứa đường dẫn `install.js`. Kiểm: vitest file này, thấy đỏ.
2. [x] Sửa `findElectron`; lý do skip của test chạy thật kèm lệnh tải. Kiểm: vitest file này xanh, typecheck lõi.
3. [x] Trên worktree này (Electron chưa tải): lấy đúng lệnh lõi in ra cho `apps/studio`, chạy nó, chạy lại `electron.test.ts`.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/browser/electron.test.ts` → trước: 3 failed; sau: 7 passed, 2 skipped (chưa tải)
- [x] Lệnh trong lỗi chạy được thật trên bố cục pnpm, sau đó `findElectron` trả file chạy — kiểm: bước 3 → lõi in `node "…\apps\studio\node_modules\electron\install.js"`, chạy exit 0, rồi `findElectron(apps/studio)` trả `…\dist\electron.exe`
- [x] Test Electron thật chạy, không bị bỏ qua — kiểm: cùng lệnh vitest sau khi tải → 9 passed, 0 skipped
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → không lỗi
- [ ] Toàn bộ test lõi xanh — kiểm: `ci-ok` của PR

## Nhật ký

### 2026-12-13 12:15 · design + plan · Sonnet
- Phát hiện: `index.js` của Electron 45 tự tải khi được `require`; chỉ lõi (đọc `path.txt`) và test là không kích hoạt việc đó.

### 2026-12-13 12:40 · bước 1–3 · Opus
- Quyết định: dừng ở gói gần nhất có `package.json` (như Node), không đi lên lấy gói đã tải ở thư mục cha: chạy app bằng Electron khác bản dự án khai báo dễ sai.
- Phát hiện: lý do skip của test chạy thật giờ ghi lệnh `install-electron`; `docs/security/permissions.md` ("Không có thì báo lỗi, không tải") vẫn đúng nên không sửa.
