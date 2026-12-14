---
id: T-204
title: "Codex: công cụ MCP chỉ đọc và tìm web đi qua lõi duyệt"
type: fix
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: opus
depends: []
branch: fix/T-204-codex-mcp-websearch
pr: 324
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 🤖 **Đề xuất:** T-204 là việc quyền nên làm trước trong Later: Codex chạy MCP chỉ đọc và tìm web mà lõi không duyệt.
- 👤 **Yêu cầu:** "Làm T-204: Tự động làm, không cần hỏi tôi"; thiết kế Opus high, rà bằng /phan-bien (subagent độc lập) tối đa 2 vòng, code medium; xong thì tự verify, PR, Auto-fix, merge.
- Nguồn: chat «task later cần thiết» · 2026-12-14

## Mục tiêu

Mọi công cụ Codex chạy phải qua `decide` của lõi như Claude: luật deny, Ask/Plan, audit, thẻ hỏi. Hiện công cụ MCP có `readOnlyHint` và tìm web của Codex chạy không hỏi, kể cả ở Ask/Plan ([permissions.md](../../docs/security/permissions.md) → Lõi không thấy trước).

## Phạm vi

**Làm:** adapter Codex (`packages/core/src/backends/codex/`), test của nó, docs quyền + docs adapter Codex.
**Không làm:** Codex trên macOS/Linux tự chạy lệnh chỉ đọc (gap khác); MCP của "apps" ChatGPT (không kiểm được ở máy này, lưới an toàn bước 3 vẫn bắt).

## Đọc trước

- `packages/core/src/backends/codex/index.ts` → `open` (thread/start, thread/resume), `onRequest` (`mcpServer/elicitation/request`), `onNotify` (`item/completed`), `interrupt`.
- `packages/core/src/backends/codex/toolMap.ts` → `mcpCall`, `itemStart`, `itemEnd`.
- `docs/security/permissions.md` → CLI gửi yêu cầu duyệt về lõi; `docs/adapters/codex-app-server.md`.

## Tái hiện

Đã chạy thật Codex 0.173.0 (Windows, `approvalPolicy: "untrusted"`), script tạm trong scratchpad:

- **MCP chỉ đọc:** máy chủ MCP thử có tool `peek` (`readOnlyHint: true`). Mặc định: `item/started mcpToolCall` → `completed`, **không** có `mcpServer/elicitation/request`. Có `default_tools_approval_mode = "prompt"` trên máy chủ đó: có elicitation (`_meta.codex_approval_kind: "mcp_tool_call"`, `tool_params`, `tool_annotations.readOnlyHint`) trước khi tool chạy.
- **Tìm web:** `config/read` trả `web_search: null` (mặc định), model tìm web được: item `webSearch` (query, results) chạy không hỏi ai. Thread có `config.web_search = "disabled"`: model báo không có công cụ tìm web.
- **Ghi đè theo tên:** `config["mcp_servers.<tên>.default_tools_approval_mode"]` gộp vào máy chủ khai ở `config.toml` (giá trị sai báo lỗi đúng đường dẫn đó, giá trị đúng mở thread được, máy chủ giữ `command`). Tên không có trong cấu hình → `thread/start` lỗi `invalid transport in mcp_servers.<tên>`: chỉ được ghi đè tên đang có.
- **Lỗi phụ:** `mcpCall` đọc tham số ở `_meta.arguments`, Codex gửi ở `_meta.tool_params` → thẻ hỏi và luật theo tham số luôn thấy `{}`.

## Thiết kế

**Đã chốt** (agent tự chọn, user giao tự làm):

1. **Tắt tìm web của Codex:** `config.web_search = "disabled"` ở `thread/start` và `thread/resume`. Lý do: tìm web của Codex chạy phía server OpenAI, app-server không gửi yêu cầu duyệt nào, nên lõi không thể hỏi trước (Claude: `WebSearch` qua `decide`, bị từ chối ở Ask/Plan). Codex vẫn tải web được bằng lệnh shell (qua lõi, taint theo T-203).
2. **Ép mọi máy chủ MCP hỏi:** trước `thread/start`/`thread/resume`, gọi `config/read { cwd }`, với mỗi tên trong `mcp_servers` thêm `config["mcp_servers.<tên>.default_tools_approval_mode"] = "prompt"`; thêm `apps._default.default_tools_approval_mode = "prompt"` cho app ChatGPT. Gộp vào cùng object `config` với `project_doc_max_bytes: 0` (không được ghi đè mất khoá đó). `config/read` lỗi → mở thread không có ghi đè máy chủ (lưới bước 3 vẫn chặn).
3. **Lưới an toàn:** elicitation MCP được gắn với item `mcpToolCall` đang mở, chưa được duyệt, cùng `server/tool`, ưu tiên item có `arguments` trùng `tool_params` (item tới trước elicitation, đã thấy khi chạy thật); `callId` của lệnh gửi `decide` là id item đó (audit nối được với `tool.start`). Không có item khớp → vẫn `decide` với id riêng `elicit-<số đếm>`, không bao giờ tự cho phép. Item `mcpToolCall` kết thúc (bất kể trạng thái) mà chưa được `decide` → dừng lượt (`turn/interrupt`) + `error` nêu tên công cụ; `tool.end` vốn `untrusted` nên chat bị taint. Không tách "lỗi trước khi chạy": không phân biệt chắc được với tool đã chạy và trả lỗi (phản biện vòng 2), dừng nhầm thì vẫn an toàn. Item `webSearch` (không nên xảy ra sau bước 1) → dừng lượt như trên. Chỉ phát hiện sau khi công cụ đã chạy: ghi rõ trong docs.
4. **Sửa `mcpCall`:** tham số từ `_meta.tool_params` (giữ `arguments` làm dự phòng). `mcp.readOnly` **giữ `false`**: `readOnlyHint` do chính máy chủ tự khai, adapter Claude cũng không tin nó; nên ở Auto công cụ MCP của Codex hỏi như Claude.

