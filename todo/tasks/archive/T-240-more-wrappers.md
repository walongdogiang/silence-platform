---
id: T-240
title: Lớp vỏ lệnh ngoài bảng của risk/wrappers.ts
type: fix
status: done
phase: verify
area: [core]
size: M
model: opus
model-build: sonnet
depends: [T-239]
branch: fix/T-240-more-wrappers
pr: 392
created: 2026-12-21
updated: 2026-12-22
---

## Ý bạn

- 🤖 **Cảnh báo:** sau T-239 các lớp vỏ ngoài bảng (`watch`, `flock`, `ionice`, `taskset`, `chroot`, `strace`, `busybox`, `wsl`, `start /b`, `Start-Process`) vẫn là chương trình lạ: `strace rm -rf /c` chỉ hỏi, không chặn.
- 👤 **Yêu cầu:** chạy T-240 tự chủ, chọn danh sách vỏ và cách bỏ đối số của từng cái (phiên điều phối, 2026-12-22).
- Nguồn: Phát sinh của T-239.

## Mục tiêu

Lệnh bị chặn cứng vẫn bị chặn cứng khi đứng sau một trong 10 lớp vỏ trên (`strace -f rm -rf /c`, `start /b cmd /c rm -rf /c`, `wsl rm -rf /c`, `Start-Process rm -ArgumentList '-rf /c'`), và không lớp vỏ nào làm lệnh bên trong bị xét nhẹ hơn hôm nay khi Risk Engine không chắc nó đọc đúng.

## Phạm vi

**Làm:** `packages/core/src/risk/wrappers.ts` + `wrappers.test.ts`, vài ca trong `risk.test.ts`; docs `docs/security/permissions.md`, `docs/security/risk-catalog.md`.
**Không làm:** phân tích đường dẫn, `secret_patterns`, taint (T-233/T-245/T-208); `permissions/rules.ts`; `classify.ts` (chỉ dùng các trường `Unwrapped` sẵn có: `split`, `unparsed`, `elevates`, `optionValues`, `assigns`).

## Đọc trước

- `risk/wrappers.ts` → `WRAPPERS`, `peel`, `unwrapWrapper`; gọi ở `risk/classify.ts` → `classifyCommand` (khối "Look through wrappers") và `permissions/rules.ts` → `segmentViews`.
- `docs/security/permissions.md` dòng **Lớp vỏ lệnh** (T-239).

## Thiết kế

Nguyên tắc: bóc lớp vỏ chỉ để **nâng** mức (chặn lệnh bên trong). Chỉ hạ mức (cho tự chạy như lệnh bên trong) với lớp vỏ mà cú pháp đọc chắc chắn và không đổi nghĩa lệnh bên trong; còn lại gắn `UNPARSED` (ít nhất hỏi, bằng hôm nay).

