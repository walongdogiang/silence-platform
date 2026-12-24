---
description: Spec quyền lõi TS — mức rủi ro, chế độ Auto/Manual/Accept edits/Bypass, Ask/Plan, Claude/Codex/agy gửi yêu cầu duyệt về lõi, thứ tự quyết định, luật, thẻ hỏi, Dừng, taint, trình duyệt.
type: spec
code:
  - packages/core/src/risk/classify.ts
  - packages/core/src/risk/command.ts
  - packages/core/src/risk/fileUses.ts
  - packages/core/src/risk/globs.ts
  - packages/core/src/risk/gitConfig.ts
  - packages/core/src/permissions/modes.ts
  - packages/core/src/permissions/rules.ts
  - packages/core/src/sessions/manager.ts
  - packages/core/src/backends/claude/index.ts
  - packages/core/src/backends/codex/index.ts
  - packages/core/src/backends/agy/index.ts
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
| `bypass` | chạy | chạy | chạy | chạy | chạy | `FS_DELETE_SYSTEM`, `DISK_DESTROY`: hỏi, đếm ngược 30 giây rồi tự từ chối; `SECRET_EXFIL`: hỏi; `POLICY_TAMPER`: chạy |

- **Bypass** chỉ bật bằng công tắc trong Settings, có cảnh báo lần đầu và nhãn đỏ thường trực cạnh ô chat; cấu hình repo không bật được. Luật deny và work mode Ask/Plan vẫn thắng Bypass. Lượt do client từ xa (điện thoại) gửi không bao giờ chạy Bypass: chat đang Bypass từ chối prompt từ xa, chat bị bật Bypass giữa lượt từ xa thì lượt đó quyết định như Auto (`modeOf`, [protocol.md](../adapters/protocol.md) → Kênh WebSocket).
- **Giá trị đã lưu:** `balanced`/`autonomous` → `auto`, `allowlist` → `manual`, `ask` (chế độ quyền chỉ đọc cũ) → `auto` + work mode Ask (lõi: `session.create`/`session.set_permission`; Studio: `takeLegacyAskMode`). `yolo` bị từ chối qua RPC.
- Đổi chế độ áp dụng từ lệnh gọi kế tiếp (`session.set_permission`).

## Work mode Ask và Plan

**Ask là work mode, không phải chế độ quyền** (session `mode: "ask"`, menu cách làm việc trong Composer). Ở Ask chỉ có đọc, tìm kiếm, shell chỉ đọc (`READ_CMD`, `GIT_READ`, `VERSION`) và tool nội bộ (`askModeAllows`); công cụ của lõi chỉ có `delegate` (trình duyệt `browser_*` bị từ chối: mở trang là chạy app, T-152.1); mọi tool khác (sửa file, MCP, mạng) bị từ chối kèm lời nhắc chuyển sang Agent (`ASK_MODE_REASON`), ở **mọi** chế độ quyền, kể cả Bypass, và allow rule cũng không mở rộng được. Lượt Ask không chạy kiểm chứng.

**Plan cũng do lõi cưỡng chế** (T-103.9), cùng tập được phép như Ask (`askModeAllows`), lý do `PLAN_MODE_REASON`, ở mọi chế độ quyền kể cả Bypass, allow rule không mở rộng được; không trông vào plan mode của CLI. Nộp plan (`submit_plan`, Claude `ExitPlanMode`) ở Plan: lõi phát sự kiện `plan` cho UI rồi trả từ chối kèm `PLAN_SUBMITTED_REASON` (model dừng lượt, vẫn ở Plan), kể cả khi nộp rỗng (Claude Code gọi `ExitPlanMode {}`): nội dung plan lấy theo thứ tự input của tool → file plan của Claude → câu trả lời cuối của lượt (T-115). Ngoại lệ ghi duy nhất của Plan: backend Claude ghi/sửa một file `.md` nằm trực tiếp trong `<thư mục Claude>/plans/` (`~/.claude/plans`, hoặc `CLAUDE_CONFIG_DIR`) thì lõi cho phép không hỏi, ghi audit kèm `plan_file: true`; luật deny của user vẫn thắng, chỗ khác của `~/.claude` vẫn bị chặn; chỉ user rời Plan (`session.set_mode`, nút **Duyệt plan**). Backend chỉ được **thu hẹp** chế độ (Claude `EnterPlanMode`: Agent → Plan); backend báo Plan → Agent thì lõi bỏ qua, ghi audit `mode_ignored` và đưa CLI về plan. Codex nộp plan bằng công cụ `submit_plan` của adapter (`dynamicTools`, T-113). CLI không có công cụ nộp plan (`Capabilities.planTool = false`: agy): câu trả lời cuối của lượt Plan là plan.

## CLI gửi yêu cầu duyệt về lõi (ADR 0007 Decision 1)

Cả ba adapter khai `Capabilities.decide = "callback"`: CLI hỏi lõi **trước** mỗi lệnh sửa file và chạy lệnh của model, ở mọi chế độ quyền, rồi lõi trả lời bằng `decide` (đã chạy thật trên Windows ở T-102, [ADR 0007](../adr/0007-multi-ai-orchestration.md) → Đã kiểm). Adapter coi lỗi là từ chối và request lạ là lỗi JSON-RPC, không bao giờ là cho phép.

| CLI | Lõi thấy lệnh bằng cách nào | Lớp chặn phía CLI (tường thứ hai, không nới hơn lõi) |
| --- | --- | --- |
| Claude (Agent SDK) | Hook `PreToolUse` chờ `decide` cho mọi tool (chạy trước luật quyền của Claude); `canUseTool` dùng lại quyết định đó; hook lỗi thì chặn tool | `permissionMode: "plan"` ở Plan, `"default"` ở Agent/Ask; không bao giờ `acceptEdits` / `bypassPermissions` |
| Codex (`codex app-server`) | `approvalPolicy: "untrusted"`: mọi lệnh và sửa file thành `item/commandExecution/requestApproval` / `item/fileChange/requestApproval`; mọi công cụ MCP (kể cả có `readOnlyHint`) qua `mcpServer/elicitation/request` nhờ ép `default_tools_approval_mode = "prompt"` cho từng máy chủ đã khai và app ChatGPT; tìm web của Codex bị tắt (T-204); `item/permissions/requestApproval` (nới sandbox giữa lượt) không cấp gì | Sandbox `workspace-write` ở Agent, `read-only` ở Ask/Plan (chỉ macOS/Linux; Windows chưa có sandbox của Codex) |
| agy (`agy acp`) | Thư mục cài đặt riêng của lõi (`--gemini-dir`) với `toolPermission: "strict"`: mọi đọc, sửa, lệnh, MCP thành `session/request_permission`; lõi không bao giờ chọn `allow_always` | Không bật mode của agy. Lõi kiểm `strict` bằng lệnh thử một lần mỗi phiên bản agy và canh lúc chạy; không đạt thì mọi chat agy bị từ chối tới khi lõi khởi động lại ([agy-acp.md](../adapters/agy-acp.md)) |

**Lõi không thấy trước những lệnh sau** (chưa có cách chặn ở lõi):

- **Codex, MCP không ghi đè được:** máy chủ MCP không nằm trong `mcp_servers` của cấu hình (vd của plugin Codex), có tên không đánh địa chỉ được, hoặc khi `config/read` lỗi: công cụ chỉ đọc của nó vẫn chạy không hỏi. Adapter chỉ phát hiện **sau khi** nó chạy: dừng lượt, báo lỗi, taint chat (T-204, [codex-app-server.md](../adapters/codex-app-server.md)).
- **Codex trên macOS/Linux:** `untrusted` tự chạy lệnh chỉ đọc mà Codex coi là an toàn ([codex-app-server.md](../adapters/codex-app-server.md)); T-102 chỉ kiểm Windows, nơi mọi lệnh đều hỏi.
- **agy, thư mục dữ liệu riêng và `search_web`:** agy 1.5.x ghi plan và ghi chú vào `brain/` trong thư mục `--gemini-dir` không hỏi, theo thiết kế (1.6.0 hỏi: mục **Luật allow / ask / deny** → File riêng của agy); công cụ tìm web tích hợp `search_web` (kiểm thật agy 1.5.32) cũng chạy phía server mà không gửi `session/request_permission` kể cả khi bật `strict`, nên lõi không chặn trước được (vẫn hiện `web_search` và taint chat). Phần canh `strict` lúc chạy chỉ phát hiện **sau khi** lệnh không hỏi đã chạy, và chỉ với loại đọc/tìm khác/sửa/xoá/chuyển/chạy/tải.
- **Hook của user trong CLI:** Claude nạp cài đặt của user (`settingSources` có `user`), nên hook của user chạy lệnh ngoài `decide`. Hook và MCP **của repo** đi qua cổng cấu hình repo (mục dưới).

