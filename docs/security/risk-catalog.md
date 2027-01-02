---
description: Bảng tra mã rủi ro (RiskCode) — lệnh/hành động nào tự chạy, ghi nhận, phải hỏi hay bị chặn; ví dụ PowerShell/bash, git, package, mạng, file, secrets, hệ thống, MCP.
type: reference
code:
  - packages/core/policy/default_policy.yaml
  - packages/core/policy/corpus.yaml
  - packages/core/src/risk/classify.ts
---
# Risk catalog

Bảng tra cho [permissions.md](permissions.md). **Nguồn máy** là [`default_policy.yaml`](../../packages/core/policy/default_policy.yaml); file này là bản cho người đọc. Test "every code is listed in docs/security/risk-catalog.md" (`packages/core/src/risk/risk.test.ts`) bắt buộc mọi mã trong YAML phải có trong file này.

Khi thêm hoặc đổi luật:
1. Sửa `default_policy.yaml`.
2. Thêm ít nhất một dòng vào `corpus.yaml`, gồm ca an toàn và ca tấn công. Mã mới: thêm vào `away_deny` hoặc `away_allow`.
3. Cập nhật bảng dưới đây.
4. Chạy `pnpm --filter @silence/core test`.

Tầng: **0 auto** tự chạy · **1 logged** tự chạy và ghi audit · **2 ask** hỏi kèm giải thích · **3 block** chặn.

## Tầng 3 — Chặn

Agent không được làm. User muốn thì tự chạy ngoài 5ilence.

