---
id: T-036
title: Chat mở lại (đổi model, mã phiên mới) vẫn được nhận là cùng chat chủ worktree
type: fix
status: in-progress
phase: verify
area: [agent-kit]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-036-chat-reopen-identity
pr:
created: 2026-11-26
updated: 2026-12-06
---

## Mục tiêu

Khi app mở lại một chat với mã phiên mới (vd đổi model giữa chừng), sổ chủ worktree vẫn coi đó là cùng chat. Hiện tại hook chặn commit trong worktree chính chat đó vừa tạo. Model `opus`: chưa rõ dấu hiệu nào nối phiên mới với phiên cũ.

## Phạm vi

**Làm:** nhận ra phiên mở lại trong `scripts/todo-owner.mjs` (`ensureChat`, `sameOwner`, `touchChat`) và trong `claim` (`scripts/todo-claims.mjs`); test tái hiện trong `scripts/todo.test.mjs` (đỏ trước, xanh sau).

**Không làm:** phiên con (T-025), dọn mục worktree đã xoá (T-026).

## Đọc trước

- `scripts/todo-owner.mjs` (`ensureChat`, `sameOwner`, `touchChat`, `guardGit`)
- `scripts/todo-claims.mjs` → `claim` (nhánh `sameChat`)
- `scripts/todo-hook.mjs` → `handle` (gọi `ensureChat` mọi sự kiện, `touchChat`)

## Bối cảnh

Gặp 2 lần, lần nào cũng phải chép thay đổi sang worktree/nhánh mới:
- 2026-11-26: phiên `5314be98` → `0056fe73` → `ff6d0f8e`.
- 2026-12-06 (T-126): phiên `d95ba80b` → `fb8cf176`.

## Tái hiện

Dữ kiện đọc trên máy (transcript `~/.claude/projects/**`, sổ `todo-claims.json`), 2026-12-06:
- Đổi model trong app tạo phiên mới với SessionStart `source: "fork"` (sổ ghi `sessions[fb8cf176].chat = "fb8cf176…"` → nhánh `fork` của `ensureChat` đã chạy). Transcript mới chép cả lịch sử, uuid đầu giống phiên cũ (`fdf933d2…`).
- Dòng đầu transcript mới có bản ghi `{"type":"derived-from","sessions":[…,{"id":"d95ba80b…","via":"fork"},…]}`: nêu phiên cha. `via` có `launch`, `fork`, `clear`, `resume`. Đổi model và "Fork chat" thật đều ghi `via: fork` → **không phân biệt được lúc phiên bắt đầu**.
- 21/21 lần `via: fork` trong 20 ngày trên máy: phiên cha không có thêm tin user/assistant nào sau khi phiên con được tạo; hook của phiên cha cũng im (vd `sessions[d95ba80b].lastSeen` 03:21:45 < phiên con tạo 03:22:02).

## Thiết kế

Dấu hiệu phân biệt: **phiên cha còn hoạt động sau khi phiên con ra đời hay không**. Đổi model: phiên cha dừng hẳn. Fork thật chạy song song: phiên cha còn chạy.

- `ensureChat` khi `source === "fork"`: ngoài `chat = session` (giữ như cũ), ghi `forkOf` = các mã `via: fork` trong bản ghi `derived-from` của transcript, và `started` = lúc hook chạy.
- Hàm mới `inherits(book, session, ownerSession, ownerLastSeen)`: đúng khi `ownerSession ∈ forkOf` và chủ không hoạt động từ lúc phiên con bắt đầu (`ownerLastSeen < started`).
- `sameOwner` (worktree) và `claim` (`sameChat`) dùng thêm `inherits` → phiên con tự nhận lại worktree và việc, không hỏi.
- Chỉ nhận khi phiên con thật sự đụng worktree (`mayUse` trong `guardGit`, `setOwner`); `touchChat` không tự nhận, để fork thật chỉ hỏi bên lề không lấy mất worktree của chat cha. Nhận xong, `setOwner` ghi chat của phiên con → phiên cha sống lại bị chặn như chat khác.

Hệ quả: fork thật mà phiên cha đang im, phiên con commit trước → phiên con giữ worktree; phiên cha sống lại thì bị chặn như chat khác (đúng luật một worktree một chat).

Đã bỏ: (b) coi mọi `fork` là cùng chat — fork thật chạy song song sẽ cùng ghi một worktree; (c) quyết ngay lúc SessionStart theo thời gian im của cha — chưa biết cha có sống lại không, và quyết rồi thì không sửa được.

## Kế hoạch

1. [x] Test tái hiện trong `scripts/todo.test.mjs`: sổ có worktree + việc do `d95ba80b` giữ; phiên `fb8cf176` bắt đầu với `source: "fork"`, transcript có `derived-from` → `guardGit` cho `git commit` trả `allow`, `claim` nhận lại không cần `--takeover`. Chạy thấy đỏ. Kèm test fork thật: cha hoạt động sau khi con bắt đầu → `guardGit` vẫn `deny`, `claim` vẫn từ chối; và sau khi con nhận worktree, cha sống lại bị chặn.
2. [x] `todo-owner.mjs`: `forkParents(text)` đọc `derived-from`; `ensureChat` ghi `forkOf`, `started`; `inherits`; dùng trong `sameOwner`; `touchChat` cập nhật `chat`. Kiểm: test bước 1 xanh.
3. [x] `todo-claims.mjs` → `claim`: `sameChat` gồm `inherits`. Kiểm: test bước 1 xanh.
4. [x] Cập nhật ghi chú đầu `todo-owner.mjs` và mục Chuyển giao của skill `todo` nếu câu chữ sai. Kiểm: đọc lại (skill vẫn đúng: "cùng chat mở lại thì claim tự nhận lại" — không sửa).

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `node --test scripts/todo.test.mjs` → code cũ: `not ok 29 - T-036…` (pre commit bị deny); code mới: 43 pass
- [x] Fork thật (cha còn chạy) vẫn bị chặn ở worktree và việc — kiểm: cùng lệnh trên → xanh (deny + claim từ chối; fork chỉ hỏi bên lề không lấy worktree)
- [x] Bộ test kit xanh — kiểm: `npm run test:todo` → 43 pass; `node --test scripts/pr-merge.test.mjs` → 8 pass; `check:rules` OK 5 rule; `check:docs` OK 29 file
- [ ] (user) Lần đổi model kế tiếp giữa chừng một việc: `git commit` trong worktree cũ chạy được, không bị chặn

## Nhật ký

### 2026-12-06 · build + verify · Opus
- Quyết định: phiên con nhận worktree chỉ khi chạy git/sửa file trong đó (`mayUse`), không ở `touchChat` — tránh fork thật chỉ hỏi bên lề lấy mất worktree của cha
- Phát hiện: SessionStart có thể chạy trước khi transcript có dòng `derived-from` → `forkOf` đọc lại ở các hook sau khi còn trống
