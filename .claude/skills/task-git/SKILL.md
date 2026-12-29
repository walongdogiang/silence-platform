---
name: task-git
description: Cơ chế git cho một việc trong todo/ — worktree, khi nào commit, push, mở PR, sửa CI, merge qua scripts/pr-merge.mjs, và khi nào phải hỏi user. Dùng khi chuẩn bị commit/push/mở PR/merge, hoặc khi CI của PR đỏ. Vòng đời việc (cổng duyệt, tiêu chí, đóng việc) thuộc skill todo.
---

# task-git

Chia việc với skill `todo`:
- `todo` quyết **việc gì, lúc nào xong**: cổng duyệt, tiêu chí, đóng việc (archive) **trong commit đầu của việc, trước khi mở PR**.
- `task-git` lo **cơ chế git** dưới đây.

Chính sách gốc: mục **Tự chủ** trong `AGENTS.md`. Ngưỡng và đường dẫn rủi ro: `.claude/git-policy.json` (đọc file, đừng nhớ số).

## Khi nào làm gì

| Bước | Khi nào | Không bao giờ |
|---|---|---|
| Nhánh + worktree | Việc đã qua cổng duyệt của `todo` | Làm trên `main`; đổi nhánh thư mục chính |
| Commit đầu | Mọi tiêu chí (trừ `(user)`, `(CI)`) đã tick, việc đã đóng trong `todo/`, check theo phạm vi xanh | Commit lưu tạm giữa chừng |
| Commit sau | Chỉ để sửa CI đỏ, góp ý review hoặc xung đột, cùng nhánh | Commit chỉ sửa `todo/` (số PR, tick CI, việc mới); kéo `main` về khi không xung đột; amend/rebase commit đã push |
| Push | Ngay sau mỗi commit | Force, `--no-verify`, đích `main` |
| Mở PR | Ngay sau push đầu | Mở PR cho việc chưa xong |
| Merge | `pr-merge.mjs` tự merge | Gọi `gh pr merge` trực tiếp; bật auto-merge GitHub |

Việc không có `T-xxx` (user nhờ trong chat):
- **Nhỏ** (trong ngưỡng `maxFilesAutoMerge` / `maxLinesAutoMerge`, không đụng `highRiskPaths`): câu nhờ của user = đồng ý. Xong và check xanh thì tự commit, push, PR, merge; báo bằng thẻ Báo xong.
- **Lớn hoặc đụng `highRiskPaths`**: hỏi **một lần ở đầu** kèm phạm vi (hoặc tạo việc qua skill `todo`). PR đụng `highRiskPaths` cần user duyệt mới merge (exit 2); PR lớn hoặc đụng `reviewPaths` thì AI soát, không hỏi.
- Lỗi trong code chính chat này vừa merge: sửa luôn như việc nhỏ. Lỗi ở chỗ khác: đề xuất thêm vào Later, không tự sửa.
- File do chính việc kéo theo (mục lục `docs/README.md`, `docs/codemap.md`, test của file vừa sửa) thuộc phạm vi việc, không cần hỏi.

## Worktree
- Không đổi nhánh, pull hay stash ở thư mục chính của repo; nơi đó là của user.
- **Mỗi việc một worktree mới**, tạo bằng `node scripts/todo-claims.mjs worktree <T-xxx|tên> --branch <type>/<T-xxx-slug> --session <id>` (việc con: tên `T-070.2`, nhánh `<type>/T-070.2-slug`): nằm ở thư mục chung `<repo chính>-worktrees\<tên>` (vd `D:\vuhieu\5ilence-worktrees\T-020`), từ `origin/main` mới fetch, không theo dõi `main`, chat này thành chủ. Rồi `pnpm install` nếu cần. Không dùng lại worktree có sẵn, không tự đặt chỗ khác.
- Chủ worktree tính theo **chat** (T-020, ADR 0006). Hook chặn `commit`/`push`/`switch`/`checkout`/`reset`/`rebase`/`merge`/`stash`/`pull`/`worktree remove` trong worktree của chat khác còn hoạt động (< 2 giờ), và hỏi user khi chat đó im ≥ 2 giờ. Bị chặn → tạo worktree riêng; **không lách** (đổi thư mục, gọi git kiểu khác). Lệnh chỉ đọc không bị chặn.
- Xong việc (sau merge): xoá worktree và nhánh của mình, không hỏi (mục **Sau merge**).
- Đầu phiên có dòng "Thư mục worktree có thể dọn" → chạy `node scripts/worktree-clean.mjs` theo skill `todo` → **Dọn worktree**: thư mục đạt đủ điều kiện thì script tự xoá và báo một dòng; chỉ hỏi bằng thẻ **Dọn worktree** (`cards.md` → 3) cho thư mục không đạt.

