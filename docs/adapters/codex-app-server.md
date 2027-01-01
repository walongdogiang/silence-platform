---
description: Adapter Codex trong lõi TS — ánh xạ Backend sang codex app-server (JSON-RPC stdio), duyệt từng lệnh qua decide, bóc vỏ lệnh shell, sự kiện, quota; giới hạn hiện tại.
type: spec
status: draft
---
# Adapter Codex (`codex app-server`)

Interface `Backend`: [protocol.md](protocol.md). Quyết định: [ADR 0007](../adr/0007-multi-ai-orchestration.md) (Decision 1, 4, 6; kết quả kiểm ở **Đã kiểm**). Code: `packages/core/src/backends/codex/`.

Kiểm trên Codex 0.173.0, Windows 10. Tên request và trường lấy từ `codex app-server generate-json-schema`.

## Tiến trình

- Mỗi phiên một tiến trình `codex app-server` (NDJSON JSON-RPC qua stdio, `windowsHide`). Windows chạy `codex.cmd` qua shell với tham số cố định `app-server`.
- Mở phiên: `initialize` (`capabilities.experimentalApi` luôn bật: `dynamicTools` cần nó), `initialized`, rồi `thread/start` hoặc `thread/resume` (`StartOptions.resume`). `ready.backendSessionId` = `thread.id`.
- Lịch sử (`Backend.history`, T-123): lõi chết giữa lượt thì lúc mở lại chat, adapter mở một `app-server` ngắn, `thread/read { includeTurns: true }`; item có cùng dạng và id với `item/completed` trực tiếp (kiểm thật 0.173.0), nên câu trả lời khớp theo `ref`. Lệnh bị từ chối không có trong lịch sử. Lượt `completed` → câu trả lời cuối mang `stop: "end_turn"`. Chuyển đổi: `backends/codex/history.ts`.
- Không thấy `codex` → `start` ném lỗi "Codex CLI not found: install it … and run `codex login`"; `delegate` trả lỗi đó cho AI cha.
- Đăng nhập: Codex tự đọc `~/.codex` (ChatGPT). Lỗi `unauthorized` → `error auth_required` ("chạy `codex login`").

## Tham số phiên

