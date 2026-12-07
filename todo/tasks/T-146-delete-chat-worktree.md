---
id: T-146
title: Xoá chat đã tách worktree thì dọn worktree và nhánh silence/… khi không còn việc dở
type: fix
status: in-progress
phase: verify
area: [core, studio]
size: S
model: opus
model-build:
depends: []
branch: fix/T-146-delete-chat-worktree
pr:
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 👤 **Yêu cầu:** xoá chat đã tách worktree (vd chat fork khi thư mục có file chưa commit) thì worktree và nhánh `silence/…` vẫn còn; xem cố ý hay lỗi, lỗi thì dọn khi sạch, không bao giờ xoá việc chưa commit/chưa gộp.
- 👤 **Muốn:** agent tự phản biện tới phương án tối ưu rồi làm luôn tới merge, không hỏi.
- Nguồn: thấy khi kiểm tay T-137 · 2026-12-07

## Mục tiêu

Xoá một chat không để lại worktree mồ côi (thư mục ở `%LOCALAPPDATA%/silence/worktrees/…` + nhánh `silence/…`) khi trong đó không còn gì chưa gộp; còn việc dở thì giữ và báo user nơi nó nằm.

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `deleteOne`, `delete`, `worktreeDiscard`
- `packages/core/src/worktrees/worktrees.ts` → `createWorktree`, `discardWorktree`
- `docs/adapters/protocol.md` mục Cô lập (1.11): "Đóng chat không xoá worktree"

## Tái hiện

1. Chat A ở repo, checkout có file chưa commit → chat B (hoặc fork) tách sang worktree `silence/<tên>`.
2. Xoá chat B (`session.delete`).
3. Mong đợi: worktree sạch, không commit mới → thư mục và nhánh biến mất. Thực tế: cả hai còn lại, không còn chỗ nào trong app để gộp hay bỏ.

## Thiết kế

**Cố ý hay lỗi: lỗi.** Spec chỉ nói *đóng* chat không xoá worktree (để mở lại còn làm tiếp). *Xoá* chat thì log của chat bị xoá; worktree không còn được app nhắc tới (thẻ gộp/bỏ sống trong chat, `session.start` chỉ còn trong log vừa xoá), nên nó là rác chỉ dọn được bằng git tay. ADR 0007 không nói gì về điều này. `deleteOne` đơn giản là chưa bao giờ đụng worktree.

Phương án (tiêu chí: không bao giờ mất việc của user > không để rác > ít thay đổi):

- **a) Lõi dọn khi xoá, có điều kiện an toàn; giữ và báo khi còn việc dở** (đã chốt). Điều kiện xoá, đủ cả:
  1. thư mục của chat nằm trong một worktree do 5ilence tạo: dưới `worktreeBase`, nhánh `silence/…`, khác checkout chính;
  2. sạch: `git status --porcelain` rỗng (file ignored không tính, như quy tắc dọn worktree của repo và như `git worktree remove` không `--force`);
  3. không có commit chỉ nằm trên nhánh này: `git rev-list HEAD --not <mọi nhánh khác, local + remote>` rỗng (đã gộp, hoặc chưa commit gì);
  4. không chat nào khác (đang mở hay còn log) làm việc trong worktree đó.
  Xoá bằng `git worktree remove` **không** `--force` (git từ chối lần nữa nếu bẩn), rồi `git branch -D`. Không đạt → giữ, ghi audit `worktree.kept`, trả `kept_worktrees` trong kết quả `session.delete`; Studio hiện thông báo kèm đường dẫn.
- **b) Chặn xoá chat khi worktree còn việc dở.** Bỏ: user đã chọn xoá và đã qua 8 giây hoàn tác; chặn lúc đó gây khó hiểu, và chat bị kẹt.
- **c) Luôn xoá (`discardWorktree`, `--force`).** Bỏ: mất việc chưa gộp.
- **d) Chỉ ghi audit, không UI.** Bỏ: user không biết việc dở nằm đâu.

