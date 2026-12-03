---
id: T-033
title: 2.1d Bật lõi mặc định, bỏ công tắc SILENCE_CORE, dùng thử
type: chore
status: done
phase: verify
area: [core, studio]
size: S
model: sonnet
model-build: sonnet
depends: [T-031, T-032, T-038, T-074]
branch: feat/T-033-core-default-on
pr: 147
created: 2026-11-26
updated: 2026-12-03
---

## Mục tiêu

Studio dùng lõi TS mặc định; đường Engine chỉ còn để so sánh trong thời gian dùng thử.

## Phạm vi

**Làm:** đổi mặc định ở `core.ts`, sửa chữ user thấy còn bảo "mở Studio với SILENCE_CORE=1", sửa docs. **Không làm:** xoá `toEngineMode`, nhánh `coreOn=false` của `routeRpc`, Engine (T-034, T-035).

## Đọc trước

- `apps/studio/src/main/core.ts` (`coreEnabled`), `main/index.ts` (`connectCore`, `routedRpc`: `coreOn` = lõi đang chạy, không phải biến môi trường)
- `apps/studio/src/main/coreRoute.ts` (`routeRpc`, `toEngineMode`)
- [lộ trình](../../docs/adapters/migration.md) → Giai đoạn 1, "Xong khi"

## Bối cảnh

Một phần của 2.1; việc gốc T-006 cỡ L đã tách. `coreOn` trong main và renderer đã là "lõi đang chạy" (`core !== null`, `core.status`), nên đổi mặc định chỉ cần đổi `coreEnabled`. Engine vẫn phải chạy song song (evals, providers, chat cũ của Engine) tới T-034/T-035.

## Thiết kế

Cổng cũ của việc là "user dùng Studio 2 tuần" `(user, chặn)`, khiến T-033 (và T-103, T-034) chờ 2 tuần dù code chỉ vài dòng.

Phương án chọn (chờ duyệt ở cổng): **bật mặc định ngay, giữ đường lui, dời cổng 2 tuần sang T-034.**
- Lõi chạy khi không đặt biến; `SILENCE_CORE=0` tắt lõi (đường lui trong lúc dùng thử, chỉ Engine như trước).
- Chữ "mở Studio với SILENCE_CORE=1" → báo lõi không chạy (lõi lỗi khi khởi động / tắt bằng `SILENCE_CORE=0`), xem Output.
- Cổng dùng thử 2 tuần chuyển thành tiêu chí `(user, chặn)` của T-034 (xoá UI Engine), vì xoá đường lui mới là bước không quay lại được.

Bỏ: (b) bỏ hẳn công tắc, không đường lui → lõi hỏng thì phải revert code; (c) giữ cổng 2 tuần trong T-033 → T-103 chờ 2 tuần.

## Kế hoạch

1. [x] `core.ts::coreEnabled`: bật trừ khi `SILENCE_CORE=0`; sửa comment đầu file. Test `core.test.ts`: `{}` → bật, `"0"` → tắt, `"1"` → bật.
2. [x] Chữ user thấy (EN + VI trong `renderer/i18n.ts`: `permmenu.needsCore`, `perms.mode.coreOff`, `perms.rules.coreOff`, `metrics.coreOff`, `profile.coreOff`), lỗi ở `coreRoute.ts` (lesson) và `main/index.ts` (`silence-core`): bỏ "SILENCE_CORE=1", nói lõi không chạy, xem Output (`SILENCE_CORE=0` đang tắt nó). Sửa test `coreRoute.test.ts`, `PermissionsSection.test.tsx`, `ProfileSection.test.tsx`.
3. [x] Docs: `docs/codemap.md`, `docs/adapters/migration.md` (dòng 2.1d, mô tả 1.5c), `docs/frontend/layout.md`, `docs/frontend/chat.md`, `docs/security/permissions.md` (câu "SILENCE_CORE=1" → lõi mặc định).
4. [x] `todo/tasks/T-034-remove-engine-ui.md`: thêm tiêu chí `(user, chặn)` dùng thử 2 tuần + so số liệu, dọn `SILENCE_CORE=0` cùng `toEngineMode`.
5. [x] Đóng việc trong PR (README, DONE, archive).

## Tiêu chí xong

- [x] Lõi bật khi không đặt biến, `SILENCE_CORE=0` tắt — kiểm: `core.test.ts` trong `npm test --workspace @silence/studio` → 2 pass
- [x] Không còn chữ bảo user đặt `SILENCE_CORE=1` — kiểm: `grep -rn "SILENCE_CORE=1" apps packages docs` → rỗng
- [x] Studio tsc + vitest xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npm test --workspace @silence/studio` → 65 file, 440 pass
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 28 file
- [x] T-034 có tiêu chí dùng thử 2 tuần `(user, chặn)` — kiểm: mục **Cổng (dời từ T-033)** trong file T-034
- [ ] (user) `npm run studio` không đặt biến: Settings → Quyền chọn được Bypass, trang Số liệu có dữ liệu

## Nhật ký

### 2026-12-03 · design → plan · Opus
- Quyết định (chờ cổng): bật mặc định + đường lui `SILENCE_CORE=0`, dời cổng 2 tuần sang T-034
- Bước kế: user duyệt cổng → bước 1

### 2026-12-03 · build → verify · Opus
- Quyết định: user duyệt phương án a
- Chữ user thấy giờ nói "lõi không chạy, xem Output; SILENCE_CORE=0 tắt lõi"; test kiểm chuỗi `SILENCE_CORE=0` (chung EN/VI)
