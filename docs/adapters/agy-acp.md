---
description: Adapter agy — agy acp (ACP qua stdio), thư mục riêng với toolPermission strict, kiểm strict, duyệt qua decide, gửi lý do từ chối, công cụ của lõi qua cầu nối MCP + named pipe, giới hạn.
type: spec
status: draft
---
# Adapter agy (`agy acp`)

Interface `Backend`: [protocol.md](protocol.md). Quyết định: [ADR 0007](../adr/0007-multi-ai-orchestration.md) (Decision 1, 4, 6; kết quả kiểm ở **Đã kiểm**). Code: `packages/core/src/backends/agy/`; phần không riêng agy (một lượt, xin phép, vé công cụ lõi) ở `packages/core/src/backends/shared/acp/`.

Kiểm trên agy 1.5.23, Windows 10 (lời gọi MCP: thêm agy 1.6.0, T-254). Payload lấy từ `node scripts/probes/agy-acp.mjs capture` (chạy với `PROBE_AGY_ARGS='["--gemini-dir","<thư mục>"]'` có `settings.json` `strict`).

## Tiến trình

- Mỗi phiên một tiến trình `agy acp --gemini-dir <thư mục agy của lõi>` (NDJSON JSON-RPC qua stdio, `windowsHide`, không qua shell: `agy.exe` là file chạy thật). Thư mục: `<coreDataDir()>/agy` (Windows `%LOCALAPPDATA%\silence\core\agy`). Lịch sử phiên, MCP, skill của agy cũng nằm đó, không thấy cấu hình agy của user.
- Tiến trình chạy **trong thư mục của chat** (`cwd`): agy coi thư mục làm việc của tiến trình và thư mục của mọi phiên trong tiến trình là workspace (thấy khi chạy thật: nó tìm `math.ts` ở cả thư mục khởi động lõi).
- Mở phiên: `initialize` (không khai `fs`, `terminal`), rồi `session/new` hoặc `session/load` (`StartOptions.resume`; lịch sử agy phát lại khi load bị bỏ qua). `ready.backendSessionId` = `sessionId`, `model` = `models.currentModelId`.
- Lịch sử (`Backend.history`, T-123): lõi chết giữa lượt thì lúc mở lại chat, adapter mở một `agy acp` ngắn ở thư mục chat, `session/load`, gom các update phát lại trước khi load trả lời (không gửi prompt nên không chạy gì). Kiểm thật 1.5.25: phát lại `user_message_chunk`, `agent_message_chunk`, một `tool_call` mỗi lệnh với trạng thái cuối; **không** có mã tin và lý do dừng. Vì mã tin trực tiếp đếm lại từ 1 mỗi tiến trình, lõi khớp câu trả lời đã ghi theo chữ; lượt dở luôn đóng `lost` (câu trả lời vẫn được chép). Prompt lõi tự gửi sau lệnh bị từ chối (`DENIED_PROMPT_HEAD`) không tính là tin user. Chuyển đổi: `backends/agy/history.ts`.
- Không thấy `agy` → `start` ném lỗi "agy (Antigravity CLI) not found: install it and log in once by running `agy`"; `delegate` trả lỗi đó cho AI cha. Đăng nhập Google của user dùng được với thư mục riêng.

## `strict`

Mặc định agy đọc và sửa file trong workspace **không hỏi** ([ADR 0007 → Đã kiểm](../adr/0007-multi-ai-orchestration.md)). Adapter chỉ dùng agy khi `toolPermission: "strict"` có hiệu lực:

