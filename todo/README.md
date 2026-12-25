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

Mã tiếp theo: T-348

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->























## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->

- T-341 Bảo mật: một số lệnh trông như chỉ đọc file trong dự án vẫn được tự chạy ở Auto dù làm nhiều hơn là đọc; bắt chúng phải hỏi như lệnh khác. Lỗi có từ trước T-333. Phát sinh T-333, user chọn 2026-12-26 · model: opus
- T-327 Thiết kế lại app điện thoại để làm việc từ xa gần như ở máy: trang chính mới, sáng và tối, tiếng Việt và Anh, duyệt lệnh, tạo chat mới, xem thay đổi; bản mẫu user đã chốt 2026-12-25 · model: opus · [chi tiết](tasks/T-327-phone-redesign/README.md)
- T-280 Chạy việc khi vắng mặt trong sandbox riêng (Rust) và giao, theo dõi việc từ điện thoại; thay T-011, gộp T-017; giao và nhận kết quả ở Studio, xem và nhận thông báo trên điện thoại đã chạy với Claude, Codex và agy, chạy bền qua hết quota, mất mạng và khởi động lại, trả lời câu hỏi của AI và mở PR nháp từ Studio, giao việc, trả lời và đẩy kết quả bằng PIN từ điện thoại (chưa thử đẩy lên GitHub thật); còn thông báo đẩy cho câu trả lời và duyệt (T-280.8), kho gói (T-280.12), mở cùng Windows (T-280.13) · model: opus · [chi tiết](tasks/T-280-away-jobs-phone/README.md)



- T-227 Nhiều tài khoản Claude / Codex / agy, bấm để đổi giữa chat: kho tài khoản của Studio + hoán đổi chỗ đăng nhập của CLI (lưu ngược, chỉ khi rảnh), 3 tab riêng, nút trên dải hết quota; agy bước cuối; user chạy phép thử tay trước · model: opus, build sonnet · [chi tiết](tasks/T-227-multi-account/README.md)
- T-344 Nút "Nén phiên" trong bảng Context cho cả ba AI · [chi tiết](tasks/T-344-compact-chat.md)

## Later


