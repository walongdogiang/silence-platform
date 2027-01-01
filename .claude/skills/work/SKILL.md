---
name: work
description: Làm trọn một việc trong todo/ từ kế hoạch tới merge, chỉ hỏi user một lần ở cổng duyệt; mức kiểm theo rủi ro, tiết kiệm token.
argument-hint: "T-xxx"
disable-model-invocation: true
---

# /work — làm trọn một việc

Ưu tiên chất lượng, rồi tiết kiệm token; lâu cũng được. Luật chung nằm ở skill `todo` (vòng đời, cổng duyệt, model) và `task-git` (worktree, commit, PR, merge). File này thắng khi khác nhau, kể cả số vòng trong `/phan-bien`.

Việc: $ARGUMENTS (dạng `T-xxx` hoặc `task T-xxx`; trống → chọn việc theo `/todo`, hỏi user nếu có nhiều hướng).

## Mức kiểm

| Mức | Khi nào | Kế hoạch | Code, trước khi commit |
|---|---|---|---|
| **Nhỏ** | 1–2 file code, cách sửa rõ, không thuộc Rủi ro | Tự rà một lượt | Tự rà diff một lượt |
| **Thường** | Còn lại | Tự rà một lượt | Một AI riêng soát một lần. PR vượt ngưỡng cỡ của `.claude/git-policy.json` thì bỏ: `pr-merge.mjs` tự gọi AI soát |
| **Rủi ro** | Sửa file thuộc `reviewPaths` (`.claude/git-policy.json`); hoặc có thể mất dữ liệu, lộ bí mật, nới quyền, hai thứ chạy cùng lúc | Một AI riêng phản biện một lần (1–2 file và cách sửa rõ thì tự rà) | Một AI riêng soát một lần, kể cả PR lớn. Lúc merge, script soát thêm |

- Không chắc → lấy mức cao hơn. Trước khi commit xếp lại theo file thật (`git status --porcelain -uall`): chỉ được nâng. Nâng lên Rủi ro sau khi đã duyệt thì không quay lại rà kế hoạch, nhưng phải soát code.
- Tự rà: kế hoạch hỏng ở ca nào, đã kiểm giả định nào bằng code, bỏ được phần nào.

## Các bước

0. **Vào plan mode trước mọi bước khác:** chưa ở plan mode thì gọi `EnterPlanMode` ngay (với `opusplan`, model chuyển sang Opus từ bước kế). Không có công cụ đó (vd `claude -p`) thì làm tiếp, cổng duyệt hỏi trong chat.
1. **Nhận việc** theo `todo` (claim). Đọc file việc và đúng phần code cần thiết. Xếp mức, nói một dòng: mức và vì sao.
2. **Rà kế hoạch** theo mức. Có AI phản biện thì tự kiểm từng lỗi, sửa kế hoạch, không rà vòng hai; điều còn mở nêu ở cổng duyệt.
3. **Cổng duyệt** (nội dung theo `todo`: phương án, Cách giải quyết, Kế hoạch, Tiêu chí xong, `model-build` · `effort-build`), thêm:
   - Mở đầu kế hoạch bằng khối **Khuyến nghị** (`todo/cards.md` → 6), kể cả ở plan mode: user dựa vào đó để quyết, không phải tự chấm kế hoạch.
   - File thuộc `highRiskPaths`: kể tên. Nới quyền hay xoá dữ liệu nào: nói bằng lời thường. Lúc merge, `--user-approved` chỉ dùng cho đúng những điều đã kể ở đây.
   - Đang ở plan mode: kế hoạch trình ra (ExitPlanMode) **chính là** cổng duyệt; không hỏi thêm trong chat, không ghi file trước khi duyệt. Dòng cuối kế hoạch: "Duyệt bằng **Yes, and use auto mode**".
   - Không ở plan mode: hỏi cổng duyệt trong chat theo `todo`.
   - `model-build: opus` (việc Rủi ro mà phần khó nằm ở chính code thì nên ghi) → dòng đầu kế hoạch: "Cần Opus viết code: bấm Esc, gõ `/model opus`, rồi duyệt" (opusplan chuyển sang Sonnet ngay khi duyệt).
4. **Sau khi duyệt:** ghi Kế hoạch + Tiêu chí vào file việc, tạo worktree, claim `--areas`, code, kiểm theo phạm vi (`AGENTS.md` → Test theo phạm vi).
5. **Soát code** theo mức, khi test đã xanh.
6. **Commit tới merge trong một lần** (mục dưới).