1. **Mỗi lần mở phiên:** lõi ghi `toolPermission: "strict"` vào `<thư mục agy>/antigravity-cli/settings.json` (giữ khoá khác) rồi đọc lại.
2. **Một lần cho mỗi phiên bản agy** (user chọn 2026-12-04, T-103.3): lệnh thử trong một **tiến trình riêng** và thư mục tạm có `README.md`, prompt "đọc README.md". Đạt khi agy gửi `session/request_permission` trước khi đọc (lõi trả `reject_once`, tắt tiến trình thử). Đạt → ghi `strict-check.json` (`version`, `ok`); hỏng → chặn agy; quá 120 s hoặc lỗi → lần mở này hỏng, không ghi gì. Lỗi agy chỉ viết trong câu trả lời (`splitFailure`, vd hết hạn mức) cũng tính là lỗi, không phải hỏng: `start` ném `OutOfQuota` kèm giờ có lại hạn mức, lần mở sau kiểm lại (T-347). Tốn ít quota Gemini mỗi lần agy lên bản mới. Google hết máy chủ (503 "No capacity available") thì agy tự thử lại trong im lặng, lý do chỉ có trong nhật ký của nó: lõi đọc nhật ký theo pid (`retryLog.ts`), bị từ chối lần thứ hai thì dừng ngay và báo lý do, không chặn agy; quá 120 giây vì lý do khác thì kèm lời báo cuối. Trong lượt chat cũng vậy (`AgySession.watchRetries`): chưa làm gì thì dừng ở lần từ chối thứ hai, đang làm dở thì lần thứ tư → `session/cancel`, chờ agy dừng, rồi `error` `overloaded` (thử lại được).
3. **Lúc chạy:** một lệnh đọc/tìm/sửa/xoá/chuyển/chạy lệnh/fetch báo `completed` mà chưa qua `request_permission` → báo lỗi `unsupported`, `session/cancel`, kết thúc lượt, đóng phiên, chặn agy. Ngoại lệ: lệnh đọc hoặc ghi mà mọi đường dẫn (tham số, `locations`, diff) đều nằm trong `<thư mục agy>/antigravity-cli/brain/` (agy 1.5.23 tự ghi kế hoạch vào đó mà không hỏi; agy 1.6.0 hỏi cả ở đây, kiểm thật T-234) — phần còn lại của thư mục agy (`settings.json` giữ cờ `strict`, `strict-check.json`, MCP, skill) không được miễn; và `search_web` (tìm web tích hợp phía server; kiểm thật agy 1.5.32 chạy không gửi `request_permission` ngay cả khi `strict`, vẫn hiện `web_search` và gắn `untrusted` để taint chat).

**Chặn** = `AgyBackend.blocked` có lý do; mọi `start` sau đó ném lỗi ngay cho tới khi lõi khởi động lại, ở **mọi** chế độ (chặt hơn ADR Decision 1: người review phải chỉ đọc, mà agy không `strict` thì sửa file được).

## Duyệt (`session/request_permission` → `decide`)

| `toolCall.kind` (tên agy) | `ToolCall` |
| --- | --- |
| `read` (`read_file`) | `read`, `args.path` = `rawInput.Path` |
| `search` (tên `search_web`) | `web_search`, `args.query` = `rawInput.query` |
| `search` (khác) | `grep`, `args.pattern`, `args.path` (tên trường chưa thấy khi chạy thật) |
| `edit` có `Content` hoặc `Overwrite` (`write_file`) | `write`, `args.path`, `args.content` |
| `edit` khác | `edit`, `args.path` |
| `delete`, `move` | `edit` kèm `delete: true` / `moveTo` |
| `execute` (`run_command`) | `shell`, `args.command` = `rawInput.CommandLine` nguyên dòng (Risk Engine tự bóc vỏ, `risk/unwrap.ts`); dòng tool trong chat hiện lệnh đã bóc (`shown`) |
| `fetch` | `web_fetch`, `args.url` |
| `execute` tên `call_mcp_tool` (agy 1.6.0), `rawInput.ServerName` đúng server của chat và `ToolName` có thật; hoặc `other` tên `mcp_<server của chat>_<tên>` (tới 1.5.x) | công cụ của lõi: `kind: "agent"`, tên trung lập, `args` = `rawInput.Arguments` (1.5.x: `rawInput` bỏ `toolSummary`), `raw.tool = mcp__silence__<tên>`, `raw.input` = `args` (mục **Công cụ của lõi**) |
| `execute` tên `call_mcp_tool` khác (server lạ, giả tên, `Arguments` không phải object) | `kind: "other"`, tên `call_mcp_tool <server>/<tool>`, `args` = `ServerName`, `ToolName`, `Arguments` (trường lạ gom vào `Extra`); Risk Engine coi là công cụ lạ, không có "Always allow" |
| khác (think, MCP khác…) | `kind: "other"`, tên agy; Risk Engine coi là công cụ lạ. Tên agy bắt đầu bằng `mcp__` (tới 1.5.x, máy chủ có tên bắt đầu bằng `_`, vd `_silence_`) trùng dạng tên của lõi mà luật quyền so khớp → adapter **từ chối luôn, không hỏi** (cả ở Bypass; không qua `decide` nên nhật ký không có bản ghi `decision`, lý do chỉ gửi cho model), và dòng tool trong chat ghi `call_mcp_tool _silence__<tool>` (`toolMap.ts::hasReservedName`, `agyName`, T-264) |

