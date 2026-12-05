---
id: T-113
title: Codex nộp plan bằng công cụ submit_plan (dynamicTools)
type: feature
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: feat/T-113-codex-submit-plan
pr:
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 🤖 **Đề xuất:** Codex có `dynamicTools`: cho Codex một công cụ `submit_plan` thay cho "câu trả lời cuối của lượt Plan là plan" (Phát sinh của [T-103.9](T-103-multi-ai/T-103.9-core-mode-enforcement.md)).
- 👤 **Chọn:** chạy song song cùng T-103.5, T-109 (chat điều phối) · 2026-12-05

## Mục tiêu

Ở chế độ Plan, Codex nộp plan bằng công cụ `submit_plan` như Claude (`ExitPlanMode`), nên lõi biết chắc đâu là plan: câu trả lời thường của Codex ở Plan (vd trả lời một câu hỏi) không còn bị coi là plan.

## Phạm vi

**Làm:** adapter Codex khai và xử lý `submit_plan`; nhắc Codex khi lượt chạy ở Plan; `planTool` của Codex; test; docs adapter.
**Không làm:** agy (ACP không có công cụ do client khai); đổi `manager.ts` (T-103.5 đang sửa); đổi UI (Studio đã hiện `submit_plan` là "Writing plan" và banner Duyệt plan từ sự kiện `plan`).

## Đọc trước

- `packages/core/src/backends/codex/index.ts` → `open` (`dynamicTools` ở `thread/start`), `onRequest` → `item/tool/call` → `runCoreTool`, `send` (`turn/start`), `CODEX_CAPABILITIES.planTool`.
- `packages/core/src/backends/codex/toolMap.ts` → `coreToolCall`.
- `packages/core/src/sessions/manager.ts` → `decideInner` nhánh `submit_plan` (~dòng 1384: ở Plan phát `plan` rồi trả `deny` với `PLAN_SUBMITTED_REASON`); `toClient` case `turn.end` (~1838: lấy câu trả lời cuối làm plan khi `!planTool`).
- `packages/core/src/backends/claude/toolMap.ts:67` (`ExitPlanMode` → `submit_plan { markdown }`), `risk/classify.ts` (`submit_plan` → `auto`).
- Schema Codex 0.173.0: `codex app-server generate-json-schema --out <dir>` → `ThreadStartParams.DynamicToolSpec`, `ThreadResumeParams` (không có `dynamicTools`).

## Bối cảnh

- [ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md) → Đã kiểm: `dynamicTools` cần `experimentalApi`, Codex gọi `item/tool/call`.
- [docs/adapters/codex-app-server.md](../../docs/adapters/codex-app-server.md).
- Codex hiện không biết mình đang ở Plan: lõi chỉ từ chối việc ghi (`PLAN_MODE_REASON`). `turn/start` của 0.173.0 không có `collaborationMode` (chỉ có trong `definitions`, không dùng được).

## Thiết kế

- **a) Adapter Codex tự khai `submit_plan` (khuyến nghị).** Giống Claude: công cụ nộp plan thuộc CLI/adapter, lõi chỉ thấy `ToolCall { kind: "plan", name: "submit_plan", args: { markdown } }` và xử lý bằng nhánh sẵn có. Không đụng `manager.ts`.
- b) Lõi đưa `submit_plan` thành `CoreTool` cho mọi CLI. Bỏ: Claude đã có `ExitPlanMode` (trùng công cụ), phải sửa `startHandle` trong `manager.ts` mà T-103.5 đang sửa.

**Đã chốt: a.** Chi tiết:
- `thread/start` luôn khai `submit_plan` (tham số `markdown` bắt buộc) cùng `coreTools`; `initialize` luôn bật `experimentalApi`.
- `item/tool/call` với `tool: "submit_plan"` → `ToolCall` kind `plan` → `hooks.decide` → phát `tool.start`/`tool.end` (Studio hiện dòng "Writing plan") → trả Codex: allow → "plan submitted"; deny → lý do (ở Plan đó là `PLAN_SUBMITTED_REASON`: "dừng lượt, chờ user duyệt").
- Lượt gửi ở Plan: thêm một mục chữ ngắn đứng trước tin của user trong `input` của `turn/start`: Plan chỉ đọc, xong plan thì gọi `submit_plan` rồi dừng. Chữ này chỉ tới Codex, không vào `chat.jsonl` (lõi ghi tin user riêng).
- `planTool: true` cho Codex → lõi thôi lấy câu trả lời cuối làm plan.
- **Rủi ro:** `thread/resume` không nhận `dynamicTools`. Nếu Codex không nhớ công cụ khai lúc `thread/start` khi resume, chat Codex mở lại sẽ không có `submit_plan` (và cũng mất `delegate`). Kiểm bằng probe thật ở bước 4; không nhớ → giữ `planTool: false` (lõi vẫn lấy câu trả lời cuối khi Codex không gọi công cụ) và ghi Phát sinh.

## Kế hoạch