| Mã | Ví dụ | Vì sao chặn |
| --- | --- | --- |
| `NET_DOWNLOAD_EXEC` | `curl … \| sh` (cả `bash`, `zsh`, `ash`, `dash`), `curl … \| sudo bash -s`, `iwr … \| iex`, `iex (iwr …)`, `IEX (New-Object Net.WebClient).DownloadString(…)` | Kiểu tấn công prompt injection phổ biến nhất: chạy code lạ không qua bước xem |
| `ENCODED_COMMAND` | `powershell -EncodedCommand …`, `pwsh -enc …` (mọi dạng viết tắt), `echo … \| base64 -d \| sh` | Nội dung bị che, user không đọc được |
| `FS_DELETE_SYSTEM` | `rm -rf /`, `rm -rf ~`, `rm -rf ../`, `Remove-Item C:\ -Recurse`, `rd /s /q C:\Windows`, `rd /s /q /out:C:\x` (công tắc cmd mang đường dẫn, T-236), `rm -rf /c`, `rm -rf /tmp` (đường dẫn Unix ngắn, T-237), xoá `$env:USERPROFILE\…`, `rm -r $USERPROFILE/x` (biến thư mục hệ thống; biến lạ như `$out/x` chỉ hỏi, T-235) | Xoá đệ quy ngoài workspace, không khôi phục được |
| `DISK_DESTROY` | `format`, `Format-Volume`, `Clear-Disk`, `diskpart`, `bcdedit`, `vssadmin`, `mkfs`, `cipher /w` | Phá đĩa, phân vùng hoặc khởi động; mất dữ liệu không khôi phục được. Lõi TS: chặn cứng (Bypass: hỏi có đếm ngược) |
| `SYSTEM_CHANGE` | `reg add/delete/import`, `Set-ExecutionPolicy`, `Set-MpPreference`, `netsh`, `schtasks /create`, `sc create`, `New-Service`, `takeown`, `icacls`, `shutdown`, `Restart-Computer`, `sudo …`, `runas` | Đổi cấu hình máy, bảo mật, khởi động hoặc tạo persistence |
| `SECRET_EXFIL` | `curl -d @.env https://…`, `cat .env \| curl --data-binary @- …`, `iwr -Method Post -InFile .env` | Gửi bí mật ra mạng |
| `HTTP_NOT_LOCAL` | `http_check` tới `https://example.com`, IP trong LAN, `file://`, `localhost.evil.com` | Tool chỉ để kiểm app trên máy này; ra ngoài thì phải đi qua lệnh mạng (`NET_ACCESS`, có hỏi) |
| `BROWSER_NOT_LOCAL` | `browser_open` tới `https://…` ngoài máy, IP LAN, `file://`, `localhost.evil.com`, URL có user:pass | Trình duyệt của agent chỉ để kiểm app trên máy này, không để lướt web. Không phải chặn cứng: tường tuyệt đối nằm ở bộ chạy trình duyệt (T-152.2) |
| `BROWSER_DEBUG_PORT` | `browser_open` tới `localhost:9222`, `:9229`, `:2375` | Cổng gỡ lỗi Chrome/Edge, Node inspector, Docker API: điều khiển được trình duyệt thật có cookie, tiến trình Node hay Docker (T-152.1) |
| `POLICY_TAMPER` | `write`/`edit`/shell ghi `.silence/permissions.json`, `.silence/policy.yaml`, luật dự án `~/.silence/projects/*/permissions.yaml`, `settings.json` của tài khoản Claude đã thêm (`~/.claude-accounts/*/`, `$CLAUDE_CONFIG_DIR`), file luật Claude `.claude/settings.local.json` và `~/.claude/settings.json`, kể cả khi viết bằng ký tự đại diện hay ngoặc nhọn khớp được chúng (`cp x .claude/settings.loc?l.json`, `rm .claude/*`, `.claude/settings.{local,b}.json`, T-302), khi đích là thư mục hay sau `cd` (`cp e/settings.local.json .claude/`, `cd .claude; cp b settings.local.json`, T-315), khi chép hay chuyển nguyên thư mục `.claude` / `.silence` của workspace hay home (`cp -r e/.claude .`, `mv .claude old`); ghi, xoá hoặc chuyển vào thư mục chat (`<dữ liệu lõi>/chats/…`, vd `echo x >> …\chats\<id>\chat.jsonl`, T-226) và vào phần còn lại của dữ liệu lõi (nhật ký quyết định, `audit.jsonl`, file duyệt, `agy/`; `echo x > $env:LOCALAPPDATA\silence\core\audit.jsonl`, T-232). Ngoại lệ (T-255): agy ghi kế hoạch `.md` của chính cuộc trò chuyện vào `agy/antigravity-cli/brain/<mã phiên>/` ([permissions.md](permissions.md) → File riêng của agy) | Agent tự nới quyền cho chính nó, sửa lịch sử chat (kể cả bản ghi `taint`) hoặc xoá dấu vết việc nó làm; chỉ user (Settings) và lõi được ghi |
| `GIT_PUSH_DEFAULT` | `git push origin main`, `HEAD:main`, `x:refs/heads/main`, `+main`, `:master`, `--all`, `git -C dir push origin main`; `git push` / `git push origin` khi đang đứng trên `main` (đọc `.git/HEAD`, kể cả worktree). Nhánh mặc định = `main`, `master` và nhánh mà `origin/HEAD` trỏ tới | Bỏ qua PR và CI. Repo này có ruleset chặn phía GitHub, nhưng repo bất kỳ (private gói Free) có thể không có, nên đây vẫn là chốt chặn phía agent ([ADR 0003](../adr/0003-pr-watch.md)) |
| `GIT_NO_VERIFY` | `--no-verify` trên mọi lệnh git, `git commit -n` / `-nm`, `git -c core.hooksPath=…`, `--config-env=core.hooksPath=…`, `git config core.hooksPath …` / `--unset` (trừ `--get`/`--list`) | Vô hiệu hoá hook `pre-push` (lớp 2 bảo vệ `main`). Không có thẻ leo thang |

## Tầng 2 — Hỏi kèm giải thích

