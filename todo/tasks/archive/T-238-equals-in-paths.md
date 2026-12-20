---
id: T-238
title: Token có dấu = bị cắt trước khi kiểm đường dẫn
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-238-equals-in-paths
pr: 367
created: 2026-12-20
updated: 2026-12-20
---

## Ý bạn

- 👤 **Chọn:** làm T-239 rồi T-238; tự làm tới merge; kế hoạch đã duyệt ở plan mode, có phản biện độc lập.
- 🤖 **Cảnh báo:** phản biện độc lập chỉ ra cắt ở dấu `=` đầu tiên còn bỏ sót `--define=OUT=C:\x` (nhiều dấu `=`) → xét phần sau **mỗi** dấu `=`.
- Nguồn: chat «Làm T-239 rồi T-238» · 2026-12-20

## Mục tiêu

`type C:\x\a=b`, `Get-Content -Path:C:\x\a=b`, `msbuild /p:OutDir=C:\x`, `gcc --define=OUT=C:\x` hỏi (`FS_OUTSIDE_WS`); `rm -rf C:\Users\me\x=y` bị chặn cứng. Đối số có `=` mà không phải đường dẫn (`--max-old-space-size=4096`, `cat src/a=b.txt`) giữ tầng cũ.

## Phạm vi

**Làm:** vòng đối số của `classifyCommand`: mỗi token cho một danh sách giá trị (cả token, rồi phần sau mỗi dấu `=`), mỗi giá trị đi qua đúng logic cũ; corpus; docs.
**Không làm:** cờ ngắn dính đường dẫn (`curl -oC:\x`); giá trị ngăn bằng dấu phẩy (`--mount a=b,source=C:\x`).

## Kế hoạch

1. [x] Test đỏ: khối corpus mới — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] `classify.ts`: danh sách giá trị cho mỗi token
3. [x] Docs: `permissions.md` (bỏ câu "Còn hở" về T-238, thêm quy tắc)

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → đỏ trước (6 dòng corpus sai tầng, gồm 2 lệnh xoá ngoài workspace chỉ hỏi), xanh sau: 35 pass
- [x] Hỏi (`FS_OUTSIDE_WS`): `type C:\x\a=b`, `Get-Content -Path:C:\x\a=b`, `msbuild /p:OutDir=C:\x a.sln`, `gcc --define=OUT=C:\x a.c`; chặn `rm -rf C:\Users\me\x=y` (`FS_DELETE_SYSTEM`) — kiểm: corpus → xanh
- [x] Không đổi: `cat src/a=b.txt` (auto), `dotnet build --output=/tmp` (ask), `node --max-old-space-size=4096 scripts/check.mjs` (logged) — kiểm: corpus → xanh
- [x] Typecheck + toàn bộ test lõi ở máy — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → typecheck sạch; test lõi 749 pass, 20 skip
- [x] Docs — kiểm: `pnpm check:docs` → OK 32 file
- [ ] `ci-ok` xanh trên PR

## Phát sinh

- Cờ ngắn dính đường dẫn (`curl -oC:\Windows\x`, `gcc -oC:\x`) bị coi là đường dẫn tương đối trong workspace.
- Giá trị ngăn bằng dấu phẩy (`--mount type=bind,source=C:\x,target=/y`): chỉ phần sau `=` được xét.

## Nhật ký

### 2026-12-20 · verify · Sonnet
- Quyết định: token bắt đầu bằng `-` mà không có `=` vẫn được kiểm cả token như trước (`-i.ssh/id_rsa`); chỉ token `-opt=…` bỏ cả-token.