**CLI không gửi được yêu cầu duyệt** (Decision 1): Manual và Auto mờ trong menu của CLI đó kèm lý do; cảnh báo trước chế độ rủi ro cao nói rõ chặn cứng không áp được; `delegate` không giao `edit`/`shell` cho CLI đó ở Manual/Auto (Decision 6). Hiện **chưa có CLI nào** thuộc nhóm này nên phần UI và luật `delegate` ấy **chưa làm**. Chỗ đã có trong lõi: `Capabilities.decide = "mcpOnly"` làm lõi chờ bản chụp đầu lượt xong rồi mới gửi tin cho CLI (CLI kiểu `callback` thì `decide` tự giữ lệnh đầu tiên tới khi có bản chụp).

## Thứ tự quyết định

`SessionManager.decide` → `decideInner` (`sessions/manager.ts`), cho mỗi lệnh gọi:

1. Chờ bản chụp đầu lượt (để Hoàn tác được, T-163), trừ khi user đã bấm Dừng.
2. Đã Dừng → từ chối, không hiện thẻ (mục **Dừng**).
3. Luật deny khớp → từ chối. Deny thắng tất cả, kể cả Bypass.
4. Plan + Claude ghi file plan của nó → cho phép (mục **Work mode Ask và Plan**).
5. Ask/Plan mà lệnh không phải đọc → từ chối.
6. Chat đã tách sang worktree (T-228) mà lệnh ghi/sửa vào checkout chính, hoặc lệnh shell có đường dẫn checkout chính → từ chối, không thẻ (`quiet`, lý do `movedReason`), ở mọi chế độ kể cả Bypass (lịch sử phiên còn đầy đường dẫn cũ).
7. Chat Agent, công tắc Worktree = Auto, chưa ở worktree nào, repo git có commit, không phải AI con, mà lệnh sẽ đổi checkout (write/edit có đường dẫn thật trong repo; shell có mã ngoài `read_only_shell` và `GH_READ`) → **dừng mềm**: từ chối kèm `SPLIT_STOP_REASON` và `quiet` (agy không tự gửi "làm tiếp khi thiếu lệnh đó"), không thẻ, audit `split: true`; lần thứ 6 trong lượt thì kèm ngắt CLI. MCP, `fetch`, công cụ của lõi, kind `other`, ghi ra ngoài repo không dừng mềm. Hết lượt (hoàn tất, hoặc chính lõi ngắt) lõi tách worktree, mở lại phiên CLI ở đó và làm tiếp trong cùng lượt (`SessionManager.splitAndContinue`, `docs/adapters/protocol.md` → worktree); Dừng, lỗi, hết quota thì không tách. Đứng trước chặn cứng và Bypass vì worktree là chuyện cách ly, không phải quyền.
8. Chặn cứng (ngoài Bypass) hoặc ngoại lệ của Bypass → theo bảng chế độ.
9. Luật ask khớp, hoặc luật deny có đường dẫn mà lệnh shell không nói rõ file nào (T-295) → hỏi; thẻ nói vì luật nào và không có "Luôn cho phép" (T-297, mục **Thẻ hỏi**). Luật allow khớp → cho phép, trừ lệnh đỏ và lệnh có mã `never_remember` (T-161).
10. Còn lại → theo bảng chế độ. Ở Manual, `delegate` luôn hỏi (Decision 6), trừ khi một luật allow đã khớp.
11. Cần hỏi mà phiên không người trông → từ chối (mục **Không người trông**); có người → thẻ hỏi. Chỉ "Cho phép" rõ ràng mới chạy; mọi câu trả lời khác là từ chối.
12. User bấm Cho phép mà file của lệnh ghi/sửa đã khác lúc lõi dựng thẻ → từ chối, không ghi (T-274, mục **Thẻ hỏi** → File đổi trong lúc thẻ chờ).

Lỗi trong lúc quyết định (harness error) → từ chối. Mọi quyết định ghi audit (mức, mã, ai quyết: `policy` / `remembered` / `user` / `unattended`).

## Luật allow / ask / deny

Cú pháp Claude Code: `Bash(npm test:*)` (tiền tố), `Bash(git status)` (đúng lệnh), `Edit(src/**)` (Edit gồm cả Write/MultiEdit/NotebookEdit), `Read(~/.ssh/**)`, `WebFetch(domain:example.com)`, `mcp__server`, `mcp__server__tool`.

**Một luật, ba CLI** (T-294, `rules.ts::claudeNames`). Mỗi CLI đặt tên công cụ một kiểu (`Edit` của Claude, `write_file` của agy, `fileChange` của Codex). Luật deny và ask viết theo tên của Claude áp cho **mọi CLI**; luật allow chỉ áp cho CLI có đúng tên công cụ đó, nên quyền cấp cho Claude không mở agy hay Codex (user chốt 2026-12-24).

| Luật deny / ask | agy | Codex |
| --- | --- | --- |
| `Edit`, `Edit(…)` | ghi, sửa, xoá, chuyển file | thêm, sửa, xoá, chuyển file |
| `Write`, `Write(…)` | ghi cả file, đích của chuyển file | file mới, đích của chuyển file (không gồm bản sửa file có sẵn: viết `Edit`) |
| `Read`, `Read(…)`, `Glob`, `Grep` | đọc file; tìm kiếm | không có công cụ đọc: `Read(…)` có đường dẫn chặn lệnh shell đọc file đó |
| `Bash(…)`, `PowerShell(…)` | lệnh shell | lệnh shell |
| `WebFetch(…)` | tải trang | không có |

- **Xét theo loại việc** (`ToolCall.kind`) chứ không theo bảng tên, nên CLI đổi tên công cụ thì luật vẫn giữ; `Bash(…)` nhờ đó cũng chặn lệnh của công cụ `Monitor` bên Claude. Luật viết bằng tên riêng của một CLI (`write_file(src/**)`) vẫn dùng được, chỉ cho CLI đó. `mcp__…` so đúng tên như trước.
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
- **`Write(p)` rộng hơn ở lệnh shell:** chặn cả sửa và xoá, còn với công cụ file của agy, Codex thì chỉ ghi cả file và đích của chuyển file (bảng trên).
- **Có thể hỏi thừa:** vòng lặp trên biến (`foreach ($f in …) { gc $f }`), `git diff docs/x` khi `docs/x` là tên nhánh và luật là `Read(docs/**)`.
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
- **Ký tự đại diện trỏ vào file quyền** (T-302, `risk/globs.ts`, `classify.ts::globHitsPolicyFile`). Đích ghi, xoá, chuyển có `*`, `?`, `[…]` hay `{a,b}` của bash mà khớp được một file `POLICY_TAMPER` thì chặn cứng như viết đủ tên: `cp x .claude/settings.loc?l.json`, `rm .claude/*`, `Set-Content *claude/settings.local.json …`, `cp x .claude/settings.{local,b}.json`, `echo x > <dữ liệu lõi>/aud?t.jsonl`. So từng thư mục một; `*` khớp cả tên bắt đầu bằng dấu chấm (PowerShell làm vậy), `[…]` tính là một ký tự bất kỳ. Không khớp được thì giữ nhãn cũ: `cp src/*.ts out`, `cp x .claude/setting?.json` trong repo.
  - **Thư mục của file quyền không được viết ra** (`*/*.json`, `k8s/*/network.json`): chỉ chặn khi mẫu với tới một file quyền **đang có** trong workspace hay thư mục home, nên `cp src/*/*.json out` vẫn chạy. Riêng tên `settings.l…` thì luôn chặn (`cp x */settings.local.json`). Việc vắng mặt không nhìn đĩa nên chặn luôn.
  - `.`, `..`, `//` trong đường dẫn được gộp trước khi so: `.claude/./settings.local.json` cũng là file quyền.
  - Dương tính giả chấp nhận: nguồn của `cp` / `mv` cũng tính là đích (như viết đủ tên), và nội dung trông như đường dẫn (`Add-Content .gitignore ".claude/*"`; dùng `echo … >> .gitignore` thì không).
