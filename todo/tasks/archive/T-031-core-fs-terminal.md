---
id: T-031
title: 2.1b Lõi nhận fs.* và terminal (node-pty)
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model: opus
model-build: sonnet
depends: [T-006]
branch: feat/T-031-core-fs-terminal
pr: 114
created: 2026-11-26
updated: 2026-11-28
---

## Ý bạn

- Gom từ lộ trình: [bảng kiểm kê T-006](T-006-remove-rust-engine.md#thiết-kế), mục đích "giao diện hoá Claude CLI" (ADR 0004 → Mục đích).
- 👤 **Chọn:** bắt đầu T-031 · 2026-11-28

## Mục tiêu

Lõi TS phục vụ RPC fs.* và terminal, thay phần Engine Rust (`pty.rs`, `fs.*`), để Studio không cần Engine cho hai việc này.

## Phạm vi

Theo [bảng kiểm kê T-006](T-006-remove-rust-engine.md#thiết-kế). Claude CLI không có các phần này (desktop app có) nên lõi tự làm.

**Làm:**
- `fs.tree`, `fs.read`, `fs.read_image` trên lõi (port nhỏ từ RPC `fs.*` của Engine).
- `terminal.start`, `terminal.write` + sự kiện terminal bằng `node-pty`; khoá theo workspace/chat thay vì phiên Engine (hôm nay ở chat lõi terminal báo lỗi âm thầm).
- `engine.data_dir` → lõi trả thư mục dữ liệu của lõi (Settings → Dữ liệu → Mở thư mục).
- Route trong `coreRoute.ts`; test.

**Không làm:** lịch sử chat (T-032), xoá Rust (T-035).

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.

## Đọc trước

- Engine hôm nay: `crates/runtime/src/rpc.rs` → nhánh `fs.tree` / `fs.read` / `fs.read_image` / `terminal.*` / `engine.data_dir`, `terminal_start`; `crates/runtime/src/pty.rs`; `crates/tools/src/lib.rs` → `Workspace::resolve`, `tree`, `read_raw`; `crates/tools/src/image.rs` → `read_image`.
- Lõi: `packages/core/src/core.ts` → `createCoreWithSessions` (đăng ký RPC); `sessions/manager.ts` → `create` (`s.cwd` là worktree của chat nếu có), `closeSession`.
- Studio: `apps/studio/src/main/coreRoute.ts` → `routeRpc`; `main/index.ts` → `silence-open-data-dir`, `routedRpc`; renderer `App.tsx` → `terminal.start` sau `session.create`/`session.fork`, `t.onData` → `terminal.write`, sự kiện `session.event {type:"terminal"}`; `workspaceImages.ts`.
- Hợp đồng sự kiện: `packages/protocol/src` → `{ type: "terminal"; data: string }`.

## Thiết kế

Hành vi giữ y như Engine (renderer không đổi); chỉ đổi nơi phục vụ khi `SILENCE_CORE=1`.

- **fs.*** — module mới `packages/core/src/fs/workspaceFs.ts`:
  - `resolveInside(root, rel)`: `realpath` của phần đã tồn tại, so với `realpath(root)`; ra ngoài (kể cả qua `..`, đường tuyệt đối, symlink) → lỗi "path escapes workspace". Như `Workspace::resolve`.
  - `tree(root, max=400)`: danh sách đường dẫn tương đối dấu `/`, cả thư mục lẫn file, có file ẩn, bỏ theo `.gitignore`, cắt ở `max` + dòng `...truncated...`. Cách làm: repo git → `git ls-files --cached --others --exclude-standard` (+ suy ra thư mục cha); không phải repo → tự duyệt, bỏ `.git` và `node_modules`. Không thêm thư viện.
  - `read(root, rel)` → `{text}`; `readImage(root, rel)` → `{path, mime, bytes, data_url}`, chỉ png/jpg/gif/webp/svg, tối đa 5 MB như Rust.
- **terminal.*** — `packages/core/src/terminal/terminals.ts`, `node-pty` 1.1.0 (N-API, chạy được cả Node lẫn Electron không cần rebuild; kiểm khi cài):
  - Một terminal cho một chat lõi, khoá theo `session_id`; thư mục chạy = `cwd` của chat (worktree riêng nếu chat được tách, giống Claude desktop).
  - Shell: `powershell.exe` trên Windows, `bash` nơi khác (như Engine). Output → `ctx.notify("session.event", {session_id, event:{type:"terminal", data}})`.
  - `terminal.start` lần hai cho cùng chat → thay terminal cũ (kill cũ). Đóng chat (`session.close`) → kill terminal.
  - Hàm sinh pty được tiêm vào để test không cần shell thật; một test thật với `node-pty`.
- **engine.data_dir** — lõi đăng ký `core.data_dir` → `{path: dataDir}`; `coreRoute` chuyển `engine.data_dir` sang đó khi bật lõi; `silence-open-data-dir` trong main gọi qua `routedRpc`.
- **Route** (`coreRoute.ts`): bật lõi → `fs.tree|fs.read|fs.read_image` luôn sang lõi; `terminal.start|terminal.write` sang lõi khi `session_id` là chat lõi, còn lại sang Engine. Tắt lõi → y như cũ.
- **Đã chốt:** không thêm `terminal.resize`, không mở lại terminal khi mở chat cũ từ lịch sử — Engine cũng không có; ghi Phát sinh.
- **Ràng buộc:** renderer không đổi; không bind mạng; không đọc ngoài workspace.

## Kế hoạch

1. [x] `fs/workspaceFs.ts` + test (`resolveInside` chặn `..`/tuyệt đối/symlink; `tree` theo `.gitignore`, cắt `max`; ảnh: mime, giới hạn 5 MB, từ chối file không phải ảnh) · kiểm: `npx vitest run src/fs` trong `packages/core`.
2. [x] Thêm `node-pty@1.1.0` vào `packages/core`; `terminal/terminals.ts` (`start`, `write`, `closeFor`) + test với pty giả và một test pty thật (gõ `echo` → thấy output) · kiểm: `npx vitest run src/terminal`.
3. [x] `core.ts`: đăng ký `fs.tree`, `fs.read`, `fs.read_image`, `terminal.start`, `terminal.write`, `core.data_dir`; `SessionManager` cho biết `cwd` của chat và gọi đóng terminal khi `closeSession` · kiểm: test RPC trong `packages/core` (`dispatch` các lệnh mới).
4. [x] `coreRoute.ts` route như Thiết kế + test `coreRoute.test.ts`; `main/index.ts` `silence-open-data-dir` qua `routedRpc` · kiểm: `npm test --workspace @silence/studio` → tsc sạch cả hai; lõi 150 pass, Studio 387 pass
5. [x] Docs: `docs/adapters/migration.md` (mốc 2.1b), `docs/codemap.md` (module mới) nếu có mục liên quan · kiểm: `npm run check:docs`.
6. [x] Kiểm tổng: tsc + vitest lõi và Studio; đóng việc trong PR.

## Tiêu chí xong

- [x] Đọc file/ảnh/cây thư mục trên lõi, không đọc được ngoài workspace — kiểm: test `workspaceFs` (`..`, đường tuyệt đối, symlink bị chặn) → `npx vitest run src/fs` 8 pass
- [x] Terminal lõi chạy shell thật trong `cwd` của chat, gõ vào thấy output, đóng chat thì tắt — kiểm: test `terminals` (pty thật + pty giả) → 5 pass (pty thật PowerShell trên Windows)
- [x] Lõi trả lời `fs.*`, `terminal.*`, `core.data_dir` qua JSON-RPC — kiểm: `src/terminal/rpc.test.ts` → 4 pass
- [x] Bật lõi: fs và terminal của chat lõi đi lõi; tắt lõi hoặc chat Engine: đi Engine như cũ — kiểm: `coreRoute.test.ts` → xanh (trong 387 test Studio)
- [x] tsc + vitest xanh — kiểm: `npx tsc --noEmit -p apps/studio`, `npm run typecheck --workspace @silence/core`, `npm test --workspace @silence/core`, `npm test --workspace @silence/studio`.
- [ ] (user) `SILENCE_CORE=1 npm run studio`: mở thư mục thấy cây file, mở file, terminal gõ được, Settings → Dữ liệu → Mở thư mục mở thư mục lõi.

## Phát sinh

- Chưa có `terminal.resize`: terminal giữ cỡ 100×16 lúc tạo (Engine cũng vậy).
- Mở lại chat cũ từ lịch sử không có terminal (renderer chỉ gọi `terminal.start` khi tạo/tách chat).
- Cây file hiện thư mục đã mở, không phải worktree của chat khi chat bị tách.
- Test `worktrees.test.ts` "splits when the first chat left uncommitted changes…" đôi khi quá 5 s khi cả bộ test chạy cùng lúc (chạy riêng thì xanh).

## Nhật ký

### 2026-11-28 · design+plan · Opus
- Quyết định: hành vi bám Engine, renderer không đổi; terminal khoá theo chat lõi, chạy ở `cwd` của chat.
- Bước kế: cổng duyệt; duyệt xong làm bước 1.

### 2026-11-28 · build+verify · Opus
- Quyết định: `node-pty` 1.1.0 (N-API, có sẵn bản dựng cho Windows, không cần rebuild cho Electron); nạp lười để lõi vẫn chạy khi thiếu module.
- Quyết định: đóng terminal qua `onClosed` của `SessionManager` (mọi đường đóng chat), `cwdOf` để lấy thư mục chat.
