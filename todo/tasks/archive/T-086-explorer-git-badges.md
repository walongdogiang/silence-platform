---
id: T-086
title: Nhãn git (M/A/U/D) cho mọi file trong Explorer
type: feature
status: done
phase: verify
area: [studio, core]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-086-explorer-git-badges
pr: 163
created: 2026-11-30
updated: 2026-12-04
---

## Ý bạn

- 🤖 **Đề xuất:** nhãn git M/A/U/D cho mọi file trong Explorer như VS Code, không chỉ file trong diff của chat đang mở (phát sinh T-084).
- 👤 **Chọn:** "Làm T-086 ở đây" (chat của T-085) · 2026-11-30

## Mục tiêu

Nhìn cột Explorer là biết file nào đã sửa, thêm, chưa theo dõi hay đã xoá so với git, như VS Code, dù thay đổi do ai làm (agent, chat khác, bạn tự sửa).

## Phạm vi

**Làm:** lệnh `fs.git_status` ở lõi TS, kiểu ở protocol TS, cho main chuyển tiếp; Explorer hiện nhãn cho file và chấm cho thư mục cha; làm mới nhãn theo các mốc ở Thiết kế; spec + rule.
**Không làm:** xem diff git của file từ Explorer, khung Source Control, theo dõi thư mục để tự làm mới (T-109), nhãn trên tab/đường dẫn khác, cây theo worktree của chat (T-082).

## Đọc trước

- `apps/studio/src/renderer/App.tsx` → `explorerBadges` (~dòng 2356, hôm nay chỉ đúng một file của diff đang mở), sự kiện `ev.type === "done"` (~dòng 1101, hết một lượt chat), `<Explorer` (~dòng 2733).
- `apps/studio/src/renderer/components/Explorer.tsx` → `ExplorerBadge`, `badgedDirs`, phần vẽ `explorer-badge` / `explorer-dot`; CSS `.explorer-row.badge-*` trong `styles.css`.
- Lõi: `packages/core/src/fs/workspaceFs.ts` (helper `git`, `gitFiles`), `packages/core/src/core.ts` (`fs.list` của T-085 là mẫu). Protocol: `FsListParams` ở `packages/protocol/src/index.ts`.
- Định tuyến: `apps/studio/src/main/coreRoute.ts` → `PASS` (+ `coreRoute.test.ts`).
- Spec: `docs/frontend/layout.md` mục Explorer (dòng "File của diff đang có…" và "Không có: … nhãn git cho mọi file"); rule `.claude/rules/frontend-shell.md` dòng Explorer.

## Bối cảnh

- T-084 làm nhãn `M`/`A` chỉ cho file trong diff của chat đang mở; T-085 (PR #143) cho Explorer đọc từng thư mục bằng `fs.list`.
- Engine Rust và protocol Rust đã bị xoá (T-034, T-035) trong lúc việc chờ duyệt: chỉ còn lõi TS.

## Thiết kế

**Lệnh `fs.git_status`** — params `{ workspace }`; kết quả `{ files: { path, status }[] }`, `path` tính từ workspace (có `/`), `status` là `M` | `A` | `U` | `D`. Ngoài repo git → `files: []`.
- Lõi chạy `git status --porcelain=v1 -z --untracked-files=all` trong workspace; đường dẫn của git tính từ gốc repo nên đổi sang tính từ workspace (`git rev-parse --show-prefix`), bỏ file nằm ngoài workspace.
- Đổi mã hai ký tự của git sang một chữ như VS Code: `??` → `U`; có `D` → `D`; có `A` → `A`; đổi tên (`R`) → `A` ở tên mới; còn lại (sửa, xung đột) → `M`.

**Explorer**
- File: chữ và màu như VS Code: `M` vàng (`--warning`), `A` và `U` xanh (`--success`), `D` đỏ (`--error`). File đã xoá không có trên đĩa nên không hiện trong cây; chỉ thư mục cha có chấm.
- Thư mục chứa file đổi: chấm màu theo thứ tự ưu tiên `M` > `D` > `A`/`U` (một chấm, không chữ).
- Nhãn của diff chat đang mở (file chưa ghi xuống đĩa khi còn chờ duyệt) vẫn giữ và đè lên nhãn git của đúng file đó.

**Khi nào đọc lại nhãn** — phương án:
- **a) Khi mở cột, bấm Làm mới, hết mỗi lượt chat (sự kiện `done`), và khi cửa sổ Studio được focus lại** (Khuyến nghị): bắt được hầu hết thay đổi (agent sửa xong, bạn sửa ở editor khác rồi quay lại), mỗi lần một lệnh git, không chạy nền.
- b) Chỉ khi mở cột và bấm Làm mới: rẻ nhất, nhưng nhãn cũ ngay sau khi agent sửa file.
- c) Theo dõi thư mục (watcher) như VS Code: luôn đúng, nhưng là việc lớn hơn (watcher ở lõi, gửi sự kiện, giới hạn số file) và cũng phục vụ tự làm mới cây; nên là việc riêng.

**Đã chốt (user duyệt 2026-12-04):** a; c tách thành T-109 ở Later. Màu, chữ và chấm thư mục theo VS Code như trên.

