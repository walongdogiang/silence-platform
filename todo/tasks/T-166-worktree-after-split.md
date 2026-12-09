---
id: T-166
title: Vá worktree sau khi tách: mở lại / fork chat mất thẻ gộp, gộp báo thành công giả
type: fix
status: in-progress
phase: verify
area: [core, studio]
size: S
model: opus
model-build:
depends: []
branch: fix/T-166-worktree-after-split
pr:
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** worktree của 5ilence hoạt động thế nào so với Claude desktop, chỗ nào tệ hơn.
- 🤖 **Trả lời:** việc tách worktree chạy được; chỗ yếu nằm sau khi tách. Phản biện độc lập (subagent) tìm thêm lỗi gộp báo thành công giả.
- 👤 **Yêu cầu:** đề xuất phải tốt trước khi chốt, rà độc lập.
- 👤 **Chọn:** tách việc nhỏ riêng cho 3 chỗ vá; phần luật tách để T-089.
- Nguồn: chat hỏi về worktree · 2026-12-09

## Mục tiêu

Code làm trong worktree của chat không bao giờ bị kẹt hay bị báo gộp sai. `model: opus` vì hai lỗi mới suy từ code, chưa tái hiện.

## Phạm vi sơ bộ

Bắt đầu bằng test tái hiện lỗi 1 và 2 (đỏ trước khi sửa); cả hai mới suy từ code ở `origin/main` 76a9b07, chưa chạy.

1. **Mở lại chat mất banner và thẻ gộp/bỏ.** Nhánh `reopen` trong `SessionManager.create` (`packages/core/src/sessions/manager.ts`, quanh dòng 467) không dựng lại `worktree`; danh sách worktree của renderer chỉ nằm trong bộ nhớ (`apps/studio/src/renderer/App.tsx`). `docs/frontend/chat.md` (mục mở lại chat) ghi "Chưa có: thẻ gộp/bỏ worktree cho chat đã mở lại". Hướng: dựng lại từ `findWorktree(cwd)` hoặc bản ghi audit `worktree.create`; `baseSha` lấy bằng `git merge-base` với base. Kiểm luôn chat fork từ chat có worktree (fork tạo với `worktree: "off"`, chắc cũng mất thẻ — suy đoán).
2. **Nút Gộp báo thành công giả khi agent đổi nhánh trong worktree.** `mergeWorktree` (`packages/core/src/worktrees/worktrees.ts`) commit vào nhánh đang checkout rồi merge `w.branch` (`silence/…`), nhánh này vẫn ở `baseSha` → "Already up to date", mã 0 → thẻ báo đã gộp, `baseSha` dời, thẻ biến mất. Hướng: nhánh đang checkout khác `w.branch` → từ chối, nói rõ nhánh nào; không có gì để gộp → không báo `ok`. Liên quan: `findWorktree` chỉ nhận nhánh `silence/`, nên xoá chat thì worktree này không được dọn, không có thông báo giữ lại.
3. **Gộp thẳng vào nhánh mặc định.** Thư mục chính đang ở nhánh mặc định (thường `main`) và repo có remote → thẻ nhắc nên push nhánh và mở PR thay vì gộp thẳng (gộp vào `main` ở máy làm lệch `origin/main`). Chữ trên thẻ là quyết định sản phẩm, chốt ở cổng duyệt.

Không làm (thuộc T-089): luật tách của chế độ Auto, cài đặt "luôn tách worktree" mặc định, nút push + mở PR.

## Tái hiện

Ở `origin/main` f4240ba, test viết trước khi sửa, chạy đỏ:

1. **Lỗi 1 có thật.** `reopen.test.ts` "a chat split into a worktree gets its worktree and merge card back when reopened": mở lại chat có worktree → `worktree: null`. Nguyên nhân: `session.start` ghi `cwd` là thư mục worktree; lúc mở lại `repoRoot(cwd)` ra chính worktree, không dựng `s.worktree` → không có banner, không có thẻ, `worktree.merge` báo "this chat has no worktree". Chat fork từ chat có worktree: `fork` gọi `create { workspace: s.cwd, worktree: "off" }` → cùng tình trạng.
2. **Lỗi 2 có thật.** `worktrees.test.ts` "refuses to merge when the agent switched the worktree to another branch": agent `git checkout -b feature/x` trong worktree → `mergeWorktree` commit vào `feature/x`, merge `silence/…` (không đổi) → "Already up to date" → `ok: true`. Kèm "does not report a merge when there is nothing to merge": worktree không đổi gì → vẫn `ok: true`.
3. **Lỗi 3 bỏ khỏi việc này** (user chốt 2026-12-09 sau phản biện): dòng nhắc PR trên thẻ gộp là vá sai tầng; luồng đúng (worktree mặc định → nút Push + mở PR → CI → merge) chuyển sang T-089, đã viết lại.

