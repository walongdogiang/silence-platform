---
id: T-085
title: Explorer đọc cây theo từng thư mục khi mở (fs.list lười)
type: feature
status: done
phase: verify
area: [studio, core, engine]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-085-explorer-lazy-tree
pr: 143
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 🤖 **Đề xuất:** Explorer đọc từng thư mục khi mở (`fs.list` lười) để repo hơn 5000 mục không bị cắt; phân biệt thư mục rỗng với file (phát sinh T-084).
- 👤 **Chọn:** bắt đầu T-085 (qua chat điều phối) · 2026-11-30

## Mục tiêu

Repo lớn (hơn 5000 mục) hiện đủ trong Explorer: mỗi thư mục được đọc lúc mở nó, không đọc cả repo một lần. Thư mục rỗng hiện là thư mục (có mũi tên, icon thư mục), không bị nhầm thành file.

## Phạm vi

**Làm:** lệnh `fs.list` (một thư mục, một cấp) ở lõi TS và Engine Rust, kiểu ở cả hai protocol; định tuyến lệnh này sang lõi; Explorer nạp lười, Làm mới, tự mở tới file đang xem; spec + rule.
**Không làm:** nhãn git cho mọi file (T-086), bỏ danh sách 40 file trong khung diff (T-088), cây theo worktree của chat (T-082), tự làm mới khi file đổi (theo dõi thư mục), hiện file bị gitignore dạng mờ như VS Code, danh sách 400 mục cho @-mention ở composer (vẫn `fs.tree`).

## Đọc trước

- `apps/studio/src/renderer/components/Explorer.tsx` — cả file (279 dòng): nhận `paths` → `buildTree` → `filterTree` → `visibleRows`.
- `apps/studio/src/renderer/fileTree.ts` → `buildTree`, `filterTree`, `visibleRows`, `ancestors`; test `fileTree.test.ts`.
- `apps/studio/src/renderer/App.tsx` → state `explorerPaths` (~dòng 347), effect nạp `fs.tree` 5000 (~dòng 758), `<Explorer` (~dòng 2712).
- `packages/core/src/fs/workspaceFs.ts` → `tree`, `gitFiles`, `walk`, `resolveInside` (chặn đọc ngoài workspace); test `workspaceFs.test.ts`. Đăng ký RPC: `packages/core/src/core.ts` → `server.register("fs.tree", …)`.
- `apps/studio/src/main/coreRoute.ts` → `FS_ON_CORE`; test `coreRoute.test.ts` (vòng lặp `for (const m of ["fs.tree", …])`).
- Rust: `crates/tools/src/lib.rs` → `tree` (dòng ~1314, `ignore::WalkBuilder`); `crates/runtime/src/rpc.rs` → nhánh `"fs.tree"`; `crates/protocol/src/lib.rs` → `FsTreeParams`. TS protocol: `packages/protocol/src/index.ts` (cạnh `FsReadImageParams`).
- Spec: `docs/frontend/layout.md` → mục **Explorer**; rule `.claude/rules/frontend-shell.md` (dòng Explorer).

## Bối cảnh

