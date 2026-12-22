---
id: T-254
title: agy 1.6.0 gọi lại được công cụ của lõi (call_mcp_tool)
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
effort: high
effort-build: medium
depends: [T-152.5, T-234]
branch: fix/T-254-agy-call-mcp-tool
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 🤖 **Cảnh báo:** khi chạy agy thật ở T-234, ca công cụ lõi (T-152.5) đỏ: agy 1.6.0 đổi cách gọi MCP.
- 👤 **Yêu cầu:** tự làm tới merge; xếp loại trước, việc lớn thì phản biện bằng subagent độc lập (tối đa 3 vòng); không chờ cổng duyệt.
- Nguồn: Phát sinh của T-234 (`todo/tasks/archive/T-234-agy-brain-scope.md`) · 2026-12-22

## Mục tiêu

Chat agy 1.6.0 có người trông dùng lại được `delegate` và các công cụ trình duyệt; mỗi lời gọi vẫn qua `decide` dưới đúng tên và tham số thật. Còn một thẻ hỏi thêm khi agy đọc file mô tả công cụ (Phát sinh).

## Phạm vi

**Làm:** `packages/core/src/backends/agy/` (`toolMap.ts`, `index.ts`, test, mẫu payload), `docs/adapters/agy-acp.md`.
**Không làm:** T-255 (agy lưu kế hoạch, `risk/classify.ts`), T-253; đổi luật quyền (`docs/security/`).

## Đọc trước

- `toolMap.ts` → `coreToolOf`, `neutral`, `permissionCall`, `breaksStrict`; `index.ts` → `onRequest`, `coreToolPermission`, `onToolCall`; `coreToolPipe.ts` (vé duyệt).
- `docs/adapters/agy-acp.md` → **Công cụ của lõi**.

## Tái hiện

Bắt bằng agy 1.6.0 thật (2026-12-22, hai lượt: máy chủ của lõi và một máy chủ lạ `other_srv`):

- agy đọc `<thư mục agy>/antigravity-cli/mcp/<server>/<tool>.json` (xin quyền `read`), rồi gọi:
  `name: "call_mcp_tool"`, `kind: "execute"`, `title: "MCP Tool echo_token"`, `rawInput: {"Arguments":{"label":"a"},"ServerName":"silence_ba7ce9dc","ToolName":"echo_token"}`. Không có `toolSummary`; công cụ không tham số có `Arguments: {}`. Payload giống nhau ở `tool_call`, `request_permission` và mọi `tool_call_update`.
- Mong đợi: lõi nhận ra `echo_token` của chính chat. Thực tế: `decide` thấy `shell` với lệnh rỗng; cho phép rồi cầu nối vẫn trả `not approved by 5ilence: echo_token with these arguments was not asked for` (không có vé).
- Máy chủ lạ: cũng thành `shell` rỗng (`UNPARSED` → hỏi, thẻ không cho thấy công cụ nào), và `tool.end` có `untrusted: false`. Ở 1.5.x lời gọi này là `other` → `untrusted: true`, tức taint bị mất.

## Thiết kế

- **a) Đọc phong bì `call_mcp_tool` trong `toolMap.ts` (đã chốt).**
  - Công cụ lõi khi và chỉ khi: `name === "call_mcp_tool"`, `kind === "execute"`, `ServerName` đúng bằng tên máy chủ của chat, `ToolName` có trong `core.has`, `Arguments` là object (thiếu = `{}`). So khớp chính xác, không chuẩn hoá hoa thường hay khoảng trắng.
  - Ra đúng như dạng cũ: `kind: "agent"`, tên trung lập, `args` = `Arguments`, `raw.tool = mcp__silence__<tên>`; `raw.input` = `args`, nên thẻ quyền hiện tham số thật. Dạng cũ `mcp_<server>_<tool>` vẫn nhận (agy 1.5.x).
  - Mọi `call_mcp_tool` khác → `kind: "other"`, tên `call_mcp_tool <server>/<tool>` (chỉ giữ `[\w.-]`, tối đa 64 ký tự mỗi phần), `args` = đúng ba trường đã biết, trường lạ gom vào `Extra` → `UNKNOWN_TOOL`: hỏi mỗi lần, không "Always allow", bị từ chối ở Ask/Plan; thẻ hiện máy chủ, công cụ, tham số. `raw.tool` cố định `call_mcp_tool`. Không ghép tên `mcp_<server>_<tool>`: máy chủ tên `_silence_` sẽ ra `mcp__silence__…` và khớp luật của công cụ lõi.
  - `tool.end` của `call_mcp_tool` không phải công cụ lõi → `untrusted: true` như 1.5.x.
  - `breaksStrict` giữ nguyên: `execute` chạy xong mà không hỏi → chặn agy, nay phủ cả lời gọi MCP.
