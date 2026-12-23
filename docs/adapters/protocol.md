---
description: Spec API của lõi TS (client ↔ core qua MessagePort/WebSocket) và interface Backend cho adapter — ToolCall, decide, sự kiện, vòng đời session, kiểm chứng, hàng đợi, quota.
type: spec
status: draft
---
# API lõi và interface Backend

Quyết định: [ADR 0004](../adr/0004-backend-adapters.md). Ánh xạ Claude và backend sau: [claude-sdk.md](claude-sdk.md). Chưa có code.

```
client (Studio main/renderer, PWA) ──API lõi──► packages/core ──interface Backend──► adapter ──► app của hãng
```

## Nguyên tắc

- **Lõi quyết định mọi tool call**; adapter không tự cho phép.
- Kiểu dữ liệu chỉ chứa khái niệm trung lập. Tên tool, format hook, kiểu message của hãng nằm trong adapter.
- Hình dạng đặt theo các khái niệm của ACP (session, prompt, cập nhật dạng stream, xin quyền, huỷ), để sau này thêm được adapter ACP mà không đổi lõi.
- `packages/core` không import Electron. Kiểu dùng chung nằm trong `packages/protocol`.

## API lõi (client ↔ core)

| Kênh | Dùng khi | Bảo vệ |
| --- | --- | --- |
| MessagePort | Studio trên cùng máy | Chỉ tiến trình Studio có cổng; không mở socket |
| WebSocket | Điện thoại (giai đoạn 4) | Chỉ nghe `127.0.0.1`; `tailscale serve` đưa ra mạng riêng; token; danh sách method cho phép; duyệt lệnh rủi ro cần xác nhận thêm (T-016) |

**Kênh WebSocket (T-014, `packages/core/src/api/remote.ts`):**
- Tắt mặc định. Bật/tắt bằng RPC chỉ client cục bộ (MessagePort) gọi được: `remote.status` → `{ enabled, listening, port, error? }`; `remote.set { enabled?, rotate? }` → như status + `token` khi vừa sinh (lần bật đầu hoặc `rotate`). Token chỉ hiện một lần; `<dataDir>/remote.json` giữ `{ enabled, tokenHash }` (sha256). Tắt hoặc đổi token ngắt mọi client từ xa đang nối. Lõi thật của Studio (`host: "electron-utility"`) tự mở server lúc khởi động khi `remote.json` bật; test và chạy AI giả không bao giờ mở.
- Tài khoản CLI (T-227, chỉ client cục bộ; [security/accounts.md](../security/accounts.md)): `accounts.list` → `{ available, clis: [{ cli, supported, reason?, accounts: [{ id, label, email?, active, broken? }], unsaved?, busy, login? }] }`; `accounts.switch {cli, id}` (từ chối khi CLI đang chạy lượt: `data.code = "busy"`); `accounts.add {cli}` → `{ login_id }` rồi notification `accounts.login {cli, login_id, status: url|done|failed, …}`; `accounts.add_cancel {cli}`; `accounts.rename {cli, id, label}`; `accounts.remove {cli, id}` (chỉ xoá bản trong kho). Kiểu: `packages/protocol` (`AccountsListResult`, …).
- Địa chỉ `ws://127.0.0.1:47615/rpc` (cổng cố định cho `tailscale serve`; cổng bận → `error`, không đổi cổng). Client gửi subprotocol `silence.v1` và `auth.<token>` (`new WebSocket(url, ["silence.v1", "auth." + token])`); thiếu/sai → HTTP 401 ở bắt tay. HTTP thường: cùng cổng phát app điện thoại (T-015.2, [frontend/phone.md](../frontend/phone.md)) bằng GET/HEAD, không cần token: chỉ file trong danh sách lập từ thư mục `SILENCE_REMOTE_WEB` (Studio main truyền `apps/studio/out/remote` khi fork lõi; lập lại khi gặp đường dẫn lạ, tối đa 2 s một lần), bỏ dotfile, symlink và loại file lạ; trang HTML có CSP chặt (`default-src 'none'`, `connect-src` chỉ về đúng host), `nosniff`, `no-referrer`, `X-Frame-Options: DENY`. Đường dẫn khác → 404, method khác → 405. Khung chữ JSON, tối đa 16 MiB; JSON hỏng → `-32700`. Client đọc chậm (hơn 8 MiB chờ gửi) bị ngắt.
- Client từ xa chỉ gọi được `core.ping`, `core.info` (chỉ trả `version`), `session.list`, `session.create`, `session.prompt`, `session.abort`, `session.answer`, `session.history` (`REMOTE_ALLOW`); method khác → lỗi `-32011`. `session.create` chỉ gắn vào chat đang chạy trong lõi (`reopen_session_id`, mọi param khác bị bỏ); `session.prompt` chỉ nhận `session_id`, `text`, `images` và từ chối chat đang Bypass (`-32011`). Lượt do client từ xa gửi không bao giờ chạy Bypass: chat bị bật Bypass giữa lượt thì lượt đó quyết định như Auto. Audit ghi `kind: "remote"` cho prompt/abort/answer từ xa và `remote: true` trên quyết định của lượt từ xa.
- Client từ xa chỉ nhận sự kiện mới từ lúc gắn vào; lịch sử lấy bằng `session.history {session_id, limit?}` (T-015, chat đang chạy; client nào cũng gọi được) → `{ records, running, questions: [{ request_id, questions }] }`: `records` là bản ghi `user` / `assistant` / `tool` / `turn_end` cuối của `chat.jsonl` (mặc định 200, tối đa 1000, và tối đa ~1 MiB JSON). Câu trả lời của lượt đang chạy chỉ vào `chat.jsonl` khi lượt kết thúc: client tải lại lịch sử khi `done` và khi nối lại.
- Sự kiện cho nhiều client (T-015): `question_resolved {request_id}` khi một client trả lời hoặc bỏ qua câu hỏi, hoặc khi lõi tự đóng thẻ (Dừng, lượt kết thúc, CLI chết, T-193) (mọi client đóng thẻ, không ghi "hết hạn"); `permission_expired {request_id}` khi lõi tự kết thúc thẻ quyền (đếm ngược hết, Dừng, lượt kết thúc, T-193) hoặc khi một client đã trả lời thẻ (T-213), để mọi client đóng thẻ (khi lượt kết thúc, `done` đến **trước** rồi mới tới `permission_expired` / `question_resolved` của các thẻ còn chờ, T-230: Studio thấy thẻ còn mở lúc nhận `done` nên ghi được dòng "hết hạn"); `user_prompt {text, images?}` (số ảnh) khi client từ xa gửi tin, cho mọi client của chat kể cả chính nó (client từ xa vẽ bong bóng tin từ sự kiện này, không vẽ trước). Lượt từ xa dùng AI, model, effort, review tự động và reviewer mà Studio đang chọn cho chat: Studio gửi `session.turn_defaults {session_id, cli?, model?, effort?, auto_review?, reviewers?}` mỗi khi bộ chọn / Settings đổi và khi mở chat (chỉ client cục bộ; lõi chỉ ghi nhớ, không đổi lượt đang chạy; `model: ""` = model mặc định của CLI); chưa có thì theo lượt Studio gần nhất. `SILENCE_REMOTE_PORT` (chỉ cho test) đổi cổng của kênh.
- `file_blocked {path, reason, by}` (T-218): lõi từ chối một lệnh ghi/sửa file; `path` tuyệt đối, `by` = `policy` (chặn cứng, `reason` = giải thích của mã rủi ro), `rule` (luật cấm của user, `reason` nêu luật) hoặc `user` (user bấm Từ chối). Không gửi khi Dừng, chế độ Ask/Plan, thẻ hết hạn, chat không người trông. Studio hiện dòng báo dưới lượt (`docs/frontend/chat.md` → Dòng báo chặn file); điện thoại bỏ qua.
- Một lượt một lúc: hai `session.prompt` cùng lúc (Studio + điện thoại) thì một cái bị từ chối "a turn is already running".
- Lõi ping mỗi 30 s; client không pong trước lần ping sau bị ngắt (điện thoại ngủ, mất mạng).