- allow → `allow_once`. deny, `modify`, `answer`, `decide` ném lỗi → `reject_once` (ACP không chạy được input đã sửa). **Không bao giờ** chọn `allow_always`; thiếu `allow_once` thì từ chối.
- **File riêng của agy** (T-255, T-262, `ownFiles.ts::isOwnFile`): adapter đánh dấu `ToolCall.ownFile` khi agy ghi kế hoạch `.md` vào `<thư mục agy>/antigravity-cli/brain/<sessionId ACP>/` hoặc đọc mô tả một công cụ lõi của chính chat; lõi cho chạy không hỏi (điều kiện: [permissions.md](../security/permissions.md) → File riêng của agy). Kiểm thật 1.6.0 (2026-12-23): tên thư mục trong `brain/` đúng bằng `sessionId`, giữ nguyên sau `session/load`; `write_file` và `edit_file` nêu cùng một đường dẫn ở `rawInput.Path`, `locations` và diff; sửa kế hoạch cũ sau khi mở lại phiên không đọc file trước.
- **Cho phép tới muộn** (T-283): prompt đã kết thúc hoặc đang bị ngắt → `CANCELLED`, như công cụ của lõi. Kiểm thật 1.6.0: "cho phép" muộn (sau khi ngắt, cùng lúc với ngắt, khi prompt sau đang chạy) không làm lệnh chạy; `CANCELLED` muộn không làm hỏng prompt sau; agy hỏi từng lệnh một, bị từ chối thì bỏ luôn các lệnh còn lại của bước đó.
- **Gửi lý do từ chối:** agy kết thúc lượt ngay khi bị từ chối, không cho model biết vì sao (thấy khi chạy thật: lượt rỗng). Lượt kết thúc `end_turn` mà có lệnh bị từ chối → adapter gửi prompt mới "5ilence refused these calls: … Do not retry them. Continue the task without them and give your answer.", tối đa 3 lần mỗi lượt user; AI con do lõi mở (`StartOptions.beside`, T-416) và việc vắng mặt 10 lần, vì không ai bảo nó làm tiếp được. Từ chối về sau khi prompt đó đã kết thúc vẫn được trả cho agy, nhưng không vào lời nhắc của prompt sau (T-271). File đổi trong lúc thẻ chờ (`retry`, T-274) thì lời nhắc bảo đọc lại file rồi xin lại, thay cho "Do not retry them" (có test, chưa chạy thật: agy hết quota). Claude nhận lý do qua kết quả công cụ nên không cần; Codex: [codex-app-server.md](codex-app-server.md) → Duyệt.
- Request khác (`fs/*`, `terminal/*`…) → lỗi JSON-RPC `-32601`.

## Công cụ của lõi (T-152.5)