- T-245 `.env*` (có dấu `*`) không khớp `secret_patterns` (chỉ `.env`, `.env.*`) nên glob như `rg -g.env*` hay `rg -g .env*` không báo `SECRET_READ`: quyết định sản phẩm có coi mẫu glob chứa tên bí mật là bí mật không. Phát sinh T-243 · model: opus
- T-233 Biến shell trần hoặc nằm giữa đường dẫn (`$d='C:\x'; Set-Content $d y`, `src/$X/…`) vẫn bị coi như nằm trong workspace nên ghi ra ngoài không bị hỏi (T-235 đã xử lý đường dẫn bắt đầu bằng `$` có dấu `/` hay `\`); cần quyết định sản phẩm: chỉ hỏi khi ghi/xoá hay cả khi đọc (thêm thẻ hỏi). Phát sinh T-226, thu hẹp sau T-235 · model: opus, build sonnet · [chi tiết](tasks/T-233-shell-var-paths.md)

- T-208 `gh issue view`, `gh pr view`, `gh api` đưa chữ người lạ viết (issue, PR, bình luận) vào model mà không taint chat (tầng `logged`, tự chạy). Cần quyết định sản phẩm: taint hết thì gần như mọi chat có PR bị hỏi lại; cân nhắc chỉ taint issue/bình luận của người ngoài repo. Phát sinh T-203 · model: opus
<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->
- T-345 Một nút Remote control ở Studio: 5ilence tự bật và cấu hình Tailscale, điện thoại bấm Connect rồi user bấm Allow trên máy tính một lần, các lần sau tự nối; vẫn một điện thoại một lúc. User chọn 2026-12-26 · model: opus · [chi tiết](tasks/T-345-remote-one-switch.md)
- T-342 Tin chỉ có ảnh, không có chữ, bị lõi từ chối ở mọi AI (`text is required`, `sessions/manager.ts` → `prompt`) dù tài liệu ghi là gửi được: cho gửi. Lỗi cũ. Phát sinh T-332, user chọn 2026-12-26 · model: sonnet
- T-335 Tắt Studio: log một lần chạy `e2e/live/stop.spec.ts` ghi `[core] cut off: it did not stop in time` (lõi quá 3 giây, `CORE_STOP_MS`). Tìm xem lõi chờ gì (`SessionManager.shutdown`) và có lặp lại không; không phải do đóng chat Claude (vài mili giây). Phát sinh T-331, user chọn 2026-12-25 · model: opus · [đo ở T-331](tasks/archive/T-331-claude-sdk-update.md)
- T-336 `job.live.test.ts` → `leftInside`: lệnh liệt kê file sót hỏng hoặc quá 60 giây thì trả chuỗi rỗng, test đỏ với `[""]`; cho nó nói rõ lệnh không chạy được. Phát sinh T-331, user chọn 2026-12-25 · model: sonnet · [đo ở T-331](tasks/archive/T-331-claude-sdk-update.md)
- T-337 Công cụ `Workflow` của Claude chưa có dòng trong `toolMap.ts` nên nếu tài khoản có thì bị hỏi mỗi lần dùng: xem lệnh của AI con trong đó có qua hook không rồi mới bật hay tắt. Phát sinh T-331, user chọn 2026-12-25 · model: opus · [đo ở T-331](tasks/archive/T-331-claude-sdk-update.md)
- T-328 Khung bản mẫu trong Studio: AI đưa giao diện mẫu bấm thử được ngay cạnh chat, nhiều màn trên một bảng, user chỉ vào chỗ cần sửa rồi bình luận (như khung Artifact của app Claude); liên quan T-175, T-164 · model: opus · [chi tiết](tasks/T-328-mockup-pane.md)
- T-329 Studio: đổi dấu "chờ bạn" từ bàn tay màu hồng tím (`--attention`, T-221) sang màu vàng và hình của app điện thoại (tròn `!` = chờ duyệt, bong bóng `?` = AI hỏi) để hai nơi giống nhau; làm sau T-327.2. Phát sinh T-327, user chọn 2026-12-25 · model: sonnet
- T-286 Studio: nút cài sandbox của việc vắng mặt và nút đăng nhập lại Claude trong đó; giờ hết hạn đăng nhập thì phải chạy lệnh (`node native/sandbox/trial/cli.mjs claude auth login`), trang Away jobs chỉ báo lỗi. Phát sinh T-280.9 · model: opus
- T-287 Trang Away jobs: AI đề xuất 1–5 tiêu chí xong từ yêu cầu, user sửa hoặc đồng ý (thiết kế T-280, mục 8, chưa thuộc việc con nào). Phát sinh T-280.9 · model: opus
- T-291 Test "run in the sandbox, stop at the first failing part…" (`packages/core/src/jobs/report.test.ts`) mất 19–30 giây trên CI, 1,4 giây ở máy: tìm nguyên nhân (nghi PowerShell quét module vì môi trường của sandbox giả) rồi bỏ hạn riêng 120 giây. Phát sinh T-285 · model: sonnet
- T-188 [điện thoại, tạm ngưng] Đọc file từ điện thoại (`fs.*` từ xa, T-014 khoá): mở lại chỉ khi `workspace` bằng `cwd` của chat đang chạy và đường dẫn không khớp `isSecret`; làm khi app điện thoại có màn hình cần xem file (tách từ T-015, 2026-12-12)
- T-181 Side chat hỏi nhanh: hỏi về chat đang chạy ở khung bên cạnh, chỉ đọc, không ghi vào chat chính, không ngắt lượt đang chạy; tuỳ chọn "trả lời ngắn, lời thường" (ý tưởng ShanFlow, 2026-12-09)
- T-179 Xem và dừng AI con của `delegate`: chat con hiện thu gọn dưới chat cha ở thanh bên (xong thì tự ẩn), mở ra xem diễn biến, nút dừng riêng; làm trước hoặc cùng T-136; thẻ duyệt trước khi giao chỉ dùng khi AI con được sửa code, review chỉ đọc vẫn tự chạy. Lên Next khi ghi được 2–3 lần muốn xem/dừng AI review (ý tưởng ShanFlow, 2026-12-09)
- T-175 Tab Browser cho user xem trang agent đang lái và giành lái, chọn một phần tử trên trang để chỉ cho agent ("sửa nút này"); giữ tường chỉ localhost của T-152 (ý tưởng từ ShanFlow, 2026-12-09) · blocked-by: T-152
- T-164 Walkthrough có bằng chứng: cuối mỗi việc agent nộp bản tóm tắt (đã đổi gì, đã kiểm gì) kèm bằng chứng (kết quả test, ảnh chụp / bản ghi trình duyệt từ T-152), hiện như banner Duyệt plan, user bình luận lên đó để agent sửa tiếp; học từ Artifacts của Antigravity (phản biện 2026-12-09) · blocked-by: T-152
- T-160 [kit] Pha design của skill `todo`: quyết định kiến trúc / bảo mật / khó hoàn tác thì tự chạy phản biện độc lập (subagent chỉ nhận bài toán + dữ kiện, phần "Phản biện độc lập" của `/phan-bien`) trước cổng duyệt, thay vì chờ user bảo "rà lại" nhiều lần (T-152: 3 lần tự rà vẫn sót 2 lỗ, phản biện độc lập tìm ra)

- T-127 Hội đồng AI 2 vòng cho quyết định thiết kế: ý kiến độc lập + phê bình chéo ẩn danh, bất đồng lên user; khi làm, thêm dòng tiến độ nhóm AI "3 done · 1 running · 1 queued" (ý tưởng ShanFlow) · [chi tiết](tasks/T-127-ai-council.md) · blocked-by: T-103.8
- T-089 Luồng giao code của chat: worktree riêng ngay khi mở chat (mang file sửa dở sang, cài thư viện khi cần, tự dọn worktree rỗng) → nút Push + mở PR (repo không có remote thì gộp ở máy) → theo dõi CI → merge → dọn worktree; lõi quản lý cho mọi CLI (ADR 0007); size L, tách việc con khi bắt đầu · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-158 [kit] Skill dự án "chạy/kiểm Studio" (Playwright, `docs/testing-e2e.md`) để skill `run` có sẵn của Claude Code chọn Playwright thay vì tự mở app hay điều khiển máy; thêm hook chặn computer use với Studio chỉ khi Claude vẫn dùng sai chỗ từ lần thứ hai (phát sinh T-154)
- T-128 [kit] Skill `todo` gọi "Hội đồng AI" (T-127) ở cổng thiết kế khi có ≥ 2 phương án (làm sau khi hết khoá kit; phát sinh T-103.8)
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md)
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-108 [kit] Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận"
- T-198 Thẻ gộp báo trước khi chat khác dùng chung worktree: hộp xác nhận Discard đang hỏi như sẽ xoá rồi mới từ chối; cần `worktree.status` trả thêm các chat dùng chung (từ T-196, 2026-12-12)
- T-272 [kit] Skill `/sprint` bước chốt đợt: chờ CI của `main` cho PR code cuối chạy xong rồi mới merge PR chốt đợt; merge sớm thì `cancel-in-progress` huỷ lượt CI đó (gặp ở đợt 2026-12-22, PR 419 và 421; đợt 2026-12-23: PR con chỉ sửa docs, 443, cũng huỷ lượt của PR 442 và lượt mới bỏ qua test, phải chạy lại tay) · model: sonnet
- T-300 Codex không biết vì sao một lần sửa file hay chạy lệnh bị từ chối (luật deny, chặn cứng): `packages/core/src/backends/codex/index.ts` chỉ trả `decline`, Codex hiểu là user từ chối. T-274 đã gửi lý do qua `turn/steer` (`tellWhy`), nhưng chỉ cho ca file đổi trong lúc thẻ chờ; xét mở cho các ca còn lại mà không khiến Codex thử lại lệnh bị cấm. Phát sinh T-274 · model: opus
- T-301 Chạy thật nốt 3 ca agy của T-274 khi agy có quota (ghi lại cả file, file bị xoá, file vừa được tạo trong lúc thẻ chờ): trong `packages/core`, đặt `SILENCE_LIVE_CHANGED=agy` rồi `pnpm exec vitest run src/sessions/changedWhileAsking.live.test.ts`; hỏng thì sửa. Phần chặn ở lõi đã có test. Phát sinh T-274 · model: sonnet
- T-324 Test chập chờn: "pushes for the phone" (`packages/core/src/jobs/rpc.test.ts`) thỉnh thoảng đỏ trên CI, nghi hai `gh` giả ghi cùng một file; `gitPatch.test.ts` của Studio quá hạn 5 giây, `jobs/publish`, `jobs/durable`, `risk/risk.test.ts` quá giờ khi máy bận. Riêng `jobs/publish` còn một lỗi không phải quá giờ: "takes the user's own commits along only when they were shown" đỏ với `git cat-file: exit 1`, git không in lời lỗi (`blobsOf` trong `publish.ts`; CI lượt 51774700304 lần 1, 2026-12-25; chạy lại cùng commit thì xanh). Cũng file đó: "stop the push: where they are is said…" đỏ vì một chương trình con thoát với mã 3221225794 (`0xC0000142`, Windows không khởi động được tiến trình; CI lượt 51795379790 lần 1), có thể cùng gốc với lỗi trên. Test T-191 trong `apps/studio/e2e/phone.spec.ts` đỏ một lần khi máy bận, nghi đọc file chat trước khi ghi xong. Tìm nguyên nhân trước, không chỉ nâng giờ chờ; cách T-273 đã làm (chép repo mẫu) ở PR 506. Phát sinh T-280.5, T-320, T-273, user chọn 2026-12-25 · model: sonnet
- T-325 Lõi gọi `git rev-parse` lặp nhiều: khoảng 129 trong 270–320 lệnh git của `splitOnWrite.test.ts`, mỗi lần mở git mất ~0,24 giây khi máy bận. Đo trên app trước (một lượt chat thật tốn bao nhiêu lệnh, bao nhiêu giây); đáng thì mới gộp hay nhớ kết quả. Phát sinh T-273 (PR 506), user chọn 2026-12-25 · model: sonnet
- T-338 Phần xem thay đổi trên điện thoại không che `Authorization: Basic …` (mã base64 của tên và mật khẩu): `phoneDiff` (`packages/core/src/jobs/phone.ts`) dùng `redactBroad`, còn `maskBasic` của T-323 chỉ có trong `redact` của nhật ký. `redactBroad` là một trong các `ERAS` để tìm tin cũ nên không đổi kết quả của nó; che thêm ở `phoneText`. Phát sinh T-323, user chọn 2026-12-26 · model: opus
- T-339 Lệnh cài gói hiếm vẫn tự chạy, không hỏi như `pip install`: `python -m pdm add`, `python -m hatch`, `ruby -S bundle install`, `python -m pip._internal install`, `python -m conda_env create`; bốn lệnh đầu đã ghi là còn hở ở `docs/security/permissions.md`, lệnh cuối chưa ghi. Phát sinh T-322, user chọn 2026-12-26 · model: opus
- T-340 Nhật ký chưa che dạng cấu hình nginx `Authorization "Basic …"` (tên và giá trị cách nhau bằng dấu cách, không có `:` hay `=`): `HEADER` trong `packages/core/src/store/redact.ts`; đổi cách che thì giữ bản cũ trong `ERAS`. Phát sinh T-323, user chọn 2026-12-26 · model: opus
- T-346 Kiểm số context của agy thật qua 5ilence khi agy có lại hạn mức (khoảng 2027-01-01): `SILENCE_LIVE_CONTEXT=agy pnpm exec vitest run context.live` trong `packages/core`. Tiêu chí còn thiếu của T-343, user chọn merge trước 2026-12-26

## Ideas

<!-- Chưa chắc có làm. Gồm cả Icebox (gọt 2026-12-04): việc cho sau khi Studio dùng được hằng ngày, và kit trùng với việc 5ilence tự làm (điều phối chat, worktree) nên ưu tiên làm trong sản phẩm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-186 Taint dễ chịu hơn: chỉ taint chat cha khi AI con của `delegate` thật sự đã đọc nội dung ngoài (giờ câu trả lời `delegate` luôn taint nên chat nhờ review một lần thì mọi lệnh shell sau đều hỏi), và cho user thấy/bỏ trạng thái này (giờ chỉ rewind/fork); sửa `docs/security/` cần user đồng ý; mở lại khi thấy phiền thật (phát sinh T-162)
- T-136 Giao AI khác viết code (đợt 2 ADR 0007: `delegate` quyền `edit`/`shell`, khoá ghi, cổng kiểm); mở lại khi quota master hết thường xuyên, cần sửa song song theo worktree, hoặc việc dài làm đầy ngữ cảnh master; khi làm, xét cây chat cha–con ở lịch sử, gập lại thì hiện trạng thái nặng nhất (lỗi > chờ > chạy) (ý tưởng ShanFlow) · [thiết kế sẵn](tasks/archive/T-103-multi-ai/T-103.6-delegate-edit.md)
- T-009 3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../docs/adr/0003-pr-watch.md), [spec](../docs/pr-watch.md)); việc sửa giao được cho CLI bất kỳ qua `delegate` ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native
- T-010 3.2 Việc theo lịch/sự kiện, chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004
- T-023 [kit] Chống các chat đụng nhau (phần 2): nhật ký sửa file, hỏi khi sửa trùng file · [chi tiết](tasks/T-023-file-activity-warn.md)
- T-024 [kit] Lời báo hook chủ worktree: chat chủ đang làm T-xxx nào + tên chat dễ nhận ra · [chi tiết](tasks/T-024-owner-msg-context.md)
- T-025 [kit] Phiên con dùng đúng mã phiên của chính nó · [chi tiết](tasks/T-025-side-session-id.md)
- T-026 [kit] Sổ chủ worktree tự bỏ mục của worktree đã bị xoá; gặp thật 2026-12-23: app cấp lại thư mục `hopeful-blackburn-e6ba9b` của chat đã lưu trữ cho chat T-290, sổ còn ghi chủ cũ nên hook chặn tạo nhánh · [chi tiết](tasks/T-026-stale-worktree-owner.md)
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
