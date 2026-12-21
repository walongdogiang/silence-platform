# Việc cần làm

Nguồn sự thật duy nhất cho việc sắp làm. Mỗi việc một dòng; việc cần hơn ~5 dòng mô tả (và mọi việc ở Now) có file riêng trong `tasks/`.
Quy trình: skill `todo` (`.claude/skills/todo/SKILL.md`). Việc đã xong: [`DONE.md`](DONE.md).
Số `x.y` trong tên việc là mốc trong [lộ trình chuyển sang harness](../docs/adapters/migration.md) — nội dung chi tiết của mốc nằm ở đó.

```
/todo            xem bảng + việc tiếp theo
/todo add …      thêm việc (AI đề xuất chỗ đặt)
/todo done       đóng việc đang làm (kiểm tiêu chí trước)
/todo log        ghi nhật ký trước khi đóng chat
/todo resume T-xxx   làm tiếp ở chat này việc đang dở ở chat khác
/todo release    trả việc chat này đang giữ
/todo doctor     kiểm mục lục, file task, sổ giữ việc có khớp không
```

Mỗi chat làm một việc; Now không giới hạn số việc. Việc nào đang ở chat nào: `node scripts/todo-claims.mjs list`.

Mã tiếp theo: T-247

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->


















## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->



## Later