- Request/response JSON-RPC 2.0 và notification `session.event`, giống RPC hiện tại của Studio. Giữ tên method hiện có (`session.create`, `session.prompt`, `session.abort`, `session.permission`, `diff.*`, `fs.*`, `terminal.*`…) khi ý nghĩa không đổi, để renderer ít phải sửa.
- Method mới: `session.close`; `session.list` trả `{ sessions, external }`, `external` là session tạo từ Claude desktop/terminal (bỏ qua `{ external: false }`); `metrics.summary {days?}` → `{ days, core, external, byDay, byProject, quota? }` (1.10, `packages/core/src/metrics/metrics.ts`: báo xong sai = lượt có kiểm chứng mà lần đầu fail; vòng sửa = lần kiểm chứng thứ 2 trở đi trong lượt; nhắc lại = tin user trùng tin trước; session ngoài chỉ có lượt, nhắc lại, token; transcript ngoài cache theo `lastModified`); `session.external {workspace?, limit?}` (bỏ session do 5ilence tạo và lần gọi bài học trong `~/.silence`) và `session.external_messages {backend_session_id}` → `{ lines: [{ role, text }] }`; `lesson.propose {workspace, text, user?, answer?, model?}` → `{ lesson_id, project, model, summary, edits: [{ file, kind, before, after, reason, isNew }], warnings }` và `lesson.apply {lesson_id, accept: [index…]}` → `{ written, lessonFile, commit, pushed, note? }` (1.9, `packages/core/src/lessons/lessons.ts`; chỉ sửa `profile.md`, `projects/<repo>/verify.yaml`, `plugin/skills/<tên>/SKILL.md`; skill mới được nối vào `~/.claude/skills/`, không bao giờ đụng luật quyền; một lần gọi Claude không tool qua `backends/claude/oneShot.ts`; file đã đổi từ lúc đề xuất thì từ chối; commit chỉ các file của bài học rồi `git push`); `profile.status {workspace?}` → `{ home, profile, projectName?, skills, cli: { claudeMd, importLine, profileImported, skillsDir, skills: [{ name, state: linked|missing|conflict }] } | null, warnings }` (1.7, T-091; `session.create` trả kèm `personal` cùng hình dạng); `repo_config.review {workspace}` → `{ workspace, hash, items, approved }`, `repo_config.approve {workspace, hash}` (1.6, lỗi `-32010` khi cần duyệt); sau này: `lesson.add`, `verify.status`, `quota.status`.
- **Việc vắng mặt** (T-280.3, chỉ client local; quyền và đường đi của mã: [security/permissions.md](../security/permissions.md) → Việc vắng mặt; kiểu `Job*` ở `packages/protocol`): `job.check { workspace }` → `{ ready, problems: [{ code, message }], uncommitted, checks, … }`; `job.start { workspace, goal, criteria (1–5), title?, model?, effort? }` → `{ id }`, không nhận thì lỗi kèm `data.problems`; `job.list` → `{ jobs }`, từ đó client nhận `job.changed { id, job }` hoặc `{ id, gone: true }`; `job.get { id }` → `{ job, events, watch }` (`watch`: file nên đọc trước khi lấy kết quả, xét theo tên); `job.diff { id, index }` → `{ diff }` của `result.files[index]` hoặc `{ too_big }`; `job.branch { id, name }` → `{ branch }`, từ chối tên đã có; `job.stop { id }` (phần đã làm vẫn ra ref); `job.discard { id, leftovers_only? }` → `{ ok, kept_ref? }`. Trạng thái: `running` → `done` | `needs_you` | `stopped` | `failed` | `interrupted`, kèm `reason`. Tóm tắt trong danh sách có `rescuing` khi lõi đang lấy file còn kẹt ra. Màn Studio: [frontend/jobs.md](../frontend/jobs.md).
- `pr.list` → `{ prs: PrInfo[] }` (0.1.26, T-101; chỉ client local): PR mà các chat mở (lõi gắn khi `gh pr create` của chat in link PR), khoá theo `url`, `sessions` = các chat trỏ tới. Người gọi được đăng ký nhận thông báo `pr.changed { prs }` (cả danh sách) mỗi khi có đổi; Studio main gọi lại mỗi lần lõi khởi động. Lưu ở `prs.json` trong thư mục dữ liệu lõi; xoá chat (`session.delete`, `session.prune`) gỡ chat khỏi PR, PR không còn chat nào thì bỏ (`packages/core/src/github/prs.ts`).
- `pr.attach { session_id, url }` → `PrAttachResult` (0.1.27, T-194; chỉ client local): user gắn tay PR tạo ngoài chat. `{ ok: true, pr, already? }` hoặc `{ ok: false, reason, repos? }`; `reason`: `invalid_url` (không phải đúng một link PR github.com), `no_folder` (thư mục chat không còn), `no_repo` (thư mục không có remote GitHub), `other_repo` (repo của PR không thuộc `repos` = các remote GitHub của thư mục), `not_found` / `gh_missing` / `gh_failed` (`gh` không đọc được). Bị từ chối thì không lưu gì; PR được đọc trước rồi mới gắn, khoá theo link GitHub trả về.
- `pr.detach { session_id, url }` → `{ detached }` (0.1.28, T-259; chỉ client local): gỡ một PR (`url` = `PrInfo.url`) khỏi một chat, PR gắn tay hay chat tự mở đều được. Chat khác cùng PR giữ nguyên; PR không còn chat nào thì rời sổ. Chỉ sửa `prs.json`, không đụng GitHub. `detached: false` = chat không có PR đó (không báo `pr.changed`).
- `session.search { query, session_ids?, limit? }` → `{ hits, truncated }` (0.1.25, T-180): tìm cả cụm trong tin user và câu trả lời AI ở `chat.jsonl` của mọi chat (kể cả lưu trữ), không phân biệt hoa thường và dấu; câu trả lời AI được tìm và trích ở dạng đã bỏ ký hiệu Markdown (`plainText`), tin user giữ nguyên; hit = `session_id`, `msg` (số tin user 0-based như Studio đếm), `role`, đoạn trích `before`/`match`/`after`, `ts`. Tối đa 3 hit mỗi chat, mặc định 50 (tối đa 200). Cache theo `mtime + size` từng file, bỏ dòng hỏng (`packages/core/src/store/chatSearch.ts`).
- `session.create` của lõi nhận thêm `repo_config: "ignore"` (chạy không nạp cấu hình repo), `unattended` (không người trông: `ask` thành `deny`), `backend` (mặc định `claude`), `resume_backend_session` + `fork`. Đã có ở 1.5b: `session.create`/`prompt`/`abort`/`permission`/`close`/`list` (`packages/core/src/sessions/manager.ts`).
- Renderer gọi qua một client trừu tượng; client chọn kênh. Renderer không biết đang chạy trong Electron hay trên web.

