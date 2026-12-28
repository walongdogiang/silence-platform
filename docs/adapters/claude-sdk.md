---
description: Adapter riêng của Claude trong lõi TS — ánh xạ Backend sang Agent SDK (query, PreToolUse, canUseTool, settingSources), test cần xác minh; bảng backend khác (Codex, agy).
type: spec
status: draft
---
# Adapter Claude và các backend sau

Interface `Backend`: [protocol.md](protocol.md). Quyết định: [ADR 0004](../adr/0004-backend-adapters.md), [ADR 0007](../adr/0007-multi-ai-orchestration.md).

Agent SDK là **adapter riêng của Claude**, một trong nhiều adapter của lõi (ADR 0007): những gì chỉ Claude có (kho chat của Claude, `getContextUsage`, `~/.claude/settings.json`) nằm trong adapter này, không thành sự thật chung của lõi.

Nguồn: tài liệu Agent SDK TypeScript tại `code.claude.com/docs/en/agent-sdk/` (overview, permissions, hooks, typescript, sessions, cost-tracking), đọc ngày 2026-11-18. Ô ghi **[chưa xác minh]** là chưa thấy trong tài liệu hoặc cần test thật trên Windows.

## Tiến trình

- Adapter là module trong `packages/core` (ví dụ `core/src/backends/claude/`), phụ thuộc `@anthropic-ai/claude-agent-sdk` khoá phiên bản. Không có sidecar riêng: lõi gọi SDK trực tiếp, mỗi `query()` tự sinh một tiến trình Claude Code.
- SDK kèm binary Claude Code dạng optional dependency theo nền tảng; `pathToClaudeCodeExecutable` chỉ dùng khi thiếu binary. Binary này **đi sau** bản CLI mới nhất cho tới khi nâng SDK, và model mới chỉ có khi nâng (SDK `0.3.N` kèm Claude Code `2.1.N`).
- **Nâng SDK** (T-331): hook đầu phiên (`scripts/todo-brief.mjs` → `sdkLine`) nhắc khi `claude` trên máy hơn SDK từ 14 bản. Cách làm:
  1. Đổi bản trong `packages/core/package.json` và `SDK_VERSION` (`backends/claude/index.ts`), `pnpm install`.
  2. Trong `packages/core` chạy `SILENCE_LIVE_CLAUDE=1 pnpm exec vitest run claude.live rewind.live`, `SILENCE_LIVE_API_ERRORS=1 … apiErrors.live`, `SILENCE_LIVE_MODELS=1 … models.live -t "Claude:"`, `SILENCE_LIVE_JOB=small … job.live`; trong `apps/studio` (sau khi build) `pnpm exec playwright test --project=live e2e/live/stop.spec.ts`.
  3. `claude.live` đỏ vì công cụ lạ → thêm dòng vào `MAP` hoặc `DISALLOWED` (`toolMap.ts`) và danh sách trong `claude.test.ts`; đỏ vì khác đời model → SDK vẫn chưa đủ mới.
- Lõi chạy bằng Node của Electron (`ELECTRON_RUN_AS_NODE`) hoặc `node` độc lập. SDK cần Node ≥ 18.14. **[chưa xác minh]** SDK chạy ổn dưới `ELECTRON_RUN_AS_NODE` trên Windows, và cách đóng gói binary native (ngoài asar) khi build Studio.
- Kiểm đăng nhập bằng `query.accountInfo()`; chưa đăng nhập thì UI hướng dẫn chạy `claude` rồi `/login`.
- Session tạo ngoài 5ilence (Claude desktop, terminal) đọc bằng `listSessions` / `getSessionMessages`.
- Test adapter bằng luồng `SDKMessage` ghi lại rồi phát lại; không gọi model trong CI.

## Ánh xạ lệnh

