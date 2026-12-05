---
id: T-109
title: Explorer tự cập nhật cây và nhãn git khi file đổi
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-109-explorer-watch
pr: 178
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 🤖 **Đề xuất:** Explorer tự cập nhật khi file đổi (theo dõi thư mục như VS Code), thay phần đọc lại ở các mốc của T-086 — phát sinh của T-085/T-086.
- 👤 **Yêu cầu:** chạy T-109 song song với T-103.5, T-113 và việc sửa test git chậm, mỗi việc một chat.
- Nguồn: chat điều phối (`local_9df51a1d-9c0b-4f4a-a2c0-3ba79033db0d`) · 2026-12-05

## Mục tiêu

File đổi trên đĩa (agent sửa, user sửa ở editor khác, `git commit`/`checkout` ở terminal) thì cây và nhãn git của Explorer tự cập nhật trong khoảng 1 giây, không cần bấm Refresh hay chờ hết lượt chat.

## Phạm vi

**Làm:** lõi theo dõi thư mục workspace và báo Studio; Explorer đọc lại đúng thư mục đã đọc bị đổi, nhãn git, danh sách lọc.
**Không làm:** cây theo worktree của chat (T-082); theo dõi file đang mở trong DiffPane (đọc lại theo lượt như cũ); tạo/xoá/đổi tên file từ Explorer.

## Đọc trước

- `packages/core/src/fs/workspaceFs.ts` → `list`, `gitStatus`; `packages/core/src/core.ts` → khối `fs.*` (~dòng 122), `ctx.notify` như `terminal.start`.
- `apps/studio/src/main/index.ts` → `connectCore` (`onNotification` chỉ chuyển `session.event`); `apps/studio/src/main/coreRoute.ts` (danh sách method được gọi).
- `apps/studio/src/renderer/components/Explorer.tsx` → `load`, `refresh`, effect `fs.git_status`, effect `fs.tree`; `App.tsx` `onEvent` (~dòng 801) bỏ qua payload không có `event`.
- Spec: `docs/frontend/layout.md` → Explorer; rule `.claude/rules/frontend-shell.md` (dòng Explorer).

## Thiết kế

**Đã chốt (chờ duyệt):** lõi dùng `fs.watch(root, { recursive: true })` của Node (Electron 33 = Node 20: Windows/macOS gốc, Linux Node tự duyệt) — không thêm thư viện.

- **RPC `fs.watch { workspace }`**: lõi giữ **một** watcher; gọi với workspace mới thì đóng watcher cũ. **`fs.unwatch { workspace }`** đóng nếu đúng workspace đó. Explorer gọi `watch` khi gắn, `unwatch` khi gỡ (App gắn Explorer với `key={workspace}`).
- **Gom sự kiện:** đường dẫn đổi → thư mục cha (tương đối, `/`); bỏ đường dẫn có đoạn `node_modules` hoặc nằm trong `.git/objects`, `.git/logs`; đổi khác trong `.git/` (index, HEAD, refs) chỉ báo "git đổi". Gom 300 ms rồi notify **`fs.changed { workspace, dirs: string[] }`** (`dirs` rỗng = chỉ git đổi). Quá 200 thư mục trong một lô → `dirs: ["*"]` (đọc lại hết).
- **Main** chuyển `fs.changed` sang renderer qua kênh `silence-event` dạng `{ fs_changed: {...} }` (App bỏ qua vì không có `event`; không sửa App).
- **Explorer** tự nghe `window.silence.onEvent`, đúng workspace thì: đọc lại thư mục đổi **đã đọc và đang mở** (giữ nội dung cũ tới khi có kết quả, như Refresh); thư mục đổi đã đọc nhưng đang đóng → bỏ khỏi bộ nhớ (mở lại thì đọc mới); `*` → như Refresh; đọc lại `fs.git_status`; đang lọc thì đọc lại `fs.tree` (giữ kết quả cũ tới khi có mới), không lọc thì bỏ cache lọc. Logic chọn thư mục là hàm thuần trong `fileTree.ts` để test.
- **Giữ** `gitTick` của App (hết lượt chat, focus cửa sổ) làm lưới đỡ khi watcher hỏng hoặc ổ mạng không báo sự kiện; không đụng `App.tsx` (T-103.5 đang sửa).
- **Watcher lỗi** (thư mục bị xoá, EPERM trên Windows): đóng, ghi log lõi, không báo renderer; Refresh/gitTick vẫn chạy.