## Interface `Backend` (lõi ↔ adapter, trong tiến trình)

```ts
interface Backend {
  readonly info: { id: string; version: string; capabilities: Capabilities };
  start(opts: StartOptions, hooks: { decide(call: ToolCall): Promise<Decision>; emit(ev: BackendEvent): void }): Promise<SessionHandle>;
  listModels?(): Promise<BackendModel[]>;  // không cần phiên (T-132): id, label, efforts?, defaultEffort?, isDefault?
}
interface SessionHandle {
  send(msg: UserMessage): Promise<void>;   // kết quả đến qua emit
  interrupt(): Promise<void>;
  setMode?(mode: Mode): Promise<void>;
  setModel?(model?: string, effort?: Effort): Promise<void>;
  close(): Promise<void>;
}
```

`StartOptions`: `sessionId` (của lõi), `cwd`, `model?`, `effort?`, `mode` (`agent`/`plan`/`ask`), `systemAppend?`, `plugins?` (không dùng cho hồ sơ/skill cá nhân: Claude CLI tự nạp, T-091), `resume?` = `{ backendSessionId, fork, atMessageId? }`, `limits?` = `{ maxTurns?, maxUsd? }`.

`Capabilities`: `interrupt`, `resume`, `fork`, `setMode`, `setModel`, `partialText`, `cost` (`exact`/`estimate`/`none`), `quotaEvents`, `decide` (`callback`/`mcpOnly`), `images`, `externalSessions` (liệt kê được session tạo ngoài 5ilence), `planTool` (có công cụ nộp plan; không có thì lõi lấy câu trả lời cuối của lượt Plan làm plan).

## `decide(ToolCall) → Decision`

Adapter gọi **trước khi** backend chạy tool và giữ tool call tới khi có kết quả. Lõi có thể trả chậm (đang hỏi người dùng).

| Trường `ToolCall` | Ý nghĩa |
| --- | --- |
| `callId` | id của backend (Claude: `tool_use_id`) |
| `kind` | `read` · `search` · `write` · `edit` · `shell` · `fetch` · `mcp` · `agent` · `plan` · `question` · `internal` · `other` |
| `name` | tên trung lập cho Risk Engine (`read`, `write`, `edit`, `shell`, `glob`, `grep`, `web_fetch`, `mcp__<server>__<tool>`…) |
| `args` | đối số chuẩn hoá (`path`, `content`, `old`/`new`, `command`, `url`…) |
| `raw` | `{ tool, input }` nguyên bản, để audit và `modify` |
| `mcp?` | `{ server, tool, readOnly }` |
| `parentCallId?` | nằm trong subagent nào |
| `cwd` | thư mục làm việc |

| `Decision.action` | Trường | Adapter làm gì |
| --- | --- | --- |
| `allow` | — | chạy với input gốc |
| `deny` | `reason` (gửi model), `interrupt?` | chặn; `interrupt` thì dừng cả lượt |
| `modify` | `input` | chạy với input mới |
| `answer` | `answers` (câu hỏi → nhãn đã chọn, nhiều nhãn nối `, `) | chỉ cho `kind: question`: chạy tool với câu trả lời của người dùng (Claude: `updatedInput: { questions, answers }`) |

Lõi tự hỏi người dùng khi Risk Engine xếp `ask`, rồi mới trả `allow`/`deny`. Adapter không bao giờ nhận `ask`. Với `kind: question` (Claude `AskUserQuestion`), lõi phát sự kiện `question` cho client, chờ `session.answer` rồi trả `answer`; người dùng bỏ qua, Stop hay không người trông thì `deny`.

Lỗi hoặc huỷ khi đang chờ `decide` → adapter coi là `deny` với lý do `harness unavailable`. Không bao giờ mặc định cho phép.

## Sự kiện adapter → lõi (`emit`)

| `type` | Trường | Ghi chú |
| --- | --- | --- |
| `ready` | `backendSessionId`, `model`, `tools[]`, `backendVersion`, `auth` = `{ source, account? }` | Lõi kiểm `auth.source`; sai nguồn thì đóng session |
| `text.delta` / `thinking.delta` | `text` | stream |
| `message` | `role`, `content`, `messageId` | không ghi event log: nội dung chat chỉ nằm trong transcript Claude (T-032.6) |
| `tool.start` | `callId`, `name`, `args` | sau khi đã `allow` |
| `tool.end` | `callId`, `ok`, `output` (đã cắt), `files?`, `untrusted` | `untrusted` = output từ nguồn ngoài (web, MCP chưa tin cậy) → lõi bật taint cho cả chat (T-162), Risk Engine siết lại |
| `usage` | `inputTokens`, `outputTokens`, `cacheRead`, `cacheWrite`, `usd`, `usdKind`, `model` | cộng dồn theo lượt |
| `quota` | `status` (`ok`/`warning`/`exhausted`), `resetsAt?`, `utilization?`, `window?` | ghi event log (`quota`, cho trang Số liệu); gửi client sự kiện `quota { cli, status, resets_at?, utilization?, window? }`, kể cả từ AI phụ (review, `delegate`) (T-103.7) |
| `compacted` | `trigger`, `preTokens` | |
| `subagent` | `callId`, `state`, `summary?` | |
| `mode` | `mode` (`agent`/`plan`) | backend tự đổi chế độ (Claude `EnterPlanMode`; SDK báo `system/status.permissionMode`). Lõi chỉ nhận khi **thu hẹp** (Agent → Plan): đổi `mode` của session và phát `mode_changed`; giữ `ask`; Plan → Agent do backend báo thì bỏ qua (audit `mode_ignored`, gọi lại `setMode("plan")`). Ask và Plan do lõi cưỡng chế ở `decide` (T-103.9), lớp chặn của CLI chỉ là tường thứ hai, không bao giờ lỏng hơn lõi |
| `turn.end` | `stop` (`completed`/`interrupted`/`max_turns`/`budget`/`quota`/`error`), `backendStop?`, `durationMs` | mỗi `send` kết thúc bằng đúng một `turn.end`. Hết quota thì adapter báo `quota` (Claude: khi có `rate_limit_event` `rejected` mà không dùng overage, dù SDK gọi lượt là `success`) |
| `error` | `code`, `message`, `retryable`, `retryAfterMs?` | |

Mã lỗi: `auth_required`, `quota_exhausted`, `rate_limited`, `overloaded`, `backend_crashed`, `backend_not_found`, `unsupported`, `internal`.