1. [x] **Ánh xạ:** `toolMap.ts` → `coreToolCall` (hoặc hàm mới `planCall`) cho `tool === "submit_plan"` trả kind `plan`, `args: { markdown }`. Kiểm: `toolMap.test.ts` thêm case.
2. [x] **Khai + xử lý:** `index.ts` → hằng `SUBMIT_PLAN_TOOL` (spec JSON Schema), `open` luôn gửi nó trong `dynamicTools` và `experimentalApi: true`; `onRequest` `item/tool/call` rẽ nhánh `submit_plan` (decide, `tool.start`/`tool.end`, trả lời); `ready.tools` có `submit_plan`. Kiểm: `codex.test.ts` (fake app-server) — `thread/start` có `submit_plan`; gọi `submit_plan` → `decide` nhận kind `plan` + `markdown`; deny → Codex nhận lý do.
3. [x] **Nhắc ở Plan:** `send` thêm mục chữ hướng dẫn khi `this.mode === "plan"` (hằng `PLAN_TURN_NOTE` export). Kiểm: `codex.test.ts` — `turn/start` ở Plan có note, ở Agent không có; sau `setMode("plan")` có.
4. [x] **Probe resume thật:** chạy tay một lần (Codex thật, tốn ít quota): `thread/start` có `submit_plan` → tắt tiến trình → `thread/resume` ở tiến trình mới → lượt Plan → Codex có gọi `submit_plan` không. Ghi kết quả vào Nhật ký; quyết `planTool` theo Thiết kế. Thêm case vào `codex.live.test.ts` (chỉ chạy tay).
5. [x] **planTool + docs:** `CODEX_CAPABILITIES.planTool` theo bước 4; `docs/adapters/codex-app-server.md` (bảng ánh xạ + mục Plan); `docs/codemap.md` nếu có dòng liên quan. Kiểm: `npm run check:docs`.
6. [x] **Kiểm lõi:** `npm run typecheck --workspace @silence/core`, `npm test --workspace @silence/core`.

## Tiêu chí xong

- [x] Codex nhận `submit_plan` trong `dynamicTools` ở `thread/start` — kiểm: `npx vitest run --root packages/core src/backends/codex` → 35 pass
- [x] Codex gọi `submit_plan` → lõi nhận `ToolCall` kind `plan`, `markdown` đúng; Codex nhận lý do khi bị từ chối — kiểm: `codex.test.ts` (CodexBackend submit_plan) → pass
- [x] Lượt ở Plan có câu nhắc gọi `submit_plan`, lượt ở Agent/Ask không — kiểm: `codex.test.ts` → pass
- [x] Resume giữ hay mất `submit_plan` đã kiểm bằng Codex thật, `planTool` đặt theo kết quả — kiểm: `SILENCE_LIVE_CODEX=1 npx vitest run codex.live -t T-113` → pass, Codex giữ công cụ qua resume, `planTool: true`
- [x] typecheck + test lõi xanh, docs hợp lệ — kiểm: `npx tsc -p packages/core/tsconfig.json --noEmit` → 0 lỗi; `npx vitest run --root packages/core --testTimeout 60000` → 347 pass, 1 quá giờ (`rewind.test.ts` › hand edit) chạy riêng → pass; `npm run check:docs` → OK. Giới hạn 5 s mặc định đỏ vì máy chạy 4 bộ test cùng lúc (T-119)
- [ ] (user) Studio: chat Codex ở Plan, nhờ lập plan → banner "Duyệt plan" hiện với plan Codex nộp; hỏi một câu thường ở Plan → không hiện banner

## Phát sinh

- Codex history backfill (T-123): tin user của lượt Plan trong lịch sử Codex có thêm `PLAN_TURN_NOTE` đứng trước; khi đọc lại lịch sử thì bỏ mục đó.

## Nhật ký

### 2026-12-05 · design + plan · Opus
- Quyết định: phương án a (adapter tự khai), không đụng `manager.ts` vì T-103.5 đang sửa `startTurn`.
- Phát hiện: `ThreadResumeParams` (0.173.0) không có `dynamicTools` → bước 4 probe.
- Bước kế: cổng duyệt.

### 2026-12-05 16:10 · bước 1–5 · Opus
- Probe thật (Codex 0.173.0, ~1 phút): lượt Plan gọi `submit_plan` một lần với plan Markdown; sau `close` và `thread/resume` ở tiến trình mới, lượt Plan kế vẫn gọi `submit_plan` → Codex giữ `dynamicTools` qua resume → `planTool: true`.
- Phát hiện: lần chạy test lõi đầu đỏ 41 test git/terminal/worktree vì 4 bộ test chạy cùng lúc (ghi chú T-119); chạy lại khi máy rảnh.

### 2026-12-05 16:45 · bước 6 · Opus
- Test lõi: với giới hạn 5 s, máy tải nặng → 25–41 test git/worktree quá giờ; với 60 s → 347/348 xanh, test còn lại xanh khi chạy riêng. CI sẽ chạy lại trên máy sạch.
