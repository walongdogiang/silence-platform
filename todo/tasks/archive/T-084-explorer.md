---
id: T-084
title: Explorer cột trái (Ctrl+B) và xem code kiểu VS Code
type: feature
status: done
phase: verify
area: [studio, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-084-explorer
pr: 120
created: 2026-11-29
updated: 2026-11-29
---

## Ý bạn

- 👤 **Muốn:** "thiết kế cây thư mục như hình, mở file thì hiện các dòng code như hình … có hiện nút toggle side bar để hide, show cây thư mục" (ảnh VS Code/Cursor)
- 🤖 **Đề xuất:** thêm đường kẻ thụt lề, ô lọc file, thu gọn tất cả, icon theo loại file, tự hiện file đang mở; cảnh báo `fs.tree` cắt ở 400 mục và spec đang cấm Explorer
- 👤 **Chọn:** "Cột trái, Ctrl+B" (thay cho phương án đặt cây trong DiffPane)
- 👤 **Yêu cầu:** review front-end, tham khảo VS Code, cải thiện màu code và giao diện file, icon hợp từng loại file, sửa kế hoạch
- Nguồn: chat này · 2026-11-29

## Mục tiêu

Có cây thư mục của workspace ở cột trái cửa sổ, bấm file thì xem code (có số dòng) như VS Code; Ctrl+B hoặc nút trên TitleBar ẩn/hiện cây.

## Phạm vi

**Làm:** (A) cột Explorer bên trái `.shell`, cây dựng từ `fs.tree`, ô lọc, thu gọn tất cả, làm mới, icon theo loại file, đường kẻ thụt lề, tự hiện file đang mở, phím mũi tên, kéo đổi bề rộng; mở file dùng luồng `openFile` → DiffPane (Monaco, có số dòng) sẵn có; nhãn `M`/`A` cho file của diff đang có; sửa spec + rule (bỏ "không Explorer"); icon theo loại file và thư mục đặc biệt (bộ SVG cục bộ). (B) Khung xem code: chọn ngôn ngữ bằng `languageFor` (đủ mọi đuôi), màu chữ Monaco theo token `--syn-*` (giống code block trong chat), tô màu `.gitignore`/`.dockerignore`/`.env*`, tuỳ chọn editor như VS Code (dòng hiện tại, gập code, tô cặp ngoặc, sticky scroll), file mở để xem là chỉ đọc.
**Không làm:** nhãn trạng thái git cho mọi file (cần RPC mới), đọc thư mục lười theo từng cấp, tạo/xoá/đổi tên file, kéo thả, menu chuột phải, cây theo worktree của chat (T-082).

## Đọc trước

- `apps/studio/src/renderer/App.tsx` → `openWorkspace` (gọi `fs.tree`), `openFile`, keydown Ctrl+J (~dòng 1297), `<div className="shell">` (~2600)
- `components/TitleBar.tsx` → nút `PanelRight` (Toggle Panel)
- `components/DiffPane.tsx` → editor khi chỉ có `file`
- `main/previewKeys.ts` → phím chuyển về renderer khi focus trong Xem trước
- `packages/core/src/fs/workspaceFs.ts` → `tree` (git ls-files, cắt ở `max`, dòng `...truncated...`)
- Spec `docs/frontend/layout.md` (dòng "Không Explorer"), rule `.claude/rules/frontend-shell.md`

## Thiết kế

### Review hiện trạng (2026-11-29)

- **Lỗi:** `editorLang` trong `App.tsx` chỉ biết ts/tsx/py/rs/json/md → `.html`, `.css`, `.js`, `Dockerfile`, `.yaml`… hiện chữ không màu. `syntax.ts → languageFor` đã có bảng đủ nhưng không được dùng.
- **Lệch màu:** theme Monaco `rules: []` nên editor lấy màu `vs-dark` (keyword xanh dương), code block trong chat dùng `--syn-*` (keyword tím, string xanh lá). Cùng một file, hai chỗ hai màu.
- **Mất sửa:** editor mở file cho gõ (`onChange` → `setFileText`) nhưng không có lưu → gõ rồi mất, không báo.
- **Thiếu so với VS Code:** không có dòng hiện tại (`renderLineHighlight: none`), không gập code (`folding: false`), không tô cặp ngoặc, không sticky scroll; dotfile như `.dockerignore` không màu.
- **Icon:** lucide đơn sắc, vài hình file chung → khó phân biệt loại file.

### Icon theo loại file

- **Khuyến nghị (chờ duyệt):** chép ~45 SVG từ `material-icon-theme` (MIT, npm 5.40.0) vào `renderer/assets/file-icons/` kèm LICENSE; nạp cục bộ (CSP `self`), không thêm dependency runtime. Bảng tra `renderer/fileIcons.ts`: tên file chính xác trước (`Dockerfile`, `package.json`, `tsconfig.json`, `.gitignore`, `.env*`, `README.md`, `vite.config.*`, `Cargo.toml`, `LICENSE`), rồi đuôi (ts, tsx, js, jsx, mjs, json, html, css, scss, md, py, rs, go, java, cs, php, rb, sh, ps1, bat, yaml, toml, sql, svg, ảnh, ico, âm thanh, video, pdf, zip, lock, txt, log), không khớp → icon file chung. Thư mục: icon riêng cho `src`, `public`, `dist`/`build`, `node_modules`, `.git`/`.github`, `docs`, `test(s)`, `assets`/`images`, `scripts`, `.vscode`/`.claude`, còn lại thư mục chung; có bản mở/đóng.
- **Phương án khác:** lucide + màu theo ngôn ngữ (không thêm file, hình na ná nhau); font Seti (mặc định VS Code, MIT; phải nhúng font, ít loại hơn).

- **Đã chốt:** cột trái (user chọn), không đặt trong DiffPane.
- Cột đầu tiên của `.shell`, trước Chat Workspace; mặc định 240px, kéo mép phải 180–480px, nhớ `silence.shell.explorerWidth`; ẩn/hiện nhớ `silence.shell.explorer` (mặc định hiện). Không có workspace → nút "Mở workspace".
- Nút `PanelLeft` trên TitleBar đứng trước Toggle Panel, tooltip `Toggle Primary Side Bar (Ctrl+B)`; menu View có mục tương ứng. Ctrl+B bỏ qua khi focus trong terminal (xterm dùng Ctrl+B); chạy được khi focus trong Xem trước (`previewKeys`).
- Dữ liệu: `fs.tree` với `max_entries: 5000` (cây riêng của Explorer, không đổi `tree` 400 mục dùng cho composer); dòng `...truncated...` → ghi chú cuối cây. Logic thuần ở `renderer/fileTree.ts` (dựng cây từ danh sách đường dẫn, thư mục trước file, lọc giữ thư mục cha, các thư mục cha cần mở để hiện một file).
- Hàng: mũi tên, icon lucide theo đuôi file, tên, nhãn `M`/`A` khi là file của diff hiện tại; đường kẻ dọc cho mỗi cấp; hàng đang mở được tô. Phím: ↑↓ đi, → mở/vào, ← đóng/ra cha, Enter mở file.
- Khung code: theme Monaco thêm `rules` từ `--syn-*` (keyword, string, comment, number, type, tag, attribute, regexp, delimiter); `editor.lineHighlightBackground` mờ; ngôn ngữ nhỏ `ignore` (Monarch: comment `#`, phủ định `!`, glob) cho `.gitignore`/`.dockerignore`/`.npmignore`/`.prettierignore`; `.env*` → `ini`. Xem file (từ Explorer hay chip) → `readOnly: true` vì chưa có lưu; diff giữ như cũ.
- Ràng buộc: renderer chỉ gọi `window.silence.rpc`; token màu graphite + copper; không thêm RPC mới.

## Kế hoạch

1. [x] `renderer/fileTree.ts` + test: `buildTree(paths)`, `filterTree(root, q)`, `ancestors(path)`, `visibleRows(root, expanded)` — kiểm: vitest.
2. [x] `renderer/fileIcons.ts` + test + `assets/file-icons/*.svg` + LICENSE: `iconFor(name, isDir, open)` theo bảng ở Thiết kế — kiểm: vitest (tên chính xác thắng đuôi, không khớp → icon chung, mọi SVG trong bảng tồn tại).
3. [x] `components/Explorer.tsx` + CSS: header (tên workspace, thu gọn, làm mới), ô lọc, hàng (mũi tên, icon, tên, nhãn `M`/`A`), đường kẻ thụt lề, phím, kéo bề rộng — kiểm: tsc.
4. [x] `App.tsx`: state `explorerOpen`/`explorerWidth`, nạp `fs.tree` 5000, gắn cột vào `.shell`, Ctrl+B (bỏ qua trong xterm), `editorLang` → `languageFor`; `TitleBar.tsx` nút + menu; `previewKeys.ts` + test — kiểm: tsc + vitest.
5. [x] `monaco.ts`: `rules` từ `--syn-*`, dòng hiện tại, đăng ký ngôn ngữ `ignore`; `syntax.ts`: dotfile → `ignore`/`ini`; `DiffPane.tsx`: folding, bracket pair, sticky scroll, `readOnly` khi xem file — kiểm: `syntax.test.ts`.
6. [x] i18n vi/en; spec `layout.md`, `tokens.md` (syntax dùng cho cả Monaco), rule `frontend-shell.md`, `codemap.md` — kiểm: `npm run check:docs`, `npm run check:rules`, `i18n.test.ts`.

## Tiêu chí xong

- [x] Cây: dựng, thư mục trước, lọc giữ cha, mở sẵn cha của file đang mở — kiểm: `npx vitest run apps/studio/src/renderer/fileTree.test.ts` → 9 pass
- [x] Icon: tên chính xác thắng đuôi, thư mục đặc biệt, không khớp → icon chung, SVG đủ — kiểm: `fileIcons.test.ts` → 6 pass
- [x] Ngôn ngữ: html/css/js/yaml/Dockerfile/.gitignore/.env có id đúng — kiểm: `syntax.test.ts` → xanh
- [x] Ctrl+B được chuyển về renderer khi focus trong Xem trước — kiểm: `previewKeys.test.ts` → 2 pass
- [x] tsc + vitest Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio`, `npm test --workspace @silence/studio` → tsc sạch, 62 file / 409 pass
- [x] Spec và rule khớp hành vi mới — kiểm: `npm run check:docs`, `npm run check:rules` → 27 docs OK, 6 rule OK
- [ ] (user) Trên Studio: Ctrl+B / nút ẩn hiện và nhớ; icon đúng loại; bấm file thấy code màu giống code block trong chat, có số dòng, gập code; lọc, thu gọn, kéo bề rộng chạy

## Phát sinh

- Đọc cây lười theo từng thư mục (`fs.list`) thay cho `fs.tree` 5000 mục, cho repo lớn
- Nhãn git (`M`/`U`/`A`) cho mọi file trong cây như VS Code — cần RPC `git.status` ở lõi
- Lưu file trong khung code (hiện chỉ đọc)
- DiffPane vẫn còn danh sách phẳng 40 file bên trái khi xem file — nay trùng với Explorer, cân nhắc bỏ
- Lõi chạy chế độ `walk` (không phải repo git): thư mục rỗng trông như file trong cây

## Nhật ký

### 2026-11-29 · plan · Opus
- Quyết định: gộp phần khung code (B) vào việc này theo yêu cầu user; icon dùng SVG material-icon-theme (MIT) chép cục bộ, chờ duyệt
- Phát hiện: `editorLang` thiếu ngôn ngữ; Monaco không theo `--syn-*`; editor cho sửa mà không có lưu

### 2026-11-29 · verify · Opus
- Quyết định: Explorer nằm ngoài `.shell` (bọc `.shell-row` flex) để khỏi nhân đôi các tổ hợp `grid-template-columns` của `.shell`
- Chưa kiểm trên app thật: giao diện cây, màu Monaco theo `--syn-*` — để tiêu chí (user)
