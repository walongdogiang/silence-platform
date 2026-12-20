---
id: T-237
title: Đường dẫn Unix / Git Bash ngắn (/c, /tmp) lọt bộ kiểm lệnh
type: fix
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: fix/T-237-unix-short-paths
pr: 364
created: 2026-12-20
updated: 2026-12-20
---

## Ý bạn

- 👤 **Yêu cầu:** làm T-237 (việc lớn hơn T-236: phân biệt công tắc với đường dẫn theo từng chương trình); tự làm tới merge, lập kế hoạch ở plan mode, phản biện độc lập bằng subagent trước khi làm, xong thì đóng worktree.
- 🤖 **Cảnh báo:** phản biện độc lập tìm thêm 3 lỗ (giá trị sau `=` hoặc sau `-o`, thư mục gốc Unix với chương trình Windows, `robocopy` qua Git Bash) → đã đưa vào thiết kế.
- Nguồn: chat «Làm T-237» · 2026-12-20

## Mục tiêu

`rm -rf /c`, `rm -rf /tmp` bị chặn cứng; `cp x /tmp`, `ls /c`, `cd /c`, `find /c -name id_rsa` hỏi. Công tắc thật (`rd /s /q`, `taskkill /F /IM`, `dir /s /b`, `dotnet build /m`) không đổi.

## Phạm vi

**Làm:** `isCmdSwitch` quyết định theo chương trình (bảng `CMD_SWITCHES`) ở vòng đối số `classifyCommand`; `looksLikePath` không còn gọi nó; corpus + docs.
**Không làm:** `//x` của Git Bash; `/p:X=đường dẫn` và token có `=` (T-238); nhìn xuyên lớp vỏ `timeout/env/command`.

## Thiết kế

Chi tiết và bảng chương trình: kế hoạch đã duyệt (plan mode, 2026-12-20). Luật `isCmdSwitch(t, prog, toks, i)` theo thứ tự: dạng `/tên[:giá trị]` → `/?` → có `:` → tên thư mục gốc Unix là đường dẫn → chương trình ngoài bảng là đường dẫn → sau tuỳ chọn gạch ngang là đường dẫn → `robocopy` hai đối số đầu là đường dẫn → chương trình `true` là công tắc → chương trình có tập tên: công tắc khi tên trong tập, không có `-x` kiểu Unix, `cd` còn token sau, `copy/move` đủ hai đối số thường.

## Kế hoạch

1. [x] Test đỏ: khối corpus mới (14 dòng đỏ) — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] Sửa `classify.ts`
3. [x] Docs: `permissions.md`, `risk-catalog.md`

## Tiêu chí xong

- [x] Corpus mới đỏ trước (14 dòng), xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → 31 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Toàn bộ test lõi ở máy một lần (đổi luật chặn) — kiểm: `pnpm --filter @silence/core test` → 686 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [x] `ci-ok` xanh trên PR #364 — (ghi khi merge; `pr-merge.mjs` chỉ merge khi `ci-ok` xanh)

## Phát sinh

- `//x` (Git Bash viết công tắc Windows) vẫn hỏi như trước.
- `/p:OutDir=C:\x`: công tắc có `=` mà giá trị là đường dẫn bị coi là đường dẫn trong workspace (`dotnet build` chỉ logged); cùng loại T-238.
- Lớp vỏ `timeout`, `env`, `command` không được nhìn xuyên: `timeout 5 rm -rf /c` chỉ hỏi thay vì chặn.

## Nhật ký

### 2026-12-20 · verify · Sonnet
- Quyết định: ngoài kế hoạch, thu hẹp luật "sau tuỳ chọn gạch ngang" còn `PATH_OPTIONS` (`-o`, `--output`, `--prefix`…) vì luật rộng làm `dotnet build --no-restore /m` đổi từ logged sang hỏi.
- Phát hiện: `xcopy` / `robocopy` / `dotnet publish` chưa có luật trong policy nên vốn đã hỏi (UNKNOWN_COMMAND); sửa này thêm `FS_OUTSIDE_WS` cho chúng, không đổi mức.