- **Thư mục chat** (T-226, [ADR 0007](../adr/0007-multi-ai-orchestration.md) Decision 2): `<dữ liệu lõi>/chats/<chat-id>/` (`chat.jsonl` giữ cả cuộc chat và cờ taint) là "gốc thứ hai" của chat, **chỉ đọc với AI**. Truyền `chatDir` vào `classify` (`RiskCtx`, `sessions/manager.ts::decideInner`); AI con và reviewer dùng chung `id` nên đọc được thư mục của chat cha.
  - **Đọc thư mục của chính chat này** bằng tool `read`/`glob`/`grep` hoặc lệnh đọc có tên (`Get-Content`, `Get-ChildItem`, `Get-Item`, `Test-Path`, `Select-String`, `findstr`, `rg`, `grep`, `head`, `tail`, `wc`, `cat` = `Get-Content`): không gắn `FS_OUTSIDE_WS`, tự chạy, vẫn hiện bước và ghi audit; ở Ask/Plan cũng được. Đường dẫn phải nằm trong thư mục cả theo chữ **và** theo file system (`fs.realpath`: junction, symlink, tên ngắn 8.3 trỏ ra ngoài thì không tính); dạng `/C:/…` của agy được chấp nhận.
  - **Mọi thứ khác vẫn như ngoài workspace** (`FS_OUTSIDE_WS`, hỏi, không nhớ được): chat khác, `..`, `cd` vào thư mục chat (đường dẫn tương đối của lệnh sau đó tính theo workspace, không phải thư mục vừa `cd`), chạy script nằm trong đó, và lệnh không nằm trong danh sách đọc có tên (`tee`, `sort -o`, `uniq in out`, `find -fprint`… có thể ghi).
  - **Ghi, sửa, xoá, chuyển vào thư mục của bất kỳ chat nào** (kể cả `>`, đích của move và đường dẫn `$env:LOCALAPPDATA\silence\core\chats\…`): `POLICY_TAMPER`, chặn cứng ở Manual / Accept edits / Auto (**Bypass vẫn cho**, như mọi chặn cứng). Hệ quả: `Copy-Item <thư mục chat>\chat.jsonl x` cũng bị chặn vì mọi đường dẫn của lệnh ghi được coi là đích; AI đọc trực tiếp được nên không cần chép.
  - **Dữ liệu lõi** (T-232): phần còn lại của `<dữ liệu lõi>` (`SILENCE_CORE_DATA` hoặc `%LOCALAPPDATA%\silence\core`: nhật ký `sessions/<id>/events.jsonl`, `audit.jsonl`, `verify-approvals.jsonl`, `repo-config-approvals.jsonl`, `remote.json`, `prs.json`, `apps/`, thư mục `agy/` gồm cả `settings.json` giữ cờ `strict`) cũng chặn cứng `POLICY_TAMPER` khi **ghi, sửa, xoá, chuyển vào** (tool ghi file, lệnh ghi đã biết, `>`, đích của move). **Đọc** không đổi: hỏi như ngoài workspace (`FS_OUTSIDE_WS`). Truyền `coreDir` vào `classify` (`RiskCtx`, `decideInner`, và lệnh `verify.yaml` ở `gateVerify`). Khớp theo vị trí thật (cả qua link, như thư mục chat) **và theo tên** trên mọi đường dẫn: `…/silence/core/…` (`$LOCALAPPDATA/silence/core/x` là đường dẫn không xác định nên phải khớp theo tên) và tên biến `SILENCE_CORE_DATA`. Thư mục `agy/` cũng vậy, trừ hai loại file ở mục **File riêng của agy** ngay dưới. agy 1.5.x tự ghi kế hoạch vào `agy/antigravity-cli/brain/` mà không xin quyền nên không qua `classify` (`breaksStrict` chỉ miễn lệnh đọc/ghi nằm trọn trong `brain/`, T-234; phần còn lại của thư mục agy chạy không hỏi thì chặn agy). Dương tính giả chấp nhận: một thư mục `silence/core` trong dự án cũng bị chặn ghi (`node_modules/@silence/core` thì không). Workspace nằm trong thư mục lõi (`SILENCE_CORE_DATA` bao trùm repo) thì luật này tắt, để không chặn mọi lệnh ghi.
  - **File riêng của agy** (T-255, T-262; `backends/agy/ownFiles.ts::isOwnFile`): agy 1.6.0 chạy `strict` nên xin quyền cả với file của chính nó. Hai việc sau chạy không hỏi, chỉ trong phiên agy:
    - **Ghi kế hoạch:** `write_file` / `edit_file` vào một file `.md` nằm ngay trong `agy/antigravity-cli/brain/<mã phiên ACP>/`, tức thư mục của đúng cuộc trò chuyện đó (chat fork dùng chung mã phiên nên dùng chung thư mục).
    - **Đọc mô tả công cụ:** `read_file` đúng file `agy/antigravity-cli/mcp/<máy chủ của chat này>/<công cụ lõi>.json`.
    - **Điều kiện:** mọi đường dẫn trong lời gọi (tham số, `locations`, diff) phải là đúng file đó, viết nguyên văn, trừ dấu gạch chéo trên Windows (có `..` hoặc khác chữ hoa/thường là không tính); tên kế hoạch chỉ gồm chữ, số, dấu cách, `.`, `_`, `-`, không mở đầu bằng dấu chấm hay dấu cách, không phải tên thiết bị Windows (`nul.md`); bên trong thư mục agy không có link, junction, hard link nào dẫn tới file. Không chắc thì xử lý như cũ.
    - **Không được hưởng:** lệnh shell, xoá, chuyển, MCP; `settings.json`, `mcp/`, skill, `.system_generated/`, `scratch/`, cuộc trò chuyện khác (ghi là `POLICY_TAMPER`, đọc thì hỏi, kể cả đọc lại kế hoạch); Claude, Codex và AI con.
    - **Cách làm:** adapter đánh dấu `ToolCall.ownFile`, `classify` cho mã `INTERNAL` nên cũng không hỏi ở Manual và phiên không người trông. Thứ tự quyết định giữ nguyên: Dừng, luật deny và ask, Ask/Plan vẫn xét (Ask/Plan từ chối ghi kế hoạch, cho đọc mô tả). Audit ghi `own_file: true`; ghi kế hoạch vẫn hiện bước; `write_file` kèm diff, `edit_file` thì không (adapter chưa đọc nội dung sửa của agy). Không làm chat tách worktree.
    - **Chấp nhận:** kiểm đường dẫn trước khi agy ghi, nên một tiến trình đang chạy vẫn kịp đổi thư mục thành link giữa hai lúc; tiến trình đó vốn tự ghi được chỗ ấy.
  - **Chưa chặn:** lệnh ghi mà bộ phân loại không nhận ra là ghi (`tee`, `sort -o`, `sed -i`, `node -e`…, `Set-Location <lõi>; Set-Content x`) vẫn chỉ "hỏi" như thư mục chat; ghi vào biến trần (`$d='C:\x'; Set-Content $d y`, không có dấu `/` hay `\`) và biến nằm giữa đường dẫn (`src/$X/…`) vẫn bị coi như nằm trong workspace (T-233).
  - **Đường dẫn bắt đầu bằng biến shell** (T-235): `$USERPROFILE/x`, `${HOME}/x`, `$APPDATA\x`, `$d\x`, `$env:X` coi là **không xác định** (ngoài workspace), như `~` và `$HOME`: ghi/đọc hỏi (`FS_OUTSIDE_WS`), `.claude/settings.json` dưới đó là `POLICY_TAMPER`. Ngoại lệ duy nhất: `$PWD` / `${PWD}` đúng tên (tính là workspace). Xoá đệ quy: biến chỉ thư mục hệ thống (`SYSTEM_PATH_VARS` trong `classify.ts`: `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `WINDIR`, `TEMP`…, mọi `$env:…`) vẫn chặn cứng `FS_DELETE_SYSTEM`; biến lạ (`rm -r $out/dist`) chỉ hỏi (`FS_DELETE` + `FS_OUTSIDE_WS`, không nhớ được) vì có thể là thư mục build. Cũng tính cho tham số `-Path:<đường dẫn>` của PowerShell và `cd $VAR` (hỏi, vì đường dẫn tương đối của lệnh sau đó vẫn tính theo workspace). `${NAME}` được parser giữ nguyên một từ. Dương tính giả chấp nhận: `cd $dir; npm test` giờ hỏi.
  - **Công tắc cmd có giá trị đường dẫn** (T-236): `/log:C:\x`, `/out:C:\x`, `/g:C:\Users\me\.ssh\id_rsa`, `/EXCLUDE:.env`, `/g:$env:X\y` (`/<tên>:<giá trị>`, tên công tắc dài bao nhiêu cũng được) xét phần sau dấu `:` y như đường dẫn trần cùng chỗ: ngoài workspace hỏi (`FS_OUTSIDE_WS`), tên bí mật là `SECRET_READ`, `rd /s /q /out:C:\x` là `FS_DELETE_SYSTEM`. Giá trị không phải đường dẫn (`/w:5`, `/t:Build`, `/g:list.txt`) vẫn là công tắc, bị bỏ qua. Dạng `/C:/x` của agy là đường dẫn, không phải công tắc. Dương tính giả chấp nhận: `findstr /c:"C:\Users" f` (`/c:` là chuỗi tìm, không phải tệp) giờ hỏi. Công tắc trần (`/s`, `/q`, `/c`) và đường dẫn Unix / Git Bash ngắn (`/c`, `/tmp`) trông giống nhau (T-237), nên phân biệt theo chương trình: chương trình chỉ có trên Windows (`robocopy`, `taskkill`, `findstr`, `dotnet`, `cmd`…) coi `/x` là công tắc; chương trình cũng có ở Git Bash hoặc là alias PowerShell (`dir`, `rd`, `del`, `copy`, `move`, `find`, `sort`, `cd`…) chỉ coi đúng các chữ công tắc của nó là công tắc, và không khi dòng có tuỳ chọn kiểu Unix (`find /c -name x`), `cd /d` đứng một mình, hay `move a.txt /y` thiếu đối số; chương trình ngoài hai bảng coi `/x` là đường dẫn (`rm -rf /c` chặn, `cp x /tmp`, `ls /c`, `cd /c` hỏi). Thư mục gốc Unix (`/tmp`, `/usr`, `/etc`…) không bao giờ là công tắc; giá trị sau `=` (`--output=/tmp`) hay sau `-o` / `--output` là đường dẫn; hai đối số đầu của `robocopy` là đường dẫn (Git Bash đổi `/c` thành `C:/`). `/w:5`, `/?` luôn là công tắc. Còn hở: `dir /c`, `find /c "x" f` (chữ trùng ổ đĩa, lệnh chỉ đọc) vẫn là công tắc; `//x` (Git Bash viết công tắc Windows) hỏi như đường dẫn, trừ `cmd //c`.
  - **Dấu `=` trong đường dẫn** (T-238): mỗi đối số cho một danh sách giá trị cần kiểm: cả token (`type C:\x\a=b`, `rm -rf C:\Users\me\x=y`) và phần sau **mỗi** dấu `=` (`/p:OutDir=C:\x`, `--define=OUT=C:\x`, `-Path:C:\x\a=b`), mỗi giá trị đi qua cùng luật đường dẫn như đường dẫn trần: ngoài workspace hỏi, xoá ngoài workspace chặn cứng. Tuỳ chọn có giá trị (`--out=/tmp`) không bị coi cả token là đường dẫn, chỉ phần sau `=`. Dương tính giả chấp nhận: `prefix=src/x` bị xét thêm như đường dẫn tương đối, vẫn trong workspace nên không đổi tầng. **Giá trị ngăn bằng dấu phẩy** (T-242): mỗi giá trị có dấu phẩy còn được xét **từng mảnh** như một đường dẫn riêng (`Get-Content a.txt,C:\x\secret` hỏi `FS_OUTSIDE_WS`, `Get-Content a.txt,.env` là `SECRET_READ`, `Remove-Item -Recurse src,C:\Windows` bị chặn `FS_DELETE_SYSTEM`, `tsc --rootDirs=.,C:\x` hỏi); áp cho mọi chương trình vì bộ tách lệnh không biết đang ở shell nào. Mảnh rỗng và mảnh bắt đầu bằng `%` mà không phải `%BIEN%` bị bỏ (`git log --pretty=format:%h,%an` giữ tầng cũ). **`%` và dấu tách** (T-248, T-244): một giá trị bắt đầu bằng `%` chỉ là đường dẫn khi có dạng `%BIEN%` mà sau đó không phải chữ hay `%` (`%TEMP%\x`, `%USERPROFILE%`); `git log --format=%h,%s` và `%h%n%s` là mẫu định dạng nên tự chạy như `git log` thường. Với `awk`/`gawk`/`mawk`/`nawk`, phần sau `=` chỉ gồm `/` hoặc `\` là dấu tách (`awk -v OFS=/`), không phải ổ gốc; chương trình khác (`tar --directory=/`, `make PREFIX=/`) vẫn bị xét. Bỏ sót chấp nhận: biến dính liền chữ (`%TEMP%x`) không còn bị coi là đường dẫn. Dương tính giả chấp nhận: trong bash `rm -rf build,C:\x` là một tên file lạ nhưng vẫn bị chặn; `--exclude=node_modules,.env` thành `SECRET_READ`.
  - **Cờ ngắn dính đường dẫn** (T-241): `sort -o/tmp/x`, `rg -f/etc/passwd`, `sort -o~/x`, `sort -o$HOME/x`, `sort -o../../x`, `sort -sro/tmp/x` (gom cờ) được xét phần đường dẫn dính sau chữ cờ, y như `sort -o /tmp/x`: ngoài workspace hỏi (`FS_OUTSIDE_WS`), tên bí mật là `SECRET_READ`; `curl -d@.env https://…` bị chặn như `-d @.env` (`SECRET_EXFIL`). Đường dẫn bắt đầu bằng ổ đĩa kèm dấu gạch (`C:\`, `C:/`), `/ \ ~ . $ % @`; `-Xlint:all`, `-ErrorAction:Stop`, `-o` + tên trần (`sort -oout.txt`) không đổi. Cờ nhận mẫu hoặc dấu tách không phải đường dẫn: `sed -e`, `grep -e`, `rg -e`, `awk -F`, `cut -d`, `sort -t` (`sed -es/a/b/`, `cut -d/`, `sort -t/` giữ tầng cũ). Dương tính giả chấp nhận: `gcc -I/usr/include` thêm `FS_OUTSIDE_WS` (đã hỏi sẵn vì `gcc` chưa phân loại, nhưng giờ "Luôn cho phép" không nhớ được), `rg -g.env` (tên đúng của file bí mật) thành `SECRET_READ`. Đã rà các cờ nhận mẫu còn lại (T-243): `grep -E` không nhận giá trị dính; `tar -T`/`-C`/`-X` là đường dẫn thật nên hỏi ngoài workspace là đúng; `rg -g` giữ nguyên để không mất `SECRET_READ` của `rg -g.env` (mẫu có `*` như `.env*` không khớp tên bí mật, dù viết dính hay có dấu cách), chỉ hỏi thừa khi mẫu bắt đầu bằng `/` hoặc `~`; `awk -v OFS=/` không còn bị gắn `FS_OUTSIDE_WS` (T-244, xem luật `=` ở trên); awk chưa phân loại nên vẫn hỏi `UNKNOWN_COMMAND`.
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
  - **Còn hở:** luật quyền chỉ thấy chữ `bun run …`, `python -m …`: deny `Bash(rm:*)` không khớp `bun run rm x` (Risk Engine vẫn hỏi), và luật allow `Bash(bun run:*)`, `Bash(python:*)` đã lưu trước đây vẫn phủ cả `bun run npm install x`, `python -m pip install x`. `deno add`, `deno install`, `deno run https://…`, `deno run npm:…` vẫn là chạy script.
