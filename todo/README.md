# Việc cần làm

Nguồn sự thật duy nhất cho việc sắp làm. Mỗi việc một dòng; việc cần hơn ~5 dòng mô tả (và mọi việc ở Now) có file riêng trong `tasks/`.
Quy trình: skill `todo` (`.claude/skills/todo/SKILL.md`). Việc đã xong: `tasks/archive/`, hoặc `git log origin/main --oneline --grep=T-xxx` (nhật ký cũ tới 2026-12-22: [`DONE.md`](DONE.md)).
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

Mã tiếp theo: T-384

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->

## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->

- T-379 MCP dùng chung: khai một lần, mọi tài khoản và mọi AI gọi được, khoá chỉ lõi giữ; user duyệt 2026-12-27 · model: opus · [chi tiết](tasks/T-379-shared-mcp/README.md)
- T-372 Bố cục Studio lấy chat làm chính: chat bên trái gom theo dự án, chi tiết chat bên phải, khung công cụ mở khi cần, bỏ hàng tab và 5 menu; gộp T-179, T-198, T-369, T-370 và phần số dòng đã đổi của T-089. User duyệt bản mẫu 2026-12-27 · model: opus · [chi tiết](tasks/T-372-chat-first-layout/README.md)
- T-367 Mở danh sách AI: thêm AI mới bằng lệnh chạy của nó, một đầu nối ACP dùng chung, không AI nào là chính, tự kiểm AI có xin phép không. User chọn làm trước 2026-12-27 · model: opus · [chi tiết](tasks/T-367-open-ai-list/README.md)
- T-280 Chạy việc khi vắng mặt trong sandbox riêng (Rust) và giao, theo dõi việc từ điện thoại; thay T-011, gộp T-017; giao và nhận kết quả ở Studio, xem và nhận thông báo trên điện thoại đã chạy với Claude, Codex và agy, chạy bền qua hết quota, mất mạng và khởi động lại, trả lời câu hỏi của AI và mở PR nháp từ Studio, giao việc, trả lời và đẩy kết quả bằng PIN từ điện thoại (chưa thử đẩy lên GitHub thật); thư viện đã tải giữ lại cho việc sau; thông báo đẩy đủ cho việc xong, AI hỏi, tạm dừng và chat chờ duyệt · model: opus · [chi tiết](tasks/T-280-away-jobs-phone/README.md)




## Later