| Vỏ | Bỏ qua | Lệnh bên trong | Sàn |
|---|---|---|---|
| `watch` | `-n/--interval`, `-q/--equexit`, `-s/--shotsdir` (ghi) | các từ còn lại **nối thành một dòng lệnh** (`watch` chạy `sh -c` với argv nối bằng dấu cách) → `split`; có `-x/--exec` thì là argv | không |
| `flock` | `-w/--wait/--timeout`, `-E/--conflict-exit-code`; 1 từ vị trí = file khoá (đường dẫn **ghi**) | argv; `-c/--command <chuỗi>` sau file khoá → `split` | không |
| `ionice` | `-c/--class`, `-n/--classdata`; có `-p/-P/-u` (`--pid/--pgid/--uid`) → không có lệnh (`null`) | argv | không |
| `taskset` | cờ `-a -c` (không giá trị); 1 từ vị trí = mặt nạ CPU; có `-p/--pid` → `null` | argv | không |
| `busybox` | tuỳ chọn nào cũng → `null` (`--list`, `--install`) | applet + đối số | không |
| `chroot` | `--userspec`, `--groups`; 1 từ vị trí = thư mục gốc mới (đường dẫn đọc) | argv | `UNPARSED` (đường dẫn bên trong đổi nghĩa) |
| `strace` | tuỳ chọn có giá trị theo getopt `a b e E I o O p P s S u U X` + danh sách tên dài; `-o` = file ghi; `-E NAME=VALUE` → `assigns` | argv | `UNPARSED` (tuỳ chọn dài rất nhiều, đọc sót một cái là lệch lệnh) |
| `wsl` | chỉ nhận `-d/--distribution`, `-u/--user`, `--cd` (đường dẫn đọc), `--distribution-id`, `--shell-type`, `--system`; tuỳ chọn khác (`--list`, `--unregister`, `--install`…) → `null` | mặc định: nối thành dòng lệnh → `split` (shell Linux chạy); `-e/--exec` → argv | `UNPARSED` (đường dẫn Linux khác Windows) |
| `start` (cmd) | `/d <dir>` hoặc `/D<dir>` (đọc, + `UNPARSED` như `env -C`), `/node <n>`, `/affinity <hex>`, các `/x` khác là cờ; từ đầu tiên rỗng hoặc có dấu cách = tiêu đề (đã mất ngoặc) | argv | không |
| `Start-Process`, `saps`, `start` có tham số `-x` | tham số PowerShell (viết tắt theo tiền tố duy nhất, dạng `-Name:value`): `-FilePath/-Path/-PSPath`, `-ArgumentList/-Args`, `-WorkingDirectory` (đọc), `-RedirectStandardOutput/-Error` (ghi, `-RSO/-RSE`), `-RedirectStandardInput` (đọc, `-RSI`), `-Credential/-RunAs`, `-WindowStyle`, `-Environment`, `-Verb`; switch `-Wait -NoNewWindow -PassThru -LoadUserProfile -UseNewEnvironment` | FilePath + mọi từ còn lại (ArgumentList, từ vị trí, tham số lạ), tách dấu phẩy → `split` | `UNPARSED` (danh sách đối số mảng/chuỗi không đọc chắc) |

- **Sửa sau phản biện vòng 1:** `start` luôn `UNPARSED` và xét **mọi cách đọc** (alias PowerShell; cmd có/không tiêu đề cửa sổ — ngoặc đã mất nên `start "echo" rm -rf /c` không đoán được), phần còn lại nối thành một dòng (`start cmd "/c rd /s /q C:\x"`); tuỳ chọn dài viết tắt theo tiền tố duy nhất như getopt_long (`env --u echo rm …` trước đây thành tự chạy); tuỳ chọn lạ → `UNPARSED` cho mọi lớp vỏ (cần danh sách `flags` của từng vỏ cũ); `nice -10`; `wsl ~`; `Start-Process` có tham số chung (`-ErrorAction`…) và giữ thứ tự đối số, từ vị trí thành đối số khi `-FilePath` có tên.
- `Start-Process -Verb RunAs` → `elevates` (`SYSTEM_CHANGE`), giữ đúng luật policy hiện có `start-process … runas` (luật đó vẫn bắt khi không bóc được).
- **Tuỳ chọn ngắn gộp theo getopt** cho mọi lớp vỏ: `-fo out.txt` = `-f` + `-o out.txt`, `-iu FOO` = `-i` + `-u FOO`. Hôm nay `peel` chỉ xem 2 ký tự đầu, nên `env -iu FOO rm x` đọc `FOO` thành lệnh. Sửa chung trong `peel`.
- Trường `WrapperSpec` mới: `positional` (số từ vị trí trước lệnh) + `positionalUse` (`read`/`write`/không), `noCommand` (tuỳ chọn báo không có lệnh), `joins` + `exec` (nối thành dòng lệnh trừ khi có tuỳ chọn exec), `strict` + `flags` (tuỳ chọn lạ → không phải dạng lớp vỏ). `start`/`Start-Process` có hàm riêng.
- **Đã cân nhắc, bỏ:** gắn `UNPARSED` cho mọi lớp vỏ mới (an toàn hơn nhưng `ionice -c3 npm test` hỏi mãi, khác `nice` của T-239); coi `chroot`/`wsl -u root` là nâng quyền (đổi hỏi → chặn, không phải mục tiêu việc).
- Còn hở (ghi docs): `strace -o '|cmd'` (đầu ra đổ vào lệnh) không xét `cmd`, sàn vẫn là hỏi; luật allow của lớp vỏ dạng chuỗi (`env -S`, `watch`, `wsl`, `flock -c`, `Start-Process`) khớp chữ của cả dòng, không khớp lệnh bên trong (như `env -S` hôm nay).

## Kế hoạch

