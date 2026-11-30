---
id: T-099
title: Terminal theo từng chat, giống Claude desktop
type: feature
status: done
phase: verify
area: [studio, core]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-099-terminal-per-chat
pr: 141
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Hỏi:** trong 5ilence mỗi chat có Terminal riêng không, vì ở Claude desktop chat chạy lệnh thì thấy Terminal, chat kia thì khung ẩn.
- 🤖 **Trả lời:** Studio có shell riêng cho mỗi chat nhưng chỉ một khung Terminal dùng chung và một công tắc mở/đóng chung; chữ của chat cũ còn lại khi đổi chat, output của chat nền bị bỏ.
- 🤖 **Đề xuất:** cách A (nội dung và cột pane theo từng chat, giống Claude desktop) hay C (nội dung theo chat, khung chung); khuyến nghị A vì hướng dự án là giống desktop app, phần thêm so với C nhỏ.
- 👤 **Chọn:** cách A, làm hai bước.
- Nguồn: chat «Terminal visibility across chats» · 2026-11-30

## Mục tiêu

Mỗi chat thấy đúng Terminal của chính nó, không mất output khi chat chạy nền, và cột pane bên phải nhớ trạng thái theo từng chat như Claude desktop. Hết hai lỗi: chạy lệnh nhầm chỗ vì thấy chữ của chat khác, và mất kết quả lệnh của chat nền.

## Phạm vi

**Làm:**
- Bước 1: mỗi chat giữ nội dung Terminal riêng (bộ đệm theo chat, có giới hạn); đổi chat thì xoá khung và hiện lại phần của chat đó; output của chat nền vẫn được lưu.
- Bước 2: cột pane phải nhớ mở/đóng và tab đang chọn theo từng chat. Bỏ được bước 2 mà vẫn giữ bước 1 (quay về cách C) nếu thấy bố cục nhảy khó chịu.
- Gộp (chờ duyệt ở cổng): T-080 (`terminal.resize`) và T-081 (chat mở lại có terminal).

**Không làm:** nhiều tab Terminal trong một chat; giữ nội dung Terminal qua lần tắt Studio; Terminal cho chat Engine Rust ngoài những gì đang có; cây file theo worktree (T-082); Explorer (T-085); đường xoá/lưu trữ chat ở lõi (T-032.5).

## Đọc trước

- `apps/studio/src/renderer/App.tsx`: nhánh `!here && … ev.type === "terminal"` (~1074) bỏ output chat nền; `term.current?.write` (~1086); tạo xterm (~1288); `fit()` (~1330); `terminal.start` 100×16 ở `createLiveSession` (~1406) và `forkLiveSession` (~1485); `panelOpen` / `panelTab` (~334, ~735); `switchSession` (~497); gửi tin vào chat cũ sau restart tạo phiên mới qua `createLiveSession(…, { reopen_session_id })` (~1897).
- `packages/core/src/terminal/terminals.ts` (`Terminals`), đăng ký RPC ở `packages/core/src/core.ts` (~121), test `terminal/terminals.test.ts`, `terminal/rpc.test.ts`.
- `apps/studio/src/main/coreRoute.ts`: tập `FORWARD` (method `terminal.*` đi lõi).
- Spec: `docs/frontend/layout.md` → Cột pane, bảng Shell flags; rule `.claude/rules/frontend-shell.md`.

```
Claude làm gì: Claude desktop (tab Code) mở Terminal trong thư mục làm việc của từng phiên, chung môi trường với Claude của phiên đó; phiên có thể ở worktree riêng hoặc máy SSH, và hai phiên hiện cạnh nhau được. Tài liệu không nói lý do, cũng không nói khung Terminal đóng/mở theo phiên (thấy qua dùng thực tế).
Nguồn: https://code.claude.com/docs/en/desktop#run-commands-in-the-terminal, https://code.claude.com/docs/en/desktop#run-a-session-in-its-own-worktree, https://code.claude.com/docs/en/desktop#work-in-parallel-with-sessions
```

## Bối cảnh

- Lõi đã có một pty cho mỗi chat (`Terminals.byChat`), output gửi lên dạng `session.event { type: "terminal" }`. Lỗi nằm ở renderer: một xterm chung, event của chat nền bị bỏ, đổi chat không xoá khung.
- Pty tạo với 100×16 và không bao giờ đổi cỡ (T-080): lệnh tự xuống dòng ở cột 100 dù khung rộng hơn hay hẹp hơn.
- Chat mở lại từ lịch sử sau khi tắt Studio giữ `sessionId` cũ mà lõi không còn biết; `terminal.write` lỗi im lặng cho tới khi user gửi tin (lúc đó `createLiveSession` mới gọi `terminal.start`) (T-081). Chat còn sống mà renderer nạp lại (reload) thì pty vẫn chạy ở lõi.
- Engine Rust (khi `SILENCE_CORE` tắt) có `terminal.start/write`, không có resize; renderer phải bỏ qua lỗi method lạ.

