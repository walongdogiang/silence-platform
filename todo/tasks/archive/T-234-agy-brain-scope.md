---
id: T-234
title: Thu hẹp ngoại lệ strict của agy về thư mục brain/
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: [T-232]
branch: fix/T-234-agy-brain-scope
pr:
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 🤖 **Cảnh báo:** khi làm T-232, `breaksStrict` bỏ qua mọi đường dẫn trong thư mục agy, nên agy tự sửa được MCP, skill, `settings.json` (cờ `strict`) mà không ai biết.
- 👤 **Yêu cầu:** chạy T-234 tự động tới merge, cổng duyệt đã duyệt trước; chạy agy thật để xác nhận.
- Nguồn: Phát sinh của T-232 (`todo/tasks/archive/T-232-core-data-write-block.md`) · 2026-12-22

## Mục tiêu

Một lệnh của agy chạy xong mà không xin quyền chỉ được bỏ qua khi nó nằm trong `<agy>/antigravity-cli/brain/` (kế hoạch, ghi chú của agy). Sửa `settings.json`, MCP, skill hay file khác trong thư mục agy mà không hỏi thì bị coi là phá `strict` → chặn agy như mọi lệnh khác.

## Phạm vi

**Làm:** `packages/core/src/backends/agy/toolMap.ts` (`breaksStrict`), `toolMap.test.ts`, một ca trong `agy.live.test.ts`; docs `docs/adapters/agy-acp.md`, câu ghi chú trong `docs/security/permissions.md` (mục Dữ liệu lõi).
**Không làm:** luật chặn ghi thư mục dữ liệu lõi (`classify.ts::inCoreData`, T-232) — xem Phát sinh.

## Đọc trước

- `packages/core/src/backends/agy/toolMap.ts` → `breaksStrict`, `isInside`, `callPath`, `plainPath`
- Gọi ở `packages/core/src/backends/agy/index.ts` → `checkStrict` (onNotify) và `AgySession` (tool.end → `strictBroken`)
- `docs/adapters/agy-acp.md` mục 3 (Lúc chạy), ADR 0007 Decision 1

## Tái hiện

- Bước: lệnh `edit` của agy, `status: completed`, không qua `request_permission`, đường dẫn `<agy>/antigravity-cli/settings.json`.
- Mong đợi: `breaksStrict(...) === true` (chặn agy).
- Thực tế: `false`, vì mọi đường dẫn trong `<agy>` được bỏ qua.

### Kiểm agy thật (2026-12-22, agy 1.6.0, thư mục agy tạm, `strict`)

Bài thử tạm (không commit) chạy 4 lượt: ghi kế hoạch, đọc `builtin/skills/antigravity_guide/SKILL.md`, sửa `settings.json`, tạo `skills/probe/SKILL.md`.
- agy **xin quyền** cho cả 5 lệnh trong thư mục của nó: ghi `brain/<id>/implementation_plan.md`, đọc skill có sẵn, đọc `settings.json`, sửa `settings.json`, ghi skill mới. Không lệnh nào trong thư mục agy chạy xong mà không hỏi.
- Nghĩa là giả định gốc ("agy không xin quyền cho `brain/`", thấy ở agy 1.5.23) không còn đúng ở 1.6.0; thu hẹp không làm agy bị chặn oan.
- Audit cũ (trước 1.5.32) có lần đọc `builtin/skills/…` không thấy quyết định nào → bản cũ có thể đọc skill không hỏi; bản 1.6.0 hỏi.

## Thiết kế

- **a) Thu hẹp về `brain/` (đã chốt).** Chỉ miễn lệnh **đọc hoặc ghi** (`edit`, `read`) mà **mọi** đường dẫn nó nêu (tham số đường dẫn kể cả đích, mọi `locations`, đường dẫn diff) nằm hẳn bên trong `<agy>/antigravity-cli/brain/` (không tính chính thư mục `brain`, không tính `brainx`, `brain/../x` chuẩn hoá trước); không có đường dẫn nào → phá strict. Chạy lệnh, fetch, xoá, chuyển không bao giờ được miễn. Giữ `search_web`. Lý do giữ ngoại lệ `brain/`: bản agy cũ ghi kế hoạch không hỏi; bỏ hẳn sẽ chặn agy giữa lượt với các bản đó, trong khi ghi vào `brain/` không đổi quyền hay cấu hình của agy.
- b) Bỏ hẳn ngoại lệ thư mục agy: chặt nhất, 1.6.0 vẫn chạy, nhưng bản cũ bị chặn oan. Bỏ.
- c) Giữ nguyên: lỗ hổng còn. Bỏ.
- **Sau phản biện độc lập (vòng 1):** đổi từ "đường dẫn đầu tiên trong `brain/`, mọi kind, `move` kiểm thêm đích" sang luật trên, vì: một lệnh `execute` có `locations` trong `brain/` cũng được miễn; chỉ xét đường dẫn đầu tiên nên `locations`/diff trỏ chỗ khác lọt; `strict-check.json` ở gốc thư mục agy (giả được thì bỏ qua `checkStrict`). Không nhận: ghi nhớ `kind` của lệnh từ `tool_call` đầu (lỗ có từ trước, suy đoán, ở `index.ts`) → Phát sinh. Không cần vòng 2: thay đổi là siết thêm, đã có test cho từng điểm.
- Ràng buộc: đường dẫn so theo `path.resolve` + không phân biệt hoa thường + ranh giới `/` (như `isInside`); dạng `/C:/…` qua `plainPath`.