1. [x] Test đỏ trong `wrappers.test.ts` (bảng bóc vỏ của 10 lớp vỏ, các dạng không phải lớp vỏ, gộp tuỳ chọn ngắn) và `risk.test.ts` (`strace -f rm -rf /c`, `wsl rm -rf /c`, `start /b cmd /c rm -rf /c`, `Start-Process rm -ArgumentList '-rf /c'`, `flock x.lock -c "rm -rf /c"`, `watch rm -rf /c` bị chặn cứng; `ionice -c3 npm test` = tầng của `npm test`; `strace ls` vẫn hỏi; `Start-Process notepad -Verb RunAs` vẫn `SYSTEM_CHANGE`) — kiểm: vitest đỏ.
2. [x] `wrappers.ts`: getopt gộp, trường spec mới, 10 lớp vỏ, `peelStart` cho `start`/`Start-Process` — kiểm: test bước 1 xanh + `src/permissions` test.
3. [x] Docs `permissions.md`, `risk-catalog.md` — kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] Lệnh chặn cứng sau 10 lớp vỏ vẫn chặn cứng; dạng không có lệnh (`ionice -p 1`, `taskset -p 1`, `wsl --list`, `busybox --list`, `flock 3`) không bóc — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/wrappers.test.ts src/risk/risk.test.ts` → xanh (corpus + 107 test wrappers)
- [x] Lớp vỏ không đọc chắc (`chroot`, `strace`, `wsl`, `Start-Process`, `start /d`) vẫn ít nhất hỏi; `ionice`/`taskset`/`flock`/`watch`/`busybox`/`start` có tầng của lệnh bên trong (riêng `start` cũng `UNPARSED` sau phản biện) — kiểm: như trên → xanh
- [x] Luật quyền và dữ liệu mẫu không vỡ — kiểm: `pnpm --filter @silence/core exec vitest run src/permissions src/risk` → 195 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → 0 lỗi
- [x] Docs bảo mật nói đúng hành vi mới — kiểm: `pnpm check:docs` → OK 32 file
- [x] Test lõi xanh — kiểm: `ci-ok` của PR #392 → xanh (lần chạy lại; lần đầu đỏ vì `api/remote.test.ts` chập chờn, không liên quan)

## Phát sinh

- `ash`/`dash -c "…"` không được nhìn xuyên như `sh -c` (`risk/unwrap.ts`, ngoài phạm vi): `busybox ash -c "rm -rf /c"` chỉ hỏi.
- `start/b rm -rf /c` (dính `/b` vào tên): `programName` ra `b` nên không thấy lớp vỏ, chỉ hỏi (bộ tách lệnh).
- Luật allow với lớp vỏ dạng chuỗi (`env -S`, `watch`, `wsl`, `flock -c`, `start`, `Start-Process`) khớp chữ cả dòng, không khớp lệnh bên trong (`permissions/rules.ts`).

## Nhật ký

### 2026-12-22 · phản biện · Opus
- Vòng 1 (agent độc lập): 2 lỗ hổng chặn → tự chạy (`env --u echo …` tiền tố tuỳ chọn dài; tiêu đề `start "echo" …`) + nhiều ca chặn → hỏi; đã sửa, xem Thiết kế.
- Vòng 2: không còn ca nào dưới mức hỏi, không hồi quy; sửa thêm `-ProgressAction`/tham số lạ của `Start-Process` (đọc cả hai cách), mảng `-ArgumentList 'a', 'b'`, tuỳ chọn lạ có thể nhận giá trị (`env -P /bin rm -rf /c`, đọc cả hai cách). Dừng ở 2 vòng; còn lại ghi Phát sinh.

### 2026-12-22 · bước 1–3 · Opus
- Quyết định: ca chặn/hỏi của 10 lớp vỏ nằm trong `policy/corpus.yaml` (oracle của `risk.test.ts`), không viết riêng trong `risk.test.ts`.
- Phát hiện: cmd `start /b rm -rf /c -Wait` bị đọc theo kiểu PowerShell (có `-Wait`) thì `/b` thành chương trình và mất chặn → `peelStartProcess` bỏ qua switch `/x` đứng trước chương trình.
- Phát hiện: `env --chdir` (dạng dài) trước đây không gắn `UNPARSED` như `env -C`; nay gắn qua `chdir`.
