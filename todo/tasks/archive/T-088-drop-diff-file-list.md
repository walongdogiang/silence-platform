---
id: T-088
title: Bỏ danh sách file phẳng trong khung diff
type: chore
status: done
phase: verify
area: [studio]
size: S
model: sonnet
depends: []
branch: feat/T-088-drop-diff-file-list
pr: 165
created: 2026-12-04
updated: 2026-12-04
---

## Ý bạn

- 👤 **Yêu cầu:** làm T-088 (bắt đầu, 2026-12-04): Explorer đã hiện mọi file đổi kèm nhãn git (T-086), danh sách trong khung diff bị trùng.
- Nguồn: phiên song song nhánh C (Explorer/diff) · 2026-12-04

## Mục tiêu

Khung diff/xem file không còn cột danh sách bên trái; bấm file nào thì thấy đúng file đó.

## Phạm vi

**Làm:** bỏ cột trong `DiffPane`; nhãn `A`/`M` chuyển lên đầu file; khi đang giữ một diff mà bấm file khác thì hiện file đó.
**Không làm:** xem diff so với git cho file `M` trong Explorer; thanh bên chat; `packages/core`.

## Đọc trước

- `apps/studio/src/renderer/components/DiffPane.tsx`; `App.tsx` → `openFile`, `editorLang`, chỗ render `<DiffPane>`, `onShowDiff`.
- `docs/frontend/layout.md` → mục **DiffPane**; `.claude/rules/frontend-shell.md`.

## Thiết kế

- Cột trái hiện tại: có diff thì đúng 1 dòng (file của diff); không có diff thì 40 mục đầu của `fs.tree`.
- Đọc từ code, chưa thử trên app: `DiffPane` luôn ưu tiên `diff` hơn `file`, nên khi đang giữ diff, bấm file khác trong Explorer không đổi gì trên khung.
- Hướng (a, user duyệt 2026-12-04): `App` chỉ truyền diff khi `visibleDiff` (so đường dẫn trong dự án, vì lõi gửi đường dẫn đầy đủ); bấm thẻ diff trong chat thì `setFile(null)`.

## Kế hoạch

1. [x] `App.tsx`: tính diff đang hiện, ngôn ngữ theo file đang hiện, `onShowDiff` bỏ chọn file; bỏ prop `tree`, `onOpenFile` của `DiffPane`.
2. [x] `DiffPane.tsx`, `styles.css`, `i18n.ts`: bỏ cột, nhãn `A`/`M` ở đầu file, bỏ CSS và chữ không còn dùng; thêm `DiffPane.test.tsx`.
3. [x] `docs/frontend/layout.md` (mục DiffPane), `.claude/rules/frontend-shell.md`.

## Tiêu chí xong

- [x] Khung không còn cột danh sách; đầu file có nhãn `A`/`M` và `+N −M` khi là diff — kiểm: test `DiffPane` → `DiffPane.test.tsx` pass
- [x] Đang giữ diff của file A, mở file B thì hiện B; mở A hoặc bấm thẻ diff thì hiện diff — kiểm: test → test `visibleDiff` pass; phần bấm thẻ diff (`setFile(null)` trong `App.tsx`) chỉ đọc code, chưa có test
- [x] Kiểu và test Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio`, `npm test --workspace @silence/studio` → tsc 0 lỗi; vitest 377/377
- [x] Spec và rule khớp hành vi — kiểm: `npm run check:docs`, `npm run check:rules` → cả hai OK
- [ ] (user) Trên Studio thật: bấm thẻ diff, rồi bấm file khác trong Explorer, rồi bấm lại thẻ diff

## Phát sinh

- Đọc từ code, chưa thử: nhãn của diff đang mở trên Explorer dùng đường dẫn đầy đủ nên có lẽ không đè được lên nhãn git (T-086).
- Bấm file `M` trong Explorer chỉ thấy nội dung hiện tại, không có diff so với git (chỉ diff mới nhất của chat xem được).
