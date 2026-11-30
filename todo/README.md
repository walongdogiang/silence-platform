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

Mã tiếp theo: T-100

## Now

<!-- Mỗi việc đang làm do đúng một chat giữ (scripts/todo-claims.mjs). -->


## Next

<!-- Có thứ tự, 3–7 việc. Việc tiếp theo = việc đầu tiên không bị blocked-by. -->

- T-095 Menu chuột phải trên tab chat: đổi tên, fork, ghim, copy, nhóm đóng tab, lưu trữ · [chi tiết](tasks/T-095-chat-tab-menu.md)
- T-032 2.1c Lõi nhận lịch sử chat, session.context, rewind, fork · [chi tiết](tasks/T-032-core-history-context/README.md)
- T-033 2.1d Bật lõi mặc định, bỏ công tắc SILENCE_CORE, dùng thử · [chi tiết](tasks/T-033-core-default-on.md) · blocked-by: T-032, T-038, T-074

## Later

<!-- Không xếp thứ tự. Việc mới mặc định vào đây. -->

- T-099 Terminal theo từng chat như Claude desktop: nội dung riêng, không mất output chat nền, cột pane nhớ theo chat · [chi tiết](tasks/T-099-terminal-per-chat.md)
- T-096 Rewind thêm "chỉ trả code" và "tóm tắt từ đây / tới đây" như `/rewind` của CLI (phát sinh T-032.3)
- T-097 Kiểm Claude desktop (Code tab) có rewind/checkpoint không, ghi vào [đối chiếu](../docs/adapters/desktop-parity.md); VS Code và web đã có (phát sinh T-032.3)
- T-098 Chat mở lại sau restart: lõi đếm lượt lại từ 0 nên `not_restored` của Checkpoint Restore có thể so nhầm snapshot git của lượt khác (chỉ sai danh sách cảnh báo; phát sinh T-032.3)
- T-089 Tách worktree khi chat cũ còn sửa dở sau khi tắt app; xét dùng worktree của Claude (SDK) · [chi tiết](tasks/T-089-worktree-split-gap.md)
- T-085 Explorer đọc cây theo từng thư mục khi mở (`fs.list` lười) để repo hơn 5000 mục không bị cắt; kèm phân biệt thư mục rỗng với file (phát sinh T-084)
- T-086 Nhãn git (M/A/U/D) cho mọi file trong Explorer như VS Code, không chỉ file của diff chat đang mở (phát sinh T-084)
- T-087 Lưu file từ khung xem code (giờ chỉ đọc); cần quyết định sản phẩm: lưu thẳng hay qua diff + audit (phát sinh T-084)
- T-088 Bỏ danh sách 40 file phẳng trong khung diff vì trùng Explorer (phát sinh T-084)
- T-080 Terminal đổi cỡ theo khung: thêm `terminal.resize` (lõi `Terminals`, renderer gửi cỡ sau `fit()`); hôm nay pty giữ 100×16 lúc tạo (phát sinh T-031, suy từ code, chưa thử trên app)
- T-081 Mở lại chat cũ từ lịch sử thì có terminal (renderer chỉ gọi `terminal.start` khi tạo/tách chat; phát sinh T-031, suy từ code, chưa thử trên app)
- T-082 Cây file theo worktree của chat khi chat bị tách (hôm nay `fs.tree` dùng thư mục đã mở, terminal chạy trong worktree; phát sinh T-031, suy từ code, chưa thử trên app)
- T-083 Test lõi `worktrees.test.ts` "splits when the first chat left uncommitted changes…" đôi khi quá 5 s khi chạy cả bộ (chạy riêng xanh): nới timeout hoặc làm nhẹ (phát sinh T-031)
- T-023 [kit] Chống các chat đụng nhau (phần 2): nhật ký sửa file, hỏi khi sửa trùng file · [chi tiết](tasks/T-023-file-activity-warn.md)
- T-071 [kit] Phát hiện lẫn việc trong một chat, đề xuất tách chat (luật CLAUDE.md + hook ngoài vùng) · [chi tiết](tasks/T-071-task-scope-guard.md)
- T-073 [kit] Làm gọn kit sau đóng băng: tách `todo/SKILL.md` thành lõi + file tham chiếu, chuyển phần CI/git của `AGENTS.md` sang skill `task-git`; đo trước bằng `/context`
- T-076 [kit] Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
- T-077 [kit] Ghi ý user cho mọi việc, gộp luật viết câu trả lời, luôn hiện dòng ➡️ Tiếp · [chi tiết](tasks/T-077-intent-reply-style.md) · blocked-by: T-033
- T-092 [kit] Pha design của skill `todo`: việc thêm hoặc đổi tính năng thì xem mục đối chiếu Claude CLI trong [danh mục clone](../docs/adapters/desktop-parity.md) và tra `/search-claude` trước khi đưa phương án, để không làm lại thứ Claude đã có (2026-11-30)
- T-004 Ngôn ngữ đợt 2: file agent đọc mỗi phiên sang tiếng Anh · [chi tiết](tasks/T-004-lang-batch-2.md)
- T-001 Thử bước Apply của 1.9 (commit + push `~/.silence` thật — cần user đồng ý trước)
- T-034 2.1e Xoá UI chỉ phục vụ Engine cũ · [chi tiết](tasks/T-034-remove-engine-ui.md) · blocked-by: T-033
- T-035 2.1f Xoá crates/, Cargo, job Rust trong CI, sửa docs · [chi tiết](tasks/T-035-remove-rust-crates.md) · blocked-by: T-034
- T-005 Ngôn ngữ đợt 3: phần còn lại của `docs/` sang tiếng Anh, một PR · blocked-by: T-004, T-035
- T-007 2.2 Lõi sống ở khay khi đóng cửa sổ; tự chạy cùng hệ điều hành (tuỳ chọn); CLI có agent view chạy nền, tra trước ([đối chiếu](../docs/adapters/desktop-parity.md)) · blocked-by: T-035
- T-008 2.3 Hàng đợi theo quota, dừng việc nền khi gần hết quota (giới hạn + hàng đợi cơ bản đã có ở 1.11) · blocked-by: T-035
- T-009 3.1 Theo dõi PR và tự sửa trên lõi mới ([ADR 0003](../docs/adr/0003-pr-watch.md), [spec](../docs/pr-watch.md)); CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native ([đối chiếu](../docs/adapters/desktop-parity.md))
- T-010 3.2 Việc theo lịch/sự kiện, chạy bù khi máy thức; `/loop` của CLI không chạy bù, lịch cục bộ chỉ có trong desktop app ([đối chiếu](../docs/adapters/desktop-parity.md))
- T-011 3.3 Container cho job không người trông
- T-012 3.4 Quy trình khai báo (plan → làm → kiểm → PR); CLI có workflows, tra trước ([đối chiếu](../docs/adapters/desktop-parity.md))
- T-013 3.5 Đổi model theo bước, cảnh báo quota; CLI có `opusplan` và model theo subagent, có thể chỉ còn cảnh báo quota ([đối chiếu](../docs/adapters/desktop-parity.md))
- T-014 4.1 Kênh WebSocket của API lõi (loopback + token)
- T-015 4.2 Renderer chạy trên web, PWA cho điện thoại
- T-016 4.3 Thông báo đẩy, duyệt lệnh rủi ro từ xa; thông báo trên máy dùng hook `Notification` của Claude ([đối chiếu](../docs/adapters/desktop-parity.md))
- T-017 4.4 Hướng dẫn `tailscale serve`
- T-019 Bảng "Việc" trong Studio đọc `todo/` (Now/Next, tiến độ tiêu chí, PR/CI) — thay bảng chữ của `/todo` · [chi tiết](tasks/T-019-studio-task-board.md)
- T-024 [kit] Lời báo hook chủ worktree: chat chủ đang làm T-xxx nào + tên chat dễ nhận ra · [chi tiết](tasks/T-024-owner-msg-context.md)
- T-025 [kit] Phiên con dùng đúng mã phiên của chính nó · [chi tiết](tasks/T-025-side-session-id.md)
- T-026 [kit] Sổ chủ worktree tự bỏ mục của worktree đã bị xoá · [chi tiết](tasks/T-026-stale-worktree-owner.md)
- T-036 [kit] Chat mở lại (đổi model, mã phiên mới) vẫn được nhận là cùng chat chủ worktree · [chi tiết](tasks/T-036-chat-reopen-identity.md)
- T-028 Bật Dependabot alerts (báo lỗ hổng thư viện npm/cargo; user bật trong Settings → Advanced Security)
- T-029 Ghim GitHub Actions theo SHA thay vì tag (`actions/checkout@v4`, `dorny/paths-filter@v3`, `dtolnay/rust-toolchain@stable`, `Swatinem/rust-cache@v2`) — repo public dễ bị nhắm; bỏ qua `dtolnay/rust-toolchain`, `Swatinem/rust-cache` nếu T-035 (xoá Rust) làm trước
- T-030 `cache-cleanup.yml` bỏ qua PR từ fork (token chỉ đọc nên job đỏ)

## Ideas

<!-- Chưa chắc có làm. -->

- Hook Stop chặn khi tin cuối thiếu dòng 🏁/⏳/⛔ hoặc báo 🏁 mà tiêu chí chưa tick / PR chưa merge (bỏ khỏi T-072 vì tốn usage; đọc `last_assistant_message`, chống lặp bằng `stop_hook_active`)
- T-018 Giai đoạn 5: backend thứ hai (Codex `app-server` hoặc ACP) kèm bộ chuyển hồ sơ/skill
