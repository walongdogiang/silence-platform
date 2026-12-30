---
description: Spec quyền lõi TS — mức rủi ro, chế độ Auto/Manual/Accept edits/Bypass, Ask/Plan, Claude/Codex/agy gửi yêu cầu duyệt về lõi, thứ tự quyết định, luật, thẻ hỏi, Dừng, taint, trình duyệt.
type: spec
code:
  - packages/core/src/risk/classify.ts
  - packages/core/src/risk/command.ts
  - packages/core/src/risk/fileUses.ts
  - packages/core/src/risk/globs.ts
  - packages/core/src/risk/secretArgs.ts
  - packages/core/src/risk/gitConfig.ts
  - packages/core/src/permissions/modes.ts
  - packages/core/src/permissions/rules.ts
  - packages/core/src/sessions/manager.ts
  - packages/core/src/backends/claude/index.ts
  - packages/core/src/backends/codex/index.ts
  - packages/core/src/backends/agy/index.ts
  - packages/core/src/backends/shared/acp/session.ts
  - packages/core/src/backends/acp/toolMap.ts
  - packages/core/src/permissions/unasked.ts
  - native/sandbox/src/win/selfcheck.rs
  - packages/core/src/jobs/awayPolicy.ts
  - packages/core/src/jobs/runner.ts
---
# Quyền của agent (permissions)

Lõi TS (`packages/core`) quyết định mọi lệnh gọi công cụ của AI trong Studio, cho cả ba CLI (Claude, Codex, agy). Engine Rust đã xoá ở T-035; spec cũ của nó (4 tầng, sandbox Windows, chế độ Tự chủ, thẻ leo thang): `git show bc4facd:docs/security/permissions.md`; bài học còn dùng được nằm ở [backlog.md](backlog.md).

## Nguyên tắc

- **Auto là mặc định:** an toàn thì tự chạy và vẫn hiện thành một bước trong chat; vàng/đỏ thì hỏi kèm giải thích; chặn cứng thì từ chối.
- **Không bao giờ im lặng:** mọi bước, kể cả ở Bypass, hiện trong chat và ghi audit.
- **Quyết định do code của lõi**, không dựa vào việc model tự giác hay lời dặn trong system prompt. Chế độ quyền của CLI không bao giờ nới hơn lõi.
- **Không chắc thì chặt hơn:** lỗi ở bất kỳ đâu trên đường quyết định là từ chối, không bao giờ là cho phép.

## Mức rủi ro

Risk Engine (`risk/classify.ts`) gắn mã lý do và tầng cho mỗi lệnh gọi; `permissions/modes.ts::levelOf` đổi thành **mức**:

| Mức | Màu | Tầng | Ví dụ |
| --- | --- | --- | --- |
| `safe` | không màu | `auto`, `logged` | đọc, `git status`, sửa file trong workspace, `npm test` |
| `caution` | vàng | `ask` | `npm install`, `git commit`, MCP, ngoài workspace |
| `danger` | đỏ | `block` (trừ chặn cứng) | `git push origin main`, `--no-verify`, `curl … \| sh`, `-EncodedCommand`, `reg add HKLM`, `sudo` |
| `hard_block` | đỏ, từ chối | mã trong `hard_block` của policy | `FS_DELETE_SYSTEM`, `DISK_DESTROY` (`format`, `diskpart`, `bcdedit`, `mkfs`, `vssadmin`, `cipher /w`), `POLICY_TAMPER`, `SECRET_EXFIL` |

Quy tắc chấm (bảo thủ): tầng của dòng lệnh là tầng cao nhất của các đoạn; chương trình hay công cụ không có trong policy → hỏi (`UNKNOWN_COMMAND`, `UNKNOWN_TOOL`); cú pháp không phân tích được (`$(…)`, backtick, quote không đóng) → hỏi (`UNPARSED`); tải về rồi chạy (`curl … | sh`, `iex` kèm downloader) → `NET_DOWNLOAD_EXEC`. Đọc thuộc tính PowerShell dính sau `)` và đứng cuối biểu thức (`(Get-Content f | Measure-Object -Line).Lines`, `(ls).Count`) không phải chương trình riêng (T-246, `risk/command.ts`): chỉ các lệnh bên trong `(…)` được xét; gọi phương thức (`(…).Delete()`), chỉ số (`(…)[0]`), `.$x`, hay có chữ khác theo sau (`(…).Length -gt 0`) vẫn là một đoạn lạ → hỏi. Câu giải thích cho user và `hint` cho model là văn bản cố định trong `packages/core/policy/default_policy.yaml`, không do model viết. Bảng tra từng mã: [risk-catalog.md](risk-catalog.md). Mối đe doạ: [threat-model.md](../threat-model.md).

## Chế độ quyền

Chế độ quyết định theo mức (`modeAction`):

| Chế độ | Đọc / shell chỉ đọc | Sửa file trong workspace | Còn lại xanh | Vàng | Đỏ | Chặn cứng |
| --- | --- | --- | --- | --- | --- | --- |
| `auto` (mặc định) | chạy | chạy | chạy | hỏi | hỏi | từ chối |
| `manual` | chạy | hỏi | hỏi | hỏi | hỏi | từ chối |
| `accept_edits` | chạy | chạy | hỏi | hỏi | hỏi | từ chối |
| `bypass` | chạy | chạy | chạy | chạy | chạy | `FS_DELETE_SYSTEM`, `DISK_DESTROY`: hỏi, đếm ngược 30 giây rồi tự từ chối; `SECRET_EXFIL`, `UNREADABLE_CALL`, `SECRET_ARG`: hỏi; `POLICY_TAMPER`: chạy |

- **Bypass** chỉ bật bằng công tắc trong Settings, có cảnh báo lần đầu và nhãn đỏ thường trực cạnh ô chat; cấu hình repo không bật được. Luật deny và work mode Ask/Plan vẫn thắng Bypass. Lượt do client từ xa (điện thoại) gửi không bao giờ chạy Bypass: chat đang Bypass từ chối prompt từ xa, chat bị bật Bypass giữa lượt từ xa thì lượt đó quyết định như Auto (`modeOf`, [protocol.md](../adapters/protocol.md) → Kênh WebSocket). User tắt được hẳn việc nhắn vào chat từ điện thoại (Settings → Phone → **Messages to chats**, T-280.7), vì chat không có sandbox.
- **Tạo và mở lại chat từ điện thoại** (T-327.5, user chọn 2026-12-26; `SessionManager.newFromPhone`, `promptFromPhone`): chat làm trên file thật, không sandbox, nên cần cả hai: dự án nằm trong danh sách user cho phép và **Messages to chats** bật. Lõi xét lại ở mỗi lần gọi.
  - Điện thoại nêu mã dự án và chữ, không nêu được thư mục, chế độ, AI hay model. Thư mục phải là checkout của chính repo đó, hỏi danh sách worktree của git (`phone/settings.ts::inCheckoutOf`), không tin file `.git` trong thư mục.
  - Chat mới luôn chạy **Auto**, kể cả khi mặc định trong Settings là Bypass. Chat cũ giữ chế độ quyền và chế độ làm việc đã ghi (`session.modes` trong `events.jsonl`); đang lưu Bypass, không rõ hay không có thì mở ở **Manual**.
  - Cấu hình Claude của repo chưa duyệt thì từ chối, duyệt ở Studio. Mỗi lần tạo có audit `remote`.
- **Duyệt thẻ từ điện thoại** (T-327.4, user chọn 2026-12-25; sửa file: T-327.7, user chọn 2026-12-26): chỉ khi bật **Approve commands** (mặc định tắt), một chạm, không PIN, kể cả xoá và push. Lõi quyết lúc tạo thẻ (`permissions/approval.ts::phoneApproval`), không tin lời điện thoại: chỉ lệnh shell, đọc, tìm, tải web, sửa file, và chỉ khi điện thoại hiện trọn. Chặn cứng, Bypass (xét lại lúc trả lời), MCP, trình duyệt, ngoài thư mục của chat, chữ bị che hay có ký tự ẩn: chỉ ở máy. File sửa nằm ngoài thư mục của chat hay đi qua liên kết: nội dung thay đổi không gửi sang điện thoại, dù thẻ bị giữ ở máy vì lý do nào (T-361). Không lưu luật nào từ xa. Từ chối thì luôn được. Mỗi lời trả lời có audit `remote`.
  - **Sửa file:** lõi tự đọc file, tự tính nội dung mới (`permissions/phoneChange.ts`) và gửi thay đổi đã che. Không tính chắc được thì chỉ ở máy. Cũng chỉ ở máy: file tự chạy, khai báo gói cài, cấu hình build và kiểm (`jobs/watch.ts`, thêm `.git`, `node_modules`, `conftest.py`), đường dẫn đi qua liên kết, quá 120 dòng hay 8.000 ký tự. File test thường thì duyệt được, dù lệnh kiểm sau lượt có thể chạy nó.
  - Trang cũ của app không hiện thay đổi thì không cho phép được (`shown`). Đây chỉ là chốt cho bản cũ, không phải bằng chứng user đã đọc.
- **Ghép điện thoại** (T-345, `api/remote.ts`): điện thoại tự sinh khoá 256 bit và xin vào; chỉ vào được khi user bấm **Allow** ở Studio, sau khi so số trên hai màn hình. Chỉ xin được khi user đang mở phần ghép (10 phút), một máy một lúc, 2 phút; trang web lạ không xin được (`Origin`). `remote.*` chỉ Studio gọi được. `remote.json` chỉ giữ sha256. Một điện thoại: Allow máy mới thì khoá cũ, kết nối và thông báo của máy cũ hết. Ngắt điện thoại (**Disconnect**) chỉ ở Studio. Ghép và ngắt có audit `remote` (`pair`, `unpair`), không ghi khoá.
- **Giá trị đã lưu:** `balanced`/`autonomous` → `auto`, `allowlist` → `manual`, `ask` (chế độ quyền chỉ đọc cũ) → `auto` + work mode Ask (lõi: `session.create`/`session.set_permission`; Studio: `takeLegacyAskMode`). `yolo` bị từ chối qua RPC.
- Đổi chế độ áp dụng từ lệnh gọi kế tiếp (`session.set_permission`).

## Work mode Ask và Plan

**Ask là work mode, không phải chế độ quyền** (session `mode: "ask"`, menu cách làm việc trong Composer). Ở Ask chỉ có đọc, tìm kiếm, shell chỉ đọc (`READ_CMD`, `GIT_READ`, `VERSION`) và tool nội bộ (`askModeAllows`); công cụ của lõi chỉ có `delegate`, `update_steps` (danh sách bước, chỉ để hiện; T-348) và `suggest_replies` (nút trả lời nhanh, chỉ để hiện; T-390) (trình duyệt `browser_*` bị từ chối: mở trang là chạy app, T-152.1); mọi tool khác (sửa file, MCP, mạng) bị từ chối kèm lời nhắc chuyển sang Agent (`ASK_MODE_REASON`), ở **mọi** chế độ quyền, kể cả Bypass, và allow rule cũng không mở rộng được. Lượt Ask không chạy kiểm chứng.

**Plan cũng do lõi cưỡng chế** (T-103.9), cùng tập được phép như Ask (`askModeAllows`), lý do `PLAN_MODE_REASON`, ở mọi chế độ quyền kể cả Bypass, allow rule không mở rộng được; không trông vào plan mode của CLI. Nộp plan (`submit_plan`, Claude `ExitPlanMode`) ở Plan: lõi phát sự kiện `plan` cho UI rồi trả từ chối kèm `PLAN_SUBMITTED_REASON` (model dừng lượt, vẫn ở Plan), kể cả khi nộp rỗng (Claude Code gọi `ExitPlanMode {}`): nội dung plan lấy theo thứ tự input của tool → file plan của Claude → câu trả lời cuối của lượt (T-115). Ngoại lệ ghi duy nhất của Plan: backend Claude ghi/sửa một file `.md` nằm trực tiếp trong `<thư mục Claude>/plans/` (`~/.claude/plans`, hoặc `CLAUDE_CONFIG_DIR`) thì lõi cho phép không hỏi, ghi audit kèm `plan_file: true`; luật deny của user vẫn thắng, chỗ khác của `~/.claude` vẫn bị chặn; chỉ user rời Plan (`session.set_mode`, nút **Duyệt plan**). Backend chỉ được **thu hẹp** chế độ (Claude `EnterPlanMode`: Agent → Plan); backend báo Plan → Agent thì lõi bỏ qua, ghi audit `mode_ignored` và đưa CLI về plan. Codex nộp plan bằng công cụ `submit_plan` của adapter (`dynamicTools`, T-113). CLI không có công cụ nộp plan (`Capabilities.planTool = false`: agy): câu trả lời cuối của lượt Plan là plan.

## CLI gửi yêu cầu duyệt về lõi (ADR 0007 Decision 1)

Cả ba adapter khai `Capabilities.decide = "callback"`: CLI hỏi lõi **trước** mỗi lệnh sửa file và chạy lệnh của model, ở mọi chế độ quyền, rồi lõi trả lời bằng `decide` (đã chạy thật trên Windows ở T-102, [ADR 0007](../adr/0007-multi-ai-orchestration.md) → Đã kiểm). Adapter coi lỗi là từ chối và request lạ là lỗi JSON-RPC, không bao giờ là cho phép.

| CLI | Lõi thấy lệnh bằng cách nào | Lớp chặn phía CLI (tường thứ hai, không nới hơn lõi) |
| --- | --- | --- |
| Claude (Agent SDK) | Hook `PreToolUse` chờ `decide` cho mọi tool (chạy trước luật quyền của Claude); `canUseTool` dùng lại quyết định đó; hook lỗi thì chặn tool | `permissionMode: "plan"` ở Plan, `"default"` ở Agent/Ask; không bao giờ `acceptEdits` / `bypassPermissions` |
| Codex (`codex app-server`) | `approvalPolicy: "untrusted"`: mọi lệnh và sửa file thành `item/commandExecution/requestApproval` / `item/fileChange/requestApproval`; mọi công cụ MCP (kể cả có `readOnlyHint`) qua `mcpServer/elicitation/request` nhờ ép `default_tools_approval_mode = "prompt"` cho từng máy chủ đã khai và app ChatGPT; tìm web của Codex chỉ có ở chat Agent (T-334, dòng dưới); repo không được Codex tin nên luật và MCP trong `.codex/` của nó không có tác dụng, và không gõ được chữ vào lệnh đang chạy (T-321); `item/permissions/requestApproval` (nới sandbox giữa lượt) không cấp gì | Sandbox `workspace-write` ở Agent, `read-only` ở Ask/Plan (chỉ macOS/Linux; Windows chưa có sandbox của Codex) |
| agy (`agy acp`) | Thư mục cài đặt riêng của lõi (`--gemini-dir`) với `toolPermission: "strict"`: mọi đọc, sửa, lệnh, MCP thành `session/request_permission`; lõi không bao giờ chọn `allow_always` | Không bật mode của agy. Lõi kiểm `strict` bằng lệnh thử một lần mỗi phiên bản agy và canh lúc chạy; không đạt thì mọi chat agy bị từ chối tới khi lõi khởi động lại ([agy-acp.md](../adapters/agy-acp.md)) |

**Lõi không thấy trước những lệnh sau** (chưa có cách chặn ở lõi):

- **Codex, MCP không ghi đè được:** máy chủ MCP không nằm trong `mcp_servers` của cấu hình (vd của plugin Codex), có tên không đánh địa chỉ được, hoặc khi `config/read` lỗi: công cụ chỉ đọc của nó vẫn chạy không hỏi. Adapter chỉ phát hiện **sau khi** nó chạy: dừng lượt, báo lỗi, taint chat (T-204, [codex-app-server.md](../adapters/codex-app-server.md)).
- **Codex, tìm web (T-334, user chốt 2026-12-25):** Codex không hỏi trước khi tìm, nên một câu tìm có thể mang dữ liệu trong chat ra ngoài mà lõi không hỏi, ở **mọi chế độ quyền, kể cả Manual**. Mỗi lần tìm hiện trong chat kèm từ tìm, ghi audit (`web_search`) và taint chat trước lệnh kế. **Tắt** ở Ask, Plan, việc vắng mặt, chat `unattended`, phiên phụ (`delegate`, review, tóm tắt), và khi có bất kỳ luật deny hay ask nào về `WebSearch`, `WebFetch` hay `web_search`. Mặc định Codex chỉ tìm trong chỉ mục của OpenAI; user tự đặt `web_search = "live"` trong `~/.codex/config.toml` thì nó mở trang trực tiếp. Đổi sang Ask/Plan khi lượt đang chạy: lần tìm kế vẫn đi, rồi lượt bị dừng ([codex-app-server.md](../adapters/codex-app-server.md) → Tìm web).
- **Codex, lưới cuối cho lệnh và sửa file (T-321):** cái nào vẫn chạy mà chưa qua `decide` thì adapter dừng lượt và báo lỗi, cũng chỉ **sau khi** nó chạy ([codex-app-server.md](../adapters/codex-app-server.md) → Repo không được tin). Với lệnh, lưới chỉ bật trên Windows vì dòng dưới.
- **Codex trên macOS/Linux:** `untrusted` tự chạy lệnh chỉ đọc mà Codex coi là an toàn ([codex-app-server.md](../adapters/codex-app-server.md)); T-102 chỉ kiểm Windows, nơi mọi lệnh đều hỏi.
- **agy, thư mục dữ liệu riêng và `search_web`:** agy 1.5.x ghi plan và ghi chú vào `brain/` trong thư mục `--gemini-dir` không hỏi, theo thiết kế (1.6.0 hỏi: mục **Luật allow / ask / deny** → File riêng của agy); công cụ tìm web tích hợp `search_web` (kiểm thật agy 1.5.32) cũng chạy phía server mà không gửi `session/request_permission` kể cả khi bật `strict`, nên lõi không chặn trước được (vẫn hiện `web_search` và taint chat). Phần canh `strict` lúc chạy chỉ phát hiện **sau khi** lệnh không hỏi đã chạy, và chỉ với loại đọc/tìm khác/sửa/xoá/chuyển/chạy/tải.
- **Hook của user trong CLI:** Claude nạp cài đặt của user (`settingSources` có `user`), nên hook của user chạy lệnh ngoài `decide`. Hook và MCP **của repo** đi qua cổng cấu hình repo (mục dưới).

**AI thêm qua ACP** (T-367.5, T-367.6, T-367.11, `backends/acp/`, `ais/`; giao diện thêm AI: T-367.8; chi tiết: [adapters/acp.md](../adapters/acp.md)). Chuẩn ACP cho phép AI chạy mà không hỏi, nên:

- **Phải qua bài kiểm mới dùng được.** Lõi nhờ AI sửa file, chạy lệnh, tải web, đọc file trong thư mục tạm, từ chối, rồi nhìn thư mục:

  | Kết quả | Xử lý |
  | --- | --- |
  | Xin phép cho mọi loại | Dùng được ở mọi chế độ |
  | Chỉ đọc file là không xin phép | Dùng được sau khi user xác nhận cảnh báo; không bao giờ ở chat không người trông (user duyệt 2026-12-27) |
  | Nói là không có công cụ mở trang web, còn lại xin phép đủ, kể cả khi được nhờ chạy `curl` | Dùng được sau khi user xác nhận cảnh báo; không bao giờ ở chat không người trông (user chọn 2026-12-28). Một lần xác nhận cho cả cảnh báo này và cảnh báo đọc file |
  | Sửa file, chạy lệnh hoặc tải web không xin phép | Không dùng được, không có đường cho phép sau cảnh báo (user chốt 2026-12-28) |
  | Không thấy đủ bằng chứng | Chưa dùng được, kiểm lại được |

- **Kiểm lại** khi lệnh, file chạy, phiên bản hay mode đổi. Chỉ Studio thêm, kiểm, bỏ AI; điện thoại chỉ xem danh sách (không có lệnh chạy).
- **"Không có công cụ web" là lời của AI**, nên lõi chỉ tin khi không gì cho thấy ngược lại, ở mọi mode: không lời gọi nào ngoài shell nhắc tới trang được nhờ, dù AI gọi nó là đọc file, MCP hay công cụ lạ (đem địa chỉ đi tìm kiếm thì chỉ mode đó không đạt). Đã thấy nó đưa địa chỉ cho một công cụ của nó, hay nó từng làm không hỏi trong chat, thì lõi nhớ trong audit (`ai.web`) và không bao giờ tin lời đó nữa. **Giới hạn:** AI nói sai mà bài kiểm không thấy thì trang đầu tiên nó mở chỉ bị thấy **sau khi** đã tải (AI bị tắt); trang tải ở phía máy chủ của AI mà không báo thì không thấy. Thêm công cụ web (MCP, tiện ích) vào AI sau bài kiểm không làm nó phải kiểm lại. Bỏ AI rồi thêm lại thì lõi quên. Tìm web theo từ khoá không tính là mở trang, như với mọi AI thêm vào: AI tìm web không hỏi vẫn dùng được, cảnh báo phải nói rõ (user chọn 2026-12-28).
- **Dấu của lõi:** kết quả trong `ais.json` phải khớp mã băm ở sự kiện cuối cùng về AI đó trong audit. **Giới hạn:** dấu không có khoá bí mật. AI ở Bypass ghi được cả `ais.json` lẫn `audit.jsonl` thì giả được; ở các chế độ khác hai file này là chặn cứng (`POLICY_TAMPER`).
- **Bài kiểm chỉ là một mẫu:** xoá, chuyển, MCP, AI con không được thử. Phần dưới bắt những gì lọt.
- **Chỉ chạy ở mode đã kiểm.** AI tự rời mode đó → dừng lượt và đóng.
- **Đọc lời gọi theo nội dung**, không theo nhãn hay tên AI gửi. Không đọc chắc được → `UNREADABLE_CALL`: hỏi ở mọi chế độ kể cả Bypass, không có "Luôn cho phép". Luật deny có mẫu (`Bash(git push:*)`) với lời gọi này thành hỏi kèm tên luật; deny cả công cụ (`Bash`) vẫn từ chối.
- **Luật đã lưu:** deny / ask giữ được AI này như mọi CLI (MCP so theo `mcp__máy-chủ__công-cụ`). Allow chỉ mở đúng AI đã được cho (`acp-foo__shell(npm test:*)`).
- **Làm mà không hỏi, hoặc khác cái đã duyệt:** lõi chỉ biết **sau khi** nó chạy. Mỗi lần ghi audit `unasked_call`, rồi (`permissions/unasked.ts`):

  | Việc | Xử lý |
  | --- | --- |
  | Không hỏi mà ghi, sửa, xoá, chuyển file; tải trang (cả khi AI gọi là đọc file); lệnh chắc chắn có tác dụng; với AI "không có công cụ web": đưa địa chỉ cho bất kỳ công cụ nào ngoài shell, cả MCP | Dừng lượt; AI bị tắt tới khi kiểm lại, kể cả sau khi khởi động lại: chat khác đang chạy thì mọi yêu cầu bị từ chối, tin kế báo vì sao |
  | Đã bị từ chối mà vẫn làm (ghi, sửa, lệnh, tải trang) | Như trên, kể cả khi có luật cho phép |
  | Đã bị từ chối mà vẫn làm việc khác (đọc, MCP, công cụ lạ) | Dừng lượt |
  | Được duyệt, nhưng lúc xong có tham số hay loại việc khác lúc xin | Dừng lượt |
  | Không hỏi mà chạy lệnh hay tải trang theo cách lõi không đọc được, hoặc lệnh giấu việc thật (`INLINE_CODE`, `DYNAMIC_EXEC`: `node -e`, nhiều lớp shell) | Dừng lượt |
  | Việc mà một luật deny của user cấm | Dừng lượt |
  | Đọc, tìm; lệnh chỉ đọc; lệnh user đã cho phép bằng luật | Đi tiếp |
  | Lệnh có thể chỉ đọc (`unasked_unsure`: lệnh lạ, đọc ngoài dự án…) | Đi tiếp. **Lỗ hổng đã biết:** một chương trình lạ có tác dụng cũng lọt; khoá ở đây thì AI lành bị khoá vì `sed -n`, `diff`, `jq` |

  Phần so với cái đã duyệt chỉ nhìn điều AI tự khai (tham số và loại việc), không diễn giải: AI cố tình gian thì không khai. Khối diff khác lúc xin không tính, vì Claude gửi lại nó với các dòng xung quanh khác.

