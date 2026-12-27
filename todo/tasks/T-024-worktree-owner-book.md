---
id: T-024
title: Sổ chủ worktree ghi đúng chat, tự bỏ mục cũ, lời báo dễ hiểu
type: fix
status: todo
phase:
area: [agent-kit]
size: M
model: opus
model-build: sonnet
depends: [T-020]
branch:
pr:
created: 2026-11-25
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-024, T-025, T-026, T-076 vì cùng sửa một chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28

## Mục tiêu

Hiện tại khi hook chủ worktree (T-020) chặn (`deny`) hoặc hỏi (`ask`), lời báo chỉ có mã chat, ví dụ "chat 37a7cd15". Người dùng không dò được mã đó ra chat nào trong sidebar, cũng không biết chat ấy đang làm việc gì. Xong việc này, lời báo phải cho người đọc biết ngay: chat nào (bằng tên dễ nhận ra) và đang làm `T-xxx` nào (nếu có).

## Phạm vi sơ bộ

- **Việc đang làm:** lấy từ `book.claims`, tìm việc mà chat chủ đang giữ ở đúng worktree đó, rồi ghép vào lý do trong `guardGit` (`scripts/todo-owner.mjs`) và vào lệnh `todo-claims.mjs list`. Không thêm field vào `worktrees`, vì dữ liệu đã có trong `claims`.
- **Tên chat dễ nhận ra:** cần kiểm trước trong transcript `~/.claude/projects/<repo>/*.jsonl` xem có dòng nào chứa tiêu đề chat hay không. Nếu không có thì dùng khoảng 40 ký tự đầu của tin nhắn đầu tiên của user. Tên chỉ đọc lúc tạo lời báo hoặc lúc ghi chủ, và vẫn phải giữ hook chạy dưới khoảng 0,3 giây.
- **Mã chat hiện là mã tin nhắn đầu, không phải mã phiên:** `37a7cd15-…` là `uuid` của dòng đầu tiên trong transcript `c404fa5b-….jsonl` (sổ ghi `chat` = uuid đó, `session` = `c404fa5b`). Cả hai đều khác mã chat trên sidebar của app (`local_…`), nên user không dò được. Ngày 2026-11-26 phải đoán theo giờ hoạt động mới ra là chat "Worktree hook test setup". Khi tìm tên, đọc theo `session` (tên file jsonl), đừng theo `chat`.
- **Lời báo tách hai phần: phần cho user đọc và phần dặn agent.** Hiện tại agent dán nguyên văn cho user một câu viết cho agent ("không tự lách", lệnh có chỗ trống `<T-xxx|tên> --branch <nhánh> --session <id>`). Phần cho user nói ý chính trước, rồi đưa lựa chọn, ví dụ:
  > **Chưa commit được:** thư mục `hook-test` đang được chat "[Worktree hook test setup](#local_…)" dùng (vừa hoạt động 1 phút trước). Hai chat cùng sửa một thư mục dễ ghi đè nhau, nên mình dừng lại.
  >
  > Bạn chọn:
  >
  > - **Làm riêng (khuyến nghị):** mình tạo thư mục làm việc mới cho chat này và commit ở đó. Không ảnh hưởng chat kia.
  > - **Chờ:** khi chat kia xong việc, bạn quay lại đây gõ "tiếp".
  > - **Chat kia đã xong:** nếu bạn chắc chat kia không còn dùng thư mục này, báo mình. Mình sẽ chuyển thư mục sang chat này rồi commit.
  >
  > Bạn chọn cách nào?

  Quy tắc cho mẫu:
  - Tên chat đặt trong ngoặc kép. Có mã `local_…` thì gắn link vào tên (bấm mở đúng chat); không có thì chỉ ghi tên. Cần kiểm hook có tìm được `local_…` từ mã phiên trong sổ không (sổ ghi `c404fa5b`, sidebar là `local_51c28a4a`).
  - Chat kia đang giữ việc trong `todo/` thì thêm mã việc vào ngoặc đơn, ví dụ `(T-024, vừa hoạt động 1 phút trước)`. Không giữ việc nào thì bỏ.
  - Lựa chọn là gạch đầu dòng, mỗi dòng một lựa chọn, tên in đậm ở đầu dòng, lựa chọn khuyến nghị đứng đầu và ghi "(khuyến nghị)". Không gộp vào một câu bằng `·`.
  - Kết bằng một câu hỏi riêng dòng để app vẽ nút bấm.
  - Tránh thuật ngữ nội bộ ("nhận lại thư mục", "worktree", "takeover") trong phần cho user.

  Phần dặn agent giữ nguyên: lệnh tạo worktree riêng, không tự lách. Cân nhắc thêm vào skill `todo`/`task-git` (hoặc `.claude/skills/todo/cards.md`) một quy tắc: khi gặp lời chặn này, agent trình bày theo mẫu trên, không dán nguyên văn.
