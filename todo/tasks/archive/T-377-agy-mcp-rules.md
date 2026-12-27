---
id: T-377
title: Luật deny / ask cho máy chủ MCP ngoài phải chặn được agy
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: opus
model-build: sonnet
effort: high
effort-build: medium
depends: [T-376]
branch: fix/T-377-agy-mcp-rules
created: 2026-12-27
updated: 2026-12-27
---

## Ý bạn

- 👤 **Yêu cầu:** luật cấm / hỏi cho máy chủ MCP ngoài phải giữ được với agy; phần hở còn lại user đã được báo khi duyệt T-376.
- Nguồn: chat điều phối (`local_f6070df4-5e67-456d-8dbf-74267dc3d1df`) · 2026-12-27

## Mục tiêu

Luật deny / ask `mcp__máy-chủ`, `mcp__máy-chủ__công-cụ`, `mcp__máy-chủ__*` chặn / hỏi đúng lời gọi MCP ngoài của agy.

## Phạm vi

**Làm:** `backends/types.ts`, `backends/agy/toolMap.ts`, `permissions/rules.ts::covers`, test, `docs/security/permissions.md`, `docs/adapters/agy-acp.md`.
**Không làm:** luật allow cho MCP ngoài của agy; nút "Always allow / Always deny" trên thẻ agy; đổi tên lời gọi trên thẻ, dòng chat, audit; mức rủi ro; luật cho công cụ của lõi.

## Đọc trước

- `backends/agy/toolMap.ts` → `foreignMcp`, `permissionCall`, `coreCall`, `hasReservedName`.
- `permissions/rules.ts` → `covers` (nhánh `mcp__`); `permissions/rulesAllClis.test.ts`.
- `docs/adapters/agy-acp.md` → **Công cụ của lõi**; `docs/security/permissions.md` → mục giới hạn "MCP của agy".
- T-254 (vì sao không đặt tên `mcp__…` cho lời gọi của agy), T-294 (allow không mở AI khác), T-376 / PR #602 (dạng `__*`).

## Bối cảnh

Nhánh cắt từ `main` khi PR #602 chưa merge: trước khi code phải merge `origin/main` đã có #602.

## Tái hiện

Ghi `deny: ["mcp__db"]`, chat agy gọi công cụ `query` của máy chủ `db`. Mong đợi: từ chối. Thực tế (đọc code, chưa chạy): `covers` so với `raw.tool = "call_mcp_tool"`, không khớp → Auto hỏi, Bypass chạy.

## Thiết kế

- **a) Đã chốt (khuyến nghị):** `ToolCall` thêm trường chỉ cho luật deny / ask, `ruleNames?: string[]`. Adapter agy điền cho mọi MCP không phải công cụ lõi; `covers` so luật `mcp__…` với các tên này khi luật không phải allow. Tên gọi, `raw.tool`, `call.mcp` giữ nguyên, nên thẻ, audit, "Always allow", tách worktree, điện thoại không đổi.
  - agy 1.6 (`call_mcp_tool`): một tên `mcp__<server>__<tool>`; ký tự ngoài `[A-Za-z0-9_-]` thành `_` (như Claude và AI qua ACP), không cắt ngắn.
  - agy 1.5.x (`mcp_<server>_<tool>`, `kind: other`): không biết chỗ tách, nên đưa mọi cách tách; chỉ làm luật chặt hơn.
  - `ServerName = "silence"` giả: chỉ deny / ask khớp, allow không, công cụ lõi vẫn dành riêng.
- b) Đổi tên lời gọi thành `mcp__server__tool` như AI khác. Bỏ: đổi thẻ, audit, nút luật; T-254 cố ý tránh.
- c) Viết luật riêng `call_mcp_tool` (chặn mọi MCP của agy). Bỏ: không chọn được máy chủ, user phải nhớ viết thêm.

## Kế hoạch

1. [x] `git merge origin/main` (đã có #602), `pnpm install`, `pnpm build:core` nếu cần.
2. [x] Test đỏ · `permissions/rulesAllClis.test.ts`: dựng lời gọi agy bằng `permissionCall` (mẫu 1.6.0 trong `fixtures.testkit.ts`): deny / ask `mcp__db`, `mcp__db__query`, `mcp__db__*` khớp; máy chủ, công cụ tên gần giống không khớp; allow (`mcp__db`, của Claude) không khớp; máy chủ có dấu chấm; dạng 1.5.x; `ServerName` giả `silence` không được allow mở. · kiểm: chạy file thấy đỏ.
3. [x] Lời gọi qua `decide` thật (`rulesAllClis.test.ts`, chat có luật): deny từ chối không thẻ ở Auto và Bypass, ask ra thẻ; `agy.test.ts` kiểm adapter đưa `ruleNames`.
4. [x] Sửa `types.ts`, `toolMap.ts`, `rules.ts` · kiểm: các file test trên + `toolMap.test.ts` xanh, typecheck.
5. [x] Thử trên agy thật (một lượt, máy chủ MCP thử): viết sai hoa thường hay thừa dấu cách trong `ServerName` / `ToolName` mà agy vẫn chạy được thì luật deny / ask phải so như agy so (thêm test).
6. [x] Docs: bỏ mục giới hạn, viết cách khớp ở `permissions.md` và `agy-acp.md` · kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/permissions/rulesAllClis.test.ts` → trước khi sửa 8 đỏ, sau khi sửa và gộp `main` xanh
- [x] deny / ask cả ba dạng giữ được với agy, không khớp tên gần giống — kiểm: cùng lệnh trên → pass
- [x] allow đã lưu của AI khác không mở agy; công cụ lõi giữ tên dành riêng — kiểm: `… vitest run src/permissions src/backends/agy/agy.test.ts src/backends/agy/toolMap.test.ts src/backends/acp/toolMap.test.ts` → 411 pass
- [x] typecheck và docs xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs` → xanh
- [ ] (CI) toàn bộ test lõi

## Phát sinh

- Thẻ hỏi MCP của agy không có "Always allow" / "Always deny"; muốn cấm thì user tự viết luật. Có nên thêm là việc riêng.

## Nhật ký

### 2026-12-27 · bước 5 · Sonnet
- Phát hiện (agy 1.6.4 thật, một lượt): tên máy chủ viết hoa hay thừa dấu cách → agy trả "is not enabled for server", không xin quyền; công cụ sai hoa thường → xin quyền rồi "unknown tool". Không cần so bỏ qua hoa thường.