**Lỗi có lời riêng ở client (T-253):** `quota_exhausted`, `auth_required`, `rate_limited`, `overloaded`, `backend_not_found` gửi tới client kèm `cli` (`NAMED_ERRORS`).
- **`start` hỏng** không có sự kiện nào của adapter, nên lõi tự đặt mã (`SessionManager.startError`): `CliNotFoundError` → `backend_not_found` (trừ khi thư mục chat không còn: Windows cũng báo ENOENT); agy "Authentication required" → `auth_required`. `session.prompt` khi đó trả `ok`, phát `error` rồi `done { stop: "error" }`; lỗi `start` khác, và mọi lỗi `start` của lượt từ điện thoại, vẫn làm RPC bị từ chối. `cli` là AI của lượt, không phải AI chat đang dùng (đổi AI hỏng thì chat giữ AI cũ).
- **Tin của lượt không khởi động được vẫn vào `chat.jsonl`** (T-269, `user` có `undelivered: true`), dù RPC trả `ok` hay bị từ chối: Studio giữ bong bóng của nó và đếm khi Rewind / Fork / Summarize. Ngoài việc đếm thì coi như chưa gửi: không vào delta hay bản tóm tắt, không tính là lượt AI đó đã nhận, không đổi AI của chat khi mở lại, không có trong `session.history` (điện thoại giữ chữ ở ô nhập). Rewind chỉ bỏ các tin như vậy thì không đụng phiên của CLI, nên làm được cả khi AI vẫn chưa đăng nhập.
- **AI phụ** (`delegate`, review, tóm tắt) mà `start` báo chưa đăng nhập hay chưa cài: cùng cách nhận ra (`startError`), thành `SideFailure` `login` / `not_installed` (T-173, T-270).
- **Sau `auth_required`** tiến trình CLI có thể còn giữ đăng nhập cũ: `Session.reopen` làm lượt kế mở lại nó (`reopenStale`: resume, không được thì phiên mới kèm cả chat).
- **Mở lại chat** (`reopen_session_id`) mà AI của nó thiếu hoặc chưa đăng nhập: chat vẫn mở, tin kế hiện thẻ lỗi hoặc giao được cho AI khác.

Lõi đổi các sự kiện này thành `SessionEvent` hiện có cho client (`Token`, `Thinking`, `ToolStart`, `ToolEnd`, `Permission`, `Diff`, `Cost`, `Done`, `Error`, `quota`). Protocol 0.1.22 thêm `question { request_id, questions[] }` (trả lời bằng RPC `session.answer { session_id, request_id, answers }` hoặc `{ …, cancel: true }`) và `mode_changed { mode }`; 0.1.24 thêm `options[].recommended?: true` (phương án agent khuyến nghị, tối đa một mỗi câu, client không chọn sẵn; T-171). `compacted`, `subagent`, `ready` đi qua `trace` (`event` = tên sự kiện).

**Hết quota trong lượt (T-103.7, ADR 0007 Decision 8):** lượt có `error quota_exhausted` mà adapter kết thúc bằng `error` (agy) được đổi thành `quota`. Lượt `quota` không chạy kiểm `verify.yaml` hay review tự động, và client nhận đúng một `error { code: "quota_exhausted", retryable: false, cli }` (lượt chưa có lỗi nào, vd Claude, thì lõi tự phát). Trong lượt đã báo `exhausted`, mọi `error` khác có `retryable: false`. Lượt CLI tự báo `completed` vẫn là `completed` dù có báo cáo 100% giữa chừng. `chat.jsonl` ghi `turn_end { stop: "quota" }`, nên AI nhận chat sau đó được báo "stopped: quota · changed: …". Lõi không tự đổi AI.

## Công cụ của lõi (`coreTools`, ADR 0007)

- `StartOptions.coreTools`: công cụ lõi tự chạy (`CoreTool`: `name`, `description`, `params` dạng đơn giản, `run`). Adapter tự chiếu sang cách của CLI: Claude thấy `mcp__silence__<name>` qua MCP trong tiến trình (`backends/claude/coreTools.ts`); Codex qua `dynamicTools` (`backends/codex/index.ts`, [codex-app-server.md](codex-app-server.md)); agy qua MCP stdio do agy chạy, nối về lõi bằng named pipe có token, duyệt lúc agy xin phép và chạy theo vé ([agy-acp.md](agy-acp.md) → Công cụ của lõi). Lệnh gọi vẫn qua `decide` với `kind: "agent"`, `name` trung lập, và `raw.tool = mcp__silence__<name>` ở mọi CLI (luật và thẻ quyền giống nhau; Codex trước T-152.1 dùng `dynamicToolCall` chung cho mọi core tool). `run` trả `{ text, isError?, untrusted?, images? }`: `untrusted` thì lõi taint chat (`SessionManager.tainting` → `taint`, T-162), adapter không tự đoán theo tên. `images` (`{ mimeType, data }` base64, T-152.4) chỉ đi tới model, sau phần chữ: Claude khối MCP `image`, Codex `inputImage` dạng data URL, agy khối MCP `image` qua cầu stdio (kể cả lệnh chạy lâu trả qua `core_wait`); `tool.end` và audit chỉ giữ chữ. Ask/Plan chỉ cho core tool `delegate` ([permissions.md](../security/permissions.md) → Công cụ của lõi và trình duyệt).
- **`browser_open` / `browser_open_app` / `browser_snapshot` / `browser_screenshot` / `browser_act` / `browser_close`** (T-152.2, app Electron của project T-152.3, ảnh chụp cho model T-152.4; Claude, Codex, agy): trình duyệt headless của chat, hoặc cửa sổ app Electron của project (`browser/electron.ts`) (`browser/tools.ts` → `BrowserService`, bản thật `browser/playwright.ts`, test thay engine giả qua `SessionManagerOptions.browser`). Trang sống qua đổi CLI và rewind (gắn theo id chat), đóng khi đóng chat. Sau mỗi lệnh lõi gửi client sự kiện `browser { url, title, frame?, errors, failed }` (không ghi log; `url` rỗng = đã đóng) cho tab Browser. Luật, tường loopback, taint, giới hạn: [permissions.md](../security/permissions.md). Chat Codex mở trước khi có tính năng không thấy công cụ này (Codex giữ `dynamicTools` từ lúc tạo thread).
- **`delegate`** (T-103.1, T-103.2, T-103.3; chỉ `read`, đích `claude`, `codex` hoặc `agy`; phiên con khác hãng không nhận `model` của chat): lõi mở một session **mới** (`mode: "ask"`, không `coreTools`, không hỏi user, `limits.maxTurns` 40), gửi mục tiêu + `git diff HEAD` (≤ 32k ký tự) + tên file mới, không gửi hội thoại của cha. Lệnh của con qua `decide` như chat cha (cùng chế độ quyền, luật, client); thẻ quyền có `risk.source = "delegate"`. Câu trả lời cuối của con là kết quả công cụ, gắn nhãn "dữ liệu từ AI khác" (`untrusted`). Tối đa 2 lần mỗi lượt user; Manual hỏi trước mỗi lần. Ghi `dispatch` / `dispatch_end` vào `chat.jsonl` (từ T-103.4) và audit.