**Đã thử, bỏ:**
- Đặt chung `default_tools_approval_mode` cho mọi máy chủ MCP: Codex không có khoá mặc định cho `mcp_servers` (chỉ `apps._default` cho app ChatGPT).
- Ghi đè cả mục máy chủ lấy từ `config/read`: thừa, ghi đè một khoá đã gộp đúng.
- Giữ tìm web và chỉ taint sau khi chạy: Ask/Plan và Manual không chặn được trước, lệch với Claude.
- `mcp.readOnly` theo `readOnlyHint` (→ `MCP_READ`, Auto tự chạy): máy chủ tự khai mình an toàn; phản biện độc lập vòng 1 bác, Claude adapter cũng để `false`.
- Đếm duyệt theo `server/tool` trong lượt: hai lệnh song song cùng công cụ thì một lần duyệt che lệnh kia (phản biện vòng 1); thay bằng gắn theo item.

Ràng buộc: adapter lỗi → từ chối, không bao giờ cho phép (ADR 0007 Decision 1).

## Kế hoạch

1. [x] Test đỏ trong `toolMap.test.ts` (`mcpCall` lấy `tool_params`, `readOnly` vẫn `false`; `itemStart`/`itemEnd` có `webSearch`) và `codex.test.ts` (thread/start + resume có `web_search: "disabled"`, `apps._default` và ghi đè theo tên từ `config/read`, giữ `project_doc_max_bytes`; `config/read` lỗi vẫn mở; elicitation gắn đúng item theo tham số, hai lệnh song song cùng công cụ; không có item → id riêng; `mcpToolCall` không qua duyệt → `turn/interrupt` + `error`; đã duyệt → không dừng; `webSearch` → dừng). Kiểm: `pnpm --filter @silence/core exec vitest run src/backends/codex` thấy đỏ.
2. [x] `toolMap.ts`: sửa `mcpCall`; `itemStart`/`itemEnd` cho `webSearch` (tên `web_search`, `untrusted: true`).
3. [x] `index.ts`: `codexThreadConfig` (config/read → ghi đè), dùng cho start/resume; elicitation gắn item (Thiết kế 3), ghi item đã `decide`; `item/completed` của `mcpToolCall` chưa `decide` hoặc `webSearch` → `turn/interrupt` + `error`. Kiểm: bước 1 xanh + `pnpm --filter @silence/core typecheck`.
4. [x] Docs: `docs/security/permissions.md` (bảng Codex, mục Lõi không thấy trước, nguồn taint, mục gap cuối), `docs/adapters/codex-app-server.md`. Kiểm: `pnpm check:docs`.
5. [x] Chạy tay `codex.live.test.ts` (đổi adapter) và thử thật MCP chỉ đọc qua adapter.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/codex` → trước: 8 đỏ / 41 xanh; sau: 49 pass
- [x] Codex mở thread (mới và resume) với tìm web tắt và mọi máy chủ MCP trong cấu hình bị ép hỏi — kiểm: `codex.test.ts` → pass
- [x] Công cụ MCP / tìm web chạy không qua lõi → lượt bị dừng, báo lỗi, chat bị taint — kiểm: `codex.test.ts` → pass (cả lệnh lỗi, cả `webSearch`)
- [x] Thẻ hỏi MCP có đúng tham số, gắn đúng lệnh gọi; cờ chỉ đọc của máy chủ không được tin — kiểm: `toolMap.test.ts`, `codex.test.ts` → pass
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → không lỗi
- [x] Docs quyền và adapter Codex nói đúng hành vi mới — kiểm: `pnpm check:docs` → OK 31 file
- [x] Codex thật: tool MCP chỉ đọc đi qua `decide` — kiểm: `vitest run src/backends/codex/codex.live.test.ts` (chạy tay) → 3 pass (Codex 0.173.0, Windows; hai lần gọi song song và sau resume đều hỏi lõi)
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR

## Nhật ký

### 2026-12-14 · design · Opus
- Quyết định: thiết kế 4 điểm ở trên, chạy thật Codex 0.173.0 để chứng minh (mục Tái hiện).
- Bước kế: rà thiết kế bằng /phan-bien (subagent độc lập), rồi bước 1.

### 2026-12-14 · build/verify · Opus
- Phản biện độc lập 2 vòng: bỏ tin `readOnlyHint`, gắn duyệt theo item + tham số, thêm `apps._default`, dừng lượt cả khi lệnh chưa duyệt báo lỗi.
- Phát hiện: Codex nhận `-c mcp_servers…` ở dòng lệnh và `config/read` liệt kê nó, nên live test dựng máy chủ MCP không cần đụng `~/.codex`.