| Interface `Backend` | Agent SDK |
| --- | --- |
| `start` | `query({ prompt: AsyncIterable<SDKUserMessage>, options })`, **streaming input** (bắt buộc cho `interrupt`, `setPermissionMode`, `setModel`) |
| `options` cố định | `settingSources: ['user', 'project', 'local']` · `permissionMode: 'default'` · `tools: { type: 'preset', preset: 'claude_code' }` + `disallowedTools` (mục Cấu hình như terminal) · `systemPrompt: { type: 'preset', preset: 'claude_code' }` (hồ sơ, skill và output style cá nhân Claude CLI tự nạp qua `~/.claude`, T-091, T-093; SDK nhận `outputStyle` từ settings user cả khi `systemPrompt` là preset + `append`, đã thử 2026-11-30) · `includePartialMessages: true` · `hooks.PreToolUse` · `canUseTool` · `cwd` · `env` (mục Xác thực) |
| `resume` / `fork` | `resume: backendSessionId`, `forkSession: true`, `resumeSessionAt: atMessageId`. User đã thêm tài khoản Claude (T-227.3): `extraArgs["allow-account-switch"]` khi `resume`, `CLAUDE_CONFIG_DIR` theo tài khoản đang dùng ([accounts.md](../security/accounts.md)) |
| `limits` | `maxTurns`, `maxBudgetUsd` (chi phí do client ước tính) |
| `send` | đẩy `SDKUserMessage` vào hàng đợi input của `query` |
| `interrupt` | `query.interrupt()` |
| `compact` | gửi tin `/compact`; Claude báo `system/compact_boundary` rồi `result` (T-344) |
| `setMode` | `agent` → `setPermissionMode('default')`; `plan` → `'plan'`; `ask` → giữ `'default'`, lõi trả `deny` cho mọi `write`/`edit`/`shell` có tác dụng phụ |
| `setModel` | `query.setModel(model)` + `query.applyFlagSettings({ effortLevel })` (T-132; thiếu effort = `null`, mặc định của Claude Code); lúc start là option `effort` |
| `close` | đang có lượt: `query.interrupt()` trước, chờ tối đa 2 giây (`CLOSE_INTERRUPT_MS`), rồi kết thúc iterable input và `query.close()`. Đóng thẳng thì trên Windows lệnh Claude đang chạy (và có khi cả `claude.exe`) sống tiếp (đo 2026-12-23, T-279). Studio thoát (`close({ quit: true })`): báo dừng cả khi rảnh, để lệnh nền dừng theo; đóng chat, quay lại hay đổi tài khoản thì không đụng lệnh nền |
| `stopBackground` (T-351.3) | `query.stopTask(id)`: kết thúc cả tiến trình; gọi cho lệnh đã xong thì không sao |
| `exited` (T-268) | vòng đọc `query` kết thúc hay ném lỗi mà lõi không gọi `close`. Đã có `init` → nối phiên đó. Chưa có `init`: đang rảnh → mở lại đúng như lúc đầu (giữ điểm cắt của rewind); chết ngay ở tin đầu → phiên mới, vì thường là phiên cũ không nối được (Claude chỉ báo khi có tin đầu, `start` không ném lỗi) |

Không bao giờ dùng `acceptEdits`, `bypassPermissions`, `dontAsk`, `auto`: các mode này cho phép ở bước 4 của thứ tự đánh giá, bỏ qua `canUseTool`.

## Cấu hình như terminal (đích, ADR 0004 Decision 6)

Quyết định 2026-11-28 (T-038): Claude trong 5ilence chạy như Claude trong terminal, harness chỉ cộng thêm. Đã làm ở T-074 (`backends/claude/index.ts`, `env.ts`, `toolMap.ts`; luật quyền `permissions/rules.ts`).

| Chỗ | Đích | Ràng buộc |
| --- | --- | --- |
| `settingSources` | `['user', 'project', 'local']`; từ chối duyệt cấu hình repo → `['user']` | Duyệt cấu hình repo giữ nguyên cho `project`, `local`, `.mcp.json`. Kiểm `apiKeySource` giữ nguyên (chặn `apiKeyHelper` ở bất kỳ file nào) |
| Luật quyền | Risk Engine đọc thêm luật trong file settings của Claude ([permissions.md](../security/permissions.md)) | Luật allow của Claude bỏ qua `canUseTool` nhưng không bỏ qua hook, nên Risk Engine vẫn quyết mọi lệnh gọi |
| `tools` | preset `claude_code`; `disallowedTools` = bảng `DISALLOWED` trong `toolMap.ts` (Cron*, `RemoteTrigger`, `PushNotification`, `SendToProject*`, `DesignSync`, `Artifact*`, `SavePlugin`, `EnterWorktree`/`ExitWorktree`), mỗi tên một lý do; connector `mcp__claude_ai_*` bị hook từ chối theo tiền tố (`disallowedReason`) | Token tạo cache (Haiku, lượt "ok"): preset 29.0k so với 25.7k của 15 tool cũ. Tool lạ vẫn qua hook → `ask`. Mọi tool của preset có dòng trong `MAP` hoặc `DISALLOWED` (test) |
| `env` | giữ toàn bộ `process.env`, bỏ `AUTH_VARS`, tiền tố `CLAUDE_CODE_`, `CLAUDE_AGENT_SDK_`, `CLAUDE_PREVIEW_`, `ELECTRON_`, `MCP_` và tên `CLAUDECODE`, `CLAUDE_PID`, `CLAUDE_EFFORT`; giữ `CLAUDE_CODE_GIT_BASH_PATH`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS` (`env.ts`) | Chạy trong Claude desktop có ~35 biến của app chủ nên bỏ theo tiền tố. Test bảng biến + test sống: `init.tools` không có tool của app chủ |

`AskUserQuestion`: hook chờ câu trả lời của người dùng (sự kiện `question` → `session.answer`) rồi trả `allow` + `updatedInput: { questions, answers }`; `canUseTool` không được gọi (spike 2026-11-28 #13). Nhãn có đuôi "(Recommended)" được lõi bỏ đuôi và đánh dấu `recommended` (`markRecommended`, T-171); câu trả lời gửi lại Claude là nhãn đã bỏ đuôi. Không cần biến bật tool. `EnterPlanMode` chỉ qua hook (`kind: plan`, Risk Engine cho phép); SDK báo `system/status { permissionMode: "plan" }`, adapter phát `mode` (#14).

## Duyệt tool call

Thứ tự đánh giá theo tài liệu (trang permissions): **1. hook → 2. deny rule → 3. ask rule → 4. permission mode → 5. allow rule → 6. `canUseTool`**. Hook `deny` có hiệu lực cả khi `bypassPermissions`. Hook `allow` **không** bỏ qua deny rule và ask rule. Nhiều hook trả khác nhau thì `deny` > `defer` > `ask` > `allow`. `canUseTool` **không** được gọi khi allow rule hoặc permission mode đã cho phép.

Hệ quả: chỉ hook `PreToolUse` thấy được **mọi** lệnh gọi, kể cả khi `.claude/settings.json` của project có allow rule. Cổng Risk Engine phải ở hook.

| Phương án | Cách chạy | Đánh giá |
| --- | --- | --- |
| **a.** Hook gọi `decide`. Lõi trả `allow`/`deny`/`modify` ngay; khi cần hỏi thì trả `ask`, hook trả `permissionDecision: 'ask'`, SDK chuyển sang `canUseTool`, adapter gọi lại lõi để hỏi | Đúng như mô tả ban đầu | Phụ thuộc việc hook `ask` có luôn dẫn tới `canUseTool` không **[chưa xác minh]**. Hai lượt hỏi lõi cho một lệnh gọi |
| **b. (chọn)** Hook gọi `decide` và **chờ** lõi quyết xong, kể cả lúc lõi hỏi người dùng; hook chỉ trả `allow`/`deny`/`allow + updatedInput`. Lõi lưu kết quả theo `tool_use_id`. `canUseTool` (do ask rule của project, hoặc SDK tự hỏi) tra kết quả đã lưu; không có thì gọi `decide` | Một nơi quyết, không dựa vào ngữ nghĩa của hook `ask`. Ask rule của project không gây hỏi hai lần | Hook phải chờ được lâu: cần đặt `timeout` lớn cho matcher **[chưa xác minh giá trị mặc định và giới hạn]** |
| c. Chỉ `canUseTool`, `settingSources: []` | Đơn giản | Mất `CLAUDE.md`, skill, `.mcp.json` của project; allow rule truyền qua option vẫn bỏ qua callback. Loại |

Đầu ra hook (kiểu `HookJSONOutput`): `hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' | 'deny' | 'ask' | 'defer', permissionDecisionReason, updatedInput }`. `canUseTool` trả `{ behavior: 'allow', updatedInput? }` hoặc `{ behavior: 'deny', message, interrupt? }`; không bao giờ trả `null` (tool call sẽ treo).