## Vòng đời session

```
start ──ready──► idle ──send──► running ──turn.end──► idle ──close──► closed
                   ▲                │ interrupt ──► turn.end{interrupted}
                   └── resume / fork                │ quota ──► paused (lõi giữ việc)
```

- **Resume:** lõi lưu `sessionId ↔ backendSessionId` trong `events.jsonl` (`session.backend`) và `chat.jsonl` (`link`). Xem **Lưu chat** dưới đây.
- **Điểm hoàn tác đầu lượt (T-163, T-178):** gửi tin liền khi lượt trước còn đang đóng: cùng CLI, cùng phiên CLI đã nhận lượt trước (`inSync`; mất khi phiên CLI khởi động lại: chat mới, rewind, tóm tắt, đổi CLI; đổi model/effort thì không, vì `setModel` giữ phiên) thì **không chờ** — không có delta nên tin đi ngay; bản ghi `user` (và mọi bản ghi sau nó, `chatGate`) chờ `turn_end` lượt trước, bản chụp đầu lượt chờ cả hai nên `decide` giữ tool call đầu tới khi đó (sửa của hook `UserPromptSubmit` trong khoảng này có thể vào bản chụp *cuối* lượt trước, chấp nhận như dưới). Trường hợp khác lõi chờ bản chụp cuối lượt trước (thứ tự `chat.jsonl`, delta cần `turn_files`), rồi với backend `decide: "callback"` gửi tin **ngay** và chụp `refs/silence/snap/<chat>/<turn>` song song; `decide` giữ mọi tool call tới khi chụp xong (Stop thả ngay để từ chối). `callback` nghĩa là mọi lệnh **ghi** của AI là một yêu cầu duyệt chờ lõi trước khi chạy (Claude: hook PreToolUse; Codex: `approvalPolicy: "untrusted"`, lệnh chỉ đọc "an toàn" trên macOS/Linux và công cụ MCP `readOnlyHint` có thể chạy không hỏi; agy: `strict`, lệnh chạy không hỏi thì agy bị chặn sau đó). Backend khác: chụp xong mới gửi. Ngoài `decide` còn hook settings của Claude (`UserPromptSubmit`…) và lệnh `!` của slash command: nếu chúng sửa file trong vài giây đầu, sửa đó có thể nằm trong điểm đầu lượt (chấp nhận). Chụp hỏng trong repo git → `trace` `snapshot_failed` + audit `snapshot.failed`. Bản chụp dùng index tạm chép từ index của repo (mtime lùi 2 s cho an toàn "racy git"), nên `git add` chỉ băm file đổi; repo có file đánh dấu assume-unchanged / skip-worktree thì dùng index rỗng như cũ. Audit ghi số ms: `snapshot` (`ms`, `closing_wait_ms` = từ lúc gửi tới khi lượt trước đóng xong), `snapshot_wait` (`wait_ms` của tool call đầu), `snapshot_end` (chụp cuối lượt + so sánh).
- **Mở lại sau restart:** số lượt đi tiếp từ lượt cuối trong `chat.jsonl`; chat cũ chưa có file này lấy số lớn nhất trong bản chụp git `refs/silence/snap/<chat>/<turn>` (T-098), nên bản chụp của lượt cũ không bị ghi đè.
- **Fork:** `resume.fork`; backend không hỗ trợ → lõi phát lại lịch sử dạng chữ vào session mới.
- **Tiến trình của hãng chết (T-268):** giữa lượt thì lượt kết thúc bằng `error{backend_crashed}`; lúc chat rảnh thì không báo gì. Chỉ mở lại khi người dùng gửi tiếp (hoặc bấm Retry), không tự chạy lại lượt dở: adapter báo qua `SessionHandle.exited()` (kèm chỗ nối tiếp), lượt kế chạy trong tiến trình mới nối phiên cũ (`reopenStale`; không nối được thì phiên mới kèm cả chat). Tiến trình do lõi tự đóng (`close`) không tính.
- **Lõi tắt hay khởi động lại:** mọi `decide` đang chờ thành `deny`; session đang chạy kết thúc.

## Lưu chat (ADR 0007 Decision 2, T-103.4)

Hai file mỗi chat trong thư mục dữ liệu lõi (`coreDataDir()`), lõi là bên ghi duy nhất, mọi chuỗi qua `redactValue`:

| File | Chứa | Code |
| --- | --- | --- |
| `chats/<id>/chat.jsonl` | Hội thoại trung lập, nguồn đúng của chat; rewind (T-103.11) cắt đuôi file này | `store/chatLog.ts` (`ChatLog`) |
| `sessions/<id>/events.jsonl` | Việc lõi làm quanh chat: `session.start/backend/end`, `decision`, `verify` (có `round`), `quota`, `lesson`; log trước T-032.6 còn `user`/`event`, vẫn đọc được | `store/eventLog.ts` (`EventLog`) |

Bản ghi `chat.jsonl` (`{v, seq, ts, type, …}`, chỉ nối thêm):

| `type` | Trường | Khi nào |
| --- | --- | --- |
| `chat.start` | `cwd`, `backend`, `mode`, `model?` | Tạo chat (không ghi lại khi mở lại) |
| `user` | `turn`, `text` (như user gõ), `cli?` (CLI nhận lượt, T-103.5; thiếu = `chat.start.backend`), `images?` (số ảnh), `context_chars?` (cỡ phần đính kèm), `delta_chars?` (cỡ phần chuyển giao gửi kèm), `undelivered?` (`true` = AI không khởi động được, không AI nào nhận tin, T-269) | Bắt đầu lượt; tin `undelivered` có ngay `turn_end` `error` |
| `tool` | `turn`, `cli`, `name`, `summary` (một dòng ≤200 ký tự, vd `edit src/x.ts`), `ok` | Công cụ kết thúc; không lưu output |
| `assistant` | `turn`, `cli`, `text`, `ref?` (mã tin của CLI) | Mỗi tin trả lời có chữ |
| `turn_end` | `turn`, `stop` | Lượt xong (sau vòng kiểm/sửa) |
| `link` | `cli`, `session` | CLI báo phiên mới (`ready` với mã khác link trước); `session: ""` = CLI mất phiên (rewind cắt lượt nó đã nhận, T-103.5) |
| `dispatch`, `dispatch_end` | như `delegate` | Giao việc và khi xong/hỏng. `dispatch_end` có `ok: false`, `backfilled: true` = việc chết theo lõi, ghi lúc mở lại chat (T-103.12) |
| `taint` | `turn`, `source` (tên trung lập của công cụ, vd `web_fetch`, `delegate`) | Lần đầu chat nhận nội dung từ ngoài (T-162); còn record thì chat còn taint ([permissions.md](../security/permissions.md) → Taint giữ cho cả chat). Fork chép, rewind hội thoại cắt |
| `review` | `id`, `turn`, `writer`, `reviewers` (`cli`, `model`, `ok`, `reason?`, `raw?`), `setting`, `ok` (có ít nhất một câu trả lời dùng được), `reason?` (không AI nào trả lời), `findings` (`level`, `file`, `line?`, `scenario`, `confidence?`, `test?`, `by?` = `{cli, model}`) | Review tự động xong hoặc hỏng (T-103.8, T-133). Bản ghi trước T-133: `reviewer`, `cross`, `raw?` thay cho `reviewers` |
| `review_decision` | `id`, `n`, `decision` (`accepted` \| `rejected` \| `unknown`), `reason?`, `test?` (`red` \| `green` \| `none`), `tampered?` | Người viết xử lý phát hiện `n` |
| `review_feedback` | `id`, `n`, `verdict` (`right` \| `wrong`) | User đánh dấu (`review.feedback`) |
| `title` | `text`, `by` (`user` \| `cli`) | `session.rename` (`user`); `session.title` lấy được tên Claude tự đặt (`cli`, một lần). Tên `user` thắng `cli`, bản ghi sau thắng bản ghi trước |
| `archived` | `value` | `session.archive` |
| `imported` | `from: "events"` | Chat tạo trước `chat.jsonl`: lần đầu lõi ghi vào nó (đổi tên, lưu trữ, mở lại) thì chép `chat.start` + `link` từ `events.jsonl` rồi ghi dòng này; không chép tin nhắn cũ |

