---
id: T-363
title: Script dọn worktree không xoá thư mục chat khác vừa mở, không xoá dở trong im lặng
type: fix
status: done
phase: verify
area: [agent-kit]
size: S
model: opus
depends: []
branch: fix/T-363-worktree-clean
created: 2026-12-27
updated: 2026-12-27
---

## Mục tiêu

2026-12-27 01:53, `scripts/worktree-clean.mjs` xoá gần hết file trong worktree mà các chat của sprint mới vừa được cấp, rồi báo "Giữ". Sau việc này script giữ thư mục vừa có chat mở, và không bao giờ xoá dở mà không nói.

## Tái hiện

1. App cấp lại thư mục cũ cho chat mới; sổ còn ghi chủ cũ đã im, nhánh mới chưa có commit → `decide()` trả `remove`.
2. `git worktree remove` xoá dần rồi dừng giữa chừng; script báo "Giữ … không xoá được". Ba cách dừng: file đang mở, đường dẫn quá dài (hai cách này đã dựng lại được), và giới hạn 60 giây của hàm `git()` trong script (suy ra: 7 trong 8 thư mục hỏng dừng ở một file ngẫu nhiên trong `node_modules`, `youthful-darwin-caab39` dừng chỗ khác).
3. Thấy thêm: worktree trong `.claude/worktrees` đã mất `.git` thì git đọc nhầm trạng thái của thư mục chính.

## Thiết kế

- Giữ khi file `HEAD` của worktree được ghi sau `lastSeen` của chủ, hoặc nhánh khác nhánh trong sổ. **Bỏ:** ghi chủ ở SessionStart, vì chat chạy hook của bản script cũ trong worktree cũ thì không ghi.
- Đổi tên thư mục rồi mới xoá. **Bỏ:** thử đổi tên rồi đổi lại trước khi gọi `git worktree remove`, vì không tránh được đường dẫn quá dài và hết giờ.
- Mất `.git` → giữ, nói là hỏng, để user quyết.

## Tiêu chí xong

- [x] Thư mục vừa có chat khác mở thì giữ; test đỏ trước, xanh sau — kiểm: `pnpm test:worktree-clean` → đỏ 7 trước khi sửa, 20 pass sau khi sửa
- [x] File đang mở: giữ, còn đủ file; xoá dở: báo chỗ còn sót, lần sau xoá nốt — kiểm: cùng lệnh, nhóm "xoá không được dừng nửa chừng"
- [x] Worktree đã xong và chủ đã im vẫn được dọn cả thư mục lẫn nhánh — kiểm: cùng lệnh, test "chủ im, không ai mở lại"
- [x] Chạy `--dry-run` trên repo thật: không định xoá thư mục nào đang dùng, 7 thư mục hỏng được báo là hỏng