## Codemap
Ghi `docs/codemap.md` **trước commit đầu**, cùng PR với code; không để sau merge, không nhờ user.
- Cần ghi khi: thêm, đổi tên, chuyển, xoá file; hoặc thêm tính năng mới trong file có sẵn. Đặt dòng cạnh tính năng liên quan, không đặt cuối bảng.
- Chạy `pnpm check:docs`: đỏ khi có file code chưa được nhắc tên (CI cũng chặn). Tính năng mới trong file cũ thì máy không bắt được, phải tự rà.
- Mô tả PR có một dòng `Codemap: đã ghi …` hoặc `Codemap: không đổi, vì …`.

## Commit
1. `git diff --stat`: chỉ file thuộc việc; không `.env`/secrets/`node_modules`.
2. Stage **từng file** (`git add <path>`); cấm `git add -A` / `git add .`.
3. Message Conventional Commits, nhắc `T-xxx`. Trên Windows ghi message ra file rồi `git commit -F <file>`.

## Commit tới merge

Chat lúc này đã dài, mỗi lượt đọc lại cả chat, nên chỉ dùng **hai lượt**:
1. **Chuẩn bị xong hết trước đã:** soát code (`giao-viec`), đóng việc trong `todo/`, codemap, check, rà `git diff --stat`; ghi message và mô tả PR ra file ngoài repo.
2. **Lượt một**, một lệnh Bash nối bằng `&&` để hỏng bước nào dừng ở đó:
   ```bash
   cd "<worktree>" && git add <từng file> && git commit -F "<message>" &&
   git push -u origin <nhánh> &&
   gh pr create --base main --title '<tiêu đề>' --body-file "<mô tả>"
   ```
3. **Lượt hai**, gửi cùng lúc: bật Auto-fix (`mcp__ccd_pr__set_monitor`), và chạy nền `cd "<worktree>" && node scripts/todo-claims.mjs event pr_opened --pr <n> --session <id>; node scripts/pr-merge.mjs <n> --wait --session <id>`.
4. Kết thúc lượt, không hỏi thăm CI. Script xong thì app gọi lại: xử lý theo mã thoát, trả việc, dọn worktree và báo xong trong một lượt.

Hỏng giữa chừng → chạy tiếp từ bước hỏng, không chạy lại bước đã xong. Chi tiết từng bước ở các mục dưới.

## Push + PR
- `git push -u origin <nhánh>`.
- `gh pr create --base main` (mô tả qua `--body-file`): tiêu đề Conventional Commits; mô tả gồm `T-xxx`, tiêu chí đã đạt, cách đã kiểm (lệnh + kết quả), phần chưa chạy.
- Mô tả có mục `## Why` 1–4 dòng, để phiên sau hiểu mà không cần chat gốc: nguyên nhân hoặc nhu cầu, và vì sao chọn cách này. Có phương án đã thử hay đã cân nhắc rồi bỏ thì thêm dòng `Rejected: … because …`; không có thì không ghi, không bịa cho đủ. Việc có file trong `todo/tasks/` thì chỉ tóm một dòng và ghi đường dẫn file.
- `set_monitor` báo chưa gắn PR → `mcp__ccd_pr__bind_pr` rồi gọi lại.
- Ghi vào sổ chung (ADR 0006): `node scripts/todo-claims.mjs event pr_opened --pr <n> --session <id>`.
- **Không tự poll CI** (không `gh pr checks --watch`, không vòng chờ, không ScheduleWakeup).
- **Mọi PR tự merge khi CI xanh** (user chốt 2026-12-26): mở PR xong thì chạy nền (`run_in_background`) `node scripts/pr-merge.mjs <n> --wait --session <id>`, thêm `--user-approved` chỉ khi user đã duyệt đúng các file rủi ro cao trong diff. Rồi kết thúc lượt với dòng `⏳ … PR #n tự merge khi CI xanh`; script xong thì app gọi lại chat này.
- **Khi script xong:** xử lý theo mã thoát ở **Merge**. Auto-fix có thể gọi cùng lúc nên xem trạng thái PR trước, không để hai bản script cùng chờ một PR. App bị đóng giữa chừng thì script mất: lượt kế thấy PR còn mở mà không có script nào đang chờ thì chạy lại; PR đã merge thì xem CI của `main` cho commit đó.
- **Luôn bật Auto-fix** ngay sau khi mở PR (user chốt 2026-12-09): `mcp__ccd_pr__set_monitor` với `auto_fix: true`, `address_comments: true` và `url` của PR; không hỏi lại. Auto-fix đánh thức agent khi CI đỏ / xung đột / review comment, không khi CI xanh, nên vẫn cần `pr-merge.mjs --wait` như trên.