Danh sách, tên, lưu trữ, xoá (T-103.10): `session.list` lấy tên và `archived` từ `chat.jsonl`, chỉ hỏi Claude tên cho chat chưa có `title` (chat cũ); đọc không bao giờ ghi. `session.rename`/`archive` ghi bản ghi trước rồi mới đẩy sang Claude (`synced`). `session.delete` xoá phiên Claude, rồi `sessions/<id>` và `chats/<id>`; CLI khác trong `link` không có lệnh xoá nên phiên của chúng còn lại. Chat làm việc trong worktree do 5ilence tạo (dưới thư mục worktree, nhánh `silence/…`) thì worktree và nhánh bị xoá theo khi không còn gì để mất (T-146): không file chưa commit (file ignored không tính), không commit nào chỉ nằm trên nhánh đó, không chat nào khác (đang mở hay còn log) làm việc trong đó; `git worktree remove` chạy không `--force`. Không đạt thì giữ, ghi audit `worktree.kept` và trả `kept_worktrees: [{ session_id, path, branch, reason: dirty | unmerged | shared | failed }]`; xoá được thì audit `worktree.remove`. `session.prune` đi cùng đường này. `session.prune` lấy lần dùng cuối từ `chat.jsonl` khi chat có lượt trong đó, không thì như trước (log + file chat của Claude).

Ghi `chat.jsonl` lỗi không làm hỏng lượt: client nhận `trace` `chat_log_error`. Lời nhắc sửa lỗi do lõi gửi sau kiểm (`fixPrompt`) không ghi thành `user`; câu trả lời của nó nằm cùng lượt.

## Đổi AI giữa chat (ADR 0007 Decision 3, T-103.5)

- `session.prompt` nhận `cli?` (`claude` | `codex` | `agy`; thiếu = CLI hiện tại). Khác CLI hiện tại thì lõi (`SessionManager.switchCli`), giữa hai lượt: mở phiên của CLI mới, resume phiên trong `link` của nó nếu có (hỏng thì phiên mới), giữ thư mục, work mode và chế độ quyền, đóng phiên cũ. CLI mới không mở được → lượt báo lỗi, chat giữ CLI cũ.
- **Model + effort theo lượt (T-132):** `session.prompt` nhận `model?` (`""` = mặc định của CLI) và `effort?` (`low`…`max`; khác = mặc định); thiếu cả hai = giữ như cũ. Cùng CLI mà khác lượt trước → `handle.setModel(model, effort)` trước khi gửi (audit `model_pick`); đổi CLI → CLI mới mở phiên với `model`/`effort` của lượt (không có thì mặc định của nó, không mang model của CLI cũ). `chat.jsonl` ghi `model`/`effort` trên bản ghi `user`. `models.list {cli}` trả danh sách của từng CLI (`Backend.listModels?()`: Codex `model/list`, agy phiên tạm; không lấy được → danh sách rỗng, thử lại sau 1 phút).
- **Chuyển giao (delta)** `sessions/delta.ts::buildDelta`: các lượt phiên của CLI đó chưa thấy (sau lượt cuối nó nhận; phiên mới chưa resume thì cả chat), nguyên văn mỗi dòng có tác giả (`[turn 3 · codex] …`), lượt dừng giữa chừng có dòng `stopped: <lý do> · changed: <file từ turn_files>`, tối đa 32 000 ký tự (~8k token) giữ phần mới, bọc trong `<silence-chat-context file="…/chat.jsonl">` kèm câu đánh dấu là dữ liệu, không phải lệnh của user. Đặt trước câu user gõ; `chat.jsonl` chỉ lưu `delta_chars`. Chat một CLI không gửi gì thêm, trừ báo việc giao đã mất (dòng dưới).
- **Báo việc giao đã mất (T-122)** `sessions/delta.ts::lostWorkNote`: lõi chết khi AI con đang chạy thì ở lượt kế của AI đã giao việc, phiên được resume nhận thêm khối `<silence-lost-work>` (lượt nào, giao cho AI nào, mục tiêu; đừng chờ, chỉ giao lại nếu còn cần). Khối đứng **sau** câu user gõ và phần đính kèm, vì rewind tìm prompt theo phần đầu (`cutPoint`). AI khác nhận lượt, hoặc phiên mới của cùng AI, đọc việc đó trong delta (`lost when 5ilence restarted …`) nên không nhận khối. Mỗi AI được báo một lần: suy từ `chat.jsonl`, hết báo khi AI đó đã có câu trả lời hoặc lệnh công cụ ở một lượt sau; lượt bị dừng hay lỗi trước khi có gì thì lần mở phiên sau báo lại. Lõi không tự chạy lại việc đã mất.
- Chat mở lại dùng CLI của lượt cuối (`ChatState.cli`); `session.list` trả `backend` = CLI đó. `events.jsonl` `session.backend` có `cli`; tên, đổi tên, xoá, lưu trữ chỉ dùng phiên Claude (`backendSession(recs, "claude")`).
- Rewind/fork trong chat nhiều CLI: không cắt bản ghi của Claude theo số lượt (bản ghi đó chỉ có lượt của Claude); phiên mới nhận các lượt còn giữ qua delta. CLI khác có lượt bị cắt được ghi `link` rỗng.

## Sau mỗi lượt: kiểm chứng

Sau `turn.end{completed}` có file đổi, lõi chạy lệnh trong `verify.yaml` (ưu tiên `~/.silence/projects/<repo>/verify.yaml`, sau đó `.silence/verify.yaml` trong repo) khớp phạm vi file đổi. Fail thì gửi lỗi đã cắt gọn bằng `send`, tối đa 2 lần, rồi báo người dùng. Vòng sửa luôn kiểm lại các file của vòng lỗi trước (`verifyFiles`), kể cả khi bản sửa đưa file về đúng như đầu lượt (snapshot git khi đó không thấy file đổi); trước đây lượt kết thúc im lặng và thẻ treo ở "đang sửa". Adapter không cần biết bước này. "Báo xong sai" (agent nói xong, kiểm chứng fail) được ghi làm số liệu.

