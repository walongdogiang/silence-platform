---
id: T-256
title: Xét lệnh bên trong `ash -c` / `dash -c` như `sh -c`
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
effort: high
effort-build: medium
depends: []
branch: fix/T-256-ash-dash-inner
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Yêu cầu:** làm T-256 tự động tới merge; việc lớn/mơ hồ thì phản biện độc lập tối đa 3 vòng, tất cả bằng Opus.
- 🤖 **Cảnh báo:** luật chỉ được siết: dạng không đọc chắc phải vẫn hỏi, không thành tự chạy.
- Nguồn: phát sinh T-240 · 2026-12-22

## Mục tiêu

`ash -c "rm -rf /c"`, `dash -c …`, `busybox ash -c …` bị chặn cứng như `sh -c …`, thay vì chỉ hỏi; luật quyền cũng nhìn lệnh bên trong.

## Phạm vi

**Làm:** `ash`, `dash` với `-c` / `-lc`; Risk Engine, luật allow/ask/deny, mẫu "Luôn cho phép".
**Không làm:** đổi cách đọc `sh`/`bash`/`zsh`/`cmd`/PowerShell; `ash script.sh`, `curl … | dash`; T-257, T-258, T-245, T-233, T-255.

## Tái hiện

Chạy thử 2026-12-22 (`classify`, trước khi sửa):

| Lệnh | `sh` | `ash` / `dash` |
|---|---|---|
| `X -c "rm -rf /c"` | block | ask `UNKNOWN_COMMAND` |
| `busybox X -c "rm -rf /c"`, `timeout 5 X -c "rm -rf /c"` | block | ask |
| luật deny `Bash(rm:*)` với `X -c "rm -rf /c"` | khớp | không khớp |
| "Luôn cho phép" `X -c "npm test"` | nhớ `npm test *` | nhớ `ash *` (quá rộng) |
| `X -c 'echo ''; rm -rf /c; echo '''` | **auto** (lỗ hổng có sẵn) | ask |
| `/tmp/x/X -c "git status"` | auto | ask `FS_OUTSIDE_WS` |

## Thiết kế

- a) Chỉ thêm `ash|dash` vào `POSIX_SH` cho mọi chỗ dùng: một dòng, nhưng `ash -c 'echo ''; rm -rf /c; echo '''` và `/tmp/x/dash -c "git status"` đổi từ hỏi sang **tự chạy**, tức là nới luật.
- b) **Đã chốt:** chỉ nâng tầng. Xét cả dòng (như trước) **và** lệnh bên trong, mức nặng hơn thắng; ask/deny khớp một trong hai, allow phải khớp cả hai, không nhớ thành "Luôn cho phép".
- **Đã thử, bỏ:** c) dạng "đọc chắc" thì thay cả dòng bằng lệnh bên trong. Phản biện độc lập đo được các dòng đang hỏi thành tự chạy (`ash -c 'echo a\"; git push --force; echo a\"'`, ngoặc cong của PowerShell, `$IFS` trong PowerShell 5.1), và luật deny `Bash(ash:*)` hết khớp.

Hệ quả: `ash -c "npm test"` vẫn hỏi như trước (khác `sh -c "npm test"`), vì cho nó tự chạy là nới luật.
Ràng buộc: không lệnh nào của `sh`/`bash`/`zsh`/`cmd`/PowerShell đổi tầng.

## Kế hoạch

1. [x] Test đỏ — `policy/corpus.yaml`: 9 ca, cả 9 ra `ask` thay vì `block`.
2. [x] `risk/unwrap.ts`: `POSIX_SH` thêm `ash|dash`; `readWrapper` tách từ `unwrapShell`; hàm mới `raisedInner`.
3. [x] `risk/classify.ts` → `classify` (`shell`, `proc_start`) xét thêm `raisedInner`; `shellWords` không nhớ dạng này.
4. [x] `permissions/rules.ts` → `ruleMatches`.
5. [x] `docs/security/permissions.md` (Lệnh gói), `docs/security/risk-catalog.md`.
6. [x] Kiểm theo phạm vi, rồi toàn bộ test lõi một lần.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau, cho `ash -c`, `dash -c`, `busybox ash -c` — kiểm: `vitest run src/risk src/permissions` → đỏ 9 ca corpus trước khi sửa, xanh sau
- [x] Không dòng `ash`/`dash` nào có tầng thấp hơn trước; dạng khó đọc vẫn hỏi hoặc chặn — kiểm: `unwrap.test.ts` ("never runs without asking") xanh
- [x] Lệnh an toàn không ồn hơn; `sh`/`bash`/`zsh`/`cmd`/PowerShell không đổi — kiểm: corpus xanh; subagent so bản cũ/mới trên 400.000 dòng sinh ngẫu nhiên → 0 khác biệt
- [x] Docs bảo mật khớp hành vi mới — kiểm: `pnpm check:docs` → OK
- [x] Typecheck lõi và toàn bộ test lõi xanh ở máy (đổi luật chặn) — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → 898 pass, 21 skip (sẵn có), 0 fail

## Phát sinh

Đều có sẵn từ trước, đo bằng `classify` ngày 2026-12-22:

1. **`sh`/`bash -c` giấu được lệnh sau dấu ngoặc và tự chạy:** `bash -lc 'echo ''; rm -rf /c; echo '''` ra `auto` (`risk/unwrap.ts` → `unquote` đọc `''` theo kiểu PowerShell). Hướng sửa: dùng `raisedInner` hoặc đọc ngoặc đúng kiểu POSIX.
2. **`sh -ec "rm -rf /c"` tự chạy** (`logged`, `RUN_SCRIPT`): cờ gộp `-ec` không được nhận là chạy lệnh trong chuỗi.
3. `bash.exe -c "rm -rf /c"`, `bash -x -c "…"`, `sh -c "rm -rf /c" x` chỉ hỏi, không chặn cứng.
4. `curl … | dash`, `… | base64 -d | dash` chỉ hỏi (`exec_sinks` thiếu `ash`, `dash`).
5. Luật deny `Bash(rm:*)` không nhìn qua shell nằm sau lớp vỏ (`busybox sh -c "rm x"`, `cd src && sh -c "rm x"`), với mọi shell.

## Nhật ký

### 2026-12-22 · xong · Opus
- Phản biện 2 vòng: vòng 1 bác phương án c; vòng 2 tìm ra `ash` nằm trong `powershell -Command '…'` chưa được luật quyền nhìn vào, đã sửa.