- T-246 Biểu thức PowerShell chỉ-đọc dạng `(Get-Content f | Measure-Object -Line).Lines` bị coi là lệnh chưa phân loại: đoạn `.Lines` sau dấu `)` được xét như chương trình lạ (thẻ xin quyền tô đúng đoạn đó), nên hỏi quyền và, vì không thuộc nhóm chỉ-đọc, còn làm chat Worktree: auto tách worktree dù AI chưa sửa gì (`split.ts::splitTrigger`); `Get-Content` và `Measure-Object` riêng lẻ đã là `READ_CMD`. Cần dạy bộ phân loại truy cập thuộc tính sau `)` (hoặc tách `(…)` như lệnh con), thêm ca an toàn và ca tấn công vào `corpus.yaml`. Phát sinh T-229 (chạy live 2026-12-21) · model: opus, build sonnet
- T-245 `.env*` (có dấu `*`) không khớp `secret_patterns` (chỉ `.env`, `.env.*`) nên glob như `rg -g.env*` hay `rg -g .env*` không báo `SECRET_READ`: quyết định sản phẩm có coi mẫu glob chứa tên bí mật là bí mật không. Phát sinh T-243 · model: opus
- T-244 `awk -v OFS=/` hỏi thừa vì luật tách `=` của T-238 coi `/` đơn lẻ là đường dẫn gốc; awk chưa được phân loại nên đằng nào cũng hỏi, chỉ đổi được việc "Luôn cho phép" có nhớ hay không: bỏ qua giá trị chỉ gồm dấu tách. Phát sinh T-243 · model: sonnet
- T-240 Lớp vỏ lệnh ngoài bảng của `risk/wrappers.ts` vẫn là chương trình lạ nên chỉ hỏi, không chặn: `watch`, `flock`, `ionice`, `taskset`, `chroot`, `strace`, `busybox`, `wsl`, `start /b`, PowerShell `Start-Process`; chọn danh sách vỏ và cách bỏ qua đối số của từng cái. Phát sinh T-239 · model: opus, build sonnet
- T-242 Giá trị ngăn bằng dấu phẩy (`--mount type=bind,source=C:\x,target=/y`) chỉ được xét phần sau dấu `=` đầu của từng mảnh, không tách theo dấu phẩy nên `source=C:\x` có thể lọt: xét thêm từng mảnh sau dấu phẩy. Phát sinh T-238 · model: sonnet
- T-234 Thu hẹp `toolMap.ts::breaksStrict` về `<agy>/antigravity-cli/brain/`: hiện mọi đường dẫn trong thư mục agy được bỏ qua, nên agy tự sửa MCP, skill, `settings.json` trong thư mục của nó mà không hỏi; cần chạy agy thật (`agy.live.test.ts`) để xác nhận agy không xin quyền cho `brain/`. Phát sinh T-232 · model: opus, build sonnet
- T-233 Biến shell trần hoặc nằm giữa đường dẫn (`$d='C:\x'; Set-Content $d y`, `src/$X/…`) vẫn bị coi như nằm trong workspace nên ghi ra ngoài không bị hỏi (T-235 đã xử lý đường dẫn bắt đầu bằng `$` có dấu `/` hay `\`); cần quyết định sản phẩm: chỉ hỏi khi ghi/xoá hay cả khi đọc (thêm thẻ hỏi). Phát sinh T-226, thu hẹp sau T-235 · model: opus, build sonnet · [chi tiết](tasks/T-233-shell-var-paths.md)
- T-227 Nhiều tài khoản Claude / Codex / agy, bấm để đổi giữa chat: kho tài khoản của Studio + hoán đổi chỗ đăng nhập của CLI (lưu ngược, chỉ khi rảnh), 3 tab riêng, nút trên dải hết quota; agy bước cuối; user chạy phép thử tay trước · model: opus, build sonnet · [chi tiết](tasks/T-227-multi-account.md)
- T-219 Nút "Open in VS Code" trên thẻ xin quyền ghi/sửa file, trước khi quyết, để user chọn tự sửa thay vì cho agent; tái dùng `VsCodeButton` như `BlockedFileCard` (phát sinh T-218, phương án c) · model: opus

- T-215 [kit] Thẻ việc, cổng duyệt và file task ghi cả effort (low/medium/high/xhigh) cạnh model cho design và build (field `effort:` / `effort-build:`); user nhờ ở T-214 · model: sonnet
- T-211 "Luôn cho phép" trên file ở gốc dự án (vd `package.json`) lưu `Edit(**)`/`Read(**)`, tức cho cả dự án; nên chỉ cho đúng file đó như "Luôn từ chối" ở T-210. Quyết định sản phẩm: an toàn hơn nhưng hiện thẻ hỏi nhiều hơn. Phát sinh T-210 · model: opus
- T-208 `gh issue view`, `gh pr view`, `gh api` đưa chữ người lạ viết (issue, PR, bình luận) vào model mà không taint chat (tầng `logged`, tự chạy). Cần quyết định sản phẩm: taint hết thì gần như mọi chat có PR bị hỏi lại; cân nhắc chỉ taint issue/bình luận của người ngoài repo. Phát sinh T-203 · model: opus
- T-206 "Luôn cho phép" khi `settings.local.json` hỏng: lệnh bị từ chối luôn; nên chạy một lần và báo lỗi file (từ T-105)
- T-207 Dọn chữ cũ còn nhắc Engine Rust: comment `taint_codes` trong policy, `risk-catalog`, `threat-model`, `backlog`, `composer.md`, `App.tsx`, protocol index (từ T-105) · model: sonnet
<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->
- T-016 [điện thoại, tạm ngưng] 4.3 Thông báo đẩy, duyệt lệnh rủi ro từ xa; thông báo phát từ lõi (cổng quyền chung) cho mọi CLI, không dựa vào hook riêng của Claude; thẻ quyền đóng ở mọi client như `question_resolved` (T-015)
- T-017 [điện thoại, tạm ngưng] 4.4 Hướng dẫn `tailscale serve`: bật HTTPS ở trang quản trị Tailscale, `tailscale serve --bg 47615`, điền địa chỉ ở Settings → Phone (các bước đã chạy thật 2026-12-12)
- T-191 [điện thoại, tạm ngưng] Màn chat điện thoại hiện AI · model · effort lượt kế (chỉ xem, lõi trả giá trị `session.turn_defaults`); danh sách chat: thu gọn mục "Not open in Studio", thêm giờ cập nhật, nút Refresh lên đầu (từ chạy thử trên iPhone 2026-12-12)
- T-190 [kit] `worktree-clean.mjs` xoá luôn worktree vừa tạo bằng `todo-claims.mjs worktree` khi chưa chạy `claim` bên trong (sạch, không commit, chưa ai giữ): coi worktree do chính phiên gọi tạo là đang giữ, hoặc `worktree` tự ghi chủ (gặp ở T-189, 2026-12-12)
- T-188 [điện thoại, tạm ngưng] Đọc file từ điện thoại (`fs.*` từ xa, T-014 khoá): mở lại chỉ khi `workspace` bằng `cwd` của chat đang chạy và đường dẫn không khớp `isSecret`; làm khi app điện thoại có màn hình cần xem file (tách từ T-015, 2026-12-12)
- T-181 Side chat hỏi nhanh: hỏi về chat đang chạy ở khung bên cạnh, chỉ đọc, không ghi vào chat chính, không ngắt lượt đang chạy; tuỳ chọn "trả lời ngắn, lời thường" (ý tưởng ShanFlow, 2026-12-09)
- T-179 Xem và dừng AI con của `delegate`: chat con hiện thu gọn dưới chat cha ở thanh bên (xong thì tự ẩn), mở ra xem diễn biến, nút dừng riêng; làm trước hoặc cùng T-136; thẻ duyệt trước khi giao chỉ dùng khi AI con được sửa code, review chỉ đọc vẫn tự chạy. Lên Next khi ghi được 2–3 lần muốn xem/dừng AI review (ý tưởng ShanFlow, 2026-12-09)
- T-175 Tab Browser cho user xem trang agent đang lái và giành lái, chọn một phần tử trên trang để chỉ cho agent ("sửa nút này"); giữ tường chỉ localhost của T-152 (ý tưởng từ ShanFlow, 2026-12-09) · blocked-by: T-152
- T-170 Lên pnpm 11/12 (repo ghim 10.28.2 ở `packageManager`): đổi `onlyBuiltDependencies` trong `pnpm-workspace.yaml` sang `allowBuilds`, kiểm lại cài sạch, Electron, terminal (node-pty), e2e và CI; không gấp, pnpm 10 vẫn chạy (sau T-169, 2026-12-09)
- T-164 Walkthrough có bằng chứng: cuối mỗi việc agent nộp bản tóm tắt (đã đổi gì, đã kiểm gì) kèm bằng chứng (kết quả test, ảnh chụp / bản ghi trình duyệt từ T-152), hiện như banner Duyệt plan, user bình luận lên đó để agent sửa tiếp; học từ Artifacts của Antigravity (phản biện 2026-12-09) · blocked-by: T-152
- T-160 [kit] Pha design của skill `todo`: quyết định kiến trúc / bảo mật / khó hoàn tác thì tự chạy phản biện độc lập (subagent chỉ nhận bài toán + dữ kiện, phần "Phản biện độc lập" của `/phan-bien`) trước cổng duyệt, thay vì chờ user bảo "rà lại" nhiều lần (T-152: 3 lần tự rà vẫn sót 2 lỗ, phản biện độc lập tìm ra)

- T-127 Hội đồng AI 2 vòng cho quyết định thiết kế: ý kiến độc lập + phê bình chéo ẩn danh, bất đồng lên user; khi làm, thêm dòng tiến độ nhóm AI "3 done · 1 running · 1 queued" (ý tưởng ShanFlow) · [chi tiết](tasks/T-127-ai-council.md) · blocked-by: T-103.8
- T-089 Luồng giao code của chat: worktree riêng ngay khi mở chat (mang file sửa dở sang, cài thư viện khi cần, tự dọn worktree rỗng) → nút Push + mở PR (repo không có remote thì gộp ở máy) → theo dõi CI → merge → dọn worktree; lõi quản lý cho mọi CLI (ADR 0007); size L, tách việc con khi bắt đầu · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-087 Lưu file từ khung xem code (giờ chỉ đọc); cần quyết định sản phẩm: lưu thẳng hay qua diff + audit (phát sinh T-084)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-157 Hook git `post-merge` trong `.githooks/`: sau `git pull`, nếu `package.json`, `pnpm-lock.yaml` hoặc `pnpm-workspace.yaml` đổi thì tự chạy `pnpm install` (báo một dòng; Studio đang mở làm cài lỗi thì báo đóng Studio rồi chạy lại). Thư mục chính hay quên cài thư viện mới (vd Playwright sau T-151). Đụng `.githooks/` (nhóm hỏi user: user đã đồng ý thêm vào Later 2026-12-08); cân nhắc thêm `post-rewrite` cho `pull --rebase`
- T-158 [kit] Skill dự án "chạy/kiểm Studio" (Playwright, `docs/testing-e2e.md`) để skill `run` có sẵn của Claude Code chọn Playwright thay vì tự mở app hay điều khiển máy; thêm hook chặn computer use với Studio chỉ khi Claude vẫn dùng sai chỗ từ lần thứ hai (phát sinh T-154)
- T-135 [kit] Mẫu thẻ việc (`.claude/skills/todo/cards.md`, thẻ Việc tiếp theo và đề xuất) thêm mục **Cách giải quyết** (làm thế nào, mỗi bước một câu đời thường) và viết giọng nghiệp vụ như nhân viên báo cáo sếp, kỹ thuật chỉ nhắc sơ; gần T-077 (luật viết câu trả lời). User góp ý 2026-12-06 trên thẻ T-103.6
- T-128 [kit] Skill `todo` gọi "Hội đồng AI" (T-127) ở cổng thiết kế khi có ≥ 2 phương án (làm sau khi hết khoá kit; phát sinh T-103.8)
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md)
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-108 [kit] Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận"
- T-122 Báo cho AI cha ở lượt kế rằng việc nó giao (`dispatch`) đã chết khi lõi khởi động lại ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md) Decision 5; T-103.12 chỉ ghi `dispatch_end {ok: false}`), làm cùng delta lượt sau của T-103.5 · blocked-by: T-103.5
- T-194 Gắn tay PR tạo ngoài chat vào chat (vd mục "Gắn PR…" trong menu ⋯ của dòng chat, dán link PR): huy hiệu T-101 hiện chỉ bắt PR do chính chat chạy `gh pr create`; dùng lại sổ PR của lõi (`packages/core/src/github/prs.ts`, `PrWatch.link`). Phát sinh T-101, user chọn 2026-12-12
- T-198 Thẻ gộp báo trước khi chat khác dùng chung worktree: hộp xác nhận Discard đang hỏi như sẽ xoá rồi mới từ chối; cần `worktree.status` trả thêm các chat dùng chung (từ T-196, 2026-12-12)
- T-230 Test e2e `approval-expired` chập chờn khi máy tải nặng: dòng "Approval expired" có lúc không hiện; nghi đua `permission_expired` → `done` ở `App.tsx` (từ T-228.4) · model: opus
- T-231 Thanh lịch sử ghi "Running" sau khi lượt đã xong, thấy cả ở chat không tách; xác định nhãn hay lỗi (từ T-228.4) · model: sonnet

## Ideas

<!-- Chưa chắc có làm. Gồm cả Icebox (gọt 2026-12-04): việc cho sau khi Studio dùng được hằng ngày, và kit trùng với việc 5ilence tự làm (điều phối chat, worktree) nên ưu tiên làm trong sản phẩm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-186 Taint dễ chịu hơn: chỉ taint chat cha khi AI con của `delegate` thật sự đã đọc nội dung ngoài (giờ câu trả lời `delegate` luôn taint nên chat nhờ review một lần thì mọi lệnh shell sau đều hỏi), và cho user thấy/bỏ trạng thái này (giờ chỉ rewind/fork); sửa `docs/security/` cần user đồng ý; mở lại khi thấy phiền thật (phát sinh T-162)
- T-136 Giao AI khác viết code (đợt 2 ADR 0007: `delegate` quyền `edit`/`shell`, khoá ghi, cổng kiểm); mở lại khi quota master hết thường xuyên, cần sửa song song theo worktree, hoặc việc dài làm đầy ngữ cảnh master; khi làm, xét cây chat cha–con ở lịch sử, gập lại thì hiện trạng thái nặng nhất (lỗi > chờ > chạy) (ý tưởng ShanFlow) · [thiết kế sẵn](tasks/archive/T-103-multi-ai/T-103.6-delegate-edit.md)
- T-009 3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../docs/adr/0003-pr-watch.md), [spec](../docs/pr-watch.md)); việc sửa giao được cho CLI bất kỳ qua `delegate` ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native
- T-010 3.2 Việc theo lịch/sự kiện, chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù
- T-011 3.3 Container cho job không người trông
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004
- T-023 [kit] Chống các chat đụng nhau (phần 2): nhật ký sửa file, hỏi khi sửa trùng file · [chi tiết](tasks/T-023-file-activity-warn.md)
- T-024 [kit] Lời báo hook chủ worktree: chat chủ đang làm T-xxx nào + tên chat dễ nhận ra · [chi tiết](tasks/T-024-owner-msg-context.md)
- T-025 [kit] Phiên con dùng đúng mã phiên của chính nó · [chi tiết](tasks/T-025-side-session-id.md)
- T-026 [kit] Sổ chủ worktree tự bỏ mục của worktree đã bị xoá · [chi tiết](tasks/T-026-stale-worktree-owner.md)
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
