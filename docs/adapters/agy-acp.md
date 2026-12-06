---
description: Adapter agy trong lõi TS — agy acp (ACP qua stdio), thư mục riêng với toolPermission strict, kiểm strict theo phiên bản và lúc chạy, duyệt qua decide, gửi lý do từ chối, giới hạn.
type: spec
status: draft
---
# Adapter agy (`agy acp`)

Interface `Backend`: [protocol.md](protocol.md). Quyết định: [ADR 0007](../adr/0007-multi-ai-orchestration.md) (Decision 1, 4, 6; kết quả kiểm ở **Đã kiểm**). Code: `packages/core/src/backends/agy/`.

Kiểm trên agy 1.5.23, Windows 10. Payload lấy từ `node scripts/probes/agy-acp.mjs capture` (chạy với `PROBE_AGY_ARGS='["--gemini-dir","<thư mục>"]'` có `settings.json` `strict`).

## Tiến trình

- Mỗi phiên một tiến trình `agy acp --gemini-dir <thư mục agy của lõi>` (NDJSON JSON-RPC qua stdio, `windowsHide`, không qua shell: `agy.exe` là file chạy thật). Thư mục: `<coreDataDir()>/agy` (Windows `%LOCALAPPDATA%\silence\core\agy`). Lịch sử phiên, MCP, skill của agy cũng nằm đó, không thấy cấu hình agy của user.
- Tiến trình chạy **trong thư mục của chat** (`cwd`): agy coi thư mục làm việc của tiến trình và thư mục của mọi phiên trong tiến trình là workspace (thấy khi chạy thật: nó tìm `math.ts` ở cả thư mục khởi động lõi).
- Mở phiên: `initialize` (không khai `fs`, `terminal`), rồi `session/new` hoặc `session/load` (`StartOptions.resume`; lịch sử agy phát lại khi load bị bỏ qua). `ready.backendSessionId` = `sessionId`, `model` = `models.currentModelId`.
- Lịch sử (`Backend.history`, T-123): lõi chết giữa lượt thì lúc mở lại chat, adapter mở một `agy acp` ngắn ở thư mục chat, `session/load`, gom các update phát lại trước khi load trả lời (không gửi prompt nên không chạy gì). Kiểm thật 1.5.25: phát lại `user_message_chunk`, `agent_message_chunk`, một `tool_call` mỗi lệnh với trạng thái cuối; **không** có mã tin và lý do dừng. Vì mã tin trực tiếp đếm lại từ 1 mỗi tiến trình, lõi khớp câu trả lời đã ghi theo chữ; lượt dở luôn đóng `lost` (câu trả lời vẫn được chép). Prompt lõi tự gửi sau lệnh bị từ chối (`DENIED_PROMPT_HEAD`) không tính là tin user. Chuyển đổi: `backends/agy/history.ts`.
- Không thấy `agy` → `start` ném lỗi "agy (Antigravity CLI) not found: install it and log in once by running `agy`"; `delegate` trả lỗi đó cho AI cha. Đăng nhập Google của user dùng được với thư mục riêng.

## `strict`

Mặc định agy đọc và sửa file trong workspace **không hỏi** ([ADR 0007 → Đã kiểm](../adr/0007-multi-ai-orchestration.md)). Adapter chỉ dùng agy khi `toolPermission: "strict"` có hiệu lực:

1. **Mỗi lần mở phiên:** lõi ghi `toolPermission: "strict"` vào `<thư mục agy>/antigravity-cli/settings.json` (giữ khoá khác) rồi đọc lại.
2. **Một lần cho mỗi phiên bản agy** (user chọn 2026-12-04, T-103.3): lệnh thử trong một **tiến trình riêng** và thư mục tạm có `README.md`, prompt "đọc README.md". Đạt khi agy gửi `session/request_permission` trước khi đọc (lõi trả `reject_once`, tắt tiến trình thử). Đạt → ghi `strict-check.json` (`version`, `ok`); hỏng → chặn agy; quá 120 s hoặc lỗi → lần mở này hỏng, không ghi gì. Tốn ít quota Gemini mỗi lần agy lên bản mới.
3. **Lúc chạy:** một lệnh đọc/tìm/sửa/xoá/chuyển/chạy lệnh/fetch báo `completed` mà chưa qua `request_permission` → báo lỗi `unsupported`, `session/cancel`, kết thúc lượt, đóng phiên, chặn agy. Ngoại lệ: file trong thư mục agy của lõi (agy tự ghi kế hoạch, ghi chú vào `antigravity-cli/brain/…` mà không hỏi).

**Chặn** = `AgyBackend.blocked` có lý do; mọi `start` sau đó ném lỗi ngay cho tới khi lõi khởi động lại, ở **mọi** chế độ (chặt hơn ADR Decision 1: người review phải chỉ đọc, mà agy không `strict` thì sửa file được).

## Duyệt (`session/request_permission` → `decide`)

