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

Mã tiếp theo: T-124

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->







## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->

- T-103 Đa AI: các AI tự giao việc cho nhau (Claude, Codex, agy), [ADR 0007](../docs/adr/0007-multi-ai-orchestration.md) · [chi tiết](tasks/T-103-multi-ai/README.md)


## Later

<!-- Không xếp thứ tự. Việc mới mặc định vào đây. Lên Next chỉ khi giải chỗ đau đã gặp khi dùng Studio trong 2 tuần gần nhất. -->

- T-120 Bỏ cờ cũ `restore_files` của `session.rewind` ở lõi và protocol (Studio không dùng nữa từ T-103.14; phát sinh T-103.14)
- T-121 Giữ nút "Undo rewind" khi mở lại chat: Studio đọc bản ghi `rewind` cuối trong `chat.jsonl` (lõi vẫn hoàn tác được tới lượt kế; phát sinh T-103.14)
- T-112 Adapter Claude bỏ mất `Decision.interrupt` khi từ chối qua hook PreToolUse (chỉ `canUseTool` mang cờ này), nên "từ chối và dừng lượt" không dừng được Claude; hướng: hook trả `continue: false`, chạy thử thật trước (phát sinh T-103.9)
- T-113 Cho Codex công cụ `submit_plan` của lõi qua `dynamicTools`, thay cho lấy câu trả lời cuối của lượt Plan làm plan (phát sinh T-103.9)
- T-114 `reopen.test.ts`, `worktrees.test.ts` (lõi, chạy git thật) quá hạn 5 giây khi máy tải nặng, chạy riêng thì xanh: nới `timeout` cho hai file (phát sinh T-103.9)
- T-110 Nút Dừng không dừng ngay: bấm lúc Claude vừa khởi động thì lượt treo "Stopping…" hơn 1 phút, agent vẫn xin quyền tiếp; lượt chỉ hết (`interrupted`) sau khi từ chối các thẻ quyền. Chưa rõ nguyên nhân (thấy khi thử T-103.10 trên Studio thật, 2026-12-05)
- T-111 `chat.jsonl` ghi lệnh bị từ chối thành `tool {name: "tool", summary: "tool"}`, mất tên lệnh (vd `shell git status`); sửa `toChat`/`toolSummary` cho nhánh deny (phát sinh T-103.10, lỗi của T-103.4)
- T-107 Thẻ duyệt cũ hết hạn khi CLI sập hoặc khởi động lại (học từ free-claude-code) · [chi tiết](tasks/T-107-stale-approval-on-cli-restart.md)
- T-105 Spec quyền `docs/security/permissions.md` theo ADR 0007 Decision 1: chế độ Manual/Auto mờ với CLI không gửi được yêu cầu duyệt sang lõi, cảnh báo "chặn cứng không áp được"; làm cùng T-103, sửa `docs/security/` cần user đồng ý (phát sinh T-104) · blocked-by: T-102
- T-101 Huy hiệu PR (mở / xung đột / merge, số PR) gắn vào từng chat ở thanh bên, như Claude desktop · [chi tiết](tasks/T-101-chat-pr-badge.md)
- T-089 Tách worktree khi chat cũ còn sửa dở sau khi tắt app; worktree do lõi quản lý cho mọi CLI, không dùng worktree riêng của Claude SDK (ADR 0007) · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-109 Explorer tự cập nhật cây và nhãn git khi file đổi (theo dõi thư mục như VS Code); thay phần đọc lại ở các mốc của T-086 (phát sinh T-085/T-086)
- T-087 Lưu file từ khung xem code (giờ chỉ đọc); cần quyết định sản phẩm: lưu thẳng hay qua diff + audit (phát sinh T-084)
- T-100 Studio chạy từ worktree (`npm run studio` trong `.claude/worktrees/…`) nạp `@silence/core` từ `node_modules` của thư mục chính, tức lõi cũ của `main` đang checkout, nên thử tính năng lõi trên worktree cho kết quả sai (vd T-099: shell khởi động lại mỗi lần đổi chat). Hướng: main ưu tiên lõi của chính checkout, hoặc cảnh báo khi phiên bản lõi khác renderer (phát sinh T-099, đã thấy trên app)
- T-082 Cây file theo worktree của chat khi chat bị tách (hôm nay `fs.tree` dùng thư mục đã mở, terminal chạy trong worktree; phát sinh T-031, suy từ code, chưa thử trên app)
- T-083 Test lõi `worktrees.test.ts` "splits when the first chat left uncommitted changes…" đôi khi quá 5 s khi chạy cả bộ (chạy riêng xanh): nới timeout hoặc làm nhẹ (phát sinh T-031)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)
- T-007 2.2 Lõi sống ở khay khi đóng cửa sổ; tự chạy cùng hệ điều hành (tuỳ chọn); việc của mọi CLI (Claude, Codex, agy) chạy nền tiếp khi đóng cửa sổ

<!-- [kit]: tối đa 1 PR mỗi tuần, gom nhiều mục vào một PR; chỉ làm mục tiết kiệm được thời gian đo được (vd /context trước và sau). -->

- T-073 [kit] Làm gọn kit sau đóng băng: tách `todo/SKILL.md` thành lõi + file tham chiếu, chuyển phần CI/git của `AGENTS.md` sang skill `task-git`; đo trước bằng `/context`
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md)
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-108 [kit] Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận"
- T-119 Test lõi chạy git hay quá hạn 5 giây khi chạy cả bộ trên máy này (10/340 đỏ khi làm T-118; chạy riêng với hạn 60 giây thì xanh)
- T-122 Báo cho AI cha ở lượt kế rằng việc nó giao (`dispatch`) đã chết khi lõi khởi động lại ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md) Decision 5; T-103.12 chỉ ghi `dispatch_end {ok: false}`), làm cùng delta lượt sau của T-103.5 · blocked-by: T-103.5
- T-123 Điền bù `chat.jsonl` cho Codex/agy sau restart giữa lượt: cài `Backend.history` (Codex `thread/read`/`thread/resume`, agy `session/load` replay); hiện lượt dở của hai CLI này chỉ đóng `lost` (T-103.12)

## Ideas

<!-- Chưa chắc có làm. Gồm cả Icebox (gọt 2026-12-04): việc cho sau khi Studio dùng được hằng ngày, và kit trùng với việc 5ilence tự làm (điều phối chat, worktree) nên ưu tiên làm trong sản phẩm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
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
- T-036 [kit] Chat mở lại (đổi model, mã phiên mới) vẫn được nhận là cùng chat chủ worktree · [chi tiết](tasks/T-036-chat-reopen-identity.md)
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
