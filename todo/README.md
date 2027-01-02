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

Mã tiếp theo: T-444

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->


## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->

- T-437 5ilence có đăng nhập riêng cho mọi AI, không chạy bằng đăng nhập của terminal nữa; đổi bên này không đổi bên kia, thêm được tài khoản trùng với terminal · [chi tiết](tasks/T-437-own-logins/README.md)
- T-443 Ghi góp ý về 5ilence ngay trong app khi thấy tính năng chưa ổn; kho thông tin về 5ilence để AI đọc và trả lời "chạy sao, có chưa" · [chi tiết](tasks/T-443-feedback-notes-and-product-help.md)
- T-435 Worktree theo quy định của dự án (`CLAUDE.md` / `AGENTS.md`), không quy định thì ở thư mục chính như Claude desktop; đặt ở `.5ilence/worktrees`, có tên dễ hiểu; vẫn giữ mức Auto. User chọn 2027-01-02 · [chi tiết](tasks/T-435-worktree-by-project-rules/README.md)
- T-418 Mỗi chat dùng tài khoản riêng, chat mới lấy tài khoản mặc định đặt trong Settings; Codex tách khỏi đăng nhập của terminal · blocked-by: T-437 · [chi tiết](tasks/T-418-account-per-chat/README.md)
- T-419 AI dự phòng tự làm tiếp khi AI của chat hết hạn mức: chọn AI, model, effort, tài khoản trong Settings, mặc định tắt · blocked-by: T-418 · [chi tiết](tasks/T-419-auto-backup-ai.md)
- T-136 Giao AI khác viết code: xin user một lần trước khi bắt đầu, **luôn** sửa trong thư mục riêng, xem thay đổi trước khi gộp; chạy nền, xong thì đưa kết quả vào lượt đang chạy hoặc tự mở lượt mới (học từ ShanFlow; user chọn đưa lên từ Ideas 2026-12-31; khi thiết kế phải sửa ADR 0007 Decision 4: AI chính tự viết code) · model: opus · [thiết kế sẵn](tasks/archive/T-103-multi-ai/T-103.6-delegate-edit.md)





## Later