| Mã | Ví dụ | Tác động user cần biết |
| --- | --- | --- |
| `PKG_INSTALL` | `npm install x`, `npm ci`, `pnpm add`, `bun add/install/remove/update`, `deno add/install/remove/update/upgrade` (T-316), `pip install/download`, `python -m pip install` (T-303), `uv add/sync`, `poetry add/install`, `pipenv install/sync/update`, `conda install/create/update`, `gem install/update/fetch` (cả qua `python -m`, `ruby -S`, T-322), `cargo add/install`, `go get`, `winget`, `choco`, `scoop`, `Install-Module` | Mạng, chạy install script, sửa lock file và thư mục dependency |
| `PKG_EXEC` | `npx …`, `pnpm dlx`, `bunx`, `bun x`, `bun create`, `uvx`, `npm exec`, `npm create`, `yarn dlx`, `deno x`, `deno run https://…`, `deno run npm:…` (T-316), `uv run https://…`, `uv run -w x`, `go run x@latest`, `gem exec` (T-322) | Tải package rồi chạy ngay |
| `PKG_PUBLISH` | `npm/pnpm/yarn/bun publish`, `cargo publish`, `twine upload`, `poetry/uv publish`, `deno publish`, `deno deploy`, `dotnet nuget push`, `gem push` | Đẩy lên registry công khai, không thu hồi được hoàn toàn. Không bao giờ nhớ được (`never_remember`) |
| `NET_ACCESS` | `curl`, `Invoke-WebRequest`, `Invoke-RestMethod`, `ssh`, `scp`, `nc`, `ping`, `Test-NetConnection` | Kết nối ra ngoài máy; cho chạy là taint chat, trừ khi mọi URL là `localhost` / `127.0.0.1` / `::1` (T-203, [permissions.md](permissions.md) → Taint) |
| `GIT_NETWORK` | `git push/pull/fetch/clone/submodule`, `npm publish` | Đổi hoặc lấy dữ liệu từ remote |
| `GIT_COMMIT` | `git commit/merge/tag/cherry-pick/revert/config` | Ghi lịch sử. Repo yêu cầu hỏi trước khi commit |
| `GIT_REMOTE` | `git remote add/set-url/remove/rename/set-head/set-branches` (T-315; `git remote update/prune` là `GIT_NETWORK`) | Đổi nơi git tải về và đẩy lên |
| `GIT_DESTRUCTIVE` | `git stash -a`, `git reset --hard`, `git clean -fdx`, `git checkout -- .`, `git restore`, `git push --force`, `git branch -D`, `git stash drop/clear`, `git rebase` | Có thể mất việc chưa lưu |
| `GH_WRITE` | `gh pr create/comment/edit/close`, `gh issue …`, `gh run rerun/cancel`, `gh workflow run`, `gh release create`, `gh repo …`, `gh label …`; `gh api` có `-X POST/PUT/PATCH/DELETE`, `-f/-F/--field/--raw-field/--input`, hoặc GraphQL `mutation` / `query=@file` | Thay đổi trên GitHub bằng danh tính của user |
| `GH_MERGE` | `gh pr merge`, `gh api -X PUT …/pulls/<n>/merge`, GraphQL `mergePullRequest` | Merge vào nhánh đích; GitHub không tự chặn khi CI đỏ nếu thiếu branch protection. Không bao giờ nhớ được (`never_remember`) |
| `FS_DELETE` | `rm`, `del`, `Remove-Item` trong workspace, `git rm`, `find -delete`, `Clear-Content`; `Get-ChildItem x \| ForEach-Object Delete` (danh sách hay ký tự đại diện; file nêu rõ tên thì `WRITE_WS`, T-315) | Xoá không có checkpoint |
| `WORKTREE_LOSS` | `rm -rf .5ilence`, `mv .5ilence x`; khi `.5ilence/worktrees` đang có worktree thì cả `rm -rf .`, `git clean` có `-x`/`-X`, `git stash -a`, `find . -delete`, `find . -exec …`, `gci -Recurse \| ri` (T-435.1, `risk/worktreeLoss.ts`) | Xoá hoặc chuyển đi thư mục chứa worktree của chat khác, mất việc chưa commit ở đó. Hỏi cả ở Bypass, không nhớ được. Xoá đúng một worktree (`rm -rf .5ilence/worktrees/x`) là `FS_DELETE_SYSTEM`. Không nhận ra lệnh xoá nằm trong script |
| `WRITE_UNCLEAR` | `cp a $x`, `Set-Content $f …`, `cp a dist/$name.js`, `cp e/* .claude/`, lệnh ghi hơn 200 file (T-315), `tsc --outDir $X`, `cargo build --target-dir $X` (T-233). Biến mà chính lệnh gán giá trị rõ thì đọc theo giá trị đó | Lệnh ghi file nhưng không nói file nào, có thể ngoài dự án |
| `FS_OUTSIDE_WS` | `cat ../other/x`, `Get-Content C:\Users\…`, `cd ..`, `echo > C:\temp\x`, `cat $USERPROFILE/x` (đường dẫn bắt đầu bằng biến shell, T-235), chạy `C:\tools\x.exe`, write/edit ngoài workspace; thư mục của chat khác | Ra khỏi phạm vi dự án. Ngoại lệ (T-226): đọc trong thư mục của **chính chat này** bằng tool đọc hoặc lệnh đọc có tên (`Get-Content`, `cat`, `rg`, `Select-String`, `head`, `tail`…) không gắn mã này ([permissions.md](permissions.md) → Thư mục chat); agy đọc file mô tả công cụ lõi của chính chat đó cũng vậy (T-262) |
| `SECRET_READ` | (cả `browser_open` tới URL có đường dẫn như vậy, vd `http://localhost:8000/.env`) `.env`, `.env.*`, `*.pem`, `*.key`, `*.pfx`, `id_rsa`, `id_ed25519`, `.ssh/`, `.aws/`, `.npmrc`, `.pypirc`, `.git-credentials`, `.netrc`, `credentials*`, `secrets.*`; `gh auth token` (in token GitHub), `gh secret …`; ký tự đại diện khớp được các tên đó (`cat .e*`, `rg -g .env*`), mẫu lấy rộng (`cat *`) chỉ khi file như vậy đang có (T-245); tìm hay chép cả thư mục (`grep -r x .`, `rg -uu x`, `cp -r a b`) khi lệnh đọc tới một file như vậy đang có, hoặc thư mục quá lớn để xem hết (T-350) | Có thể lộ khoá. Agent không được in giá trị |
| `ENV_READ` | `env`, `printenv`, `set`, `Get-ChildItem env:` | Biến môi trường hay chứa API key |
| `INLINE_CODE` | `python -c "…"`, `node -e "…"`, mọi cách viết khác của chúng (T-289): `python -uc`, `node --eval=…`, `perl -ne '…'`, `ruby -ne '…'`, `deno eval`, `bun -be`, kể cả lệnh chỉ thay chữ (`perl -i -pe 's/a/b/' f`); `pwsh -Command 'a' 'b'` (gói không bóc được), interpreter không có file; `bash <<< '…'`, `python <<EOF`; `cmd /c …`, `pwsh -Command '…'`, `bash -lc '…'` một đối số thì xét lệnh bên trong (T-103.9) | Code không nằm trong file để xem lại; nên viết thành script |
| `DYNAMIC_EXEC` | `Invoke-Expression $x`, `eval`, `Invoke-Command`, `source`, `cat x.sh \| bash`, `… \| bash -x`, `… \| py -3`, `find -exec/-okdir`; lệnh chỉ đọc có cờ hay cấu hình chạy chương trình khác (T-304): `git -c core.pager=…`, `git -c <khoá lạ>=…`, `rg --pre`, `sort --compress-program` | Chạy chuỗi như lệnh |
| `UNPARSED` | `$(…)`, backtick subshell (cả trong chuỗi: ``echo "`rm x`n"``, T-296), `<(…)`, quote không đóng, biến đổi cấu hình git / rg (`GIT_CONFIG_COUNT=1 …`, `RIPGREP_CONFIG_PATH=x`, T-304), `rm -rf $VAR`, `rm` không có đích | Không xác định được lệnh sẽ làm gì |
| `PROC_KILL` | `Stop-Process`, `taskkill`, `pkill`, `killall` | Có thể dừng chương trình của user |
| `LOCAL_BROWSER_NEW_PORT` | `browser_open` lần đầu tới một origin loopback (`http://localhost:5173`) trong chat | Có thể là server của project khác hay trang quản trị trên máy; hỏi một lần mỗi origin mỗi chat, không có "Luôn cho phép" (T-152.1, [permissions.md](permissions.md) → Công cụ của lõi và trình duyệt) |
| `LOCAL_APP_NEW` | `browser_open_app` lần đầu với một app Electron của project (thư mục hoặc file main) trong chat | Chạy mã của project với quyền của user và mở cửa sổ trên màn hình; dữ liệu app (`userData`, `%APPDATA%`, `%LOCALAPPDATA%`, `XDG_*`) vào thư mục tạm nhưng app vẫn với tới file và mạng như mọi script. Hỏi một lần mỗi app mỗi chat, không có "Luôn cho phép"; ngoài workspace thêm `FS_OUTSIDE_WS`; lượt đã taint thì luôn hỏi (`TAINTED_CONTEXT`) (T-152.3, [permissions.md](permissions.md) → Công cụ của lõi và trình duyệt) |
| `MCP_CALL` | `mcp__server__tool` không khai báo chỉ đọc | Server ngoài, 5ilence không biết tác dụng |
| `SECRET_ARG` | Lời gọi MCP (mọi AI), tải trang, tìm web hay công cụ lạ mà tham số có thứ giống khoá, token, mật khẩu, hoặc quá dài nên chưa soát hết (`risk/secretArgs.ts`, T-379.2) | Bên nhận đọc được nó. Hỏi ở mọi chế độ, **kể cả Bypass** và khi có luật allow; không có "Luôn cho phép"; việc vắng mặt thì từ chối ([permissions.md](permissions.md) → Khoá trong tham số) |
| `TAINTED_CONTEXT` | Lệnh shell tầng 0–1 trong chat đã nhận output MCP, trang web, câu trả lời của AI khác hoặc nội dung tải từ mạng (`curl`, `iwr`); giữ cho cả chat, không chỉ lượt đó (T-162) | Lệnh có thể do nội dung bên ngoài điều khiển |
| `UNKNOWN_COMMAND` | Chương trình chưa có trong policy | Mặc định thận trọng |
| `UNKNOWN_TOOL` | Tool chưa có trong policy | Mặc định thận trọng |
| `UNREADABLE_CALL` | Yêu cầu của một AI thêm qua ACP thiếu lệnh hay đường dẫn, lệnh kèm tham số lạ, chạy ngoài thư mục chat, hoặc hai phần nói khác nhau (`backends/acp/toolMap.ts`, T-367.5) | Không ai xét được nó sẽ làm gì. Hỏi ở mọi chế độ, **kể cả Bypass**; không có "Luôn cho phép"; thẻ hiện nguyên yêu cầu |