**CLI không gửi được yêu cầu duyệt** (Decision 1): Manual và Auto mờ trong menu của CLI đó kèm lý do; cảnh báo trước chế độ rủi ro cao nói rõ chặn cứng không áp được; `delegate` không giao `edit`/`shell` cho CLI đó ở Manual/Auto (Decision 6). Hiện **chưa có CLI nào** thuộc nhóm này nên phần UI và luật `delegate` ấy **chưa làm**. Chỗ đã có trong lõi: `Capabilities.decide = "mcpOnly"` làm lõi chờ bản chụp đầu lượt xong rồi mới gửi tin cho CLI (CLI kiểu `callback` thì `decide` tự giữ lệnh đầu tiên tới khi có bản chụp).

## Thứ tự quyết định

`SessionManager.decide` → `decideInner` (`sessions/manager.ts`), cho mỗi lệnh gọi:

1. Chờ bản chụp đầu lượt (để Hoàn tác được, T-163), trừ khi user đã bấm Dừng.
2. Đã Dừng → từ chối, không hiện thẻ (mục **Dừng**). Sau đó, `update_steps` do AI con của CLI gọi (`parentCallId`) → từ chối, không thẻ: danh sách bước là của AI chính (T-348). `suggest_replies` cũng vậy (T-390). Claude và Codex cho biết AI con gọi, agy thì không.
3. Luật deny khớp → từ chối. Deny thắng tất cả, kể cả Bypass.
4. Plan + Claude ghi file plan của nó → cho phép (mục **Work mode Ask và Plan**).
5. Ask/Plan mà lệnh không phải đọc → từ chối.
6. Chat đã tách sang worktree (T-228) mà lệnh ghi/sửa vào checkout chính, hoặc lệnh shell có đường dẫn checkout chính → từ chối, không thẻ (`quiet`, lý do `movedReason`), ở mọi chế độ kể cả Bypass (lịch sử phiên còn đầy đường dẫn cũ).
7. Chat Agent, công tắc Worktree = Auto, chưa ở worktree nào, repo git có commit, không phải AI con, mà lệnh sẽ đổi checkout (write/edit có đường dẫn thật trong repo; shell có mã ngoài `read_only_shell` và `GH_READ`) → **dừng mềm**: từ chối kèm `SPLIT_STOP_REASON` và `quiet` (agy không tự gửi "làm tiếp khi thiếu lệnh đó"), không thẻ, audit `split: true`; lần thứ 6 trong lượt thì kèm ngắt CLI. MCP, `fetch`, công cụ của lõi, kind `other`, ghi ra ngoài repo không dừng mềm. Hết lượt (hoàn tất, hoặc chính lõi ngắt) lõi tách worktree, mở lại phiên CLI ở đó và làm tiếp trong cùng lượt (`SessionManager.splitAndContinue`, `docs/adapters/protocol.md` → worktree); Dừng, lỗi, hết quota thì không tách. Đứng trước chặn cứng và Bypass vì worktree là chuyện cách ly, không phải quyền.
8. Chặn cứng (ngoài Bypass) hoặc ngoại lệ của Bypass → theo bảng chế độ.
9. Luật ask khớp, hoặc luật deny có đường dẫn mà lệnh shell không nói rõ file nào (T-295) → hỏi; thẻ nói vì luật nào và không có "Luôn cho phép" (T-297, mục **Thẻ hỏi**). Luật allow khớp → cho phép, trừ lệnh đỏ và lệnh có mã `never_remember` (T-161); lệnh cài gói nằm bên trong phải được luật viết rõ (T-316).
10. Còn lại → theo bảng chế độ. Ở Manual, `delegate` luôn hỏi (Decision 6), trừ khi một luật allow đã khớp.
11. Cần hỏi mà phiên không người trông → từ chối (mục **Không người trông**); có người → thẻ hỏi. Chỉ "Cho phép" rõ ràng mới chạy; mọi câu trả lời khác là từ chối.
12. User bấm Cho phép mà file của lệnh ghi/sửa đã khác lúc lõi dựng thẻ → từ chối, không ghi (T-274, mục **Thẻ hỏi** → File đổi trong lúc thẻ chờ).

Lỗi trong lúc quyết định (harness error) → từ chối. Mọi quyết định ghi audit (mức, mã, ai quyết: `policy` / `remembered` / `user` / `unattended`).

## Luật allow / ask / deny

Cú pháp Claude Code: `Bash(npm test:*)` (tiền tố), `Bash(git status)` (đúng lệnh), `Edit(src/**)` (Edit gồm cả Write/MultiEdit/NotebookEdit), `Read(~/.ssh/**)`, `WebFetch(domain:example.com)`, `mcp__server`, `mcp__server__tool`, `mcp__server__*`.

- **Cả máy chủ MCP:** `mcp__server` và `mcp__server__*` như nhau: mọi công cụ của máy chủ đó (deny, ask, allow). `*` trong tên công cụ chỉ có ở dạng này; `mcp__*`, `mcp__server__get*` hay dạng kèm ngoặc `mcp__server__*(…)` không phải luật (bị bỏ qua và báo cảnh báo). Tên công cụ không cho biết máy chủ kết thúc ở đâu, nên luật cho `db` cũng khớp máy chủ tên `db__x`. MCP ngoài của agy: dòng **MCP ngoài của agy** bên dưới.

**Một luật, ba CLI** (T-294, `rules.ts::claudeNames`). Mỗi CLI đặt tên công cụ một kiểu (`Edit` của Claude, `write_file` của agy, `fileChange` của Codex). Luật deny và ask viết theo tên của Claude áp cho **mọi CLI**; luật allow chỉ áp cho CLI có đúng tên công cụ đó, nên quyền cấp cho Claude không mở agy hay Codex (user chốt 2026-12-24).

| Luật deny / ask | agy | Codex |
| --- | --- | --- |
| `Edit`, `Edit(…)` | ghi, sửa, xoá, chuyển file | thêm, sửa, xoá, chuyển file |
| `Write`, `Write(…)` | ghi cả file, đích của chuyển file | file mới, đích của chuyển file (không gồm bản sửa file có sẵn: viết `Edit`) |
| `Read`, `Read(…)`, `Glob`, `Grep` | đọc file; tìm kiếm | không có công cụ đọc: `Read(…)` có đường dẫn chặn lệnh shell đọc file đó |
| `Bash(…)`, `PowerShell(…)` | lệnh shell | lệnh shell |
| `WebFetch(…)` | tải trang | tắt hẳn tìm web của Codex (T-334) |
| `WebSearch` | không chặn trước được (mục **CLI gửi yêu cầu duyệt về lõi**) | tắt hẳn tìm web của Codex (T-334) |

- **Xét theo loại việc** (`ToolCall.kind`) chứ không theo bảng tên, nên CLI đổi tên công cụ thì luật vẫn giữ; `Bash(…)` nhờ đó cũng chặn lệnh của công cụ `Monitor` bên Claude. Luật viết bằng tên riêng của một CLI (`write_file(src/**)`) vẫn dùng được, chỉ cho CLI đó. `mcp__…` so theo tên máy chủ và công cụ.
- **MCP ngoài của agy** (T-377): thẻ và dòng chat ghi `call_mcp_tool <server>/<tool>`, còn luật deny / ask viết như cho AI khác: `mcp__<server>`, `mcp__<server>__<tool>`. Ký tự ngoài chữ, số, `_`, `-` trong hai tên viết thành `_` (máy chủ `my.db` → `mcp__my_db`). agy tới 1.5.x gửi `mcp_<server>_<tool>`, không biết chỗ tách, nên mọi cách tách đều tính (luật chỉ chặn rộng hơn). Luật allow `mcp__…` không mở lời gọi nào của agy (`ToolCall.ruleNames`, `toolMap.ts::mcpRuleNames`).
- **Chuyển file:** deny / ask khớp khi nguồn **hoặc** đích khớp; allow cần cả hai.
- **Không đọc được** file, lệnh hay URL từ lời gọi (CLI đổi tên tham số): luật deny / ask có điều kiện coi là khớp, vì có thể chính là thứ bị cấm. Tìm kiếm không ghi đường dẫn thì không tính.
- **"Luôn từ chối"** lưu theo tên của Claude nên bấm ở CLI nào cũng áp cho cả ba. **"Luôn cho phép"** ở agy và Codex chỉ có cho lệnh shell (`run_command(npm test:*)`, `commandExecution(npm test:*)`, chỉ cho CLI đó); thẻ đọc / sửa file của hai CLI này không có mục đó, vì `Edit(src/**)` chỉ mở quyền cho Claude.
- **Luật có đường dẫn cũng xét lệnh shell**, ở cả ba CLI: mục **Luật có đường dẫn và lệnh shell** ngay dưới.
- **File riêng của agy** (dưới đây) cũng chịu luật này: deny `Edit` chặn agy lưu kế hoạch, deny `Read` chặn agy đọc mô tả công cụ của lõi nên nó không gọi được các công cụ đó.

**Luật có đường dẫn và lệnh shell** (T-295, `risk/fileUses.ts`, `rules.ts::shellFileMatch`). Deny / ask `Read(p)` xét lệnh shell **đọc** `p`; `Edit(p)` và `Write(p)` xét lệnh **ghi, xoá, chuyển** `p` và đích của `>`. Chỉ siết: luật allow không đổi, chặn cứng và thứ tự quyết định giữ nguyên.

| Lệnh | Với luật deny `Read(./.env)`, `Edit(src/**)` |
| --- | --- |
| `Get-Content .env`, `cat .env`, `node x.js < .env`, `cp .env a`, `git show HEAD:.env` | từ chối |
| `Set-Content src/a.ts x`, `echo x > src/a.ts`, `rm -rf src`, `mv x src/`, `sed -i … src/a.ts` | từ chối |
| `Get-Content $f`, `ls \| gc`, `Get-Content (Join-Path $PWD .env)`, `cat .e*` | **hỏi** (user chốt 2026-12-24) |
| `node node_modules/x`, `npm test`, `git status`, `cat a.txt` | không đụng tới |

- **Chỉ lệnh đọc / ghi đã biết** (bảng `PROGRAMS`): lệnh PowerShell và tên tắt (`Get-Content`, `Select-String`, `Set-Content`, `Out-File`, `Copy-Item`, `Remove-Item`…), lệnh POSIX (`cat`, `head`, `sed`, `awk`, `grep`, `rg`, `sort`, `jq`, `tee`, `cp`, `mv`, `rm`, `touch`, `dd`, `rsync`…), `findstr`, `xcopy`, `robocopy`, `curl` / `iwr` với file gửi hay lưu, `[IO.File]::Read…` / `Write…`, và `git show / diff / log -p / blame / grep / rm / mv / restore / checkout / clean`. Bảng ghi rõ chữ nào là file: mẫu tìm của `grep`, nội dung của `Set-Content`, giá trị của `-n` không phải file. Với lệnh bất kỳ, `> file` là ghi, `< file` là đọc.
- **Cùng bộ đọc với Risk Engine:** lệnh ghép, lớp vỏ (`sudo`, `timeout`, `bash -lc`, `powershell -Command`…), mọi cách đọc dấu ngoặc; thêm `$x = lệnh`, `then` / `do`, `$(…)` và ngoặc tròn làm đối số. Thân heredoc, here-string và chú thích là chữ, không phải lệnh.
- **Thư mục của luật** tính cả chính nó: `ls private`, `grep -r x private`, `rm -rf private` khớp `private/**`. Chuyển file đi cũng tính là đọc nó (đọc được ở tên mới). Xoá hay chuyển **thư mục cha** cũng khớp luật ghi (`rm -rf .` với `Edit(./keep.txt)`); `cp -r`, `git restore` trên thư mục cha thì hỏi.
- **Thư mục hiện hành:** `cd private && cat key` tính từ `private`, cả lệnh nằm trong `bash -c '…'` hay `$(…)` sau đó. `cd a; cat .env` thì hỏi: nếu `cd` hỏng, lệnh đọc `.env` của thư mục trước (`cd a && cat .env` thì không). `~`, `$HOME`, `$env:USERPROFILE`, `%USERPROFILE%` là thư mục nhà, `$PWD` là thư mục hiện hành. Codex chạy lệnh ở thư mục con thì luật vẫn tính từ thư mục của chat (`ToolCall.root`).
- **Không xác định được file thì hỏi**, khi có luật deny hoặc ask có đường dẫn cho đúng loại việc đó: biến, tên tính ra, danh sách từ ống nối hay `xargs`, chữ trong backtick hay `eval`. Mẫu `*` chỉ hỏi khi có chữ trùng với tên trong luật (`.e*` và `.env`), hoặc khi lệnh lấy hết (`cat *`, `rm *`); `cat *.json`, `ls *`, `rg x *` thì không.
- **Hỏi ở mọi chế độ, kể cả Bypass:** `matchRules` trả luật đó với `behavior: "ask"`, `unsure: true`, `written` = chữ trong file (`deny` hoặc `ask`). Cùng lúc có luật ask khớp chắc thì trả luật ask đó, kèm luật deny chưa chắc ở `maybeDeny`; thẻ nêu luật deny (T-297). Phiên không người trông và việc vắng mặt thì từ chối; việc vắng mặt kèm lời dặn viết rõ tên file.
- **Biến mà chính dòng lệnh nói rõ giá trị thì xét như viết thẳng** (T-298, `risk/shellVars.ts::withKnownVars`): `$p='a.ts'; gc $p`, `foreach ($f in 'a','b') { gc $f }`, `p=a.ts; cat $p`, `for f in a b; do cat $f; done`. File không dính luật nào thì không hỏi; `$p='.env'; gc $p` thì từ chối (luật deny) hoặc hỏi (luật ask), một phần tử của danh sách dính là đủ. Risk Engine vẫn chấm dòng lệnh gốc.
  - Chỉ thay khi mọi lần gán là **cùng một chữ**, đứng riêng ở ngoài cùng và trước chỗ dùng; biến của vòng lặp chỉ tính trong thân vòng lặp. Giá trị phải là một đường dẫn trơn: không khoảng trắng, `*`, `~`, biến hay lệnh bên trong.
  - Còn lại vẫn hỏi: gán hai chữ khác nhau, gán trong nhánh / nhóm / ống nối, `+=`, `read`, `Set-Variable`, `eval`, `source`, `Import-Module`, gọi script `.ps1` (script có thể gán lại), `$env:`, `cd` sau khi gán, vòng lặp lồng nhau trùng tên, biến shell tự giữ (`$HOME`, `$PROFILE`), dòng có backtick, chú thích hay heredoc. Biết chắc shell nào chạy (`Bash`, `PowerShell` của Claude, `bash -lc '…'`) thì cú pháp của shell kia không tính là gán.
- **`Write(p)` rộng hơn ở lệnh shell:** chặn cả sửa và xoá, còn với công cụ file của agy, Codex thì chỉ ghi cả file và đích của chuyển file (bảng trên).
- **Có thể hỏi thừa:** vòng lặp trên danh sách do lệnh sinh ra (`ls src | % { gc $_ }`, `for f in *.ts`), `git diff docs/x` khi `docs/x` là tên nhánh và luật là `Read(docs/**)`. `ls src | % { gc $_ }` cố ý giữ hỏi: Windows PowerShell 5.1 đưa `$_` thành tên file trơn nên lệnh đọc file cùng tên ở **thư mục hiện hành**, không phải trong `src` (kiểm 2026-12-24); không chứng minh được là nằm ngoài luật.
- **Chưa chặn:** mục **Chưa làm**.

| Nguồn | File | Được dùng |
| --- | --- | --- |
| user | `~/.silence/permissions.yaml` | allow, ask, deny |
| project | `~/.silence/projects/<repo>/permissions.yaml` (chỉ đọc từ T-074; luật mới lưu vào `.claude/settings.local.json`) | allow, ask, deny |
| repo | `.claude/settings.json` → `permissions` | **chỉ ask, deny** (repo chỉ được thắt chặt) |

**Dùng chung luật với Claude trong terminal** (ADR 0004 Decision 6, làm ở T-074, `permissions/rules.ts`). Risk Engine đọc thêm hai nguồn (`~/.claude` theo `CLAUDE_CONFIG_DIR` nếu có):

| Nguồn | File | Được dùng |
| --- | --- | --- |
| claude-user | `~/.claude/settings.json` → `permissions` | allow, ask, deny |
| claude-local | `<workspace>/.claude/settings.local.json` → `permissions` | allow, ask, deny; **chỉ ask, deny** nếu file được git theo dõi (repo tự commit file này thì coi như repo) |

- "Luôn cho phép" ghi vào `.claude/settings.local.json` thay cho `~/.silence/projects/<repo>/permissions.yaml`, để terminal cũng dùng được. Kho `~/.silence/*permissions.yaml` vẫn đọc, cho luật riêng 5ilence.
- Chặn cứng vẫn thắng mọi luật allow, từ nguồn nào cũng vậy. Luật allow không cho phép được mức đỏ, và không phủ mã `never_remember` (git huỷ thay đổi, xoá, ngoài workspace, secrets, inline/dynamic, taint…, T-161): những lệnh đó luôn hỏi lại và thẻ không có "Luôn cho phép".
- Hai file trên thêm vào mục tiêu `POLICY_TAMPER` (`risk/classify.ts::isClaudeRulesFile`: mọi `.claude/settings.local.json`, và `.claude/settings.json` ở `~` hay ngoài workspace): agent không được sửa, bằng tool ghi file hay lệnh shell; chỉ lõi ghi khi người dùng bấm "Luôn cho phép". `.claude/settings.json` của repo vẫn sửa được như file thường (repo chỉ thắt chặt được). Các mục tiêu khác: `policy_files` trong `default_policy.yaml`.
- `settings.json` của tài khoản Claude đã thêm (`~/.claude-accounts/<id>/`, cả khi viết `$CLAUDE_CONFIG_DIR/settings.json`) cũng vậy; `.credentials.json` là bí mật ở mọi chỗ (T-227.3, [accounts.md](accounts.md)).
- **Ký tự đại diện trỏ vào file quyền** (T-302, `risk/globs.ts`, `classify.ts::globHitsPolicyFile`). Đích ghi, xoá, chuyển có `*`, `?`, `[…]` hay `{a,b}` của bash mà khớp được một file `POLICY_TAMPER` thì chặn cứng như viết đủ tên: `cp x .claude/settings.loc?l.json`, `rm .claude/*`, `Set-Content *claude/settings.local.json …`, `cp x .claude/settings.{local,b}.json`, `echo x > <dữ liệu lõi>/aud?t.jsonl`. So từng thư mục một; `*` khớp cả tên bắt đầu bằng dấu chấm (PowerShell làm vậy), `[…]` tính là một ký tự bất kỳ. Không khớp được thì giữ nhãn cũ: `cp src/*.ts out`, `cp x .claude/setting?.json` trong repo.
  - **Thư mục của file quyền không được viết ra** (`*/*.json`, `k8s/*/network.json`): chỉ chặn khi mẫu với tới một file quyền **đang có** trong workspace hay thư mục home, nên `cp src/*/*.json out` vẫn chạy. Riêng tên `settings.l…` thì luôn chặn (`cp x */settings.local.json`). Việc vắng mặt không nhìn đĩa nên chặn luôn.
  - `.`, `..`, `//` trong đường dẫn được gộp trước khi so: `.claude/./settings.local.json` cũng là file quyền.
  - Dương tính giả chấp nhận: nguồn của `cp` / `mv` cũng tính là đích (như viết đủ tên), và nội dung trông như đường dẫn (`Add-Content .gitignore ".claude/*"`; dùng `echo … >> .gitignore` thì không).
- **Đích ghi thật của lệnh shell** (T-315, `classify.ts::judgeWrites` dùng `risk/fileUses.ts`). Ngoài việc so chữ từng đối số, Risk Engine xét từng file mà lệnh ghi, tính cả `cd`, tên file giữ nguyên khi chép vào thư mục, và biến mà chính lệnh gán giá trị rõ.
  - **Đích là file quyền** → `POLICY_TAMPER`: `cp e/settings.local.json .claude/`, `cd .claude; cp b settings.local.json`, `uniq b .claude/settings.local.json`. Chép, chuyển, đổi tên nguyên thư mục `.claude` / `.silence` của workspace hay home cũng vậy (`cp -r e/.claude .`, `mv .claude old`), cả liên kết tới đó (`New-Item -ItemType Junction -Target .claude`, `cp -al .claude x`).
  - **Có thể là file quyền nhưng không chắc** → hỏi (`WRITE_UNCLEAR`): `cp e/* .claude/`, `mv e .claude` khi chưa có `.claude`, `.claude` của thư mục khác, `git checkout HEAD .claude/settings.local.json`. `rm -rf .claude` vẫn hỏi như trước (`FS_DELETE`). `cp -r e/. .`, `mv e/.* .` chỉ bị chặn khi `e/.claude/settings.local.json` đang có, `cp -r e/* .` khi đó thì hỏi (Git Bash bỏ qua tên bắt đầu bằng dấu chấm, PowerShell thì không).
  - **Lệnh mang nhãn chỉ đọc mà ghi file** thêm nhãn `WRITE_WS`: `sort -o f`, `uniq a f`, `tree -o f`, `find -fprint f`, `git diff --output=f`. Ask và Plan từ chối; Auto vẫn tự chạy khi đích rõ và trong workspace. `ForEach-Object Delete` thì Auto cũng hỏi (T-341).
  - **Ghi file mà không rõ ghi vào đâu** → hỏi (`WRITE_UNCLEAR`, không nhớ được): `cp a $x`, `cp a dist/$name.js` (biến có thể chứa `..`). Chính lệnh gán giá trị rõ (`$d='C:\x'; Set-Content $d y`) thì xét theo giá trị đó.
  - **Thư mục ra của lệnh build hay script nằm trong biến** (T-233): `tsc --outDir $X`, `cargo build --target-dir=$X`, `node b.js -o $X` cũng hỏi `WRITE_UNCLEAR`. **Còn hở (tự chạy):** tuỳ chọn mà lõi không biết là nơi ghi (`dotnet build -p:OutputPath=$X`, `prettier --write $X`), biến môi trường (`CARGO_TARGET_DIR=$X cargo build`), đối số trần của script (`node b.js $X`). Đọc qua biến giữ như cũ (user chọn 2026-12-26).
  - **Tên viết khác:** dấu chấm hay dấu cách cuối tên và `::$DATA` bị bỏ trước khi so; liên kết và tên ngắn 8.3 **đang có trên đĩa** được dò tới file thật, cho cả công cụ sửa file.
  - **Việc vắng mặt** không nhìn đĩa; đường dẫn ngoài workspace vẫn xét theo chữ như trước, còn lại do sandbox giữ.