Từ chối kèm dừng lượt (`Decision.interrupt`, lõi trả cho mọi lệnh tới sau khi bấm Dừng): Claude không gọi `canUseTool` sau khi hook đã `deny`, nên hook trả thêm `continue: false, stopReason` (T-112). Chạy thật (Claude Code `2.1.327`, Haiku, 2026-12-07): lượt kết thúc ngay với `result` (`stop_reason: tool_use`), không có lượt gọi model nào nữa; lệnh gọi song song trong cùng tin vẫn qua hook (cũng bị từ chối); lượt kế tiếp chạy bình thường. Adapter báo lượt đó `interrupted`.

Ngoại lệ đã biết: lệnh xoá đường dẫn hệ trọng (`rm`/`rmdir` vào critical path) không được duyệt bởi hook `allow`. Ngoại lệ này chỉ chặt hơn, không lỏng hơn.

## Kết quả spike (2026-11-19)

SDK `0.3.327` (kèm Claude Code `2.1.327`), Windows 10, phiên đăng nhập Claude Pro, model Haiku, chạy bằng Node 20.20 và bằng Electron 33.4 (`ELECTRON_RUN_AS_NODE`, Node 20.18). Script spike nằm ngoài repo (thư mục tạm), không merge.

| # | Câu hỏi | Kết quả |
| --- | --- | --- |
| 1 | Project có `"allow": ["Bash(*)", "Edit", "Write", "Read"]`, hook còn thấy mọi lệnh gọi? | **Có.** Hook nhận `Bash`, `Write`, `Skill` |
| 2 | Tool call trong subagent có qua hook? | **Có.** Lệnh gọi `Agent` và `Read` của subagent đều qua hook; lệnh của subagent có `agent_id` |
| 3 | Hook chờ lâu có bị huỷ? | Với `timeout: 600` trên matcher, hook chờ **70 giây** rồi `allow`, lệnh chạy bình thường. Chưa thử 5 phút |
| 4 | Lõi chết giữa chừng thì lệnh bị từ chối? | Chưa thử (cần lõi thật) |
| 5 | Hook dạng lệnh trong `.claude/settings.json` của project có chạy khi headless? | **Không chạy** (thư mục chưa trust). Vẫn giữ bước duyệt cấu hình repo vì `.mcp.json`, `env`, `apiKeyHelper` chưa thử |
| 6 | Hook trả `allow` thì có bị hỏi thêm / gọi `canUseTool`? | **Không**, cả khi có lẫn không có allow rule trong project. Không hỏi hai lần |
| 7 | Lệnh slash của project chạy shell ngoài hook? | Chưa thử |
| 8 | `plugins` cục bộ nạp skill khi `settingSources: ['project']`? | **Có.** Skill hiện tên `spike-plugin:spike-skill`, model gọi qua tool `Skill` (cũng qua hook) |
| 9 | `updatedInput` của hook có đổi được lệnh? | **Có.** `echo spike-ok` thành `echo modified-by-hook` |
| 10 | Đăng nhập | `apiKeySource: "none"` khi dùng phiên Pro, không cần biến môi trường nào |