- T-084 (PR #120) làm Explorer từ `fs.tree` tối đa 5000 mục. Lõi lấy danh sách bằng `git ls-files` (tracked + untracked, bỏ gitignore) rồi thêm thư mục cha, nên chỉ thấy thư mục có file; ngoài repo git thì đi BFS bỏ `.git`, `node_modules`.
- Khi lõi tắt (`SILENCE_CORE` chưa bật mặc định, T-033), `fs.*` chạy ở Engine Rust → Engine cũng cần `fs.list`.
- `coreRoute.ts` cũng đang được T-032.5 sửa (đường xoá/lưu trữ chat): ở đây chỉ thêm một tên vào `FS_ON_CORE`, rebase nếu đụng.

## Thiết kế

**Lệnh mới `fs.list`** — params `{ workspace, path }` (`path` tương đối, `""` = gốc); kết quả `{ entries: { name, dir }[] }`, thư mục trước, theo tên.
- Chặn đọc ngoài workspace như `fs.read` (`resolveInside` / `Workspace::resolve`); symlink trỏ ra ngoài → lỗi khi mở nó.
- Bỏ mục bị gitignore và `.git` (giữ đúng hành vi hôm nay). Lõi TS: `readdir` + một lần `git check-ignore -z --stdin` cho các mục của thư mục đó (thư mục thêm `/` cuối); ngoài repo git thì bỏ `.git`, `node_modules` như `walk`. Rust: `ignore::WalkBuilder` `max_depth(1)`, `hidden(false)`, `git_ignore(true)`, bỏ `.git`.
- Thư mục rỗng trả `dir: true` → hết nhầm với file.

**Explorer nạp lười**
- State `dirs: Map<path, { entries } | "loading" | { error }>` ở App (cạnh chỗ `explorerPaths` hôm nay). Mở cột / đổi workspace → đọc `""`. Mở một thư mục chưa đọc → gọi `fs.list` cho nó, trong lúc chờ hiện một hàng con "Đang tải…". Lỗi → hàng con báo lỗi (thư mục khác vẫn dùng được).
- Thu gọn rồi mở lại: dùng dữ liệu đã có, không đọc lại. **Làm mới**: đọc lại gốc và mọi thư mục đang mở; bỏ dữ liệu thư mục đang đóng.
- File đang mở trong DiffPane: cây đọc lần lượt các thư mục cha của nó rồi mở tới.
- `fileTree.ts` có thêm hàm dựng `TreeNode` từ `dirs` (thư mục chưa đọc = `dir: true`, `children` rỗng), để `visibleRows` / chấm `M`/`A` dùng lại như cũ.

**Ô Lọc file** — phương án:
- **a) Khi bắt đầu gõ, đọc một lần `fs.tree` 5000 mục như hôm nay và lọc trên đó** (Khuyến nghị): lọc vẫn tìm được file trong thư mục chưa mở; repo quá 5000 mục thì kết quả lọc có dòng "Chỉ hiện N mục đầu." như hôm nay. Rẻ, không thêm lệnh.
- b) Chỉ lọc trong các thư mục đã đọc: đơn giản nhất, nhưng gõ tên file nằm trong thư mục chưa mở thì không thấy — lùi so với hôm nay.
- c) Lệnh tìm riêng ở lõi (không giới hạn 5000): đúng nhất, nhưng thêm một lệnh ở hai protocol cho một nhu cầu chưa ai báo.

**Đã chốt (user duyệt 2026-11-30):** a, vì giữ nguyên hành vi lọc mà không thêm lệnh. Hiện file bị gitignore dạng mờ (như VS Code) để việc sau nếu cần.

Ràng buộc: renderer chỉ gọi `window.silence.rpc`; không đọc ngoài workspace; `fs.tree` giữ nguyên cho composer.

## Kế hoạch

1. [x] **Protocol hai bên**: TS `FsListParams { workspace: string; path: string }`, `FsListEntry { name: string; dir: boolean }`, `FsListResult { entries: FsListEntry[] }` trong `packages/protocol/src/index.ts`; Rust `FsListParams` (`path` `#[serde(default)]`), `FsListEntry`, `FsListResult` trong `crates/protocol/src/lib.rs`. Kiểm: tsc + `cargo build`.
2. [x] **Lõi TS**: `workspaceFs.list(workspace, rel)` trong `packages/core/src/fs/workspaceFs.ts` (resolveInside, `readdir withFileTypes`, symlink → `stat` để biết thư mục, lọc gitignore bằng `git check-ignore -z --stdin`, bỏ `.git`; ngoài repo bỏ `WALK_SKIP`; sắp thư mục trước, theo tên); đăng ký `fs.list` ở `core.ts`; sửa danh sách method trong `api/jsonrpc.test.ts`. Test trong `workspaceFs.test.ts`: thư mục rỗng là `dir: true`; file gitignore và `.git` không có; `path: "../x"` bị từ chối; ngoài repo git vẫn liệt kê. Kiểm: vitest của `packages/core`.
3. [x] **Engine Rust**: `silence_tools::list_dir(ws, rel)` trong `crates/tools/src/lib.rs` (`ws.resolve`, `WalkBuilder` `max_depth(1)`, bỏ `.git`), nhánh `"fs.list"` trong `crates/runtime/src/rpc.rs`. Test trong `crates/tools`: thư mục rỗng, gitignore, thoát workspace. Kiểm: `cargo test -p silence-tools` (qua `scripts/cargo-msvc.bat` nếu thiếu SDK).
4. [x] **Định tuyến**: thêm `"fs.list"` vào `FS_ON_CORE` (`apps/studio/src/main/coreRoute.ts`) và vào vòng lặp trong `coreRoute.test.ts`.
5. [x] **Cây từ thư mục**: hàm `treeFromDirs(dirs)` trong `fileTree.ts` (+ test: thư mục rỗng có `dir: true`, thư mục chưa đọc không có con, thứ tự thư mục trước). Hàm phụ `pathsToReload(expanded)` cho Làm mới nếu cần.
6. [x] **Explorer + App**: App thay `explorerPaths` bằng `dirs` + hàm `loadDir(path)` (thử lại một lần như hôm nay khi lõi chưa sẵn, chỉ cho gốc); Explorer nhận `dirs`, gọi `onExpand(path)` khi mở thư mục chưa đọc, hàng con "Đang tải…" / lỗi; reveal file đang mở đọc các thư mục cha; Làm mới đọc lại gốc + thư mục đang mở. Ô lọc: lần đầu có chữ → `fs.tree` 5000 (giữ `buildTree` / `filterTree`), xoá cache khi Làm mới hoặc đổi workspace. Chuỗi i18n mới (vi + en) cho hàng con đang tải / lỗi. Kiểm: tsc Studio + vitest Studio.
7. [x] **Docs**: `docs/frontend/layout.md` mục Explorer (nạp lười, lọc, thư mục rỗng); `.claude/rules/frontend-shell.md` dòng Explorer; `docs/codemap.md` nếu có dòng về cây file. Kiểm: `npm run check:docs`, `npm run check:rules`.