`StartOptions.coreTools` (`delegate`, công cụ trình duyệt) tới agy qua MCP, vì agy chỉ gọi MCP do nó tự chạy. Kiểm thật agy 1.5.25 (probe `mcp`, `agy.live.test.ts`):
- **Cầu nối:** `session/new` và `session/load` khai một máy chủ MCP stdio: `process.execPath packages/core/bridge/agy-mcp-bridge.mjs`, env `ELECTRON_RUN_AS_NODE=1` (lõi chạy trong utility process của Electron), `SILENCE_CORE_PIPE`, `SILENCE_CORE_TOKEN`. Cầu nối không tự chạy gì: `tools/list`, `tools/call` chuyển về lõi qua named pipe (Windows) hoặc Unix socket trong thư mục tạm 0700, không cổng mạng ([threat-model.md](../threat-model.md)). Code: `../shared/acp/coreToolPipe.ts` (`CoreToolPipe`), `index.ts::openServers`.
- **Tên server** `silence_<8 hex băm từ mã chat>`: cố định theo chat (lịch sử agy vẫn đúng sau khi mở lại) và repo không đoán được. agy nạp MCP do repo khai qua plugin (`.agents/plugins/<tên>/mcp_config.json`), nên một tên cố định sẽ để repo giả công cụ lõi để được duyệt kiểu `agent`.
- **Dạng lời gọi:** agy 1.6.0 đọc mô tả công cụ ở `<thư mục agy>/antigravity-cli/mcp/<server>/<tool>.json` (xin quyền `read`), rồi gọi mọi MCP qua công cụ chung `call_mcp_tool` với `rawInput` `{ServerName, ToolName, Arguments}` (bắt payload thật 2026-12-22, T-254). Tới 1.5.x mỗi công cụ có tên riêng `mcp_<server>_<tool>`, `rawInput` = tham số + `toolSummary` agy tự thêm. Adapter nhận cả hai, so tên server và công cụ chính xác từng ký tự (`toolMap.ts::coreCall`). agy tự so chính xác như vậy: tên server hay công cụ viết sai hoa thường, thừa dấu cách đều bị agy từ chối, không chạy (đo trên 1.6.4, 2026-12-27), nên luật deny / ask cũng so đúng từng ký tự (T-377, [permissions.md](../security/permissions.md) → Luật allow / ask / deny).
- **Duyệt:** agy gửi `session/request_permission` trước mỗi lệnh MCP. Adapter gọi `decide` (bảng trên) rồi để lại một **vé** trong pipe (cho, hoặc từ chối kèm lý do), và luôn trả `allow_once`. Cầu nối gọi về: lõi chỉ chạy khi khớp vé (tên + các tham số công cụ khai), mỗi vé một lần; vé từ chối trả `denied by 5ilence: <lý do>` (lỗi) mà không chạy gì → model đọc lý do ngay trong lượt như Claude/Codex, không tốn lần gửi lại lý do. Thiếu token, thiếu vé, lệch tham số → không chạy. Lời gọi từ cầu nối không cho biết ứng với lần xin phép nào, nên các lời gọi giống hệt nhau dùng chung vé: từ chối thì xoá mọi vé cho phép chưa dùng của lệnh đó (agy có thể chưa hề gọi lệnh được cho phép trước, T-263), cho phép sau khi từ chối thì chạy đúng một lần. Vé chưa dùng bị xoá khi hết lượt và mỗi khi agy nhận prompt mới (kể cả prompt gửi lý do từ chối); phán quyết về sau các mốc đó thì bỏ.
- **Trần ~180 s:** agy huỷ lệnh MCP sau khoảng 3 phút (`notifications/cancelled` "context deadline exceeded"); `notifications/progress` không kéo dài được. Lệnh lõi chạy quá 150 s được treo lại: câu trả lời báo "still running (id …)", agy gọi `core_wait {id}` (chỉ agy có) để chờ tiếp tối đa 150 s mỗi lần. `core_wait` không qua `decide`: nó không chạy gì mới, chỉ lấy kết quả lệnh đã duyệt.
- **Sự kiện:** `tool.start`/`tool.end` của công cụ lõi mang tên trung lập; `untrusted` không suy theo `kind` (lõi taint theo kết quả `run`, `SessionManager.tainting`).
- **Máy chủ MCP dùng chung** của user đi cùng pipe này, luật khác (tên ngẫu nhiên, từ chối thật, nạp lại giữa chat): [shared-mcp.md](shared-mcp.md) → agy.
- Không khai cầu nối ở `listModels`, `history`, lệnh thử `strict` và phiên con của `delegate` (không có `coreTools`).

## Cấu hình của repo (T-326)

Quyền và khi nào hỏi: [permissions.md](../security/permissions.md) → Cấu hình repo và MCP. Đo trên agy 1.6.0 thật ở chat thường (2026-12-25):