| 5ilence | Codex |
| --- | --- |
| Mọi chế độ quyền | `approvalPolicy: "untrusted"`: mọi lệnh và mọi sửa file xin duyệt (trên Windows cả lệnh chỉ đọc) |
| `mode` `ask` / `plan` | `sandbox: "read-only"` |
| `mode` `agent` | `sandbox: "workspace-write"` |
| `setMode` | `sandboxPolicy` ở `turn/start` kế tiếp |
| `systemAppend` | `developerInstructions`; ở chat, thêm `AGENTS.md` của repo ngay sau (T-321, mục **Repo không được tin**) |
| `projectConfig: false` | `config.project_doc_max_bytes = 0`, và lõi không gửi `AGENTS.md` của repo |
| (luôn có, T-321) | `approvalsReviewer: "user"` (tài khoản có thể mặc định để AI của Codex duyệt thay); `config["features.unified_exec_tty"] = false`; chat: `config.projects` ghi repo là `untrusted` |
| (luôn có, start và resume, T-204) | `config["apps._default.default_tools_approval_mode"] = "prompt"`; `config/read {}` trước (không gửi `cwd`: máy chủ của repo không được nạp nữa, ghi đè tên của nó làm `thread/start` lỗi), rồi mỗi máy chủ trong `mcp_servers` có tên `[A-Za-z0-9_-]` thêm `config["mcp_servers.<tên>.default_tools_approval_mode"] = "prompt"`: không có nó, tool có `readOnlyHint` chạy không hỏi (kiểm thật 0.173.0). Chỉ ghi đè tên đang có: tên lạ làm `thread/start` lỗi `invalid transport`. `config/read` lỗi → mở không ghi đè máy chủ |
| Được tìm web (T-334): `StartOptions.webSearch()` trả `true` và `mode` là `agent` | không gửi `web_search`: dùng cách user đặt trong `~/.codex/config.toml`, không đặt thì Codex tự chọn `cached` (chỉ mục của OpenAI, không mở trang trực tiếp), như app Codex. Mọi trường hợp khác: `config.web_search = "disabled"`. Mục **Tìm web** |
| `model` | `model` (khi có); `delegate` sang Codex không gửi model của chat Claude |
| `mcp` (T-379.3) | `config["mcp_servers.<tên>-5i<12 hex>"]` cho mỗi máy chủ dùng chung, cả start lẫn resume: cầu về lõi, `prompt`, `tool_timeout_sec: 480` ([shared-mcp.md](shared-mcp.md) → Trong chat) |
| `coreTools` | `dynamicTools` (`type: "function"`, JSON Schema từ `params`), chỉ gửi lúc `thread/start`: chat Codex mở trước khi có một công cụ (vd `update_steps`, T-348) không bao giờ thấy nó, nên lời dặn viết "If you have the … tool". Lời gọi có `threadId` khác thread của chat là của agent do Codex mở → `parentCallId` |
| Nhắc gửi nút trả lời nhanh (T-390) | `additionalContext` (`kind: "application"`) của mỗi `turn/start`, khi có công cụ `suggest_replies`: `REPLIES_NOTE`. Chỉ có lời dặn chung thì Codex quên (gửi nút 2/8 câu cần chọn, có lời nhắc 18/18; đo 2026-12-28). Không nằm trong tin của user nên `thread/read` không thấy. Chat cũ không có công cụ thì Codex bỏ qua lời nhắc |
| (luôn có) | `dynamicTools` thêm `submit_plan { markdown }` của adapter (T-113). `thread/resume` không gửi lại công cụ, nhưng Codex vẫn giữ (kiểm thật 0.173.0) |
| `mode` `plan` lúc `turn/start` | thêm một mục chữ `PLAN_TURN_NOTE` trước tin user: Plan chỉ đọc, nộp plan bằng `submit_plan` rồi dừng lượt (app-server 0.173.0 không có chế độ Plan để bật) |
| `limits.maxTurns` | không có tương đương, bỏ qua |

## Duyệt (request từ server → `decide`)

| Request | `ToolCall` | Trả lời |
| --- | --- | --- |
| `item/commandExecution/requestApproval` | `kind: "shell"`, `args.command` = lệnh **đã bóc vỏ**; lệnh gốc ở `raw.input.command` | allow → `accept`; deny → `decline` (`cancel` khi `interrupt`) |
| `item/fileChange/requestApproval` | Request chỉ có `itemId`: adapter lấy `changes` từ `item/started`; mỗi file một call (`add` → `write`, còn lại `edit`; `delete: true`) | Mọi file allow → `accept`; một deny → `decline`; deny có `retry` → gửi lý do trước (dưới bảng). Không thấy item → `decline`, không hỏi |
| `mcpServer/elicitation/request` có `_meta.codex_approval_kind: "mcp_tool_call"` | `kind: "mcp"`, `mcp__<server>__<tool>`, `args` = `_meta.tool_params`, `raw` = `{ tool: mcp__<server>__<tool>, input: args }` như Claude (thẻ hiện tham số, luật `mcp__…` khớp); `mcp.readOnly` luôn `false` (`tool_annotations.readOnlyHint` do máy chủ tự khai, như Claude). `callId` = id item `mcpToolCall` đang mở, chưa duyệt, cùng server/tool (ưu tiên trùng tham số; Codex mở item rồi mới hỏi); không có item → `elicit-<n>` | `accept` / `decline`; elicitation khác → `decline` |
| như trên, nhưng `mcp__<server>__<tool>` bắt đầu bằng `mcp__silence__` (máy chủ `silence`, `silence__x`…) | không hỏi, không qua `decide`: tên đó dành cho công cụ của lõi, mà lõi đưa công cụ qua `dynamicTools` chứ không qua MCP nên máy chủ này chắc chắn là máy chủ lạ | luôn `decline`, cả ở Bypass (mục **Tên dành riêng**) |
| `item/tool/call` `submit_plan` | `kind: "plan"`, `submit_plan { markdown }` (như `ExitPlanMode` của Claude); phát `tool.start`/`tool.end` | allow → "Plan submitted."; deny → lý do (ở Plan: `PLAN_SUBMITTED_REASON`, dừng lượt chờ user duyệt). `capabilities.planTool: true`: lõi không lấy câu trả lời cuối làm plan |
| `item/tool/call` (công cụ lõi) | `kind: "agent"`, tên trung lập (`delegate`) | allow → chạy `CoreTool.run`, trả `contentItems` (`inputText`, rồi `inputImage` data URL cho mỗi ảnh, T-152.4); deny → `success: false` |
| `item/permissions/requestApproval` | không hỏi | `{ permissions: {}, scope: "turn" }`: không nới sandbox giữa lượt |
| `item/tool/requestUserInput` | chưa nối (T-103.5) | `{ answers: {} }` |
| Request khác (`execCommandApproval`…) | — | lỗi JSON-RPC `-32601`, không bao giờ tự duyệt |