## Thiết kế

**Nội dung theo chat (bước 1).** Chọn: renderer giữ bộ đệm chữ thô theo `sessionId` (module thuần `renderer/terminalBuffers.ts`), giới hạn ~256 KB mỗi chat, cắt phần đầu tại ranh giới dòng. Mọi event `terminal` (kể cả chat nền) đều vào bộ đệm; chat đang mở thì ghi thêm vào xterm. Đổi chat: `term.reset()` rồi ghi lại bộ đệm của chat mới. Bộ đệm mất khi đóng Studio (pty cũng mất). Bộ đệm theo `sessionId` nên chat được tạo phiên mới (reopen) bắt đầu khung trống, đúng vì pty cũ đã chết.
- Đã cân, bỏ: (b) lõi giữ bộ đệm + RPC `terminal.snapshot`: sống qua reload renderer nhưng cần số thứ tự để không trùng/mất chữ giữa snapshot và event, đổi protocol cả hai bên. (c) mỗi chat một xterm ẩn: giữ đúng trạng thái màn hình nhưng nhiều DOM và vòng đời phức tạp; phát lại chữ thô đã đủ cho shell thường.

**Cột pane theo chat (bước 2).** Chọn: map `threadId → { open, tab }` trong `localStorage silence.shell.paneByChat` (module thuần `renderer/paneByChat.ts`), giữ tối đa 200 chat dùng gần nhất (không cần móc vào đường xoá chat của T-032.5). Đổi chat: đặt `panelOpen`/`panelTab` theo map; chat chưa có mục → cột đóng, tab Terminal. Ctrl+J / nút panel / Xem trước ghi vào mục của chat đang mở. Màn không có chat (hub trống) dùng mục riêng `""`. Bỏ hai khoá chung `silence.shell.panel` / `panelTab` (xoá khi mở Studio; không đọc làm mặc định: chat đang mở lúc nâng cấp thấy cột đóng một lần, đổi lại cho gọn). Phóng to (`paneMax`) và bề rộng vẫn chung cửa sổ. Trang Xem trước vẫn theo cửa sổ (chỉ tab đang chọn là theo chat).

**Tự mở cột khi chat chạy lệnh** (ý trong Phạm vi cũ): bỏ. Lệnh của agent chạy qua công cụ Bash của Claude, không đi vào pty, nên pty chỉ có output khi user tự gõ (cột đã mở). Tự mở theo output pty chỉ bật lên vì dấu nhắc vẽ lại. Ghi vào cổng duyệt.

**T-080 resize (gộp).** Lõi: `Pty.resize(cols, rows)`, `Terminals.resize`, RPC `terminal.resize { session_id, cols, rows }`; thêm vào `FORWARD` của `coreRoute.ts` (một dòng, không đụng đường xoá/lưu trữ). Renderer: sau mỗi `fit()` và khi đổi chat, gửi `term.cols/rows` cho chat đang mở (bỏ qua lỗi: Engine Rust không có). `terminal.start` dùng cỡ thật của xterm thay cho 100×16 (lấy qua một hàm đọc `term.current`, mặc định 100×16 khi chưa có xterm).

**T-081 chat mở lại có terminal (gộp).** Lõi: `terminal.start` thêm `if_missing: true` → pty đã chạy thì giữ nguyên, trả `{ ok, started: false }`. Renderer: khi chat lõi thành chat đang mở, gọi `terminal.start { if_missing: true, cols, rows }`. Lõi báo `unknown session` (chat cũ sau restart) → ghi một dòng mờ vào khung (i18n): "Terminal sẽ mở khi chat chạy lại (gửi một tin)." — không tự mở lại phiên Claude (thuộc session manager, tốn lượt). Gửi tin → `createLiveSession` đã gọi `terminal.start` như hôm nay, khung xoá dòng gợi ý.

## Kế hoạch