- T-208 `gh issue view`, `gh pr view`, `gh api` đưa chữ người lạ viết (issue, PR, bình luận) vào model mà không taint chat (tầng `logged`, tự chạy). Cần quyết định sản phẩm: taint hết thì gần như mọi chat có PR bị hỏi lại; cân nhắc chỉ taint issue/bình luận của người ngoài repo. Phát sinh T-203 · model: opus
<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->
- T-381 Lõi giới hạn thời gian chờ của `session.rewind` và `session.fork`: CLI treo thì màn khoá của Studio (`BusyVeil`) ở lại tới khi thoát app. Quá giờ thì báo lỗi và mở khoá, nhưng việc cắt đến muộn không được làm màn hình và lõi đếm tin lệch nhau; tải lại cửa sổ (Ctrl+R) lúc lõi đang cắt cũng lệch như vậy. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus
- T-382 Mất điện hoặc app bị giết thì màn hình có thể thiếu tin của hơn 16 giây cuối: Chromium hoãn ghi `localStorage` xuống đĩa (đo 2026-12-27), còn lõi giữ đủ trong `chat.jsonl`. Mở lại app thì lấy phần thiếu từ lõi, hoặc ghi xuống đĩa ngay. `cut-off.spec.ts` (test đầu) đỏ trên máy user vì lỗi này, xanh là đạt. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus
- T-383 Tách nhánh một chat chưa mở lại từ lần chạy trước thì AI bắt đầu với trí nhớ trống, chỉ báo ở Output (`App.tsx` → `forkLiveSession`): mở lại phiên gốc rồi mới tách để AI nhớ; không được thì nói rõ ngay trong chat. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus
- T-380 Giới hạn token và số vòng cho chat thường: chạm mức thì AI dừng, báo đã làm tới đâu và hỏi có làm tiếp không; lõi tự đếm cho mọi AI (ý tưởng Quorum, user chọn 2026-12-28) · model: opus · [chi tiết](tasks/T-380-chat-limits.md)
- T-010 3.2 Hẹn giờ chạy việc (theo lịch hoặc sự kiện), chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù. Khi thiết kế xét chạy qua việc vắng mặt trong sandbox (T-280). User chọn đưa từ Ideas lên 2026-12-28 · model: opus
- T-373 Ctrl+J (và phím tắt khác của app ghi `inTerminal`) không chạy khi con trỏ đang trong terminal: đo 2026-12-27 thì Ctrl+J không đóng khung công cụ, xterm có vẻ nuốt phím trước `App.tsx → onKey`. Thêm e2e đỏ trước (`e2e/terminal.spec.ts`). Phát sinh T-372.2, user chọn 2026-12-27 · type fix, size S · model: sonnet
- T-337 Công cụ `Workflow` của Claude chưa có dòng trong `toolMap.ts` nên nếu tài khoản có thì bị hỏi mỗi lần dùng: xem lệnh của AI con trong đó có qua hook không rồi mới bật hay tắt. Phát sinh T-331, user chọn 2026-12-25 · model: opus · [đo ở T-331](tasks/archive/T-331-claude-sdk-update.md)
- T-356 Bảo mật: đo xem công cụ tìm chữ của agy bỏ qua file nào rồi áp luật T-354 cho đúng. Giờ lõi chấm nó như `Grep` của Claude (bỏ file git bỏ qua), mà có dấu hiệu agy đọc cả file đó: `.env` trong `.gitignore` có thể bị đọc mà không hỏi (`backends/agy/toolMap.ts`, `risk/secretTrees.ts::grepTree`). Kèm ghi `Grep` và lệnh chuyển thư mục vào `docs/security/risk-catalog.md`. Cần agy còn hạn mức (khoảng 2027-01-01, như T-346). Phát sinh T-354, user chọn 2026-12-26 · model: opus
- T-328 Khung bản mẫu trong Studio: AI đưa giao diện mẫu bấm thử được ngay cạnh chat, nhiều màn trên một bảng, user chỉ vào chỗ cần sửa rồi bình luận (như khung Artifact của app Claude); liên quan T-175, T-164 · model: opus · [chi tiết](tasks/T-328-mockup-pane.md)
- T-287 Trang Away jobs: AI đề xuất 1–5 tiêu chí xong từ yêu cầu, user sửa hoặc đồng ý (thiết kế T-280, mục 8, chưa thuộc việc con nào). Phát sinh T-280.9 · model: opus
- T-364 Cài sandbox khi Studio chạy bằng quyền quản trị (hoặc máy tắt UAC): đóng Studio giữa chừng thì việc cài bị ngắt, mà trang ghi "đóng 5ilence vẫn chạy tiếp"; mở lại thì không thấy tiến độ, bấm cài tiếp có thể báo lỗi đang bận. Do bộ cài khi đó ghi tiến độ ra stdout của Studio, không ra file `progress-<pid>.jsonl` (`native/sandbox/src/win/install.rs` → `ask`, lõi `jobs/setup.ts` → `installUnderWay`). AI soát thấy ở PR 575, chưa tái hiện. Phát sinh T-286, user chọn 2026-12-27 · model: opus
- T-365 Khi đóng gói Studio phải kèm `silence-sandbox.exe` trong `resources`, nếu không máy mới không có nút cài sandbox: lõi tìm nó ở `process.resourcesPath` (`packages/core/src/jobs/sandbox.ts` → `findInstaller`), chưa thấy cấu hình đóng gói nào chép nó vào. Làm cùng lúc dựng bản đóng gói. Phát sinh T-286, user chọn 2026-12-27 · model: sonnet
- T-188 [điện thoại, tạm ngưng] Đọc file từ điện thoại (`fs.*` từ xa, T-014 khoá): mở lại chỉ khi `workspace` bằng `cwd` của chat đang chạy và đường dẫn không khớp `isSecret`; làm khi app điện thoại có màn hình cần xem file (tách từ T-015, 2026-12-12)
- T-181 Side chat hỏi nhanh: hỏi về chat đang chạy ở khung bên cạnh, chỉ đọc, không ghi vào chat chính, không ngắt lượt đang chạy; tuỳ chọn "trả lời ngắn, lời thường" (ý tưởng ShanFlow, 2026-12-09)
- T-175 Tab Browser cho user xem trang agent đang lái và giành lái, chọn một phần tử trên trang để chỉ cho agent ("sửa nút này"); giữ tường chỉ localhost của T-152 (ý tưởng từ ShanFlow, 2026-12-09) · blocked-by: T-152
- T-164 Walkthrough có bằng chứng: cuối mỗi việc agent nộp bản tóm tắt (đã đổi gì, đã kiểm gì) kèm bằng chứng (kết quả test, ảnh chụp / bản ghi trình duyệt từ T-152), hiện như banner Duyệt plan, user bình luận lên đó để agent sửa tiếp; học từ Artifacts của Antigravity (phản biện 2026-12-09) · blocked-by: T-152
- T-160 [kit] Pha design của skill `todo`: quyết định kiến trúc / bảo mật / khó hoàn tác thì tự chạy phản biện độc lập (subagent chỉ nhận bài toán + dữ kiện, phần "Phản biện độc lập" của `/phan-bien`) trước cổng duyệt, thay vì chờ user bảo "rà lại" nhiều lần (T-152: 3 lần tự rà vẫn sót 2 lỗ, phản biện độc lập tìm ra)

