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

Mã tiếp theo: T-412

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->

## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->





## Later



- T-208 `gh issue view`, `gh pr view`, `gh api` đưa chữ người lạ viết (issue, PR, bình luận) vào model mà không taint chat (tầng `logged`, tự chạy). Cần quyết định sản phẩm: taint hết thì gần như mọi chat có PR bị hỏi lại; cân nhắc chỉ taint issue/bình luận của người ngoài repo. Phát sinh T-203 · model: opus
<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->
- T-405 Rewind có thể cắt lệch một tin ở chat dùng AI khác Claude, khi trước đó có tin mà lõi chưa từng nhận (bị từ chối vì chat đang bận, hoặc dừng lúc còn xếp hàng): khung chat đếm tin đó còn lõi thì không (`packages/core/src/sessions/rewind.ts::cliCut`). Tin chỉ có ảnh đã được chặn. Cắt nhầm là mất phần chat nên là mức Rủi ro; viết test đỏ trước, vì mới đọc code thấy, chưa tái hiện. Phát sinh T-372.16, user chọn 2026-12-30 · model: opus
- T-404 Ảnh trên app điện thoại chưa hiện số (tin đã gửi chỉ ghi "2 pictures"), dù lõi đã đánh số và AI đã được báo: hiện số và bấm để chèn `[Image #n]` như ở Studio (`apps/studio/src/renderer/imageNumbers.ts`, `apps/studio/src/remote/Add.tsx` → `Thumbs`). Phát sinh T-372.16, user chọn 2026-12-30 · model: opus
- T-403 Kiểm lại agy đúng lúc nó mất đăng nhập thì agy mất kết quả kiểm cũ: agy báo lỗi đăng nhập trong câu trả lời thường nên bài kiểm ghi `not_tried` thay vì `login`. Hướng: `backends/acp/notice.ts` nhận thêm câu báo này; ảnh hưởng việc một AI có được dùng tiếp không nên là mức Rủi ro. Suy từ code, chưa thấy thật. Phát sinh T-386, user chọn 2026-12-30 · model: opus
- T-402 Chat với agy thêm bằng lệnh (đầu nối chung `AcpBackend`): agy hết hạn mức thì câu báo hiện như câu trả lời thường, lõi không biết nó hết hạn mức. Hướng: dùng lại `quotaNotice` (`backends/acp/notice.ts`) để kết thúc lượt là `quota`, như đầu nối agy riêng. Đọc code thấy, chưa chạy thử. Phát sinh T-386, user chọn 2026-12-30 · model: opus
- T-401 Hiếm gặp, mất việc đang làm: Discard thư mục riêng của một chat đúng lúc chat đó được Fork thì bản fork mất thư mục và thay đổi; xét cả xoá chat cùng lúc Fork (`tidyWorktree`). Hướng: mọi đường vào thư mục (`sessions/manager.ts::open`) và đường xoá (`holding`) đi qua một khoá chung. Đọc code thấy, chưa tái hiện. AI soát PR 656 nêu, user chọn để riêng 2026-12-29 · model: opus
- T-400 Tách dần `manager.ts` (5.902 dòng) rồi `App.tsx` (4.138 dòng) để các chat bớt sửa đụng nhau: mỗi PR một cụm, không đổi hành vi (user chọn 2026-12-29) · blocked-by: T-372, T-399 · model: opus · [chi tiết](tasks/T-400-split-long-files.md)
- T-395 Nút trả lời nhanh (T-390) có lúc bị từ chối dù vẫn đúng, không gửi nhầm gì: (1) thoát 5ilence ngay khi lượt vừa xong, lúc git chưa chụp xong, nên `turn_stop` và `backfill` không mang `replies`; (2) gửi tin rất nhanh sau câu trả lời rồi về sau rewind về đó, vì `startTurn` xoá `s.offer` trước khi `closeTurn` ghi `turn_end`. Sửa ở `packages/core/src/sessions/manager.ts` (`closeTurn`). AI soát PR 639 nêu, user chọn 2026-12-28 · model: sonnet
- T-384 Tên chat đã xoá còn trong danh sách khi app bị giết ngay sau khi xoá; mức Rủi ro, kế hoạch cần một AI riêng rà trước khi code (tách khỏi T-383, user chọn để sau 2026-12-30) · model: opus · [chi tiết](tasks/T-384-deleted-chat-name.md)
- T-380 Giới hạn token và số vòng cho chat thường: chạm mức thì AI dừng, báo đã làm tới đâu và hỏi có làm tiếp không; lõi tự đếm cho mọi AI (ý tưởng Quorum, user chọn 2026-12-28) · model: opus · [chi tiết](tasks/T-380-chat-limits.md)
- T-387 Cho thấy cache của chat còn sống hay hết hạn, và báo trước việc làm mất cache (đổi model, đổi tài khoản, quay lại chat dài đã nguội) kèm số token phải đọc lại; có cả trên điện thoại. Đáng làm khi user chat hằng ngày trong 5ilence (user chọn 2026-12-28) · model: opus · [chi tiết](tasks/T-387-cache-notice.md)
- T-388 Cột phải của chat: chọn thông tin nào đáng hiện và bố cục dễ nhìn, tham khảo app Claude, duyệt bản mẫu trước khi code (user chọn 2026-12-28) · blocked-by: T-372 · model: opus · [chi tiết](tasks/T-388-chat-details-content.md)
- T-010 3.2 Hẹn giờ chạy việc (theo lịch hoặc sự kiện), chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù. Khi thiết kế xét chạy qua việc vắng mặt trong sandbox (T-280). User chọn đưa từ Ideas lên 2026-12-28 · model: opus
- T-389 Thẻ "Let {AI} work in this repo?" chỉ rõ file nào vừa đổi khi hỏi lại; nay thẻ liệt kê mọi file vì bản duyệt chỉ lưu mã băm, không lưu danh sách (phát sinh từ T-367.7, user chọn 2026-12-28) · model: opus
- T-337 Công cụ `Workflow` của Claude chưa có dòng trong `toolMap.ts` nên nếu tài khoản có thì bị hỏi mỗi lần dùng: xem lệnh của AI con trong đó có qua hook không rồi mới bật hay tắt. Phát sinh T-331, user chọn 2026-12-25 · model: opus · [đo ở T-331](tasks/archive/T-331-claude-sdk-update.md)
- T-328 Khung bản mẫu trong Studio: AI đưa giao diện mẫu bấm thử được ngay cạnh chat, nhiều màn trên một bảng, user chỉ vào chỗ cần sửa rồi bình luận (như khung Artifact của app Claude); gộp T-175 (xem trang AI đang lái, giành lái, chọn phần tử để chỉ cho AI); liên quan T-164 · model: opus · [chi tiết](tasks/T-328-mockup-pane.md)
- T-287 Trang Away jobs: AI đề xuất 1–5 tiêu chí xong từ yêu cầu, user sửa hoặc đồng ý (thiết kế T-280, mục 8, chưa thuộc việc con nào). Phát sinh T-280.9 · model: opus
- T-364 Cài sandbox khi Studio chạy bằng quyền quản trị (hoặc máy tắt UAC): đóng Studio giữa chừng thì việc cài bị ngắt, mà trang ghi "đóng 5ilence vẫn chạy tiếp"; mở lại thì không thấy tiến độ, bấm cài tiếp có thể báo lỗi đang bận. Do bộ cài khi đó ghi tiến độ ra stdout của Studio, không ra file `progress-<pid>.jsonl` (`native/sandbox/src/win/install.rs` → `ask`, lõi `jobs/setup.ts` → `installUnderWay`). AI soát thấy ở PR 575, chưa tái hiện. Phát sinh T-286, user chọn 2026-12-27 · model: opus
- T-365 Khi đóng gói Studio phải kèm `silence-sandbox.exe` trong `resources`, nếu không máy mới không có nút cài sandbox: lõi tìm nó ở `process.resourcesPath` (`packages/core/src/jobs/sandbox.ts` → `findInstaller`), chưa thấy cấu hình đóng gói nào chép nó vào. Làm cùng lúc dựng bản đóng gói. Phát sinh T-286, user chọn 2026-12-27 · model: sonnet
- T-188 [điện thoại, tạm ngưng] Đọc file từ điện thoại (`fs.*` từ xa, T-014 khoá): mở lại chỉ khi `workspace` bằng `cwd` của chat đang chạy và đường dẫn không khớp `isSecret`; làm khi app điện thoại có màn hình cần xem file (tách từ T-015, 2026-12-12)
- T-181 Side chat hỏi nhanh: hỏi về chat đang chạy ở khung bên cạnh, chỉ đọc, không ghi vào chat chính, không ngắt lượt đang chạy; tuỳ chọn "trả lời ngắn, lời thường" (ý tưởng ShanFlow, 2026-12-09)
- T-164 Walkthrough có bằng chứng: cuối mỗi việc agent nộp bản tóm tắt (đã đổi gì, đã kiểm gì) kèm bằng chứng (kết quả test, ảnh chụp / bản ghi trình duyệt từ T-152), hiện như banner Duyệt plan, user bình luận lên đó để agent sửa tiếp; học từ Artifacts của Antigravity (phản biện 2026-12-09)
- T-160 [kit] Hướng dẫn cho agent: skill `todo` tự phản biện và tra công cụ có sẵn trước khi đưa phương án, ghi ý user, gộp luật viết câu trả lời; `phan-bien` có chế độ chấm điểm; skill chạy/kiểm Studio bằng Playwright; nhắc khi chat lẫn việc và khi sửa trùng file chat khác; gộp T-071, T-077, T-092, T-108, T-158 (T-023) · model: opus · [chi tiết](tasks/T-160-design-reply-rules.md)