`decide` ném lỗi = từ chối.

**Lý do từ chối sửa file (T-274).** `decline` không có chỗ ghi lý do; Codex chỉ báo model là user từ chối. File đổi trong lúc thẻ chờ (`Decision.retry`) thì model phải biết để đọc lại: adapter gửi `turn/steer { threadId, expectedTurnId, input }` với câu bắt đầu bằng `REFUSED_HEAD`, đợi Codex nhận (tối đa 5 giây) rồi mới trả `decline`; không gửi được thì trả `cancel` (dừng lượt). Chạy thật 0.178.0 (2026-12-24): Codex đọc lại file, xin lại, giữ chỗ user sửa. `toCodexHistory` bỏ câu này khỏi lịch sử. Các từ chối khác vẫn không kèm lý do.

**Tên dành riêng (T-267).** Luật quyền so theo `raw.tool`, nên máy chủ MCP tên `silence` từng khớp luật "Always allow" đã lưu cho công cụ lõi (`mcp__silence__delegate`). Adapter từ chối luôn thay vì chỉ đổi tên, vì đổi tên thì lời gọi thoát luật deny `mcp__silence…` của user (`toolMap.ts::hasReservedName`, cùng cách với agy ở T-264). Dòng tool trong chat, lịch sử và câu báo lỗi ghi `mcp <server>/<tool>` (`mcpToolName`), dạng không luật nào gọi tên được; kết quả của dòng đó là lý do từ chối của 5ilence thay cho câu "user rejected" của Codex. Nhật ký không có bản ghi `decision`; model chỉ nhận câu từ chối của Codex. Máy chủ loại này chạy mà không gửi elicitation thì gặp lưới an toàn T-204 như mọi máy chủ khác: dừng lượt, báo lỗi, taint. Chạy thật 2026-12-22 trên Codex 0.178.0 với hai máy chủ `silence`, `silence__x`: cả hai bị từ chối, lượt chạy tiếp, công cụ lõi vẫn chạy.

**Bóc vỏ lệnh.** Lệnh có cả `'` lẫn `$` thì Codex ghép nhiều mảnh trích dẫn (`'$env:CI='"'1'; git push"`): `toolMap.ts::oneQuotedScript` viết lại thành một mảnh trước khi gửi, vì phần bóc vỏ chỉ đọc một cặp dấu; không có nó thì `git push` ở đó lọt qua (T-280.5). Chuỗi gốc vẫn ở `raw.input.command`. Codex trên Windows gửi `"C:\…\powershell.exe" -Command 'Get-Content -Raw math.ts'` (thấy khi chạy thật). Ngoài chỗ đó adapter gửi nguyên dòng lệnh; Risk Engine tự bóc `powershell|pwsh [-NoProfile…] -Command|-c '<lệnh>'`, `bash|sh|zsh -c|-lc '<lệnh>'`, `cmd /c <lệnh>` và chấm lệnh bên trong (`risk/unwrap.ts`, T-103.9; luật và mẫu "Luôn cho phép" cũng vậy); nhờ vậy Ask/Plan cho đọc file, chặn sửa. Vỏ lạ (`-EncodedCommand`, `-File`, nhiều đối số) giữ nguyên, Risk Engine chấm cả dòng. Dòng tool trong chat (`tool.start`) hiện lệnh đã bóc cho dễ đọc. Chế độ: Agent → sandbox `workspace-write`, Plan/Ask → `read-only` (tường thứ hai, lõi cưỡng chế ở `decide`).

