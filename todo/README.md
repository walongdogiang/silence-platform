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

Mã tiếp theo: T-183

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->












## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->



## Later

<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->
- T-180 Tìm kiếm toàn văn mọi chat: tìm trong câu hỏi của user và câu trả lời của AI (đọc `chat.jsonl` của lõi), kể cả chat đã lưu trữ; bấm kết quả mở chat và cuộn tới đúng đoạn. Hôm nay ô tìm ở lịch sử chỉ khớp tiêu đề + dòng xem trước (`ChatHistoryPanel.tsx`) (ý tưởng ShanFlow, 2026-12-09)
- T-181 Side chat hỏi nhanh: hỏi về chat đang chạy ở khung bên cạnh, chỉ đọc, không ghi vào chat chính, không ngắt lượt đang chạy; tuỳ chọn "trả lời ngắn, lời thường" (ý tưởng ShanFlow, 2026-12-09)
- T-182 Tìm hiểu điều khiển từ điện thoại qua Remote Control của app Claude (và ChatGPT cho Codex) với phiên chạy bằng Agent SDK, như ShanFlow làm; nếu dùng được thì có thể thay T-014–T-017 (WebSocket, PWA, đẩy thông báo, Tailscale). Kết luận + đề xuất, chưa code; tra tài liệu Claude bằng `/search-claude` (ý tưởng ShanFlow, 2026-12-09)
- T-179 Xem và dừng AI con của `delegate`: chat con hiện thu gọn dưới chat cha ở thanh bên (xong thì tự ẩn), mở ra xem diễn biến, nút dừng riêng; làm trước hoặc cùng T-136; thẻ duyệt trước khi giao chỉ dùng khi AI con được sửa code, review chỉ đọc vẫn tự chạy. Lên Next khi ghi được 2–3 lần muốn xem/dừng AI review (ý tưởng ShanFlow, 2026-12-09)
- T-178 Gửi tin ngay khi lượt trước vừa xong vẫn chờ ~3 s: lõi chờ chụp cuối lượt trước + so sánh (`closeTurn`) trước khi ghi bản ghi `user` (thứ tự `chat.jsonl` cho rewind/fork, `buildDelta` cần `turn_files`). Đo 2026-12-09 (repo 621 file, AI giả): gửi liền 3.3 s, gửi sau khi nghỉ 4 s 0.2–0.6 s. Hướng: ghi `turn_end` trước rồi `turn_files` sau, hoặc dùng cây của chụp cuối lượt làm điểm đầu lượt kế khi không có gì đổi; số thật ở audit `closing_wait_ms`. Lên Next khi thấy hay gửi liên tiếp (phát sinh T-163)
- T-177 Bảng chú ý nhiều chat: thanh tiêu đề đếm "n chờ bạn · n đang chạy · n đã dừng" cho cả workspace, bấm ra danh sách chat gần đây kèm câu AI đang hỏi; dòng chat ở lịch sử ghi lý do chờ (câu hỏi của AI) thay vì chỉ chấm, thẻ quyền / duyệt plan thì không ghi chữ; sửa spec `docs/frontend/status.md` + rule frontend cùng PR. Lên Next khi thấy phải mở từng chat chỉ để biết chat nào chờ (ý tưởng từ ShanFlow, 2026-12-09)
- T-172 Sửa lịch sử chat Claude hỏng trước khi mở lại: bỏ khối chữ rỗng và ảnh base64 quá lớn (~7 MB) làm API từ chối, để chat không chết vĩnh viễn; báo user số chỗ đã sửa (ý tưởng từ ShanFlow, 2026-12-09)
- T-173 Kiểm AI sẵn sàng trước khi giao việc / review: phân biệt chưa cài, chưa đăng nhập, hết quota và báo lý do rõ thay vì lỗi chung; mở rộng phần bỏ qua AI hết quota đã có ở T-133 (ý tưởng từ ShanFlow, 2026-12-09)
- T-174 Commit message do AI viết khi gộp worktree: thay `5ilence: <tên chat>` (`packages/core/src/worktrees/worktrees.ts` → `mergeWorktree`) bằng message Conventional Commits viết từ diff + tên chat qua lời gọi Claude một lần sẵn có (như `lessons`); lỗi thì quay về message cũ (2026-12-09)
- T-175 Tab Browser cho user xem trang agent đang lái và giành lái, chọn một phần tử trên trang để chỉ cho agent ("sửa nút này"); giữ tường chỉ localhost của T-152 (ý tưởng từ ShanFlow, 2026-12-09) · blocked-by: T-152
- T-176 Đo rồi mới làm (ý tưởng từ ShanFlow, 2026-12-09): (1) tỉ lệ mất cache prompt ở trang Số liệu trên vài chat dài, chỉ làm cảnh báo mất cache / compact khi rảnh nếu tỉ lệ cao; (2) kiểm bấm Dừng khi AI chưa làm gì có trả tin về ô soạn không; (3) kiểm câu trả lời dở có được giữ khi Dừng / lõi chết không. Ra việc mới cho phần thiếu
- T-170 Lên pnpm 11/12 (repo ghim 10.28.2 ở `packageManager`): đổi `onlyBuiltDependencies` trong `pnpm-workspace.yaml` sang `allowBuilds`, kiểm lại cài sạch, Electron, terminal (node-pty), e2e và CI; không gấp, pnpm 10 vẫn chạy (sau T-169, 2026-12-09)
- T-164 Walkthrough có bằng chứng: cuối mỗi việc agent nộp bản tóm tắt (đã đổi gì, đã kiểm gì) kèm bằng chứng (kết quả test, ảnh chụp / bản ghi trình duyệt từ T-152), hiện như banner Duyệt plan, user bình luận lên đó để agent sửa tiếp; học từ Artifacts của Antigravity (phản biện 2026-12-09) · blocked-by: T-152
- T-161 Luật `never_remember` (`default_policy.yaml`) không được lõi TS dùng: thẻ hỏi vẫn có "Luôn cho phép" cho `SECRET_READ`, `FS_DELETE`, `GIT_DESTRUCTIVE`… và luật allow vẫn phủ chúng (trừ đỏ), trong khi `docs/security/permissions.md` nói luôn hỏi lại; quyết định sản phẩm có bỏ nút với các mã này không; sửa `docs/security/` cần user đồng ý (phát sinh T-152.1). Khi làm, xét thêm: "Luôn cho phép" theo tiền tố lệnh (vd `npm run test`) trong phạm vi lượt/chat, và danh sách mã không bao giờ cho nhớ (ý tưởng từ ShanFlow, 2026-12-09)
- T-162 Taint hết khi sang lượt mới (`manager.ts` đặt lại `tainted` mỗi lượt) trong khi nội dung bị nhiễm vẫn nằm trong lịch sử chat, nên lượt sau lệnh shell không còn bị hỏi; cân nhắc giữ taint theo chat hoặc tới khi user xác nhận; sửa `docs/security/` cần user đồng ý (phát sinh T-152.1)
- T-167 [kit] Dọn worktree xét PR đã merge: luật "không có commit ngoài `origin/main`" (skill `todo` → Dọn worktree) không bao giờ đạt khi PR squash merge, nên worktree đã xong không được tự dọn (2026-12-09: 8 worktree đã merge, sạch, vẫn nằm lại)
- T-168 [kit] `scripts/pr-merge.mjs` chạy từ trong worktree của việc thì bỏ qua xoá nhánh/worktree ("skipping local delete") → worktree nằm lại; gỡ worktree từ thư mục chính sau khi merge, Windows khoá thư mục (phiên đang đứng trong đó) thì báo rõ để dọn sau
- T-160 [kit] Pha design của skill `todo`: quyết định kiến trúc / bảo mật / khó hoàn tác thì tự chạy phản biện độc lập (subagent chỉ nhận bài toán + dữ kiện, phần "Phản biện độc lập" của `/phan-bien`) trước cổng duyệt, thay vì chờ user bảo "rà lại" nhiều lần (T-152: 3 lần tự rà vẫn sót 2 lỗ, phản biện độc lập tìm ra)