- T-127 Hội đồng AI 2 vòng cho quyết định thiết kế: ý kiến độc lập + phê bình chéo ẩn danh, bất đồng lên user; khi làm, thêm dòng tiến độ nhóm AI "3 done · 1 running · 1 queued" (ý tưởng ShanFlow); gộp T-128 (skill `todo` gọi hội đồng ở cổng thiết kế) · [chi tiết](tasks/T-127-ai-council.md)
- T-089 Luồng giao code của chat: worktree riêng ngay khi mở chat (mang file sửa dở sang, cài thư viện khi cần, tự dọn worktree rỗng) → nút Push + mở PR trong mục Changes (số dòng đã đổi và nút gộp ở máy do T-372.6 làm) → theo dõi PR và tự sửa CI, xung đột, review (gộp T-009) → merge → dọn worktree; lõi quản lý cho mọi CLI (ADR 0007); size L, tách việc con khi bắt đầu · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-392 Dự án mở qua liên kết (junction) trỏ vào thư mục con của repo: tab Changes không mở được VS Code và thừa một dòng "latest edit"; lõi `git/snapshot.ts::repoTopAs` tính sai thư mục gốc. Hiếm gặp. Phát sinh T-372.4 · model: sonnet
- T-393 Chat tách nhánh xem lại được trong tab Changes cả thay đổi có từ trước lúc tách: lõi chép bản chụp file của chat gốc sang chat mới; cần quyết định có cho hoàn tác code về trước lúc tách không. Phát sinh T-372.4 · model: opus
- T-406 [kit] Test "đầu phiên fork mà sổ đang bận" (`scripts/todo-store.test.mjs`, T-318) đỏ chập chờn trên CI ở PR 667, chạy lại thì xanh, nên PR phải chờ thêm một lượt. Test nhả khoá sau 3 giây tính theo đồng hồ; đọc log lượt đỏ trước rồi mới sửa. Phát sinh T-372.16, user chọn 2026-12-30 · model: sonnet
- T-374 [kit] Test màn hình trên CI đỏ chập chờn: còn ca `main` a5c2ff48, nhóm phone, lượt CI 52113005510 lần 1, chưa đọc được log nên chưa biết test nào. Ca kẹt ở `fixtures.ts:128` đã sửa 2026-12-27 (`Ctrl+O` bấm trước khi giao diện vẽ xong nên mất). Thêm ca `split.spec.ts:58` (dòng nhắc `cd` trong terminal không hiện sau 20 giây), nhóm studio-2, PR 627, lượt CI 52252767808 lần 1; chạy lại thì xanh, ở máy xanh. Tìm nguyên nhân, không nới hạn chờ. User chọn 2026-12-27 Thêm ca `core-exit.spec.ts:7`, nhóm studio-1, PR 630, lượt CI của 41fcfa82: nút Continue không hiện sau 30 giây; ở máy đang tải nặng thì đỏ 1 trong 2 lần nhưng ở bước khác (Studio không thấy lõi đã tắt trong 20 giây). Thêm ca `chat-list.spec.ts` "Preview: each project has its own page", nhóm studio-1, PR 648, lượt CI 52477111729 lần 1: trang trong khung Preview không mở sau 20 giây; chạy lại thì xanh, ở máy xanh. Thêm hai ca test lõi đỏ rồi xanh khi chạy lại, `main`, lượt CI 52597227020 lần 1: `sessions/coreSync.test.ts` "a copy of the whole chat after that…" (nhóm 1/3, AI giả không trả lời trong 1 giây) và `backends/agy/agy.test.ts` "Google out of capacity: the check stops at the second refusal…" (nhóm 3/3, mất 475 ms trong khi test đòi dưới 350 ms). · model: opus
- T-391 [kit] Test `ai-list.spec.ts` (ca "an AI the core lists") lúc xanh lúc đỏ, có thể làm CI của việc khác đỏ oan: test tắt ngang Studio sau 7 giây, còn trang có thể mất hơn 16 giây mới ghi xuống đĩa (`coreSync.ts`), nên chat khôi phục từ lõi không biết AI của lượt cũ. Đo ở máy 2026-12-28 trên `main` 9933f02a: đỏ 1 / xanh 4 (dòng 91). Xem cả lỗi thật phía sau: sau khi app bị tắt ngang, chat mất tên AI (phát sinh từ T-367.8, user chọn 2026-12-28) · model: sonnet
- T-375 [kit] Sửa bốn lỗi của cổng merge PR (`pr-merge.mjs`, `pr-review.mjs`): đọc nhầm lượt CI cũ, báo sai nguyên nhân khi AI soát hỏng, chặn nhầm PR gỡ lỗi, soát quá 2 vòng mà không hỏi user; gộp T-371, T-360, T-368 · model: opus · [chi tiết](tasks/T-375-merge-gate.md)
- T-300 Codex không biết vì sao một lần sửa file hay chạy lệnh bị từ chối (luật deny, chặn cứng): `packages/core/src/backends/codex/index.ts` chỉ trả `decline`, Codex hiểu là user từ chối. T-274 đã gửi lý do qua `turn/steer` (`tellWhy`), nhưng chỉ cho ca file đổi trong lúc thẻ chờ; xét mở cho các ca còn lại mà không khiến Codex thử lại lệnh bị cấm. Phát sinh T-274 · model: opus
- T-301 Kiểm agy thật khi có lại hạn mức (khoảng 2027-01-01) và sửa chỗ hỏng: trước hết là bảo mật, công cụ tìm chữ của agy có thể đọc `.env` mà không hỏi (T-356); rồi 3 ca file đổi lúc thẻ chờ, số context và nút nén phiên; gộp T-346, T-356 · model: opus · [chi tiết](tasks/T-301-agy-live-checks.md)
- T-325 Lõi gọi `git rev-parse` lặp nhiều: khoảng 129 trong 270–320 lệnh git của `splitOnWrite.test.ts`, mỗi lần mở git mất ~0,24 giây khi máy bận. Đo trên app trước (một lượt chat thật tốn bao nhiêu lệnh, bao nhiêu giây); đáng thì mới gộp hay nhớ kết quả. Phát sinh T-273 (PR 506), user chọn 2026-12-25 · model: sonnet
- T-398 Thẻ duyệt kế hoạch vẽ thanh tiến độ đứng yên ở 8% (`ChatPane.tsx`, `<div className="progress">`), không phải số thật: bỏ thanh, hoặc nối với tiến độ thật; chọn khi làm (phát sinh từ T-396, user chọn 2026-12-29) · model: sonnet
- T-407 Một việc vắng mặt xấu chặn được mọi việc sau: AI tạo thư mục tên kết thúc bằng dấu chấm (`a.`) trong nhà sandbox thì `silence-sandbox clean` không xoá được, nên từ chối chạy việc kế (dữ liệu không lọt). Dùng lại `tree::erase` (`native/sandbox/src/win/tree.rs`) cho `home.rs`. Phát sinh T-280.15, user chọn 2026-12-30 · model: opus
- T-408 Đổi tài khoản AI trong sandbox từ Studio: nút đăng nhập chỉ hiện khi chưa đăng nhập, nên tài khoản hết hạn mức thì phải đăng xuất bằng lệnh. Phát sinh T-280.15, user chọn 2026-12-30 · model: opus
- T-409 Cài lại sandbox khi thùng rác có cây thư mục AI tạo: đường dẫn dài quá 32.767 ký tự thì `install` báo lỗi mãi, thư mục rất rộng thì xoá chậm (`native/sandbox/src/win/tree.rs` → `erase`, `all_of`). Hiếm gặp. Phát sinh T-280.15, user chọn 2026-12-30 · model: opus
- T-410 [kit] Test lõi để lại thư mục `core-repo-*`, `fake-repo-*` trong thư mục dữ liệu thật `%LOCALAPPDATA%\silence\worktrees` (115 cái, 2026-12-30): cho test ghi vào thư mục tạm, rồi dọn số đã có sau khi user đồng ý. Phát sinh T-280.15, user chọn 2026-12-30 · model: sonnet
- T-411 Dọn file `%LOCALAPPDATA%\silence\spike-sbx.pwd` còn sót từ phép thử sandbox 2026-11-15 (theo tên có thể là mật khẩu, chưa mở xem): kiểm còn tài khoản hay code nào dùng không, rồi hỏi user trước khi xoá. Phát sinh T-280.15, user chọn 2026-12-30 · model: sonnet