## Repo không được tin (T-321)

Mọi lệnh và sửa file của chat phải qua `decide` **trước khi** chạy. Đo trên Codex 0.178.0 với API giả (`chat.live.test.ts`; cập nhật Codex thì chạy lại file đó):

| Codex làm gì | Vì vậy |
| --- | --- |
| `thread/start` ở `workspace-write` ghi `trust_level = "trusted"` cho repo vào `~/.codex/config.toml`. Repo đã tin: lệnh khớp `allow` trong `.codex/rules` chạy **không hỏi**, máy chủ MCP trong `.codex/config.toml` tự khởi động | chat gửi `config.projects` (`untrusted()`): thư mục của chat và mọi thư mục cha là `untrusted`, viết nguyên và viết thường. Thắng cả dòng đã ghi trong `~/.codex/config.toml`. Trên Windows chỉ khoá viết thường mới thắng; thiếu thư mục cha thì chat mở ở thư mục con của repo đã tin vẫn lọt |
| Repo `untrusted` thì Codex bỏ cả `AGENTS.md` của repo; `trust_level` không nhận giá trị nào khác | lõi tự đọc và gửi trong `developerInstructions` (`agentsMd.ts`): từ gốc repo xuống thư mục của chat, `AGENTS.override.md` thay `AGENTS.md`, tối đa 32 KiB. Không đọc `project_doc_fallback_filenames` và `project_doc_max_bytes` của user. `~/.codex/AGENTS.md` vẫn do Codex nạp |
| Chữ gõ vào lệnh đang chạy (`write_stdin`) không hỏi, chỉ báo `terminalInteraction`; chỉ hỏi (`kind: "writeStdin"`) khi lệnh đó do luật của repo cho chạy | tắt terminal (`features.unified_exec_tty`): lệnh cần gõ trả lời giữa chừng không dùng được. Yêu cầu `writeStdin` → `decline`; thông báo có chữ (trừ Ctrl-C) → dừng lượt |
| Lệnh hay sửa file xong mà chưa qua `decide` (và không phải `declined`) | dừng lượt như T-204, chỉ biết **sau khi** nó chạy. Với lệnh chỉ bật trên Windows: macOS/Linux, Codex tự chạy lệnh nó coi là an toàn |

Hệ quả: `.codex/` của repo (MCP, chỉ dẫn, luật, hook) không có tác dụng trong chat. Dòng `trust_level` mà các chat trước T-321 đã ghi vẫn nằm trong `~/.codex/config.toml`, có hiệu lực khi user tự chạy Codex ngoài 5ilence.

Chưa đo được: gõ vào terminal ở sandbox `workspace-write` khi **chưa** tắt terminal (PowerShell trong sandbox đó treo ở môi trường thử, như T-145).

## Sự kiện