Đã làm ở 1.8 (`packages/core/src/verify/verify.ts`, `sessions/manager.ts::afterTurn`):

- **File:** `rules: [{ when: [glob…], run: "<lệnh>", timeout_s? }]` và `pairs: [[a, b]]` (cặp file hợp đồng phải đổi cùng nhau). File của user (`~/.silence/projects/<repo>/verify.yaml`) có thì dùng, không thì dùng của repo.
- **File đổi:** so cây snapshot đầu lượt với cây hiện tại (`git/snapshot.ts::changedSince`, index tạm, bắt cả file mới/xoá và file do shell sửa); không có git thì dùng đường dẫn agent đã write/edit. Không file nào đổi, hoặc không lệnh nào khớp: không chạy gì. Chế độ Ask: không kiểm chứng.
- **Chạy:** mỗi lệnh khớp một lần, theo thứ tự trong file. Lệnh có `;` được tách ở cấp ngoài cùng và chạy lần lượt, dừng ở phần đầu tiên hỏng (PowerShell 5.1 trả về trạng thái của phần cuối nên `a; b` sẽ che lỗi của `a`). Windows dùng PowerShell, nơi khác `sh`. Timeout mặc định 600 giây. Output giữ phần cuối 6000 ký tự, đã che secret.
- **Lệnh của repo (4d):** lệnh trong `.silence/verify.yaml` của repo đã duyệt và không đổi (`<dataDir>/verify-approvals.jsonl`, theo workspace + nội dung lệnh) thì chạy; lệnh mới hoặc đã đổi đi qua cùng luồng quyền (luật deny, chặn cứng, Bypass) và thẻ hỏi với `source: "verify"`. "Luôn cho phép" ở đây duyệt đúng lệnh đó, không lưu luật Bash (để agent không dùng lại được); không có luật cấm. Không người trông: bỏ qua (`skipped`). File `verify.yaml` của user và file duyệt là mục tiêu `POLICY_TAMPER`.
- **Vòng sửa:** fail thì lõi gửi `[5ilence verify] …` kèm lệnh và output lỗi, tối đa `MAX_FIX_ROUNDS` = 2; mỗi vòng kết thúc thì kiểm lại. `done` chỉ gửi khi kiểm chứng xong.
- **Sự kiện** `session.event` `verify` (protocol 0.1.21): `{ ok, round, final, source, changed, checks: [{ command, ok, skipped?, exit_code?, ms, output }] }`. Ghi event log (`verify`) và audit (`verify`, `verify.approve`).

## Sau kiểm chứng: review tự động (T-103.8, ADR 0007 Decision 7)

`session.prompt` nhận `auto_review?` (`off` | `large` | `every`; thiếu = `off`) và `reviewers?: { cli, model, effort? }[]` (T-133: AI review của chat, tối đa 3, `model` bắt buộc và không phải `""`/`auto`; trống hoặc thiếu = không review; chọn là đồng ý gửi code). Studio main đổi id model Claude của reviewer như `session.create` (`coreRoute.ts::coreReviewers`). Code: `review/auto.ts` (luật, `parseReviewers`, `mergeFindings`, prompt, đọc câu trả lời), `sessions/manager.ts::reviewTurn` / `closeReview` / `noteQuota`, `git/snapshot.ts::turnDiff`.

- **Khi nào:** kiểm `verify.yaml` của lượt xanh (hoặc không có lệnh nào), work mode Agent, chưa review trong lượt, user không bấm Dừng. `shouldReview`: `large` = ≥ 3 file hoặc ≥ 100 dòng (không đếm `isGenerated`: file lock, `dist/`, `build/`, `*.min.*`…); chỉ `*.md` thì không; không có bản chụp đầu lượt (không git) → `skipped no_git` khi lượt có sửa file; file `isSecret` → `skipped secret`, không gửi gì. Mỗi reviewer: CLI không có → `skipped unavailable`; đang hết quota (lõi nhớ báo cáo `quota` cuối của từng CLI, từ chat lẫn AI phụ; `exhausted` tới `resets_at`, không có thì 1 giờ, `ok` thì xoá) → `skipped quota`; AI phụ lần trước báo chưa cài / chưa đăng nhập (T-173, lõi nhớ 5 phút, lượt chat chính của CLI đó xong `completed` thì xoá) → `skipped not_installed` / `skipped login`; rồi mới trừ lượt ngày, quá 20 lần chạy reviewer/ngày (`<dataDir>/review-count.json`) → `skipped daily_limit`. Không reviewer nào chạy → `skipped` (lý do của reviewer đầu). Review không tính vào lượt `delegate`. `delegate` tới AI đang hết quota hoặc vừa biết chưa cài / chưa đăng nhập thì trả lỗi ngay (nêu lý do, giờ hồi quota), không khởi động AI, không tính lượt giao (`notReady`, T-173).
- **Ai review:** đúng các AI của chat, mỗi AI một phiên mới riêng (`runSide` với `model`/`effort` đã chọn, mã `<id>.<k>` khi nhiều), chạy song song. AI lỗi / hết giờ / hết quota → phần của nó `failed` (lý do `timeout`, `quota`, `not_installed` khi `start` ném `CliNotFoundError`, `login` khi CLI báo lỗi `auth_required`, còn lại chữ lỗi của CLI), các AI khác chạy tiếp; không có AI đứng thay. Góp ý gộp bằng `mergeFindings` (tối đa 5 mỗi AI, 10 tất cả, bug trước), mỗi mục có `by`.
- **Reviewer:** `runSide` (Ask, không công cụ của lõi, không hỏi user, 5 phút, quota hết → hỏng). Nhận câu user nhờ (nguyên văn) + diff của lượt (≤ 32k ký tự). Trả khối JSON `findings` (tối đa 5; `bug` phải có `test {file, code, command}`, thiếu thì thành `risk`).
- **Người viết:** lõi gửi `writerPrompt` (đánh dấu là dữ liệu, không phải lệnh của user) bằng `send`, như vòng sửa của kiểm chứng (không ghi thành `user`); người viết trả khối JSON `decisions`. Lượt đó kết thúc thì kiểm chứng chạy lại (tối đa 2 vòng sửa), rồi `closeReview`: `parseDecisions`, `testTampered` (test giữ lại phải chứa nguyên văn test của reviewer), ghi `review_decision`. Không review lần hai. Lượt sửa dừng sớm (Dừng, lỗi, hết lượt) vẫn đóng thẻ, quyết định là `unknown`; user bấm Dừng trong lúc review thì lượt kết thúc `interrupted`. `review.stats` lấy đánh dấu cuối cùng của mỗi phát hiện.
- **Sự kiện** `review`: `{ id, phase: running | fixing | done | skipped | failed, reviewers?: { cli, model, phase: running | done | skipped | failed, reason?, findings?, raw? }[], reason?, findings?: ReviewItem[] (có by?), raw? }`; `running` gửi lại mỗi khi một AI xong mà còn AI đang chạy; `failed` khi không AI nào trả lời; `done` gửi trước `done` của lượt. `reviewer` / `cross` / `fallback` chỉ còn ở thẻ cũ. Audit: `review` (một dòng mỗi AI chạy, có `reviewer`, `model`), `review.decision` (mỗi mục có `reviewer`), `review.skip`, `review.feedback` (reviewer của chính mục đó).
- **RPC:** `review.feedback { session_id, review_id, n, verdict }`; `review.stats` → tổng và theo chiều `writer→reviewer` (từ audit).
- **Giới hạn đã biết:** "test đỏ trước khi sửa" do người viết báo, lõi không tự chạy; chỉ xét diff của một lượt.

