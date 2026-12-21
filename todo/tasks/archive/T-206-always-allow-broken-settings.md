---
id: T-206
title: "Luôn cho phép" khi settings.local.json hỏng chạy một lần và báo lỗi file
type: fix
status: done
phase: verify
area: [core, studio, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-206-always-allow-broken-settings
pr: 381
created: 2026-12-13
updated: 2026-12-21
---

## Mục tiêu

User bấm "Luôn cho phép" mà `.claude/settings.local.json` đang hỏng thì lệnh vẫn chạy **một lần**, file hỏng không bị ghi đè, và chat hiện một dòng nói luật chưa lưu được vì sao. Hiện lõi ném lỗi nên lệnh bị từ chối như lỗi harness (từ T-105).

## Phạm vi

**Làm:** bắt lỗi ở chỗ lưu luật (`manager.ts::askUser`); báo bằng `trace` `rule_save_failed` (không gửi nội dung file); Studio vẽ dòng hệ thống; cập nhật docs.
**Không làm:** ẩn nút khi file hỏng từ trước; tự sửa/ghi đè file hỏng; lời duyệt lệnh kiểm chứng (`verifyApprovals`).

## Đọc trước

- `packages/core/src/sessions/manager.ts::askUser` (~2561): gọi `addClaudeRule` không bắt lỗi.
- `packages/core/src/permissions/rules.ts::addClaudeRule`: từ chối ghi đè file không phải JSON.
- Studio: `App.tsx` nhánh `trace` `snapshot_failed` (mẫu dòng hệ thống); `i18n.ts` bảng `en`.
- `docs/security/permissions.md` ~dòng 135; `docs/frontend/chat.md` ~dòng 128.

## Tái hiện

1. Ghi `{ "permissions": { "allow": [ ` vào `<ws>/.claude/settings.local.json`.
2. Lệnh vàng (`npm install lodash`) → thẻ → "Luôn cho phép".
3. Mong đợi: lệnh chạy một lần + báo lỗi file. Thực tế: lệnh bị từ chối (`harness error`).

## Thiết kế

**Đã chốt:** bắt lỗi tại `askUser`, hạ `allow_always` về `allow_once` (`deny_always` vẫn deny), phát `trace` `rule_save_failed` `{ behavior, rule, file, reason, code? }` + audit `rule.add_failed`. Lý do `invalid_json` | `write_failed` (+ mã fs); **không** gửi `e.message` vì lỗi JSON của Node trích một đoạn file (có thể chứa khoá API trong `env`).
**Đã thử, bỏ:** sự kiện `error` (Studio coi là hết lượt); ẩn nút khi file hỏng (file vẫn hỏng được giữa lúc hiện thẻ và lúc bấm).

## Kế hoạch

1. [x] Test tái hiện đỏ — `permissions/permissions.test.ts` (`setup` gom `events`): allow_always và deny_always trên file hỏng; file giữ nguyên byte; `rule_save_failed` không chứa nội dung file.
2. [x] Sửa lõi — `manager.ts::askUser` try/catch quanh `addClaudeRule`; test xanh; `pnpm --filter @silence/core typecheck`.
3. [x] Studio — `App.tsx` nhánh `rule_save_failed` + chữ `en` trong `i18n.ts`; tsc + vitest Studio.
4. [x] Docs — `docs/security/permissions.md`, `docs/frontend/chat.md`, `docs/codemap.md`; `pnpm check:docs`.
5. [ ] PR, CI xanh, đóng việc trong PR, squash merge.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước sửa (`harness error: Unexpected end of JSON input`), xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/permissions/permissions.test.ts` → 31 pass
- [x] "Luôn cho phép" trên file hỏng → lệnh chạy một lần, file không đổi, có `rule_save_failed` không chứa nội dung file — kiểm: test trên → pass (khoá `sk-secret-123` không lọt vào sự kiện)
- [x] "Luôn từ chối" trên file hỏng → từ chối một lần, file không đổi — kiểm: test trên → pass
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → exit 0
- [x] Studio typecheck + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test` → tsc exit 0; 661 pass
- [x] Docs xanh — kiểm: `pnpm check:docs` → OK 32 file
- [x] Test lõi toàn bộ xanh — kiểm: `ci-ok` của PR → `ci-ok` xanh trên PR #381 (commit d14fbe1: changes, docs-check, studio, studio-e2e, ci-ok đều SUCCESS)
- [x] (user) Trên Studio thật: làm hỏng `.claude/settings.local.json`, bấm "Always allow" một lệnh vàng → lệnh chạy, chat hiện dòng báo file hỏng → user nhờ agent kiểm; chạy bằng Playwright (app thật, AI giả): `e2e/rule-save-failed.spec.ts` pass; dòng báo nằm trong "Worked for" → "Tool details" (gập hai lớp), xem Phát sinh

## Phát sinh

- Dòng báo `rule_save_failed` là dòng hệ thống nên nằm gập hai lớp ("Worked for…" → "Tool details"), user không thấy nếu không bấm mở; `snapshot.failed` và `history.repaired` bị y như vậy. Cần quyết định sản phẩm: hiện thông báo không gập dưới lượt như `BlockedFileCard` (T-218) cho các dòng hệ thống mà user cần đọc. Đề xuất thêm vào Later.
- Repo có `.claude/settings.local.json` không đọc được thì Studio hỏi hộp "The repo config changed" (cổng cấu hình repo) trước thẻ quyền: đúng hành vi cũ, nhưng user sẽ gặp khi tự thử.

## Nhật ký

### 2026-12-21 · duyệt kế hoạch · Sonnet
- Quyết định: kế hoạch đã duyệt ở cổng (plan mode); sửa `docs/security/permissions.md` dòng ~135 nằm trong phạm vi đã duyệt.
- Đã chạy thêm: `splitGroundwork.test.ts`, `delegate.test.ts`, `verify.test.ts` (có `allow_always`) → 34 pass.

### 2026-12-21 · verify · Sonnet
- Phát hiện: chạy Playwright thật mới thấy dòng báo bị gập hai lớp và hộp "The repo config changed" hiện trước thẻ quyền (spec phải bấm Allow hộp đó).
- Đã thử, bỏ: `pnpm --filter @silence/studio test:e2e -- <file>` vẫn chạy cả bộ (5,5 phút, 45 pass); chạy một spec: `pnpm exec playwright test --project=fake <file>` trong `apps/studio`.
- Bước kế: đẩy commit đóng việc, chờ `ci-ok`, merge.
