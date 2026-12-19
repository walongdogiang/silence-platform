---
id: T-235
title: Đường dẫn bắt đầu bằng $ lọt chặn xoá hệ thống và chặn ngoài workspace
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-235-dollar-paths
pr: 359
created: 2026-12-19
updated: 2026-12-20
---

## Ý bạn

- 👤 **Chọn:** làm T-235, tự làm tới merge; lập kế hoạch ở plan mode, phản biện độc lập trước khi duyệt.
- 🤖 **Đề xuất:** gộp thêm 2 lỗ cùng vòng lặp do phản biện tìm ra (`-Path:value`, `cd $VAR`). 👤 **Chọn:** gộp; xoá đệ quy qua biến hệ thống thì chặn cứng, biến lạ thì hỏi.
- Nguồn: chat «Làm T-235» · 2026-12-20

## Mục tiêu

`rm -r $USERPROFILE/x`, `Set-Content $USERPROFILE/.claude/settings.json x` và các dạng `$VAR/…` khác được xử lý như `$HOME/…` hôm nay: không xác định → ngoài workspace.

## Phạm vi

**Làm:** `resolvePath` trả null cho mọi đường dẫn bắt đầu bằng `$` (trừ `$PWD`); xoá đệ quy qua biến hệ thống chặn cứng, biến lạ hỏi; tham số `-Name:value`; `cd $VAR`.
**Không làm:** theo dõi phép gán biến (`$d='C:\x'; Set-Content $d y`), biến giữa đường dẫn (`src/$X/…`) — phần còn lại của T-233; công tắc cmd `/out:C:\x`.

## Đọc trước

- `packages/core/src/risk/classify.ts` → `resolvePath`, `checkPath`, `classifyCommand` (vòng đối số).
- `packages/core/policy/corpus.yaml`, `packages/core/src/risk/risk.test.ts`.
- `.claude/rules/security-permissions.md`, `docs/security/permissions.md` (mục Thư mục chat).

## Kế hoạch

1. [x] Test đỏ: dòng corpus mới + ca `write` vào `$USERPROFILE/x` trong `risk.test.ts` — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` thấy đỏ.
2. [x] `resolvePath`: `$PWD` → workspace, còn lại `$…` → null.
3. [x] `checkPath`: xoá đệ quy qua biến hệ thống → `FS_DELETE_SYSTEM`, biến lạ → `FS_DELETE` + `FS_OUTSIDE_WS`; xoá biến trần hệ thống → `FS_DELETE_SYSTEM`.
4. [x] `classifyCommand`: tham số `-Name:value` và `cd $VAR`.
5. [x] Docs: `permissions.md`, `risk-catalog.md`.

## Tiêu chí xong

- [x] Corpus + ca `write` đỏ trước (13 dòng corpus + ca `write` lỗi), xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → 31 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Toàn bộ test lõi ở máy một lần (đổi luật chặn) — kiểm: `pnpm --filter @silence/core test` → 685 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [x] `ci-ok` xanh trên PR — (ghi khi merge)

## Phát sinh

- Công tắc cmd có giá trị (`/out:C:\x`) bị `isCmdSwitch` bỏ qua, nên không kiểm đường dẫn.
- Phần còn lại của T-233 đã thu hẹp: biến trần (`Set-Content $d y`), biến giữa đường dẫn (`src/$X/…`), phép gán biến.

## Nhật ký

### 2026-12-20 · build · Sonnet
- Quyết định: phản biện độc lập tìm thêm 2 lỗ (`-Path:value`, `cd $VAR`), user chọn gộp vào việc này; xoá đệ quy qua biến hệ thống chặn cứng, biến lạ chỉ hỏi.
- Phát hiện: `${HOME}/x` bị parser cắt ở `{` thành 3 đoạn nên không bị chặn; sửa ở `command.ts` (giữ `${NAME}` thành một từ).