1. [x] **Lõi resize + if_missing.** `terminals.ts`: `Pty.resize`, `nodePtySpawn` gọi `p.resize`, `Terminals.resize(id, cols, rows)` (không có pty → lỗi `no terminal`), `start(…, { ifMissing })` trả `boolean` đã tạo. `core.ts`: `terminal.start` đọc `if_missing`, trả `{ ok: true, started }`; đăng ký `terminal.resize`. `coreRoute.ts`: thêm `terminal.resize` vào `FORWARD`. Kiểm: test mới trong `terminals.test.ts` và `rpc.test.ts`; `npm test --workspace @silence/core`.
2. [x] **Bộ đệm theo chat.** `renderer/terminalBuffers.ts`: `append(id, data)`, `get(id)`, `drop(id)`, cắt khi quá giới hạn tại `\n`. `App.tsx`: event `terminal` của mọi chat vào bộ đệm (bỏ `terminal` khỏi nhánh `!here`), chat đang mở ghi thêm vào xterm; effect theo `sessionId`: `reset()` + ghi lại bộ đệm. Kiểm: `terminalBuffers.test.ts`.
3. [x] **Resize và start theo cỡ thật.** `App.tsx`: sau `fit()` và khi đổi chat gửi `terminal.resize` (bắt lỗi); `createLiveSession` / `forkLiveSession` dùng cỡ hiện tại. Kiểm: tsc; tay (user).
4. [x] **Chat mở lại có terminal.** `App.tsx`: khi đổi sang chat có `sessionId`, gọi `terminal.start { if_missing: true }`; `unknown session` → dòng gợi ý (i18n VI/EN trong `i18n.ts`). Kiểm: tsc, test i18n hiện có.
5. [x] **Cột pane theo chat.** `renderer/paneByChat.ts`: `load/save`, `get(threadId)`, `set(threadId, state)`, giới hạn 200, đọc khoá cũ làm mặc định. `App.tsx`: thay effect lưu `silence.shell.panel`/`panelTab` bằng ghi map theo `activeThreadId`; khi `activeThreadId` đổi thì nạp. Kiểm: `paneByChat.test.ts`.
6. [x] **Docs.** `docs/frontend/layout.md` (Cột pane: Terminal theo chat, cột nhớ theo chat; bảng Shell flags), `.claude/rules/frontend-shell.md` (một câu), `docs/codemap.md` (dòng terminal của lõi + hai module renderer), `docs/adapters/desktop-parity.md` nếu có dòng Terminal. Kiểm: `npm run check:docs`, `npm run check:rules`.

## Tiêu chí xong

- [x] Lõi đổi cỡ pty và không khởi động lại pty khi `if_missing` — kiểm: `npm test --workspace @silence/core` (test mới trong `terminals.test.ts`, `rpc.test.ts`) → máy: `src/terminal` + `src/api` 20 pass; cả bộ xanh trên CI PR #141 (job studio)
- [x] Bộ đệm Terminal theo chat: lưu output chat nền, cắt khi quá giới hạn, mỗi chat riêng — kiểm: `npm test --workspace @silence/studio` (`terminalBuffers.test.ts`) → 4 pass
- [x] Cột pane nhớ mở/đóng và tab theo chat, chat mới cột đóng, giữ tối đa 200 chat — kiểm: `npm test --workspace @silence/studio` (`paneByChat.test.ts`) → 5 pass
- [x] Kiểu và test toàn Studio + lõi xanh — kiểm: `npx tsc --noEmit -p apps/studio` sạch, `npm run typecheck --workspace @silence/core` sạch, `npm test --workspace @silence/studio` → 65 file, 434 pass (có `coreRoute.test.ts` mới)
- [x] Spec, rule, codemap khớp hành vi mới — kiểm: `npm run check:docs` → OK 27 file, `npm run check:rules` → OK 6 rule
- [ ] (user) Trên Studio với lõi: gõ `dir` ở chat A, đổi sang chat B thấy khung trống/riêng, chạy lệnh dài ở A rồi đổi sang B và quay lại A thấy đủ output; kéo rộng cột thì `dir` dàn theo bề rộng mới; tắt mở Studio, mở chat cũ thấy dòng gợi ý, gửi một tin thì gõ được; đóng cột ở chat A, mở ở chat B, đổi qua lại cột theo từng chat.

## Phát sinh

- Bộ test lõi đầy đủ chạy trên máy khi nhiều chat cùng chạy test: các test dùng git/shell thật (`worktrees`, `store`, `reopen`, node-pty thật) quá thời gian chờ; chạy riêng thì xanh. Cùng gốc với T-083.

## Nhật ký

### 2026-11-30 17:40 · build xong · Opus
- Quyết định: user duyệt gộp T-080/T-081, bỏ tự mở cột khi có output.
- Quyết định: không đọc khoá cũ `silence.shell.panel` làm mặc định (chỉ xoá); chat đang mở lúc nâng cấp thấy cột đóng một lần.
- Quyết định: main trả lời tại chỗ `terminal.start {if_missing}` khi lõi tắt và `terminal.resize` cho chat Engine (Engine sẽ khởi động lại shell / không có resize).
- Phát hiện: `jsonrpc.test.ts` liệt kê mọi method của lõi, phải thêm `terminal.resize`.