- T-127 Hội đồng AI 2 vòng cho quyết định thiết kế: ý kiến độc lập + phê bình chéo ẩn danh, bất đồng lên user; khi làm, thêm dòng tiến độ nhóm AI "3 done · 1 running · 1 queued" (ý tưởng ShanFlow) · [chi tiết](tasks/T-127-ai-council.md) · blocked-by: T-103.8
- T-124 Hiện tên AI (Claude/Codex/agy) dưới câu trả lời khi chat đã dùng hơn một AI; lõi gửi kèm CLI trong sự kiện chat (phát sinh T-103.5)
- T-143 Bấm Dừng giữa hai vòng tự sửa (verify) hoặc lúc review đưa lỗi cho agent có thể để lại cờ "interrupted" của adapter cho lượt sau (`s.sent` vẫn bật khi CLI đang rảnh); suy từ code, chưa gặp thật (phát sinh T-110)
- T-144 `docs/security/permissions.md` mục Stop còn nói "Engine": viết lại theo lõi TS (từ chối thẻ đang chờ và mọi lệnh sau Dừng, T-110); sửa `docs/security/` cần user đồng ý (phát sinh T-110)
- T-105 Spec quyền `docs/security/permissions.md` theo ADR 0007 Decision 1: chế độ Manual/Auto mờ với CLI không gửi được yêu cầu duyệt sang lõi, cảnh báo "chặn cứng không áp được"; làm cùng T-103, sửa `docs/security/` cần user đồng ý (phát sinh T-104) · blocked-by: T-102
- T-101 Huy hiệu PR (mở / xung đột / merge, số PR) gắn vào từng chat ở thanh bên, như Claude desktop · [chi tiết](tasks/T-101-chat-pr-badge.md)
- T-089 Luồng giao code của chat: worktree riêng ngay khi mở chat (mang file sửa dở sang, cài thư viện khi cần, tự dọn worktree rỗng) → nút Push + mở PR (repo không có remote thì gộp ở máy) → theo dõi CI → merge → dọn worktree; lõi quản lý cho mọi CLI (ADR 0007); size L, tách việc con khi bắt đầu · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-087 Lưu file từ khung xem code (giờ chỉ đọc); cần quyết định sản phẩm: lưu thẳng hay qua diff + audit (phát sinh T-084)
- T-082 Cây file theo worktree của chat khi chat bị tách (hôm nay `fs.tree` dùng thư mục đã mở, terminal chạy trong worktree; phát sinh T-031, suy từ code, chưa thử trên app)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)
- T-007 2.2 Lõi sống ở khay khi đóng cửa sổ; tự chạy cùng hệ điều hành (tuỳ chọn); việc của mọi CLI (Claude, Codex, agy) chạy nền tiếp khi đóng cửa sổ

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-157 Hook git `post-merge` trong `.githooks/`: sau `git pull`, nếu `package.json`, `pnpm-lock.yaml` hoặc `pnpm-workspace.yaml` đổi thì tự chạy `pnpm install` (báo một dòng; Studio đang mở làm cài lỗi thì báo đóng Studio rồi chạy lại). Thư mục chính hay quên cài thư viện mới (vd Playwright sau T-151). Đụng `.githooks/` (nhóm hỏi user: user đã đồng ý thêm vào Later 2026-12-08); cân nhắc thêm `post-rewrite` cho `pull --rebase`
- T-158 [kit] Skill dự án "chạy/kiểm Studio" (Playwright, `docs/testing-e2e.md`) để skill `run` có sẵn của Claude Code chọn Playwright thay vì tự mở app hay điều khiển máy; thêm hook chặn computer use với Studio chỉ khi Claude vẫn dùng sai chỗ từ lần thứ hai (phát sinh T-154)
- T-135 [kit] Mẫu thẻ việc (`.claude/skills/todo/cards.md`, thẻ Việc tiếp theo và đề xuất) thêm mục **Cách giải quyết** (làm thế nào, mỗi bước một câu đời thường) và viết giọng nghiệp vụ như nhân viên báo cáo sếp, kỹ thuật chỉ nhắc sơ; gần T-077 (luật viết câu trả lời). User góp ý 2026-12-06 trên thẻ T-103.6
- T-128 [kit] Skill `todo` gọi "Hội đồng AI" (T-127) ở cổng thiết kế khi có ≥ 2 phương án (làm sau khi hết khoá kit; phát sinh T-103.8)
- T-073 [kit] Làm gọn kit sau đóng băng: tách `todo/SKILL.md` thành lõi + file tham chiếu, chuyển phần CI/git của `AGENTS.md` sang skill `task-git`; đo trước bằng `/context`
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md)
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-108 [kit] Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận"
- T-122 Báo cho AI cha ở lượt kế rằng việc nó giao (`dispatch`) đã chết khi lõi khởi động lại ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md) Decision 5; T-103.12 chỉ ghi `dispatch_end {ok: false}`), làm cùng delta lượt sau của T-103.5 · blocked-by: T-103.5