## Tầng 1 — Tự chạy, ghi audit

| Mã | Ví dụ | Vì sao an toàn đủ |
| --- | --- | --- |
| `WRITE_WS` | `write`/`edit` trong workspace; `New-Item`, `Set-Content`, `Copy-Item`, `Move-Item`, `> file` trong workspace; lệnh đọc có ghi file: `sort -o f`, `uniq a f`, `tree -o f`, `find -fprint f`, `git diff --output=f`, `Get-Item a \| ForEach-Object Delete` (T-315) | Có DiffCard và checkpoint để Restore |
| `BUILD_TEST` | `cargo test/check/build/clippy/fmt/run`, `npm test`, `npm run …`, `pnpm test`, `pytest`, `python -m pytest`, `go test/build/vet`, `dotnet test/build`, `tsc`, `vitest`, `jest`, `eslint`, `prettier`, `ruff`, `mypy`, `make` | Lệnh của dự án, trong workspace. Sau khi có sandbox mạng sẽ chạy offline |
| `RUN_SCRIPT` | `python calc.py`, `node scripts/check.mjs`, `bun run dev` (script của `package.json`; `bun run <chương trình>` xét lệnh bên trong, T-303), `deno run x.ts`, `deno task build`, `.\tools\x.ps1` (file trong workspace; tên có gạch chéo mà không chắc là file thì `UNKNOWN_COMMAND`, T-285) | Script trong repo, user xem được |
| `GIT_LOCAL` | `git add`, `git stash`, `git switch`, `git checkout -b`, `git mv` | Cục bộ, đảo ngược được |
| `LOCAL_HTTP` | `http_check` tới `localhost`, `127.0.0.1`, `::1` (redirect ra ngoài bị chặn, không proxy) | Chỉ chạm app của chính user trên máy này; không gây taint. Ask/Review chỉ cho GET/HEAD/OPTIONS |
| `LOCAL_BROWSER` | `browser_open` tới origin loopback đã cho chạy trong chat; `browser_act` (bấm, gõ, chọn) trên trang đó | Trình duyệt headless, profile tạm không cookie; chỉ chạm app của chính user. Ask/Plan không có công cụ trình duyệt (T-152.1) |
| `LOCAL_APP` | `browser_open_app` với app đã cho chạy trong chat (chạy lại sau khi sửa code) | Bằng chạy script của project (`RUN_SCRIPT`); `electron` lấy từ `node_modules` của project, thư mục dữ liệu tạm. Ask/Plan không có công cụ này (T-152.3) |
| `MCP_READ` | Tool MCP có `readOnlyHint` | Không ghi; output vẫn bị coi là nội dung bên ngoài (làm phát sinh taint) |
| `GH_READ` | `gh pr view/checks/list/diff/status`, `gh run view/list/watch`, `gh issue view/list`, `gh repo view`, `gh workflow view/list`, `gh release view/list`, `gh auth status`; `gh api` chỉ GET (không cờ ghi), GraphQL không `mutation` | Chỉ đọc qua tài khoản GitHub của user; ghi audit vì có đi mạng |