- **Lệnh chỉ đọc có cờ chạy chương trình khác** (T-304) là `DYNAMIC_EXEC`: hỏi, không nhớ được, chế độ Ask từ chối.
  - **`git -c <khoá>=<giá trị>`, `--config-env`** (`risk/gitConfig.ts`): git có hàng chục khoá chạy được chương trình (`core.pager`, `diff.external`, `core.fsmonitor`, `filter.<x>.clean`, `include.path`, `hook.<x>.command`…) và còn thêm, nên danh sách ghi khoá **vô hại** (`color.*`, `user.name`, `core.quotepath`, `log.*`…), khoá khác thì hỏi. Giá trị bật/tắt, số, rỗng hay `cat` không bao giờ hỏi, trừ `protocol.ext.allow` (cho phép remote là một lệnh). Giá trị còn được xét như một dòng lệnh: `git -c core.pager='rm -rf /' log` bị chặn cứng. `--exec-path=<thư mục>` cũng hỏi.
  - **Cờ:** `rg --pre`, `rg --hostname-bin`, `sort --compress-program` (cả dạng rút gọn `--comp`), `find -okdir` (cùng `-exec`, `-execdir`, `-ok`). Bảng ở `default_policy.yaml` (`flags_any`).
  - **Cùng việc đó qua biến** là `UNPARSED`: `GIT_CONFIG_COUNT` / `_KEY_n` / `_VALUE_n`, `GIT_CONFIG_GLOBAL`, `GIT_EXEC_PATH`, `GIT_ALLOW_PROTOCOL`, `RIPGREP_CONFIG_PATH`, cả dạng `+=`; `$env:GIT_PAGER='sh -c x'` của PowerShell giờ xét như `GIT_PAGER='sh -c x'`. Biến `GIT_…` / `GH_…` chỉ tên một chương trình (`GIT_EXTERNAL_DIFF=rm git diff`) cũng hỏi như khoá `-c`; `cat`, `true`, `:` hay rỗng thì không.
  - **Còn hở (tự chạy):** cờ nằm trong biến (`X=--pre=./x.sh; rg $X foo`); cấu hình nằm trong file của workspace (`.git/config`, `git --git-dir=x`, `HOME=x git log`, `XDG_CONFIG_HOME=x`), ngang với chạy một script trong đó; cờ của lệnh build (`go build -toolexec`, `go test -exec`, `make SHELL=…`), vốn đã chạy mã của dự án; `LESS='+!…'`.