- T-127 Hội đồng AI 2 vòng cho quyết định thiết kế: ý kiến độc lập + phê bình chéo ẩn danh, bất đồng lên user; khi làm, thêm dòng tiến độ nhóm AI "3 done · 1 running · 1 queued" (ý tưởng ShanFlow) · [chi tiết](tasks/T-127-ai-council.md) · blocked-by: T-103.8
- T-089 Luồng giao code của chat: worktree riêng ngay khi mở chat (mang file sửa dở sang, cài thư viện khi cần, tự dọn worktree rỗng) → nút Push + mở PR trong mục Changes (số dòng đã đổi và nút gộp ở máy do T-372.6 làm) → theo dõi CI → merge → dọn worktree; lõi quản lý cho mọi CLI (ADR 0007); size L, tách việc con khi bắt đầu · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-374 [kit] Test màn hình trên CI đỏ chập chờn: còn ca `main` a5c2ff48, nhóm phone, lượt CI 52113005510 lần 1, chưa đọc được log nên chưa biết test nào. Ca kẹt ở `fixtures.ts:128` đã sửa 2026-12-27 (`Ctrl+O` bấm trước khi giao diện vẽ xong nên mất). Tìm nguyên nhân, không nới hạn chờ. User chọn 2026-12-27 · model: opus
- T-375 [kit] `scripts/pr-merge.mjs` đọc check `ci-ok` đầu tiên (`find`, dòng 64, 94, 145) thay vì mới nhất: một commit có hai lượt CI (đóng rồi mở lại PR) thì lượt cũ đỏ chặn merge dù lượt mới xanh. Gặp thật ở PR #595, 2026-12-27; `otherChecks` đã xét lần mới nhất, dùng lại cách đó · model: sonnet
- T-371 [kit] `scripts/pr-review.mjs` báo sai nguyên nhân khi AI soát hỏng: in cảnh báo "workspace has not been trusted" từ stderr, che mất lỗi thật trong stdout (2026-12-27: Claude Code hết hạn đăng nhập, PR #585 soát hỏng 2 lần). In lỗi trong stdout trước, và nói rõ khi cần `claude auth login` · model: sonnet
- T-158 [kit] Skill dự án "chạy/kiểm Studio" (Playwright, `docs/testing-e2e.md`) để skill `run` có sẵn của Claude Code chọn Playwright thay vì tự mở app hay điều khiển máy; thêm hook chặn computer use với Studio chỉ khi Claude vẫn dùng sai chỗ từ lần thứ hai (phát sinh T-154)
- T-128 [kit] Skill `todo` gọi "Hội đồng AI" (T-127) ở cổng thiết kế khi có ≥ 2 phương án (làm sau khi hết khoá kit; phát sinh T-103.8)
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md)
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-108 [kit] Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận"
- T-300 Codex không biết vì sao một lần sửa file hay chạy lệnh bị từ chối (luật deny, chặn cứng): `packages/core/src/backends/codex/index.ts` chỉ trả `decline`, Codex hiểu là user từ chối. T-274 đã gửi lý do qua `turn/steer` (`tellWhy`), nhưng chỉ cho ca file đổi trong lúc thẻ chờ; xét mở cho các ca còn lại mà không khiến Codex thử lại lệnh bị cấm. Phát sinh T-274 · model: opus
- T-301 Chạy thật nốt 3 ca agy của T-274 khi agy có quota (ghi lại cả file, file bị xoá, file vừa được tạo trong lúc thẻ chờ): trong `packages/core`, đặt `SILENCE_LIVE_CHANGED=agy` rồi `pnpm exec vitest run src/sessions/changedWhileAsking.live.test.ts`; hỏng thì sửa. Phần chặn ở lõi đã có test. Phát sinh T-274 · model: sonnet
- T-325 Lõi gọi `git rev-parse` lặp nhiều: khoảng 129 trong 270–320 lệnh git của `splitOnWrite.test.ts`, mỗi lần mở git mất ~0,24 giây khi máy bận. Đo trên app trước (một lượt chat thật tốn bao nhiêu lệnh, bao nhiêu giây); đáng thì mới gộp hay nhớ kết quả. Phát sinh T-273 (PR 506), user chọn 2026-12-25 · model: sonnet
- T-346 Kiểm số context và nút nén phiên (T-344) của agy thật qua 5ilence khi agy có lại hạn mức (khoảng 2027-01-01): `SILENCE_LIVE_CONTEXT=agy pnpm exec vitest run context.live` trong `packages/core`. Tiêu chí còn thiếu của T-343, user chọn merge trước 2026-12-26
- T-360 [kit] Hai lỗi nhỏ AI soát thấy ở cổng merge (T-352, PR 567): (1) hai commit cùng làm hỏng `main` ở hai job khác nhau thì gỡ từng cái đều bị chặn (`provesFix` đòi mọi job đỏ phải xanh), cần cho PR gỡ qua khi nó sửa đúng phần của mình, hoặc hướng dẫn sửa cả hai trong một PR; (2) `gh pr merge` merge xong mới lỗi thì nhánh trên GitHub có thể còn mà script vẫn in "xoá nhánh" · model: opus
- T-368 [kit] Cổng merge phải thật sự dừng hỏi user khi quá 2 vòng soát còn lỗi nặng: giờ `pr-review.mjs::verdict` chỉ xét commit cuối, nên chat sửa rồi push tiếp thì script soát lại như thường và không ai được hỏi (PR 581: ít nhất 7 vòng, vòng 3–5 không hỏi). Cách sửa: từ vòng thứ 3, commit mới cũng bị giữ tới khi user cho sửa tiếp hoặc nhận lỗi còn lại; ghi rõ trong `task-git` và `sprint`. Phát sinh T-351.5, user chọn 2026-12-27 · model: opus

