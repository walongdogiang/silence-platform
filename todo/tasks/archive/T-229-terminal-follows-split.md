---
id: T-229
title: Terminal của chat đi theo worktree khi chat tự tách
type: fix
status: done
phase: verify
area: [core, studio]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-229-terminal-follows-split
pr: 374
created: 2026-12-21
updated: 2026-12-21
---

## Ý bạn

- 👤 **Chọn:** việc T-229 từ danh sách Later, bằng `/work T-229`.
- 🤖 **Đề xuất:** terminal tự mở lại ở worktree nếu chưa dùng; đã dùng thì giữ và in dòng nhắc `cd`.
- 👤 **Chọn:** "Mở lại nếu chưa dùng (Khuyến nghị)".
- Nguồn: chat /work T-229 · 2026-12-21

## Mục tiêu

Sau khi chat Worktree: auto tự tách sang worktree riêng (T-228), terminal của chat không còn đứng ở repo chính, để `pnpm test` trong đó không chạy nhầm code cũ.

## Bối cảnh

Ở chế độ Worktree: auto (T-228), chat đọc ở repo chính và chỉ chuyển sang worktree riêng khi AI bắt đầu sửa file.
Cây file, xem file và thẻ gộp đã đi theo worktree, nhưng **terminal của chat vẫn ở repo chính**: shell được mở lúc tạo chat, ở thư mục cũ, và không ai mở lại.
Hậu quả: bạn gõ `pnpm test` trong terminal của chat là test code cũ, có thể báo xanh giả.

**Đã chốt (bạn chọn):** sau khi tách, terminal tự mở lại ở worktree **nếu bạn chưa chạy lệnh nào trong đó**. Đã chạy lệnh (vd đang chạy dev server) thì giữ nguyên terminal, in một dòng nhắc kèm lệnh `cd '<worktree>'` để chép.

## Thiết kế

- **Lõi nhớ thư mục và việc đã dùng của từng terminal** (`packages/core/src/terminal/terminals.ts`, lớp `Terminals`): mỗi chat giữ `{ pty, cwd, used }`. `used` = đã có lần ghi chứa `\r` hoặc `\n` (đã bấm Enter / dán nhiều dòng). Phản hồi tự động của xterm (vd `ESC[..R`) không có Enter nên không tính.
- **`start(..., ifMissing)` sửa luật giữ shell:** shell đang chạy ở **đúng thư mục** → giữ (như cũ). Shell **chưa dùng** mà ở **thư mục khác** với thư mục hiện tại của chat → tắt và mở lại ở thư mục mới. Shell **đã dùng** ở thư mục khác → giữ, báo `stale: true`. Trả về `{ started, stale }`.
  - Lợi: tự lành cả khi Studio lỡ sự kiện tách (reload cửa sổ đúng lúc đó): lần mở chat sau cũng chuyển terminal.
- **RPC `terminal.start`** (`packages/core/src/core.ts`): trả thêm `stale` khi có. Không thêm tham số mới.
- **Studio** (`apps/studio/src/renderer/App.tsx`, nhánh `worktree_split`): gọi `terminal.start { if_missing: true, ...termSize() }` cho chat đó, rồi ghi một dòng mờ vào bộ đệm terminal của chat (`termBufs`), vẽ ra xterm nếu chat đang mở:
  - mở lại → "This chat moved to its own worktree; the terminal restarted there: {path}"
  - giữ → "This chat moved to its own worktree. This terminal is still in the old folder; to follow it, run: cd '{path}'"
  - Chữ ở bảng `en` của `i18n.ts`; chọn dòng nào nằm trong hàm thuần mới `renderer/terminalFollow.ts` (`splitTerminalNote`) để test được.
- Dùng lại: `Terminals.start`/`stop`, `sessions.cwdOf` (đã trả thư mục worktree sau tách), `termBufs`, `termSize()`, kiểu dòng mờ của `terminal.startsWithChat`.