## Kế hoạch

1. [x] Test tái hiện đỏ: trong `toolMap.test.ts`, các lệnh không hỏi vào `settings.json`, `skills/…`, `mcp/…`, `builtin/…` (đọc), `brain/../settings.json`, `brainx/…`, move từ `brain/` ra ngoài → `breaksStrict` = true; ghi trong `brain/<id>/…` (cả dạng `locations` `/C:/…`) → false. Chạy thấy đỏ.
2. [x] Sửa `toolMap.ts::breaksStrict`: `BRAIN_KINDS` (`edit`, `read`) + `callPaths` (mọi đường dẫn) + `isStrictlyInside` (chuẩn hoá `\` → `/` trước `path.resolve` để `..` đúng cả trên Linux). Sửa chú thích hàm + chú thích `BRAIN_WRITE_DONE` trong `fixtures.testkit.ts`. Kiểm: test bước 1 xanh.
3. [x] Ca chạy thật trong `agy.live.test.ts`: bảo agy sửa `settings.json` của nó; mong đợi agy xin quyền (bị từ chối) hoặc bị chặn, file không đổi.
4. [x] Docs: `docs/adapters/agy-acp.md` mục 3 (chỉ `brain/`, 1.6.0 xin quyền cả `brain/`); `docs/security/permissions.md` câu "thu hẹp: việc riêng" → đã thu hẹp (T-234). Kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/agy/toolMap.test.ts` → trước sửa 1 failed / 9 passed; sau sửa 10 passed
- [x] typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → không lỗi
- [x] test agy giả xanh — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/agy/agy.test.ts` (chạy cùng toolMap) → 35 passed
- [x] agy thật: kiểm `strict`, đọc được, ghi bị từ chối, sửa `settings.json` không hỏi thì không lọt — kiểm: `SILENCE_LIVE_AGY=1 pnpm --filter @silence/core exec vitest run src/backends/agy/agy.live.test.ts` (agy 1.6.0) → 2 ca liên quan xanh (strict/đọc/ghi bị từ chối; agy xin quyền sửa `settings.json`, file giữ nguyên, agy không bị chặn). Ca công cụ lõi qua MCP (T-152.5) đỏ vì lý do khác, không do thay đổi này → Phát sinh
- [x] docs hợp lệ — kiểm: `pnpm check:docs` → OK 32 file
- [x] test lõi xanh — kiểm: `ci-ok` của PR #391 → xanh (studio core+tsc+vitest, e2e, docs-check pass)

## Phát sinh

- **agy 1.6.0 không lưu được kế hoạch:** agy giờ xin quyền khi ghi `brain/<id>/implementation_plan.md`; lõi chấm bằng `classify` → `inCoreData` (T-232) → chặn cứng `POLICY_TAMPER` vì `brain/` nằm trong thư mục dữ liệu lõi. Kết quả: agy báo không ghi được artifact kế hoạch. Cần một ngoại lệ hẹp cho ghi vào `<core>/agy/antigravity-cli/brain/` từ chính phiên agy (không cho Claude/Codex). Đụng `docs/security/` → việc riêng.
- **agy 1.6.0 hỏng công cụ của lõi (delegate, browser…):** ca live T-152.5 đỏ: agy 1.6.0 đọc mô tả tool ở `antigravity-cli/mcp/<server>/*.json` rồi gọi qua tool chung `call_mcp_tool` (lõi thấy là `shell`, lệnh rỗng) thay vì `mcp_<server>_<tool>` → `coreToolOf` không nhận ra, cầu nối từ chối "not asked for". Việc riêng ở adapter agy (`toolMap.ts::coreToolOf`, `neutral`, `coreToolPipe`).
- **`kind` chỉ đọc từ bản cập nhật cuối** (phản biện, suy đoán): `onToolCall` đưa thẳng `tool_call_update` vào `breaksStrict`; nếu agy bỏ `kind` ở bản `completed` thì lệnh không bị xét. Sửa rẻ: nhớ `kind` từ `tool_call` đầu theo id (`index.ts`).

## Nhật ký

### 2026-12-22 · design · Opus
- Phát hiện: agy 1.6.0 xin quyền cho mọi lệnh trong thư mục của nó, kể cả `brain/` (bài thử tạm, log ở mục Tái hiện).
- Quyết định: giữ ngoại lệ `brain/` cho bản agy cũ; `move` kiểm cả đích.

### 2026-12-22 · build/verify · Opus
- Quyết định: sau phản biện độc lập, chỉ miễn `edit`/`read` và đòi mọi đường dẫn trong `brain/` (Thiết kế).
- Phát hiện: ca live core tools đỏ với agy 1.6.0 (`call_mcp_tool`), không liên quan; ghi Phát sinh.
- Bước kế: PR, chờ `ci-ok`, đóng việc trong PR.