**Tự rà phương án a:**
- Vòng 1: fork từ chat trong worktree có thể làm việc trong cùng worktree → thêm điều kiện 4. Hàm cũ `worktreeDiscard` vẫn đóng chat rồi xoá log? Không: nó chỉ đóng phiên, log còn; xoá chat sau đó thì worktree đã mất → `findWorktree` trả null, không lỗi.
- Vòng 2: `prune` và "đổi chế độ worktree của chat trống" (`changeWorktreeMode` gọi `session.delete`) cũng đi qua `deleteOne` → hưởng luôn, và worktree trống vừa tạo cho chế độ "on" giờ được dọn (trước cũng rò). Nhánh đã gộp qua thẻ Gộp: tip nằm trong nhánh base → điều kiện 3 đạt → dọn. Thư mục worktree đã bị xoá tay: `repoRoot` null → bỏ qua.
- Vòng 4 (khi chạy test an toàn): `git rev-list --not --exclude=refs/heads/<nhánh> --branches` **không** loại được nhánh (với `--branches`, `--exclude` cần tên ngắn `silence/x`), nên nhánh tự đếm mình là "đã gộp" và worktree có commit chưa gộp bị xoá. Test an toàn bắt được; sửa thành `--exclude=<nhánh>` và đầu ra không phải số thì giữ (`failed`).
- Vòng 3: đường dẫn Windows (hoa/thường, `C:/` vs `C:\`) → so bằng `realpath` + chữ thường trên win32. Không thấy lỗi mới.

Ràng buộc không được phá: không bao giờ xoá worktree bẩn / có commit chưa gộp / không phải của 5ilence; không đổi hành vi *đóng* chat.

## Kế hoạch

1. [x] Test đỏ: xoá chat có worktree sạch → thư mục và nhánh còn (`worktrees.test.ts`) · kiểm: `npx vitest run src/worktrees` đỏ
2. [x] `worktrees.ts`: `findWorktree(cwd, base)` + `removeIfDone(w)` · `manager.ts::deleteOne` gọi sau khi xoá log; kết quả `kept_worktrees`; audit `worktree.remove` / `worktree.kept`
3. [x] Test an toàn: worktree bẩn, nhánh có commit chưa gộp, worktree chat khác đang dùng → không xoá, có trong `kept_worktrees`
4. [x] Protocol `SessionDeleteResult.kept_worktrees`; Studio `commitDelete` hiện thông báo khi giữ
5. [x] Docs: `docs/adapters/protocol.md` (1.11 + mục xoá), `docs/frontend/chat.md` nếu có mục xoá chat; codemap

## Tiêu chí xong

- [x] Test tái hiện: xoá chat có worktree sạch thì worktree + nhánh biến mất (đỏ trước, xanh sau) — kiểm: `npx vitest run src/worktrees` → trước sửa 2 fail, sau sửa 13 pass
- [x] Test an toàn: worktree bẩn / nhánh có commit chưa gộp / worktree chat khác dùng không bị xoá, nằm trong `kept_worktrees` — kiểm: `npx vitest run src/worktrees` → 13 pass (test này bắt được lỗi `--exclude` ở vòng 4)
- [x] Lõi typecheck + test xanh — kiểm: `npm run typecheck --workspace @silence/core` → 0 lỗi, `npm test --workspace @silence/core` → 455 pass, 10 skip
- [x] Studio typecheck + test xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi, `npm test --workspace @silence/studio` → 463 pass
- [x] Docs + rule cập nhật — kiểm: `npm run check:docs` → OK 29 file, `npm run check:rules` → OK 5 rule
- [ ] (user) Trong Studio: fork chat khi thư mục có file chưa commit, xoá chat fork → thư mục worktree biến mất; sửa file trong fork rồi xoá → hiện thông báo giữ worktree kèm đường dẫn

## Nhật ký

### 2026-12-07 · design → build · Opus
- Quyết định: lỗi, sửa theo phương án a (xem Thiết kế); user cho tự quyết, không qua cổng hỏi.
- Đã thử, bỏ: `--exclude=refs/heads/…` (xem Thiết kế, vòng 4).
- Quyết định: Studio không phụ thuộc `@silence/protocol` nên `KeptReason` khai báo lại ở `KeptWorktreeToast.tsx`; chỉ `commitDelete` (xoá một chat) hiện thông báo.

## Phát sinh

- "Xoá toàn bộ" (Settings → Dữ liệu) và dọn chat cũ (`session.prune`) cũng dọn worktree, nhưng worktree bị giữ chỉ ghi audit, không hiện thông báo; cân nhắc báo gộp một dòng ở Settings.
- Thông báo worktree bị giữ chưa có nút mở thư mục / copy đường dẫn (đường dẫn chọn và copy tay được).
