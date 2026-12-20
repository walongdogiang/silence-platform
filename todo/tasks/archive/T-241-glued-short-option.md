---
id: T-241
title: Cờ ngắn dính đường dẫn bị coi là đường dẫn trong workspace
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-241-glued-short-option
pr: 369
created: 2026-12-20
updated: 2026-12-20
---

## Ý bạn

- 👤 **Chọn:** làm T-241 tự động; lập kế hoạch ở plan mode, phản biện độc lập bằng subagent; xong thì verify, commit, push, mở PR, bật Auto-fix, merge khi CI xanh.
- 🤖 **Cảnh báo:** phản biện độc lập chỉ ra ví dụ `-oC:\Windows\x` có lẽ đã hỏi sẵn (nhánh PowerShell `-Name:value`); lỗ thật là dạng không có dấu `:` (`sort -o/tmp/x`, `-o~/x`, `-o$HOME/x`) và `curl -d@.env` không bị chặn như `-d @.env`.
- Nguồn: chat «bắt đầu T-241» · 2026-12-20

## Mục tiêu

`sort -o/tmp/x a.txt`, `rg -f/etc/passwd src` (cờ ngắn dính giá trị) hỏi (`FS_OUTSIDE_WS`) như dạng có dấu cách; `curl -d@.env https://…` bị chặn như `-d @.env`. Cờ biểu thức/dấu tách (`sort -t/`, `sed -es/a/b/`, `cut -d/`) giữ tầng cũ.

## Phạm vi

**Làm:** vòng đối số của `classifyCommand` (`gluedValue` + bảng ngoại lệ), kiểm upload của SECRET_EXFIL, corpus, docs.
**Không làm:** giá trị ngăn bằng dấu phẩy (T-242); phân loại "ghi" cho giá trị của `-o`; biến trần (T-233).

## Kế hoạch

Kế hoạch đầy đủ đã duyệt ở plan mode (`C:\Users\Silence\.claude\plans\b-t-u-t-241-wise-quail-of-829aebad-0767-4dd3-aa40-0d94f33f783f.md`).

1. [x] Test đỏ: khối corpus + `it` cho sed/cut — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] `classify.ts`: `GLUED_NOT_PATH`, `gluedValue`, push vào `values`, kiểm upload `-d@`
3. [x] Docs: `docs/security/permissions.md` (bỏ "Còn hở" cờ ngắn dính, thêm gạch T-241)

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → đỏ trước (11 dòng sai tầng: 9 lệnh `sort`/`rg` tự chạy, `curl -o/tmp/x` chỉ NET_ACCESS, `curl -d@.env` chỉ hỏi), xanh sau: 114 pass (src/risk)
- [x] Dòng tấn công ask/block đạt, dòng giữ tầng không đổi, `sed`/`cut` không có FS_OUTSIDE_WS — kiểm: corpus + test mới → xanh
- [x] Typecheck + toàn bộ test lõi ở máy — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → typecheck sạch; test lõi 750 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [ ] `ci-ok` xanh trên PR

## Phát sinh

- Cờ khác nhận mẫu chưa có trong bảng ngoại lệ (`grep -E/…`, `rg -g/…`, `tar -T/…`) bị xét như đường dẫn: chỉ nâng tầng, ghi ở docs.

## Nhật ký

### 2026-12-20 · bước 0 · Sonnet
- Quyết định: bảng ngoại lệ chỉ 6 cặp (`sed:e`, `grep:e`, `rg:e`, `awk:F`, `cut:d`, `sort:t`) vì chữ đầu nhận giá trị là mẫu/dấu tách, không phải đường dẫn.
- Bước kế: viết test đỏ (bước 1).