| Codex | `BackendEvent` |
| --- | --- |
| `item/agentMessage/delta` | `text.delta` |
| `item/reasoning/summaryTextDelta`, `textDelta` | `thinking.delta` |
| `item/started` (`commandExecution`, `fileChange`, `mcpToolCall`) | `tool.start` |
| `item/completed` `agentMessage` | `message` (`[{ type: "text", text }]`) |
| `item/completed` (lệnh, sửa file, MCP) | `tool.end` (MCP: `untrusted`) |
| `item/completed` `webSearch` | `tool.start` rồi `tool.end` tên `web_search`, `untrusted`. Phát cả hai lúc xong, vì `item/started` chưa có từ tìm. Lượt kết thúc khi một lần tìm còn dở: phát với `ok: false` |
| `webSearch` ở nơi không được tìm (T-204, T-334) | thêm `error internal` + `turn/interrupt` |
| `item/completed` `mcpToolCall` chưa qua `decide` (T-204) | thêm `error internal` nêu tên công cụ + `turn/interrupt`: lưới an toàn cho máy chủ không ghi đè được (plugin, tên lạ, `config/read` lỗi). Chỉ thấy **sau khi** công cụ đã chạy; kết quả vẫn taint chat |
| `thread/tokenUsage/updated` | gộp, phát `usage` (chênh lệch `total` trong lượt, `usdKind: "none"`) khi lượt xong; `last` + `modelContextWindow` → `context` ngay (T-343): `last.totalTokens` là phần thread đang giữ, `total` cộng dồn nên không dùng. Ngay sau khi nén, `last` chỉ có `totalTokens` (Codex ước lượng) |
| `item/completed` `contextCompaction` | `compacted`. `SessionHandle.compact` gọi `thread/compact/start`: trả lời ngay, việc nén là một lượt riêng (`turn/started` … `turn/completed`) (T-344) |
| `mcpServer/startupStatus/updated` | không phát gì; giữ cho `SessionHandle.connectors` (T-351.2): `starting`, `ready`, `failed`; `failureReason: reauthenticationRequired` → `needs_auth`; `cancelled` → bỏ. `codex_apps` ghi là "ChatGPT apps". Đo 0.178.0: tới vài giây sau `thread/start` |
| `thread/tokenUsage/updated`, `turn/completed` khi còn lệnh chưa kết thúc | hỏi `thread/backgroundTerminals/list` → `background` (T-351.3, đo 0.178.0). Danh sách đó có cả lệnh Codex còn đang chờ, nên không đủ một mình; `tokenUsage` chỉ tới khi mọi lời gọi của lần trả lời đó đã có kết quả, nên lệnh còn mở lúc này là lệnh nền. `item/completed` của nó tới đúng lúc nó kết thúc, kể cả sau lượt. Dừng: `thread/backgroundTerminals/terminate { processId }`, rồi `item/completed` `failed`, `exitCode: -1`; `terminated` khác `true` mà lệnh còn trong danh sách thì `stopBackground` báo lỗi (T-366). Codex cũ không có các lệnh này thì không báo gì |
| `account/rateLimits/updated` | `quota`: cửa sổ dùng nhiều nhất, `utilization` = `usedPercent / 100`, `≥ 80%` warning, `rateLimitReachedType` hoặc 100% exhausted |
| `error` (`willRetry: false`) | `error` (`usageLimitExceeded` → `quota_exhausted`, `rateLimitExceeded` → `rate_limited`, `serverOverloaded` → `overloaded`, `unauthorized` → `auth_required`) |
| `turn/completed` | `turn.end` (`completed` / `interrupted` / `quota` / `error`). `outage` (T-280.5, chỉ việc vắng mặt đọc): `network` khi `codexErrorInfo` là lỗi kết nối không có mã HTTP; `overloaded` khi `serverOverloaded`, `internalServerError`, HTTP 429 hay 5xx. Lỗi cuối chỉ ghi `other` (vd `stream disconnected…`, hay `workspace routing discovery failed` với tài khoản ChatGPT) thì lấy theo lý do của lần thử lại cuối (`willRetry: true`) |
| Thông báo có `threadId` khác | agent con do Codex mở: chỉ tính lệnh, sửa file, MCP của nó; chữ, lỗi, token và kết thúc lượt của nó thì bỏ qua (T-280.5) |
| Tiến trình thoát giữa lượt | `error backend_crashed` + `turn.end error`; lượt kế mở lại bằng `thread/resume` (T-268) |

## Việc vắng mặt (T-280.5)

