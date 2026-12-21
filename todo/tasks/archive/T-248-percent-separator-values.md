---
id: T-248
title: Bớt hỏi thừa ở git log --format=%h,%s và awk -v OFS=/
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-248-percent-separator-values
pr: 383
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Chọn:** làm T-248 gộp T-244 bằng /work (phương án 1 của bảng việc).
- 🤖 **Đề xuất:** hai việc sửa cùng một chỗ (luật tách `=` của T-238 trong `risk/classify.ts`), một PR.
- Nguồn: chat «/work chọn 1» · 2026-12-22

## Mục tiêu

`git log --format=%h,%s` tự chạy như `git log` khác và `awk -v OFS=/` không còn bị gắn `FS_OUTSIDE_WS`; đường dẫn thật (`%TEMP%\x`, `--directory=/`, `rm -rf /`) vẫn bị kiểm như cũ. Gộp T-244 (`awk -v OFS=/`).

## Phạm vi

**Làm:** `classify.ts` (`looksLikePath`, `commaPieces`, vòng đối số); corpus; test; `docs/security/permissions.md`.
**Không làm:** phân loại awk; `.env*` (T-245).

## Đọc trước

- `packages/core/src/risk/classify.ts`: `looksLikePath`, `commaPieces` (T-242), đoạn "Paths named in the arguments" (T-238).
- `todo/tasks/archive/T-242-comma-values.md`, `todo/tasks/archive/T-243-glued-options.md`.

## Thiết kế

**Đã chốt:**
1. `%` chỉ là đường dẫn khi có dạng `%TEN%` mà sau đó không phải chữ hay `%` (hàm `isWinVarStart`); dùng ở `looksLikePath` và `commaPieces`.
2. Phần sau `=` chỉ gồm `/` hoặc `\` thì bỏ qua, chỉ với `awk`/`gawk`/`mawk`/`nawk`.

**Đã thử, bỏ:** bỏ `/` sau `=` cho mọi chương trình, vì mất kiểm ở `--directory=/`, `PREFIX=/`.
**Rủi ro chấp nhận:** `%TEMP%x` (biến dính liền chữ) không còn bị coi là đường dẫn.

## Kế hoạch

1. [x] Test đỏ: corpus + `risk.test.ts` — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] `classify.ts`: `isWinVarStart` + ngoại lệ awk
3. [x] Docs `permissions.md`

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → đỏ trước (2 test: 3 dòng corpus sai tầng, `awk` còn `FS_OUTSIDE_WS`), xanh sau: 38 pass
- [x] `git log --format=%h,%s` và `git log --format=%h%n%s` tự chạy (auto, GIT_READ) — kiểm: corpus xanh → 38 pass
- [x] `awk -v OFS=/ …` và `gawk -v FS=\ …` không có `FS_OUTSIDE_WS` — kiểm: test mới trong `risk.test.ts` → pass
- [x] Không lỏng đi: `sort -o%TEMP%\x`, `type %USERPROFILE%\.ssh\id_rsa`, `awk … C:\x\a.txt`, `tar … --directory=/` vẫn hỏi; `rm -rf /` vẫn chặn; `git log --pretty=format:%h,%an` vẫn auto — kiểm: corpus xanh → 38 pass
- [x] Typecheck + toàn bộ test lõi ở máy (đổi luật kiểm lệnh) — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → typecheck sạch; 759 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [x] `ci-ok` xanh trên PR — kiểm: `gh pr view 383 --json statusCheckRollup` → ci-ok SUCCESS (commit 779c38c); commit sau chỉ đổi `todo/`

## Nhật ký

### 2026-12-22 · bước 0 · Sonnet
- Kế hoạch đã duyệt ở plan mode (Yes, and use auto mode); gồm sửa `docs/security/permissions.md`.

### 2026-12-22 · verify · Sonnet
- Phát hiện: `git log --format=%C(auto)%h,%s` không dùng được làm ca corpus vì bộ tách lệnh coi `(auto)` là cú pháp động (UNKNOWN_COMMAND); bỏ ca đó, giữ `%h,%s` và `%h%n%s`.
- Phát hiện: không có công cụ PR của app (`mcp__ccd_pr__*`) trong phiên này nên không bật Auto-fix.
