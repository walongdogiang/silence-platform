---
id: T-239
title: Lớp vỏ lệnh (timeout, env, command…) không được nhìn xuyên khi kiểm lệnh
type: fix
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: fix/T-239-wrapper-commands
pr: 366
created: 2026-12-20
updated: 2026-12-20
---

## Ý bạn

- 👤 **Chọn:** làm T-239 rồi T-238 (vá lỗ hổng chặn lệnh trước); tự làm tới merge; lập kế hoạch ở plan mode, phản biện độc lập bằng subagent trước khi làm.
- 🤖 **Cảnh báo:** phản biện độc lập tìm thêm 8 lỗi trong kế hoạch đầu (`xargs` hạ tầng, luật "Luôn cho phép" nằm ở `permissions/rules.ts` chứ không ở `shellMatches` của `classify.ts`, biến môi trường sau `env`, `env -S` dính liền, lớp vỏ trước `bash -c`…) → đã đưa vào thiết kế.
- Nguồn: chat «Làm T-239 rồi T-238» · 2026-12-20

## Mục tiêu

`timeout 5 rm -rf /c`, `env rm -rf /c`, `command rm -rf /c`, `nice -n 10 rm -rf /c` bị chặn cứng như `rm -rf /c`. Luật "Luôn cho phép" `Bash(timeout:*)` không còn cho qua `timeout 5 npm install evil`; luật từ chối `Bash(rm:*)` chặn được `timeout 5 rm x`. Lệnh an toàn qua lớp vỏ (`timeout 60 npm test`) nhận tầng của lệnh bên trong.

## Phạm vi

**Làm:** module `risk/wrappers.ts` (bảng lớp vỏ + hàm bóc), `classifyCommand` dùng nó, kiểm giá trị biến môi trường gán trước lệnh, `permissions/rules.ts::ruleMatches` nhìn xuyên lớp vỏ, corpus + test + docs.
**Không làm:** dấu `=` trong đường dẫn (T-238, việc kế); lớp vỏ ngoài bảng (`watch`, `flock`, `wsl`…).

## Thiết kế

Chi tiết và bảng lớp vỏ: kế hoạch đã duyệt (plan mode, 2026-12-20); bản chép nằm ở `C:\Users\Silence\.claude\plans\t-239-r-i-t-238-khuy-n-wiggly-lightning-of-1d22cf85-a54c-4fd0-a761-eaa5360d4940.md`.

## Kế hoạch

1. [x] Test đỏ: khối corpus mới + test `risk.test.ts` + `permissions.test.ts` — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts src/permissions/permissions.test.ts`
2. [x] `risk/wrappers.ts` + `unwrap.ts::shellWrapperInner`
3. [x] `classify.ts`: dùng `unwrapWrapper`, `checkAssign`, đệ quy vào `bash -c`
4. [x] `permissions/rules.ts`: allow chỉ khớp lệnh trong cùng, deny/ask khớp mọi lớp
5. [x] Docs: `permissions.md`, `risk-catalog.md`

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts src/permissions/permissions.test.ts` → đỏ trước (4 test fail, nhiều dòng corpus sai tầng), xanh sau: 143 pass (4 file gồm `wrappers.test.ts`, `unwrap.test.ts`)
- [x] Chặn cứng (`FS_DELETE_SYSTEM`) `timeout`/`env` (kể cả `-S`)/`command`/`exec`/`nice -n`/`stdbuf`/`winpty`/`xargs`/`sudo -u` + `rm -rf /c`, và `timeout 5 bash -c "rm -rf /c"` — kiểm: corpus → xanh (khối corpus T-239)
- [x] Hỏi: `xargs` (`UNPARSED`), biến chạy code có giá trị lạ (`GIT_PAGER="sh -c x"`, `PATH=C:\evil`), `env`, `command -v`, `timeout /t 5` — kiểm: corpus → xanh
- [x] Tầng thấp giữ / hạ đúng: `timeout 60 npm test`, `env FOO=1 npm test`, `nice -n 5 npm test` → logged; `GIT_PAGER=cat git log` → auto — kiểm: corpus → xanh
- [x] Luật quyền: `Bash(timeout:*)` không cho qua `timeout 5 npm install x`; `Bash(rm:*)` (deny) khớp `timeout 5 rm x`; `shellPattern` của lớp vỏ là null — kiểm: `permissions.test.ts`, `risk.test.ts` → xanh
- [x] Typecheck + toàn bộ test lõi ở máy — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → typecheck sạch; test lõi 749 pass, 20 skip (55 file pass, 8 skip)
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [ ] `ci-ok` xanh trên PR

## Phát sinh

- `xargs -I {} …`: parser coi `{` `}` là dấu tách đoạn nên lệnh bị vỡ (vẫn hỏi, không lọt).
- Lớp vỏ chưa có trong bảng: `watch`, `flock`, `ionice`, `taskset`, `chroot`, `strace`, `busybox`, `wsl`, `start /b`, `Start-Process` (vẫn hỏi như chương trình lạ).
- Biến gán trước lệnh có giá trị chứa dấu `/` giờ được nhận là phép gán (trước đây bị coi là tên chương trình).

## Nhật ký

### 2026-12-20 · verify · Sonnet
- Quyết định: `xargs -I` chỉ bỏ qua token đúng bằng chữ giữ chỗ (hoặc bắt đầu bằng chữ giữ chỗ toàn ký hiệu như `%`), để `-I x` không che `x/../..`.
- Phát hiện: luật "Luôn cho phép" nằm ở `permissions/rules.ts::shellMatches` (khớp tiền tố chữ), không phải `classify.ts::shellMatches` (chỉ để test) → sửa `ruleMatches`.