## Thiết kế

1. **Dựng lại worktree khi mở lại / fork** (`create`, nhánh `reopen` và mọi `want === "off"` có `cwd` trong worktree): `findWorktree(cwd)` (đã có, chỉ nhận worktree 5ilence trên nhánh `silence/`) → `path`, `branch`, `root`. `base` và `reason` lấy từ bản ghi audit `worktree.create` cùng `path` (chat nào cũng được, để fork dùng chung); không có bản ghi → `base` = nhánh đang checkout ở thư mục chính, `reason` = `forced`. `baseSha` = `git merge-base <base> <branch>`: chưa gộp lần nào thì là điểm tách, đã gộp thì là đỉnh nhánh lúc gộp (merge `--no-ff` làm nó thành tổ tiên của base) → thẻ chỉ đếm phần chưa gộp. `s.root` = thư mục chính (như chat tách mới).
   - `worktreeChanges` tính lại `baseSha` bằng merge-base mỗi lần (lùi về giá trị cũ khi git lỗi), để hai chat dùng chung một worktree (fork) không hiện lại phần chat kia đã gộp.
   - Agent đã đổi nhánh trong worktree rồi mới mở lại → `findWorktree` trả null, chat mở lại không có thẻ (như hiện nay). Ghi vào Phát sinh, không làm ở đây.
2. **Gộp từ chối khi nhánh trong worktree không phải `w.branch`**: báo "the worktree is on <x>, not <branch>; switch back to <branch> (or merge <x> yourself)". Không có commit nào của nhánh chưa nằm trong base (sau khi commit phần sót) → `ok: false`, "nothing to merge". Kiểm trước khi `git add -A` + commit để không commit lên nhánh lạ.

## Kế hoạch

1. [x] Test tái hiện lỗi 1, 2, chạy đỏ (`reopen.test.ts`, `worktrees.test.ts`).
2. [x] `worktrees.ts`: `restoreWorktree` + merge-base trong `worktreeChanges`; `mergeWorktree` kiểm nhánh và "nothing to merge".
3. [x] `manager.ts` `create`: gọi `restoreWorktree` khi không tách mới; `worktreeRecord` tra audit `worktree.create`.
4. [x] Test fork từ chat có worktree có thẻ.
5. [x] Docs: `docs/frontend/chat.md`, `docs/frontend/layout.md`, `docs/codemap.md`; viết lại T-089.

## Tiêu chí xong

- [x] Test tái hiện lỗi 1, 2: đỏ trước, xanh sau — kiểm: `vitest run src/sessions/reopen.test.ts src/worktrees/worktrees.test.ts` → trước sửa 3 đỏ; sau sửa 26/26 xanh
- [x] Chat fork từ chat có worktree có banner + thẻ; gộp ở chat này thì thẻ chat kia không hiện lại — kiểm: test "a chat forked from a worktree chat…" xanh
- [x] Lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` xanh; `pnpm --filter @silence/core test` 506/506 xanh (lần chạy có sửa lỗi 1–2). Lần chạy sau khi gỡ phần nhắc PR: 504 xanh, 1 test Electron + 1 file Playwright hỏng vì máy đang chạy 13 tiến trình Electron của chat khác (không đụng code worktree); CI kiểm lại
- [x] Docs — kiểm: `pnpm check:docs` → OK 30 file
- [ ] (user) Trên Studio thật: tách worktree, tắt app, mở lại chat → thẻ gộp còn, Gộp được

## Nhật ký

### 2026-12-09 · bước 1 · Opus
- Lỗi 1 và 2 tái hiện bằng test; lỗi 3 chờ user chốt chữ trên thẻ.
- Bước kế: bước 2–4 (không phụ thuộc chữ của lỗi 3).

### 2026-12-09 · verify · Opus
- Quyết định: bỏ lỗi 3 (user chốt sau phản biện), gỡ `suggestsPullRequest`/`pr_hint`; T-089 viết lại thành luồng giao code đầy đủ.
- Phát hiện: test "merge commits the leftovers" có lúc hỏng vì `log -2` hoà thứ tự khi hai commit cùng giây → sửa dùng `HEAD^2`.
- Studio không đổi: renderer đã nhận `worktree` từ `session.create` khi mở lại.

## Phát sinh

- Agent đổi nhánh trong worktree rồi mới mở lại chat → `findWorktree` chỉ nhận nhánh `silence/` nên chat mở lại không có thẻ; thẻ của chat đang sống thì đã báo rõ. Gộp vào T-089 nếu cần.
