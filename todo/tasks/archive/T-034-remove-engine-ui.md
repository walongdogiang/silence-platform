---
id: T-034
title: 2.1e Xoá UI chỉ phục vụ Engine cũ
type: chore
status: done
phase: verify
area: [studio, protocol]
size: M
model: opus
depends: [T-033]
branch: chore/T-034-remove-engine-ui
pr: 159
created: 2026-11-26
updated: 2026-12-04
---

## Mục tiêu

Bỏ phần UI và kiểu protocol chỉ phục vụ Engine: Evals, Auto, nguồn model và API key, sandbox, Ports, browser của agent.

## Phạm vi

Theo [bảng kiểm kê T-006](T-006-remove-rust-engine.md#thiết-kế).

**Làm:**
- Bỏ UI + lệnh: Evals (`eval.*`), Auto (`auto.set_config`), nguồn model và API key (`providers.*`), sandbox (`sandbox.*`), quyền/mạng kiểu cũ (`permissions.list/revoke`, `network.*`), tiến trình nền (`proc.*`), tổng chi phí (`cost.summary` → dùng `metrics.summary`), nút hoàn tác từng file trong thẻ diff (`diff.apply` hoàn tác, `diff.reject`).
- Bộ chọn model: lõi trả danh sách từ `supportedModels()` của SDK; bỏ trang Models và `models.list` của Engine.
- Dọn `NOOP_ON_CORE`, `toEngineMode`, đường lui `SILENCE_CORE=0` (`coreEnabled` trong `main/core.ts`) và các nhánh `coreOn=false` chỉ phục vụ nó (T-033 giữ lại cho dùng thử).
- Sửa `packages/protocol`, spec `docs/frontend/` + rule `.claude/rules/frontend-*.md`.

**Không làm:** xoá `crates/` (T-035).

**Cổng 2 tuần dùng thử: bỏ** (user chốt 2026-12-04: dọn Rust càng sớm càng tốt khi không ảnh hưởng mục đích và kế hoạch; mất đường lui `SILENCE_CORE=0` là chấp nhận được).

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.

## Thiết kế

- Lõi có `models.list` (`packages/core/src/models/catalog.ts`): danh sách `supportedModels()` của một phiên Claude đang chạy (nhớ lại sau lần hỏi đầu), chưa có phiên thì Opus / Sonnet / Haiku / Fable. Kết quả giữ dạng `ModelInfo` của Studio; alias giữ id cũ `claude-opus@cli` để lựa chọn đã lưu không mất, main đổi về alias (`toCoreModel`).
- Main (`coreRoute.ts`) chỉ còn ba đường: trả lời tại chỗ (`core.status`), tới lõi (danh sách `PASS` + `session.create`/`set_model` lọc tham số + đổi tên `chat.title`, `engine.data_dir`), hoặc lỗi `"<method> is not available"`. Không còn TCP tới Engine, spawn Engine, lưu key, `SILENCE_CORE`.
- Renderer: gỡ trang Evals, Auto (preset, trần chi phí, pool), nguồn model + API key, Settings → Model và Settings → Công cụ (MCP của Engine; Claude tự đọc `claude mcp`), sandbox / host mạng / quyền đã nhớ, tab Ports, nút Hoàn tác từng file của thẻ diff, công tắc bật/tắt model (Fable hết bị ẩn). Dòng đầu menu model đổi tên "Auto" → "Mặc định" (giá trị vẫn `auto`, không gửi model).
- Duyệt plan: Claude tự thoát plan mode khi nộp plan, nên nút **Duyệt** chuyển Agent và gửi tin "Duyệt plan — implement." (không còn `session.approve_plan`).
- Restore checkpoint: lõi không trả được file thì ghi tên file vào Output, UI không tự ghi file (không còn `diff.apply`).
- Giữ: chi phí theo chat (`autoConfig.ts` chỉ còn phần spend), Effort, Browser tab.
- Để T-035 (đổi cùng phía Rust): kiểu Engine-only trong `packages/protocol`, `prestudio: build:engine`, chuỗi i18n + CSS không còn dùng.

## Kế hoạch

1. Lõi: `models.list` + test.
2. Main: viết lại `coreRoute.ts`, bỏ Engine khỏi `main/index.ts`, `core.ts`, xoá `credentials.ts`.
3. Renderer: xoá component/helper Engine-only, sửa `App.tsx`, `Composer.tsx`, Settings, SidePanel, types.
4. Docs + rule: `composer.md`, `layout.md`, `chat.md`, `status.md`, xoá `evals.md`, codemap, README, rule frontend.
5. Kiểm: tsc, vitest Studio + lõi, check:docs, check:rules, đối chiếu method renderer với router.

## Tiêu chí xong

- [x] Studio tsc + vitest xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npm test --workspace @silence/studio` → 57 file, 371 pass
- [x] Lõi tsc + vitest xanh — kiểm: `npx tsc --noEmit -p packages/core` → 0 lỗi; `npx vitest run` trong `packages/core` → 25 file, 281 pass, 6 skip
- [x] Không còn lệnh gọi tới method đã gỡ — kiểm: script đối chiếu 38 method `rpc("…")` của renderer với `PASS` + nhánh riêng trong `coreRoute.ts` → 0 method lạc
- [x] Docs + rule hợp lệ — kiểm: `npm run check:docs` → OK 29 file; `npm run check:rules` → OK 6 rule
- [ ] (user) `npm run studio`: app mở, chat chạy, menu model hiện các model Claude (có Fable), Settings không còn Model / Công cụ

## Nhật ký

- 2026-12-04: bỏ cổng 2 tuần (user chốt). Làm trong worktree `T-034`.
