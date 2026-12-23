---
id: T-281
title: Hiển thị code và diff nhẹ hơn — Shiki và bảng diff của Studio thay Monaco
type: feature
status: done
area: [studio, docs]
size: M
model: opus
model-build: sonnet
effort: high
effort-build: medium
depends: []
branch: feat/T-281-light-code-viewer
created: 2026-12-23
updated: 2026-12-23
---

## Ý bạn

- 👤 **Muốn:** chủ yếu xem code và diff do AI viết, dễ nhìn, "nhẹ và nhanh hơn"; hiếm khi sửa.
- 🤖 **Đề xuất:** highlight.js cho chat; sau khi đo và phản biện bản bàn giao từ chat khác thì đổi sang Shiki, vì lệnh shell tô rõ hơn hẳn mà tốc độ ngang nhau ở code thường gặp.
- 👤 **Chọn (2026-12-23):** Shiki; màn diff dùng lại `DiffTable`; bỏ diff hai cột, minimap, gập code, sticky scroll; giữ tìm trong file; bỏ T-087 (sửa file trong app), sửa bằng nút mở VS Code.
- Nguồn: chat so sánh ShanFlow, và bàn giao `5ilence-worktrees/handoff-code-viewer-2026-12-23.md` · 2026-12-23

## Mục tiêu

Mọi chỗ hiện code và diff trong Studio dùng một bộ tô màu và một bảng diff; Studio không còn Monaco. App điện thoại và màn kết quả của việc vắng mặt (T-280) dùng lại được.

## Phạm vi

**Làm:** đổi ruột `tokenizeLines`; tô màu diff đúng; màn diff và màn xem file không dùng Monaco; tìm trong file; gỡ Monaco và cài đặt minimap; test, spec, codemap.
**Không làm:** diff hai cột, `@pierre/diffs`, sửa file trong app; siết CSP (việc riêng, nhưng không được thêm thứ cản nó).

## Đọc trước

- `apps/studio/src/renderer/syntax.ts` → `tokenizeLines`, `useTokens`, `languageFor`, `tokenClass`; `components/CodeView.tsx` → `DiffTable`, `TokenLine`; `components/DiffPane.tsx`; `diffSummary.ts` → `diffHunks`; `monaco.ts` (ngôn ngữ `ignore`, theme).
- `docs/frontend/chat.md` (Syntax highlight), `docs/frontend/layout.md` (DiffPane), `docs/frontend/tokens.md` (`--syn-*`), `.claude/rules/frontend-shell.md`; test `DiffPane.test.tsx`, `e2e/quick-open.spec.ts` (đang tìm `.monaco-editor`).

## Thiết kế

- **Đã chốt:** Shiki 4 (`shiki/core`), engine JavaScript, không WASM; chỉ nạp ngôn ngữ khi gặp; giữ kiểu `Tok` và biến `--syn-*`.
- **Đã chốt:** diff tô riêng bản cũ và bản mới rồi ghép theo số dòng. Hiện `DiffTable` nối dòng xoá và dòng thêm thành một đoạn rồi mới tô, nên chú thích hoặc chuỗi nhiều dòng bị xoá làm sai màu các dòng sau.
- **Đã chốt:** chưa dùng worker; file quá lớn thì hiện chữ thường, ngưỡng chọn theo số đo.
- **Số đo trong trình duyệt (2026-12-23, một lần, TypeScript):** 420 dòng — highlight.js 22 ms, Shiki 22 ms, Monaco 3 ms; 5.000 dòng — 151 / 280 / 85 ms; Shiki lần tô đầu ~190 ms; dung lượng chưa nén 0,13 MB / 1,1 MB (16 ngôn ngữ) / hơn 3,8 MB.
- **Đã bỏ:** highlight.js (lệnh shell gần như một màu); `@pierre/diffs` (8 gói phụ thuộc, chỉ hơn ở hai cột).

## Kế hoạch sơ bộ

1. Đo trước trên app: dung lượng build, thời gian hiện màu lần đầu, bộ nhớ, cuộn diff ~5.000 dòng.
2. Shiki trong `tokenizeLines` + tô riêng hai bản của diff.
3. Màn diff bằng `DiffTable`: bấm mở phần thu gọn, nhảy tới dòng, dòng đang xem cho nút VS Code.
4. Màn xem file: số dòng, tìm trong file, chỉ vẽ phần đang thấy.
5. Gỡ Monaco, cài đặt minimap, `optimizeDeps`; đo lại và so.

Không dừng lâu sau bước 2: lúc đó app chứa cả hai bộ tô màu. Kế hoạch chi tiết và tiêu chí viết ở pha plan.

## Kết quả

PR 440 (merge 2026-12-23). Mọi tiêu chí đạt, CI xanh; số đo trước và sau, tiêu chí và cách kiểm nằm trong mô tả PR.

- Dung lượng giao diện 26,6 → 5,6 MB; bộ nhớ sau khi xem file rồi diff 5.000 dòng ~336 → 206–218 MB. Cuộn cực nhanh khi máy bận có khung hình 33–50 ms.
- Mất thêm so với Monaco: tô cặp ngoặc, Ctrl+G, cảnh báo chữ cái trông giống nhau.
- Chưa kiểm: bản đóng gói cài đặt.