**Phương án đã cân nhắc:**
- a) `fs.watch` đệ quy của Node trong lõi — **chọn**: không thêm phụ thuộc, đủ nhanh trên Windows (máy chính).
- b) Thư viện `chokidar` — xử lý Linux/ổ mạng tốt hơn, nhưng thêm phụ thuộc và vẫn tốn trên repo lớn; để sau nếu a) hụt.
- c) Hỏi lại `git status` theo chu kỳ (polling 2 s) — đơn giản nhưng tốn CPU liên tục và không bắt thư mục mới chưa vào git.

Ràng buộc không được phá: renderer không đụng fs (chỉ RPC + sự kiện); không đọc ngoài workspace; `gitStatus` vẫn `--no-optional-locks` (watcher không tự kích chính nó).

## Kế hoạch

1. [x] **Lõi — watcher:** file mới `packages/core/src/fs/watch.ts`: `changedDirs(relPaths)` thuần (lọc + đổi sang thư mục cha + cờ git + ngưỡng 200 → `*`), `WorkspaceWatcher` (start/stop, gom 300 ms, `onChange(workspace, dirs)`). Test `watch.test.ts`: hàm thuần nhiều case; một test thật trên thư mục tạm (ghi file → nhận đúng thư mục trong ≤3 s).
2. [x] **Lõi — RPC:** `core.ts` đăng ký `fs.watch`, `fs.unwatch`, notify `fs.changed`; `packages/protocol` thêm `FsWatchParams`, `FsChangedEvent`. Kiểm: typecheck lõi.
3. [x] **Main:** `coreRoute.ts` thêm hai method; `main/index.ts` chuyển `fs.changed`. Kiểm: test coreRoute (nếu có) + `tsc`.
4. [x] **Renderer:** `fileTree.ts` → `dirsToReload(changed, dirs, expanded)` thuần + test; `Explorer.tsx` gọi `fs.watch`/`fs.unwatch`, nghe sự kiện, đọc lại thư mục/nhãn git/danh sách lọc. Kiểm: vitest Studio.
5. [x] **Docs:** `docs/frontend/layout.md` (Explorer: tự cập nhật), `.claude/rules/frontend-shell.md`, `docs/codemap.md` dòng Explorer. Kiểm: `npm run check:docs`, `npm run check:rules`.

## Tiêu chí xong

- [x] Lõi báo `fs.changed` với đúng thư mục khi file được tạo/sửa/xoá, bỏ `node_modules` và `.git/objects` — kiểm: `npm test --workspace @silence/core` (watch.test.ts) → `npx vitest run src/fs src/api/jsonrpc.test.ts` 30 pass; cả bộ lõi local: 16 test git quá giờ 5 s (snapshot/worktree/lesson, không đụng code việc này, xem Phát sinh)
- [x] Explorer chọn đúng thư mục cần đọc lại / bỏ cache — kiểm: `npm test --workspace @silence/studio` (fileTree test) → 61 file, 402 pass
- [x] Typecheck lõi + Studio xanh — kiểm: `npm run typecheck --workspace @silence/core`, `npx tsc --noEmit -p apps/studio` → sạch
- [x] Spec + rule + codemap cập nhật — kiểm: `npm run check:docs`, `npm run check:rules` → OK 29 docs, 5 rule
- [ ] (user) Mở Studio, tạo/xoá một file ở editor ngoài và `git commit` ở terminal: cây và nhãn git đổi trong ~1 s, không bấm Refresh.

## Phát sinh

- Test git của lõi quá giờ 5 s khi máy tải nặng (nhiều chat chạy song song) — đã có chat riêng sửa (test-timeouts).

## Nhật ký

### 2026-12-05 · design+plan · Opus
- Quyết định: không sửa `App.tsx` (T-103.5 đang sửa); Explorer tự nghe `onEvent`, giữ `gitTick` làm lưới đỡ.
- Bước kế: chờ cổng duyệt, rồi bước 1.

### 2026-12-05 · bước 1–5 · Opus
- Quyết định: không tăng `PROTOCOL_VERSION` (chỉ thêm kiểu mới; T-103.5 đang sửa cùng file, tránh xung đột).
- Quyết định: thay đổi chỉ ở git (`dirs` rỗng) thì không đọc lại danh sách lọc; có thư mục đổi (kể cả thư mục chưa đọc) thì đọc lại.