Ràng buộc: renderer chỉ gọi `window.silence.rpc`; lệnh chỉ đọc, không đổi index git (`git status` có thể làm mới file index — dùng `--no-optional-locks` để không tranh khoá với chat đang chạy git).

## Kế hoạch

1. [x] **Protocol**: `FsGitStatusParams { workspace }`, `GitFileStatus = "M" | "A" | "U" | "D"`, `FsGitStatusResult { files: { path; status }[] }` trong `packages/protocol/src/index.ts`.
2. [x] **Lõi TS**: `workspaceFs.gitStatus(workspace)` (git `--no-optional-locks status --porcelain=v1 -z --untracked-files=all`, xử lý mục đổi tên có hai đường dẫn trong `-z`, đổi đường dẫn theo `--show-prefix`, map mã); đăng ký `fs.git_status` ở `core.ts`; thêm vào danh sách method ở `api/jsonrpc.test.ts`. Test `workspaceFs.test.ts`: repo có file sửa / thêm vào index / chưa theo dõi / xoá / đổi tên; workspace là thư mục con của repo; ngoài repo → rỗng.
3. [x] ~~Engine Rust~~ — bỏ: Engine đã bị xoá (T-034).
4. [x] **Định tuyến**: `"fs.git_status"` vào `PASS` (`coreRoute.ts`) và test `coreRoute.test.ts`.
5. [x] **Logic nhãn** trong `fileTree.ts` (hoặc file mới `gitBadges.ts`): gộp nhãn git với nhãn diff (diff đè), tính chấm thư mục theo ưu tiên `M` > `D` > `A`/`U`. Test vitest.
6. [x] **Explorer + App**: `ExplorerBadge` thêm `U`, `D`; Explorer đọc `fs.git_status` khi mở cột, khi Làm mới và khi prop `gitTick` đổi; App tăng `gitTick` ở sự kiện `done` và khi cửa sổ focus lại; CSS cho `U` (xanh) và `D` (đỏ); i18n vi + en cho tooltip "Chưa theo dõi" / "Đã xoá" và sửa tooltip `M`/`A` cho hợp nhãn git. Cập nhật `langSweep.test.tsx` nếu cần. Kiểm: tsc + vitest Studio.
7. [x] **Docs**: `docs/frontend/layout.md` mục Explorer, rule `frontend-shell.md`, `docs/codemap.md`. Kiểm: `npm run check:docs`, `npm run check:rules`.

## Tiêu chí xong

- [x] Lõi trả đúng nhãn cho file sửa / thêm / chưa theo dõi / xoá / đổi tên, đường dẫn tính từ workspace kể cả khi workspace là thư mục con của repo, ngoài repo trả rỗng — kiểm: `npx vitest run packages/core/src/fs/workspaceFs.test.ts packages/core/src/api/jsonrpc.test.ts` → 23 pass
- [x] Main chuyển `fs.git_status` tới lõi — kiểm: `npx vitest run apps/studio/src/main/coreRoute.test.ts` → xanh
- [x] Gộp nhãn git với nhãn diff và chấm thư mục đúng thứ tự ưu tiên — kiểm: `npx vitest run apps/studio/src/renderer/fileTree.test.ts apps/studio/src/renderer/components/langSweep.test.tsx` → 27 pass
- [x] Studio và lõi build + test xanh — kiểm: `npx tsc --noEmit -p apps/studio` và `-p packages/core` → không lỗi; `npm test --workspace @silence/studio` → 373 pass; `npm test --workspace @silence/core` → 292 pass, 6 skipped
- [x] Spec + rule cập nhật — kiểm: `npm run check:docs` → 29 file OK; `npm run check:rules` → 5 rule OK
- [ ] (user) Trên Studio: sửa một file, tạo một file mới, xoá một file trong repo → Explorer hiện `M`, `U`, chấm đỏ ở thư mục cha; sau một lượt chat agent sửa file thì nhãn tự cập nhật.

## Phát sinh

- Tooltip nhãn đổi từ "Đã sửa trong chat này" sang "Đã sửa" (và thêm "Chưa theo dõi", "Đã xoá") vì nhãn giờ đến từ git, không chỉ từ chat.

## Nhật ký

### 2026-11-30 · design + plan · Opus
- Quyết định: lệnh riêng `fs.git_status` cho cả workspace (một lệnh git) thay vì gắn nhãn vào từng `fs.list`, để thư mục chưa mở vẫn có chấm.
- Bước kế: chờ cổng duyệt (lúc đọc lại nhãn a/b/c), rồi bước 1.

### 2026-12-04 · cổng duyệt · Opus
- Quyết định: user duyệt phương án a; theo dõi thư mục (c) thành T-109 ở Later.
- Phát hiện: Engine Rust và protocol Rust đã bị xoá (T-034, T-035) → bỏ bước 3 và tiêu chí Engine; định tuyến giờ là danh sách `PASS`.

### 2026-12-04 · bước 1–7 · Opus
- Quyết định: Explorer tự đọc `fs.git_status` (như `fs.list`); App chỉ tăng `gitTick` ở sự kiện `done` và khi cửa sổ focus lại.
- Phát hiện: với `--porcelain=v1 -z`, mục đổi tên ghi tên mới trước rồi tên cũ; đường dẫn tính từ gốc repo nên phải bỏ `--show-prefix`.
