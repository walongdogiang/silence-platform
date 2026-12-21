---
id: T-207
title: Dọn chữ cũ còn nhắc Engine Rust
type: chore
status: done
phase: verify
area: [core, studio, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: chore/T-207-rust-engine-leftovers
pr: 384
created: 2026-12-13
updated: 2026-12-22
---

## Ý bạn

- 👤 **Chọn:** làm T-207 bằng /work; kế hoạch đã duyệt ở plan mode (Yes, and use auto mode), gồm cả sửa `docs/security/`.
- Nguồn: chat «/work T-207» · 2026-12-22

## Mục tiêu

Các file T-105 liệt kê chỉ còn tả đúng lõi TS, không còn câu tả Engine Rust (đã xoá ở T-035) như đang chạy. Chỉ sửa chữ và chú thích, không đổi luật, kiểu dữ liệu hay hành vi.

## Phạm vi

**Làm:** `default_policy.yaml` (chú thích `policy_files`, khối "Autonomous mode"), `risk-catalog.md`, `threat-model.md` (dòng Prompt injection → RCE), `backlog.md`, `composer.md` (bảng mode Ask, câu `suggest_mode`, giới hạn ảnh), `App.tsx` (4 chú thích), `packages/protocol/src/index.ts` và bản sao `renderer/types.ts`.
**Không làm:** xoá code chết (khoá `sandbox_covers`/`always_ask`/`never_escalate`, `neverEscalate()`, kiểu `McpServerConfig`/`McpServerView`/`McpListResult`, nhánh `mode_suggestion`, `Capabilities.sandbox`); chữ "Engine" ở `chat.md`, `status.md`, `pr-watch.md`, `layout.md`, `chat-markdown-roadmap.md` và các dòng đo context/ảnh còn lại của `composer.md`.

## Đọc trước

- `docs/security/permissions.md` (spec hiện hành, nguồn để viết lại dòng RCE ở `threat-model.md`).
- `todo/tasks/archive/T-105-permissions-spec.md` → Phát sinh (danh sách gốc).
- `.claude/rules/protocol.md` (bản sao `types.ts` sửa cùng).

## Kế hoạch

1. [x] Policy: đổi chú thích `policy_files` và tiêu đề khối Autonomous — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts`
2. [x] Docs bảo mật: `risk-catalog.md`, `threat-model.md`, `backlog.md` — kiểm: `pnpm check:docs`
3. [x] `composer.md`, `App.tsx`, `protocol/src/index.ts` + `types.ts` — kiểm: typecheck + test Studio

## Tiêu chí xong

- [x] 8 file không còn câu tả Engine Rust như đang chạy — kiểm: `rg -n -i "rust engine|engine rust|crates/|tự chủ|autonomous mode|SessionMode"` trên 8 file → còn lại chỉ các câu nói rõ đã xoá ở T-035 (threat-model:12, backlog:14/17/24, composer:48/73, policy:582, App.tsx:1125) và tên kiểu `SessionMode` của TS
- [x] Policy vẫn nạp, test luật xanh — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → 38 pass
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Studio typecheck + test xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → sạch; `pnpm --filter @silence/studio test` → 661 pass
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 32 file
- [x] Test lõi xanh — kiểm: `ci-ok` của PR → PR #384 ci-ok SUCCESS (commit 5f789b4); commit sau chỉ đổi `todo/`

## Phát sinh

- Code chết còn sót từ Engine Rust: khoá `sandbox_covers`, `always_ask`, `never_escalate` trong policy (+ `policy.ts`, `risk.test.ts`), `Verdict.neverEscalate()` không ai gọi, kiểu `McpServerConfig`/`McpServerView`/`McpListResult` (lõi không có RPC `mcp.*`), nhánh `mode_suggestion` trong `App.tsx`, `Capabilities.sandbox`.
- Chữ "Engine" (Rust) còn trong `chat.md`, `status.md`, `pr-watch.md`, `layout.md`, `chat-markdown-roadmap.md` và dòng đo context/ảnh ở `composer.md` (97–119): cần kiểm lại từng dòng với hành vi hiện tại trước khi sửa.

## Nhật ký

### 2026-12-22 · verify · Sonnet
- Phát hiện: chú thích `taint_codes` trong policy đã được sửa ở T-203, không phải làm.
- Quyết định: dòng RCE của `threat-model.md` viết lại theo `permissions.md` (đã kiểm tầng của từng mã trong `default_policy.yaml`): "xoá ngoài workspace" chỉ là tầng hỏi, không phải chặn.
