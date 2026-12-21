---
id: T-249
title: Xoá code chết còn sót từ Engine Rust
type: chore
status: done
phase: verify
area: [core, studio, docs]
size: M
model: sonnet
model-build: sonnet
depends: []
branch: chore/T-249-engine-dead-code
pr: 387
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Chọn:** làm T-250 trước, rồi T-249, bằng /work; kế hoạch đã duyệt ở plan mode (Yes, and use auto mode), gồm cả sửa `docs/security/risk-catalog.md`.
- Nguồn: chat «/work T-250 trước, rồi T-249» · 2026-12-22

## Mục tiêu

Không còn khoá policy, kiểu protocol, field adapter và thẻ UI mà chỉ Engine Rust dùng; hành vi của app không đổi.

## Phạm vi

**Làm:** `sandbox_covers`/`always_ask`/`never_escalate` + `Verdict.neverEscalate()`; `McpServerConfig`/`McpServerView`/`McpListResult`; event `mode_suggestion` và thẻ gợi ý đổi mode dưới câu trả lời; `Capabilities.sandbox`, `StartOptions.sandbox`, `SandboxRequest`; docs đi kèm.
**Không làm:** nhánh renderer khác chỉ Engine dùng (T-251).

## Kế hoạch

1. [x] Policy: yaml + `risk/policy.ts` + `classify.ts` + `risk.test.ts` + `risk-catalog.md`
2. [x] Protocol: kiểu MCP + `mode_suggestion`
3. [x] Renderer: nhánh `mode_suggestion` (`App.tsx`), `ChatPane`, `models.ts`, `types.ts`, `i18n.ts`, `styles.css`; `loadThreads` bỏ dòng `mode_suggest` cũ (test đỏ → xanh)
4. [x] `Capabilities.sandbox` + `StartOptions.sandbox` + `SandboxRequest`: `backends/types.ts`, 3 adapter, `docs/adapters/protocol.md`
5. [x] `chat.md` bỏ mô tả thẻ đã gỡ

## Tiêu chí xong

- [x] Không còn tên đã xoá — kiểm: `git grep -n -E "sandbox_covers|always_ask|never_escalate|neverEscalate|McpServerConfig|McpServerView|McpListResult|mode_suggest|onSwitchAndRun|SandboxRequest" -- packages apps docs .claude` → chỉ còn bộ lọc lịch sử cũ ở `ChatHistoryPanel` (+ test, + một dòng ghi chú ở `chat.md`)
- [x] Lịch sử cũ có dòng `mode_suggest` vẫn mở được, không hiện thẻ — kiểm: `ChatHistoryPanel.test.ts` → đỏ trước ("mode_suggest" còn trong `lines`), xanh sau (17 pass)
- [x] Lõi typecheck — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Toàn bộ test lõi xanh ở máy một lần — kiểm: `pnpm --filter @silence/core test` → 758 pass, 20 skip
- [x] Studio typecheck + vitest — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test` → tsc sạch; 662 pass
- [x] `pnpm check:docs` và `pnpm check:rules` xanh → OK 32 file; OK 6 rule
- [x] `ci-ok` xanh trên PR — kiểm: `gh pr checks 387` → ci-ok pass (core + tsc + vitest 3m39s, e2e 4m43s, docs-check); commit sau chỉ đổi `todo/`

## Phát sinh

- Test `risk.test.ts` "merge and hook bypass are never remembered or escalated" đổi thành kiểm `GIT_PUSH_DEFAULT` / `GIT_NO_VERIFY` là tầng `block` (trước đó kiểm qua `never_escalate`, danh sách bị xoá).

## Nhật ký

### 2026-12-22 · verify · Sonnet
- Quyết định: không tăng `PROTOCOL_VERSION` (lõi chưa từng gửi/nhận các kiểu đã xoá); thẻ gợi ý gỡ hẳn cùng event vì không còn nguồn nào nuôi nó.
