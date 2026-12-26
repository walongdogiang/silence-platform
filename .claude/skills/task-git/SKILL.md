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
| Merge | `pr-merge.mjs` exit 0 | Gọi `gh pr merge` trực tiếp; bật auto-merge GitHub |

Việc không có `T-xxx` (user nhờ trong chat):
- **Nhỏ** (trong ngưỡng `maxFilesAutoMerge` / `maxLinesAutoMerge`, không đụng `highRiskPaths`): câu nhờ của user = đồng ý. Xong và check xanh thì tự commit, push, PR, merge; báo bằng thẻ Báo xong.
- **Lớn hoặc đụng `highRiskPaths`**: hỏi **một lần ở đầu** kèm phạm vi (hoặc tạo việc qua skill `todo`). Merge PR rủi ro cao vẫn cần user duyệt (exit 2).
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

## Push + PR
- `git push -u origin <nhánh>`.
- `gh pr create --base main` (mô tả qua `--body-file`): tiêu đề Conventional Commits; mô tả gồm `T-xxx`, tiêu chí đã đạt, cách đã kiểm (lệnh + kết quả), phần chưa chạy.
- Mô tả có mục `## Why` 1–4 dòng, để phiên sau hiểu mà không cần chat gốc: nguyên nhân hoặc nhu cầu, và vì sao chọn cách này. Có phương án đã thử hay đã cân nhắc rồi bỏ thì thêm dòng `Rejected: … because …`; không có thì không ghi, không bịa cho đủ. Việc có file trong `todo/tasks/` thì chỉ tóm một dòng và ghi đường dẫn file.
- Sau khi mở: `mcp__ccd_pr__get_status`, chưa gắn thì `bind_pr`. Không tự poll CI.
- Ghi vào sổ chung (ADR 0006): `node scripts/todo-claims.mjs event pr_opened --pr <n> --session <id>`.
- **Mở PR sớm trong lượt** (ngay khi commit đầu xong), rồi làm các bước còn lại (release, báo cáo, dọn) trong lúc CI chạy. **Không tự poll CI** (không `gh pr checks --watch`, không vòng chờ, không ScheduleWakeup).
- **Mọi PR tự merge khi CI xanh** (user chốt 2026-12-26): mở PR xong thì chạy nền (`run_in_background`) `node scripts/pr-merge.mjs <n> --wait --session <id>`, thêm `--user-approved` chỉ khi user đã duyệt đúng các file rủi ro cao trong diff. Rồi kết thúc lượt với dòng `⏳ … PR #n tự merge khi CI xanh`; script xong thì app gọi lại chat này.
- **Khi script xong:** exit 0 → làm **Sau merge** rồi báo `🏁`. Exit 1 → CI đỏ hay xung đột thì sửa, push, chạy nền lại; Auto-fix có thể gọi cùng lúc nên xem trạng thái PR trước, không để hai bản script cùng chờ một PR. Exit 2 → hỏi user. App bị đóng giữa chừng thì script mất: lượt kế thấy PR còn mở mà không có script nào đang chờ thì chạy lại.
- **Luôn bật Auto-fix** ngay sau khi mở PR (user chốt 2026-12-09): `mcp__ccd_pr__set_monitor` với `auto_fix: true`, `address_comments: true` và `url` của PR; không hỏi lại. Auto-fix đánh thức agent khi CI đỏ / xung đột / review comment, không khi CI xanh, nên vẫn cần `pr-merge.mjs --wait` như trên.

## CI đỏ
- Đọc log job hỏng (workflow nào làm gì: `docs/ci.md`), sửa trong phạm vi việc, commit + push cùng nhánh. Tối đa `maxCiFixAttempts` lần, quá thì **hỏi user** và ghi `event ci_red --pr <n>`.
- Cấm sửa CI bằng cách tắt/giảm test hoặc workflow.

## Merge
Chỉ bằng `node scripts/pr-merge.mjs <số-PR> --session <id>` (thêm `--dry-run` để chỉ kiểm). Merge xong script tự ghi sự kiện `merged` kèm danh sách file; `--session` để phiên này không tự nhận báo. Script kiểm: PR mở, không draft, base `main`, không xung đột, `ci-ok` xanh, không check nào khác đỏ hay đang chạy (vd `docs-check`), diff trong ngưỡng, không file nào khớp `highRiskPaths`; đạt hết thì squash merge và xoá nhánh remote.
- Exit 0 = xong. Exit 1 = chưa sẵn sàng (CI chưa xanh, xung đột…): chờ hoặc sửa, không ép.
- Exit 2 = rủi ro cao/diff lớn → **hỏi user**, kèm các dòng script in ra. Chỉ chạy lại với `--user-approved` khi user nói rõ duyệt trong chat, hoặc việc đã qua cổng duyệt của `todo`.
- Script in `⚠️ CI của main đang đỏ` (chỉ báo, không chặn) → đọc log lượt đó và nói với user một dòng: do việc của mình thì sửa ngay như việc nhỏ, không thì nêu PR nghi ngờ. PR không phải cập nhật theo `main` trước khi merge, nên lỗi do hai PR ghép lại chỉ lộ ra ở CI của `main`.
- Script không biết phạm vi việc: tự rà `git diff --stat` trước đó.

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