## Tiêu chí xong

- [x] `fs.list` của lõi trả một cấp, thư mục rỗng là `dir: true`, bỏ gitignore và `.git`, từ chối đường dẫn ra ngoài workspace — kiểm: `npx vitest run packages/core/src/fs/workspaceFs.test.ts packages/core/src/api/jsonrpc.test.ts` → 19 pass
- [x] `fs.list` của Engine cùng hành vi — kiểm: `.\scripts\cargo-msvc.bat test -p silence-tools list_dir` → 1 pass; `cargo-msvc.bat build -p silence-engine` → xong
- [x] `fs.list` đi tới lõi khi lõi bật — kiểm: `npx vitest run apps/studio/src/main/coreRoute.test.ts` → xanh (chung lượt với fileTree: 31 pass)
- [x] Cây dựng từ các thư mục đã đọc đúng (rỗng là thư mục, chưa đọc không có con) — kiểm: `npx vitest run apps/studio/src/renderer/fileTree.test.ts` → xanh
- [x] Studio và lõi build + test xanh — kiểm: `npx tsc --noEmit -p apps/studio` và `-p packages/core` → không lỗi; `npm test --workspace @silence/studio` → 427 pass; `npm test --workspace @silence/core` → 193 pass, 2 hỏng là test git chậm (`worktrees`, `verify`; mỗi lần chạy hỏng bộ khác, chạy riêng xanh, không dùng file của việc này)
- [x] Spec + rule cập nhật — kiểm: `npm run check:docs` → 27 file OK; `npm run check:rules` → 6 rule OK
- [ ] (user) Mở repo hơn 5000 mục trong Studio: mở một thư mục sâu thấy đủ file, không còn dòng "Chỉ hiện N mục đầu." khi không lọc; thư mục rỗng có mũi tên và icon thư mục; Làm mới thấy file mới tạo trong thư mục đang mở.

## Phát sinh

- Test git của lõi (`worktrees.test.ts`, `verify.test.ts`, `store.test.ts`, `lessons.test.ts`) chậm 30–60 s và hỏng ngẫu nhiên khi chạy cả bộ trên Windows (hết thời gian), nhất là khi máy đang build Rust.
- Explorer không tự làm mới khi file đổi (agent tạo file mới phải bấm Làm mới); theo dõi thư mục như VS Code là việc riêng.

## Nhật ký

### 2026-11-30 · design + plan · Opus
- Quyết định: kết quả `{ name, dir }` từng cấp thay cho chuỗi đường dẫn, để phân biệt thư mục rỗng; Engine Rust cũng có `fs.list` vì lõi chưa bật mặc định.
- Bước kế: chờ cổng duyệt (phương án lọc a/b/c), rồi bước 1.

### 2026-11-30 · bước 1–7 · Opus
- Quyết định: việc đọc dữ liệu nằm trong `Explorer.tsx` (App chỉ gắn `key={workspace}` để đổi workspace là làm mới hẳn); một effect đọc mọi thư mục đang mở mà chưa đọc, nên bấm, phím → và tự mở tới file đang xem dùng chung một đường.
- Quyết định: thêm prop `initialDirs` để test render tĩnh (`langSweep.test.tsx`) vẫn kiểm được hàng, nhãn và thứ tự.
- Phát hiện: lõi lọc gitignore bằng `git check-ignore -z --stdin` một lần cho mỗi thư mục; Engine dùng `ignore::WalkBuilder` `max_depth(1)` (đọc cả `.gitignore` ở thư mục cha).