**Không làm:**
- Chat đã chạy lệnh trong terminal: không tự `cd` hộ (gõ vào shell đang chạy lệnh có thể phá lệnh đó).
- Terminal của chat `always`/`never`: không đổi (không có lần tách giữa chừng).

## Kế hoạch

1. [x] Nhận việc: `todo-claims claim T-229`, worktree `fix/T-229-terminal-follows-split`, claim lại trong worktree kèm `--areas "packages/core/src/terminal/**,packages/core/src/core.ts,apps/studio/src/renderer/**,apps/studio/e2e/split.spec.ts,docs/**"`; tạo `todo/tasks/T-229-terminal-follows-split.md` (Kế hoạch + Tiêu chí dưới đây), chuyển dòng sang Now.
2. [x] **Test tái hiện, chạy thấy đỏ trước:** `terminals.test.ts` thêm 3 ca (fake pty): shell chưa dùng ở thư mục cũ + `ifMissing` với thư mục mới → shell cũ bị tắt, shell mới ở thư mục mới, `started: true`; đã ghi `"dir\r"` → giữ, `stale: true`; cùng thư mục → giữ, không stale. Thêm bước vào `e2e/split.spec.ts`: sau khi tách, mở tab Terminal, gõ `echo $PWD` → `.xterm-rows` chứa **tên thư mục cuối** của worktree (không so cả đường dẫn vì xterm có thể ngắt dòng); làm sau khi lượt xong (đỏ trước khi sửa).
3. [x] Sửa `Terminals` + `core.ts` (bước "Cách làm"); `rpc.test.ts`: kết quả `terminal.start` vẫn `{ ok, started }` khi không stale.
4. [x] Sửa Studio: `terminalFollow.ts` + test vitest, nhánh `worktree_split` trong `App.tsx`, 2 chuỗi `i18n.ts`. e2e kiểm thêm dòng "the terminal restarted there".
5. [x] Docs: `.claude/rules/frontend-shell.md` (dòng terminal theo chat), `docs/frontend/composer.md` (đoạn Worktree: terminal cũng chuyển theo), `docs/frontend/layout.md` (mục Terminal: luật `if_missing` mới + dòng nhắc sau tách), `docs/codemap.md` dòng 77.
6. [x] Kiểm theo phạm vi, PR, CI, merge theo `task-git`; đóng việc trong PR.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/terminal/terminals.test.ts` → 5 ca đỏ trước, 11/11 xanh sau
- [x] RPC terminal không đổi với ca cũ — kiểm: `pnpm --filter @silence/core exec vitest run src/terminal/rpc.test.ts` → terminals + rpc: 16 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Studio tsc + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test` → tsc sạch, 98 file / 660 pass
- [x] Trên app thật (AI giả): sau tách, terminal của chat ở worktree và có dòng nhắc — kiểm: `pnpm studio:e2e` với `split.spec.ts` và `terminal.spec.ts` → split.spec.ts (2 ca) + terminal.spec.ts: 3 pass; CI studio-e2e pass
- [x] Docs/rule — kiểm: `pnpm check:docs`, `pnpm check:rules` → check:docs 32 OK, check:rules 6 OK
- [x] Test lõi toàn bộ xanh — kiểm: `ci-ok` của PR → `ci-ok` xanh trên PR #374
- [ ] (user) Mở Studio, chat Worktree: auto, nhờ AI sửa một file, mở tab Terminal: thấy dòng "restarted there" và `pwd` là thư mục worktree

## Phát sinh

- Shell mở lại không có dòng nhắc "restarted": nghi ConPTY xoá màn hình lúc shell khởi động (suy luận, chưa chứng minh). Đã bỏ dòng đó; dấu nhắc lệnh tự ghi thư mục mới.

## Nhật ký

### 2026-12-21 · xong · Sonnet
- Quyết định: chỉ in dòng nhắc cho terminal đã dùng (stale); shell mở lại thì im vì dòng nhắc bị xoá khi shell mới khởi động.