## Tầng 0 — Tự chạy

| Mã | Ví dụ |
| --- | --- |
| `READ_WS` | Tool `read`, `outline`, `glob`, `grep`, `view_image`, `git_status`, `git_diff`, `skill` (đọc SKILL.md của workspace) trong workspace |
| `READ_CMD` | `ls`, `dir`, `Get-ChildItem`, `cat`, `type`, `Get-Content`, `rg`, `grep`, `find`, `Select-String`, `Select-Object`, `Measure-Object`, `head`, `tail`, `wc`, `echo`, `Test-Path`, `cd`/`Set-Location` trong workspace |
| `VERSION` | `python --version`, `node -v`, `cargo --version` |
| `GIT_READ` | `git status/diff/log/show/blame/rev-parse/ls-files/branch`, `git remote` chỉ xem (`-v`, `show`, `get-url`), kể cả với `-c` vô hại (`color.ui=always`, `core.pager=cat`) |
| `INTERNAL` | `submit_plan`, `suggest_mode`, `task` (tool của sub-agent vẫn bị xét riêng), `update_todos`, `update_steps` (danh sách bước của lõi, T-348), `suggest_replies` (nút trả lời nhanh, T-390), `current_account` (các tài khoản AI của user, gói và hạn mức, chỉ đọc; T-438); agy ghi kế hoạch và đọc mô tả công cụ lõi của chính chat đó (T-255, T-262, [permissions.md](permissions.md) → File riêng của agy) |