`CodexBackendOptions.away` chỉ do `packages/core/src/jobs/codex.ts` bật; quy tắc an toàn: [permissions.md](../security/permissions.md) → Việc vắng mặt. Đo trên Codex 0.178.0 với API giả (`away.live.test.ts`); cập nhật Codex thì chạy lại file đó.

| Codex làm gì | Vì vậy |
| --- | --- |
| `thread/start` ở `workspace-write` / `danger-full-access` ghi `trust_level = "trusted"` cho repo: `.codex/config.toml`, `rules`, MCP của repo được nạp; luật `allow` cho lệnh chạy **không hỏi** | mở ở `sandbox: "read-only"`, mỗi `turn/start` gửi `sandboxPolicy: { type: "externalSandbox", networkAccess: "enabled" }`: không tin repo, ghi được, mọi lệnh đều hỏi |
| `write_stdin` có chữ vào lệnh đang chạy không hỏi, chỉ báo `item/commandExecution/terminalInteraction` | `features.unified_exec_tty=false`: không mở terminal, đầu vào đóng; đọc tiếp output của lệnh dài vẫn được. Vẫn thấy thông báo đó có chữ (trừ Ctrl-C, chỉ để dừng lệnh) → dừng lượt. Yêu cầu duyệt `kind: "writeStdin"` → `decline` |
| Mất mạng thì thử lại mãi, lượt không bao giờ kết thúc | `features.unbounded_connection_retries=false`: 5 lần (~30–90 giây) rồi báo lỗi |
| Lời từ chối chỉ nói "rejected by user" | mọi lý do từ chối đi trước bằng `turn/steer` (như T-274), câu mở đầu nói không phải người từ chối |
| Lệnh, sửa file xong mà chưa qua `decide` (và không phải `declined`) | dừng lượt như T-204 |
| Lệnh dài trả về sau ~10 giây như một phiên còn chạy, và chạy tiếp cả khi lượt đã xong | việc báo xong mà còn lệnh chạy: nhắc một lần, rồi đóng Codex trước khi lấy file |
| Tài khoản có thể mặc định để AI của Codex duyệt thay | gửi `approvalsReviewer: "user"` |
| Hội thoại chưa có lượt nào thì không mở lại được (`no rollout found for thread id`) | `ready` chỉ báo cho việc khi gửi tin đầu; câu lỗi đó → mở hội thoại mới với file đang có |
| stdin đóng → tự thoát dưới 0,5 giây, hội thoại đã ghi xong | đóng stdin rồi chờ, không giết ngay |

Không có `submit_plan`; `thread/resume` gửi `excludeTurns: true`; `ready.auth.account` = email từ `account/read` (chờ tối đa 5 giây). Lỗi `internal` thành `api_error` để việc hỏi lại một lần như với Claude (T-307). Các công tắc `-c` khác (agent con, hook, plugin, app, ảnh): `CODEX_AWAY_CONFIG`. Bản Codex không biết công tắc nào thì bỏ qua nó, còn lưới dừng lượt.

## Nhiều tài khoản (T-418.1)

Mỗi tài khoản thêm là một `CODEX_HOME` riêng (`accounts/codexHome.ts`; an toàn: [accounts.md](../security/accounts.md) → Codex). Đo trên Codex 0.178.0, Windows, API giả (`accounts/codexHome.live.test.ts`); cập nhật Codex thì chạy lại file đó.