- T-439 Codex, agy và AI thêm qua ACP hỏi user bằng thẻ câu hỏi giữa lượt như Claude: nay chỉ Claude có (`AskUserQuestion` trong `backends/claude/toolMap.ts`), AI khác phải kết thúc lượt rồi hỏi bằng chữ. Hướng: công cụ của lõi dùng lại `SessionManager.askQuestion`. Làm trước T-440, T-441. User chọn 2027-01-02, rà ở chat thiết kế T-435
- T-440 Gộp worktree bị từ chối vì lý do khác xung đột (thư mục chính ở nhánh khác, commit hỏng…), hoặc xoá chat mà worktree còn việc dở: thêm nút nhờ AI xử lý; nay chỉ hiện chữ bảo user tự làm (`components/Worktree.tsx`, `KeptWorktreeToast.tsx`). User chọn 2027-01-02, rà ở chat thiết kế T-435
- T-441 AI đề xuất review khi thấy thay đổi rủi ro dù nhỏ; giữ ngưỡng 3 file / 100 dòng của review tự động (`review/auto.ts::shouldReview`), sửa lời dặn `delegateHint` nay chỉ cho review khi user nhờ. User chọn 2027-01-02, rà ở chat thiết kế T-435
- T-426 AI có thể thiếu lời nhắc kiểm tra lệnh dở sau khi hết hạn mức: bấm Try again, bấm Stop lúc tin chưa kịp gửi, rồi gửi tin khác thì tin đó đi đường gửi nhanh, không kèm `limitNote`. Nguyên nhân: `startTurn` xoá `s.quotaOut` trước khi tin được gửi (`packages/core/src/sessions/manager.ts`, `quick`). Hiếm; AI soát PR 701 nêu, chưa tái hiện. Phát sinh T-415.1, user chọn 2027-01-01 · model: opus
- T-427 Tin từ điện thoại đang chờ lúc chat hết hạn mức vẫn phải bấm **Send now**, kể cả sau khi chat đã tự chạy tiếp (`holdWaiting` ở `packages/core/src/sessions/manager.ts`). Cần quyết định sản phẩm: có tự gửi sau khi chat chạy tiếp xong không. Phát sinh T-415.1, user chọn 2027-01-01 · model: opus
- T-423 [kit] Bài e2e "Background tasks" (`chat-overview.spec.ts:112`) đỏ thất thường trên CI: mục không mất sau `background([])` (PR #695, ở máy 3/3 đạt)
- T-208 `gh issue view`, `gh pr view`, `gh api` đưa chữ người lạ viết (issue, PR, bình luận) vào model mà không taint chat (tầng `logged`, tự chạy). Cần quyết định sản phẩm: taint hết thì gần như mọi chat có PR bị hỏi lại; cân nhắc chỉ taint issue/bình luận của người ngoài repo. Phát sinh T-203 · model: opus
- T-428 Chat agy hết hạn mức mà lần hỏi giờ mở lại bị hỏng thì đứng chờ tới khi user mở Studio: lõi tự hỏi lại sau vài phút khi còn chat chờ ở `unknown` (`packages/core/src/sessions/limitTable.ts` → `UsageReads`, `limitWaits.ts`). Kiểm trước là `agy usage` đọc được với tài khoản thật. Phát sinh T-415.2, user chọn 2027-01-01 · model: opus
- T-430 [kit] Test "Verify runs agy in an empty folder" (`packages/core/src/accounts/verify.test.ts`) đỏ chập chờn trên CI ở PR 711: đọc `audit.jsonl` trước khi lõi ghi xong. Sửa: chờ tới khi có dòng `accounts.verify`. Phát sinh T-415.5, user chọn 2027-01-01 · model: opus
- T-432 [kit] Test "a job waits for a look that is still going on in the sandbox" (`packages/core/src/jobs/codex.test.ts`) đỏ chập chờn trên CI ở PR 721: `calls()` trong `jobs.testkit.ts` đọc `calls.jsonl` lúc file còn trống hoặc ghi dở nên `JSON.parse` lỗi. Sửa: bỏ qua dòng rỗng và dòng cuối chưa có xuống dòng. Phát sinh T-429 · model: opus
- T-433 [kit] Test "green checks → review → the writer's fix is checked again" (`packages/core/src/review/autoReview.test.ts`) đỏ chập chờn trên CI ở PR 715: helper `turn` chỉ chờ 15 giây mà máy CI chậm hơn. Sửa: chờ tới gần hạn của test (60 giây). Phát sinh T-429 · model: opus
- T-442 [kit] Cửa sổ thử app điện thoại sập trên CI (`page.routeWebSocket: Target crashed`, `apps/studio/e2e/phoneApp.ts` → `openPhone`) ở PR 739: 4 bài đỏ trong một lượt (`limit-continue` 2 bài, `replies`, `verify-account`), chạy lại thì xanh. Chưa rõ nguyên nhân: xem trace của lượt 53243194808, tìm thứ chung của 4 bài (hết bộ nhớ, GPU, thứ tự chạy) trước khi sửa. Phát sinh T-438, user chọn 2027-01-02 · model: opus
- T-431 [kit] Script soát PR che mất lỗi thật khi Claude hết hạn mức: nó báo cảnh báo "workspace has not been trusted" (dòng cuối của stderr) thay vì "hết hạn mức, mở lại lúc …". Hướng: `scripts/pr-review.mjs` → `runAi` đọc câu trả lời trong stdout (`is_error`, `api_error_status` 429, `result`) trước stderr. Gặp ở PR 716 · model: sonnet
<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->
- T-404 Ảnh trên app điện thoại chưa hiện số (tin đã gửi chỉ ghi "2 pictures"), dù lõi đã đánh số và AI đã được báo: hiện số và bấm để chèn `[Image #n]` như ở Studio (`apps/studio/src/renderer/imageNumbers.ts`, `apps/studio/src/remote/Add.tsx` → `Thumbs`). Phát sinh T-372.16, user chọn 2026-12-30 · model: opus
- T-403 Kiểm lại agy đúng lúc nó mất đăng nhập thì agy mất kết quả kiểm cũ: agy báo lỗi đăng nhập trong câu trả lời thường nên bài kiểm ghi `not_tried` thay vì `login`. Hướng: `backends/acp/notice.ts` nhận thêm câu báo này; ảnh hưởng việc một AI có được dùng tiếp không nên là mức Rủi ro. Suy từ code, chưa thấy thật. Phát sinh T-386, user chọn 2026-12-30 · model: opus
- T-402 Chat với agy thêm bằng lệnh (đầu nối chung `AcpBackend`): agy hết hạn mức thì câu báo hiện như câu trả lời thường, lõi không biết nó hết hạn mức. Hướng: dùng lại `quotaNotice` (`backends/acp/notice.ts`) để kết thúc lượt là `quota`, như đầu nối agy riêng. Đọc code thấy, chưa chạy thử. Phát sinh T-386, user chọn 2026-12-30 · model: opus
- T-401 Hiếm gặp, mất việc đang làm: Discard thư mục riêng của một chat đúng lúc chat đó được Fork thì bản fork mất thư mục và thay đổi; xét cả xoá chat cùng lúc Fork (`tidyWorktree`). Hướng: mọi đường vào thư mục (`sessions/manager.ts::open`) và đường xoá (`holding`) đi qua một khoá chung. Đọc code thấy, chưa tái hiện. AI soát PR 656 nêu, user chọn để riêng 2026-12-29 · model: opus
- T-395 Nút trả lời nhanh (T-390) có lúc bị từ chối dù vẫn đúng, không gửi nhầm gì: (1) thoát 5ilence ngay khi lượt vừa xong, lúc git chưa chụp xong, nên `turn_stop` và `backfill` không mang `replies`; (2) gửi tin rất nhanh sau câu trả lời rồi về sau rewind về đó, vì `startTurn` xoá `s.offer` trước khi `closeTurn` ghi `turn_end`. Sửa ở `packages/core/src/sessions/manager.ts` (`closeTurn`). AI soát PR 639 nêu, user chọn 2026-12-28 · model: sonnet
- T-384 Tên chat đã xoá còn trong danh sách khi app bị giết ngay sau khi xoá; mức Rủi ro, kế hoạch cần một AI riêng rà trước khi code (tách khỏi T-383, user chọn để sau 2026-12-30) · model: opus · [chi tiết](tasks/T-384-deleted-chat-name.md)
- T-380 Giới hạn token và số vòng cho chat thường: chạm mức thì AI dừng, báo đã làm tới đâu và hỏi có làm tiếp không; lõi tự đếm cho mọi AI (ý tưởng Quorum, user chọn 2026-12-28) · model: opus · [chi tiết](tasks/T-380-chat-limits.md)
- T-010 3.2 Hẹn giờ chạy việc (theo lịch hoặc sự kiện), chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù. Khi thiết kế xét chạy qua việc vắng mặt trong sandbox (T-280). User chọn đưa từ Ideas lên 2026-12-28 · model: opus
- T-389 Thẻ "Let {AI} work in this repo?" chỉ rõ file nào vừa đổi khi hỏi lại; nay thẻ liệt kê mọi file vì bản duyệt chỉ lưu mã băm, không lưu danh sách (phát sinh từ T-367.7, user chọn 2026-12-28) · model: opus
- T-337 Công cụ `Workflow` của Claude chưa có dòng trong `toolMap.ts` nên nếu tài khoản có thì bị hỏi mỗi lần dùng: xem lệnh của AI con trong đó có qua hook không rồi mới bật hay tắt. Phát sinh T-331, user chọn 2026-12-25 · model: opus · [đo ở T-331](tasks/archive/T-331-claude-sdk-update.md)
- T-328 Khung bản mẫu trong Studio: AI đưa giao diện mẫu bấm thử được ngay cạnh chat, nhiều màn trên một bảng, user chỉ vào chỗ cần sửa rồi bình luận (như khung Artifact của app Claude); gộp T-175 (xem trang AI đang lái, giành lái, chọn phần tử để chỉ cho AI); liên quan T-164 · model: opus · [chi tiết](tasks/T-328-mockup-pane.md)
- T-287 Trang Away jobs: AI đề xuất 1–5 tiêu chí xong từ yêu cầu, user sửa hoặc đồng ý (thiết kế T-280, mục 8, chưa thuộc việc con nào). Phát sinh T-280.9 · model: opus
- T-364 Cài sandbox khi Studio chạy bằng quyền quản trị (hoặc máy tắt UAC): đóng Studio giữa chừng thì việc cài bị ngắt, mà trang ghi "đóng 5ilence vẫn chạy tiếp"; mở lại thì không thấy tiến độ, bấm cài tiếp có thể báo lỗi đang bận. Do bộ cài khi đó ghi tiến độ ra stdout của Studio, không ra file `progress-<pid>.jsonl` (`native/sandbox/src/win/install.rs` → `ask`, lõi `jobs/setup.ts` → `installUnderWay`). AI soát thấy ở PR 575, chưa tái hiện. Phát sinh T-286, user chọn 2026-12-27 · model: opus
- T-365 Khi đóng gói Studio phải kèm `silence-sandbox.exe` trong `resources`, nếu không máy mới không có nút cài sandbox: lõi tìm nó ở `process.resourcesPath` (`packages/core/src/jobs/sandbox.ts` → `findInstaller`), chưa thấy cấu hình đóng gói nào chép nó vào. Làm cùng lúc dựng bản đóng gói. Phát sinh T-286, user chọn 2026-12-27 · model: sonnet
- T-434 Claude chạy bằng cách gọi thẳng CLI trên máy như Codex và agy, thay Agent SDK; thử trước xem CLI có cho 5ilence xét quyền mọi lệnh không, không được thì dừng. User chọn 2027-01-02 · model: opus · [chi tiết](tasks/T-434-claude-direct-cli.md)
- T-436 Xem có nên có thư mục `.5ilence` trong mỗi dự án, giữ skill, quy định và lệnh kiểm tra dùng chung cho mọi AI; chỉ kết luận, chưa code · blocked-by: T-435 · [chi tiết](tasks/T-436-project-folder-5ilence.md)
- T-412 Bản cài đặt Windows: cài 5ilence như app bình thường, không cần mã nguồn hay `pnpm`; làm cùng T-365. User chọn 2026-12-31 · model: opus · [chi tiết](tasks/T-412-windows-installer.md)
- T-188 [điện thoại, tạm ngưng] Đọc file từ điện thoại (`fs.*` từ xa, T-014 khoá): mở lại chỉ khi `workspace` bằng `cwd` của chat đang chạy và đường dẫn không khớp `isSecret`; làm khi app điện thoại có màn hình cần xem file (tách từ T-015, 2026-12-12)
- T-181 Side chat hỏi nhanh: hỏi về chat đang chạy ở khung bên cạnh, chỉ đọc, không ghi vào chat chính, không ngắt lượt đang chạy; tuỳ chọn "trả lời ngắn, lời thường" (ý tưởng ShanFlow, 2026-12-09)
- T-164 Walkthrough có bằng chứng: cuối mỗi việc agent nộp bản tóm tắt (đã đổi gì, đã kiểm gì) kèm bằng chứng (kết quả test, ảnh chụp / bản ghi trình duyệt từ T-152), hiện như banner Duyệt plan, user bình luận lên đó để agent sửa tiếp; học từ Artifacts của Antigravity (phản biện 2026-12-09)
- T-160 [kit] Hướng dẫn cho agent: skill `todo` tự phản biện và tra công cụ có sẵn trước khi đưa phương án, ghi ý user, gộp luật viết câu trả lời; `phan-bien` có chế độ chấm điểm; skill chạy/kiểm Studio bằng Playwright; nhắc khi chat lẫn việc và khi sửa trùng file chat khác; gộp T-071, T-077, T-092, T-108, T-158 (T-023) · model: opus · [chi tiết](tasks/T-160-design-reply-rules.md)

- T-127 Hội đồng AI 2 vòng cho quyết định thiết kế: ý kiến độc lập + phê bình chéo ẩn danh, bất đồng lên user; khi làm, thêm dòng tiến độ nhóm AI "3 done · 1 running · 1 queued" (ý tưởng ShanFlow); gộp T-128 (skill `todo` gọi hội đồng ở cổng thiết kế) · [chi tiết](tasks/T-127-ai-council.md)
- T-089 Luồng giao code của chat: worktree của chat (lúc nào tách: T-435; mang file sửa dở sang, cài thư viện khi cần, tự dọn worktree rỗng) → nút Push + mở PR trong mục Changes (số dòng đã đổi và nút gộp ở máy do T-372.6 làm) → theo dõi PR và tự sửa CI, xung đột, review (gộp T-009) → merge → dọn worktree; lõi quản lý cho mọi CLI (ADR 0007); size L, tách việc con khi bắt đầu · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-392 Dự án mở qua liên kết (junction) trỏ vào thư mục con của repo: tab Changes không mở được VS Code và thừa một dòng "latest edit"; lõi `git/snapshot.ts::repoTopAs` tính sai thư mục gốc. Hiếm gặp. Phát sinh T-372.4 · model: sonnet
- T-393 Chat tách nhánh xem lại được trong tab Changes cả thay đổi có từ trước lúc tách: lõi chép bản chụp file của chat gốc sang chat mới; cần quyết định có cho hoàn tác code về trước lúc tách không. Phát sinh T-372.4 · model: opus
- T-406 [kit] Test "đầu phiên fork mà sổ đang bận" (`scripts/todo-store.test.mjs`, T-318) đỏ chập chờn trên CI ở PR 667, chạy lại thì xanh, nên PR phải chờ thêm một lượt. Test nhả khoá sau 3 giây tính theo đồng hồ; đọc log lượt đỏ trước rồi mới sửa. Phát sinh T-372.16, user chọn 2026-12-30 · model: sonnet
- T-374 [kit] Test màn hình trên CI đỏ chập chờn: còn ca `main` a5c2ff48, nhóm phone, lượt CI 52113005510 lần 1, chưa đọc được log nên chưa biết test nào. Ca kẹt ở `fixtures.ts:128` đã sửa 2026-12-27 (`Ctrl+O` bấm trước khi giao diện vẽ xong nên mất). Thêm ca `split.spec.ts:58` (dòng nhắc `cd` trong terminal không hiện sau 20 giây), nhóm studio-2, PR 627, lượt CI 52252767808 lần 1; chạy lại thì xanh, ở máy xanh. Tìm nguyên nhân, không nới hạn chờ. User chọn 2026-12-27 Thêm ca `core-exit.spec.ts:7`, nhóm studio-1, PR 630, lượt CI của 41fcfa82: nút Continue không hiện sau 30 giây; ở máy đang tải nặng thì đỏ 1 trong 2 lần nhưng ở bước khác (Studio không thấy lõi đã tắt trong 20 giây). Thêm ca `chat-list.spec.ts` "Preview: each project has its own page", nhóm studio-1, PR 648, lượt CI 52477111729 lần 1: trang trong khung Preview không mở sau 20 giây; chạy lại thì xanh, ở máy xanh. Thêm hai ca test lõi đỏ rồi xanh khi chạy lại, `main`, lượt CI 52597227020 lần 1: `sessions/coreSync.test.ts` "a copy of the whole chat after that…" (nhóm 1/3, AI giả không trả lời trong 1 giây) và `backends/agy/agy.test.ts` "Google out of capacity: the check stops at the second refusal…" (nhóm 3/3, mất 475 ms trong khi test đòi dưới 350 ms). Thêm ca `chat-overview.spec.ts:112` "Background tasks…", nhóm studio-1, PR 677, lượt CI 52834576963 lần 1: phần Background tasks không biến mất sau 20 giây; chạy lại thì xanh. Bản test này đã gồm lần làm ổn định ở PR 676. · model: opus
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

- T-420 **Nên làm ngay khi có thể:** chạy 5ilence trên máy chủ Linux luôn bật, để làm việc từ điện thoại cả khi laptop tắt, cúp điện hay mất mạng; bước đầu là nghiên cứu và chạy thử · [chi tiết](tasks/T-420-always-on-server.md)
- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-186 Cho user thấy và bỏ trạng thái "chat đã đọc nội dung ngoài" (giờ chỉ rewind/fork); phần chỉ taint khi AI con thật sự đọc nội dung ngoài đã làm ở T-414. Sửa `docs/security/` cần user đồng ý; mở lại khi thấy phiền thật (phát sinh T-162)
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004
- T-024 [kit] Sổ ghi chat nào giữ worktree nào: lời báo có tên chat và việc đang làm, phiên con ghi đúng mã của nó, tự bỏ mục của worktree đã xoá, có lệnh nhả thư mục của chat đã đóng; gộp T-025, T-026, T-076 · model: opus · [chi tiết](tasks/T-024-worktree-owner-book.md)
