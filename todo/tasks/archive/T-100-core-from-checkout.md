---
id: T-100
title: Studio chạy từ worktree nạp lõi của thư mục chính
type: fix
status: done
phase: verify
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-100-core-from-checkout
pr: 184
created: 2026-12-05
updated: 2026-12-06
---

## Ý bạn

- 🤖 **Cảnh báo:** thử T-099 trên worktree thấy shell khởi động lại mỗi lần đổi chat, vì Studio của worktree chạy lõi cũ của `main` (phát sinh T-099, đã thấy trên app).
- 👤 **Chọn:** làm ngay, chạy song song với T-103.13 và T-125 (chat điều phối · 2026-12-06).

## Mục tiêu

`npm run studio` (hay `studio:watch`) chạy trong một worktree thì Studio dùng lõi `packages/core` của **chính worktree đó**, để thử tính năng lõi trên nhánh cho kết quả đúng.

## Phạm vi

**Làm:** chỗ Studio main nạp lõi (`apps/studio/src/main/core.ts`) + test của nó; ghi một dòng trong `docs/codemap.md` nếu cần.
**Không làm:** `npm install` riêng cho từng worktree; đóng gói app (chưa có bản đóng gói); sửa `packages/core`.

## Đọc trước

- `apps/studio/src/main/core.ts` → `coreEntry()`, `startCore()` (import `RpcClient`, `portTransport` từ `@silence/core`).
- `apps/studio/src/main/core.test.ts` (test hiện có chỉ kiểm đuôi đường dẫn).
- `apps/studio/electron.vite.config.ts`: main dùng `externalizeDepsPlugin()` nên `@silence/core` giữ nguyên là import trần, Node tìm lúc chạy.
- `apps/studio/package.json` → `predev` build lõi **của checkout đang chạy** (worktree), nhưng bản build đó không được dùng.

## Tái hiện

- Bước: trong worktree (không có `node_modules` riêng) chạy `npm run studio`.
- Mong đợi: lõi chạy từ `<worktree>/packages/core/dist`.
- Thực tế (đã kiểm 2026-12-06 bằng `createRequire` từ `apps/studio` của worktree): `@silence/core/host/utility` → `D:\vuhieu\5ilence\packages\core\dist\host\utility.js`, tức thư mục chính. Nguyên nhân: worktree không có `node_modules`, Node đi ngược lên tới `D:\vuhieu\5ilence\node_modules`, nơi `@silence/core` là symlink workspace trỏ về `packages/core` của thư mục chính. Cả hai chỗ bị ảnh hưởng: tiến trình lõi (`coreEntry`) và `RpcClient`/`portTransport` mà main import.

## Thiết kế

- **a) (Đã chốt, chờ duyệt)** Main tìm lõi theo vị trí của chính nó: thư mục gốc checkout = 4 cấp trên file đang chạy (`apps/studio/out/main/index.js` khi chạy, `apps/studio/src/main/core.ts` khi test — cùng độ sâu). Có `<gốc>/packages/core/dist/host/utility.js` thì fork file đó và nạp `RpcClient` bằng `import()` động từ `<gốc>/packages/core/dist/index.js`; không có thì quay về cách cũ (`createRequire().resolve`) và in cảnh báo. Main in một dòng log đường dẫn lõi đang dùng. Phụ thuộc của lõi (agent-sdk, node-pty…) vẫn tìm ngược lên `node_modules` thư mục chính — đúng như hiện nay.
- **b) Chỉ cảnh báo** khi lõi khác renderer: cả hai đều version `0.1.0`, phải thêm mã build/git sha mới so được; user vẫn phải tự sửa. Bỏ.
- **c) `npm install` trong mỗi worktree**: đúng chuẩn Node nhưng mỗi worktree tải lại Electron và vài trăm MB, chậm mỗi lần mở việc. Bỏ.
- **d) Cân nhắc (chưa thử), bỏ:** alias `@silence/core` trong `electron.vite.config.ts` và bỏ externalize → vite gói cả lõi (kèm `node-pty` native) vào bundle main, dễ hỏng. Không dùng.
- Ràng buộc: renderer không đổi; không bind thêm gì; thư mục chính (một checkout duy nhất, CI) chạy y như cũ.

## Kế hoạch

1. [x] **Test đỏ tái hiện** — `apps/studio/src/main/core.test.ts`: `coreEntry()` phải nằm trong gốc checkout của chính file test (`resolve(__dirname, "../../../..")`). Kiểm: `npx vitest run src/main/core.test.ts` trong worktree → **đỏ** (đang trỏ thư mục chính).
2. [x] **Sửa `coreEntry`** — `core.ts`: hàm thuần `pickCoreDir(ownRoot, exists)` trả thư mục lõi của checkout nếu có `dist/host/utility.js`, không thì `null` → fallback `createRequire().resolve` + `console.warn`. Kiểm: test bước 1 xanh; thêm test cho nhánh fallback (`exists` trả `false`).
3. [x] **`RpcClient` cùng nguồn** — `startCore`: chỉ giữ `import type` tĩnh; `RpcClient`/`portTransport` lấy bằng `import(pathToFileURL(<coreDir>/dist/index.js))`, cùng thư mục với entry. Log `[core] <đường dẫn>` một dòng. Kiểm: test `coreModuleUrl()` (hoặc tên tương đương) trỏ cùng gốc; `npx tsc --noEmit -p apps/studio`.
4. [x] **Kiểm toàn Studio + docs** — `npm test --workspace @silence/studio`, `npx tsc --noEmit -p apps/studio`; `docs/codemap.md` thêm "Studio nạp lõi từ đâu → `main/core.ts::coreEntry`" nếu chưa có; `npm run check:docs`.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước sửa, xanh sau (chạy trong worktree) — kiểm: `npx vitest run src/main/core.test.ts` (cwd `apps/studio`) → trước: 1 failed (nhận `d:/vuhieu/5ilence/packages/core/…`); sau: 4 pass
- [x] Không có lõi trong checkout → quay về cách cũ, có cảnh báo — kiểm: test fallback trong `core.test.ts` → pass
- [x] Typecheck + vitest Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npx vitest run` (apps/studio) → 61 file, 408 pass
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 29 file
- [ ] (user) Chạy `npm run studio` trong một worktree: log main in `[core] …\.claude\worktrees\…\packages\core\dist\…`; thư mục chính vẫn chạy bình thường

## Nhật ký

### 2026-12-06 · design → plan · Opus
- Phát hiện: nguyên nhân đã xác nhận bằng `createRequire` (xem Tái hiện); `predev` build lõi worktree nhưng không dùng.
- Bước kế: chờ user duyệt ở cổng, rồi bước 1.

### 2026-12-06 · bước 1–4 · Opus
- Quyết định: `RpcClient`/`portTransport` nạp bằng `import()` động từ cùng thư mục lõi; type vẫn import tĩnh.
- Phát hiện: `out/` bị chặn đọc trong phiên agent nên chưa soi bundle main; đã kiểm bằng script mô phỏng (gốc = 4 cấp trên `out/main`) → import lõi worktree được, `electron-vite build` exit 0.
- Chưa kiểm: chạy Studio thật trong worktree (tiêu chí `(user)`).