| Codex làm gì | Vì vậy |
| --- | --- |
| Cơ sở dữ liệu theo `CODEX_SQLITE_HOME`; hai tiến trình cùng ghi được, 60 lượt song song không hỏng | trỏ về thư mục chính, mọi tài khoản thấy cùng danh sách chat |
| `sqlite_home` trong `config.toml` thắng biến đó, đường tương đối tính từ `CODEX_HOME`, `~` là thư mục user của Windows | bỏ khỏi bản chép, đưa đường đầy đủ vào biến |
| Cơ sở dữ liệu có ngay khi trả lời `initialize`, trước mọi chat | kiểm `state_*.sqlite` trong thư mục tài khoản ở đó, rồi mới mở chat |
| Khoá người ghi của từng chat là file trong `thread-writer-locks`. Không chung thư mục đó thì hai tài khoản cùng ghi vào một chat | junction về thư mục chính, không nối được thì không mở |
| Chat đang có người ghi: `thread/resume` trả `already has an active writer` | `close()` chờ tiến trình thoát (tối đa 3 giây); mở lại thì thử tới 5 giây rồi `SessionBusy` |
| `state_5.sqlite` lưu đường dẫn chat qua thư mục tài khoản; thư mục mất thì `no rollout found`, kèm `path` cũng bị từ chối | bỏ tài khoản vẫn để lại junction `sessions`, `archived_sessions` |
| Ảnh do Codex tạo nằm ở `$CODEX_HOME/generated_images` (chữ trong `codex.exe` 0.178.0, chưa tạo thử) | nối về thư mục chính, và để lại junction khi bỏ tài khoản |
| Sandbox được ghi: mỗi `CODEX_HOME` có mã riêng trong `cap_sid`, và lần đầu Codex cấp quyền cho mã đó trên cả thư mục Temp. Temp nhiều file thì lệnh đầu đứng hàng phút, như bị treo | gộp `cap_sid` của thư mục chính vào trước mỗi lần mở: lệnh đầu dưới 1 giây |

## Tìm web (T-334)

Codex không hỏi trước khi tìm, nên lõi chỉ chọn được **có công cụ đó hay không**. Bật ở chat Agent; quy tắc và rủi ro: [permissions.md](../security/permissions.md) → CLI gửi yêu cầu duyệt về lõi. Đo trên Codex 0.178.0 với API giả:

- Codex chỉ đọc `web_search` lúc mở hội thoại. Đổi giữa Agent và Ask/Plan (hoặc thêm, bỏ luật deny/ask về web) làm phiên lỗi thời (`SessionHandle.outdated`): trước tin kế, lõi đóng tiến trình và `thread/resume` ở tiến trình mới (`manager.ts::reopenStale`). **Lệnh Codex để chạy nền từ lượt trước bị tắt theo**, nên khi chỉ có danh sách MCP dùng chung đổi thì phiên chờ tới lúc không còn lệnh nào chạy. Chưa có lượt nào thì mở hội thoại mới.
- Đổi chế độ khi lượt đang chạy (hay đúng lúc tin đang được gửi): lần tìm đầu tiên sau đó vẫn đi, rồi lượt bị dừng.
- `item/completed` của lần tìm luôn tới trước yêu cầu duyệt của lệnh kế, cả khi cùng nằm trong một script `exec`, nên taint có hiệu lực ngay cho lệnh đó.
- Kết quả tìm do OpenAI chạy không về máy (`results: null`): dòng công cụ có từ tìm, không có nội dung.

## Ảnh (T-332)

- Ảnh của tin là `{ type: "image", url: "data:<loại>;base64,…" }`, đứng trước chữ. Đo trên 0.178.0: PNG, JPEG, WebP giữ nguyên, GIF thành PNG; 4 ảnh × 5 MB vẫn nhận.
- `model/list` có `inputModalities` không gồm `image` → `BackendModel.vision = false`; `refusesImages()` trả lý do và lõi không gửi tin (xét cả model Codex ẩn khỏi danh sách). `model/list` lỗi thì vẫn gửi.
- File ảnh hỏng: Codex bỏ ảnh và chỉ nói với model ("image content omitted…"); user không được báo.

## Giới hạn hiện tại