**Phát hiện cần xử lý trong adapter:**
- **Môi trường kế thừa làm lọt tool của app chủ.** Chạy từ trong app Claude desktop, session SDK thấy thêm tool `Artifact…` của app đó. Cách xử lý lúc spike: dựng `env` từ **danh sách cho phép**. Từ 2026-11-28 đổi sang giữ toàn bộ, chỉ bỏ biến của app chủ (mục Cấu hình như terminal).
- **Tool theo tài khoản vẫn có dù chỉ nạp `project`:** connector claude.ai (`mcp__claude_ai_*`), `CronCreate`, `RemoteTrigger`, `SendToProject`, `PushNotification`… Cách xử lý lúc spike: truyền `tools` là danh sách rõ ràng. Từ 2026-11-28 đổi sang preset + `disallowedTools` cho đúng các tool này (mục Cấu hình như terminal).
- **Mỗi session mới tốn khoảng 40k token tạo cache** (system prompt + định nghĩa tool). Thu gọn danh sách tool giảm con số này; tái dùng session (resume) rẻ hơn mở mới.
- **Kiểu message mới** ngoài tài liệu: `system/task_summary`, `system/thinking_tokens`, `system/post_turn_summary`, `system/background_tasks_changed`, `system/task_started|progress|updated|notification`; `system/init` xuất hiện lại khi có subagent. Adapter bỏ qua kiểu không biết, không lỗi.
- **Lệnh nền** (T-351.3, đo với 2.1.358, 2026-12-27): `background_tasks_changed` là **cả** danh sách, tới trước `task_started` của lệnh mới và sau `task_notification` (`completed` / `failed` / `stopped`) của lệnh vừa xong, cả khi không có lượt. `task_started.tool_use_id` nối về lời gọi có dòng lệnh. `start_time` của từng lệnh có trong tin nhưng không có trong kiểu của SDK. `ambient` là việc riêng của Claude, bỏ. Lệnh nền xong thì Claude tự chạy thêm một lượt để nói về nó.
- **`electron.exe` trên Windows** là app giao diện nên không in ra console; lõi chạy dưới Electron phải giao tiếp qua pipe/MessagePort, không dựa vào stdout của console.

Test còn lại (4, 7, và chờ 5 phút) làm trong PR adapter thật.

### Spike 2026-11-28 (T-074)

SDK `0.3.327` / Claude Code `2.1.327`, Windows 10, Pro, Haiku. Lặp lại bằng `SILENCE_LIVE_CLAUDE=1 pnpm exec vitest run claude.live` (`packages/core/src/backends/claude/claude.live.test.ts`, mặc định skip).

| # | Câu hỏi | Kết quả |
| --- | --- | --- |
| 11 | `init.tools` của preset khi chạy trong Claude desktop, env kế thừa | Có `Artifact`, `ArtifactComments`, `ArtifactData` của app chủ. Bỏ biến app chủ thì hết |
| 12 | Preset trong 5ilence so với `claude -p` trong terminal | Giống nhau trừ: `-p` không có `AskUserQuestion`, `EnterPlanMode`, `ExitPlanMode` (headless), có connector `mcp__claude_ai_*`. Preset (Windows): `Task AskUserQuestion Cron* DesignSync Edit EnterPlanMode EnterWorktree ExitPlanMode ExitWorktree Glob Grep ListAgents NotebookEdit PowerShell PushNotification Read RemoteTrigger ReportFindings ScheduleWakeup SendMessage SendToProject SendToProjectContext Skill TaskStop ToolSearch WebSearch Write` |
| 13 | `AskUserQuestion` trả lời thế nào | Hook trả `allow` + `updatedInput { questions, answers: { "<câu hỏi>": "<nhãn>" } }` → tool trả "Your questions have been answered…", model dùng đúng câu trả lời. `canUseTool` không được gọi |
| 14 | `EnterPlanMode` đi đường nào | Qua hook (input `{}`), không qua `canUseTool`; sau đó `system/status { permissionMode: "plan" }` |
| 15 | Token tạo cache | Preset 29.0k, 15 tool cũ 25.7k (lượt "ok", Haiku) |

### Nâng lên 0.3.358 (T-331, 2026-12-25)

SDK `0.3.358` / Claude Code `2.1.358`, Windows 10, so với `0.3.327` / `2.1.327`:

- **Model:** `opus` là Opus 5.6, `sonnet` là Sonnet 5.6, như CLI 2.1.354 trên máy; Opus 5.5 và Sonnet 5.5 có dòng riêng. `default` vẫn là Opus 5.5.
- **Công cụ mới:** `McpTaskCheck` (bật), `SavePlugin` (tắt: tải plugin lên tài khoản claude.ai). `DesignSync` không còn trong danh sách (dòng tắt vẫn giữ); các công cụ khác của bản cũ vẫn có.
- **Giữ nguyên:** hình dạng tin lỗi API (`apiErrors.live`), quay lại và fork, chat tạo bằng bản cũ vẫn `resume` được.

## Duyệt cấu hình repo

