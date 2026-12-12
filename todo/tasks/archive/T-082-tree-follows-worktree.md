---
id: T-082
title: Cây file theo thư mục của chat (worktree)
type: fix
status: done
phase: verify
area: [studio, core]
size: S
model: sonnet
depends: []
branch: fix/T-082-tree-follows-worktree
pr: 298
created: 2026-12-12
updated: 2026-12-12
---

## Ý bạn

- 🤖 **Đề xuất:** cây file lấy thư mục của chat đang mở, đổi chat thì cây đổi theo.
- 👤 **Yêu cầu:** "Bắt đầu T-082 … bạn tự động làm … tự verify lại đề xuất … không cần hỏi tôi" (gồm tự merge, Auto-fix, dọn worktree, pull main).
- Nguồn: chat `/todo` 2026-12-12

## Mục tiêu

Chat bị tách sang worktree thì cây file, khung xem file, ảnh trong câu trả lời và nút VS Code cho thấy đúng file AI đang sửa, không phải bản ở thư mục chính.

## Phạm vi

**Làm:** mọi chỗ đọc file theo chat đang mở dùng "thư mục của chat".
**Không làm:** danh sách file gợi ý trong ô nhập (chỉ đọc một lần lúc mở thư mục, cũ cả ở chat thường); hiện lại dải worktree của chat mở lại trước tin nhắn đầu; Preview, Lesson, Settings (theo dự án, không theo chat).

## Bối cảnh

- Renderer chỉ biết worktree từ trả lời `session.create` (`worktrees[sessionId]`, mất khi mở lại app). `worktree.path` là gốc worktree, còn AI chạy ở `<worktree>/<thư mục con>` khi workspace là thư mục con của repo (`manager.ts` → `create`, `workCwd`).
- `Explorer`, `openFile`, đọc lại file, ảnh (`ChatPane` → `workspace`), `VsCodeButton` đều nhận `workspace`. Terminal đã đúng (`sessions.cwdOf`).
- `Explorer` gắn với `key={workspace}`; `WorkspaceWatcher` theo dõi một thư mục một lúc.

## Tái hiện

Mở repo → bật worktree "Always" → gửi một tin → tạo file trong worktree. Mong đợi: cây file hiện file đó. Thực tế: cây hiện thư mục chính.

## Thiết kế

1. **Lõi nói thư mục của chat.** `session.create` trả thêm `folder` (cwd của chat). RPC mới `session.folder {session_id}` → `{ folder: string | null }`: chat đang mở → `cwd`; chưa mở (app vừa bật lại) → `cwd` trong nhật ký; không biết **hoặc thư mục không còn** (kiểm `stat` cả chat đang mở: fork dùng chung worktree đã bị discard) → `null`. Thêm vào `PASS` (`coreRoute.ts`), không vào `REMOTE_ALLOW`.
2. **Renderer tính `chatFolder`** (`renderer/chatFolder.ts`, thuần, có test): thư mục của chat nếu chat thuộc workspace đang mở và khác workspace; còn lại là `workspace`. Cache theo `sessionId`: nạp từ `session.create`, hỏi lại khi đổi `sessionId`, lõi lên, `worktrees[sessionId]` đổi. Discard thì đặt ngay về workspace.
3. **Một danh sách gốc dùng chung** `[chatFolder, worktreeRoot, workspace]`: nhãn đường dẫn, `vscodeTarget` (đường dẫn tương đối → gốc **đầu**, trước đây gốc cuối), chọn gốc để đọc file (đường dẫn tuyệt đối → gốc chứa nó). `chatFolder` cho Explorer (kèm biểu tượng nhánh + đường dẫn khi khác workspace), `openFile`, đọc lại file, ảnh trong chat, nhãn diff trên cây (đổi sang đường dẫn tương đối).
4. **Đổi thư mục khi đang xem file:** nhớ file đang xem được đọc từ thư mục nào; khi thư mục **đã biết** khác đi thì đọc lại, không có thì đóng khung xem. Chưa biết thư mục thì chờ. `openFile` trả lời muộn sau khi đã đổi thì bỏ.
5. **Giữ thư mục đang mở trên cây** khi đổi giữa thư mục chính và worktree (`Explorer` gắn `key={chatFolder}`, không nhớ thì cây bị gập lại mỗi lần đổi chat: tệ hơn hiện nay).
6. **Watcher:** ghi thư mục muốn theo dõi ngay khi gọi (trước `await`), lượt `start` cũ tự bỏ, `stop` so với thư mục muốn theo dõi. Không cần ngừng theo dõi trước khi xoá worktree: test discard trong lúc đang theo dõi qua trên Windows.
7. Đọc lại file đang xem gộp vào một effect (diff đổi hoặc thư mục đổi) để lần đọc cũ không ghi đè lần mới.