- **Backtick trong chuỗi, đọc theo bash** (T-296, `risk/unwrap.ts::backticksAsPosix`, `inTicks`; `classify.ts::isHiddenCommand`). Bộ tách lệnh coi `` `" `` là ngoặc được thoát và `` `n ``, `` `r `` là xuống dòng của PowerShell. Trong bash đó là lệnh con, nên ``echo "`date`"; rm -rf /`` từng giấu phần sau của dòng, và ``echo "`rm -rf src`n"`` từng tự chạy. Giờ mỗi dòng được đọc thêm như bash, chỉ để nâng tầng:
  - **Phần sau của dòng** được xét như lệnh bình thường, cho cả Risk Engine và luật lệnh (deny `Bash(rm:*)` khớp).
  - **Chữ giữa hai backtick** được chính bộ chấm xét như khi gõ thẳng: ``echo "`rm -rf /c`n"`` bị chặn cứng, ``"`npm test`n"`` tự chạy như `npm test`. Luật deny không nhìn vào đây, giống `"$(rm x)"`.
  - **PowerShell không có thêm thẻ:** bash phải chạy được dòng đó, và chữ tìm thấy phải là lệnh policy biết. ``"a`nb`nc"``, ``"say `"hi`" now"``, ``"{`"a`": `"b`"}"``, ``"`nLoaded .env`n"`` giữ nguyên.
  - **Nội dung `<<'EOF'`, `"$(cat <<'EOF' …)"` và backtick đã thoát (`` \` ``)** không phải lệnh: lời commit nhắc tới `` `rm -rf /` `` theo các cách đó chỉ hỏi như `git commit`. Viết thẳng trong ngoặc kép thì bash chạy nó thật, nên bị chặn.
  - Luật có đường dẫn (`Read(./.env)`) chỉ hỏi với cách đọc này, như T-295.
  - **Còn hở (tự chạy):** giữa hai backtick là chương trình hay lệnh con policy không biết (``echo "`terraform destroy`n"``), hoặc biến đặt từ lệnh trước (``"`$X -rf src`n"``). Không phân biệt chắc được với chữ thường của PowerShell.
- **Mẫu "Luôn cho phép"** cho lệnh shell là chương trình + lệnh con (`npm install *`, `subcommand_programs`), giữ **đúng chữ đã gõ** (T-290): `cp a b` lưu `Bash(cp:*)`, `npm.cmd test` lưu `Bash(npm.cmd test:*)`, `git -C sub status` lưu `Bash(git -C sub status:*)`, `bun run npm install x` lưu `Bash(bun run npm install:*)`, `python -m pip install x` lưu `Bash(python -m pip install:*)` (T-303). "Luôn từ chối" dùng cùng mẫu; không có mẫu thì lưu cả dòng, và dòng đó khớp lại dù có khoảng trắng thừa hay xuống dòng. Bộ khớp không quy đổi tên, nên luật lưu trước đây (`Bash(get-childitem:*)`) không phủ thêm lệnh nào.
  - **Không chắc lệnh con** (có tuỳ chọn đứng trước, trừ tuỳ chọn đã biết của `git`; hoặc không có lệnh con) thì lưu đúng một lệnh nguyên văn: `Bash(pnpm --filter x test)`, vì `pnpm --filter x:*` sẽ phủ cả `pnpm --filter x publish`.
  - **Không có nút** khi phần cần lưu có khoảng trắng trong ngoặc, `*`, `$`, `%` hay ký tự đặc biệt khác, và khi luật dựng ra không khớp chính lệnh đang hỏi (`ruleFor` tự kiểm).
  - Luật allow (mới lẫn cũ) coi một từ có khoảng trắng là **một** từ: `git -C "sub status" push` không khớp `Bash(git -C sub status:*)`. Đích của `>` không thuộc luật: như trước, luật `npm run build` phủ cả `npm run build > build.log`; file bị ghi vẫn được chấm (ngoài workspace, bí mật, file quyền).
- Lệnh kiểm chứng của repo (`verify.yaml`) là ngoại lệ: "Luôn cho phép" duyệt đúng một lệnh nguyên văn, không lưu luật quyền.
- Luật được đọc lại mỗi lượt.
- **Chat ở worktree** (T-228.2): `claude-local` đọc ở checkout chính (cùng thư mục con), "Luôn cho phép" / "Luôn từ chối" ghi vào đó, và lời duyệt lệnh `verify.yaml` khoá theo checkout chính (`SessionManager.localDir`). File này bị gitignore nên worktree không có; đọc ở worktree thì luật deny của user mất (nới quyền) và luật mới mất khi gộp/bỏ worktree. `.claude/settings.json` (repo) vẫn đọc ở worktree: đó là bản của nhánh đang làm.

## Thẻ hỏi

`session.event` `permission` mang `risk` (protocol 0.1.20): `level`, `codes`, `segments` (từng đoạn của lệnh ghép), `impact` (`network`, `outside_workspace`, `deletes`, `admin`, `undoable`), `source`, `tainted`, `mode`, `allow_rule` (không có với lệnh đỏ, chặn cứng ở Bypass, mã `never_remember`, `browser_open` / `browser_open_app`, thẻ file của agy và Codex, và khi có `rule`), `deny_rule`, `rule` (T-297, xem dưới), `countdown_s`; ghi/sửa file còn có `preview { path, before, after }` (ngoài `risk`) để thẻ hiện diff thay input thô. Thẻ ghi/sửa file còn có `edit_path` (T-276, cũng ngoài `risk`): file mà thẻ nói tới, tính từ thư mục chat, có cả khi không có `preview` (Codex, agy, notebook, file quá lớn). Có `preview` thì `edit_path` bằng `preview.path`, nên là đường dẫn tuyệt đối khi file ngoài thư mục chat. Không có `edit_path` ở thẻ khác (đọc, lệnh shell, MCP), khi lời gọi không kèm đường dẫn, và khi không có `preview` mà đường dẫn nằm ngoài thư mục chat hoặc là chính thư mục đó. Trả lời bằng `session.permission { decision: allow_once | allow_always | deny | deny_always }`. `*_always` thêm luật vào `.claude/settings.local.json` của workspace (`addClaudeRule`, giữ nguyên các khoá khác; file JSON hỏng thì không ghi, không ghi đè, T-206: `allow_always` vẫn cho chạy lần này, `deny_always` vẫn từ chối lần này; lõi phát `trace` `rule_save_failed` `{ behavior, rule, file, reason: "invalid_json" | "write_failed", code? }` và audit `rule.add_failed`, chỉ gửi mã lý do, không bao giờ trích nội dung file, vì lỗi JSON của Node có trích một đoạn). Với file, `allow_rule` phủ thư mục chứa file (`Edit(src/**)`); file nằm ngay ở gốc dự án thì chỉ đúng file đó (`Edit(./package.json)`, T-211), vì thư mục chứa nó là cả dự án, và không có `allow_rule` khi tên file ở gốc có ký tự glob. Đọc chính gốc dự án, hoặc tìm kiếm ở gốc hay ở mục ngay dưới gốc (`Grep` với `.`, `src`), vẫn lưu `Read(**)`; luật `Edit(**)` / `Read(**)` đã lưu từ trước giữ nguyên hiệu lực. `deny_rule` chỉ ghi đúng file đó (`Read(./.env)`, T-210); không có `deny_rule` cho tìm kiếm (đường dẫn thường là thư mục), cho chính thư mục làm việc, hay tên có ký tự glob (`* ? [ ]`). Trước T-210 luật từ chối file ở gốc là `Read(**)` / `Edit(**)`, chặn cả dự án: gặp thì xoá dòng đó trong `.claude/settings.local.json`. Studio chỉ đưa nút `allow_always` (lời thường, luật ở tooltip); `deny_always` vẫn được lõi nhận nhưng không còn nút. UI dịch mã sang lời giải thích theo ngôn ngữ giao diện; UI chỉ tô đậm những gì lõi gửi (`risk.segments`), không tự đoán chỗ nguy hiểm. Dạng trả lời cũ `{ allow, scope | remember }` vẫn nhận: `scope: "session" | "workspace"` hoặc `remember: true` thành `allow_always` (luật lưu đĩa).

- **Hỏi vì một luật** (T-297): luật ask khớp, hoặc luật có đường dẫn mà lệnh không nói chắc file nào, thì `risk.rule` = `{ text, behavior: "ask" | "deny", source, unsure? }` (`behavior` là chữ trong file luật).
  - **Không có `allow_rule`:** luật này được xét trước mọi luật allow nên lần sau vẫn hỏi; lưu luật allow là vô ích (user chốt 2026-12-24). Client cũ gửi `allow_always` thì lệnh chạy lần này, không lưu gì. Lệnh `verify.yaml` không có `rule`: "Luôn cho phép" ở đó vẫn có tác dụng.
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

## Taint (nội dung từ ngoài)

Chat bị **taint** khi model đã đọc nội dung có thể chứa prompt injection. Từ đó lệnh shell tầng an toàn và `browser_open_app` thêm mã `TAINTED_CONTEXT` (hỏi; mã này thuộc `never_remember` nên không có "Luôn cho phép").

- **Nguồn taint:** kết quả công cụ được adapter báo `untrusted` (Claude: `WebFetch`, `WebSearch`, MCP ngoài lõi; Codex: công cụ MCP, tìm web nếu lọt; agy: công cụ loại `fetch`, `other` và `search_web`), công cụ của lõi tự báo (`delegate`, trình duyệt: mục dưới), và review tự động có nhận xét từ AI đã đọc nội dung ngoài (T-185).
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

Công cụ của lõi (`delegate`, `browser_open` / `browser_open_app` / `browser_snapshot` / `browser_screenshot` / `browser_act` / `browser_close`) mang cùng tên luật ở mọi CLI: `mcp__silence__<tên>` (Claude thấy đúng tên này; Codex nhận qua `dynamicTools`, lõi đặt `raw.tool` như vậy). Luật `mcp__silence__delegate` vì thế không phủ công cụ trình duyệt, còn `mcp__silence` phủ mọi công cụ của lõi.

- **Taint:** công cụ của lõi tự báo kết quả có nội dung từ ngoài (`CoreTool.run` → `untrusted`); lõi đặt taint cho chat, như nhau ở mọi CLI (Claude không còn taint theo tiền tố `mcp__silence__`). `delegate` luôn báo (câu trả lời của AI khác), trừ khi lỗi.
- **Taint giữ cho cả chat** (T-162): nội dung từ ngoài vẫn nằm trong hội thoại CLI giữ, nên sang lượt mới không xoá taint. Lõi ghi một record `taint` (`turn`, `source`) vào `chat.jsonl` lần đầu chat bị taint; chat mở lại sau khi khởi động lại đọc lại từ đó, fork chép theo (fork cắt trước lượt bị taint thì sạch), rewind hội thoại về trước lượt đó thì hết taint, rewind chỉ code thì giữ, tóm tắt lượt vẫn giữ. Đổi CLI giữa chat giữ nguyên. Chat tạo trước T-162 không có record nên mở lại là sạch. Muốn bỏ taint: rewind hoặc fork về trước lượt đã đọc nội dung ngoài.
- **AI con** (`delegate`, review tự động): AI con đọc nội dung ngoài thì taint của chính nó bật (không ghi vào chat cha); vì chạy ở Ask, lệnh shell chỉ đọc sau đó mang thêm `TAINTED_CONTEXT`, không còn là shell chỉ đọc, nên bị từ chối. Câu trả lời của `delegate` vẫn taint chat cha như trên. Review tự động: nếu AI review đã đọc nội dung ngoài và nhận xét của nó được đưa cho AI viết thì chat chính cũng bị taint (nguồn `review`, T-185); review không có nhận xét nào thì không.
- **`browser_open` tới loopback** (`localhost`, `127.0.0.1`, `[::1]`, không user:pass): origin (`http://localhost:5173`) chưa được cho chạy trong chat → `LOCAL_BROWSER_NEW_PORT` (hỏi; để chống nhầm sang server của project khác hay trang quản trị trên máy, không phải chống agent xấu); đã cho chạy → `LOCAL_BROWSER` (tầng 1). Lõi nhớ origin theo chat (`Session.browserOrigins`), giữ khi đổi CLI giữa chat, mất khi đóng chat. Thẻ hỏi `browser_open` **không có "Luôn cho phép"** (`ruleFor` trả null): luật không ghi được cổng nên sẽ mở mọi server trên máy. Luật allow user tự viết (`mcp__silence__browser_open`, `mcp__silence`) vẫn phủ mọi cổng.
- Đường dẫn URL (đã giải mã `%xx`) có đoạn khớp `secret_patterns` (`/.env`, `/.ssh/id_rsa`…) → thêm `SECRET_READ` (hỏi), như đọc file đó trực tiếp. Trang tự `fetch('/.env')` thì lõi không thấy — cùng mức với script trong workspace (`RUN_SCRIPT`), chờ sandbox mạng ([backlog.md](backlog.md)).
- Cổng 9222 (gỡ lỗi Chrome/Edge), 9229 (Node inspector), 2375 (Docker) → `BROWSER_DEBUG_PORT` (đỏ). Ngoài máy → `BROWSER_NOT_LOCAL` (đỏ). Hai mã này là tầng `block` chứ không phải chặn cứng (Bypass vẫn chạy); "tường" tuyệt đối nằm ở bộ chạy trình duyệt (dưới).
- **`browser_open_app`** (T-152.3, app Electron của project; `path` = thư mục app hoặc file main, mặc định thư mục workspace): app chưa cho chạy trong chat → `LOCAL_APP_NEW` (hỏi); đã cho chạy → `LOCAL_APP` (tầng 1: chạy lại sau khi sửa code không hỏi lại). Lõi nhớ app theo chat (`Session.appPaths`, đường dẫn đã chuẩn hoá), như origin. Thẻ hỏi **không có "Luôn cho phép"** (luật không ghi được app nào). Ngoài workspace → thêm `FS_OUTSIDE_WS`. Lượt đã taint → `TAINTED_CONTEXT` (hỏi), như lệnh shell: mở app là chạy mã của project.
- Ask/Plan: không có `browser_*` (xem trên).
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
- Phạm vi theo CLI: cổng phủ đúng các file của Claude ở trên. Codex chưa duyệt chỉ bỏ `AGENTS.md` (`project_doc_max_bytes: 0`). agy chưa có tương đương ([agy-acp.md](../adapters/agy-acp.md)); MCP do repo khai cho agy vẫn hỏi từng lệnh vì `strict`.
- Mỗi lệnh gọi MCP (của repo hay của user) vẫn qua Risk Engine (`MCP_CALL`) và taint chat; ngoại lệ Codex còn lại (máy chủ không ghi đè được) ở mục **CLI gửi yêu cầu duyệt về lõi**.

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

**Rủi ro còn lại, đã chấp nhận:**

- Điểm khôi phục Windows tạo **trước** khi cài giữ quyền cũ: thư mục gốc của `C:\` ở bản cũ vẫn đọc được. `status` liệt kê (`old_snapshots`).
- `C:\ProgramData\Microsoft\Windows\WER\Temp` ghi được qua `\\localhost\C$`: dịch vụ báo lỗi của Windows đặt lại quyền thư mục này mỗi lần chạy nên lệnh cấm không giữ được. Bộ tấn công in nó riêng; chỗ thứ hai ghi được thì trượt.
- Biết trước đường dẫn thì xem được ngày giờ và kích thước file ở chỗ đã khoá (chương trình cần quyền này để khởi động).
- File mà chương trình khác tạo sau khi cài, với danh sách quyền riêng, không dính lệnh cấm. Tự kiểm chỉ thử mẫu ngẫu nhiên.
- USB cắm giữa lúc đang chạy chưa bị khoá; lần `run` kế từ chối tới khi rút ra hoặc cài lại.
- Tên miền tra qua DNS, máy chủ của hãng AI, chia sẻ file trong mạng nhà, cổng từ 49152 trở lên của user: xem thiết kế T-280 → mục 10.
- Lỗ hổng leo quyền của Windows.

Đổi bất cứ gì trong `native/sandbox` thì chạy `cargo test` và bộ tấn công `node native/sandbox/attack/attack.mjs`; job CI `sandbox` cài và gỡ thật ([ci.md](../ci.md)).

## Việc vắng mặt (T-280.3)

User giao một việc rồi đi; Claude làm trong sandbox, lõi tự kiểm, kết quả là **một commit** ở `refs/silence/jobs/<id>`. Mã: `packages/core/src/jobs/`. Không đi qua `SessionManager`: chat chạy git, snapshot, terminal, đọc file trong thư mục của nó bằng tài khoản thật, còn thư mục này thuộc về AI.

**Không ai trả lời thẻ**, nên `decideAway` chỉ có hai câu trả lời, theo hàng của mã rủi ro (`default_policy.yaml`; mỗi mã đúng một hàng, có test; mã lạ thì từ chối):

| Hàng | Gồm | Xử lý |
| --- | --- | --- |
| `hard_block` | xoá hệ thống, phá đĩa, sửa file quyền, gửi bí mật | từ chối |
| `away_deny` | `git push/fetch`, publish, `gh`, MCP, đường dẫn ngoài tường, file bí mật, công cụ trình duyệt | từ chối kèm lý do |
| `away_allow` | còn lại, kể cả lệnh lạ, cài gói, xoá, `--no-verify` | tự chạy, tường giữ |

- Luật deny của user vẫn thắng; luật ask thành từ chối; luật allow không mở thêm gì. Luật đọc một lần từ repo của user.
- Một dòng gộp lệnh bị cấm thì từ chối cả dòng, lý do chỉ ra phần nào chạy lại riêng được (`git commit … && git push` → chạy lại phần commit).
- Câu hỏi cho user và chế độ Plan bị từ chối; AI kết thúc lượt bằng `stuck` kèm câu hỏi, việc tạm dừng chờ trả lời.
- **Phân loại chỉ bằng chữ** (`RiskCtx.away`): không đọc `.git` hay đường dẫn nào trong clone, AI đổi được chúng thành liên kết. Đường dẫn không chắc là ở ngoài (`~/x`, `$TEMP/x`, `/tmp/x`, `/etc/hosts` của Git Bash) thì để tường quyết.

**Tài khoản thật chỉ làm ba loại việc** (`jobs/proc.ts`): mở `silence-sandbox.exe` với biến môi trường tối thiểu, chạy git trên repo của user hoặc kho riêng của lõi, không hook, và gọi `gh` khi user bấm đẩy kết quả lên GitHub. Không đọc, ghi hay chạy gì theo đường dẫn trong `home`, `tmp` của sandbox. Tường hỏng (23526) hay sandbox lỗi (23525): thử lại một lần rồi dừng việc, không có đường chạy ra ngoài.

- **Mã vào:** `git bundle` của commit cuối qua stdin; file chưa commit và file bị bỏ qua ở lại.
- **Mã ra:** bundle đúng một commit qua stdout → kho của lõi (`fsckObjects`, cha phải là commit gốc, không submodule) → repo của user nhận commit cuối bằng một lần fetch, không tag, không hook, không prune. Xem diff chỉ qua `job.diff` (từng file, `git diff-tree --no-ext-diff --no-textconv`): `git diff` thường của Git cho Windows đưa file PDF, DOC cho chương trình khác đọc. Mỗi file một lần gọi, không đoán diff nào của file nào.
- **Lấy về** (`job.branch`): một nhánh mới tại commit kết quả. Không checkout, không hook, không đè nhánh có sẵn, kể cả tên chỉ khác hoa thường (`Main` và `main` là một trên Windows). Đây là lần ghi thứ hai vào repo của user, chỉ khi user bấm.
- **File nên đọc trước** (`jobs/watch.ts`): file tự chạy (hook, CI, script, cấu hình agent), liên kết, gói cài, test, cấu hình kiểm; xét theo đường dẫn, không phân biệt hoa thường. Là gợi ý để đọc, không phải danh sách đầy đủ.
- **Mạng** (`jobs/proxy.ts`): chỉ máy chủ của Claude theo tên đúng từng chữ (so cả tên trong gói TLS đầu, từ chối tên bị giấu), và tải gói từ npm, Electron. Không có đường gửi lên, không ghi gì xuống đĩa.
- **Lệnh kiểm** (`jobs/checks.ts`): từ `~/.silence/projects/<repo>/verify.yaml`, không có thì từ `.silence/verify.yaml` ở **commit gốc**, chạy trong sandbox nên không hỏi duyệt. Không lệnh nào chạy thì kết quả ghi `unchecked`, không phải xanh.
- **Một việc một lúc trên cả máy:** giữ cổng 47616. `stop` và `clean` ở đầu và cuối việc; `clean` cuối chỉ chạy khi file đã ra ngoài. Lấy không ra (tường hỏng, có repo lồng) thì file ở lại sandbox, việc sau thử cứu trước.
- **Chờ, bị cắt, làm tiếp** (T-280.4, T-280.11): hết hạn mức, mất mạng, Claude quá tải hay lõi khởi động lại thì việc làm tiếp trong đúng hội thoại cũ. Lõi chỉ nhớ mã hội thoại (phải là UUID, vì nó từ trong sandbox ra) và đưa cho Claude làm tham số `--resume`; nó không tìm hay đọc file hội thoại. Trước khi làm tiếp luôn `stop` và lấy một bản file ra. Không ai nới quyền: mọi lệnh vẫn qua `decideAway`, luật của user đọc lại từ repo của user.
- **AI hỏi, user trả lời** (T-280.6): `stuck` kèm câu hỏi thì việc tạm dừng như trên; `job.resume` kèm `answer` gửi câu trả lời vào đúng hội thoại và thư mục cũ. Lõi giữ câu trả lời tới khi Claude xong một lượt sau nó, nên khởi động lại hay mất mạng ở giữa không làm mất. Câu trả lời không nới quyền gì: viết "push đi" thì `git push` của AI vẫn bị từ chối. Câu trả lời có chữ giống mật khẩu hay khoá thì lõi không nhận, vì trên đĩa nó chỉ còn bản đã che. AI báo xong mà không đổi file nào thì được nhắc một lần (sau một câu trả lời thì không), vẫn vậy thì việc kết thúc, không giữ sandbox.
- **Việc tạm dừng giữ sandbox:** không tiến trình nào chạy, cổng đã nhả, nhưng nhà (có hội thoại) và clone còn nguyên tới khi user làm tiếp, kết thúc hay bỏ việc. `held.json` cạnh `state.json` (sandbox không đọc ghi được) ghi việc nào của dữ liệu lõi nào đang ở đó, để một Studio thứ hai trên máy không dọn mất. Clone mang mã việc trong `.git`; lấy file ra mà mã khác thì từ chối, nên file của việc này không bao giờ thành kết quả của việc kia.
- **Ngân sách:** 4 giờ AI và kiểm chạy thật (không tính lúc chờ, cộng dồn qua các lần khởi động lại), 8 giờ chờ Claude (hạn mức, mất mạng, quá tải, gộp chung; hết thì tạm dừng). Từ lúc Claude nợ câu trả lời tới lúc nó chịu thua vì mất mạng hay quá tải thì tính vào giờ chờ; vì chỉ biết điều đó ở cuối lượt nên một lượt im lặng, không lệnh nào đang chạy, được quá 4 giờ tối đa 2 giờ. Đĩa 20 GB, đếm bằng `du` chạy **trong** sandbox; tài khoản thật chỉ hỏi ổ đĩa còn trống bao nhiêu, còn dưới 2 GB thì cũng dừng việc.
- **Dọn:** bỏ việc thì `stop`, `clean`, xoá ref và hồ sơ; dọn lỗi thì việc còn trong danh sách và lõi dọn lại ở lần mở sau. Việc đã kết thúc tự bị xoá cùng kết quả sau 14 ngày, trừ việc tạm dừng, việc còn file kẹt, và khi không thấy repo của nó.
- **Đẩy lên GitHub** (`jobs/publish.ts`, T-280.6): chỉ khi user bấm ở Studio, và việc đã kết thúc hẳn. `job.push_check` chỉ xem; `job.push` xem lại từ đầu, khác thứ user đã thấy (`token`) thì không đẩy. Lõi đẩy commit kết quả từ repo của user lên nhánh mới `job/<mã việc>` (không bao giờ là nhánh mặc định, không force, không tag, không chạy hook của dự án), rồi mở PR **nháp** bằng `gh api`. AI không tham gia; PR không có chữ của AI, chỉ có đề bài, tiêu chí và kết quả kiểm.
  - **Commit nào đi:** mọi commit GitHub chưa có, theo lời GitHub lúc đó (`git ls-remote` và API so sánh commit), không theo `refs/remotes/origin`: ghi chép đó cũ từ lần fetch cuối, có thể trỏ tới thứ đã bị gỡ khỏi GitHub, hoặc của repo khác nếu `origin` vừa đổi. Commit của user chưa đẩy thì liệt kê hết trước khi hỏi; quá 200 thì từ chối. PR sẽ hiện thêm commit nào đã có trên GitHub mà chưa ở nhánh đích thì báo số lượng.
  - **Bí mật** (`jobs/leaks.ts`): quét mọi bản của mọi file trong các commit đó, lời commit và chữ của PR; thấy thì không đẩy, nói file và dòng, không nói giá trị, không có nút bỏ qua (lấy kết quả thành nhánh rồi tự đẩy). Chuỗi mà lần quét cũng thấy trong chính file đó ở commit cha (file mới thì trong file mà commit đó xoá, vì có thể chỉ là đổi tên) thì không tính (khoá riêng tư thì so cả khoá). File có tên như `.env`, `*.p12` cũng chặn, kể cả khi chỉ bị sửa; chỉ đổi chỗ mà nội dung y nguyên thì không. Quá 100 MB hay quá 60 giây quét thì từ chối. Đề bài được che như nhật ký trước khi thành lời commit và chữ của PR.
  - **File tự chạy** (`runs`): các file ở `jobs/watch.ts` loại tự chạy và liên kết, cùng `package.json` khi phần `scripts` hay `pnpm` đổi. Kể tên trước khi hỏi, không chặn.
  - **Làm lại được:** nhánh đã lên mà PR hỏng thì lần bấm sau chỉ mở PR; PR đã có thì nhận PR đó. Mỗi bước ghi audit `job.push`.
- Cấu hình Claude của dự án phải đã được duyệt như với chat; đang sửa dở thì không giao được.
- **Điện thoại** (T-280.10) chỉ xem và dừng: `job.list`, `job.get`, `job.diff`, `job.stop` (audit `remote`). Giao việc, trả lời, làm tiếp, tạo nhánh, đẩy lên GitHub, bỏ việc chỉ nhận client trong máy. Thứ gửi đi do `jobs/phone.ts` dựng từ danh sách field được phép, che bí mật cả trong câu lỗi; file tên như `.env` không gửi nội dung. Bộ che này rộng hơn bộ của nhật ký trên đĩa: nhật ký chừa code như `password: getPassword()` ([threat-model.md](../threat-model.md) → **Mật khẩu và khoá có tên trong log**). Mật khẩu không theo mẫu nào vẫn lọt.
- **Thông báo đẩy** (`push/`): đi qua máy chủ của Google hoặc Apple, đã mã hoá, chỉ một trong bốn chữ (xong, cần bạn, lỗi, thử). Địa chỉ gửi do điện thoại đưa nên lõi chỉ nhận máy chủ đẩy của trình duyệt, không theo chuyển hướng. `push.json` trong dữ liệu lõi giữ khoá gửi: ai đọc được thì gửi được thông báo giả tới điện thoại, không đọc được gì.

**Rủi ro còn lại:**

- Lệnh kiểm chạy trong thư mục AI đã làm: sửa trong `node_modules` hay file bị bỏ qua có thể làm kiểm xanh mà commit thiếu. Kết quả liệt kê file bị bỏ qua (trừ `node_modules`).
- Gộp kết quả xong thì code của AI chạy bằng tài khoản thật: xem diff trước, nhất là script, hook, cấu hình test. Repo dùng thư mục hook trong chính nó (`core.hooksPath`) thì hook mới chạy ngay lúc **đổi sang nhánh**, chưa cần gộp.
- Mỗi lần mở lại, Claude đọc cấu hình nó để trong nhà sandbox và trong clone, nơi AI (hay mã AI chạy) sửa được: từ đó hook hay lệnh của chính việc này có thể chạy mà không qua `decideAway`. Tường vẫn giữ; việc sau không thấy gì vì nhà đã dọn.
- Việc trước có thể thay file đăng nhập Claude trong sandbox; hồ sơ việc ghi tài khoản Claude báo về.
- Máy chủ của hãng AI vẫn là đường gửi mã của dự án đang giao.
- Đẩy lên rồi thì GitHub có thể chạy workflow của dự án ngay, với code AI viết và quyền của repo đó, trước khi ai đọc: hộp thoại nói trước điều này.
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
  - **Lệnh không nhận ra là đọc / ghi:** mã và script (`python -c`, `node x.js`, `npm run …`, `node --env-file=.env`), `source .env`, `tar`, `zip`, `openssl`, `patch`, trình soạn thảo, bộ định dạng (`prettier --write`), `git stash` / `reset --hard` / `apply`, `[IO.StreamReader]`, `npx rimraf`. `Test-Path`, `stat`, `wc`, `sha256sum` không cho ra nội dung nên không tính; `ls` thì tính, như công cụ tìm file.
  - **Tìm hay liệt kê cả thư mục cha** (`grep -r x .`, `rg x`, `ls -R`): không tính, như công cụ tìm kiếm.
  - **Chỉ xét chữ trong một lệnh:** `cd` ở lệnh trước (Claude giữ thư mục giữa hai lệnh), liên kết, junction, tên ngắn 8.3.
  - **Luật viết bằng tên riêng của một CLI** (`write_file(src/**)`, `fileChange(…)`) và luật không có đường dẫn (`Edit`, `Read`) chỉ xét công cụ file.
  - Muốn chặn hẳn một chương trình thì thêm luật lệnh (`Bash(tar:*)`).
- **Ghi file quyền, và ghi file nói chung, bằng lệnh mà bộ chấm không thấy đích** (tìm ra khi làm T-302, 2026-12-24). `POLICY_TAMPER` so chữ của từng đối số, nên những lệnh sau vẫn tự chạy ở Auto:
  - **Đích là thư mục, hoặc đã `cd` vào:** `cp e/settings.local.json .claude/`, `cp -r e/.claude .`, `cd .claude; cp b settings.local.json`.
  - **Lệnh mang nhãn chỉ đọc hay git cục bộ mà vẫn ghi file:** `sort -o f`, `uniq a f`, `tree -o f`, `git diff --output=f`, `git mv a f`; `Get-Item a | ForEach-Object Delete` (gọi phương thức). Chúng cũng ghi được trong chế độ Ask.
  - **`git remote add` / `set-url` / `update`** mang nhãn `GIT_READ`: đổi remote hoặc đi mạng mà không hỏi.
  - **Tên viết khác:** `.claude/settings.$x.json`, dấu chấm cuối tên trên Windows, tên ngắn 8.3, liên kết.
  - Hướng làm: `risk/fileUses.ts` đã biết đích thật của phần lớn lệnh này; cho Risk Engine dùng nó.
- **MCP của agy và luật `mcp__…`:** agy gọi mọi MCP ngoài dưới tên `call_mcp_tool <server>/<tool>`, nên deny `mcp__<server>` không khớp; ở Auto những lời gọi này hỏi, ở Bypass thì tự chạy.
- Codex và agy trong sandbox (T-280.5), chat thường trong sandbox, allowlist domain, model phân loại vùng xám: [backlog.md](backlog.md).
- Phần UI và luật `delegate` cho CLI không gửi được yêu cầu duyệt (mục **CLI gửi yêu cầu duyệt về lõi**).
- Codex: MCP của máy chủ không ghi đè được chỉ bị phát hiện sau khi chạy (mục **CLI gửi yêu cầu duyệt về lõi**). Trên macOS/Linux Codex tự chạy lệnh chỉ đọc nên chat đã taint vẫn không hỏi lại những lệnh đó.
- `gh issue view`, `gh pr view`, `gh api` đưa chữ người khác viết vào model mà không taint (mục **Taint**).
