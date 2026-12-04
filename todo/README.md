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

Mã tiếp theo: T-109

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->



## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->

- T-103 Đa AI: các AI tự giao việc cho nhau (Claude, Codex, agy), [ADR 0007](../docs/adr/0007-multi-ai-orchestration.md) · [chi tiết](tasks/T-103-multi-ai/README.md)
- T-034 2.1e Xoá UI chỉ phục vụ Engine cũ · [chi tiết](tasks/T-034-remove-engine-ui.md) · blocked-by: T-033
- T-035 2.1f Xoá crates/, Cargo, job Rust trong CI, sửa docs · [chi tiết](tasks/T-035-remove-rust-crates.md) · blocked-by: T-034

## Later

<!-- Không xếp thứ tự. Việc mới mặc định vào đây. -->

- T-107 Thẻ duyệt cũ hết hạn khi CLI sập hoặc khởi động lại (học từ free-claude-code) · [chi tiết](tasks/T-107-stale-approval-on-cli-restart.md)
- T-105 Spec quyền `docs/security/permissions.md` theo ADR 0007 Decision 1: chế độ Manual/Auto mờ với CLI không gửi được yêu cầu duyệt sang lõi, cảnh báo "chặn cứng không áp được"; làm cùng T-103, sửa `docs/security/` cần user đồng ý (phát sinh T-104) · blocked-by: T-102
- T-106 Bảng Tên sản phẩm trong `docs/README.md` còn tả 5ilence Engine/Agent là Rust; sửa cùng T-035 (phát sinh T-104) · blocked-by: T-035
- T-101 Huy hiệu PR (mở / xung đột / merge, số PR) gắn vào từng chat ở thanh bên, như Claude desktop · [chi tiết](tasks/T-101-chat-pr-badge.md)
- T-089 Tách worktree khi chat cũ còn sửa dở sau khi tắt app; worktree do lõi quản lý cho mọi CLI, không dùng worktree riêng của Claude SDK (ADR 0007) · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-086 Nhãn git (M/A/U/D) cho mọi file trong Explorer như VS Code, không chỉ file của diff chat đang mở (phát sinh T-084)
- T-087 Lưu file từ khung xem code (giờ chỉ đọc); cần quyết định sản phẩm: lưu thẳng hay qua diff + audit (phát sinh T-084)
- T-088 Bỏ danh sách 40 file phẳng trong khung diff vì trùng Explorer (phát sinh T-084)
- T-100 Studio chạy từ worktree (`npm run studio` trong `.claude/worktrees/…`) nạp `@silence/core` từ `node_modules` của thư mục chính, tức lõi cũ của `main` đang checkout, nên thử tính năng lõi trên worktree cho kết quả sai (vd T-099: shell khởi động lại mỗi lần đổi chat). Hướng: main ưu tiên lõi của chính checkout, hoặc cảnh báo khi phiên bản lõi khác renderer (phát sinh T-099, đã thấy trên app)
- T-082 Cây file theo worktree của chat khi chat bị tách (hôm nay `fs.tree` dùng thư mục đã mở, terminal chạy trong worktree; phát sinh T-031, suy từ code, chưa thử trên app)
- T-083 Test lõi `worktrees.test.ts` "splits when the first chat left uncommitted changes…" đôi khi quá 5 s khi chạy cả bộ (chạy riêng xanh): nới timeout hoặc làm nhẹ (phát sinh T-031)
- T-023 [kit] Chống các chat đụng nhau (phần 2): nhật ký sửa file, hỏi khi sửa trùng file · [chi tiết](tasks/T-023-file-activity-warn.md)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-073 [kit] Làm gọn kit sau đóng băng: tách `todo/SKILL.md` thành lõi + file tham chiếu, chuyển phần CI/git của `AGENTS.md` sang skill `task-git`; đo trước bằng `/context`
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md) · blocked-by: T-033
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì tra công cụ đa AI có sẵn (T3 Code, Orca…) và CLI của cả ba hãng (Claude qua `/search-claude`, Codex, agy) trước khi đưa phương án, để không làm lại thứ đã có ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md); viết lại 2026-12-03, trước đây đối chiếu danh mục clone desktop)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004, T-035
- T-007 2.2 Lõi sống ở khay khi đóng cửa sổ; tự chạy cùng hệ điều hành (tuỳ chọn); việc của mọi CLI (Claude, Codex, agy) chạy nền tiếp khi đóng cửa sổ · blocked-by: T-035
- T-008 2.3 Hàng đợi theo quota, dừng việc nền khi gần hết quota (giới hạn + hàng đợi cơ bản đã có ở 1.11) · blocked-by: T-035
- T-009 3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../docs/adr/0003-pr-watch.md), [spec](../docs/pr-watch.md)); việc sửa giao được cho CLI bất kỳ qua `delegate` ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native
- T-010 3.2 Việc theo lịch/sự kiện, chạy bù khi máy thức; chạy được trên CLI bất kỳ (Claude, Codex, agy); `/loop` của Claude CLI không chạy bù
- T-011 3.3 Container cho job không người trông
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR), mỗi bước giao được cho một vai trò/CLI ([ADR 0007](../docs/adr/0007-multi-ai-orchestration.md)); Claude CLI có workflows, tra trước
- T-014 4.1 Kênh WebSocket của API lõi (loopback + token)
- T-015 4.2 Renderer chạy trên web, PWA cho điện thoại
- T-016 4.3 Thông báo đẩy, duyệt lệnh rủi ro từ xa; thông báo phát từ lõi (cổng quyền chung) cho mọi CLI, không dựa vào hook riêng của Claude
- T-017 4.4 Hướng dẫn `tailscale serve`
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-024 [kit] Lời báo hook chủ worktree: chat chủ đang làm T-xxx nào + tên chat dễ nhận ra · [chi tiết](tasks/T-024-owner-msg-context.md)
- T-025 [kit] Phiên con dùng đúng mã phiên của chính nó · [chi tiết](tasks/T-025-side-session-id.md)
- T-026 [kit] Sổ chủ worktree tự bỏ mục của worktree đã bị xoá · [chi tiết](tasks/T-026-stale-worktree-owner.md)
- T-036 [kit] Chat mở lại (đổi model, mã phiên mới) vẫn được nhận là cùng chat chủ worktree · [chi tiết](tasks/T-036-chat-reopen-identity.md)
- T-028 Bật Dependabot alerts (báo lỗ hổng thư viện npm/cargo; user bật trong Settings → Advanced Security)
- T-029 Ghim GitHub Actions theo SHA thay vì tag (`actions/checkout@v4`, `dorny/paths-filter@v3`, `dtolnay/rust-toolchain@stable`, `Swatinem/rust-cache@v2`) — repo public dễ bị nhắm; bỏ qua `dtolnay/rust-toolchain`, `Swatinem/rust-cache` nếu T-035 (xoá Rust) làm trước
- T-030 `cache-cleanup.yml` bỏ qua PR từ fork (token chỉ đọc nên job đỏ)
- T-108 [kit] Mở rộng skill `phan-bien` thêm chế độ chấm điểm (không tạo skill mới vì trùng): phạm vi dự án / chức năng / ý tưởng, mỗi phạm vi một danh sách dữ kiện phải thu trước khi chê; thang chấm cố định có mốc; lưu lịch sử chấm để thấy xu hướng; chấm cả dự án qua subagent độc lập (có thể `delegate` khác hãng); mỗi lỗi thành dòng todo hoặc ghi "chấp nhận" · blocked-by: T-033

## Ideas

<!-- Chưa chắc có làm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