**Tự rà + phản biện độc lập (2026-12-12):**
- Đúng, đã sửa: VS Code mở bản ở thư mục chính (`vscodeTarget` lấy gốc cuối); chat fork trỏ vào worktree đã xoá; lúc chưa biết thư mục bị coi là workspace → thêm `folder` vào `session.create`; `unwatch` trong lúc `start` đang chờ bị bỏ qua.
- Đúng một phần: "ngừng theo dõi trước khi xoá" chưa chứng minh là cần → kiểm bằng test trước.
- Không theo: bỏ bước giữ thư mục đang mở (bỏ thì đổi chat làm cây gập lại).

**Đã cân nhắc, bỏ:**
- Chỉ dùng `worktrees[sessionId].path` ở renderer: sai sau khi mở lại app và khi workspace là thư mục con.
- Lưu thư mục vào lịch sử chat ở renderer: hai nguồn sự thật, chat cũ không có.
- Dùng `session.list` (đã có `cwd`): đọc mọi nhật ký và có thể hỏi Claude tên chat mỗi lần đổi chat.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `playwright test e2e/explorer-worktree.spec.ts` → đỏ trên bản cũ, 1 pass
- [x] Cây file, khung xem code theo đúng thư mục của chat, cả sau khi tải lại cửa sổ — kiểm: spec trên; cả bộ e2e AI giả → 17 pass
- [x] Lõi trả đúng thư mục (thư mục con, mở lại, fork, đã discard) — kiểm: `vitest run src/sessions/reopen.test.ts src/fs/watch.test.ts` → 20 pass
- [x] Studio: kiểu và test — kiểm: `tsc --noEmit`, `pnpm --filter @silence/studio test` → 554 pass
- [x] Toàn bộ test lõi ở máy — kiểm: `pnpm --filter @silence/core test` → 1 test xếp hàng đỏ khi chạy chung, riêng file đó 17/17 (3 lần)
- [ ] (user) Mở một chat có worktree trên app thật, xem cây file và biểu tượng nhánh

## Phát sinh

- **CI không chặn test lõi đỏ:** bước "Core (type-check, test, build)" chạy bằng PowerShell nên chỉ xét mã thoát của lệnh cuối. PR #296 có 5 file test đỏ mà vẫn xanh; ở máy các file đó qua (trừ `jsonrpc.test.ts`, thiếu 3 tên lệnh, đã bổ sung trong PR này).
- Discard worktree dùng chung với chat fork thì xoá luôn thư mục của chat fork (`worktreeDiscard` không kiểm "shared" như khi xoá chat).
- Chập chờn lúc máy bận: `e2e/approval-expired.spec.ts` (đỏ 1 lần, 5/5 sau đó), test xếp hàng trong `worktrees.test.ts`.

## Nhật ký

### 2026-12-12 · CI đỏ sau khi mở PR

- Phát hiện: `create` tính cwd của chat tách bằng `path.relative(root, cwd)` với `root` do git viết; thư mục mở qua junction hoặc tên rút gọn 8.3 (máy CI: `RUNNER~1`) thì cwd trỏ ra ngoài worktree. Lỗi có sẵn, làm e2e mới đỏ trên CI.
- Quyết định: dùng `git rev-parse --show-prefix` (`repoPrefix`); test junction đỏ trước, xanh sau; e2e chạy qua TEMP junction → 4 pass; toàn bộ test lõi → 623 pass.