Hook dạng lệnh trong `.claude/settings.json` và server trong `.mcp.json` chạy tiến trình **ngoài** tool call, nên hook `PreToolUse` không thấy. Spike cho thấy hook dạng lệnh của project **không** chạy khi headless trong thư mục chưa trust; `.mcp.json` và `env` chưa thử, nên vẫn duyệt. Trước `start`, lõi đọc các file này (kể cả `env`, `apiKeyHelper` trong settings và lệnh slash của project). Nếu có hook hoặc MCP server chưa duyệt (so theo hash nội dung), lõi hỏi người dùng. Từ chối thì không mở session với `settingSources: ['project']`.

Đã làm ở 1.6 (`packages/core/src/repoConfig/review.ts`):

- **Mục được liệt kê:** trong `.claude/settings.json` và `.claude/settings.local.json` (nạp qua `local`, T-074) có `hooks` (từng lệnh/URL), từng biến `env`, `apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `otelHeadersHelper`, `statusLine`, `fileSuggestion`, `enabledPlugins`, `extraKnownMarketplaces`, `enableAllProjectMcpServers`, `enabledMcpjsonServers`, `mcpServers`. Trong `.mcp.json` có từng server (lệnh + tên biến env). Trong `.claude/commands/**/*.md` và `.claude/skills/**/*.md` có mỗi `` !`lệnh` ``. File JSON hỏng được liệt kê dạng `invalid`.
- **Hash:** sha256 của danh sách mục, nên sửa vô hại (quyền, model, định dạng, thời hạn của hook) không làm hỏi lại. Phần thẻ không hiện hết cũng tính vào (`RepoItem.digest`): đuôi của lệnh dài hơn 300 ký tự, giá trị biến môi trường của máy chủ MCP (thẻ chỉ hiện tên), trường khác của hook và máy chủ, file JSON hỏng. Bản duyệt cũ có các phần đó thì hỏi lại một lần. Bản duyệt lưu theo workspace ở `<dataDir>/repo-config-approvals.jsonl`; `repo_config.approve` chỉ nhận hash khớp với nội dung trên đĩa lúc đó.
- **`session.create`:** chưa duyệt thì trả lỗi JSON-RPC `-32010` (`REPO_CONFIG_REVIEW`) kèm `data.review`. Client duyệt (`repo_config.approve`) rồi gọi lại, hoặc gọi lại với `repo_config: "ignore"`: khi đó adapter dùng `settingSources: ['user']`, không nạp `CLAUDE.md`, skill, hook, MCP, `.claude/settings.local.json` của repo. Không người trông thì tự chạy kiểu `ignore` và ghi audit.
- **Mỗi lượt:** lõi quét lại; cấu hình đổi sang nội dung chưa duyệt thì `session.prompt` trả `-32010`, lượt không chạy.
- **Studio:** main (`apps/studio/src/main/repoReview.ts`: `callReviewed`, `ReviewBroker`) nhờ renderer hiện thẻ trong app (`RepoTrustCard.tsx`, T-116; spec `docs/frontend/layout.md` → Duyệt cấu hình repo) với Cho phép / Chạy không dùng cấu hình repo / Huỷ; giữa session chỉ có Cho phép / Huỷ. Main chỉ nhận câu trả lời từ cửa sổ chính, cho đúng id đang chờ, lựa chọn không hợp lệ tính là Huỷ; không có cửa sổ hoặc cửa sổ tải lại thì Huỷ.

## Ánh xạ tool Claude → tên trung lập

| Tool Claude | `kind` | `name` (Risk Engine) |
| --- | --- | --- |
| `Read`, `NotebookRead` | read | `read` |
| `Glob`, `Grep`, `LS` | search | `glob`, `grep` |
| `Write` | write | `write` |
| `Edit`, `MultiEdit`, `NotebookEdit` | edit | `edit` |
| `Bash`, `BashOutput`, `KillShell` | shell | `shell` (lệnh lấy từ `input.command`) |
| `WebFetch`, `WebSearch` | fetch | `web_fetch`, `web_search` |
| `Task` / `Agent` | agent | `subagent` |
| `TodoWrite`, `ExitPlanMode` | internal / plan | tự cho phép, có ghi log |
| `McpTaskCheck` (từ 2.1.358; hỏi máy chủ MCP về một việc chạy nền) | internal | `proc_logs`; kết quả do máy chủ MCP viết nên lượt bị taint |
| `mcp__silence__<tool>`, `<tool>` là công cụ lõi đã đưa cho phiên và hook báo `mcp_server.source` = `sdk` (hoặc không báo) | agent | `<tool>` (`delegate`, `browser_open`…) |
| `mcp__silence__…` khác (máy chủ của user hay repo tên `silence`, `silence__x`) | — | từ chối luôn, không hỏi, không qua `decide` (`toolMap.ts::reservedNameReason`, T-267) |
| `mcp__<tên>__<tool>` của máy chủ dùng chung (T-379.3): hook báo `source` = `sdk` và tên nằm trong danh sách | mcp, có `mcp.shared` | giữ nguyên |
| cùng tên đó nhưng nguồn khác, hoặc không báo nguồn | — | từ chối kèm lý do (`claude/sharedMcp.ts::takenName`) |
| `mcp__<server>__<tool>` | mcp | giữ nguyên |
| tên khác | other | Risk Engine coi là `ask` |

Máy chủ `silence` trong `.mcp.json` **cùng tồn tại** với máy chủ của lõi và mang đúng tiền tố `mcp__silence__` (chạy thật 2026-12-22): trước T-267, công cụ của nó được chấm như công cụ của lõi (`kind: "agent"`, kết quả không taint). Trùng cả tên công cụ thì Claude dùng bản của lõi. Hook luôn kèm `mcp_server: { name, source }`: lõi là `sdk`, `.mcp.json` là `project`.

Danh sách tool thật lấy từ `system/init.tools` mỗi session. Spike thấy thêm `PowerShell` (kind `shell`), `Skill` (`internal`, nhưng nội dung skill có thể dẫn tới tool khác nên vẫn ghi log), `Agent` (tên mới của `Task` trong hook), `EnterWorktree`/`ExitWorktree`, `Monitor`, `ToolSearch`. Không thấy `WebFetch`, `LS`, `MultiEdit`, `TodoWrite` trong bản `2.1.327`.

## Diff, snapshot, sandbox

- **Diff:** với `write`/`edit`, lõi đọc file hiện tại và áp `old`→`new` ngay trong `decide` để có thẻ diff trước khi ghi. Chế độ Ask/Allowlist: thẻ diff là câu hỏi. Chế độ Cân bằng: tự chạy, thẻ có `applied: true`, không có nút hoàn tác từng file (CLI cũng không có); muốn quay lại thì dùng rewind.
- **Rewind, fork (chốt 2026-11-28, T-006; làm ở T-032.3; trả file chuyển sang lõi ở T-103.11):** cắt hội thoại trong phiên Claude, như `/rewind` của CLI. Adapter bật `extraArgs: { "replay-user-messages": null }`; **không** bật `enableFileCheckpointing` nữa: file do lõi trả cho mọi CLI (`sessions/rewindCode.ts`, bản chụp git đầu/cuối lượt + bản ghi `turn_files` trong `chat.jsonl`).
  - Điểm cắt: lõi đọc transcript (`getSessionMessages`), lấy tin user gõ thứ `keep_user_turns` (bỏ tin chỉ có tool_result và tin harness chèn), so `text` với đầu tin (lõi có thể nối thêm ngữ cảnh); `sessions/rewind.ts` → `cutPoint`. Không khớp → từ chối, không cắt nhầm.
  - `session.rewind`: đóng query, mở lại với `resume` + `resumeSessionAt` = uuid mục ngay trước tin bị bỏ (cắt ở tin đầu → phiên Claude mới). Live test 2026-11-30: sau đó `getSessionMessages` chỉ còn các tin trước điểm cắt và tin mới; Claude không nhớ lượt bị bỏ. Từ lúc cắt tới khi Claude báo `ready` (tin kế tiếp), `chat.jsonl` không nối với phiên Claude (`link` rỗng): app tắt giữa lúc đó thì lần sau mở phiên mới kèm các lượt còn lại, không nối tiếp phiên còn đủ các lượt đã bỏ (T-381).
  - Trả code (`code: true`): lõi làm, không qua Claude; file sửa lại sau AI (xung đột) không bị ghi khi user chưa chọn (T-103.11).
  - `session.fork`: chat lõi mới cùng thư mục/mode/model/quyền (không tách worktree), `resume` + `forkSession: true` (+ `resumeSessionAt` khi cắt). Lõi chép `chat.jsonl` tới điểm cắt sang chat mới (T-103.11).
  - Chưa có so với CLI: "Restore code" (chỉ code), "Summarize from here / up to here".
- **Tên chat, model, ngữ cảnh:** lấy của Claude — tên từ `listSessions()` (`summary`: tên tự đặt, tên Claude tự sinh, hoặc câu đầu), đổi tên bằng `renameSession()`; danh sách model từ `supportedModels()`; không tự gọi model để đặt tên, không giữ danh sách model riêng.
- **Sandbox (không tự dựng):** khi tương tác, bật option `sandbox` của SDK với `failIfUnavailable: true` trên macOS/Linux/WSL2. Theo tài liệu sandboxing, Claude Code **không** có sandbox trên Windows native: ở đó dựa vào Risk Engine cộng snapshot. Sandbox của Claude chỉ bọc Bash, không bọc Edit/Write. Việc không người trông chạy trong container (giai đoạn 3), không dùng `silence-sbx`.

## Xác thực, usage, quota

- `env` của SDK **thay thế** môi trường tiến trình con chứ không gộp. Adapter dựng `env` từ môi trường hiện có (đích: toàn bộ, trừ biến của app chủ), **bỏ** `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK`/`_VERTEX`/`_FOUNDRY`. Ở chế độ không tương tác, API key luôn được ưu tiên nếu có.
- `.claude/settings.json` của project có thể đặt `apiKeyHelper` hay `env`. Lõi kiểm `apiKeySource` trong `system/init`: phiên đăng nhập Pro cho `"none"` (đã xác minh); khác giá trị đó thì báo `auth_required` ("credential source …"), tự kết thúc lượt (`turn.end error`) và đóng session, bỏ qua mọi tin Claude còn gửi (T-253).
- `usage`: lấy từ `result.usage` và `total_cost_usd`. Tài liệu ghi rõ đây là **ước tính phía client** → `usd_kind: 'estimate'`. Với gói Pro, con số này chỉ để tham khảo.
- `quota`: từ `rate_limit_event.rate_limit_info` và `SDKAssistantMessage.error` (`rate_limit`, `billing_error`, `overloaded`, `authentication_failed`). Hình dạng thấy trong spike: `{ status: "allowed" | "allowed_warning" | "rejected", resetsAt (giây epoch), rateLimitType: "five_hour" | "seven_day", utilization (0–1), surpassedThreshold, unifiedWindows: { five_hour: { utilization, resetsAt, status }, seven_day: { … } }, overageStatus, isUsingOverage }`. Lõi lấy cửa sổ có `utilization` cao nhất làm trạng thái quota. `rejected` → `exhausted` và lượt kết thúc `quota` (Claude vẫn gửi `result.success` với câu trả lời là lời báo hết hạn mức); `rejected` kèm `isUsingOverage: true` → `warning`, lượt chạy tiếp (T-103.7; hành vi thật khi hết quota chưa kiểm). `SDKAPIRetryMessage` (`api_retry`): xem mục dưới.
- `turn.end`: từ `result.subtype` (`success`, `error_max_turns`, `error_max_budget_usd`, `error_during_execution`) và `stop_reason`. `success` kèm `is_error: true` trong lượt đã báo `auth_required` hoặc `rate_limited` (T-253), hoặc lượt chết vì mất mạng hay quá tải (T-305, mục dưới) → `error`, nên không chạy kiểm hay review. Lỗi API khác cũng vậy (T-307, mục dưới).
- **Mất mạng, quá tải** (T-280.11, đo với 2.1.327, `apiErrors.live.test.ts`): Claude tự thử lại (`api_retry`, 10 lần, ~3 phút; máy chủ nhận mà không trả lời thì ~6 phút mỗi lần) rồi kết thúc bằng `result.success` với `is_error: true`, `terminal_reason: "api_error"`. Tin `assistant` cuối mang `error: "server_error"` hoặc `"unknown"`, **không** phải `"overloaded"`. `result` có `api_error: "connection_failed"` khi không nối được, `api_error_status` khi máy chủ trả lỗi, và không có gì khi hết giờ chờ hay câu trả lời đứng giữa chừng. Adapter nhận ra bằng `outageOf`, phát đúng một `error` mã `network` hoặc `overloaded` (`retryable`, `message` có câu lỗi gốc của Claude) rồi `turn.end` với `stop: "error"` và `outage` cùng mã (việc vắng mặt chờ theo field này). User bấm Stop thì là `interrupted`, hết quota thì là `quota`, không có `error` này. Câu lỗi không phải lời AI: tin `assistant` có nhãn lỗi (trừ `rate_limit`, `authentication_failed`, `billing_error`, đã có `error` riêng) được giữ lại tới `result`; đúng là lượt chết thì chỉ vào `error`, không thì phát như thường, đúng thứ tự (T-305). Lượt hỏng vẫn `--resume` được, kể cả lượt đầu.
- **Đang thử lại** (T-306, đo với 2.1.327): `system` / `api_retry` có `attempt` (từ 1), `max_retries`, `retry_delay_ms`, `error_status`, `error`. `error_status` từ 500 → `retrying` với `why: "overloaded"`; `null` (không nối được, đứt giữa chừng, không trả lời: Claude không phân biệt) → `"network"`; 401 và 429 cũng được thử lại nhưng không báo. `retrying: null` khi có `message_start`, tin `assistant`, `result`, hoặc tiến trình chết. User bấm Stop lúc này: `result` là `error_during_execution`. `CLAUDE_CODE_MAX_RETRIES` giảm số lần thử (dùng trong test live).
- **Lỗi API khác** (T-307, đo với 2.1.327): cũng là `result.success` với `is_error: true`, kèm `api_error_status`. Nhãn của tin cuối và `terminal_reason` khác nhau theo lỗi: 400 và 422 `unknown`, 404 `model_not_found` (đều `api_error`); 413 `invalid_request` + `image_error`; quá dài `invalid_request` + `prompt_too_long`. Nên `refusedByApi` xét `is_error` cùng mã HTTP hoặc nhãn, không xét `terminal_reason`. → `error` mã `api_error` (`retryable`) rồi `turn.end` `error`, không có `outage`. Hết tiền (`billing_error`) giữ `quota_exhausted`, lượt không còn là `completed`. Việc vắng mặt coi câu lỗi là câu trả lời thiếu báo cáo, nên hỏi lại một lần như trước.

## Lịch sử hỏng (T-172)

API từ chối mọi lượt khi lịch sử phiên có khối `text` rỗng/chỉ khoảng trắng hoặc ảnh base64 dài hơn 5 MiB; chat chết vĩnh viễn nếu không sửa.

- Mỗi lần lõi nối tiếp một phiên Claude (`resume`: mở lại chat, rewind, fork, đổi AI về Claude), `ClaudeBackend.start` sửa file transcript trước khi gọi `query` (`backends/claude/repair.ts`): tìm `<CLAUDE_CONFIG_DIR hoặc ~/.claude>/projects/<cwd, ký tự không phải chữ/số thành "-">/<id>.jsonl`, không có thì quét mọi thư mục trong `projects/`.
- Sửa trong `message.content` của dòng `user`/`assistant` và `content` của `tool_result`: bỏ khối chữ trắng (khối duy nhất thì thành `(empty)`, không xoá dòng để giữ chuỗi `parentUuid`); ảnh quá 5 MiB thành khối chữ `[image removed by 5ilence: …]`. Dòng khác giữ nguyên từng byte.
- Chỉ ghi khi có sửa và file không đổi kể từ lúc đọc; bản gốc giữ ở `<id>.jsonl.<thời điểm>.5ilence-bak`. Lỗi khi sửa chỉ ghi cảnh báo, không chặn mở chat. Có sửa → sự kiện `history.repaired` → `trace` `history_repaired` + audit `history_repaired`.
- Giữa chat: tin `assistant` có `error` và chữ khớp lỗi lịch sử (`text content blocks must`, `image exceeds`, `image.source.base64`, `could not process image`) → `history.broken`; tin kế của user mở lại phiên bằng `resume` (nên được sửa) rồi mới gửi (`SessionManager.resumeRepaired`, audit `history_resume`). Chữ báo lỗi thật của API chưa đối chiếu (chưa gặp lỗi thật).
- Chưa xử lý: ảnh quá kích thước điểm ảnh (> 8000 px).

## Tra tài liệu Claude (T-090)

Muốn tính năng 5ilence chạy đúng như Claude thì đối chiếu với tài liệu chính thức ([code.claude.com/docs](https://code.claude.com/docs/llms.txt)), không đoán theo trí nhớ.

- Lệnh `/search-claude <câu hỏi>`: skill ở phạm vi user (`~/.claude/skills/search-claude/`, ngoài repo). Script trong skill gọi máy chủ MCP tài liệu chính thức (`https://code.claude.com/docs/mcp`, công khai, không cần đăng nhập) và trả về các mục khớp, đã cắt gọn, kèm link. Có thêm lệnh `page <trang> [chữ]` để đọc nguyên một mục.
- **Khoá cứng** (`disable-model-invocation: true`): chỉ chạy khi lệnh nằm **đầu tin**. Agent không thấy và không tự gọi được skill; viết `/search-claude` giữa câu thì không có tác dụng. Thiếu dữ kiện thì agent đề xuất lệnh cho user gõ.
- Không cài MCP vào Claude Code: cài rồi thì agent tự tra lúc nào cũng được, user không kiểm soát được. Không có `.mcp.json` trong repo, và không commit nội dung tài liệu của Anthropic, chỉ link.
- Agent trong 5ilence nạp skill `~/.claude/skills/` vì `settingSources` có `user`.
- Kết quả tra: chép khối "Claude làm gì + Nguồn" vào mục Đọc trước của file việc; link gắn vào [desktop-parity.md](desktop-parity.md).