## Ideas

<!-- Chưa chắc có làm. Gồm cả Icebox (gọt 2026-12-04): việc cho sau khi Studio dùng được hằng ngày, và kit trùng với việc 5ilence tự làm (điều phối chat, worktree) nên ưu tiên làm trong sản phẩm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-186 Taint dễ chịu hơn: chỉ taint chat cha khi AI con của `delegate` thật sự đã đọc nội dung ngoài (giờ câu trả lời `delegate` luôn taint nên chat nhờ review một lần thì mọi lệnh shell sau đều hỏi), và cho user thấy/bỏ trạng thái này (giờ chỉ rewind/fork); sửa `docs/security/` cần user đồng ý; mở lại khi thấy phiền thật (phát sinh T-162)
- T-136 Giao AI khác viết code (đợt 2 ADR 0007: `delegate` quyền `edit`/`shell`, khoá ghi, cổng kiểm); mở lại khi quota master hết thường xuyên, cần sửa song song theo worktree, hoặc việc dài làm đầy ngữ cảnh master; cây chat cha–con ở lịch sử đã thuộc T-372.3, T-372.7 (ý tưởng ShanFlow) · [thiết kế sẵn](tasks/archive/T-103-multi-ai/T-103.6-delegate-edit.md)
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004
- T-024 [kit] Sổ ghi chat nào giữ worktree nào: lời báo có tên chat và việc đang làm, phiên con ghi đúng mã của nó, tự bỏ mục của worktree đã xoá, có lệnh nhả thư mục của chat đã đóng; gộp T-025, T-026, T-076 · model: opus · [chi tiết](tasks/T-024-worktree-owner-book.md)
