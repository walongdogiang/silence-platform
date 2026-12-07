---
id: T-138
title: Bỏ RPC `session.set_model` và cờ `restore_files` của `session.rewind` (gồm T-120)
type: chore
status: done
phase: verify
area: [core, studio]
size: S
model: sonnet
depends: []
branch: chore/T-138-T-120-remove-old-rpcs
pr: 214
created: 2026-12-07
updated: 2026-12-07
---

## Mục tiêu

Hai đường cũ không còn ai gọi: `session.set_model` (Studio gửi `model`/`effort` theo từng lượt từ T-132) và cờ `restore_files` của `session.rewind` (Studio dùng `code`/`conversation`/`files` từ T-103.14). Bỏ ở lõi, protocol và `coreRoute.ts` cho gọn. T-120 làm chung trong PR này.

## Phạm vi

**Làm:** bỏ đăng ký RPC + `SessionManager.setModel`; bỏ `restore_files`, `files_restored`, `not_restored` ở `rewind`, kiểu protocol, test, docs.
**Không làm:** `Backend.setModel` của adapter (vẫn dùng trong `applyPick`); giao diện rewind của Studio (T-121).

## Kế hoạch

1. [x] Rà người gọi (renderer, lõi, scripts, live test) — kiểm: `rg "set_model|restore_files"`
2. [x] Sửa protocol, `core.ts`, `manager.ts`, `coreRoute.ts` và test
3. [x] Cập nhật docs (`claude-sdk.md`, `chat.md`) — kiểm: `npm run check:docs`

## Tiêu chí xong

- [x] Không còn chỗ nào gọi hai thứ này ngoài test "đã bỏ" — kiểm: `rg "session.set_model|restore_files"` chỉ còn docs lịch sử, test, ghi chú
- [x] typecheck lõi + Studio sạch — kiểm: `npm run typecheck --workspace @silence/core`, `npx tsc --noEmit -p apps/studio` → không lỗi
- [x] test lõi + Studio xanh — kiểm: `npm test --workspace @silence/core`, `npm test --workspace @silence/studio` → xem PR
- [x] docs hợp lệ — kiểm: `npm run check:docs` → OK

## Nhật ký

### 2026-12-07 · tự rà kế hoạch (Sonnet)
- Vòng 1: `rg` cho thấy chỉ có `coreRoute.ts`, `core.ts`, `manager.ts`, protocol, test và 3 file docs; renderer không gọi `session.set_model` (`setModel` ở App.tsx/Composer là state React, không phải RPC). `scripts/` và `.claude/` sạch.
- Vòng 2: `Backend.setModel` phải giữ (`applyPick` dùng). Chỉ bỏ `SessionManager.setModel`.
- Vòng 3: gọi `session.set_model` từ bản Studio cũ → `routeRpc` trả `{to:"error", message:"… is not available"}`, không sập; lõi cũng trả method-not-found. `restore_files` còn gửi → lõi bỏ qua tham số lạ (`obj(params)` chỉ đọc khóa biết), rewind chỉ cắt hội thoại, không trả file. Chấp nhận: Studio và lõi đóng gói chung nên không lệch bản.
- Vòng 4: dữ liệu đã lưu không chứa hai thứ này (`chat.jsonl` ghi `rewind` với `code`/`conversation`, không có `restore_files`). Không thấy gì mới.
- Quyết định: test rewind cũ dùng `restore_files` đổi sang `code: true`; live test đổi sang `restored`/`skipped`.
- Đã gửi `contract_changed` cho `packages/protocol/src/index.ts` (T-121 làm rewind UI ở Studio, không dùng các trường đã bỏ).
