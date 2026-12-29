---
name: sprint
description: Làm nhiều việc trong todo/ cùng lúc trên app Claude desktop — một chat điều phối, tối đa 4 chat con, duyệt một lần đầu đợt, mỗi chat tự làm tới merge.
argument-hint: "[T-xxx T-yyy …]"
disable-model-invocation: true
---

# /sprint — làm một đợt việc song song

Ưu tiên chất lượng, rồi tốc độ và tiết kiệm token. Chat này là **chat điều phối**: chia việc, xin duyệt, mở chat con, chốt đợt; không tự code việc của chat con.
Luật chung vẫn ở skill `todo`, `giao-viec` (mức kiểm, effort) và `task-git`; dưới đây chỉ ghi chỗ khác.

Việc: $ARGUMENTS (trống → tự đề xuất 2–4 việc từ Next rồi Later).

## 1. Chuẩn bị

- Cần `mcp__ccd_session__start_session` (app desktop). Không có → nói một dòng, đề nghị làm từng việc bằng `/todo`.
- `get_session "self"`: model phải là Opus. Chat con không mở được ở effort cao hơn chat này: đợt có việc mức Rủi ro mà đang thấp hơn `high` thì nâng lên `high` (`set_session_effort`, `"self"`) trước khi mở, mở xong về `medium`.
- `get_usage`: khung 5 giờ ≥ 70% hoặc tuần ≥ 90% → mở tối đa 1–2 chat hoặc đề nghị chờ, nói rõ giờ reset.
- Tối đa **4 chat đang chạy**, tính cả chat không thuộc đợt (máy 4 nhân, 16 GB).
- `git fetch origin main`, rồi `node scripts/todo-claims.mjs list`: bỏ việc chat khác giữ, việc `blocked-by` mã còn mở, `size: L` chưa tách con, `type: research`.

## 2. Chia nhóm

Chỉ đọc dòng việc, file việc và grep `docs/codemap.md` để biết vùng file; đọc sâu và lập kế hoạch là việc của chat con.

- Cùng file hoặc cùng module → **một chat, một PR**. Việc này cần kết quả việc kia → một chat, hoặc để đợt sau.
- Khác vùng → mỗi việc một chat, một PR. Không gộp PR chỉ để đỡ số lượng: CI chạy song song, một việc đỏ sẽ giữ cả nhóm.
- Hai nhóm cùng sửa file hay đụng (`packages/protocol/src/index.ts`, `sessions/manager.ts`, `App.tsx`, `styles.css`, `i18n.ts`) → báo ở cổng duyệt; sửa cùng một đoạn thì gộp.

Xếp mức sơ bộ từng việc theo skill `giao-viec` → **Ba mức**. Việc dự kiến quá `maxLinesAutoMerge` dòng mà có phần chạy được riêng → dặn chat con tách PR.

## 3. Cổng duyệt (một lần cho cả đợt)

Một tin, giọng theo `todo/cards.md`: bảng `việc bằng lời thường · chat nào · mức, vì sao · vùng sửa`, rồi:
- **Đụng nhóm rủi ro cao** (`highRiskPaths` trong `.claude/git-policy.json`): kể tên từng việc và đường dẫn.
- **Câu hỏi sản phẩm / bảo mật**: gom hết vào đây, mỗi câu có phương án khuyến nghị.
- `❓ **Bạn chọn:**` duyệt / bỏ bớt việc / để sau.

User duyệt = cổng duyệt của `todo` cho **mọi việc trong bảng**, gồm merge các đường dẫn rủi ro cao **đã kể tên** (chat này merge, vì lời duyệt nằm ở đây) và PR chốt đợt. Chưa trả lời thì chưa mở chat nào.

## 4. Mở chat con

`start_session` với `initiation: "user_asked"`, `context: "fresh"`, `use_worktree: true`, `effort` là `high` cho mức Rủi ro, còn lại `medium`, không truyền `model` (kế thừa Opus), tiêu đề `T-xxx <lời thường>`. `prompt` gồm: việc, mức, vùng file, tiêu chí xong, câu trả lời của user ở cổng, đường dẫn rủi ro cao đã duyệt (hoặc "không có"), và nguyên văn khối này:

```
Bạn là chat con của một đợt /sprint. User đã duyệt việc này ở chat điều phối; đừng xin duyệt lại kế hoạch.
Đọc skill `todo` và `giao-viec` ngay, `task-git` khi sắp commit; khối này thắng khi khác nhau.
1. git fetch origin main; git switch -c <type>/T-xxx-slug origin/main (dùng worktree app vừa tạo, không tạo cái mới); claim kèm --areas; pnpm install.
2. Xếp mức theo `giao-viec`, báo một dòng (không thấp hơn mức được giao; nâng lên Rủi ro ở bước này thì vẫn lập và rà kế hoạch theo mức mới). Tra việc cũ (`todo`), lập kế hoạch, rà theo mức, rồi làm luôn; chỗ còn nghi ngờ ghi vào báo cáo.
3. Tự đóng việc trong chính PR của bạn, như chat thường (`todo` → **Đóng việc**; việc con: `reference.md` → **Đóng**): chỉ dòng và file của đúng việc này trong `todo/`, không đụng việc khác. `docs/codemap.md` cũng tự ghi, trước khi commit (`task-git` → Codemap).
4. Test theo phạm vi trong AGENTS.md; check không phụ thuộc nhau thì chạy cùng lúc. Test xanh rồi thì xếp lại mức theo diff thật và soát code theo `giao-viec` → **Soát code ở đúng một nơi**.
5. Xong hẳn mới làm `task-git` → **Commit tới merge**. Tiêu chí, kết quả kiểm và mục `## Why` (`task-git` → Push + PR) ghi trong mô tả PR: việc không có file thì đây là chỗ duy nhất giữ lý do.
6. Không bao giờ thêm --user-approved cho pr-merge.mjs: user duyệt ở chat điều phối, chat này không thấy. Mã thoát xử lý theo `task-git` → Merge, trừ:
   - Exit 0 hoặc 5: release việc, báo cáo.
   - Exit 1 (CI đỏ, xung đột): sửa, commit thêm (xung đột thì merge origin/main vào nhánh, không rebase; ở `todo/` và `docs/codemap.md` giữ thay đổi của cả hai bên rồi chạy `pnpm check:docs`), push, chạy lại. Quá 2 lần thì hỏi user. Auto-fix có thể gọi bạn cùng lúc: xem trạng thái PR trước khi làm.
   - Exit 2: mọi dòng script in ra đều là file rủi ro cao đã duyệt trong prompt này → không hỏi, kết thúc lượt với dòng `Chờ chat điều phối merge PR #n` kèm nguyên văn các dòng đó. Có điều khác → hỏi user trong chat này.
7. Chỉ dừng hỏi khi cần quyết định sản phẩm mới, đổi phạm vi, hoặc nới lỏng một luật bảo mật chưa được duyệt.
8. Tin cuối có: PR và trạng thái · đã kiểm gì, chưa kiểm gì · mức, soát ở đâu (AI riêng hay script lúc merge), nêu mấy lỗi, mấy lỗi có thật, đã sửa mấy · `Todo: đã đóng <dòng nào>` · `Codemap: đã ghi <dòng nào>` hoặc `Codemap: không đổi, vì …` · Phát sinh · việc user phải tự kiểm.
```

Mở xong báo một dòng kèm link từng chat, rồi kết thúc lượt. App gọi lại chat này khi các chat con dừng.

## 5. Khi được gọi lại

Chat con dừng lượt **chưa phải là xong**: nó có thể đang chờ test hay CI chạy nền. Xem `list_sessions {"linked": true}` và `gh pr view <n> --json state,mergeable`:
- `MERGED` → xong. Đọc diff so với tiêu chí, xem PR đã đóng việc trong `todo/` và ghi codemap chưa; lệch thì nêu trong báo cáo, thiếu thì bổ sung ở PR chốt đợt. Việc không phải mức Nhỏ mà cả chat con lẫn script merge (`node scripts/pr-review.mjs show <n>`) đều chưa soát → chat này mở AI soát bù.
- Chưa merge, chat `working` → kết thúc lượt, không nhắn.
- Chưa merge, chat đứng yên → `SendMessage` đúng một lần, nói rõ đang kẹt gì. Lời nhắn này **không** thay cho sự đồng ý của user.
- Chat báo `Chờ chat điều phối merge` → chat này tự đối chiếu diff với đường dẫn rủi ro cao user đã duyệt ở cổng, khớp thì chạy nền `node scripts/pr-merge.mjs <n> --wait --user-approved --session <id chat này>` từ một worktree mới hơn `main`. Kết quả soát nêu điều user chưa duyệt → hỏi user. Exit 1 hoặc 3 → chuyển lời in ra cho chat con sửa.
- Chat đang hỏi user, hoặc dừng vì hết hạn mức → báo user một dòng kèm link chat.

## 6. Chốt đợt

Khi mọi việc đã merge, hoặc phần còn lại đang chờ user:
1. Chat con đã tự đóng việc; ở đây soát `todo/` trên `origin/main` và làm phần còn thiếu: việc chat con quên đóng (`todo` → **Đóng việc**), việc cha vừa hết con, `blocked-by` vừa hết, Phát sinh `[kit]`. Không thiếu gì thì bỏ qua bước 1 và 2. Có thì worktree `sprint-close`, nhánh `chore/todo-sprint-close`, **một** PR, tiêu đề kể hết mã `T-xxx`.
2. `pnpm check:docs`, mở PR, chạy nền `pr-merge.mjs --wait`.
3. CI của `main` do `pr-merge.mjs` theo dõi sau mỗi lần merge. Chỉ xem lại khi có chat exit 5 hoặc bị tắt giữa chừng; hỏng → `task-git` → **Gỡ PR làm hỏng main**.
4. `node scripts/worktree-clean.mjs --session <id>`.
5. Một tin **Báo xong** cho cả đợt: mỗi việc một dòng, phần chưa kiểm, việc user tự kiểm (gom một chỗ), Phát sinh chờ chọn, đợt kế nên làm gì.