## CI đỏ
- Đọc log job hỏng (workflow nào làm gì: `docs/ci.md`), sửa trong phạm vi việc, commit + push cùng nhánh. Tối đa `maxCiFixAttempts` lần, quá thì **hỏi user** và ghi `event ci_red --pr <n>`.
- Cấm sửa CI bằng cách tắt/giảm test hoặc workflow.

## Merge
Chỉ bằng `node scripts/pr-merge.mjs <số-PR> --wait --session <id>` (`--dry-run` thay `--wait` để chỉ kiểm). Script làm lần lượt, bỏ bước không cần:
1. **PR lớn** (vượt `maxFilesAutoMerge` / `maxLinesAutoMerge`) **hoặc đụng vùng nhạy cảm** (`reviewPaths`, dù nhỏ) **hoặc lần soát trước còn lỗi nặng**: Claude Opus mới và Codex cùng soát commit cuối (~2 phút). Chat không tự soát thay, không tự ghi kết quả.
2. **CI của PR:** `ci-ok` xanh, không check nào khác đỏ hay đang chạy (vd `docs-check`), không xung đột, không draft, base `main`.
3. **`main`** không hỏng (luật: `docs/ci.md` → **`main` đỏ**); PR chỉ có ghi chú thì bỏ qua.
4. Squash merge, xoá nhánh remote, ghi sự kiện `merged`.
5. Chờ CI của `main` cho commit vừa merge (~8–14 phút), rồi dọn worktree. PR chỉ có ghi chú thì bỏ qua.

| Exit | Nghĩa | Làm |
|---|---|---|
| 0 | Đã merge, `main` xanh | **Sau merge**, rồi `🏁`. Script in tên test chập chờn → ghi một việc `[kit]` nếu chưa có |
| 1 | Chưa sẵn sàng | Theo lời in ra: CI đỏ, xung đột thì sửa, push, chạy nền lại; AI chưa soát được, `main` đang chờ gỡ thì chạy lại sau. Không ép |
| 2 | Cần user | **Hỏi user**, kèm các dòng script in ra bằng lời thường. Script báo **dừng vá** → làm theo **Hết số vòng vá** dưới đây |
| 3 | AI soát thấy lỗi nặng | Tự kiểm **từng** lỗi. Có thật → sửa, test, push. Báo nhầm → `node scripts/pr-review.mjs reply <n> --file <f>`, nói vì sao kèm dữ kiện. Rồi chạy nền lại. Lỗi nhỏ có thật thì sửa cùng lúc; không sửa thì ghi Phát sinh |
| 4 | `main` hỏng, **chat này nhận việc gỡ** | **Gỡ PR làm hỏng main** ngay, trước việc đang làm. Dòng in ra nói PR của mình đã merge chưa |
| 5 | Đã merge, `main` chưa xanh hoặc chưa kiểm xong | Không chạy lại `pr-merge.mjs`. Làm **Sau merge**, báo user một dòng là `main` chưa xác nhận |