- Không có fork (`capabilities`). Context: chỉ có tổng, không có nhóm (`context`, bảng trên).
- Model + effort (T-132): `thread/start` nhận `model`; `setModel(model, effort)` nhớ rồi gửi `model`/`effort` trong `turn/start` kế (Codex giữ cho các lượt sau); effort lúc start đi với lượt đầu. Thiếu model/effort = mặc định theo `model/list` (`isDefault`, `defaultReasoningEffort`) vì Codex không có giá trị "về mặc định". Danh sách: `model/list` (bỏ `hidden`); `CodexBackend.listModels` mở một `app-server` ngắn, không cần phiên.
- Rewind hội thoại (T-103.11): `revertTo(turnId)` → `thread/revert {threadId, beforeTurnId}` (chỉ cắt lịch sử, không trả file); id lượt lấy từ `turn.end.ref` lưu trong `chat.jsonl`. File do lõi trả.
- Codex chỉ làm **phiên con review** của `delegate` (T-103.2). Làm AI chính của chat (chọn CLI, câu hỏi cho user): T-103.5. Giao Codex sửa file: hoãn (ADR 0007 Decision 10, T-136).
- Windows, lệnh treo trong sandbox của Codex (T-145): hiếm khi `powershell.exe` do sandbox Windows của Codex (`windows.sandbox = "unelevated"`) chạy không bao giờ thoát; dòng tool đứng "Running", model cứ `wait`. Lõi đã cho phép đúng (< 0,5 s) nên không phải lỗi lõi; Stop / đóng chat kết thúc lượt. Phân biệt: `~/.codex/.sandbox/sandbox.<ngày>.log` có `START: …` mà không có `SUCCESS` → lỗi phía Codex. Gặp 1/12 lệnh ngày 2026-12-07, không tái hiện được sau đó (15 lần `codex sandbox` + 7 lượt chạy thật).
- macOS/Linux: `untrusted` cho lệnh chỉ đọc "an toàn" chạy không hỏi (theo tài liệu Codex), lõi chỉ thấy qua `item/started`; sandbox `read-only` vẫn giữ. Chưa chạy thật trên hai nền tảng này.

## Kiểm

- `codex.test.ts`, `toolMap.test.ts`, `../shared/jsonRpc.test.ts`: app-server giả trong bộ nhớ (`../shared/fakeServer.testkit.ts`), không tốn quota. JSON-RPC dùng chung với agy: `backends/shared/jsonRpc.ts`.
- `codex.live.test.ts`: chạy thật khi `SILENCE_LIVE_CODEX=1` (một lượt review ngắn, tốn ít quota Codex). Kết quả 2026-12-04: đọc `math.ts` qua PowerShell được cho, tạo `fix.txt` bị từ chối, câu trả lời chỉ ra lỗi. Ca Plan (T-113, 2026-12-05, ~1 phút): Codex nộp plan bằng `submit_plan`, và vẫn nộp được sau `thread/resume` ở tiến trình mới.
- `away.live.test.ts` (T-280.5): Codex thật, API giả ở máy, `CODEX_HOME` mới: `SILENCE_LIVE_CODEX_AWAY=1 pnpm exec vitest run away.live`, ~1–2 phút, không tốn quota.
- `chat.live.test.ts` (T-321): cùng cách, với cấu hình của chat, kèm tìm web bật/tắt theo chế độ (T-334): `SILENCE_LIVE_CODEX_CHAT=1 pnpm exec vitest run codex/chat.live`, ~1 phút.
- `../background.live.test.ts` (T-351.3): lệnh nền của Claude và Codex thật, dừng được: `SILENCE_LIVE_BACKGROUND=claude,codex pnpm exec vitest run background.live`, ~1,5 phút, một lượt ngắn mỗi CLI.
- `../../accounts/codexHome.live.test.ts` (T-418.1): hai tài khoản cùng lúc, chuyển chat qua lại, xoá tài khoản, ghi trong sandbox: `SILENCE_LIVE_CODEX_ACCOUNTS=1 pnpm exec vitest run accounts/codexHome.live`, ~20 giây, không tốn quota.
- `shellHang.live.test.ts` (T-145): một lệnh `Get-Content README.md` đi qua cả lõi (session manager → Risk Engine → adapter → `codex app-server` thật), kiểm lệnh xong và lượt `done`. Chạy: `SILENCE_LIVE_CODEX=1 pnpm exec vitest run shellHang.live` (tuỳ chọn `WS=<thư mục>`, `MODEL=<model>`).