## Backend khác (chưa làm)

Thiết kế chung: [ADR 0007](../adr/0007-multi-ai-orchestration.md). Kiểm thật trên Windows 2026-12-04 (T-102, script `scripts/probes/`); chi tiết từng câu ở ADR 0007 → **Đã kiểm**.

| Backend | Đường điều khiển | Duyệt tool call | Ghi chú |
| --- | --- | --- | --- |
| **Codex CLI** (0.173.0) | `codex app-server` (JSON-RPC qua stdio; `generate-json-schema` / `generate-ts` sinh kiểu) | **Đạt.** `approvalPolicy: "untrusted"`: lệnh → `item/commandExecution/requestApproval`, sửa file → `item/fileChange/requestApproval`, trả `decline` thì chặn thật. MCP không chỉ đọc → `mcpServer/elicitation/request` | Đăng nhập ChatGPT chạy được; `thread/resume` sau khi tắt tiến trình nhớ đúng; `delegate` làm được bằng `dynamicTools` (`initialize` cần `capabilities.experimentalApi`); MCP truyền qua `config` của `thread/start`. Adapter: [codex-app-server.md](codex-app-server.md) |
| **Antigravity CLI (`agy`)** (1.5.23) | `agy acp` (ACP qua stdio) | **Đạt khi chạy `--gemini-dir <thư mục lõi>` với `settings.json` `{"toolPermission":"strict"}`:** đọc, sửa file, shell, MCP → `session/request_permission`, `reject_once` chặn thật. Mặc định (`request-review`) đọc/sửa file trong workspace không hỏi, luật `ask`/`deny` bị bỏ qua | `session/load` nhớ đúng; chạy không cần terminal trên Windows; mode ACP: `default`, `accept-edits`, `plan`. Adapter: [agy-acp.md](agy-acp.md) |

CLI không gửi được yêu cầu duyệt sang lõi vẫn dùng được, theo chế độ người dùng chọn (ADR 0007 Decision 1).

**Dự phòng MCP** (Later, chỉ làm khi cần): lõi mở một MCP server cục bộ (có token, mỗi lượt) phát tool `read`/`write`/`edit`/`shell`, mọi lệnh gọi đi qua `decide`; backend chạy với tool có sẵn bị tắt và chỉ được dùng server này. Ý tưởng lấy từ MCP bridge cũ (`serve_bridge` trong Engine Rust), viết lại bằng TS khi có backend thật sự cần.
