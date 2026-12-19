---
id: T-236
title: Công tắc cmd có giá trị đường dẫn không bị kiểm
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-236-cmd-switch-paths-2
pr: 363
created: 2026-12-20
updated: 2026-12-20
---

## Ý bạn

- 👤 **Chọn:** làm T-236 (từ gợi ý `/todo`), tự làm tới merge; lập kế hoạch ở plan mode, phản biện độc lập trước khi làm.
- 🤖 **Cảnh báo:** phản biện độc lập tìm thêm lỗ lớn hơn ngoài phạm vi (đường dẫn Unix ngắn bị coi là công tắc) → tách thành T-237, không gộp.
- Nguồn: chat «Làm T-236» · 2026-12-20

## Mục tiêu

`findstr /g:C:\Users\me\.ssh\id_rsa x`, `robocopy a b /log:C:\x`, `rd /s /q /out:C:\x` không còn lọt: giá trị đường dẫn sau `/X:` được xét như đường dẫn trần.

## Phạm vi

**Làm:** vòng đối số `classifyCommand` (`classify.ts`): `/<tên>:<giá trị>` mà giá trị là đường dẫn (hoặc bắt đầu bằng `$`) thì xét giá trị đó, trước khi cắt ở `=`; `/C:/x` của agy không đổi.
**Không làm:** `isCmdSwitch` / `looksLikePath`; đường dẫn Unix ngắn (T-237); token có `=` (T-238).

## Kế hoạch

1. [x] Test đỏ: 11 dòng corpus mới (7 đỏ) — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] Sửa vòng đối số trong `classify.ts`
3. [x] Docs: `permissions.md`, `risk-catalog.md`

## Tiêu chí xong

- [x] Corpus mới đỏ trước (7 dòng), xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → 31 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Toàn bộ test lõi ở máy một lần (đổi luật chặn) — kiểm: `pnpm --filter @silence/core test` → 686 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [x] `ci-ok` xanh trên PR #363 — (ghi khi merge; `pr-merge.mjs` chỉ merge khi `ci-ok` xanh)

## Phát sinh

- T-237: đường dẫn Unix / Git Bash ngắn (`/c`, `/tmp`, `/etc`) bị coi là công tắc; `rm -rf /c` chỉ hỏi.
- T-238: token có `=` bị cắt trước khi kiểm.
- Hệ quả chấp nhận: `findstr /c:"C:\Users" f` giờ hỏi thêm một lần.

## Nhật ký

### 2026-12-20 · build · Sonnet
- Quyết định: chỉ loại `/C:/…` (dấu `/` sau `:`) khỏi nhánh công tắc, không loại `/C:\…`, vì dạng sau không phải đường dẫn agy và kiểm nó an toàn hơn bỏ qua.