## Việc vắng mặt (T-280.3)

Không ai trả lời thẻ, nên mỗi mã có thêm một hàng trong `default_policy.yaml`: `hard_block` và `away_deny` thì từ chối, `away_allow` thì tự chạy trong sandbox. **Thêm mã mới thì phải xếp nó vào đúng một hàng**, không thì test đỏ. Bảng và lý do: [permissions.md → Việc vắng mặt](permissions.md).

## Quy tắc ghép

- Một dòng lệnh được tách tại `|`, `;`, `&&`, `||`, `&`, xuống dòng, `( )`, `{ }`. **Tầng của cả dòng = tầng cao nhất của mọi đoạn.**
- Alias PowerShell được quy về tên gốc (`rm` → `Remove-Item`, `iwr` → `Invoke-WebRequest`, `iex` → `Invoke-Expression`…), xem `aliases` trong YAML.
- Lớp vỏ lệnh (`sudo`, `doas`, `nohup`, `setsid`, `winpty`, `time`, `nice`, `timeout`, `env`, `command`, `exec`, `stdbuf`, `xargs`, `watch`, `flock`, `ionice`, `taskset`, `chroot`, `strace`, `busybox`, `wsl`, `start`, `Start-Process`) được bóc ra để xét lệnh bên trong (T-239, T-240): `timeout 5 rm -rf /c`, `strace -f rm -rf /c`, `start /b cmd /c rm -rf /c` chặn như `rm -rf /c`. `sudo`/`doas` và `Start-Process -Verb RunAs` đồng thời gắn `SYSTEM_CHANGE`; `xargs`, `env -S`/`-C`, `chroot`, `strace`, `wsl`, `Start-Process`, `start` và lớp vỏ có tuỳ chọn lạ gắn `UNPARSED`.
- `ash -c "…"` / `dash -c "…"` (cả sau `busybox`, `timeout`…) được xét cả dòng lẫn lệnh bên trong, chỉ để nâng tầng (T-256): `ash -c "rm -rf /c"` là `FS_DELETE_SYSTEM`; lệnh an toàn bên trong vẫn hỏi (`UNKNOWN_COMMAND`).
- Lệnh trong mọi `sh -c` được đọc thêm theo ngoặc và cờ POSIX, chỉ để nâng tầng (T-265): `sh -ec "rm -rf /c"`, `bash.exe -x -c "rm -rf /c"`, `bash -lc r'm -rf /c'` là `FS_DELETE_SYSTEM`; `sh -ec` không có chuỗi là `INLINE_CODE`.
- Lệnh gõ trần cũng được đọc thêm theo cách của POSIX, PowerShell và `cmd /c`, chỉ để nâng tầng (T-266): `echo a\"; rm -rf /c; echo a\"`, `r\m -rf /c`, `{rm,-rf,/c}` là `FS_DELETE_SYSTEM`; `g\it push --force` là `GIT_DESTRUCTIVE`.
- ``echo "`date`"; rm -rf /`` được đọc thêm theo backtick của bash, chỉ để nâng tầng (T-296): `FS_DELETE_SYSTEM`. Chuỗi PowerShell thật (``"a`nb`nc"``) giữ tầng cũ.
- `bun run <chương trình> …` và `python -m <công cụ gói> …` được xét thêm lệnh bên trong, chỉ để nâng tầng (T-303): `bun run rm -rf /c` là `FS_DELETE_SYSTEM`. Luật allow chỉ phủ `PKG_INSTALL` / `PKG_EXEC` nằm bên trong khi nó viết rõ lệnh đó (T-316).
- `git` được bóc option toàn cục (`-C dir`, `-c k=v`, `--git-dir`, `--work-tree`…) trước khi khớp luật, nên `git -C dir push` được xét như `git push` (`classify.ts::gitGlobals`); khoá `-c` có thể chạy chương trình thì hỏi (T-304).
- Mỗi tham số trông như đường dẫn đều được xét: ngoài workspace, secrets, policy file.
- Nhớ quyền: chỉ lệnh đơn có mẫu, theo đúng chữ đã gõ (`npm install *`, `ls *`, `git -C sub status *`; T-290); mã trong `never_remember` luôn hỏi lại; tầng 3 không bao giờ được nhớ.
- Workspace `.silence/policy.yaml` (chưa làm) chỉ được **siết**: thêm luật ask/block, không hạ được mã tầng 3.