| `toolCall.kind` (tên agy) | `ToolCall` |
| --- | --- |
| `read` (`read_file`) | `read`, `args.path` = `rawInput.Path` |
| `search` | `grep`, `args.pattern`, `args.path` (tên trường chưa thấy khi chạy thật) |
| `edit` có `Content` hoặc `Overwrite` (`write_file`) | `write`, `args.path`, `args.content` |
| `edit` khác | `edit`, `args.path` |
| `delete`, `move` | `edit` kèm `delete: true` / `moveTo` |
| `execute` (`run_command`) | `shell`, `args.command` = `rawInput.CommandLine` nguyên dòng (Risk Engine tự bóc vỏ, `risk/unwrap.ts`); dòng tool trong chat hiện lệnh đã bóc (`shown`) |
| `fetch` | `web_fetch`, `args.url` |
| khác (think, MCP…) | `kind: "other"`, tên agy; Risk Engine coi là công cụ lạ |

- allow → `allow_once`. deny, `modify`, `answer`, `decide` ném lỗi → `reject_once` (ACP không chạy được input đã sửa). **Không bao giờ** chọn `allow_always`; thiếu `allow_once` thì từ chối.
- **Gửi lý do từ chối:** agy kết thúc lượt ngay khi bị từ chối, không cho model biết vì sao (thấy khi chạy thật: lượt rỗng). Lượt kết thúc `end_turn` mà có lệnh bị từ chối → adapter gửi prompt mới "5ilence refused these calls: … Do not retry them. Continue the task without them and give your answer.", tối đa 3 lần mỗi lượt user. Claude và Codex nhận lý do qua kết quả công cụ nên không cần.
- Request khác (`fs/*`, `terminal/*`…) → lỗi JSON-RPC `-32601`.

## Sự kiện

| agy | `BackendEvent` |
| --- | --- |
| `session/update` `agent_message_chunk` | `text.delta`; gom thành `message` trước mỗi lệnh công cụ và cuối mỗi prompt |
| `agent_thought_chunk` | `thinking.delta` |
| `tool_call` / `tool_call_update` lần đầu | `tool.start` (tên trung lập như bảng trên) |
| `tool_call_update` `completed` / `failed` | `tool.end` (`output` từ `content` hoặc `rawOutput`, `files` cho sửa file; `fetch`/khác: `untrusted`) |
| Kết quả `session/prompt` `usage` | gộp qua các prompt gửi lý do, phát một `usage` (`usdKind: "none"`) cuối lượt |
| `stopReason` | `end_turn` → `completed`, `cancelled` → `interrupted`, `max_tokens`/`max_turn_requests` → `max_turns`, khác → `error` |
| `session/prompt` lỗi | `error` (quota → `quota_exhausted` + `turn.end quota`; đăng nhập → `auth_required`) |
| Tiến trình thoát giữa lượt | `error backend_crashed` + `turn.end error` |

`interrupt` = notification `session/cancel`. `systemAppend` đặt ở đầu prompt đầu tiên (agy có `_meta.antigravity.systemPrompt.append` nhưng chưa kiểm cách dùng).

## Giới hạn hiện tại

- agy chỉ làm **phiên con review** của `delegate` (T-103.3). Làm AI chính của chat (công cụ `delegate` qua MCP, chọn model): T-103.5. Giao agy sửa file: hoãn (ADR 0007 Decision 10, T-136).
- Không cắt được hội thoại qua ACP: rewind mở phiên agy mới (file do lõi trả, T-103.11). Không có `contextUsage` (agy có `usage_update` `used`/`size`), fork, ảnh, báo quota.
- Model + mức suy nghĩ (T-132, thử agy 1.5.23): `configOptions` của `session/new` có `model` và `thought_level` (low/medium/high/xhigh, không có max); `setModel` gửi `session/set_config_option` chỉ khi giá trị đổi, thiếu = giá trị phiên mới bắt đầu. Danh sách chỉ có trên phiên: `AgyBackend.listModels` mở `session/new` ở thư mục tạm (không prompt) rồi `session/close`.
- Không dùng mode ACP của agy: mode `plan` ghi file kế hoạch vào thư mục agy rồi chờ phản hồi, không phải chế độ chỉ đọc. Ask/Plan do lõi cưỡng chế qua `decide`.
- `projectConfig: false` chưa có tương đương: agy vẫn có thể nạp file hướng dẫn của repo; mọi lệnh vẫn qua `decide`.
- macOS/Linux chưa chạy thật.

## Kiểm

- `toolMap.test.ts`, `agy.test.ts`: agy giả trong bộ nhớ (`../shared/fakeServer.testkit.ts`, mẫu payload thật `fixtures.testkit.ts`), không tốn quota.
- Tầng: `acp.ts` = phần giao thức ACP không riêng agy (`initializeParams`, `AcpToolCall`, `selectOption`, `stopOf`, `addUsage`); `index.ts` = luật riêng agy (`strict`, `--gemini-dir`, gửi lý do từ chối); `toolMap.ts` = tên tool của agy. JSON-RPC: `../shared/jsonRpc.ts`. Chưa dùng `@agentclientprotocol/sdk` (T-103.9). Mode `plan` của agy không bật: lõi cưỡng chế Plan/Ask ở `decide`; agy không có công cụ nộp plan nên câu trả lời cuối của lượt Plan là plan.
- `agy.live.test.ts`: chạy thật khi `SILENCE_LIVE_AGY=1` (lệnh thử `strict` + hai lượt ngắn, tốn ít quota Gemini). Kết quả 2026-12-04: `strict` đạt, đọc `math.ts` được cho, câu trả lời chỉ ra `add` trừ thay vì cộng; tạo `fix.txt` bị từ chối, file không được tạo, agy trả lời tiếp sau khi nhận lý do.