## Ideas

<!-- Chưa chắc có làm. Gồm cả Icebox (gọt 2026-12-04): việc cho sau khi Studio dùng được hằng ngày, và kit trùng với việc 5ilence tự làm (điều phối chat, worktree) nên ưu tiên làm trong sản phẩm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-136 Giao AI khác viết code (đợt 2 ADR 0007: `delegate` quyền `edit`/`shell`, khoá ghi, cổng kiểm); mở lại khi quota master hết thường xuyên, cần sửa song song theo worktree, hoặc việc dài làm đầy ngữ cảnh master; khi làm, xét cây chat cha–con ở lịch sử, gập lại thì hiện trạng thái nặng nhất (lỗi > chờ > chạy) (ý tưởng ShanFlow) · [thiết kế sẵn](tasks/archive/T-103-multi-ai/T-103.6-delegate-edit.md)
- T-009 3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../docs/adr/0003-pr-watch.md), [spec](../docs/pr-watch.md)); việc sửa giao được cho CLI bất kỳ qua `delegate` ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native
- T-010 3.2 Việc theo lịch/sự kiện, chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù
- T-011 3.3 Container cho job không người trông
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-014 4.1 Kênh WebSocket của API lõi (loopback + token)
- T-015 4.2 Renderer chạy trên web, PWA cho điện thoại
- T-016 4.3 Thông báo đẩy, duyệt lệnh rủi ro từ xa; thông báo phát từ lõi (cổng quyền chung) cho mọi CLI, không dựa vào hook riêng của Claude
- T-017 4.4 Hướng dẫn `tailscale serve`
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004
- T-023 [kit] Chống các chat đụng nhau (phần 2): nhật ký sửa file, hỏi khi sửa trùng file · [chi tiết](tasks/T-023-file-activity-warn.md)
- T-024 [kit] Lời báo hook chủ worktree: chat chủ đang làm T-xxx nào + tên chat dễ nhận ra · [chi tiết](tasks/T-024-owner-msg-context.md)
- T-025 [kit] Phiên con dùng đúng mã phiên của chính nó · [chi tiết](tasks/T-025-side-session-id.md)
- T-026 [kit] Sổ chủ worktree tự bỏ mục của worktree đã bị xoá · [chi tiết](tasks/T-026-stale-worktree-owner.md)
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