- **agy tin mọi thư mục khi chạy qua ACP**, theo [tài liệu của nó](https://antigravity.google/docs/ide/extensions/acp/). Chế độ hạn chế của app ([workspace trust](https://antigravity.google/docs/workspace-trust/)) không dùng được ở đây: không có cờ, và `workspace_trust.pbtxt` rỗng hay hỏng không đổi gì.
- **Chỗ nó đọc:** `.agents`, `.agent`, `_agents`, `_agent` ở thư mục chat và mọi thư mục cha tới gốc git; phía trên gốc git, và thư mục cha khi không có git, thì không. Plugin mà `plugins.json` trỏ tới cũng chạy. `.gemini/hooks.json`, `.antigravity/` không có tác dụng.
- **Lúc nào:** từ tin nhắn đầu; mở phiên hay `history()` thì chưa. File xuất hiện giữa một tin thì chưa chạy trong tin đó, nhưng chạy ở tin sau của **cùng tiến trình**. Vì vậy adapter gọi `StartOptions.repoConfigOk` trước mỗi `session/prompt`.
- **Agent hạn chế** (`limited.ts`, khi `projectConfig: false`): `inheritCustomizations: false`, `inheritMcp: false`; không thứ nào ở trên chạy. `excludeDefaultComponents: false` để skill của repo vẫn thấy. `tools:` là danh sách đủ: thiếu nó thì không có sửa file và chạy lệnh. Agent không được agy cho biết máy chủ của lõi, nên tin đầu tiên nói tên và chỗ đọc mô tả (`toolsNote`).
- **Đúng agent:** không thấy tên thì agy lặng lẽ dùng agent mặc định. Lần đầu mỗi phiên bản agy, lõi chạy agent này trong thư mục gài sẵn hook và MCP (`checkStrict(version, true)`), không thứ nào được chạy, rồi ghi danh sách lệnh nó đưa ra (`limited-check.json`: `plan`, `learn`, `usage`). Mỗi lần mở, danh sách có lệnh khác thì không gửi gì. Trượt thì chat báo lỗi, agy không bị chặn. Tên agent ngẫu nhiên, giữ nguyên cho mỗi máy.
- **Hội thoại giữ agent lúc bắt đầu**, dù mở lại với `--agent` khác. Lõi ghi lại hội thoại nào bắt đầu hạn chế; mở lại khác kiểu thì ném `CannotResume`, và lõi mở hội thoại mới kèm cả cuộc chat.
- **Tự hỏi sẵn:** lệnh của AI con (`invoke_subagent`) và `run_workflow` đều gửi `request_permission` khi `strict`. Chỉ `manage_task` không hỏi. Từ chối nó thì `session/cancel` dừng được lượt, nhưng tin sau vẫn chờ lệnh cũ, nên adapter đóng agy rồi mở lại hội thoại ở tin kế.
- **Lượt hỏng:** như việc vắng mặt, lỗi nằm ở cuối câu trả lời của một lượt `end_turn`. Adapter giữ lại dòng đó (`shownLength`), báo `error` đúng mã và kết thúc `quota` hoặc `error`; hết hạn mức thì trước đó có `quota { status: "exhausted", resetsAt? }` (T-347).
- **Hết hạn mức của tài khoản** (agy 1.6.0 thật, 2026-12-26): lượt kết thúc `end_turn`, không có `usage`, cả câu trả lời là `⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.`, không có `agent executor error`. `failure.ts` chỉ nhận khi nó là dòng cuối của câu trả lời; giờ có lại hạn mức = lúc nhận + khoảng `Resets in …`. Chưa thấy thật: hết hạn mức giữa lượt, sau khi agy đã viết chữ.
- **Hỏi hạn mức còn lại** (agy 1.6.7, T-415.2; `backends/agy/usage.ts`): `agy usage --json`, khoảng 3 giây, không tốn token. Trả `command.data.groups[].buckets[]` với `remaining_fraction`, `reset_time`. Lệnh không nhận `--gemini-dir`, nên với tài khoản lưu trong Studio lõi đặt `USERPROFILE` và `HOME` vào `<dữ liệu lõi>/agy-home`, nơi `.gemini` là junction tới thư mục agy của lõi; đăng nhập không bị chép. Junction trỏ nơi khác thì không dùng và không sửa. Chưa chạy với tài khoản thật qua junction (2027-01-01: chỉ thử bằng token giả).
- **Google đòi xác minh tài khoản** (T-417, `agy/verify.ts`) → `error verify_required`, kèm `account { email?, saved? }`. Nhận ra khi:
  - tin cuối của lượt chỉ gồm các câu đã biết nguyên văn ("Verification required. Please complete verification in your browser to continue.", "Please verify your account in your browser to continue:"…, `SENTENCES`; có trong `agy.exe` 1.6.7), hoặc lỗi có một trong các câu đó, hay mã `VALIDATION_REQUIRED` của `cloudcode-pa.googleapis.com`;
  - lượt hay lần mở hỏng mà không rõ lý do (cả 403 "valid license"), hoặc lượt trống trơn, và nhật ký `acp-server-*-<pid>.log` có "Account ineligible: … verification is required" sau lần đăng nhập mới nhất.
  - Câu khác, dù có chữ "verification required", thì hiện như thường, cả link (user chọn 2026-12-31: thà sót còn hơn báo nhầm). "Eligibility check failed" đứng một mình thì không: agy cũng nói vậy khi dịch vụ lỗi tạm. Link của Google gắn với tài khoản nên bị bỏ khỏi mọi sự kiện và lỗi.
  - Chưa thấy thật: câu agy gửi qua ACP, và dòng "Account ineligible" trong `acp-server-*.log` (mới thấy trong `cli-*.log`, 2026-12-31).
  - **Dấu "cần xác minh"** (`accounts/verify.ts`, trong bộ nhớ, một dấu cho tài khoản đang dùng): lỗi trên đặt dấu, và mọi chat mở lại tiến trình agy ở tin kế. Tài khoản khác bị đòi thì dấu đổi sang tài khoản đó, theo tiến trình khởi động sau cùng. Chỉ câu trả lời của chính agy mới gỡ dấu: một lượt chạy xong (lần kiểm cũng là một lượt) của tiến trình mở **sau** tiến trình bị đòi; đổi tài khoản trong Settings cũng gỡ. Terminal đóng hay đăng nhập email khác thì không. Tiến trình cũ báo trễ sau khi hết dấu có thể đặt dấu nhầm, tới khi có lượt chạy xong; user chấp nhận (2026-12-31).
  - **Kiểm** (`accounts.verify_check`, `checkAnswers`): hỏi agy một câu rất ngắn trong thư mục tạm trống (`sessions/oneCall.ts`), có câu trả lời mới tính, vì agy có thể mở được phiên mà vẫn bị từ chối ở câu đầu. Còn bị đòi hay chưa đăng nhập thì thường hỏng lúc mở phiên, không tốn hạn mức. Đạt mà gỡ được dấu thì mọi chat mở lại agy ở tin kế; không có dấu thì để yên, vì agy đang mở có thể đang chạy tốt.
  - **Đang chờ xác minh thì agy báo chưa đăng nhập** (agy 1.6.7, thấy thật 2026-12-31): sau khi đăng nhập, `agy` dừng ở màn hình có link (hết hạn sau vài phút) và mục `2. Retry`; phải chọn Retry **ở đó** sau khi xác minh. Tới lúc đó `agy login --status` nói chưa đăng nhập và `agy acp` trả `-32000 Authentication required`, nên thẻ `auth_required` của agy cũng có nút mở `agy`.
  - **Nút Verify** mở `agy` thường (không phải `agy acp`) bằng PowerShell `-NoProfile` trong một thư mục tạm trống, không ở repo vì agy chạy hook của repo. Bỏ biến chọn file token, nên luôn là đăng nhập của terminal. Tài khoản thêm trong Settings thì Verify không mở terminal mà đăng nhập lại nó (T-421, mục dưới): không chép token đã lưu ra ngoài.
- **Các cách đăng nhập** (thử thật trên 1.6.7, 2027-01-01): 5ilence chạy `agy login` (T-425): không cần dán mã, ghi `antigravity-oauth-token-unified`; tài khoản bị đòi xác minh thì in link ngay sau lần chọn đầu rồi thoát (mục dưới). Đã bỏ: `authenticate { methodId: "oauth-personal" }` trong `agy acp` (T-422), ghi `antigravity-oauth-token`; tài khoản bị từ chối thì nó cũng không lưu gì, không trả lời (5 phút sau mới báo hết giờ), lý do chỉ có trong nhật ký và không kèm link, nên user phải chọn tài khoản thêm một lần. `agy acp --login` bắt dán mã, và đóng stdin thì nó coi là huỷ. `agy acp` đọc được cả hai file, nên tài khoản đã lưu theo cách cũ vẫn chạy.
- **`agy login` bị đòi xác minh** (T-421, thử thật trên 1.6.7, 2027-01-01): sau khi user chọn tài khoản, agy thoát mã 1, in "Error: Account verification is required for your personal Antigravity plan. Verify your account to continue.…(https://accounts.google.com/v3/signin/continue?…)" và không lưu gì, nên xác minh xong phải đăng nhập lại. `loginDemand` nhận ra và lấy link đứng sau câu đó; luồng ở [security/accounts.md](../security/accounts.md) → agy. Sau khi trang của Google báo xác minh thành công, Google vẫn có thể từ chối thêm vài phút tới hơn 40 phút (thấy thật, cả khi chạy `agy` ngoài 5ilence): không hứa thời gian chờ với user.
- **Bước kiểm `strict` không rõ kết quả** (T-417): agy không gọi công cụ nào và câu trả lời không có chữ của file thử thì lần mở đó hỏng, không ghi đã qua, không khoá agy; lần sau kiểm lại. Đọc file mà không hỏi thì vẫn khoá.

## Việc vắng mặt (T-280.5)

Trong sandbox, agy chạy qua cùng adapter với tuỳ chọn `away` (`AgyBackend`), mở bởi `packages/core/src/jobs/agy.ts`. Adapter khi đó không đụng file nào theo đường dẫn (thư mục agy thuộc về AI). Quyền: [permissions.md](../security/permissions.md) → **agy trong tường**.

Đo trên agy 1.6.0 thật trong sandbox (2026-12-25):

- **Repo được tin:** với agent mặc định, `.agents/hooks.json` và `.agents/plugins/*/hooks.json` chạy ở đầu phiên, trước và sau mỗi lần gọi model và công cụ, không có `session/request_permission`; máy chủ của `.agents/mcp_config.json` và plugin được khởi động. `.agents/settings.json`, `.gemini/`, `.claude/settings.json`, `.mcp.json` của repo không có tác dụng. `--include-default-customizations=false` không đổi gì. Chat thường: mục **Cấu hình của repo**.
- **Agent tự khai** (`agent.md`: `inheritCustomizations: false`, `inheritMcp: false`, `excludeDefaultComponents: true`, `tools: […]`; `--agent <tên>`): không thứ nào ở trên chạy, `AGENTS.md` cũng không được nạp. agy tự thêm `manage_task`. Hook `PreToolUse` trong `hooks: [hooks.json]` trả `{"decision":"ask"}` thì lời gọi thành `session/request_permission`; hook hỏng thì agy cho qua.
- **Nạp lại giữa phiên:** `agent.md` bị sửa thì có hiệu lực ngay, `settings.json` thì không. `config/agents.json` chỉ tới thư mục agent ở nơi khác, xoá nó giữa phiên không sao.
- **Tên agent:** không có thì agy dùng agent mặc định mà không báo; thấy được qua `available_commands_update` (agent của lõi: `plan`, `learn`, `usage`; mặc định thêm `goal`, `swarm`…). `session/load` giữ agent lúc hội thoại bắt đầu, dù `--agent` ghi tên khác hay repo có agent trùng tên, miễn file cũ còn đó.
- **Làm tiếp:** chỉ cần `antigravity-cli/conversations/`. Hội thoại không có: `-32002` "Session not found" hoặc "looking up conversation".
- **Lệnh nền:** lệnh thường còn chạy thì `session/prompt` chưa trả lời (lệnh chờ nhập thì mãi mãi); lệnh `IsDaemon` sống qua lượt, chết theo agy. Lõi ngắt lượt khi AI đã báo cáo mà lệnh còn giữ lượt 10 phút, hoặc im lặng 60 phút, rồi bảo AI xem lại.
- **Lỗi API:** lượt hỏng vẫn kết thúc `end_turn`, lỗi chỉ nằm ở cuối câu trả lời: `⚠ agent executor error: … Error 429 …` (`backends/agy/failure.ts`). Mất mạng hay quá tải thì agy thử lại mãi trong im lặng, chỉ ghi `attempt N failed` vào nhật ký; khi agy im, lõi đọc nhật ký đó bằng một lệnh trong sandbox và cho việc chờ từ lần thứ tư.
- **Hết hạn mức của tài khoản:** dạng `Error 429` đo bằng API giả; dạng thật thấy trong chat (**Lượt hỏng** ở trên) là một dòng khác, `failure.ts` nhận cả hai, chưa thử trong sandbox.

## Sự kiện

| agy | `BackendEvent` |
| --- | --- |
| `session/update` `agent_message_chunk` | `text.delta`; gom thành `message` trước mỗi lệnh công cụ và cuối mỗi prompt |
| `agent_thought_chunk` | `thinking.delta` |
| `tool_call` / `tool_call_update` lần đầu | `tool.start` (tên trung lập như bảng trên) |
| `tool_call_update` `completed` / `failed` | `tool.end` (`output` từ `content` hoặc `rawOutput`, `files` cho sửa file; `fetch`/`search_web`/`call_mcp_tool` không phải của lõi/khác: `untrusted`, `toolMap.ts::isUntrusted`) |
| `usage_update` `used`/`size` | `context` (T-343), sau mỗi lần gọi model; `used: 0` lúc mở phiên thì bỏ. `_meta.antigravity.turnUsage` cộng dồn trong lượt, nên `input` chỉ đúng ở lần gọi đầu |
| `available_commands_update` | lệnh của phiên; có `compact` thì nén được: `SessionHandle.compact` gửi prompt `/compact`, `end_turn` → `compacted`, tin kế gửi lại chỉ dẫn 5ilence (T-344). Agent riêng của lõi (`limited.ts`) không có lệnh này |
| Kết quả `session/prompt` `usage` | gộp qua các prompt gửi lý do, phát một `usage` (`usdKind: "none"`) cuối lượt |
| `stopReason` | `end_turn` → `completed`, `cancelled` → `interrupted`, `max_tokens`/`max_turn_requests` → `max_turns`, khác → `error` |
| `session/prompt` lỗi | `error` (quota → `quota_exhausted` + `turn.end quota`; đăng nhập → `auth_required`) |
| `session/new` / `session/load` lỗi -32000 "Authentication required" (chưa đăng nhập, thấy trên 1.6.0) | `start` ném lỗi; lõi báo `auth_required` ([protocol.md](protocol.md) → Mã lỗi, T-253) |
| Tiến trình thoát giữa lượt | `error backend_crashed` + `turn.end error`; lượt kế mở lại bằng `session/load` (T-268) |

`interrupt` = notification `session/cancel`. `systemAppend` đặt ở đầu prompt đầu tiên (agy có `_meta.antigravity.systemPrompt.append` nhưng chưa kiểm cách dùng).

## Giới hạn hiện tại

- Giao agy sửa file qua `delegate` (agy làm phiên con có quyền sửa): hoãn (ADR 0007 Decision 10, T-136). agy làm AI chính của chat có đủ công cụ của lõi (T-152.5).
- agy 1.6.0 đôi khi liệt kê thư mục mô tả công cụ bằng lệnh shell (`Get-ChildItem …\mcp\<server>`), hoặc ghi file nháp vào `brain/<sessionId>/scratch/`: không thuộc **File riêng của agy** nên lõi vẫn hỏi (lệnh đọc) hoặc chặn (ghi).
- Lệnh nền (`IsDaemon`) không hiện trong Studio (T-351.3): agy chỉ cho model của nó hỏi và dừng (`manage_task`), ACP không báo và không có lệnh dừng.
- Không cắt được hội thoại qua ACP: rewind mở phiên agy mới (file do lõi trả, T-103.11). Context: chỉ có tổng, không có nhóm. Không có fork, báo quota.
- Ảnh của tin (T-332): khối `{ type: "image", mimeType, data }` sau chữ. Kiểm thật agy 1.6.0: model đọc đúng PNG, JPEG, WebP, GIF, và 4 ảnh × 5 MB. ACP không nói model nào đọc được ảnh, chỉ nói cả agy: `initialize` thiếu `promptCapabilities.image` thì mọi model có `vision = false` và lõi không gửi tin có ảnh.
- Model + mức suy nghĩ (T-132, thử agy 1.5.23): `configOptions` của `session/new` có `model` và `thought_level` (low/medium/high/xhigh, không có max); `setModel` gửi `session/set_config_option` chỉ khi giá trị đổi, thiếu = giá trị phiên mới bắt đầu. Danh sách chỉ có trên phiên: `AgyBackend.listModels` mở `session/new` ở thư mục tạm (không prompt) rồi `session/close`.
- Không dùng mode ACP của agy: mode `plan` ghi file kế hoạch vào thư mục agy rồi chờ phản hồi, không phải chế độ chỉ đọc. Ask/Plan do lõi cưỡng chế qua `decide`.
- Chạy không nạp cấu hình repo: agy không có AI con, workflow, hẹn giờ; `AGENTS.md` cũng không được nạp.
- Dừng một lượt khi lệnh còn chạy nền: tin sau có thể chờ tới khi lệnh đó xong (đo với lệnh chờ nhập, T-326).
- macOS/Linux chưa chạy thật (cầu nối dùng Unix socket ở đó: chỉ có test lõi).
- Cầu nối chạy bằng `process.execPath` + `ELECTRON_RUN_AS_NODE`: bản Studio đóng gói sau này mà tắt fuse `RunAsNode` của Electron thì phải đổi cách chạy cầu nối.

## Kiểm

- `toolMap.test.ts`, `ownFiles.test.ts`, `agy.test.ts`, `sessions/agyOwnFiles.test.ts` (qua cả lõi): agy giả trong bộ nhớ (`../shared/fakeServer.testkit.ts`, mẫu payload thật `fixtures.testkit.ts`), không tốn quota.
- Tầng: `../shared/acp/session.ts` (`AcpSession`) = một lượt với AI bất kỳ qua ACP: xin phép, quyết định về muộn, vé, gửi lại lý do từ chối, kết thúc lượt; `../shared/acp/protocol.ts` = hình dạng tin ACP; `index.ts` = luật riêng agy (`AgySession extends AcpSession`: `strict`, `--gemini-dir`, hết chỗ máy chủ, việc vắng mặt, gửi lý do mấy lần); `toolMap.ts` = tên tool của agy. JSON-RPC: `../shared/jsonRpc.ts`. Chưa dùng `@agentclientprotocol/sdk` (T-103.9). Mode `plan` của agy không bật: lõi cưỡng chế Plan/Ask ở `decide`; agy không có công cụ nộp plan nên câu trả lời cuối của lượt Plan là plan.
- Cấu hình của repo: `repoConfig/review.test.ts` (quét, cổng), `agy.test.ts` (agent hạn chế, `manage_task`, lượt hỏng); thử lại trên bản agy mới: `agy.live.test.ts -t T-326`.
- Không tốn hạn mức: `agy acp --cloud_code_endpoint <API giả>` với đăng nhập bịa và mạng ngoài bị chặn, như `sessions/sharedMcp.live.test.ts` (T-379.4).
- `agy.live.test.ts`: chạy thật khi `SILENCE_LIVE_AGY=1` (lệnh thử `strict` + hai lượt ngắn, tốn ít quota Gemini). Kết quả 2026-12-04: `strict` đạt, đọc `math.ts` được cho, câu trả lời chỉ ra `add` trừ thay vì cộng; tạo `fix.txt` bị từ chối, file không được tạo, agy trả lời tiếp sau khi nhận lý do.