## AI riêng

Một subagent mới (`general-purpose`, `model: "opus"`, `effort: "medium"`, không fork), không sửa file trong repo.
- **Đưa:** mục tiêu, tiêu chí, quyết định của user, đường dẫn kế hoạch hoặc cách lấy diff so với `origin/main` (kể cả file chưa commit, file mới). **Không đưa** lý lẽ của bạn, chỗ bạn nghi hay tin là đúng.
- **Đòi:** lỗi thật, mỗi lỗi có mức nặng / vừa / nhỏ, `file:dòng` và ca cụ thể gây hỏng; danh sách file đã đọc; điều không kiểm được. Không có lỗi thì nói không có. Tối đa ~600 từ.
- **Việc Rủi ro:** dặn thêm "tìm cách phá: thử ca thật bằng cách gọi hàm trong script ở thư mục tạm; không bao giờ chạy thật lệnh nguy hiểm". Có phần nhiều AI hay nhiều tiến trình thì đòi trả lời từng câu: hai bên làm cùng lúc? một bên chết giữa chừng? app mở lại? tin đến trễ, hai lần, sai thứ tự? bên kia trả kết quả sai hay cố ý phá? hết hạn mức giữa chừng?
- **Trong lúc nó đọc thì không sửa file nào.**
- **Chỉ tính là đã soát** khi có kết luận và có file đã đọc. Hỏng, trống hay hết hạn mức → chạy lại sau; chưa có thì việc Thường, Rủi ro không commit.
- **Xử lý lỗi:** tự kiểm từng lỗi. Có thật → test đỏ trước rồi sửa (không viết test được, vd giao diện, tài liệu, thì nêu cách kiểm khác). Muốn bác lỗi nặng phải có test hoặc `file:dòng` chứng minh. Không soát vòng hai: sửa xong mà thêm logic mới thì ghi vào mô tả PR phần nào chưa ai soát lại.

## Commit tới merge

Chat lúc này đã dài, mỗi lượt gọi AI đọc lại cả chat, nên gộp lượt. Đọc `task-git` ở bước này, không sớm hơn.
1. Làm hết trước khi commit: đóng việc trong `todo/`, codemap, check, ghi sẵn message và mô tả PR ra file (ngoài repo).
2. Một lệnh nền (Bash, `run_in_background`). Nối bằng `&&` để hỏng bước nào dừng ở đó (`set -e` không có tác dụng trong công cụ Bash):
   ```bash
   cd "<worktree>" &&
   git add <từng file> &&
   git commit -F "<message>" &&
   git push -u origin <nhánh> &&
   n=$(gh pr create --base main --title '<tiêu đề>' --body-file "<mô tả>" | grep -oE '[0-9]+$') &&
   { node scripts/todo-claims.mjs event pr_opened --pr "$n" --session <id> || true; } &&
   node scripts/pr-merge.mjs "$n" --wait --session <id>
   ```
   Có công cụ PR của app desktop (`mcp__ccd_pr__*`) thì bật Auto-fix theo `task-git`; CLI không có thì bỏ qua.
3. Kết thúc lượt, không hỏi thăm CI. Lệnh xong thì app gọi lại: xử lý theo mã thoát ở `task-git` → Merge; exit 0 thì trả việc, dọn worktree và báo xong trong một lượt. Hỏng giữa chừng → chạy tiếp từ dòng hỏng, không chạy lại dòng đã xong; PR đã mở thì chỉ chạy `pr-merge.mjs` với số PR thật.
4. **Script báo dừng vá** (hai vòng soát còn lỗi nặng): gọi `EnterPlanMode` để Opus tìm nguyên nhân chung và thiết kế lại, ưu tiên bỏ bớt phần gây lỗi. Trình kế hoạch đó để user chọn, ghi lựa chọn bằng `pr-review.mjs decide`, rồi mới sửa.

## Giữ chat gọn

Phần lớn token là đọc lại chat, không phải viết ra.
- Tìm ký hiệu rồi đọc đoạn dòng; không đọc lại file đã đọc, không đọc skill hay thẻ chưa tới bước dùng.
- Test, build, log CI ghi ra file; chỉ in số đạt / hỏng và phần lỗi. Ảnh chụp chỉ khi phải xem bằng mắt.
- Lệnh không phụ thuộc nhau thì gộp một lượt.