- Sổ vẫn là dữ liệu cho máy đọc. Chỉ những lời báo tạo ra từ sổ mới cần dễ đọc.
- Không làm trong việc này: đổi luật chặn/hỏi, hay ngưỡng 2 giờ.

Bối cảnh: phát hiện khi user tự chạy thử T-020 ngày 2026-11-25 (PR #79, #80).

"Không đổi luật chặn/hỏi" ở trên chỉ nói về phần lời báo; T-076 dưới đây thêm một đường nhả thư mục khi user xác nhận.

## Phần gộp từ T-025: phiên con dùng đúng mã phiên

### Mục tiêu

Một phiên con (session start từ chat khác, kế thừa ngữ cảnh) đã thấy dòng `[todo] Phiên này: <id>` của chat gốc. Nó dùng nhầm mã đó cho lệnh `todo-claims.mjs worktree … --session`, nên sổ ghi chủ worktree là chat gốc. Khi phiên con commit, hook chủ worktree chặn chính nó. Xong việc này, phiên con luôn ghi và dùng đúng mã phiên của mình.

### Phạm vi sơ bộ

- Tái hiện: phiên con (mã chat = mã phiên của nó) chạy `worktree --session <mã chat gốc>` rồi commit → bị `deny`. Sự cố 2026-11-25, PR #82.
- Hướng cần xét ở pha design (chưa chọn):
  - Lệnh `worktree` / `claim` tự lấy mã phiên thật, không nhận `--session` do agent gõ.
  - Hook in lại `Phiên này:` mỗi lượt.
  - Skill dặn đọc mã phiên từ nguồn tin cậy.
- Chưa kiểm: phiên con có nhận SessionStart riêng không, và biến môi trường nào chứa mã phiên.

## Phần gộp từ T-026: bỏ mục của worktree đã bị xoá

### Mục tiêu

Sổ `todo-claims.json` vẫn ghi chủ cho `5ilence-worktrees/hook-owner-branch`, dù worktree đó đã bị gỡ khỏi git. Lệnh `git worktree remove` báo lỗi giữa chừng (Windows không xoá được thư mục đang mở), nên hook `post` không xoá mục chủ. Mục thừa làm `list` và thẻ Dọn worktree hiện sai. Xong việc này, worktree không còn trong `git worktree list` thì sổ tự bỏ mục chủ của nó.

### Phạm vi sơ bộ

- Tái hiện: ghi chủ cho một worktree, gỡ worktree bằng cách khác `git worktree remove` (hoặc lệnh remove lỗi) → mục chủ vẫn còn.
- Hướng sơ bộ: khi đọc sổ (SessionStart, `list`, `guardGit`), bỏ mục mà đường dẫn không còn là worktree (đọc `.git` trên đĩa, giữ hook nhanh).
- Không làm: xoá thư mục trên đĩa (vẫn hỏi user qua thẻ Dọn worktree).

Từ bảng việc: Sổ chủ worktree tự bỏ mục của worktree đã bị xoá; gặp thật 2026-12-23: app cấp lại thư mục `hopeful-blackburn-e6ba9b` của chat đã lưu trữ cho chat T-290, sổ còn ghi chủ cũ nên hook chặn tạo nhánh

## Phần gộp từ T-076: nhả thư mục của chat đã đóng

Hook chặn git trong worktree của chat khác cần đường hợp lệ khi user xác nhận chat kia đã đóng (như `claim --force`), vd `todo-claims.mjs worktree-release <thư mục> --force`; giờ chỉ có đợi 2 giờ hoặc user tự chạy lệnh (2026-11-28, dọn `kit-freeze`)