## Ideas

<!-- Chưa chắc có làm. Gồm cả Icebox (gọt 2026-12-04): việc cho sau khi Studio dùng được hằng ngày, và kit trùng với việc 5ilence tự làm (điều phối chat, worktree) nên ưu tiên làm trong sản phẩm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-186 Taint dễ chịu hơn: chỉ taint chat cha khi AI con của `delegate` thật sự đã đọc nội dung ngoài (giờ câu trả lời `delegate` luôn taint nên chat nhờ review một lần thì mọi lệnh shell sau đều hỏi), và cho user thấy/bỏ trạng thái này (giờ chỉ rewind/fork); sửa `docs/security/` cần user đồng ý; mở lại khi thấy phiền thật (phát sinh T-162)
- T-136 Giao AI khác viết code (đợt 2 ADR 0007: `delegate` quyền `edit`/`shell`, khoá ghi, cổng kiểm); mở lại khi quota master hết thường xuyên, cần sửa song song theo worktree, hoặc việc dài làm đầy ngữ cảnh master; cây chat cha–con ở lịch sử đã thuộc T-372.3, T-372.7 (ý tưởng ShanFlow) · [thiết kế sẵn](tasks/archive/T-103-multi-ai/T-103.6-delegate-edit.md)
- T-009 3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../docs/adr/0003-pr-watch.md), [spec](../docs/pr-watch.md)); việc sửa giao được cho CLI bất kỳ qua `delegate` ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004
- T-023 [kit] Chống các chat đụng nhau (phần 2): nhật ký sửa file, hỏi khi sửa trùng file · [chi tiết](tasks/T-023-file-activity-warn.md)
- T-024 [kit] Lời báo hook chủ worktree: chat chủ đang làm T-xxx nào + tên chat dễ nhận ra · [chi tiết](tasks/T-024-owner-msg-context.md)
- T-025 [kit] Phiên con dùng đúng mã phiên của chính nó · [chi tiết](tasks/T-025-side-session-id.md)
- T-026 [kit] Sổ chủ worktree tự bỏ mục của worktree đã bị xoá; gặp thật 2026-12-23: app cấp lại thư mục `hopeful-blackburn-e6ba9b` của chat đã lưu trữ cho chat T-290, sổ còn ghi chủ cũ nên hook chặn tạo nhánh · [chi tiết](tasks/T-026-stale-worktree-owner.md)
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