- **Hết số vòng vá:** hai vòng soát còn lỗi nặng thì script không soát commit mới nữa. Đừng vá tiếp: tìm nguyên nhân chung, thiết kế lại (thường là bỏ bớt phần gây lỗi), hỏi user bằng lời thường. User chọn xong → `node scripts/pr-review.mjs decide <n> --file <f>` (ghi đúng điều user chọn, không tự ghi thay), sửa, push, chạy nền lại; số vòng đếm lại từ đầu. Mọi lỗi nặng của vòng cuối đều báo nhầm → `reply`, không đổi code: được soát lại một lần.
- `--user-approved` chỉ dùng khi user nói rõ duyệt trong chat, hoặc việc đã qua cổng duyệt của `todo` và mọi file rủi ro cao trong diff đã kể tên ở đó. Cờ này không bỏ được AI soát, CI hay `main` đỏ. Với mục AI soát xếp vào "cần user": chạy lần đầu để script in ra, rồi mới thêm cờ, và chỉ khi user đã duyệt **đúng điều đó**.
- Script báo khác bản trên `main` → `git merge origin/main` vào nhánh, hoặc chạy lệnh từ một worktree mới tạo.
- Xem lại kết quả soát: `node scripts/pr-review.mjs show <n>`. Không chép lỗi bảo mật chưa sửa lên GitHub: repo công khai.
- Script không biết phạm vi việc: tự rà `git diff --stat` trước đó.

## Gỡ PR làm hỏng main
Khi script exit 4. Gỡ trước, sửa sau ở PR khác; không sửa thẳng trên `main` vì mọi PR code đang chờ.
1. Đọc log lượt CI hỏng: đúng do commit đó không (script ghi "chưa chắc" thì phải tự kiểm). Không phải → nói với user một dòng, sửa nguyên nhân thật.
2. Worktree mới, nhánh **đúng tên** `revert/<sha đầy đủ của commit gây hỏng>` từ `origin/main`: script nhận ra PR gỡ nhờ tên này.
3. `git revert --no-commit <sha>`, rồi lấy lại `todo/` và `docs/codemap.md` theo `main`: `git restore --source=origin/main --staged --worktree -- todo docs/codemap.md` (không dùng `git checkout`: nó để sót file việc mà revert vừa dựng lại). Thêm một dòng việc "làm lại <T-xxx>: đã gỡ vì …" vào đầu Next; sửa codemap nếu `pnpm check:docs` đỏ. Không sửa gì khác: diff phải đúng là phần ngược của commit thì mới được miễn soát.
4. Commit `revert: <tiêu đề cũ> (#n)`, push, PR (`## Why`: job nào hỏng, link lượt CI), `pr-merge.mjs --wait`. Đụng `securityPaths` thì script hỏi user.
5. Báo user một dòng: PR nào bị gỡ, vì sao, việc làm lại là mã nào.
- Revert xung đột ở file code → bỏ revert, sửa thẳng lỗi bằng PR thường. Script cho qua khi CI của PR đó tạo sau commit hỏng và chạy xanh đúng phần đang đỏ.

## Sau merge
- Tự làm, không hỏi: `pr-merge.mjs` tự dọn worktree + nhánh local của PR vừa merge, trừ thư mục phiên đang đứng. Còn lại thì **đứng ở thư mục khác** (vd thư mục chính, chỉ đọc; Claude Code chặn xoá thư mục đang là cwd) và chạy `node scripts/worktree-clean.mjs --session <id>`. Nhánh remote đã do `pr-merge.mjs` xoá. Không `switch --detach` để giữ lại worktree. Script báo giữ lại vì Windows khoá thư mục thì nói một dòng, dọn lần sau.
- `node scripts/todo-claims.mjs release T-xxx` (việc đã đóng trong PR, không sửa `todo/` sau merge).

## Khi nào nhắc user về git/GitHub
Một việc, tối đa một lần hỏi: user đồng ý việc (cổng duyệt, hoặc câu nhờ cho việc nhỏ) = đồng ý cả commit, push, PR, sửa CI, merge.
- Được nhắc (một dòng mỗi chuyện): việc chỉ user làm được (pull thư mục chính khi hook/settings/skill vừa đổi; kiểm tay tiêu chí `(user)`; đóng chat giữ worktree); exit 2; CI đỏ quá `maxCiFixAttempts`; xung đột khó; phải đổi phạm vi.
- Không bao giờ: gợi ý commit giữa chừng hay "lưu tạm"; hỏi "commit / mở PR nhé?" cho việc đã được đồng ý; hỏi lại câu user đã bỏ qua; nhắc pull sau merge code thường.

## Luôn hỏi / không bao giờ
- Hỏi: amend/force-push commit đã push, tag, release, xung đột merge không tầm thường, nghi ngờ phạm vi, đụng thư mục chính.
- Cấm: push `main`, `--no-verify`, commit secrets.