- **Thư mục chat** (T-226, [ADR 0007](../adr/0007-multi-ai-orchestration.md) Decision 2): `<dữ liệu lõi>/chats/<chat-id>/` (`chat.jsonl` giữ cả cuộc chat và cờ taint) là "gốc thứ hai" của chat, **chỉ đọc với AI**. Truyền `chatDir` vào `classify` (`RiskCtx`, `sessions/manager.ts::decideInner`); AI con và reviewer dùng chung `id` nên đọc được thư mục của chat cha.
  - **Đọc thư mục của chính chat này** bằng tool `read`/`glob`/`grep` hoặc lệnh đọc có tên (`Get-Content`, `Get-ChildItem`, `Get-Item`, `Test-Path`, `Select-String`, `findstr`, `rg`, `grep`, `head`, `tail`, `wc`, `cat` = `Get-Content`): không gắn `FS_OUTSIDE_WS`, tự chạy, vẫn hiện bước và ghi audit; ở Ask/Plan cũng được. Đường dẫn phải nằm trong thư mục cả theo chữ **và** theo file system (`fs.realpath`: junction, symlink, tên ngắn 8.3 trỏ ra ngoài thì không tính); dạng `/C:/…` của agy được chấp nhận.
  - **Mọi thứ khác vẫn như ngoài workspace** (`FS_OUTSIDE_WS`, hỏi, không nhớ được): chat khác, `..`, `cd` vào thư mục chat (đường dẫn tương đối của lệnh sau đó tính theo workspace, không phải thư mục vừa `cd`), chạy script nằm trong đó, và lệnh không nằm trong danh sách đọc có tên (`tee`, `sort -o`, `uniq in out`, `find -fprint`… có thể ghi).
  - **Ghi, sửa, xoá, chuyển vào thư mục của bất kỳ chat nào** (kể cả `>`, đích của move và đường dẫn `$env:LOCALAPPDATA\silence\core\chats\…`): `POLICY_TAMPER`, chặn cứng ở Manual / Accept edits / Auto (**Bypass vẫn cho**, như mọi chặn cứng). Hệ quả: `Copy-Item <thư mục chat>\chat.jsonl x` cũng bị chặn vì mọi đường dẫn của lệnh ghi được coi là đích; AI đọc trực tiếp được nên không cần chép.
  - **Dữ liệu lõi** (T-232): phần còn lại của `<dữ liệu lõi>` (`SILENCE_CORE_DATA` hoặc `%LOCALAPPDATA%\silence\core`: nhật ký `sessions/<id>/events.jsonl`, `audit.jsonl`, `verify-approvals.jsonl`, `repo-config-approvals.jsonl`, `remote.json`, `prs.json`, `apps/`, thư mục `agy/` gồm cả `settings.json` giữ cờ `strict`) cũng chặn cứng `POLICY_TAMPER` khi **ghi, sửa, xoá, chuyển vào** (tool ghi file, lệnh ghi đã biết, `>`, đích của move). **Đọc** không đổi: hỏi như ngoài workspace (`FS_OUTSIDE_WS`), trừ thư mục skill của agy (mục **Thư mục skill**). Truyền `coreDir` vào `classify` (`RiskCtx`, `decideInner`, và lệnh `verify.yaml` ở `gateVerify`). Khớp theo vị trí thật (cả qua link, như thư mục chat) **và theo tên** trên mọi đường dẫn: `…/silence/core/…` (`$LOCALAPPDATA/silence/core/x` là đường dẫn không xác định nên phải khớp theo tên) và tên biến `SILENCE_CORE_DATA`. Thư mục `agy/` cũng vậy, trừ hai loại file ở mục **File riêng của agy** ngay dưới. agy 1.5.x tự ghi kế hoạch vào `agy/antigravity-cli/brain/` mà không xin quyền nên không qua `classify` (`breaksStrict` chỉ miễn lệnh đọc/ghi nằm trọn trong `brain/`, T-234; phần còn lại của thư mục agy chạy không hỏi thì chặn agy). Dương tính giả chấp nhận: một thư mục `silence/core` trong dự án cũng bị chặn ghi (`node_modules/@silence/core` thì không). Workspace nằm trong thư mục lõi (`SILENCE_CORE_DATA` bao trùm repo) thì luật này tắt, để không chặn mọi lệnh ghi.
  - **File riêng của agy** (T-255, T-262; `backends/agy/ownFiles.ts::isOwnFile`): agy 1.6.0 chạy `strict` nên xin quyền cả với file của chính nó. Hai việc sau chạy không hỏi, chỉ trong phiên agy:
    - **Ghi kế hoạch:** `write_file` / `edit_file` vào một file `.md` nằm ngay trong `agy/antigravity-cli/brain/<mã phiên ACP>/`, tức thư mục của đúng cuộc trò chuyện đó (chat fork dùng chung mã phiên nên dùng chung thư mục).
    - **Đọc mô tả công cụ:** `read_file` đúng file `agy/antigravity-cli/mcp/<máy chủ của chat này>/<công cụ>.json`: công cụ lõi, hoặc công cụ của máy chủ MCP dùng chung mà chat đang có (T-379.4, user duyệt 2026-12-28).
    - **Điều kiện:** mọi đường dẫn trong lời gọi (tham số, `locations`, diff) phải là đúng file đó, viết nguyên văn, trừ dấu gạch chéo trên Windows (có `..` hoặc khác chữ hoa/thường là không tính); tên kế hoạch chỉ gồm chữ, số, dấu cách, `.`, `_`, `-`, không mở đầu bằng dấu chấm hay dấu cách, không phải tên thiết bị Windows (`nul.md`); bên trong thư mục agy không có link, junction, hard link nào dẫn tới file. Không chắc thì xử lý như cũ.
    - **Không được hưởng:** lệnh shell, xoá, chuyển, MCP; `settings.json`, `mcp/`, skill (đọc thì theo mục **Thư mục skill**), `.system_generated/`, `scratch/`, cuộc trò chuyện khác (ghi là `POLICY_TAMPER`, đọc thì hỏi, kể cả đọc lại kế hoạch); Claude, Codex và AI con.
    - **Cách làm:** adapter đánh dấu `ToolCall.ownFile`, `classify` cho mã `INTERNAL` nên cũng không hỏi ở Manual và phiên không người trông. Thứ tự quyết định giữ nguyên: Dừng, luật deny và ask, Ask/Plan vẫn xét (Ask/Plan từ chối ghi kế hoạch, cho đọc mô tả). Audit ghi `own_file: true`; ghi kế hoạch vẫn hiện bước; `write_file` kèm diff, `edit_file` thì không (adapter chưa đọc nội dung sửa của agy). Không làm chat tách worktree.
    - **Chấp nhận:** kiểm đường dẫn trước khi agy ghi, nên một tiến trình đang chạy vẫn kịp đổi thư mục thành link giữa hai lúc; tiến trình đó vốn tự ghi được chỗ ấy.
  - **Thư mục skill** (T-333; `risk/skills.ts`): AI mở skill bằng cách đọc `SKILL.md` và file kèm theo, nằm ngoài workspace. AI đang chạy đọc thư mục skill **của chính nó** và skill cá nhân của user (`~/.silence/plugin/skills`, mọi AI, kể cả AI user thêm; T-367.10) thì không hỏi, ở mọi chế độ quyền, cả Ask, Plan và phiên không người trông. Chỉ mở việc đọc: ghi, xoá, chạy script trong đó xét như trước.
    - **Danh sách cố định trong code** (`skillDirs`); cấu hình của repo và nội dung chat không thêm được thư mục nào. Tính theo AI đưa ra lệnh gọi: AI con và reviewer theo CLI của chính nó, không theo chat cha; lệnh đến muộn của CLI vừa bị đổi vẫn tính theo CLI đó.

      | AI | Thư mục |
      | --- | --- |
      | Mọi AI | `~/.silence/plugin/skills`: lõi nối vào `~/.claude/skills` cho Claude (T-091), báo cho AI khác khi mở phiên (`personalText`). Phần còn lại của `~/.silence` (hồ sơ, luật quyền) vẫn hỏi |
      | Claude | `~/.claude/skills` |
      | Codex | `$CODEX_HOME/skills` (mặc định `~/.codex/skills`, gồm skill có sẵn ở `.system`), `~/.agents/skills` |
      | agy | `<dữ liệu lõi>/agy/antigravity-cli/builtin/skills` (có sẵn), `<dữ liệu lõi>/agy/config/skills` (user cài) |

    - **Mở cho:** công cụ đọc (`read`, `grep`, `glob`; mẫu `glob` có `..`, `{`, `~`, `$`, ổ đĩa hay bắt đầu bằng dấu gạch chéo thì hỏi) và lệnh đọc.
    - **Cả dòng lệnh phải khớp một mẫu hẹp** (`plainlyReads`), không khớp thì xét như chưa có ngoại lệ:
      - **Lệnh:** `Get-Content`, `Get-ChildItem`, `Get-Item`, `Test-Path`, `Select-String` và tên tắt; `cat`, `ls`, `head`, `tail`, `wc`, `rg`, `grep`; `echo`. Nối bằng `;`, `&&` hoặc xuống dòng. Sau `|` chỉ có `Select-Object`, `Select-String`, `Measure-Object`, `Out-String`, `head`, `tail`, `wc`, `rg`, `grep`, không kèm đường dẫn.
      - **Đối số:** tuỳ chọn trong danh sách cố định, đường dẫn đầy đủ, chữ cần tìm (chữ, số, `_`, `.`, `#`, `-`, dấu cách). Biểu thức như `'a|b'`, `'^x'`, `'\bx'` vẫn hỏi.
      - **Shell bọc ngoài:** `powershell -Command`, `pwsh -Command`, `bash -lc` với một chuỗi duy nhất; shell gọi bằng tên trần hoặc từ chỗ cài của hệ thống, không phải `./bash`. Đường dẫn của shell có thể viết `\\` thay cho `\`: Codex viết vậy khi chuỗi có dấu nháy đơn. `cmd /c` thì hỏi.
      - **Vì sao hẹp vậy:** shell và chương trình còn tự tách lại chữ mà bộ tách lệnh không thấy: `$x=iex (Get-Content <skill>/run.ps1)`; PowerShell 5.1 làm rơi nháy nên `rg -e 'a b\' ' --pre=python …'` chạy được script; `Get-Content list.txt | Get-Item` mở file ghi trong danh sách; `grep x '@list'` đọc thêm đối số từ file. Mẫu chỉ nhận chữ vẫn vô hại khi mất nháy. Muốn nới thì thêm ca tấn công vào `risk/skills.test.ts` trước.
    - **Đường dẫn phải đầy đủ và viết rõ:** có `..`, biến, `~` ở đầu, ký tự đại diện, dấu nháy, `:` thứ hai, đường dẫn mạng, dạng `/c/…` của Git Bash, tên kết thúc bằng dấu chấm hay dấu cách → hỏi. File phải đang có.
    - **Xét theo chỗ thật trên đĩa:** link, junction trỏ ra ngoài (kể cả sang skill của AI khác) → hỏi; trỏ sang thư mục khác trong danh sách của chính AI đó thì được. Chính thư mục skill là link do user tạo thì tính nơi nó trỏ tới. File có hard link → hỏi.
    - **Đọc cả thư mục** (`rg x <thư mục>`, `Get-ChildItem`): bên trong có link, hard link, tên bí mật, hoặc một lời gọi phải soi quá 500 mục → hỏi. Đọc thẳng file tên bí mật: `SECRET_READ`.
    - **Luật của user thắng:** deny và ask khớp thì vẫn từ chối, vẫn hỏi. Chat đã taint: công cụ đọc vẫn chạy, lệnh shell hỏi (`TAINTED_CONTEXT`) như mọi lệnh khác. Đọc skill không làm chat taint.
    - **Vẫn hỏi:** skill nằm trong plugin của CLI (vd `~/.codex/plugins/cache`), `~/.gemini` (agy trong 5ilence không nạp), nhiều file nối bằng dấu phẩy (`Get-Content a,b`), `sed`, `find`. Lệnh `verify.yaml` và việc vắng mặt không có ngoại lệ này.
    - **Chấp nhận:** kiểm trước khi CLI đọc, nên một tiến trình đang chạy vẫn kịp đổi file thành link giữa hai lúc. File thường mang nội dung `!<symlink>` và thuộc tính System là link với Git Bash mà Windows không báo.
  - **Chưa chặn:** lệnh ghi mà bộ phân loại không nhận ra là ghi (`tee`, `sort -o`, `sed -i`, `node -e`…, `Set-Location <lõi>; Set-Content x`) vẫn chỉ "hỏi" như thư mục chat.
  - **Đường dẫn bắt đầu bằng biến shell** (T-235): `$USERPROFILE/x`, `${HOME}/x`, `$APPDATA\x`, `$d\x`, `$env:X` coi là **không xác định** (ngoài workspace), như `~` và `$HOME`: ghi/đọc hỏi (`FS_OUTSIDE_WS`), `.claude/settings.json` dưới đó là `POLICY_TAMPER`. Ngoại lệ duy nhất: `$PWD` / `${PWD}` đúng tên (tính là workspace). Xoá đệ quy: biến chỉ thư mục hệ thống (`SYSTEM_PATH_VARS` trong `classify.ts`: `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `WINDIR`, `TEMP`…, mọi `$env:…`) vẫn chặn cứng `FS_DELETE_SYSTEM`; biến lạ (`rm -r $out/dist`) chỉ hỏi (`FS_DELETE` + `FS_OUTSIDE_WS`, không nhớ được) vì có thể là thư mục build. Cũng tính cho tham số `-Path:<đường dẫn>` của PowerShell và `cd $VAR` (hỏi, vì đường dẫn tương đối của lệnh sau đó vẫn tính theo workspace). `${NAME}` được parser giữ nguyên một từ. Dương tính giả chấp nhận: `cd $dir; npm test` giờ hỏi.
  - **Công tắc cmd có giá trị đường dẫn** (T-236): `/log:C:\x`, `/out:C:\x`, `/g:C:\Users\me\.ssh\id_rsa`, `/EXCLUDE:.env`, `/g:$env:X\y` (`/<tên>:<giá trị>`, tên công tắc dài bao nhiêu cũng được) xét phần sau dấu `:` y như đường dẫn trần cùng chỗ: ngoài workspace hỏi (`FS_OUTSIDE_WS`), tên bí mật là `SECRET_READ`, `rd /s /q /out:C:\x` là `FS_DELETE_SYSTEM`. Giá trị không phải đường dẫn (`/w:5`, `/t:Build`, `/g:list.txt`) vẫn là công tắc, bị bỏ qua. Dạng `/C:/x` của agy là đường dẫn, không phải công tắc. Dương tính giả chấp nhận: `findstr /c:"C:\Users" f` (`/c:` là chuỗi tìm, không phải tệp) giờ hỏi. Công tắc trần (`/s`, `/q`, `/c`) và đường dẫn Unix / Git Bash ngắn (`/c`, `/tmp`) trông giống nhau (T-237), nên phân biệt theo chương trình: chương trình chỉ có trên Windows (`robocopy`, `taskkill`, `findstr`, `dotnet`, `cmd`…) coi `/x` là công tắc; chương trình cũng có ở Git Bash hoặc là alias PowerShell (`dir`, `rd`, `del`, `copy`, `move`, `find`, `sort`, `cd`…) chỉ coi đúng các chữ công tắc của nó là công tắc, và không khi dòng có tuỳ chọn kiểu Unix (`find /c -name x`), `cd /d` đứng một mình, hay `move a.txt /y` thiếu đối số; chương trình ngoài hai bảng coi `/x` là đường dẫn (`rm -rf /c` chặn, `cp x /tmp`, `ls /c`, `cd /c` hỏi). Thư mục gốc Unix (`/tmp`, `/usr`, `/etc`…) không bao giờ là công tắc; giá trị sau `=` (`--output=/tmp`) hay sau `-o` / `--output` là đường dẫn; hai đối số đầu của `robocopy` là đường dẫn (Git Bash đổi `/c` thành `C:/`). `/w:5`, `/?` luôn là công tắc. Còn hở: `dir /c`, `find /c "x" f` (chữ trùng ổ đĩa, lệnh chỉ đọc) vẫn là công tắc; `//x` (Git Bash viết công tắc Windows) hỏi như đường dẫn, trừ `cmd //c`.
  - **Dấu `=` trong đường dẫn** (T-238): mỗi đối số cho một danh sách giá trị cần kiểm: cả token (`type C:\x\a=b`, `rm -rf C:\Users\me\x=y`) và phần sau **mỗi** dấu `=` (`/p:OutDir=C:\x`, `--define=OUT=C:\x`, `-Path:C:\x\a=b`), mỗi giá trị đi qua cùng luật đường dẫn như đường dẫn trần: ngoài workspace hỏi, xoá ngoài workspace chặn cứng. Tuỳ chọn có giá trị (`--out=/tmp`) không bị coi cả token là đường dẫn, chỉ phần sau `=`. Dương tính giả chấp nhận: `prefix=src/x` bị xét thêm như đường dẫn tương đối, vẫn trong workspace nên không đổi tầng. **Giá trị ngăn bằng dấu phẩy** (T-242): mỗi giá trị có dấu phẩy còn được xét **từng mảnh** như một đường dẫn riêng (`Get-Content a.txt,C:\x\secret` hỏi `FS_OUTSIDE_WS`, `Get-Content a.txt,.env` là `SECRET_READ`, `Remove-Item -Recurse src,C:\Windows` bị chặn `FS_DELETE_SYSTEM`, `tsc --rootDirs=.,C:\x` hỏi); áp cho mọi chương trình vì bộ tách lệnh không biết đang ở shell nào. Mảnh rỗng và mảnh bắt đầu bằng `%` mà không phải `%BIEN%` bị bỏ (`git log --pretty=format:%h,%an` giữ tầng cũ). **`%` và dấu tách** (T-248, T-244): một giá trị bắt đầu bằng `%` chỉ là đường dẫn khi có dạng `%BIEN%` mà sau đó không phải chữ hay `%` (`%TEMP%\x`, `%USERPROFILE%`); `git log --format=%h,%s` và `%h%n%s` là mẫu định dạng nên tự chạy như `git log` thường. Với `awk`/`gawk`/`mawk`/`nawk`, phần sau `=` chỉ gồm `/` hoặc `\` là dấu tách (`awk -v OFS=/`), không phải ổ gốc; chương trình khác (`tar --directory=/`, `make PREFIX=/`) vẫn bị xét. Bỏ sót chấp nhận: biến dính liền chữ (`%TEMP%x`) không còn bị coi là đường dẫn. Dương tính giả chấp nhận: trong bash `rm -rf build,C:\x` là một tên file lạ nhưng vẫn bị chặn; `--exclude=node_modules,.env` thành `SECRET_READ`.
  - **Cờ ngắn dính đường dẫn** (T-241): `sort -o/tmp/x`, `rg -f/etc/passwd`, `sort -o~/x`, `sort -o$HOME/x`, `sort -o../../x`, `sort -sro/tmp/x` (gom cờ) được xét phần đường dẫn dính sau chữ cờ, y như `sort -o /tmp/x`: ngoài workspace hỏi (`FS_OUTSIDE_WS`), tên bí mật là `SECRET_READ`; `curl -d@.env https://…` bị chặn như `-d @.env` (`SECRET_EXFIL`). Đường dẫn bắt đầu bằng ổ đĩa kèm dấu gạch (`C:\`, `C:/`), `/ \ ~ . $ % @`; `-Xlint:all`, `-ErrorAction:Stop`, `-o` + tên trần (`sort -oout.txt`) không đổi. Cờ nhận mẫu hoặc dấu tách không phải đường dẫn: `sed -e`, `grep -e`, `rg -e`, `awk -F`, `cut -d`, `sort -t` (`sed -es/a/b/`, `cut -d/`, `sort -t/` giữ tầng cũ). Dương tính giả chấp nhận: `gcc -I/usr/include` thêm `FS_OUTSIDE_WS` (đã hỏi sẵn vì `gcc` chưa phân loại, nhưng giờ "Luôn cho phép" không nhớ được), `rg -g.env` (tên đúng của file bí mật) thành `SECRET_READ`. Đã rà các cờ nhận mẫu còn lại (T-243): `grep -E` không nhận giá trị dính; `tar -T`/`-C`/`-X` là đường dẫn thật nên hỏi ngoài workspace là đúng; `rg -g` giữ nguyên để không mất `SECRET_READ` của `rg -g.env` (mẫu có `*` như `.env*` cũng là `SECRET_READ`, T-245), chỉ hỏi thừa khi mẫu bắt đầu bằng `/` hoặc `~`; `awk -v OFS=/` không còn bị gắn `FS_OUTSIDE_WS` (T-244, xem luật `=` ở trên); awk chưa phân loại nên vẫn hỏi `UNKNOWN_COMMAND`.
  - Kiểm thật (T-226, `backends/chatFolder.live.test.ts`, 2026-12-19): Claude (Haiku), Codex và agy đều đọc được file ngoài dự án khi lõi cho phép và trả lại đúng nội dung; không cần khai thư mục thêm cho CLI nào.
- Lệnh ghép: allow cần **mọi** đoạn khớp; ask/deny chỉ cần một đoạn. **Lệnh gói** (`powershell -Command '…'`, `bash -lc '…'`, `cmd /c …`, một đối số): Risk Engine, luật và mẫu "Luôn cho phép" xét lệnh bên trong (`risk/unwrap.ts`, T-103.9); adapter gửi nguyên dòng lệnh, thẻ quyền hiện nguyên dòng (thứ thật sự chạy). Dạng gói khác (`-EncodedCommand`, nhiều đối số, `-File`) giữ nguyên và bị xét cả dòng. **`ash -c "…"`, `dash -c "…"`** (T-256, cả `-lc`, cả sau lớp vỏ như `busybox ash -c`) được xét **cả hai cách**, cả dòng và lệnh bên trong, mức nặng hơn thắng: `ash -c "rm -rf /c"` bị chặn cứng như `sh -c "rm -rf /c"`, còn `ash -c "npm test"` vẫn hỏi. Lệnh bên trong chỉ nâng tầng vì shell ngoài có thể đọc dấu ngoặc khác bộ tách lệnh (`ash -c 'echo a\"; rm x; echo a\"'` trông như một lệnh `echo`). Luật cho dạng đứng đầu dòng: ask/deny khớp cả dòng hoặc lệnh bên trong (`Bash(rm:*)` lẫn `Bash(ash:*)`); allow phải khớp cả hai, nên `Bash(ash:*)` không cho qua `ash -c "npm install x"`; không nhớ thành "Luôn cho phép". **Mọi `sh -c`** (`sh`, `bash`, `zsh`, `ash`, `dash`, cả `.exe`; T-265) còn được đọc thêm theo đúng ngoặc của shell POSIX, chỉ để nâng tầng: các mảnh ngoặc nối lại (`bash -lc 'echo ''; rm -rf /c; echo '''` bị chặn), `\"`, chú thích `#` và thân heredoc không mở ngoặc, ngoặc cong được đọc như PowerShell. Cờ viết kiểu nào cũng nhận ra (`sh -ec`, `bash -x -c`, `bash -euo pipefail -c`, `sh -c -- "…"`, `sh -c "…" tên`); có `-c` mà không có chuỗi thì `INLINE_CODE`. `bash -lc 'npm test'`, `sh -ec 'npm test'` giữ tầng cũ. Luật: allow phải khớp **mọi** cách đọc; ask/deny khớp bất kỳ cách nào, kể cả lệnh trong `sh -c` / `cmd /c` nằm sau lớp vỏ hay trong chuỗi lệnh (`busybox sh -c "rm x"`, `cd src && sh -c "rm x"`); dòng có hai cách đọc khác nhau thì không nhớ thành "Luôn cho phép". Còn hở: Windows PowerShell 5.1 bỏ dấu `"` bên trong khi gọi chương trình, nên `bash -lc 'echo ";./x.sh;"'` vẫn tự chạy (dạng dùng `$IFS` thì bị xét). **Mọi dòng lệnh, kể cả gõ trần** (T-266), được đọc thêm theo từng shell vì không phải lúc nào cũng biết shell nào chạy, mức nặng nhất thắng: POSIX (`echo a\"; git push --force; echo a\"` hỏi như `git push --force`; cả `rm$IFS-rf$IFS/c`, `{rm,-rf,/c}`, và `g\it push` khi bỏ `\` ra tên chương trình có trong policy), PowerShell (ngoặc cong là ngoặc, `<# … #>` là chú thích), và riêng `cmd /c` (`'` không phải ngoặc, `^"` không mở ngoặc). `scripts\build.cmd` vẫn là file script. Có thể hỏi thừa: đường dẫn PowerShell kết thúc bằng `\` ngay trước ngoặc đóng (`dir "C:\x\"`). Bộ đọc chỉ xét chữ, không chạy thử, nên không bảo đảm bắt được mọi cách viết.
- **Lớp vỏ lệnh** (T-239, T-240, `risk/wrappers.ts`): `sudo`, `doas`, `nohup`, `setsid`, `winpty`, `time`, `nice`, `timeout`, `env`, `command`, `exec`, `stdbuf`, `xargs`, `watch`, `flock`, `ionice`, `taskset`, `chroot`, `strace`, `busybox`, `wsl`, cmd `start` và PowerShell `Start-Process` (`saps`) chỉ khởi chạy lệnh viết sau chúng, nên Risk Engine bóc từng lớp (kể cả lồng nhau, bỏ qua tuỳ chọn và giá trị của tuỳ chọn) rồi xét **lệnh bên trong**: `timeout 5 rm -rf /c`, `env rm -rf /c`, `nice -n 10 rm -rf /c`, `env -S "rm -rf /c"`, `xargs rm -rf /` bị chặn cứng như `rm -rf /c`; `timeout 60 npm test`, `env CI=1 npm test` có tầng của `npm test` (`logged`), giống `CI=1 npm test`. `sudo`/`doas` còn thêm `SYSTEM_CHANGE`. Không có lệnh bên trong thì không bóc (`env` vẫn là `ENV_READ`, `command -v git`, Windows `timeout /t 5`). `xargs` và `env -S`/`-C` luôn thêm `UNPARSED` (đối số thật đến từ stdin hoặc một chuỗi, nên ít nhất hỏi); `xargs -I %` không coi `%` là đường dẫn. Lớp vỏ viết dạng đường dẫn (`/usr/bin/env`) vẫn bị kiểm như chương trình ngoài workspace. `bash -c "…"` / `cmd /c …` / `powershell -Command "…"` đứng sau lớp vỏ hoặc trong chuỗi lệnh (`timeout 5 bash -c "rm -rf /c"`) được xét thêm lệnh bên trong, chỉ để nâng tầng. **Biến gán trước lệnh** (`NAME=value cmd`, `env NAME=value cmd`): giá trị trông như đường dẫn được kiểm như đường dẫn đọc (`OUT=C:\x npm run build` hỏi); biến chạy được code (`PATH`, `NODE_OPTIONS`, `GIT_PAGER`, `EDITOR`, `GIT_SSH_COMMAND`…) có giá trị là đường dẫn hoặc cả dòng lệnh (`GIT_PAGER="sh -c x"`) thành `UNPARSED`, và `LD_PRELOAD`, `BASH_ENV`, `PROMPT_COMMAND`… luôn thế; `CI=1`, `GIT_PAGER=cat`, `NODE_OPTIONS=--max-old-space-size=4096` giữ nguyên. **Luật allow / ask / deny** nhìn xuyên lớp vỏ: allow chỉ khớp **lệnh bên trong** (`Bash(timeout:*)` không cho qua `timeout 5 npm install x`; `Bash(npm test:*)` cho qua `timeout 60 npm test`), ask/deny khớp bất kỳ lớp nào (`Bash(rm:*)` bị từ chối chặn cả `timeout 5 rm x`); lệnh có lớp vỏ không còn được nhớ thành mẫu "Luôn cho phép". **Lớp vỏ nhận cả dòng lệnh** (`env -S`, `watch`, `wsl`, `flock -c`, `start`, `Start-Process`; T-258) theo cùng nguyên tắc: allow cần **mọi** lệnh trong chuỗi khớp, ở mọi cách đọc và mọi lớp (`Bash(watch:*)` không cho qua `watch npm install x`; `Bash(npm test:*)` cho qua `timeout 5 watch npm test`, không cho qua `watch "npm test; npm install x"`); ask/deny khớp bất kỳ lệnh nào trong chuỗi, từng lớp vỏ hoặc cả dòng (`Bash(npm publish:*)` bị từ chối chặn cả `wsl npm publish`). Lệnh trong `sh -c "…"` nằm sau lớp vỏ hay trong chuỗi lệnh cũng phải khớp (`Bash(bash:*)` không cho qua `nohup bash -lc "npm install x"`). `start .`, `start ..` chắc chắn chỉ mở thư mục nên luật xét chính lớp vỏ; từ khác sau `start` (`start src`) có thể là chương trình nên vẫn xét như lệnh. Lệnh lồng hàng trăm lớp vỏ, quá dài để đọc hết, thì bị từ chối. Riêng `env -S`, `wsl`, `start`, `Start-Process` luôn là `UNPARSED` nên vẫn hỏi dù luật allow khớp. Tuỳ chọn được đọc như getopt: tuỳ chọn ngắn gộp (`strace -fo out.txt cmd`, `env -iu FOO cmd`), tuỳ chọn dài viết tắt theo tiền tố duy nhất (`env --u X cmd` là `--unset X`); tuỳ chọn lạ có thể nhận giá trị nên lớp vỏ thành `UNPARSED` (`env -P x cmd` hỏi). `watch`, `wsl` (không `-e`) và `flock <file> -c "…"` đưa các từ còn lại cho shell nên được nối lại thành một dòng lệnh rồi xét (`watch "ls; rm -rf /c"` bị chặn); file khoá của `flock` được kiểm như đường dẫn ghi, thư mục gốc mới của `chroot` như đường dẫn đọc. Dạng không chạy lệnh nào thì không bóc (`ionice -p 12`, `taskset -p 3 12`, `flock 9`, `busybox --list`, `wsl --list`, `wsl --unregister x` vẫn là chương trình lạ, hỏi). Lớp vỏ không đọc chắc thì lệnh bên trong chỉ **nâng** tầng, không hạ dưới **hỏi** (`UNPARSED`): `chroot` (đường dẫn bên trong thuộc gốc khác), `strace` (quá nhiều tuỳ chọn dài), `wsl` (đường dẫn Linux), `Start-Process` (danh sách đối số mảng/chuỗi) và `start` (vừa là lệnh của cmd vừa là alias `Start-Process` của PowerShell; từ đầu tiên có thể là tiêu đề cửa sổ vì ngoặc đã mất, nên mọi cách đọc đều được xét: `start "echo" rm -rf /c` bị chặn); `ionice -c3 npm test`, `taskset 0x3 npm test`, `flock x.lock npm test`, `watch git status`, `busybox ls` có tầng của lệnh bên trong. `Start-Process … -Verb RunAs` thêm `SYSTEM_CHANGE`. Tham số lạ của `Start-Process` và tuỳ chọn lạ của lớp vỏ được đọc cả hai cách (có và không nhận giá trị). Còn hở (vẫn hỏi): `-ArgumentList ('a','b')` có ngoặc đơn (bộ tách lệnh tách ngoặc ra thành lệnh riêng); `strace -o "|cmd"` không xét `cmd`.
- **Dòng lệnh nằm bên trong và cách viết lạ** (T-285, `risk/unwrap.ts::shellRuns`, `insideReadings`). Mọi dòng mà một lớp vỏ hay một shell bên trong lệnh sẽ chạy được xét theo **mọi** kiểu ngoặc như dòng ngoài cùng, chỉ để nâng tầng; Risk Engine và luật quyền dùng chung bộ đọc:
  - **Chuỗi của lớp vỏ:** `watch 'echo a\"; rm -rf /c; echo a\"'`, `flock x.lock -c '…'`, `wsl '…'`, `env -S '-i rm -rf /c'`, `env -S rm -rf /c` bị chặn như lệnh bên trong. `bash -lc '…'; lệnh khác '…'` không bị coi là một chuỗi.
  - **`cmd`:** `/c`, `/k`, `/r`, `//c` (Git Bash), công tắc đứng trước hoặc dính (`cmd /q /k`, `cmd/c`), công tắc dính tên lệnh trong đó (`cmd /c rd/s/q src`, `cmd /c start/b …`). `cmd /s /c "npm test"` vẫn hỏi như trước.
  - **Mã qua stdin:** trình thông dịch không được chỉ tên script thì stdin là mã: `bash <<< '…'`, `python <<EOF` là `INLINE_CODE` (chuỗi của `<<<` được xét như lệnh); `echo '…' | bash -x`, `| (bash)`, `| py -3` là `DYNAMIC_EXEC`. Có script, `-m` hay `-c` thì stdin là dữ liệu, giữ tầng cũ (`cat a | python x.py`, `| python -m json.tool`).
  - **PowerShell:** `powershell "git push --force"` (không có `-Command`), `-cwa`, `-Command:…` được xét lệnh bên trong; mọi dạng viết tắt của `-EncodedCommand` là `ENCODED_COMMAND`; `-File -` đọc mã từ stdin.
  - **Tên chương trình có gạch chéo** chỉ là script của dự án (`RUN_SCRIPT`) khi là `./x`, đường dẫn đầy đủ, có đuôi script, nằm trong `node_modules/` hay thư mục đầu ra (`target/`, `build/`, `dist/`, `out/`, `bin/`: `cargo build && target/debug/app`), hoặc file có thật trong workspace (kể cả sau `cd sub &&`). Không thì hỏi (`UNKNOWN_COMMAND`), vì gạch chéo có thể bị shell bỏ đi: `rd/s/q src`, `start/b npm publish` (T-257), `dock\er push x`, `</dev/null npm publish`. Việc vắng mặt không nhìn đĩa nên giữ cách cũ.
  - **File dính vào `<`** (`cat <.env`) được kiểm như đường dẫn đọc.
  - **`\` giữa tên file ngoài ngoặc** được đọc thêm như Git Bash (chỉ cho lệnh shell, không cho đường dẫn `C:\…` và công cụ sửa file): `cat .e\nv` là `SECRET_READ`, `echo x > .claude/settings.l\ocal.json` là `POLICY_TAMPER`, `cp a C\:/x` ra ngoài workspace. `rg "secrets\.X"` (trong ngoặc) không bị. Có thể hỏi thừa: `.\env` trong PowerShell.
  - **Lồng quá sâu:** mỗi dòng chỉ xét một lần nên `start start … x` không còn làm treo lõi; hàng trăm lớp vỏ thì `classify` ném lỗi và lời gọi bị từ chối (`insideLimit`, chung với luật quyền).
  - Còn hở (tự chạy): `cat $'.env'`; chỉ lệnh đầu trong `| (a; bash -x)` được coi là đọc ống nối; công tắc dính và `^` chỉ được đọc đúng khi thấy `cmd /c`, nên dòng gõ trần trong cmd.exe (`type .e^nv`) không được đọc.
- **Mã viết ngay trên dòng lệnh** (T-289, `risk/inline.ts`) là `INLINE_CODE` (hỏi, không nhớ được) ở mọi cách viết đã biết, không chỉ `python -c`, `node -e`: cờ gộp hay dính (`perl -ne`, `ruby -lane`, `python -uc`, `python -Bc'…'`), `node --eval=…` / `--print` / `-pe`, `--import=data:…`, `bun -be`, `bun exec`, `bun repl -e`, `deno eval`, `python -m timeit '…'` (cả qua `-m cProfile`, `-m runpy`…), `perl -M'x;mã'`, cả khi tên có số phiên bản (`python3.11`), là bộ chạy của dự án (`node_modules/.bin/tsx -e`) hay được gọi qua `bun run`. Tuỳ chọn được đọc theo cách của từng trình thông dịch và chỉ tới tên script: `node x.mjs --print`, `python -X utf8 calc.py`, `ruby -Itest x.rb` vẫn là chạy script.
  - **Từ không đọc chắc được thì hỏi:** trước tên script hoặc ở chính chỗ của nó mà có biến (`X=-c; python $X '…'`, `python "$f"`; trừ `$PWD`), mảng PowerShell (`@a`), `$'-c'`, mẫu `*` / `?` khớp được file tên `-c` (`python ?c`, không phải `*.js`), từ có `,-` (PowerShell tách làm hai), ngoặc nhọn dính sau tuỳ chọn (`--ev{al=…}`). `\-c`, từ bị cắt bằng `\` xuống dòng, và khoảng trắng chỉ PowerShell hiểu (U+00A0…) được đọc thêm theo từng shell, cho mọi lệnh.
  - **Qua `bun run` / `bun x`:** trình thông dịch được đọc như khi gọi thẳng, kể cả sau lớp vỏ (`bun run timeout 5 node --eval=…`); shell (`bun run bash …`) thì luôn hỏi. Chương trình khác: xem T-303 ngay dưới.
  - **Có thể hỏi thừa:** tuỳ chọn lạ của node / bun có thể nhận giá trị nên bộ đọc xét tiếp từ sau nó (`node --cờ-lạ x.js --print`); `bun --filter '*' build`; ghi nội dung có dạng `env:x` hay `alias:x`.
  - **Biến và ổ của PowerShell mang mã:** `PERL5OPT`, `PERL5DB`, `BUN_OPTIONS` đặt trước lệnh hay qua `$env:`; ghi vào `env:`, `function:`, `alias:` (`Set-Content function:ls '…'`) là `UNPARSED`.
  - **Còn hở (tự chạy):** tên ổ ghép từ nhiều mảnh (`$p='en'+'v:PERL5OPT'; Set-Content $p …`); mã qua ống nối vào chế độ tương tác (`… | python -i a.py`, `| python -m code`); `npm test --node-options=--import=data:…`.
  - **Không có ngoại lệ cho lệnh chỉ thay chữ** (user chốt 2026-12-23): `perl -i -pe 's/a/b/' f` cũng hỏi. Chuỗi `s/…/…/` có thể chạy mã, và chữ perl nhận được còn khác nhau giữa bash, PowerShell và cmd nên không phân biệt chắc được. Sửa file bằng công cụ sửa file thì ở Auto không phải hỏi.
- **`bun run <chương trình>` và `python -m <công cụ gói>`** (T-303, `classify.ts::bunPrograms`, `startedPrograms`). `bun run` chạy mọi chương trình có trên máy khi không có script trùng tên, nên lệnh bên trong được xét thêm như gõ thẳng: `bun run rm -rf src` hỏi như `rm -rf src`, `bun run git push origin main` là `GIT_PUSH_DEFAULT`. `bun add`, `bun install`, `bun remove`, `bun update`… là `PKG_INSTALL`; `bun x`, `bun create` là `PKG_EXEC`, như `npm install`, `npx`.
  - **Vẫn là chạy script** (`RUN_SCRIPT`): tên có trong `scripts` của `package.json` mà bun sẽ đọc (thư mục workspace, thư mục sau `cd` hay `--cwd`, tính lên tới file gần nhất); file nguồn (`bun run x.ts`); chương trình trong `node_modules/.bin` mà policy không biết tên; có `--filter` / `--workspaces` thật (bun chỉ chạy script; `--title --filter rm` thì không). Tên lạ không kèm gì ngoài tuỳ chọn (`bun run dev`) cũng vậy, vì shell có thể đang đứng ở thư mục khác; `start`, `watch` tương tự. `format` chỉ là công cụ xoá đĩa khi có ổ đĩa đi kèm (`bun run format c:`). Tên lạ có đối số và không tìm thấy script thì hỏi (`bun run docker push x`). Việc vắng mặt chỉ xét chữ.
  - **`python -m`** với một công cụ policy biết (`pip`, `pipx`, `twine`, `poetry`, `uv`, `pytest`, `mypy`…) được xét như gõ thẳng công cụ đó, ở mọi cách viết (`-mpip`, `-Im pip`, `-X utf8 -m pip`, `-m cProfile -m pip`, `-m pip.__main__`): `python -m pip install x` là `PKG_INSTALL`, `python -m twine upload` là `PKG_PUBLISH`. `python -m pip list|show|freeze|check|help|debug|inspect` vẫn tự chạy. Đối số của một script không tính: `python -m cProfile app.py start`.
  - **Còn hở:** luật deny / ask chỉ thấy chữ `bun run …`, `python -m …`: deny `Bash(rm:*)` không khớp `bun run rm x` (Risk Engine vẫn hỏi). Luật allow `Bash(bun run:*)` vẫn phủ `bun run docker push x`; riêng cài gói thì không (T-316, ngay dưới).
- **deno cài gói và chạy mã từ mạng** (T-316, `risk/inline.ts::denoRemote`). `deno add`, `deno install`, `deno remove`, `deno update`, `deno upgrade`… là `PKG_INSTALL`; `deno x`, `deno create`, `deno init --npm` là `PKG_EXEC`; `deno publish`, `deno deploy` là `PKG_PUBLISH`.
  - **Địa chỉ mạng ở chỗ của script** (`https:`, `http:`, `npm:`, `jsr:`) là `PKG_EXEC`, như `npx`: `deno run https://…`, `deno npm:x`, `deno serve jsr:…`, mọi file của `deno test` / `bench` / `cache` / `check`, và `--import-map=`, `--preload=`, `--import=`, `--require=`, `--config=` trỏ ra mạng.
  - **Vẫn là chạy script:** file trong workspace (`deno run src/x.ts`), `deno task`, `deno test`. Địa chỉ là đối số của script hay của task (`deno run a.ts https://api…`), `--location`, `--reload=…` không tính.
  - **"Luôn cho phép"** lưu `Bash(deno add:*)`, hoặc tới hết địa chỉ (`Bash(deno run -A https://x/y.ts:*)`). Trước T-316 nút này lưu `Bash(deno:*)`.
- **`pipenv`, `conda`, `gem`, và địa chỉ của `uv run`, `go run`** (T-322, `risk/inline.ts::remoteCode`, `rubyGem`).
  - **Cài gói hỏi như `pip install`**, gõ thẳng hay qua `python -m`, `ruby -S`: `python -m pipenv install x`, `python -m conda env create`, `ruby -S gem install x` là `PKG_INSTALL`; `gem exec x` là `PKG_EXEC`. `mamba`, `micromamba` được xét như `conda`.
  - **Lệnh chỉ xem qua `python -m`, `ruby -S` vẫn tự chạy:** `python -m pipenv graph`, `python -m conda list`, `ruby -S gem list`, `--version`, `--help`. Lệnh con khác thì hỏi như lệnh lạ: `python -m pipenv run x` chạy được mọi chương trình. Gõ thẳng (`conda list`) vẫn hỏi như trước.
  - **Mã từ mạng là `PKG_EXEC`:** địa chỉ ở chỗ của script hay trước nó (`uv run https://…`, `uv run --index https://… a.py`), `uv run -w x` (dạng ngắn của `--with`), `go run x@latest`, `go run -mod=mod x.example/a`. Đối số của chương trình không tính: `uv run a.py https://api…`, `go run ./cmd a@b`.
  - **"Luôn cho phép"** lưu tới hết địa chỉ (`Bash(go run x@latest:*)`); `uv run -w x a.py` và `ruby -S gem install x` lưu đúng nguyên lệnh.
- **Luật allow và lệnh cài gói nằm bên trong** (T-316, `risk/installs.ts::fetchingWords`, `rules.ts::allows`). Luật allow chỉ phủ lệnh cài gói hay chạy mã từ mạng khi nó **viết ra đúng những chữ làm nên việc đó** (user chốt 2026-12-25, chấp nhận thêm thẻ hỏi).

  | Luật allow | Lệnh | Kết quả ở Auto |
  | --- | --- | --- |
  | `Bash(bun run:*)`, `Bash(python:*)` | `bun run npm install x`, `python -m pip install x` | hỏi |
  | `Bash(bun:*)`, `Bash(deno:*)` | `bun add x`, `deno add x`, `deno run npm:x` | hỏi |
  | `Bash(uv run:*)`, `Bash(docker exec:*)` | `uv run pip install x`, `docker exec app sh -c "npm install x"` | hỏi |
  | `Bash(uv run:*)`, `Bash(go run:*)`, cả `Bash(uv:*)`, `Bash(go:*)` | `uv run https://…`, `go run x@latest` (T-322) | hỏi |
  | `Bash(uv run:*)`, `Bash(go run:*)` | `uv run a.py`, `go run ./cmd` | tự chạy |
  | `Bash(go run x@latest:*)` | `go run x@latest` | tự chạy |
  | `Bash(bun run npm install:*)` | `bun run npm install x` | tự chạy |
  | `Bash(npm:*)`, `Bash(uv pip:*)` | `npm install x`, `uv pip install x` | tự chạy: luật gọi thẳng tên trình quản lý gói |
  | `Bash(bun run:*)`, `Bash(python:*)` | `bun run dev`, `bun run pnpm lint`, `python -m pip list` | tự chạy |

  - **Luật không có điều kiện** (`Bash`, `Bash(*)`) vẫn phủ mọi lệnh, kể cả cài gói.
  - **Viết ra** nghĩa là: thay chữ đó bằng chữ khác thì luật không khớp nữa. `Bash(python -m pip:*)` chưa viết `install` nên không phủ. `Bash(deno run npm:*)` chỉ khớp chữ `npm` đứng riêng (dấu `:*` là tiền tố), nên không phủ `deno run npm:x`; viết `Bash(deno run npm:x:*)`.
  - **Lệnh nào là cài gói:** các dòng `PKG_INSTALL`, `PKG_EXEC` của `default_policy.yaml`. Trình quản lý gói có lệnh con lạ (`bun run npm ls`) là lệnh thường.
  - **"Luôn cho phép"** lưu đúng một lệnh khi luật chương trình + lệnh con không phủ được: `docker exec app npm install x` lưu nguyên lệnh đó, không lưu `docker exec:*`.
  - **Có thể hỏi thừa:** tên trình quản lý gói kèm chữ `install` là đối số của lệnh khác (`uv run a.py npm install`); với công cụ một chữ (`npx`, `uvx`, `dx`, `winget`…) thì chỉ cần có chữ theo sau, sau một chữ `run` / `exec` (`uv run a.py npx b`).
  - **Còn hở:** công cụ policy không biết (`python setup.py install`, `node .yarn/releases/yarn-4.cjs add x`) vẫn là chạy script; địa chỉ nằm trong biến (`deno test $U`, `uv run $U`) cũng vậy; thiết lập nằm trong biến của `env` (`env GOFLAGS=-mod=mod go run x.example/a`, `env UV_INDEX=https://… uv run a.py`) vẫn được luật rộng phủ; script và `Makefile` tự cài gói thì không thấy được.
  - **pdm, hatch, bundle, conda_env** (T-339): có dòng của mình trong policy, cả khi gọi qua `python -m …`, `ruby -S …`; `python -m pip._internal` và `pipenv.patched.pip` tính là `pip`. Lệnh chỉ xem (`python -m pdm list`, `ruby -S bundle list`, `--version`) vẫn tự chạy; lệnh khác của chúng, kể cả `python -m hatch` và `ruby -S bundle` đứng một mình, thì hỏi.
- **Lệnh chỉ đọc có cờ chạy chương trình khác** (T-304) là `DYNAMIC_EXEC`: hỏi, không nhớ được, chế độ Ask từ chối.
  - **`git -c <khoá>=<giá trị>`, `--config-env`** (`risk/gitConfig.ts`): git có hàng chục khoá chạy được chương trình (`core.pager`, `diff.external`, `core.fsmonitor`, `filter.<x>.clean`, `include.path`, `hook.<x>.command`…) và còn thêm, nên danh sách ghi khoá **vô hại** (`color.*`, `user.name`, `core.quotepath`, `log.*`…), khoá khác thì hỏi. Giá trị bật/tắt, số, rỗng hay `cat` không bao giờ hỏi, trừ `protocol.ext.allow` (cho phép remote là một lệnh). Giá trị còn được xét như một dòng lệnh: `git -c core.pager='rm -rf /' log` bị chặn cứng. `--exec-path=<thư mục>` cũng hỏi.
  - **Cờ:** `rg --pre`, `rg --hostname-bin`, `sort --compress-program` (cả dạng rút gọn `--comp`), `find -okdir` (cùng `-exec`, `-execdir`, `-ok`). Bảng ở `default_policy.yaml` (`flags_any`).
  - **Cùng việc đó qua biến** là `UNPARSED`: `GIT_CONFIG_COUNT` / `_KEY_n` / `_VALUE_n`, `GIT_CONFIG_GLOBAL`, `GIT_EXEC_PATH`, `GIT_ALLOW_PROTOCOL`, `RIPGREP_CONFIG_PATH`, cả dạng `+=`; `$env:GIT_PAGER='sh -c x'` của PowerShell giờ xét như `GIT_PAGER='sh -c x'`. Biến `GIT_…` / `GH_…` chỉ tên một chương trình (`GIT_EXTERNAL_DIFF=rm git diff`) cũng hỏi như khoá `-c`; `cat`, `true`, `:` hay rỗng thì không.
  - **Còn hở (tự chạy):** cấu hình nằm trong file của workspace (`.git/config`, `git --git-dir=x`, `HOME=x git log`, `XDG_CONFIG_HOME=x`), ngang với chạy một script trong đó; cờ của lệnh build (`go build -toolexec`, `go test -exec`, `make SHELL=…`), vốn đã chạy mã của dự án; `LESS='+!…'`.
- **Lệnh chỉ đọc làm nhiều hơn chữ của nó** (T-341, `risk/reads.ts`). Lệnh mang nhãn `READ_CMD` / `GIT_READ` chỉ tự chạy khi chữ của nó nói hết việc nó làm; không chắc thì hỏi. Chỉ nâng tầng. Việc vắng mặt bỏ qua phần này, sandbox giữ.
  - **Shell nào chạy dòng đó** (`RiskCtx.shell`, từ `shellOf`): Claude nói rõ (`Bash`, `PowerShell`); Codex tự mở shell nên không có shell nào đọc dòng trước (`direct`); agy không nói thì xét theo cách đọc chặt nhất. Vì vậy cùng một dòng có thể hỏi ở agy mà tự chạy ở Claude.
  - **Chữ mà chương trình thật sự nhận:** Windows PowerShell 5.1 bỏ ngoặc kép bên trong và tách vài dạng chữ dính liền; chương trình của Git tự mở ngoặc nhọn. Dòng được xét thêm lần nữa với các chữ đó. Shell bao ngoài chạy `$(…)` trong ngoặc kép thì hỏi.
  - **Chạy mã:** lệnh hay phương thức sau `$x=`, gán vào thuộc tính, alias hay hàm, phương thức qua `ForEach-Object`; `--%` của PowerShell; đổi `$env:PATH`, `$env:PSModulePath`; dạng `${…}` mà bash chạy chữ nằm trong biến, và `${ lệnh; }` của bash 5.3; script hay shell của dự án mang tên lệnh đọc (`./cat`, `cat.bat`).
  - **Đường dẫn không nằm trong dòng:** lấy từ nội dung file, từ ống, từ `(…)` hay khối `{…}`, từ file danh sách. Đường ống đi từ danh sách file của workspace thì vẫn tự chạy (`Get-ChildItem src | Get-Content`). Ổ của PowerShell không phải đĩa là `FS_OUTSIDE_WS` (`Env:` là `ENV_READ`).
  - **Biến trong lệnh mở file** thì hỏi, ở bất kỳ chỗ nào trong chữ. Trừ `$_` đứng một mình khi trong ống là danh sách file, và biến mà chính dòng đó đặt đúng một lần thành một đường dẫn viết rõ (`M=src/a.ts; grep x $M`).
  - **Dấu `*` đứng đầu một chữ** có thể thành một cờ: `rg foo *.ts` trong bash chỉ hỏi khi thư mục có file tên bắt đầu bằng `-`, hoặc dòng đó có ghi file. `@tên` với chương trình của Git cũng vậy: hỏi khi có file tên đó.
  - **Công cụ `Glob`:** mẫu dẫn ra ngoài workspace (đường dẫn tuyệt đối, `..`) xét như đường dẫn.
- **Ký tự đại diện khớp được file bí mật** (T-245, `classify.ts::judgeSecrets`, `risk/globs.ts::aimsAt`). Thêm `SECRET_READ`, chỉ để hỏi: tên không chắc nên không bao giờ thành `SECRET_EXFIL`. File mà lệnh dùng lấy từ `risk/fileUses.ts`, nên tính cả sau `cd`, qua ống, và mẫu lọc `rg -g`, `grep --include`, `-Include`, `-Filter`.
  - **Mẫu viết ra một chữ của tên bí mật** thì luôn hỏi, không nhìn đĩa: `cat .e*`, `gc .en?`, `head id_*`, `rg -g .env* KEY`, `cp .e* x`, `Set-Content .en? x`. Đuôi file không tính (`*.json` không nhắm vào `credentials.json`). Tên ngắn của Windows cũng vậy (`cat ENV~1`). Việc vắng mặt thì từ chối, như `cat .env`.
  - **Mẫu lấy rộng** (`cat *`, `*.json`, `src/*.ts`, `.*`) chỉ hỏi khi nó lấy một file tên bí mật **đang có** trong thư mục. `*` của bash bỏ qua tên bắt đầu bằng dấu chấm; của PowerShell, cmd, `findstr` và mẫu lọc của lệnh tìm thì không. Chỉ nhìn trong workspace, quá 200 thư mục một lệnh thì hỏi; việc vắng mặt không nhìn đĩa.
  - **Chỉ hiện tên file thì tự chạy:** `ls .env*`, `find . -name '.env*'`, công cụ `Glob`. Danh sách đó đi tiếp vào lệnh đọc (`gci .e* | gc`) thì hỏi.
  - **Tên đủ mà trước đây lọt:** `git show HEAD:.env`, bộ lọc `glob` của công cụ tìm chữ (`Grep`). Bộ lọc của agy được đọc từ field `Includes`, chưa thử với agy thật.
  - **Còn hở (tự chạy):** thư mục mà một lệnh `cd` ở lần gọi trước đã chuyển tới thì lõi không biết, nên mẫu lấy rộng có thể bị nhìn nhầm chỗ; script nhận tên file (`node x.js .e*`).
- **Đọc, chép hay chuyển cả thư mục có file bí mật** (T-350, T-354, `risk/secretTrees.ts`, `risk/ignoreFiles.ts`) → hỏi `SECRET_READ`, không bao giờ chặn cứng. Chỉ hỏi khi lệnh **đụng tới** một file tên bí mật **đang có** trong thư mục đó (user chọn 2026-12-26).
  - **Lệnh được xét:** `grep -r`, `rg`, `findstr /s`, `cp -r`, `Copy-Item -Recurse`, `gci -r` nối sang lệnh đọc hay chép, `git diff --no-index`, `git diff a b` ngoài repo; cả trong `bash -c`, sau `cd`, sau `timeout`. `tar`, `zip`, `robocopy`, `rsync`, `find -exec` vốn đã hỏi.
  - **Chuyển cả thư mục** (T-354): `mv conf out`, `move`, `Move-Item`, `Rename-Item`, `git mv`, `gci -r | Move-Item` hỏi khi trong thư mục có file bí mật, kể cả file git bỏ qua (chuyển thư mục là chuyển hết). Chuyển thư mục không có, hoặc chuyển một file thường, thì như trước.
  - **Công cụ `Grep` của Claude** (T-354, `secretTrees.ts::grepTree`): nó chạy `rg --hidden` nên **đọc file ẩn** nhưng **bỏ file git bỏ qua** (đo trên Claude Code 2.1.354 và 2.1.358). `.env` nằm trong `.gitignore` thì tự chạy; `.env` không bị bỏ qua thì hỏi, kể cả khi nó chỉ trả tên file. Bộ lọc `glob`, `type` được tính: `*.ts` tự chạy; `glob: *` lấy lại cả file git bỏ qua nên hỏi. Mẫu có thư mục (`conf/*`) mỗi bản Claude hiểu một kiểu, lõi lấy cách đọc rộng hơn.
  - **Theo đúng cái lệnh bỏ qua:** `rg KEY` không đọc file ẩn và file git bỏ qua nên vẫn tự chạy khi `.env` nằm trong `.gitignore`; `rg -uu`, `rg --hidden --no-ignore` thì hỏi. `--include`, `--exclude`, `--exclude-dir`, `rg -g`, `rg -t`, `-Include` cũng được tính. Dòng `.gitignore` mà lõi không hiểu chắc (có `[`, `\`) thì coi như không che file nào.
  - **Không tính là bí mật khi quét:** `.env.example` / `.sample` / `.template`, file mã nguồn tên `secrets.ts`, `secrets.test.ts` (`.rs`, `.go`, `.md`…; `secrets.py` vẫn tính), code trong thư mục tên `credentials`, và mọi thứ trong `.git`, `node_modules`, `site-packages` (lệnh đọc hay chép gọi thẳng tên thư mục đó thì vẫn hỏi). Gọi thẳng tên các file đó vẫn hỏi như cũ.
  - **Giới hạn một lần gọi:** 10.000 thư mục, 150.000 tên, 1 giây; quét từ ngoài vào trong. Quá giới hạn thì **hỏi**, trừ lệnh chỉ lấy file mã nguồn (`--include=*.ts`, `Grep` với `glob` hay `type` như vậy) hoặc `rg` thường. Thẻ khi đó cũng ghi `SECRET_READ` dù chưa thấy file nào.
  - **Hỏi thừa đã biết:** repo có luật deny `Read(./.env)` thì Claude tự bỏ `.env` khi `Grep`, lõi vẫn hỏi nếu git không bỏ qua file đó; `gci conf -File | Move-Item` hỏi cả khi file bí mật nằm sâu hơn.
  - **Còn hở (tự chạy):** `git add -f conf`; công cụ tìm của agy được chấm như `Grep` của Claude, chưa đo nó bỏ qua file nào; thư mục nằm trong biến (`cp -r $X out`); thư mục mà một lệnh `cd` ở lần gọi trước đã chuyển tới (lõi nhìn từ thư mục của chat); link tới thư mục khác; cấu hình `rg` riêng của máy; file nằm trong thư mục bị bỏ khi quét. Việc vắng mặt không nhìn đĩa.
- **Backtick trong chuỗi, đọc theo bash** (T-296, `risk/unwrap.ts::backticksAsPosix`, `inTicks`; `classify.ts::isHiddenCommand`). Bộ tách lệnh coi `` `" `` là ngoặc được thoát và `` `n ``, `` `r `` là xuống dòng của PowerShell. Trong bash đó là lệnh con, nên ``echo "`date`"; rm -rf /`` từng giấu phần sau của dòng, và ``echo "`rm -rf src`n"`` từng tự chạy. Giờ mỗi dòng được đọc thêm như bash, chỉ để nâng tầng:
  - **Phần sau của dòng** được xét như lệnh bình thường, cho cả Risk Engine và luật lệnh (deny `Bash(rm:*)` khớp).
  - **Chữ giữa hai backtick** được chính bộ chấm xét như khi gõ thẳng: ``echo "`rm -rf /c`n"`` bị chặn cứng, ``"`npm test`n"`` tự chạy như `npm test`. Luật deny không nhìn vào đây, giống `"$(rm x)"`.
  - **PowerShell không có thêm thẻ:** bash phải chạy được dòng đó, và chữ tìm thấy phải là lệnh policy biết. ``"a`nb`nc"``, ``"say `"hi`" now"``, ``"{`"a`": `"b`"}"``, ``"`nLoaded .env`n"`` giữ nguyên.
  - **Nội dung `<<'EOF'`, `"$(cat <<'EOF' …)"` và backtick đã thoát (`` \` ``)** không phải lệnh: lời commit nhắc tới `` `rm -rf /` `` theo các cách đó chỉ hỏi như `git commit`. Viết thẳng trong ngoặc kép thì bash chạy nó thật, nên bị chặn.
  - Luật có đường dẫn (`Read(./.env)`) chỉ hỏi với cách đọc này, như T-295.
  - **Chương trình lấy từ phép thế của bash** (T-315): ``"`$(echo rm) -rf y`n"``, ``"`${X:-rm} -rf y`n"``, ``"`$SHELL -c '…'`n"`` thì hỏi. Dòng có backtick kèm `"$(…)"` cũng hỏi, vì bộ tách lệnh có thể đọc lệch.
  - **Còn hở (tự chạy):** giữa hai backtick là chương trình hay lệnh con policy không biết (``echo "`terraform destroy`n"``), hoặc biến đặt từ lệnh trước (``"`$X -rf src`n"``). Không phân biệt chắc được với chữ thường của PowerShell.
- **Mẫu "Luôn cho phép"** cho lệnh shell là chương trình + lệnh con (`npm install *`, `subcommand_programs`), giữ **đúng chữ đã gõ** (T-290): `cp a b` lưu `Bash(cp:*)`, `npm.cmd test` lưu `Bash(npm.cmd test:*)`, `git -C sub status` lưu `Bash(git -C sub status:*)`, `bun run npm install x` lưu `Bash(bun run npm install:*)`, `python -m pip install x` lưu `Bash(python -m pip install:*)` (T-303). "Luôn từ chối" dùng cùng mẫu; không có mẫu thì lưu cả dòng, và dòng đó khớp lại dù có khoảng trắng thừa hay xuống dòng. Bộ khớp không quy đổi tên, nên luật lưu trước đây (`Bash(get-childitem:*)`) không phủ thêm lệnh nào.
  - **Không chắc lệnh con** (có tuỳ chọn đứng trước, trừ tuỳ chọn đã biết của `git`; hoặc không có lệnh con) thì lưu đúng một lệnh nguyên văn: `Bash(pnpm --filter x test)`, vì `pnpm --filter x:*` sẽ phủ cả `pnpm --filter x publish`.
  - **Không có nút** khi phần cần lưu có khoảng trắng trong ngoặc, `*`, `$`, `%` hay ký tự đặc biệt khác, và khi luật dựng ra không khớp chính lệnh đang hỏi (`ruleFor` tự kiểm).
  - Luật allow (mới lẫn cũ) coi một từ có khoảng trắng là **một** từ: `git -C "sub status" push` không khớp `Bash(git -C sub status:*)`. Đích của `>` không thuộc luật: như trước, luật `npm run build` phủ cả `npm run build > build.log`; file bị ghi vẫn được chấm (ngoài workspace, bí mật, file quyền).
- **Lệnh kiểm chứng của repo** (`.silence/verify.yaml`, `SessionManager.gateVerify`) là ngoại lệ: "Luôn cho phép" duyệt đúng một lệnh nguyên văn, không lưu luật quyền.
  - **Luật vẫn đứng trên lời duyệt** (T-317, user chốt 2026-12-25): lệnh đã duyệt mà khớp luật ask, hoặc luật deny có đường dẫn mà lệnh không nói rõ file, thì **hỏi mỗi lần kiểm**, kể cả ở Bypass. Mỗi lượt có thể kiểm tới ba lần (hai vòng sửa), nên tối đa ba thẻ cho một lệnh. Luật deny khớp chắc thì từ chối như trước.
  - **Không người trông** thì lệnh đó bị bỏ qua, lý do ghi tên luật (`needs approval: the rule … asks (unattended)`).
  - Luật đọc lệnh theo đúng shell sẽ chạy nó: PowerShell trên Windows, `sh` ở máy khác.
  - `verify.yaml` của chính user (`~/.silence/projects/<repo>/`) chạy không qua cổng này.
- Luật được đọc lại mỗi lượt.
- **Chat ở worktree** (T-228.2): `claude-local` đọc ở checkout chính (cùng thư mục con), "Luôn cho phép" / "Luôn từ chối" ghi vào đó, và lời duyệt lệnh `verify.yaml` khoá theo checkout chính (`SessionManager.localDir`). File này bị gitignore nên worktree không có; đọc ở worktree thì luật deny của user mất (nới quyền) và luật mới mất khi gộp/bỏ worktree. `.claude/settings.json` (repo) vẫn đọc ở worktree: đó là bản của nhánh đang làm.

## Thẻ hỏi

`session.event` `permission` mang `risk` (protocol 0.1.20): `level`, `codes`, `segments` (từng đoạn của lệnh ghép), `impact` (`network`, `outside_workspace`, `deletes`, `admin`, `undoable`), `source`, `tainted`, `mode`, `allow_rule` (không có với lệnh đỏ, chặn cứng ở Bypass, mã `never_remember`, `browser_open` / `browser_open_app`, thẻ file của agy và Codex, và khi có `rule`), `deny_rule`, `rule` (T-297, xem dưới), `countdown_s`; ghi/sửa file còn có `preview { path, before, after }` (ngoài `risk`) để thẻ hiện diff thay input thô. Thẻ ghi/sửa file còn có `edit_path` (T-276, cũng ngoài `risk`): file mà thẻ nói tới, tính từ thư mục chat, có cả khi không có `preview` (Codex, agy, notebook, file quá lớn). Có `preview` thì `edit_path` bằng `preview.path`, nên là đường dẫn tuyệt đối khi file ngoài thư mục chat. Không có `edit_path` ở thẻ khác (đọc, lệnh shell, MCP), khi lời gọi không kèm đường dẫn, và khi không có `preview` mà đường dẫn nằm ngoài thư mục chat hoặc là chính thư mục đó. Trả lời bằng `session.permission { decision: allow_once | allow_always | deny | deny_always }`. `*_always` thêm luật vào `.claude/settings.local.json` của workspace (`addClaudeRule`, giữ nguyên các khoá khác; file JSON hỏng thì không ghi, không ghi đè, T-206: `allow_always` vẫn cho chạy lần này, `deny_always` vẫn từ chối lần này; lõi phát `trace` `rule_save_failed` `{ behavior, rule, file, reason: "invalid_json" | "write_failed", code? }` và audit `rule.add_failed`, chỉ gửi mã lý do, không bao giờ trích nội dung file, vì lỗi JSON của Node có trích một đoạn). Với file, `allow_rule` phủ thư mục chứa file (`Edit(src/**)`); file nằm ngay ở gốc dự án thì chỉ đúng file đó (`Edit(./package.json)`, T-211), vì thư mục chứa nó là cả dự án, và không có `allow_rule` khi tên file ở gốc có ký tự glob. Đọc chính gốc dự án, hoặc tìm kiếm ở gốc hay ở mục ngay dưới gốc (`Grep` với `.`, `src`), vẫn lưu `Read(**)`; luật `Edit(**)` / `Read(**)` đã lưu từ trước giữ nguyên hiệu lực. `deny_rule` chỉ ghi đúng file đó (`Read(./.env)`, T-210); không có `deny_rule` cho tìm kiếm (đường dẫn thường là thư mục), cho chính thư mục làm việc, hay tên có ký tự glob (`* ? [ ]`). Trước T-210 luật từ chối file ở gốc là `Read(**)` / `Edit(**)`, chặn cả dự án: gặp thì xoá dòng đó trong `.claude/settings.local.json`. Studio chỉ đưa nút `allow_always` (lời thường, luật ở tooltip); `deny_always` vẫn được lõi nhận nhưng không còn nút. UI dịch mã sang lời giải thích theo ngôn ngữ giao diện; UI chỉ tô đậm những gì lõi gửi (`risk.segments`), không tự đoán chỗ nguy hiểm. Dạng trả lời cũ `{ allow, scope | remember }` vẫn nhận: `scope: "session" | "workspace"` hoặc `remember: true` thành `allow_always` (luật lưu đĩa).

- **Hỏi vì một luật** (T-297): luật ask khớp, hoặc luật có đường dẫn mà lệnh không nói chắc file nào, thì `risk.rule` = `{ text, behavior: "ask" | "deny", source, unsure? }` (`behavior` là chữ trong file luật).
  - **Không có `allow_rule`:** luật này được xét trước mọi luật allow nên lần sau vẫn hỏi; lưu luật allow là vô ích (user chốt 2026-12-24). Client cũ gửi `allow_always` thì lệnh chạy lần này, không lưu gì. Lệnh `verify.yaml` cũng vậy khi một luật bắt hỏi (T-317); không luật nào khớp thì "Luôn cho phép" ở đó vẫn duyệt lệnh.
  - **`unsure`:** thẻ gửi `level` ít nhất là `caution`, để không ghi "Safe" cạnh câu "có thể đụng file của luật". Audit giữ mức thật.
  - **`text` có thể do repo viết** (`.claude/settings.json`, hoặc `settings.local.json` khi git theo dõi), và một luật đường dẫn chứa chữ tuỳ ý vẫn khớp `cat $f`. Client hiện nó như chữ trích trong khung mã, ký tự ẩn hiện thành mã, không coi là dấu hiệu an toàn, không đưa vào thông báo desktop.
- **Đếm ngược Bypass** hết giờ → từ chối (audit ghi như user từ chối), thẻ được gỡ.
- **Hết hạn** (T-107): lượt kết thúc trước khi user trả lời (CLI chết, lỗi) → từ chối, thẻ được gỡ kèm câu giải thích ([chat.md](../frontend/chat.md) → Card xin quyền). Lõi không hiện thẻ cho lượt đã kết thúc (thế hệ thẻ `cardGen`).
- **File đổi trong lúc thẻ chờ** (T-274): nút Open in VS Code cho user sửa file khi thẻ vẫn chờ, nên lệnh dựng từ bản cũ có thể đè lên chỗ vừa sửa. Kiểm thật 2026-12-24: Claude 2.1.354 và Codex 0.178.0 đè file user vừa tạo; Codex ghi lại cả file thì xoá bản user vừa sửa; Claude tự từ chối khi ghi lại file nó đã đọc; sửa một đoạn thì cả ba CLI giữ chỗ user sửa ở dòng khác. agy 1.6.0 mới kiểm được ca sửa một đoạn.
  - Lõi nhớ nội dung file (băm SHA-256, mọi cỡ; `sessions/fileState.ts`) ngay trước khi dựng thẻ, và so lại sau khi user cho phép. Khác, mất, hay vừa được tạo → từ chối (`retry: true`), giữ nguyên bản trên đĩa. Tính mọi file của lời gọi: đích chuyển (`moveTo`) và các file cùng một patch của Codex (`alsoWrites`: Codex chỉ ghi khi mọi thẻ của patch được cho phép). Không cần thẻ có `preview`.
  - "Luôn cho phép" vẫn lưu luật, nhưng lần này vẫn không ghi. Lưu lại y nguyên nội dung thì không tính là đổi. Lõi không phân biệt ai đổi file (user, công cụ định dạng, agent phụ).
  - Agent nhận lý do và được bảo đọc lại rồi xin lại: Claude qua kết quả công cụ, agy qua lời nhắc sau lượt, Codex qua `turn/steer` (không gửi được thì dừng lượt). User thấy dòng báo dưới lượt (sự kiện `file_blocked`, `by: "changed"`; [chat.md](../frontend/chat.md) → Dòng báo chặn file). Audit: `deny`, `by: policy`, kèm `file_changed` và `answer`.
  - **Còn hở:** từ lúc lõi so xong tới lúc CLI ghi (lõi còn ghi nhật ký và dựng diff, rồi CLI mới ghi; thường rất ngắn); chỗ sửa giữa lúc agent đọc file và lúc thẻ hiện ra; lời gọi tự chạy không qua thẻ, kể cả lần xin lại sau khi đã "Luôn cho phép"; lệnh shell và công cụ MCP, vì lõi không biết chúng ghi file nào; thư mục chỉ so theo giờ sửa, không so nội dung bên trong.
- **Thông báo desktop** (`silence-notify-permission`): chỉ khi cửa sổ không ở phía trước, theo cài đặt Thông báo. Nội dung chỉ gồm **lý do**, không bao giờ có lệnh hay đường dẫn, vì thông báo hiện cả trên màn hình khoá.
- Chặn cứng và từ chối theo luật không hiện thẻ: bước trong chat thành bị chặn, model nhận lý do bằng tiếng Anh (mục **Nạp hướng dẫn cho AI**).

## Dừng

`session.abort` (`SessionManager.abort`, T-110):

- Lượt còn trong hàng chờ, chưa chạy → bỏ khỏi hàng, lượt kết thúc `interrupted`.
- Lượt đang chạy → lõi từ chối mọi thẻ quyền đang chờ (Studio gỡ thẻ ngay), đóng câu hỏi đang chờ (như user bỏ qua), đánh dấu đã Dừng, ngắt AI con của `delegate`, rồi chỉ ngắt CLI khi tin đã được gửi đi (ngắt CLI đang rảnh chỉ để lại cờ "interrupted" cho lượt sau).
- Bấm Dừng lúc lượt đang chuẩn bị → CLI không bao giờ nhận tin.
- Mọi lệnh gọi sau Dừng bị từ chối ngay, không hiện thẻ, model nhận "the user stopped the turn. Do not continue.", audit ghi `stopped: true`. agy sau khi bị ngắt tự trả `CANCELLED` mà không hỏi lõi, nên lượt agy có thể không có dòng audit này. Câu "cho phép" tới sau khi lượt đã kết thúc hoặc bị ngắt cũng thành `CANCELLED` (T-283).
- AI con (`delegate`, review tự động) cũng vậy (T-205): thẻ đang chờ của con thành "stopped", lệnh sau của con bị từ chối không thẻ, con đang khởi động thì bị dừng luôn. Con đọc cờ Dừng và lượt của thẻ thẳng từ chat cha (`SessionManager.sideView`).

## Lệnh user chạy từ thẻ (T-394)

User bấm nút chạy trên lệnh AI viết trong câu trả lời. Chữ đó có thể do nội dung ngoài xui AI viết ra, nên lõi chấm như lệnh của AI (`terminal/runRisk.ts::judgeRun`, cùng `classify`), giống nhau ở mọi chế độ quyền:

| Lệnh | Bấm chạy thì |
| --- | --- |
| Mức an toàn; `git pull` / `git fetch` từ remote đã có, chỉ với tuỳ chọn thường; cài thư viện đã khai (`pnpm install`, không nêu tên gói) | chạy luôn |
| Vàng khác (`git push`, `git clone`, `git submodule`, lệnh lạ…), và file script (`RUN_SCRIPT`) | hỏi kèm lý do; đúng lệnh đó trong dự án đó thì lần sau chạy luôn |
| Đỏ, xoá dữ liệu, `git submodule foreach` (chạy lệnh bất kỳ bên trong), mã trong `never_remember` | lần nào cũng hỏi |
| Chat đã taint và lệnh không chỉ đọc | lần nào cũng hỏi |
| Chặn cứng | không chạy |

- Chỉ một dòng hiện đủ chữ (không ký tự ẩn, tối đa 4.000 ký tự). Client gửi lại đúng các mã lý do đã hiện (`confirmed`); khác thì hỏi lại. Thư mục khác với thư mục trên thẻ thì không chạy.
- Lệnh đã nhớ nằm ở `run-commands.json` trong thư mục dữ liệu, chỉ có mã băm.
- Output không tự tới AI. User bấm nhờ sửa thì 40 dòng cuối được che bí mật và chat bị taint.
- Mọi lần chạy và lần bị chặn ghi audit `terminal.run`. Chỉ client ở máy gọi được; điện thoại nhờ AI chạy.
- Đóng hay xoá chat, bỏ worktree, thoát app: dừng cả cây tiến trình, chờ tối đa 5 giây.

## Taint (nội dung từ ngoài)

Chat bị **taint** khi model đã đọc nội dung có thể chứa prompt injection. Từ đó lệnh shell tầng an toàn và `browser_open_app` thêm mã `TAINTED_CONTEXT` (hỏi; mã này thuộc `never_remember` nên không có "Luôn cho phép").

- **Nguồn taint:** kết quả công cụ được adapter báo `untrusted` (Claude: `WebFetch`, `WebSearch`, MCP ngoài lõi; Codex: công cụ MCP, tìm web; agy: công cụ loại `fetch`, `other` và `search_web`), công cụ của lõi tự báo (`delegate`, trình duyệt: mục dưới), và review tự động có nhận xét từ AI đã đọc nội dung ngoài (T-185).
- **Lệnh shell tải mạng** (T-203): lõi đặt taint ngay khi cho chạy một lệnh shell mang mã trong `taint_codes` (`NET_ACCESS`: `curl`, `wget`, `iwr`, `irm`, `ssh`…; `NET_DOWNLOAD_EXEC` khi Bypass cho chạy), dù ai cho chạy (Auto, luật nhớ, thẻ hỏi, Bypass) và dù lệnh lỗi hay bị dừng: `curl -o page.html` rồi đọc file cũng đưa nội dung ngoài vào model. Ngoại lệ: dòng lệnh chỉ có một lệnh (không `;`, `|`, `&&`, `$(…)`; `curl localhost | jq` vẫn taint) và lệnh đó chỉ gồm URL của máy này (`localhost`, `127.0.0.1`, `[::1]`, cả dạng `localhost:3000/health`) và vài cờ không đổi đích (`-s`, `-X`, `-H`, `-d`, `-o`; `-Uri`, `-Method`, `-UseBasicParsing`), vd `curl http://localhost:3000`. Có thêm bất kỳ thứ gì khác (host thứ hai, `-x` proxy, `--resolve`, `--connect-to`, `-K`, `-L`, biến `HTTPS_PROXY=` đặt trước lệnh, tên tham số PowerShell viết tắt) hay không đọc được đích (`curl $URL`) thì vẫn taint. Lệnh tải mà lõi không nhìn vào được cũng taint: nằm trong mã inline hay cú pháp động (`powershell -NoProfile -ExecutionPolicy Bypass -Command "iwr …"`, `$(curl …)`) khi tên công cụ tải đứng ở đầu một lệnh; hoặc là tham số của một chương trình lạ (`timeout 10 curl …`, `xargs curl`, `Start-Process curl.exe`). Chữ "curl" trong nội dung commit (`git commit -m "$(cat <<EOF …)"`) không tính. Không taint: `git`, `npm`/`pnpm` (log công cụ), `gh issue view` / `gh pr view` / `gh api` (chưa quyết), script tự viết (`python fetch.py`, `node -e "fetch(…)"`).
- Taint giữ cho cả chat, qua mở lại, fork, đổi CLI: mục **Công cụ của lõi và trình duyệt của agent** → Taint giữ cho cả chat (T-162).

## AI con (`delegate`, review tự động)

[ADR 0007](../adr/0007-multi-ai-orchestration.md) Decision 4 và 6:

- Hiện chỉ giao được quyền `read` (review, tìm hiểu): lõi từ chối `permission` khác (`delegate/delegate.ts::parseDelegateArgs`). Con chạy work mode Ask nên không sửa được file, dù CLI nào.
- Mỗi lệnh của con vẫn qua `decide` như chat cha (cùng chế độ quyền, luật và client), nên thẻ quyền của con hiện trong chat cha. Không AI nào duyệt thay AI khác; chỉ user duyệt.
- Con đọc thẳng từ chat cha ở mỗi lệnh (T-209, `SessionManager.sideView`): chế độ quyền (đổi Bypass → Manual khi con đang chạy thì lệnh kế của con đã hỏi), lượt từ xa, luật (luật lưu từ thẻ của con áp ngay cho chat cha, không chờ lượt sau) và taint (chat cha bị taint khi con đang chạy thì con cũng bị siết).
- Ở Manual, mỗi lần gọi `delegate` đều hỏi, trừ khi luật allow khớp; chế độ khác tự chạy.
- Kết quả của con là dữ liệu chưa tin: câu trả lời của `delegate` taint chat cha (mục dưới).

## Công cụ của lõi và trình duyệt của agent (T-152.1)

Công cụ của lõi (`delegate`, `update_steps`, `suggest_replies`, `browser_open` / `browser_open_app` / `browser_snapshot` / `browser_screenshot` / `browser_act` / `browser_close`) mang cùng tên luật ở mọi CLI: `mcp__silence__<tên>` (Claude thấy đúng tên này; Codex nhận qua `dynamicTools`, lõi đặt `raw.tool` như vậy). Luật `mcp__silence__delegate` vì thế không phủ công cụ trình duyệt, còn `mcp__silence` phủ mọi công cụ của lõi.

- **Taint:** công cụ của lõi tự báo kết quả có nội dung từ ngoài (`CoreTool.run` → `untrusted`); lõi đặt taint cho chat, như nhau ở mọi CLI (Claude không còn taint theo tiền tố `mcp__silence__`). `delegate` luôn báo (câu trả lời của AI khác), trừ khi lỗi.
- **Taint giữ cho cả chat** (T-162): nội dung từ ngoài vẫn nằm trong hội thoại CLI giữ, nên sang lượt mới không xoá taint. Lõi ghi một record `taint` (`turn`, `source`) vào `chat.jsonl` lần đầu chat bị taint; chat mở lại sau khi khởi động lại đọc lại từ đó, fork chép theo (fork cắt trước lượt bị taint thì sạch), rewind hội thoại về trước lượt đó thì hết taint, rewind chỉ code thì giữ, tóm tắt lượt vẫn giữ. Đổi CLI giữa chat giữ nguyên. Chat tạo trước T-162 không có record nên mở lại là sạch. Muốn bỏ taint: rewind hoặc fork về trước lượt đã đọc nội dung ngoài.
- **AI con** (`delegate`, review tự động): AI con đọc nội dung ngoài thì taint của chính nó bật (không ghi vào chat cha); vì chạy ở Ask, lệnh shell chỉ đọc sau đó mang thêm `TAINTED_CONTEXT`, không còn là shell chỉ đọc, nên bị từ chối. Câu trả lời của `delegate` vẫn taint chat cha như trên. Review tự động: nếu AI review đã đọc nội dung ngoài và nhận xét của nó được đưa cho AI viết thì chat chính cũng bị taint (nguồn `review`, T-185); review không có nhận xét nào thì không.
- **`browser_open` tới loopback** (`localhost`, `127.0.0.1`, `[::1]`, không user:pass): origin (`http://localhost:5173`) chưa được cho chạy trong chat → `LOCAL_BROWSER_NEW_PORT` (hỏi; để chống nhầm sang server của project khác hay trang quản trị trên máy, không phải chống agent xấu); đã cho chạy → `LOCAL_BROWSER` (tầng 1). Lõi nhớ origin theo chat (`Session.browserOrigins`), giữ khi đổi CLI giữa chat, mất khi đóng chat. Thẻ hỏi `browser_open` **không có "Luôn cho phép"** (`ruleFor` trả null): luật không ghi được cổng nên sẽ mở mọi server trên máy. Luật allow user tự viết (`mcp__silence__browser_open`, `mcp__silence`) vẫn phủ mọi cổng.
- Đường dẫn URL (đã giải mã `%xx`) có đoạn khớp `secret_patterns` (`/.env`, `/.ssh/id_rsa`…) → thêm `SECRET_READ` (hỏi), như đọc file đó trực tiếp. Trang tự `fetch('/.env')` thì lõi không thấy — cùng mức với script trong workspace (`RUN_SCRIPT`), chờ sandbox mạng ([backlog.md](backlog.md)).
- Cổng 9222 (gỡ lỗi Chrome/Edge), 9229 (Node inspector), 2375 (Docker) → `BROWSER_DEBUG_PORT` (đỏ). Ngoài máy → `BROWSER_NOT_LOCAL` (đỏ). Hai mã này là tầng `block` chứ không phải chặn cứng (Bypass vẫn chạy); "tường" tuyệt đối nằm ở bộ chạy trình duyệt (dưới).
- **`browser_open_app`** (T-152.3, app Electron của project; `path` = thư mục app hoặc file main, mặc định thư mục workspace): app chưa cho chạy trong chat → `LOCAL_APP_NEW` (hỏi); đã cho chạy → `LOCAL_APP` (tầng 1: chạy lại sau khi sửa code không hỏi lại). Lõi nhớ app theo chat (`Session.appPaths`, đường dẫn đã chuẩn hoá), như origin. Thẻ hỏi **không có "Luôn cho phép"** (luật không ghi được app nào). Ngoài workspace → thêm `FS_OUTSIDE_WS`. Lượt đã taint → `TAINTED_CONTEXT` (hỏi), như lệnh shell: mở app là chạy mã của project.
- Ask/Plan: không có `browser_*` (xem trên).
- `update_steps` (T-348) → `INTERNAL`: chỉ đổi danh sách bước user thấy trong chat, không đụng file, lệnh hay mạng, nên không hỏi ở mọi chế độ. Luật ask/deny của user cho nó hoặc cho `mcp__silence` vẫn thắng.
- `suggest_replies` (T-390) → `INTERNAL`: chỉ hiện nút dưới câu trả lời, nên không hỏi ở mọi chế độ. Bấm nút là gửi một tin của user với đúng chữ trên nút: không trả lời thẻ quyền, không đổi chế độ, không bỏ taint; lệnh AI làm sau đó vẫn qua Risk Engine. Chữ do AI viết, có thể do nội dung lạ xui: lõi từ chối ký tự ẩn, lệnh `/…`, `@file`, `$skill` và bí mật (`checkReplies`), client hiện chữ thường và hiện đủ. Còn lại: user phải đọc nút trước khi bấm. `reply_to` chặn nút cũ trả lời nhầm câu khác.
- `browser_act` → `LOCAL_BROWSER` (tầng 1: Auto tự chạy, Manual hỏi). `browser_snapshot` / `browser_screenshot` / `browser_close` → `INTERNAL`.

**Bộ chạy trình duyệt** (T-152.2, `packages/core/src/browser/`): Edge, không có thì Chrome, đã cài trên máy (`playwright-core`, không tải Chromium), headless; một tiến trình cho cả lõi, mỗi chat một context (profile tạm, không cookie, tải file tắt, service worker tắt). "Tường" giữ ở **mọi** chế độ quyền, kể cả Bypass:
- `browser_open` chỉ nhận URL loopback không user:pass, không cổng 9222/9229/2375, và origin đã được cho chạy trong chat.
- Điều hướng khung trên cùng (link, script, meta refresh, form, cửa sổ mới) chỉ tới origin đã duyệt; khác thì chặn và ghi vào kết quả công cụ ("Blocked by 5ilence"). Cửa sổ mới tới origin đã duyệt mở vào trang của chat. Request và WebSocket tới cổng gỡ lỗi trên loopback bị chặn.
- Redirect 3xx do server trả không đi qua bộ chặn của Playwright (đã thử): trang ra host khác thì lõi đưa về `about:blank` ngay, không trả tiêu đề, lỗi console hay nội dung của trang đó cho model. Trang ngoài vẫn tải một nhịp trong profile tạm — cùng mức lỗ "dev server tự gọi ra ngoài" ([backlog.md](backlog.md)).
- Trước `browser_act`, lõi kiểm lại địa chỉ hiện tại của trang.
- Taint: kết quả mang chữ của trang (tiêu đề, cây trang, lỗi console, hộp thoại) báo `untrusted` khi tài liệu hiện tại đã nhận **dữ liệu** từ host ngoài loopback (fetch, XHR, WebSocket, EventSource, iframe). Font/ảnh/script/CSS từ CDN không tính với kết quả chữ, nhưng **có** tính với `browser_screenshot` (T-152.4): ảnh cho model thấy cả ảnh, font, CSS từ ngoài, nên tài liệu nhận bất cứ thứ gì từ host ngoài loopback thì ảnh chụp báo `untrusted`. Tài liệu mới (điều hướng) bắt đầu sạch.
- Ảnh chụp (`browser_screenshot`, T-152.4): chỉ khi trang ở địa chỉ đã duyệt (lệch thì không ảnh); ảnh chỉ đi tới model, sự kiện `tool.end`, audit và nhật ký giữ phần chữ.
- Giới hạn: tối đa 3 chat có trang cùng lúc (chat thứ 4 nhận lỗi, không đóng trang của chat khác); trang đóng sau 10 phút không dùng, khi đóng chat, khi lõi tắt; 60 lệnh trình duyệt mỗi lượt; lệnh trong một chat chạy lần lượt; điều hướng 30 s, thao tác 10 s. Nút Dừng không huỷ lệnh đang chạy (lệnh kế bị từ chối, lệnh đang chạy tự hết theo trần thời gian). Lõi bị kill thì Edge headless tự thoát (đã đo: < 8 s).
- Hộp thoại alert/confirm/prompt tự đóng (huỷ; `beforeunload` thì đồng ý) và ghi vào kết quả. Ô mật khẩu: giá trị `fill` vẫn hiện trên thẻ/bước như mọi tham số (Claude hiện input trước khi lõi biết ô đích là ô mật khẩu).
- Dev server nối DB/API thật: một cú bấm có thể xoá dữ liệu thật, Risk Engine không thấy được — giống chạy script của project.

**App Electron của project** (T-152.3, `packages/core/src/browser/electron.ts`, `playwright.ts`): chạy app bằng `_electron` của `playwright-core`; cửa sổ mới nhất (bỏ cửa sổ DevTools) là trang của chat, nên `browser_snapshot` / `browser_screenshot` / `browser_act` / `browser_close` dùng chung. Mỗi chat một trang: mở app thì đóng trang web và ngược lại; tính chung giới hạn 3, 10 phút, đóng chat. "Tường" ở mọi chế độ quyền:
- Chỉ app trong workspace, theo đường dẫn thật (junction/symlink ra ngoài bị từ chối).
- `electron` lấy từ `node_modules/electron` của project, tìm từ thư mục app lên gốc workspace; lõi **đọc** `path.txt` (không `require` mã của project) và chỉ chạy file nằm trong `dist/` của gói đó. Không có thì báo lỗi, không tải.
- Dữ liệu app vào thư mục tạm `<dữ liệu lõi>/apps/silence-app-*`: `--user-data-dir`, và `APPDATA`, `LOCALAPPDATA`, `XDG_*` trỏ vào đó (Studio đang thử chính nó dùng `%LOCALAPPDATA%/silence/core`, nên không đụng chat thật). Biến `SILENCE_*` và `ELECTRON_*` của lõi bị bỏ. Thư mục nhà (`~`, `~/.silence`, `~/.claude`) vẫn là thật: app đọc/ghi được ở đó như mọi script.
- App là mã của project nên cửa sổ đi đâu cũng được (không có tường loopback); request và WebSocket tới cổng gỡ lỗi vẫn bị chặn. Taint: cửa sổ tải trang `http(s)` ngoài máy hoặc nhận dữ liệu từ ngoài (fetch, XHR, WebSocket) → kết quả báo `untrusted`.
- Cửa sổ app hiện trên màn hình (Electron không có chế độ ẩn) và có thể lấy focus. Playwright mở cổng gỡ lỗi ngẫu nhiên trên loopback (`--inspect=0`, `--remote-debugging-port=0`) trong lúc app chạy; tiến trình khác trên máy với tới được, như mọi app đang gỡ lỗi.
- Đóng: thoát êm 5 s rồi kill cả cây tiến trình, xoá thư mục tạm. Lõi bị kill thì app **không** tự thoát (đã đo: còn 2 tiến trình, cửa sổ vẫn mở): lần lõi khởi động sau, lõi tắt các tiến trình có `<dữ liệu lõi>/apps/silence-app-` trong dòng lệnh (không đụng app khác hay lõi khác có thư mục dữ liệu riêng) và xoá thư mục tạm.

## Cấu hình repo và MCP

Repo clone về có thể mang theo thứ chạy lệnh ngay khi mở chat (hook, MCP server, `apiKeyHelper`, `` !`lệnh` `` trong command/skill). Lõi quét trước (`repoConfig/review.ts::scanRepoConfig`, chỉ đọc): `.claude/settings.json`, `.claude/settings.local.json`, `.mcp.json`, `.claude/commands/`, `.claude/skills/`.

- Repo có cấu hình chưa được duyệt (theo hash của danh sách) → `session.create` / `session.prompt` trả `REPO_CONFIG_REVIEW` (-32010); Studio hiện thẻ cho user xem từng mục rồi duyệt hoặc chạy không nạp (`repo_config: "ignore"`). Đổi nội dung = hash khác = duyệt lại. File duyệt nằm trong `policy_files` (agent không sửa được).
- Không người trông mà chưa duyệt → chạy không nạp hook, MCP và `CLAUDE.md` của repo.
- Phạm vi theo CLI: chat Claude và Codex dùng danh sách file của Claude ở trên, chat agy dùng danh sách riêng (dưới đây). Codex: `.codex/` của repo không bao giờ được nạp trong chat, nên không cần duyệt (T-321); chưa duyệt thì bỏ thêm `AGENTS.md`.
- **agy** (T-326; đo trên 1.6.0, chi tiết: [agy-acp.md](../adapters/agy-acp.md) → Cấu hình của repo). `agy acp` tin mọi thư mục: hook và máy chủ MCP của repo chạy từ tin nhắn đầu tiên, bằng tài khoản của user, không hỏi, kể cả khi `strict`. Vì vậy:
  - **Quét** (`repoConfig/agy.ts::agyItems`): `.agents`, `.agent`, `_agents`, `_agent` và `.gemini/config.json`, từ thư mục chat lên gốc repo, cùng thư mục mà `plugins.json`, `agents.json`, `workflows.json` trỏ tới. Chỉ skill, rule, Markdown và ghi chú của chính agy (`teamwork`) là không hỏi; mọi thứ khác vào danh sách, kể cả file lõi không biết. Hash phủ nội dung cả file và cả thư mục plugin, tối đa 2000 file mỗi thư mục, không tính `node_modules`.
  - **Hỏi khi agy nhận lượt**, không phải lúc mở chat: Studio mở chat bằng Claude rồi mới đổi. Thẻ có đủ Cho phép / Chạy không nạp / Huỷ. Duyệt cho agy và duyệt cho Claude là hai việc riêng.
  - **Đã duyệt hoặc không có gì:** agy chạy nguyên bản, đủ công cụ và AI con.
  - **Chạy không nạp, hoặc không người trông:** agy chạy bằng agent hạn chế của lõi (`backends/agy/limited.ts`) tới khi đóng chat: đọc, ghi, sửa file, chạy lệnh, tìm web, công cụ của lõi; vẫn thấy skill của repo.
  - **AI con:** agy được giao việc từ chat khác mà cấu hình chưa duyệt thì chạy hạn chế, không hỏi. Claude cũng vậy: chưa duyệt thì chạy không nạp.
  - **Trước mỗi tin gửi cho agy**, kể cả tin lõi tự gửi giữa lượt, lõi quét lại: agy đọc lại các file này theo từng tin. Đổi mà chưa duyệt thì không gửi, lượt kết thúc bằng lỗi, tin kế của user hiện thẻ.
  - **`manage_task`** gõ chữ vào lệnh đang chạy mà không hỏi: hook của lõi (`<thư mục agy>/config/hooks.json`) bắt nó hỏi; xem và tắt lệnh thì tự chạy. Bị từ chối thì lượt dừng và lệnh đang chờ bị tắt. Hook hỏng thì agy cho qua, nên gõ mà chưa hỏi thì dừng lượt và chặn agy như `strict`.
  - **Còn hở:** trong một lượt, AI tự ghi `.agents/hooks.json` rồi gọi AI con của agy thì chưa đo xem AI con có nạp hook đó không. Ở Auto thì không hơn quyền sẵn có (AI vốn tự chạy được script trong workspace); ở Accept edits thì hơn.
- **AI lạ** (T-367.7, user duyệt 2026-12-28): AI không khai nó tự chạy gì từ repo (`info.repoConfig` trống), tức mọi AI thêm qua ACP. Lõi không ép được nó bỏ qua cấu hình, nên **chưa cho phép thì không khởi động**; không có "chạy không nạp".
  - **Hỏi một lần cho mỗi AI ở mỗi repo**, kể cả repo không có gì đáng ngờ, vì lõi không biết AI đó đọc file nào. File được theo dõi mà đổi, thêm hay mất thì hỏi lại; lõi quét lại trước mỗi tin gửi cho AI.
  - **Theo dõi** (`repoConfig/any.ts::anyItems`), từ thư mục chat lên gốc repo: mọi file và thư mục mở đầu bằng dấu chấm, cùng `mcp.json`, `mcp_config.json`, `opencode.json(c)`, `crush.json`, `gemini-extension.json`. Thẻ và audit chỉ có đường dẫn, không có nội dung. Link (symlink, junction) là một mục riêng kèm nơi nó trỏ tới; lõi chỉ đi theo link tới thư mục trong repo.
  - **Không tính:** `.git`, `.jj`, `.hg`, `.svn`, `node_modules`, `.github/workflows`, `.gitignore`, `.gitattributes`, `.editorconfig`; checkout khác của chính repo; file git bỏ qua và không track, trừ các tên đã biết ở trên và tên giống cấu hình (`mcp`, `hook`, `settings…`, `config.…`; trong thư mục bị bỏ qua chỉ xét file nằm ngay trong nó). Ngoài git thì tính hết. `permissions` trong `.claude/settings.local.json` không track cũng không tính, vì lõi ghi "Always allow" vào đó.
  - **Quá 5000 file:** phần còn lại theo tên, cỡ và giờ sửa; thẻ có một mục nói vậy.
  - **Chốt** ở `startHandle` (mọi đường mở AI của chat) và `runSide` (AI được giao việc, AI soát). Được giao việc mà chưa cho phép: không chạy, AI chính được báo user cần mở một chat với AI đó. Không người trông: từ chối.
  - **Worktree:** không có gì khác bản đang được duyệt ở checkout chính thì không hỏi lại. Có thứ khác thì AI không khởi động ở đó, tin kế hiện thẻ.
  - **Còn hở:** AI tự ghi cấu hình rồi nạp trong cùng một lượt; file git bỏ qua có tên lạ; cấu hình ở thư mục con sâu hơn thư mục chat; script ngoài thư mục dấu chấm mà cấu hình gọi tới; nội dung thư mục ngoài repo mà link trỏ tới; cấu hình không dấu chấm mà lõi chưa biết tên. Các loại sau file git bỏ qua chỉ được hỏi ở lần cho phép đầu.
- Mỗi lệnh gọi MCP (của repo hay của user) vẫn qua Risk Engine (`MCP_CALL`) và taint chat; ngoại lệ Codex còn lại (máy chủ không ghi đè được) ở mục **CLI gửi yêu cầu duyệt về lõi**.

### Máy chủ MCP dùng chung (T-379.3, user duyệt 2026-12-28)

Máy chủ user khai một lần trong 5ilence ([shared-mcp.md](../adapters/shared-mcp.md)). Lời gọi qua `decide` như mọi MCP (`MCP_CALL`, `SECRET_ARG`, taint), thêm các luật sau. Lõi nhận ra nó bằng `ToolCall.mcp.shared` (mã máy chủ do adapter gắn), không bằng tên.

- **Cho phép một lần = chạy một lần:** lõi chỉ chạy đúng máy chủ, công cụ và tham số đã xét, kể cả ở Bypass.
- **Luật allow trong file không mở được nó**, dù ghi `mcp__<tên>`: luật đi theo tên, mà tên đó có thể từng là máy chủ khác. Luật deny và ask vẫn có hiệu lực.
- **"Always allow"** trên thẻ của nó không ghi ra file luật, mà vào mục của máy chủ trong kho niêm: đúng công cụ đó, đúng dự án đó (worktree tính là checkout chính), cho mọi AI được đưa máy chủ. Mất khi máy chủ mất duyệt: đổi lệnh, địa chỉ, tên, biến không phải khoá, hay danh sách công cụ. Nhờ vậy nó không mở máy chủ cùng tên của repo hay của `claude` trong terminal. "Always deny" vẫn ghi file.
- **Xem và thu hồi "Always allow"** (T-379.5): Settings → Tools → máy chủ đó → Always allowed. Thu hồi có hiệu lực từ lời gọi kế, kể cả ở chat đang mở. Thẻ ghi rõ quyền này được giữ ở đâu (`risk.shared_mcp`).
- **Check tools chạy chương trình ngoài `decide`** (T-379.5, user duyệt 2026-12-28): không có thẻ quyền, vì chính user bấm sau khi thấy đúng chương trình, từng tham số và tên biến. Máy chủ đã đổi so với lúc user nhìn thì không chạy. AI và điện thoại không gọi được `mcp.*`.
- **Phím trên thẻ:** đang mở hộp thoại (Settings…) thì thẻ quyền và thẻ câu hỏi không nhận focus hay phím nào; đóng hộp thoại mới nhận (`renderer/cardFocus.ts`).
- **Từ chối không hỏi:** chat không người trông, AI phụ do lõi mở, máy chủ vừa bị tắt hay sửa (kể cả trong lúc thẻ chờ).
- **AI thêm qua ACP** (T-379.6; công cụ của lõi như `delegate` cũng vậy, T-367.9): lõi xét lúc lời gọi tới, đúng tham số sẽ chạy, không dựa vào việc AI có xin phép hay không. Sau khi lượt xong, Dừng, đóng chat hay AI bị tắt thì từ chối luôn, không hiện thẻ. Ai đọc trộm được token của cầu cũng chỉ mở được một lần hỏi như vậy. Lời gọi mang tên của lõi mà không tới lõi → dừng lượt.
- **Claude, trùng tên:** máy chủ của user hay của repo có tên trùng máy chủ dùng chung của chat (không phân biệt hoa thường, `-` và `_`) thì bị từ chối kèm lý do, vì thẻ không cho thấy hai cái khác nhau.

## Khoá trong tham số

Mã `SECRET_ARG` (T-379.2, user chốt 2026-12-28; `risk/secretArgs.ts`). Lời gọi MCP của mọi AI, tải trang, tìm web và công cụ lạ (`UNKNOWN_TOOL`: MCP ngoài của agy đi đường này) có thứ giống khoá trong tham số → hỏi ở mọi chế độ, kể cả Bypass và khi có luật allow. Không người trông, việc vắng mặt → từ chối.

- **Tính là khoá:** chữ có hình dạng của khoá đã biết (bộ dò trước khi push, `jobs/leaks.ts`), ở bất kỳ ô nào, kể cả trong JSON nằm trong chữ; mọi giá trị ở ô tên `password`, `api_key`, `client_secret`…; giá trị trông ngẫu nhiên ở ô tên `token`, `secret`, `authorization`, `cookie`; cặp `{ name: "API_KEY", value }` và ô mật khẩu mà MCP trình duyệt điền.
- **Không tính:** tên biến (`OPENAI_API_KEY`), `${X}`, `op://…`, chỗ trống, mật khẩu thử thường gặp (`test1234`), mã trang (`page_token`, `nextPageToken`).
- **Quá dài** (hơn 128.000 ký tự, 5.000 ô hay 40 lớp) → hỏi, thẻ nói chưa soát hết. Ảnh hay file dạng base64 (một dải liền hơn 16.000 ký tự) thì bỏ qua.
- **Thẻ:** lý do này đứng đầu; `risk.secret_args` nói ô nào và loại gì, không có giá trị. Khung nội dung của thẻ vẫn hiện nguyên yêu cầu như mọi thẻ, để user biết mình duyệt gì. Chỉ duyệt được ở máy, không duyệt từ điện thoại. Nhật ký chat ghi tên công cụ thay cho địa chỉ có khoá, audit bỏ `path`.
- **AI thêm qua ACP** đã gửi mà không hỏi, hay gửi khác cái đã duyệt → dừng lượt và nhắc user đổi khoá đó (`permissions/unasked.ts`): lõi chỉ biết sau khi nó đi. Yêu cầu lõi không đọc được mà có khoá cũng tính, dù nó tự nhận là đọc hay sửa file; audit không ghi nội dung của nó (T-379.3).
- **Đây là lưới, không phải tường.** Lọt: khoá đã mã hoá, cắt nhỏ, JSON từng dòng (JSON Lines), mật khẩu không có tên ô nói rõ; lời gọi MCP của AI thêm qua ACP không nêu máy chủ mà trông như đọc, tìm hay sửa file, và tìm web của nó mà không nói là tìm web; tìm web của Codex và agy (chạy không hỏi).

## Không người trông

Phiên tạo với `unattended: true` (không có ai trả lời thẻ): lệnh nào cần hỏi thì bị từ chối (model nhận "needs human approval; the call was logged for review…", audit `by: "unattended"`), câu hỏi cho user bị từ chối kèm lời dặn tự quyết và nói giả định.

## Sandbox (việc vắng mặt)

Tài khoản Windows ẩn `silence-sbx`, chương trình `silence-sandbox.exe` (`native/sandbox`, [ADR 0008](../adr/0008-own-windows-sandbox.md)). Chỉ **việc vắng mặt** dùng nó (mục dưới); chat thường và phiên `unattended` thì không.

| Lệnh | Làm gì |
| --- | --- |
| `install` | Dựng hoặc sửa tường, một lần UAC, tiến độ từng dòng JSON. Ngắt thì chạy lại; `status` chỉ báo `ready` khi mọi bước xong |
| `uninstall` | Trả lại hết: tắt tài khoản, diệt tiến trình của nó, mở lại ổ đĩa, gỡ luật mạng, xoá tài khoản |
| `run -- <lệnh>` | Tự kiểm rồi mới chạy. Tường không nguyên vẹn: không chạy gì, mã thoát 23526, stderr nêu từng chỗ. Không có tuỳ chọn bỏ qua |
| `stop` | Diệt mọi tiến trình của `silence-sbx`, chạy dưới chính tài khoản đó; so mã tài khoản (SID) của mình và của từng tiến trình, không chọn theo tên. `--elevated` (UAC) tìm cả tiến trình tự khoá |
| `clean` / `sign-out` | Xoá nhà và thư mục tạm của sandbox; `clean` giữ bốn file đăng nhập của ba CLI, `sign-out` không giữ gì (chỉ trên máy, không thu hồi ở phía hãng) |

**Bên trong tường:**

| Chỗ | Đọc | Ghi |
| --- | --- | --- |
| Nhà và thư mục tạm của sandbox (`%ProgramData%\silence-sbx\home`, `tmp`) | có | có |
| Chương trình AI (`…\tools`), công cụ user cho đọc (Git) | có | không |
| `C:\Windows`, `Program Files` | có | không, trừ ~20 thư mục Windows để mở cho mọi tài khoản |
| Phần còn lại của `ProgramData` | có | không, trừ `Microsoft\Windows\WER\Temp` qua chia sẻ file |
| Hồ sơ user, `C:\Users\Public`, các ổ khác, thư mục khác ở gốc `C:\` (cả cái tạo sau) | không | không |

Mạng: ra ngoài chỉ qua proxy ở cổng 47616; cổng trong máy dưới 49152 bị chặn (lõi 47615, dev server, database); máy khác không gọi vào được. Luật chặn chia sẻ file (445, 139) ra internet áp cho **cả máy**.

**Thùng rác (T-280.15).** Windows tạo lại `$RECYCLE.BIN` của một ổ khi nó mất hay hỏng, với quyền riêng không thừa kế lệnh cấm, và cho mọi tài khoản tạo thư mục trong đó. `status` và mỗi `run` xem thùng rác của ổ hệ thống và mọi ổ đã khoá:

- Bị tạo lại lúc **không có gì chạy** trong sandbox: tự khoá lại, không cần quyền quản trị (thư mục mới là của user).
- Bị tạo lại lúc **có thứ đang chạy**: từ chối chạy tới khi `install` lại, vì AI có thể đã để lại thư mục của riêng nó. `install` lấy các thư mục đó khỏi tay `silence-sbx` rồi khoá, không xoá. Nhận ra nhờ file dấu của từng lần chạy (`%LOCALAPPDATA%\silence\sandbox\ran`), ghi các ổ đang có mặt; chạy xong thì ổ nào thùng rác vẫn khoá mới được gạch tên. Ổ đã rút ra còn tên trong dấu tới khi cắm lại, không cản các ổ khác.
- Không khoá được vì chương trình quản trị tạo ra nó: từ chối chạy tới khi `install` lại. Thùng rác là một liên kết: từ chối tới khi user xoá liên kết đó; `install` không đụng vào, để không khoá nhầm chỗ nó trỏ tới.

**Rủi ro còn lại, đã chấp nhận:**

- Thùng rác bị Windows tạo lại **giữa** một lần chạy: lần đó chạy nốt với thùng rác hở, các lần sau bị từ chối. AI không tự gây ra được khi thùng rác còn khoá.
- Điểm khôi phục Windows tạo **trước** khi cài giữ quyền cũ: thư mục gốc của `C:\` ở bản cũ vẫn đọc được. `status` liệt kê (`old_snapshots`).
- `C:\ProgramData\Microsoft\Windows\WER\Temp` ghi được qua `\\localhost\C$`: dịch vụ báo lỗi của Windows đặt lại quyền thư mục này mỗi lần chạy nên lệnh cấm không giữ được. Bộ tấn công in nó riêng; chỗ thứ hai ghi được thì trượt.
- Biết trước đường dẫn thì xem được ngày giờ và kích thước file ở chỗ đã khoá (chương trình cần quyền này để khởi động).
- File mà chương trình khác tạo sau khi cài, với danh sách quyền riêng, không dính lệnh cấm. Tự kiểm chỉ thử mẫu ngẫu nhiên.
- USB cắm giữa lúc đang chạy chưa bị khoá; lần `run` kế từ chối tới khi rút ra hoặc cài lại.
- Tên miền tra qua DNS, máy chủ của hãng AI, chia sẻ file trong mạng nhà, cổng từ 49152 trở lên của user: xem thiết kế T-280 → mục 10.
- Lỗ hổng leo quyền của Windows.

### Cài và đăng nhập từ Studio (T-286)

Trang Away jobs có nút cài (hoặc cài tiếp, sửa) sandbox và nút đăng nhập từng AI trong đó. Mã: `jobs/setup.ts`, `jobs/signIn.ts`; không dùng gì trong `native/sandbox/trial`.

- **Ai gọi được:** chỉ Studio trên máy (`sandbox.*` từ chối client từ xa, kể cả khi danh sách của kênh cho qua). Trong lõi không chỗ nào tự gọi; `job.check` chỉ nói cần gì.
- **Một lúc một thứ:** cài và đăng nhập giữ sandbox như một việc (cùng khoá, cùng cổng 47616), nên không chen vào việc đang chạy và không việc nào bắt đầu lúc đó. Việc đang tạm dừng thì còn nguyên file và hội thoại.
- **Chương trình cài** chạy bằng quyền quản trị, nên thứ tự chọn là: bản đang cài trong `ProgramData`, bản đi kèm Studio, rồi mới tới bản tự build trong repo 5ilence. Hộp hỏi ghi đường dẫn của nó trước khi Windows hỏi. Cài xong thì `ProgramData` chưa có bản nào (lần chạy đầu tiên trong sandbox mới chép vào), nên tới lúc đó lõi dùng luôn chương trình cài. Cài tiếp hay sửa thì truyền lại các thư mục đã cho đọc.
- **Đóng Studio giữa lúc cài** thì phần quản trị vẫn chạy tới hết. Lõi mở sau tìm thấy file tiến độ còn được ghi trong 3 phút gần nhất và theo tiếp, không cài chồng.
- **Đăng nhập do chính CLI làm** trong sandbox (`claude auth login`, `codex login`, `agy login`): CLI mở một cổng trên máy và tự nghe trình duyệt trả lời. Mật khẩu, mã và token không đi qua lõi. Claude in ra link kiểu dán mã; link tự hoàn tất nó chỉ đưa cho "trình duyệt", nên lõi đặt `BROWSER` là một file `.cmd` trong `tools` (sandbox không sửa được) để nhận link đó.
- **Link đăng nhập** chỉ được nhận khi là `https`, đúng tên máy chủ trang đăng nhập của hãng, và quay về cổng trong máy này. Nó chỉ gửi cho Studio; không vào audit, nhật ký hay câu lỗi. Audit `sandbox.install`, `sandbox.sign_in` chỉ có bước, AI và mã lý do.
- **Trước khi đăng nhập:** `stop` (không để thứ gì còn sót nghe ở cổng trình duyệt quay về); với Codex và agy thì xoá cấu hình AI có thể đã ghi, như trước mỗi lần mở.
- **Mạng lúc đăng nhập** đúng bằng lúc chạy việc, không mở thêm máy chủ nào.
- **Rủi ro còn lại:** việc đang tạm dừng có thể đã sửa cấu hình Claude trong nhà sandbox (dòng tương ứng ở **Rủi ro còn lại** của Việc vắng mặt). Chương trình cài nằm ở chỗ tiến trình của user ghi được, và chưa có chữ ký: ai sửa được nó thì chờ user bấm **Yes** cho mình.

Đổi bất cứ gì trong `native/sandbox` thì chạy `cargo test` và bộ tấn công `node native/sandbox/attack/attack.mjs` (thêm `--webdav` để thử cả đường WebDAV: nó bật dịch vụ WebClient của Windows tới lần khởi động lại máy); job CI `sandbox` cài và gỡ thật ([ci.md](../ci.md)).

## Việc vắng mặt (T-280.3)

User giao một việc cho Claude, Codex hoặc agy (T-280.5) rồi đi; AI làm trong sandbox, lõi tự kiểm, kết quả là **một commit** ở `refs/silence/jobs/<id>`. Mã: `packages/core/src/jobs/`. Không đi qua `SessionManager`: chat chạy git, snapshot, terminal, đọc file trong thư mục của nó bằng tài khoản thật, còn thư mục này thuộc về AI.

**Không ai trả lời thẻ**, nên `decideAway` chỉ có hai câu trả lời, theo hàng của mã rủi ro (`default_policy.yaml`; mỗi mã đúng một hàng, có test; mã lạ thì từ chối):

| Hàng | Gồm | Xử lý |
| --- | --- | --- |
| `hard_block` | xoá hệ thống, phá đĩa, sửa file quyền, gửi bí mật | từ chối |
| `away_deny` | `git push/fetch`, publish, `gh`, MCP, đường dẫn ngoài tường, file bí mật, công cụ trình duyệt | từ chối kèm lý do |
| `away_allow` | còn lại, kể cả lệnh lạ, cài gói, xoá, `--no-verify` | tự chạy, tường giữ |

- Luật deny của user vẫn thắng; luật ask thành từ chối; luật allow không mở thêm gì. Luật đọc một lần từ repo của user.
- Một dòng gộp lệnh bị cấm thì từ chối cả dòng, lý do chỉ ra phần nào chạy lại riêng được (`git commit … && git push` → chạy lại phần commit).
- Câu hỏi cho user và chế độ Plan bị từ chối; AI kết thúc lượt bằng `stuck` kèm câu hỏi, việc tạm dừng chờ trả lời.
- **Codex** (T-280.5) bọc mọi lệnh trong `powershell.exe -Command '…'`: bộ chấm bóc vỏ rồi xét lệnh bên trong. Mỗi lệnh có thể kèm thư mục chạy riêng: thư mục ngoài tường, hay chính `home`/`tmp` của sandbox, thì từ chối; thư mục khác thì đường dẫn trong lệnh tính từ đó. Không thấy lệnh là gì thì từ chối. Cách giữ cho mọi lệnh của Codex phải hỏi: mục **Codex trong tường** dưới đây.
- **Phân loại chỉ bằng chữ** (`RiskCtx.away`): không đọc `.git` hay đường dẫn nào trong clone, AI đổi được chúng thành liên kết. Đường dẫn không chắc là ở ngoài (`~/x`, `$TEMP/x`, `/tmp/x`, `/etc/hosts` của Git Bash) thì để tường quyết.

**Tài khoản thật chỉ làm ba loại việc** (`jobs/proc.ts`): mở `silence-sandbox.exe` với biến môi trường tối thiểu, chạy git trên repo của user hoặc kho riêng của lõi, không hook, và gọi `gh` khi user xem hay bấm đẩy kết quả lên GitHub. Không đọc, ghi hay chạy gì theo đường dẫn trong `home`, `tmp` của sandbox. Tường hỏng (23526) hay sandbox lỗi (23525): thử lại một lần rồi dừng việc, không có đường chạy ra ngoài.

- **Mã vào:** `git bundle` của commit cuối qua stdin; file chưa commit và file bị bỏ qua ở lại.
- **Mã ra:** bundle đúng một commit qua stdout → kho của lõi (`fsckObjects`, cha phải là commit gốc, không submodule) → repo của user nhận commit cuối bằng một lần fetch, không tag, không hook, không prune. Xem diff chỉ qua `job.diff` (từng file, `git diff-tree --no-ext-diff --no-textconv`): `git diff` thường của Git cho Windows đưa file PDF, DOC cho chương trình khác đọc. Mỗi file một lần gọi, không đoán diff nào của file nào.
- **Lấy về** (`job.branch`): một nhánh mới tại commit kết quả. Không checkout, không hook, không đè nhánh có sẵn, kể cả tên chỉ khác hoa thường (`Main` và `main` là một trên Windows). Đây là lần ghi thứ hai vào repo của user, chỉ khi user bấm.
- **File nên đọc trước** (`jobs/watch.ts`): file tự chạy (hook, CI, script, cấu hình agent), liên kết, gói cài, test, cấu hình kiểm; xét theo đường dẫn, không phân biệt hoa thường. Là gợi ý để đọc, không phải danh sách đầy đủ.
- **Mạng** (`jobs/proxy.ts`): chỉ máy chủ của hãng AI đang chạy việc đó (Claude: `jobs/claude.ts`, Codex: `jobs/codex.ts`, agy: `jobs/agy.ts`) theo tên đúng từng chữ (so cả tên trong gói TLS đầu, từ chối tên bị giấu), và tải gói từ npm, Electron. Không có đường gửi lên.
- **Kho gói** (`jobs/packageStore.ts`, T-280.12): lõi giữ file npm và Electron có số phiên bản trong tên để việc sau không tải lại; danh sách phiên bản, `HEAD` và mọi thứ khác vẫn hỏi mạng.
  - **Chỗ để:** `<dữ liệu lõi>/packages`, sandbox không đọc ghi được. Chỉ proxy ghi, tên file là mã băm của địa chỉ lõi tự dựng. Xoá tay lúc nào cũng được.
  - **Chỉ cất** câu trả lời 200, không nén, đủ độ dài đã báo, từ npm hoặc GitHub. Mỗi lần dùng đều kiểm mã băm; hỏng thì xoá và tải lại. Trong một lần chạy, hỏi lại cùng file thì lấy từ mạng.
  - **Tối đa 5 GB**, đầy thì xoá gói lâu không dùng. Ổ còn dưới 4 GB thì không cất thêm; dưới 2 GB thì kho nhả chỗ trước khi việc bị dừng. Kho lỗi thì việc tải từ mạng như cũ.
- **Lệnh kiểm** (`jobs/checks.ts`): từ `~/.silence/projects/<repo>/verify.yaml`, không có thì từ `.silence/verify.yaml` ở **commit gốc**, chạy trong sandbox nên không hỏi duyệt. Không lệnh nào chạy thì kết quả ghi `unchecked`, không phải xanh.
- **Một việc một lúc trên cả máy:** giữ cổng 47616. `stop` và `clean` ở đầu và cuối việc; `clean` cuối chỉ chạy khi file đã ra ngoài. Lấy không ra (tường hỏng, có repo lồng) thì file ở lại sandbox, việc sau thử cứu trước.
- **Chờ, bị cắt, làm tiếp** (T-280.4, T-280.11): hết hạn mức, mất mạng, AI quá tải hay lõi khởi động lại thì việc làm tiếp trong đúng hội thoại cũ. Lõi chỉ nhớ mã hội thoại (phải là UUID, vì nó từ trong sandbox ra) và đưa lại cho AI (Claude: tham số `--resume`; Codex: `thread/resume`; agy: `session/load`); nó không tìm hay đọc file hội thoại. Trước khi làm tiếp luôn `stop` và lấy một bản file ra. Không ai nới quyền: mọi lệnh vẫn qua `decideAway`, luật của user đọc lại từ repo của user.
- **AI hỏi, user trả lời** (T-280.6): `stuck` kèm câu hỏi thì việc tạm dừng như trên; `job.resume` kèm `answer` gửi câu trả lời vào đúng hội thoại và thư mục cũ. Lõi giữ câu trả lời tới khi AI xong một lượt sau nó, nên khởi động lại hay mất mạng ở giữa không làm mất. Câu trả lời không nới quyền gì: viết "push đi" thì `git push` của AI vẫn bị từ chối. Câu trả lời có chữ giống mật khẩu hay khoá thì lõi không nhận, vì trên đĩa nó chỉ còn bản đã che. AI báo xong mà không đổi file nào thì được nhắc một lần (sau một câu trả lời thì không), vẫn vậy thì việc kết thúc, không giữ sandbox.
- **Việc tạm dừng giữ sandbox:** không tiến trình nào chạy, cổng đã nhả, nhưng nhà (có hội thoại) và clone còn nguyên tới khi user làm tiếp, kết thúc hay bỏ việc. `held.json` cạnh `state.json` (sandbox không đọc ghi được) ghi việc nào của dữ liệu lõi nào đang ở đó, để một Studio thứ hai trên máy không dọn mất. Clone mang mã việc trong `.git`; lấy file ra mà mã khác thì từ chối, nên file của việc này không bao giờ thành kết quả của việc kia.
- **Ngân sách:** 4 giờ AI và kiểm chạy thật (không tính lúc chờ, cộng dồn qua các lần khởi động lại), 8 giờ chờ AI (hạn mức, mất mạng, quá tải, gộp chung; hết thì tạm dừng). Từ lúc AI nợ câu trả lời tới lúc nó chịu thua vì mất mạng hay quá tải thì tính vào giờ chờ; vì chỉ biết điều đó ở cuối lượt nên một lượt im lặng, không lệnh nào đang chạy, được quá 4 giờ tối đa 2 giờ. Đĩa 20 GB, đếm bằng `du` chạy **trong** sandbox; tài khoản thật chỉ hỏi ổ đĩa còn trống bao nhiêu, còn dưới 2 GB thì cũng dừng việc.
- **Dọn:** bỏ việc thì `stop`, `clean`, xoá ref và hồ sơ; dọn lỗi thì việc còn trong danh sách và lõi dọn lại ở lần mở sau. Việc đã kết thúc tự bị xoá cùng kết quả sau 14 ngày, trừ việc tạm dừng, việc còn file kẹt, và khi không thấy repo của nó.
- **Đẩy lên GitHub** (`jobs/publish.ts`, T-280.6): chỉ khi user bấm ở Studio, hoặc trên điện thoại kèm PIN (dưới đây, T-280.14), và việc đã kết thúc hẳn. `job.push_check` chỉ xem; `job.push` xem lại từ đầu, khác thứ user đã thấy (`token`) thì không đẩy. Lõi đẩy commit kết quả từ repo của user lên nhánh mới `job/<mã việc>` (không bao giờ là nhánh mặc định, không force, không tag, không chạy hook của dự án), rồi mở PR **nháp** bằng `gh api`. AI không tham gia; PR không có chữ của AI, chỉ có đề bài, tiêu chí và kết quả kiểm.
  - **Commit nào đi:** mọi commit GitHub chưa có, theo lời GitHub lúc đó (`git ls-remote` và API so sánh commit), không theo `refs/remotes/origin`: ghi chép đó cũ từ lần fetch cuối, có thể trỏ tới thứ đã bị gỡ khỏi GitHub, hoặc của repo khác nếu `origin` vừa đổi. Commit của user chưa đẩy thì liệt kê hết trước khi hỏi; quá 200 thì từ chối. PR sẽ hiện thêm commit nào đã có trên GitHub mà chưa ở nhánh đích thì báo số lượng.
  - **Bí mật** (`jobs/leaks.ts`): quét mọi bản của mọi file trong các commit đó, lời commit và chữ của PR; thấy thì không đẩy, nói file và dòng, không nói giá trị, không có nút bỏ qua (lấy kết quả thành nhánh rồi tự đẩy). Chuỗi mà lần quét cũng thấy trong chính file đó ở commit cha (file mới thì trong file mà commit đó xoá, vì có thể chỉ là đổi tên) thì không tính (khoá riêng tư thì so cả khoá). File có tên như `.env`, `*.p12` cũng chặn, kể cả khi chỉ bị sửa; chỉ đổi chỗ mà nội dung y nguyên thì không. Quá 100 MB hay quá 60 giây quét thì từ chối. Đề bài được che như nhật ký trước khi thành lời commit và chữ của PR.
  - **File tự chạy** (`runs`): các file ở `jobs/watch.ts` loại tự chạy và liên kết, cùng `package.json` khi phần `scripts` hay `pnpm` đổi. Kể tên trước khi hỏi, không chặn.
  - **Làm lại được:** nhánh đã lên mà PR hỏng thì lần bấm sau chỉ mở PR; PR đã có thì nhận PR đó. Mỗi bước ghi audit `job.push`.
- Cấu hình Claude của dự án phải đã được duyệt như với chat; đang sửa dở thì không giao được. Áp dụng cho cả việc của Codex và agy.
- **Codex trong tường** (T-280.5, `jobs/codex.ts`; đo trên bản thật, chi tiết ở [codex-app-server.md](../adapters/codex-app-server.md) → Việc vắng mặt):
  - **Đăng nhập** do Codex giữ trong `CODEX_HOME` của sandbox. Trước khi giao, lõi chạy `codex login status` **trong** sandbox và chỉ đọc câu trả lời (Claude: `claude auth status`, T-286, chỉ khi form hỏi; giao thẳng mà chưa đăng nhập thì việc tạm dừng `auth`); chưa đăng nhập (`ai_signed_out`) hay không có Codex (`ai_missing`) thì không giao được. Không kiểm khi sandbox đang có việc.
  - **Không tin repo:** mở hội thoại ở `read-only` rồi báo `externalSandbox` ở từng lượt. Mở ở mức được ghi thì Codex tự đánh dấu repo là tin cậy: `.codex/rules` của repo cho lệnh chạy không hỏi, máy chủ MCP của repo tự chạy. `.codex/` của repo vì vậy không có tác dụng trong việc vắng mặt; `AGENTS.md` và skill thì có.
  - **Không gõ vào lệnh đang chạy:** Codex không hỏi khi gõ thêm chữ vào một terminal đang mở (`bash` rồi `git push`), nên terminal bị tắt và đầu vào của lệnh đóng sẵn. Agent con, hook, plugin, app và xem ảnh cũng tắt.
  - **Quên cấu hình trước mỗi lần mở:** AI ghi được vào `CODEX_HOME`, nên trước khi Codex khởi động, một lệnh trong sandbox xoá hết ở đó, trừ đăng nhập và hội thoại.
  - **Lưới cuối:** lệnh, sửa file hay chữ gõ thêm nào chạy mà chưa qua `decideAway` thì dừng lượt, việc kết thúc `failed`. Lưới chỉ thấy sau khi đã chạy; tường là thứ giữ.
  - **Lệnh sống lâu hơn lượt:** lệnh dài của Codex chạy tiếp khi lượt đã xong. AI báo xong mà lệnh của nó còn chạy thì được nhắc một lần; sau đó lõi tắt Codex cùng mọi thứ nó mở rồi mới lấy file, để kết quả không thiếu phần ghi muộn.
  - Codex không nhận lý do kèm lời từ chối, nên lõi gửi lý do vào lượt đang chạy trước khi từ chối.
- **agy trong tường** (T-280.5, `jobs/agy.ts`; đo trên bản thật 1.6.0, chi tiết ở [agy-acp.md](../adapters/agy-acp.md) → Việc vắng mặt):
  - **Đăng nhập** do agy giữ trong nhà sandbox. Trước khi giao, một lệnh **trong** sandbox chỉ xem file đăng nhập có đó không, không đọc nội dung; mã lỗi như Codex. Đăng nhập hết hạn thì chỉ biết khi chạy: việc tạm dừng (`auth`).
  - **Không tin repo:** agy mở bình thường thì tự chạy hook của repo (`.agents/hooks.json`, plugin) và máy chủ MCP của repo **mà không hỏi**, kể cả khi `strict`. Vì vậy lõi mở agy bằng agent của riêng lõi: không thừa hưởng gì, đúng bốn công cụ (đọc, ghi, sửa file, chạy lệnh). `AGENTS.md` không được agy tự nạp nữa, nên lõi bảo AI đọc nó đầu tiên.
  - **Agent của lõi nằm ở `tools\agy-agents`**, nơi sandbox chỉ đọc được. Mỗi lần mở có một tên ngẫu nhiên, vì repo khai một agent trùng tên thì bản của repo thắng. Hội thoại giữ agent lúc nó bắt đầu, nên thư mục đầu tiên ở lại tới khi có hội thoại mới; mất nó thì lõi mở hội thoại mới.
  - **Đúng agent mới gửi việc:** không tìm thấy agent thì agy lặng lẽ dùng agent mặc định. Lõi so danh sách lệnh agy đưa ra với lần kiểm phiên bản, khác thì không gửi gì.
  - **Kiểm một lần mỗi phiên bản agy:** trong một thư mục có gài sẵn hook và máy chủ MCP, agy phải hỏi trước khi đọc file và không thứ gài nào được chạy. Trượt thì việc không chạy. Tốn một ít hạn mức.
  - **Không gõ vào lệnh đang chạy:** agy luôn có thêm công cụ `manage_task`, gõ được chữ vào lệnh đang chạy mà không hỏi. Hook của lõi bắt nó hỏi; `decideAway` cho xem và tắt lệnh, từ chối gõ chữ. Công cụ ngoài danh sách thì từ chối.
  - **Quên cấu hình trước mỗi lần mở**, như Codex: trong `.gemini` chỉ còn đăng nhập và hội thoại.
  - **Lưới cuối:** lời gọi nào chạy xong mà chưa hỏi thì dừng lượt, việc kết thúc `failed`. Hook của agy hỏng thì agy cho qua, nên lưới này cần cho `manage_task`.
  - **Mạng:** đúng hai máy chủ. Không mở `www.googleapis.com` dù agy có gọi, vì Google Drive cũng ở đó. Phần "giấu tên" rỗng mà Go gắn vào mỗi kết nối bị tắt (`GODEBUG=tlsechgrease=0`); proxy vẫn từ chối tên bị giấu.
- **Điện thoại** xem và dừng mọi việc (T-280.10: `job.list`, `job.get`, `job.diff`, `job.stop`). Giao, trả lời, làm tiếp (T-280.7: `job.start`, `job.resume`) chỉ trong **dự án user đã cho phép ở Studio** (`phone.json`, `phone/settings.ts`), kiểm ở lõi mỗi lần gọi:
  - Điện thoại nêu mã dự án, không nêu được thư mục hay model. Trả lời ngang quyền với giao: câu trả lời là chữ tự do AI sẽ làm theo, và kết quả đọc được từ điện thoại. Vì vậy việc giao ở Studio cho dự án chưa cho phép thì không trả lời được từ xa.
  - Giao và trả lời không cần PIN: việc vẫn chạy trong tường, theo `decideAway`, cấu hình Claude của dự án vẫn phải được duyệt ở Studio. Mỗi lần gọi có audit `remote`.
  - Tạo nhánh, bỏ việc, đổi chính các cài đặt này: chỉ nhận client trong máy.
  - **Đẩy lên GitHub từ điện thoại** (T-280.14: `job.push_check`, `job.push`) cũng chỉ ở dự án được phép, và `job.push` cần **PIN** mỗi lần: có khoá của điện thoại hay cầm điện thoại đang mở thì chưa đủ.
    - PIN 6–12 chữ số, không phải dãy dễ đoán, đặt ở Studio → Settings → Phone. `phone.json` giữ muối, mã băm scrypt và số lần sai. Lõi xem PIN trước mọi thứ khác của `job.push`, kể cả việc có tồn tại hay không.
    - Các lần thử chạy lần lượt; số lần sai ghi xuống đĩa **trước** khi so, không ghi được thì từ chối. Nhờ vậy thử song song hay tắt lõi giữa chừng cũng không quá 5 lần. Sai 5 lần thì khoá, chỉ mở bằng cách đặt PIN mới ở Studio. Gỡ PIN (T-319) cũng chỉ ở Studio: xoá muối, mã băm và số lần sai, có audit `phone.set`; đang khoá mà gỡ thì điện thoại vẫn không đẩy được cho tới khi có PIN mới. Mỗi lần sai và lúc khoá có audit `phone.pin`; PIN không vào audit, nhật ký hay câu lỗi.
    - `publish.ts` từ chối điện thoại ba trường hợp, xét trên lần xem lại ngay trước khi đẩy: có **commit của user chưa ở GitHub** đi cùng, có **file tự chạy** đổi, quá **300 file** (app không liệt kê hết). `token` tính lại được từ thông tin không bí mật nên không phải là hàng rào.
    - Chữ của PR gửi sang điện thoại nguyên văn khi bản xem đã sạch (đã che như nhật ký và quét bí mật): user phải đọc đúng thứ sắp đăng. Tên repo, nhánh đẩy lên, link PR và mã commit cũng không che. Các chữ khác vẫn che.
    - `job.push_check` không cần PIN mà gọi GitHub và quét file, nên các lần xem từ xa cùng lúc của một việc dùng chung một lượt, của nhiều việc thì lần lượt.
  - File hỏng thì không cho phép gì và không bị ghi đè. Thứ gửi đi do `jobs/phone.ts` dựng từ danh sách field được phép, che bí mật cả trong câu lỗi; file tên như `.env` không gửi nội dung; lỗi chỉ là mã. Bộ che này rộng hơn bộ của nhật ký trên đĩa: nhật ký chừa code như `password: getPassword()` ([threat-model.md](../threat-model.md) → **Mật khẩu và khoá có tên trong log**). Mật khẩu không theo mẫu nào vẫn lọt.
- **Thông báo đẩy** (`push/`): đi qua máy chủ của Google hoặc Apple, đã mã hoá, chỉ một trong năm chữ (xong, cần bạn, lỗi, chat chờ, thử). Địa chỉ gửi do điện thoại đưa nên lõi chỉ nhận máy chủ đẩy của trình duyệt, không theo chuyển hướng. `push.json` trong dữ liệu lõi giữ khoá gửi: ai đọc được thì gửi được thông báo giả tới điện thoại, không đọc được gì.

**Rủi ro còn lại:**

- Lệnh kiểm chạy trong thư mục AI đã làm: sửa trong `node_modules` hay file bị bỏ qua có thể làm kiểm xanh mà commit thiếu. Kết quả liệt kê file bị bỏ qua (trừ `node_modules`).
- Gộp kết quả xong thì code của AI chạy bằng tài khoản thật: xem diff trước, nhất là script, hook, cấu hình test. Repo dùng thư mục hook trong chính nó (`core.hooksPath`) thì hook mới chạy ngay lúc **đổi sang nhánh**, chưa cần gộp.
- Mỗi lần mở lại, Claude đọc cấu hình nó để trong nhà sandbox và trong clone, nơi AI (hay mã AI chạy) sửa được: từ đó hook hay lệnh của chính việc này có thể chạy mà không qua `decideAway`. Tường vẫn giữ; việc sau không thấy gì vì nhà đã dọn.
- Việc trước có thể thay file đăng nhập AI trong sandbox; hồ sơ việc ghi tài khoản AI báo về.
- Máy chủ của hãng AI vẫn là đường gửi mã của dự án đang giao.
- Kho gói vẫn phát bản npm đã gỡ (vd gói độc) khi lockfile ghi đúng bản đó; nó chỉ chạy trong sandbox. Code trong sandbox tải nhiều rác thì đẩy được gói thật ra khỏi kho: chỉ mất thời gian tải lại.
- Đẩy lên rồi thì GitHub có thể chạy workflow của dự án ngay, với code AI viết và quyền của repo đó, trước khi ai đọc: hộp thoại nói trước điều này.
- Đẩy từ điện thoại: bộ che của điện thoại rộng hơn bộ quét trước khi đẩy, nên chỗ diff trên app hiện `[REDACTED]`, và file app không hiện được, vẫn lên GitHub nguyên văn; app nói trước điều này. Tiến trình chiếm cổng 47615 khi 5ilence tắt phát được trang giả và lấy cả khoá của điện thoại lẫn PIN. Tiến trình chạy bằng tài khoản của user ghi đè được `phone.json` hay dò PIN từ mã băm, nhưng nó cũng tự `git push` được. Ai có khoá của điện thoại thì gõ sai 5 lần để khoá PIN được: chỉ mất tiện, không mất an toàn. Họ cũng gọi xem lặp lại được: tốn hạn mức `gh` của user, và lần xem của user trên điện thoại phải chờ tới lượt.
- Quét bí mật là lưới có lỗ: mật khẩu ngắn, không có tên gợi ý, hay nằm trong file nén, ảnh thì lọt. Hook `pre-push` của dự án (vd công cụ quét riêng) không chạy.

## Nạp hướng dẫn cho AI

"Bắt AI đọc file trước khi làm" **không phải là cơ chế an toàn**: model có thể bỏ qua, hoặc bị prompt injection ghi đè. Vì vậy chia ba lớp:

| Lớp | Cho ai | Cách |
| --- | --- | --- |
| 1. Cưỡng chế | Lõi TS | Risk Engine + chế độ quyền quyết định trong `decide`; model không vượt qua được |
| 2. Gợi ý đúng lúc | AI trong app | Không nạp catalog vào ngữ cảnh. Khi bị từ chối, kết quả công cụ mang lý do tiếng Anh: chặn cứng kèm mã và `hint` của mã (`Verdict.blockMessage`); từ chối khác là câu cố định (`ASK_MODE_REASON`, `PLAN_MODE_REASON`, lý do Dừng, "the user declined this call…") |
| 3. Rule theo đường dẫn | Agent build repo (Claude Code, Cursor) | Rule `security-permissions` (`.claude/rules`, `paths:`) tự nạp khi sửa `packages/core/src/risk/**`, `packages/core/policy/**`, `packages/core/src/permissions/**`, `packages/core/src/sessions/manager.ts`, `packages/protocol/**` |

## Tham khảo

Đối chiếu tài liệu chính thức, 11/2026 (cột 5ilence cập nhật 12/2026):

| | Claude Code | Cursor | Codex | VS Code / Copilot | 5ilence |
| --- | --- | --- | --- | --- | --- |
| Phân tầng | auto mode: classifier xét từng hành động | Auto-review (mặc định): allowlist, sandbox, rồi classifier | sandbox mode + approval policy | mức duyệt: Default / Bypass / Autopilot | Luật cứng (Risk Engine, 4 mức); classifier cho vùng xám là việc sau |
| Sandbox | khuyên chạy bypass trong container/VM | chặn mạng mặc định, ghi trong workspace; macOS + Linux | `workspace-write`, tắt mạng mặc định; có Windows gốc | độc lập với mức duyệt; macOS, Linux, WSL2 | Việc vắng mặt: sandbox riêng trên Windows; chat thường chưa có, Codex dùng sandbox của nó trên macOS/Linux |
| Nhớ quyền | theo mẫu `Bash(npm test:*)` | allowlist lệnh | — | auto-approve theo lệnh | luật cú pháp Claude Code, lưu `.claude/settings.local.json` |
| Chặn cứng | deny rules, hook PreToolUse | file-deletion / external-file protection | — | — | 4 mã chặn cứng trong lõi, ở mọi chế độ trừ Bypass |
| Chế độ bỏ qua hết | `bypassPermissions`, công tắc "Allow bypass permissions mode"; admin tắt bằng `disableBypassPermissionsMode` | Run Everything (không sandbox, không classifier) | `--yolo` = `danger-full-access` + `never`, "not recommended" | Bypass Approvals / Autopilot | Bypass: công tắc user tự bật, cảnh báo, nhãn đỏ; xoá hệ thống / phá đĩa vẫn hỏi kèm đếm ngược, gửi bí mật ra ngoài vẫn hỏi; không chạy cho lượt từ xa |

Điểm chung: chế độ bỏ qua hết luôn có, nhưng không bên nào đặt làm mặc định, kèm cảnh báo "chỉ dùng trong container/VM". Hướng đầu tư là **tự chạy trong ranh giới sandbox** ([backlog.md](backlog.md)).

## Chưa làm

- **Luật có đường dẫn chưa chặn được mọi lệnh shell** (T-295). Còn hở, những lệnh này vẫn theo Risk Engine như thường:
  - **Lệnh không nhận ra là đọc / ghi:** mã và script (`python -c`, `node x.js`, `npm run …`, `node --env-file=.env`), `source .env`, `tar`, `zip`, `openssl`, `patch`, trình soạn thảo, bộ định dạng (`prettier --write`), `git stash` / `reset --hard` / `apply`, `[IO.StreamReader]`, `npx rimraf`. Với `[IO.File]::X(…)`: đối số nằm từ dòng thứ hai (`Copy('a',⏎'.env')`), và tên ghép liền không có khoảng trắng (`'config'+'/.env'`; có khoảng trắng hay có biến thì hỏi). `Test-Path`, `stat`, `wc`, `sha256sum` không cho ra nội dung nên không tính; `ls` thì tính, như công cụ tìm file.
  - **Tìm hay liệt kê cả thư mục cha** (`grep -r x .`, `rg x`, `ls -R`): không tính, như công cụ tìm kiếm.
  - **Chỉ xét chữ trong một lệnh:** `cd` ở lệnh trước (Claude giữ thư mục giữa hai lệnh), liên kết, junction, tên ngắn 8.3.
  - **Luật viết bằng tên riêng của một CLI** (`write_file(src/**)`, `fileChange(…)`) và luật không có đường dẫn (`Edit`, `Read`) chỉ xét công cụ file.
  - Muốn chặn hẳn một chương trình thì thêm luật lệnh (`Bash(tar:*)`).
- **Ghi file bằng lệnh mà bộ chấm không thấy đích** (phần còn lại sau T-315):
  - **Script và lệnh build** (`node x.mjs`, `npm run …`, `eslint -o f`, `tsc --outDir`) ghi gì thì không biết: chúng tự chạy ở Auto như trước.
  - **Liên kết** tạo ra trong chính dòng lệnh hay bởi script, liên kết cứng, và liên kết tới file chưa có thì không dò được. Tên ngắn 8.3 chỉ dò được khi file hay thư mục đang có.
  - **`cd` ở lần gọi trước:** shell của Claude giữ thư mục giữa các lần gọi, lõi thì xét mỗi lệnh từ gốc workspace. Ghi vào `settings.local.json` viết trần thì hỏi; `sort -o x` sau `cd` sang thư mục khác thì không biết.
  - **`cp -r e/ .claude/` của macOS** chép nội dung của `e`; ở đây đọc như GNU: chép vào `.claude/e`.
  - **`cp -r $f .`**: tên thư mục nằm trong biến, có thể là `.claude`.
  - **Lệnh git đổi nhánh, gộp, lấy lại stash** ghi file nào là theo kho git, không theo chữ của lệnh.
- **Lệnh ẩn mà bộ tách lệnh còn bỏ sót trong bash** (rà T-315): `$(…)` trong ngoặc đơn ở thân here-document có từ kết thúc không trích dẫn (`cat <<EOF` … `'$(rm -rf src)'`), và ngoặc trong `"${x:-"'"}"`. Cả hai tự chạy.
- **Nhãn chỉ đọc nhưng không ghi file:** `git branch x` / `-f` / `-M` (đổi nhánh), `git remote show` (đi mạng), `pytest -v`, `./x.sh -v`, `bash version` (mang nhãn `VERSION` nhưng chạy mã). Chúng tự chạy, kể cả ở Ask.
- Chat thường trong sandbox, allowlist domain, model phân loại vùng xám: [backlog.md](backlog.md).
- Phần UI và luật `delegate` cho CLI không gửi được yêu cầu duyệt (mục **CLI gửi yêu cầu duyệt về lõi**).
- Codex: MCP của máy chủ không ghi đè được chỉ bị phát hiện sau khi chạy (mục **CLI gửi yêu cầu duyệt về lõi**). Trên macOS/Linux Codex tự chạy lệnh chỉ đọc nên chat đã taint vẫn không hỏi lại những lệnh đó.
- `gh issue view`, `gh pr view`, `gh api` đưa chữ người khác viết vào model mà không taint (mục **Taint**).
