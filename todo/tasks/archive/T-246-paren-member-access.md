---
id: T-246
title: Biểu thức PowerShell `(…).Lines` không còn bị coi là lệnh lạ
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-246-paren-member-access
pr:
created: 2026-12-21
updated: 2026-12-21
---

## Mục tiêu

AI chạy `(Get-Content f | Measure-Object -Line).Lines` (đếm dòng của một file) thì app không còn hỏi quyền thừa, và chat Worktree = Auto không bị tách sang worktree khi AI chưa sửa gì. Phát sinh từ T-229 (chạy live 2026-12-21).

## Phạm vi

**Làm:** bộ tách lệnh `risk/command.ts::parse` bỏ qua phần đọc thuộc tính dính sau `)` và đứng cuối biểu thức; ca vào `corpus.yaml`, `risk.test.ts`, `splitOnWrite.test.ts`; một câu trong `docs/security/permissions.md`.
**Không làm:** `(…).Length -gt 0`, `(…)[0]`, `@(…).Count` (vẫn hỏi như trước).

## Bối cảnh

`parse` cắt ở mọi `(` và `)`, nên `.Lines` sau `)` thành một đoạn lệnh có tên chương trình `.Lines` → `UNKNOWN_COMMAND` → hỏi; `split.ts::splitTrigger` chỉ bỏ qua lệnh có mọi mã thuộc nhóm chỉ đọc nên chat bị tách. Thử trên máy: PowerShell đọc `.Name.Length` sau `)` như thuộc tính; bash và cmd.exe báo lỗi cú pháp và không chạy gì, nên bỏ qua đoạn này không mở đường chạy lệnh nào.

## Tái hiện

`parse("(Get-Content f | Measure-Object -Line).Lines")` trả thêm đoạn `[".Lines"]`; corpus ra `ask [UNKNOWN_COMMAND, READ_CMD]` thay vì `auto`; `splitTrigger` trả `true`.

## Kế hoạch

1. [x] Test tái hiện, đỏ trước: corpus, `risk.test.ts` (parser), `splitOnWrite.test.ts` — 3 ca đỏ đúng chỗ.
2. [x] Sửa `risk/command.ts::parse` (nhánh `)`, regex `PROPERTY_READ`).
3. [x] Typecheck lõi + toàn bộ test lõi ở máy một lần (đổi cách Risk Engine đọc lệnh).
4. [x] Docs: `docs/security/permissions.md` (Quy tắc chấm), `pnpm check:docs`.
5. [ ] PR, CI xanh, squash merge; đóng việc trong PR.

## Tiêu chí xong

- [x] Test tái hiện đỏ trước (3 ca đỏ), xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts src/sessions/splitOnWrite.test.ts` → 5 file, 157 pass cùng unwrap/wrappers/permissions
- [x] `(…).Lines`, `.Count`, `.Year`, nhiều biểu thức nối `;` hoặc `|` → auto, `READ_CMD` — kiểm: corpus → xanh
- [x] Gọi phương thức, chỉ số, `.$x`, `-gt`, chữ lạ theo sau vẫn hỏi; `IEX (…).DownloadString(…)` vẫn `block` — kiểm: corpus
- [x] Đường dẫn trong `(…)` vẫn được xét (`FS_OUTSIDE_WS`, `SECRET_READ`, `FS_DELETE_SYSTEM`, redirect) — kiểm: corpus
- [x] `splitTrigger` trả `false` cho lệnh mẫu — kiểm: `splitOnWrite.test.ts`
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → exit 0
- [ ] Toàn bộ test lõi xanh ở máy (`pnpm --filter @silence/core test` →  Test Files  55 passed | 8 skipped (63) |       Tests  755 passed | 20 skipped (775)) và `ci-ok` của PR xanh
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 32 file
- [ ] (user) Thử trên Studio: chat Agent, Worktree = Auto, nhờ AI chạy lệnh mẫu → không thẻ hỏi, chat không tách

## Phát sinh

- `(…).Length -gt 0`, `(…)[0]`, `@(…).Count` vẫn hỏi; muốn tự chạy cần dạy bộ phân loại cú pháp biểu thức PowerShell.
