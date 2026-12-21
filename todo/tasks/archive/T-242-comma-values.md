---
id: T-242
title: Danh sách ngăn bằng dấu phẩy lọt luật đường dẫn
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-242-comma-values
pr: 382
created: 2026-12-20
updated: 2026-12-21
---

## Ý bạn

- 👤 **Chọn:** làm T-242 bằng /work; kế hoạch đã duyệt ở plan mode (Yes, and use auto mode), gồm cả sửa `docs/security/permissions.md`.
- 🤖 **Cảnh báo:** ví dụ `--mount type=bind,source=C:\x,target=/y` đã bị hỏi đúng (luật tách `=` của T-238 bắt được); lỗ hở thật là danh sách mà mảnh đầu không phải đường dẫn ngoài (`Get-Content a.txt,C:\x\secret` tự chạy).
- Nguồn: chat «/work T-242» · 2026-12-21

## Mục tiêu

Giá trị có dấu phẩy (`a.txt,C:\x\secret`) được xét từng mảnh như đường dẫn riêng: ngoài workspace hỏi, tên bí mật là `SECRET_READ`, xoá ngoài workspace chặn cứng.

## Phạm vi

**Làm:** vòng đối số của `classifyCommand` (`risk/classify.ts`): thêm từng mảnh sau dấu phẩy vào danh sách giá trị; corpus; docs.
**Không làm:** `git log --format=%h,%s` hỏi thừa vì `%` bị coi là biến Windows (ghi ở Phát sinh).

## Đọc trước

- `packages/core/src/risk/classify.ts`: đoạn "Paths named in the arguments" (comment T-238, `gluedValue` T-241).
- `docs/security/permissions.md`: dòng "Dấu `=` trong đường dẫn".
- `todo/tasks/archive/T-238-equals-in-paths.md`.

## Kế hoạch

1. [x] Test đỏ: khối corpus T-242 trong `packages/core/policy/corpus.yaml` — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] `classify.ts`: thêm mảnh sau dấu phẩy vào `values`
3. [x] Docs: `permissions.md` (bỏ "Còn hở", thêm quy tắc và dương tính giả)

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → đỏ trước (7 dòng corpus sai tầng, gồm 2 lệnh xoá ngoài workspace chỉ hỏi), xanh sau: 37 pass
- [x] Hỏi `FS_OUTSIDE_WS`: `Get-Content a.txt,C:\x\secret`, `Get-Content a.txt ,C:\x`, `Get-Content -Path:a.txt,C:\x`, `tsc --rootDirs=.,C:\x`; hỏi `SECRET_READ`: `Get-Content a.txt,.env` — kiểm: corpus xanh
- [x] Chặn `FS_DELETE_SYSTEM`: `Remove-Item -Recurse src,C:\Windows`, `Remove-Item -Recurse -Path src,C:\Users\me` — kiểm: corpus xanh
- [x] Không đổi tầng: `docker run --mount type=bind,source=C:\x,target=/y img` (ask), `eslint --ext .ts,.tsx src` (logged), `Select-Object -Property Name,Length` (auto), `npm test -- --reporter=dot,json` (logged), `git log --pretty=format:%h,%an` — kiểm: corpus xanh
- [x] Typecheck + toàn bộ test lõi ở máy — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → typecheck sạch; test lõi 758 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [x] `ci-ok` xanh trên PR — kiểm: `gh pr view 382` → ci-ok SUCCESS (commit 51d836a); commit sau chỉ đổi `todo/`

## Phát sinh

- `git log --format=%h,%s` hỏi thừa `FS_OUTSIDE_WS` từ T-238 (giá trị sau `=` bắt đầu bằng `%` bị coi là biến Windows) → đã thêm vào Later là T-248 (user chọn 2026-12-22).

## Nhật ký

### 2026-12-21 · verify · Sonnet
- Quyết định: áp mọi chương trình (bộ tách lệnh không biết shell); bỏ mảnh rỗng và mảnh `%…` không phải `%BIEN%` để `git log --pretty=format:%h,%an` giữ tầng cũ.
- Phát hiện: ví dụ `--mount …source=C:\x` trong mô tả việc đã bị hỏi đúng từ T-238; lỗ hở thật là danh sách mà mảnh đầu nằm trong workspace.