## Hàng đợi, song song, quota

- Mỗi lượt là một **job**: `interactive`, `background`, `scheduled`. Ưu tiên `interactive` > `scheduled` > `background`.
- Giới hạn chạy cùng lúc theo tài khoản backend, mặc định 1–2 cho Claude Pro (chỉnh trong Settings). Chat không bị xếp sau việc nền.
- **Cô lập:** mỗi session song song và mỗi job nền chạy trong một git worktree riêng. Job không người trông chạy trong container (giai đoạn 3).
- **Đã làm ở 1.11** (`packages/core/src/worktrees/worktrees.ts`, `sessions/manager.ts`): `session.create { worktree: "auto" | "on" | "off" }` (mặc định `auto`). `auto` (T-228): chat đọc thẳng ở checkout chính; lệnh đầu tiên sẽ đổi checkout bị dừng mềm (`docs/security/permissions.md` → Thứ tự quyết định), CLI kết thúc lượt, lõi tạo worktree (lý do `write`), mở lại phiên CLI ở đó bằng resume (không resume được thì phiên mới kèm cả chat và câu user của lượt), chụp lại bản chụp đầu lượt trong worktree, ghi `session.move`, phát sự kiện `worktree_split { folder, worktree }` rồi gửi tin "làm tiếp" (mở đầu `<silence-continue>`: rewind/fork không đếm là câu user gõ) — tất cả trong cùng một lượt, client chỉ thấy một `done`. Cấu hình repo của worktree được duyệt theo checkout chính khi không có mục mới, không thì CLI ở worktree chạy không nạp cấu hình repo. Tách hỏng → `error` (`worktree_split_failed`), lượt kết thúc, chat ở lại checkout chính, lượt sau thử lại. Hoàn tác code không lùi qua lượt tách (bản chụp trước đó là của checkout chính). `on` luôn tách lúc tạo (`forced`); `off` không tách. `other_running` / `dirty` là lý do của Auto cũ (trước T-228), chỉ còn ở chat cũ. Worktree nằm ở `%LOCALAPPDATA%/silence/worktrees/<project>/<YYYYMMDD-HHMM-xxxx>` (`SILENCE_WORKTREES` để đổi), nhánh `silence/<tên>` từ HEAD của checkout chính (không mang thay đổi chưa commit). Có file `.worktreeinclude` ở gốc repo (cú pháp gitignore, như Claude Code) thì file bị gitignore khớp mẫu được chép sang worktree mới, vd `.env` (T-228.1, `copyIncluded`); thư mục bị ignore không khớp mẫu (`node_modules`) không bị quét; thư viện không tự cài. Kết quả `session.create` có `worktree { path, branch, base, reason }`. `worktree.status` → `{ worktree, files: [{ path, added, removed, isNew? }], commits }`; `worktree.merge` commit phần còn lại trong worktree rồi `git merge --no-ff` vào nhánh base của checkout chính (đang ở nhánh khác thì từ chối; xung đột thì `merge --abort`, trả danh sách file); `worktree.discard` đóng session, xoá worktree và nhánh. Đóng chat không xoá worktree; xoá chat thì dọn worktree khi không còn việc dở (mục `session.delete` ở trên, T-146). Công tắc của chat ghi ở `session.start.worktree` (T-228.2; log cũ không có = `off`), nên chat mở lại sau khi khởi động giữ đúng công tắc; bản sao (`session.fork`) của chat ở checkout chính kế thừa công tắc, của chat ở worktree thì dùng chung worktree đó. Chat chuyển thư mục giữa chừng ghi `session.move { cwd, turn, from }` vào `events.jsonl`; thư mục hiện tại của chat (mở lại, `session.list` → `workspace`, xoá chat) là `session.move` mới nhất, không có thì `session.start`.
- **Giới hạn và hàng đợi (1.11):** `core.set_limit { max }` (1–4, mặc định 2, từ Settings → Chung). Lượt vượt giới hạn vào hàng đợi FIFO: `session.prompt` trả `{ queued: true }`, sự kiện `trace` `queued { position, limit }`, rồi `dequeued` khi bắt đầu. Huỷ lượt đang chờ thì kết thúc ngay bằng `done { stop: "interrupted" }`. `session.running` → `{ count, jobs }`: số chat có lượt đang chạy, đang chuẩn bị hoặc đang xếp hàng, và số việc vắng mặt đang chạy hoặc đang được giao (T-007, T-280.9; chỉ main của Studio gọi, khi thoát từ khay; không qua renderer, không cho client từ xa).
- **Nạp lại trang Studio (T-213):** mọi thông báo `session.event` có `seq`: số tăng dần chung cho cả lõi, theo thứ tự gửi. `session.pending {}` (chỉ client cục bộ) → `{ seq, running: [{ session_id, started_at }], cards: [{ session_id, event }], plans: [{ session_id, markdown }], modes: [{ session_id, mode }] }`: các chat của chính client đó có lượt của user đang chạy hoặc xếp hàng (tóm tắt không tính; `started_at` ms), và thẻ quyền / câu hỏi còn chờ, cũ trước, đúng sự kiện đã gửi (thẻ đếm ngược trả số giây còn lại). `seq` = số của sự kiện cuối đã gửi lúc chụp: sự kiện client nhận có `seq` ≤ số này đã nằm trong câu trả lời, lớn hơn là mới hơn. `plans` (T-214): plan đã hiện (`plan`) mà chưa được trả lời; lõi quên nó khi nhận lượt mới (gồm bấm "Approve plan" và tin từ điện thoại), khi tua lại hội thoại (tua riêng code thì giữ) hoặc tóm tắt, và khi đóng chat. Lõi khởi động lại thì mất. `modes` (T-216): chế độ làm việc (`agent` / `plan` / `ask`) lõi đang giữ cho từng chat của client đó.
- **Không người trông:** lệnh Risk Engine xếp `ask` thành `deny` với lý do "cần người duyệt, đã ghi lại"; UI liệt kê để duyệt và chạy lại.
- `quota{exhausted}`: dừng nhận job mới tới `resetsAt` (không có thì hỏi người dùng); job đang chạy bị cắt đánh dấu "dở".
- `rate_limited` có `retryAfterMs`: thử lại tối đa 3 lần, lùi dần.
- `quota{warning}`: không chạy job `background` mới; chat vẫn chạy.
- **Lịch:** lượt lỡ do máy ngủ chạy bù một lần khi thức dậy.