- **Sau phản biện độc lập, vòng 1** (không tìm ra đường giả công cụ lõi): tên có máy chủ + công cụ, để lời báo từ chối gửi lại agy không thành "đừng gọi `call_mcp_tool`" (cấm luôn công cụ lõi) và audit ghi đúng thứ đã gọi; trường lạ vào `Extra` vì Studio lấy `input.command` làm lệnh hiện trên thẻ; `Arguments: null` = `{}`; thu hẹp Mục tiêu.
- **Đổi hành vi kèm theo:** ở chat Auto còn trong thư mục chính, MCP lạ không còn làm chat tách worktree (`splitTrigger` chỉ tách với `shell`); đúng ý của `split.ts` và như 1.5.x.
- **Vòng 2** (đọc diff): không có lỗi mới, chỉ sửa hai chú thích.
- b) Bỏ qua tên, chỉ dựa vào vé ở cầu nối (cho cầu nối gọi `decide`): đổi mô hình duyệt của T-152.5, thẻ hỏi chờ bên trong lệnh MCP có trần 180 s. Bỏ.
- c) Tắt cách gọi mới của agy: không thấy cài đặt nào. Bỏ.

## Kế hoạch

1. [x] Test đỏ: mẫu payload 1.6.0 vào `fixtures.testkit.ts`; `toolMap.test.ts` (nhận đúng, giả tên, máy chủ lạ, `Arguments` hỏng, công cụ lõi không có); `agy.test.ts` (xin quyền → vé → cầu nối chạy; từ chối; `core_wait`; máy chủ lạ hỏi + taint).
2. [x] Sửa `toolMap.ts` (`coreToolOf`, `neutral`, `permissionCall`) và `index.ts::onToolCall` (`untrusted`).
3. [x] Docs `docs/adapters/agy-acp.md`.
4. [x] Chạy ca live T-152.5.

## Tiêu chí xong

- [x] test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/agy/toolMap.test.ts src/backends/agy/agy.test.ts` → trước sửa 5 failed / 42 passed; sau sửa xanh
- [x] máy chủ lạ, giả tên và tham số hỏng không được coi là công cụ lõi; vẫn hỏi, hiện công cụ và tham số thật, và taint — kiểm: cùng lệnh trên → xanh
- [x] test agy có sẵn xanh — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/agy` → 61 passed, 3 skipped (ca live)
- [x] typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → không lỗi
- [x] agy thật gọi được công cụ lõi (ca T-152.5) — kiểm: `SILENCE_LIVE_AGY=1 pnpm --filter @silence/core exec vitest run src/backends/agy/agy.live.test.ts -t T-152.5` (agy 1.6.0) → 1 passed; hai ca live còn lại (`strict`, T-234) cũng xanh
- [ ] docs hợp lệ — kiểm: `pnpm check:docs`
- [ ] (CI) test lõi xanh — kiểm: `ci-ok`

## Phát sinh

- **agy 1.6.0 hỏi quyền thêm một lần trước mỗi công cụ lõi:** agy đọc file mô tả `<agy>/antigravity-cli/mcp/<server>/<tool>.json` trước khi gọi. File nằm ngoài workspace nên lõi chấm `FS_OUTSIDE_WS`: Auto cũng hiện thẻ "đọc ngoài workspace", chat không người trông thì từ chối. Muốn bỏ thẻ này phải cho qua một đường đọc hẹp, tức là nới quyền → cần user quyết.
- **Vé "cho phép" còn sót có thể chạy lệnh vừa bị từ chối** (có từ T-152.5): `CoreToolPipe` xếp vé cùng tên + tham số theo hàng. agy được cho phép nhưng không gọi tới cầu nối, rồi xin lại đúng lệnh đó trong cùng lượt và bị từ chối → cầu nối lấy vé "cho" cũ. Sửa: vé từ chối xoá các vé cho cùng khoá. Chưa thấy khi chạy thật.
- **agy 1.5.x, máy chủ tên `_silence_`:** tên `mcp__silence__<tool>` trùng tên công cụ lõi nên khớp luật "Always allow" của công cụ lõi (`toolMap.ts::permissionCall`). Chỉ ở bản agy cũ.
