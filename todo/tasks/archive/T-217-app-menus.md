---
id: T-217
title: Menu thanh tiêu đề đủ dùng (lọc từ VS Code)
type: feature
status: done
phase: verify
area: [studio]
size: M
model: opus
model-build: opus
depends: []
branch: feat/T-217-app-menus
pr: 326
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 👤 **Muốn:** "lọc ra các chức năng cần thiết cho người dùng để họ có thể thuận tiện trong việc xài 5ilence", dựa trên ảnh menu VS Code (File, Edit, Selection, View, Go, Run, menu tab, menu "…" của nhóm editor); được thêm bớt cho hợp.
- 👤 **Yêu cầu:** lên kế hoạch, đưa vào task rồi làm; đề xuất ở Opus high, rà bằng `/phan-bien` (subagent độc lập) tối đa 2 vòng; code ở medium; xong thì verify, PR, Auto-fix, merge khi CI xanh.
- 👤 **Yêu cầu:** thiết kế tối ưu cho cách dùng thật: AI agent viết code, người ít khi đụng code, trừ khi agent không có quyền vào một file và phải nhờ user sửa giúp.
- 🤖 **Đề xuất:** bỏ hẳn chức năng soạn code; giữ chức năng trông chừng agent (F8, Stop, chế độ); thêm đường một cú bấm để user tự sửa file bằng VS Code (File → Open File / Open Folder in VS Code).
- Nguồn: chat «Lọc chức năng menu VS Code cho Studio» (`local_fddc2f81`) · 2026-12-14

## Mục tiêu

Thanh menu File…Help của Studio hiện gần như rỗng: Edit, Selection, Go, Run, Help chỉ có một dòng mờ "Not wired". Xong việc thì mỗi menu chỉ còn mục có thật, làm đúng việc, ghi phím tắt bên cạnh; mục chỉ có nghĩa trong trình soạn code (nhiều con trỏ, debug, gõ code) bị bỏ.

## Phạm vi

**Làm:** menu thanh tiêu đề (nội dung, phím tắt, tách nhóm, dấu ✓ cho mục bật/tắt, rê chuột đổi menu, Esc), vài phím tắt mới, danh sách phím tắt trong Settings, spec + rule.
**Không làm (đề xuất việc riêng):** menu chuột phải cho file ở Explorer / đầu khung xem file (Copy path, Reveal in File Explorer, Add file to chat, Open in VS Code); chia đôi khung chat (Split); tìm chữ trong chat (Ctrl+F); bảng lệnh (Command Palette); mở lại thư mục gần đây; lưu file.

## Đọc trước

- `apps/studio/src/renderer/components/TitleBar.tsx` → `items()` (menu hiện tại), `MENU_LABELS`.
- `apps/studio/src/renderer/App.tsx`: `onKey` (~dòng 1415, Ctrl+J/B/Shift+B/Alt+U), `<TitleBar` (~2734), `newChat`, `closeTabs`, `selectThread`, `stop`, `openSettings(section)`, `togglePreview`, `toggleHistory`, `setMode`.
- `apps/studio/src/renderer/components/chatMenu.tsx`: `pinItem`, `renameItem`, `forkItem`, `copyMarkdownItem`, `copySessionIdItem`, `archiveItem` (menu tab dùng lại được).
- `apps/studio/src/renderer/attention.ts` → `chatAttention` (chat đang chờ user).
- `apps/studio/src/renderer/components/settings/ShortcutsSection.tsx` (danh sách phím tắt chỉ đọc).
- `apps/studio/src/main/index.ts`: `createWindow` (frame: false, không gọi `Menu.setApplicationMenu` → menu mặc định của Electron còn, ẩn: Ctrl+R, Ctrl+Shift+I, zoom, Ctrl+W đóng cửa sổ), `quitAsked` (Quit có hỏi khi còn chat chạy).
- `apps/studio/src/main/previewKeys.ts` (phím chuyển từ Xem trước về renderer).
- Spec: `docs/frontend/layout.md` → TitleBar; rule `.claude/rules/frontend-shell.md`.

## Thiết kế

Bảng lọc (ảnh VS Code → Studio), bản sau phản biện vòng 1. ✚ = phím tắt mới. Phím tắt không chạy khi focus trong terminal (xterm giữ phím cho shell, đúng ý).

| Menu | Mục | Phím | Ghi chú |
|---|---|---|---|
| **File** | New Chat | Ctrl+N ✚ | `newChat()` |
| | Open Folder… | Ctrl+O ✚ | `openWorkspace()` (đang có) |
| | — | | |
| | Close Chat Tab | Ctrl+W ✚ / Ctrl+F4 ✚ | Ctrl+W hôm nay **ẩn cả cửa sổ xuống khay** (menu ẩn mặc định của Electron) — đổi thành đóng tab như VS Code/trình duyệt |
| | Close All Chat Tabs | | `closeTabs(all)` |
| | — | | |
| | Open File in VS Code | | file đang xem ở khung xem file (dòng như nút VS Code đang có); mờ khi không có file; ẩn khi không thấy `code` |
| | Open Folder in VS Code | | thư mục của chat; ẩn khi không thấy `code` |
| | — | | |
| | Settings | Ctrl+, ✚ | |
| | — | | |
| | Close Window | Alt+F4 | ẩn xuống khay khi bật (nhãn cũ "Quit" sai nghĩa) |
| | Quit 5ilence | | thoát thật qua `quitAsked` của main (hỏi khi còn chat chạy) |
| **View** | Explorer ✓ · Chat ✓ · Agents Sidebar ✓ · Panel ✓ | Ctrl+B · · Ctrl+Alt+U · Ctrl+J | đang có, thêm dấu ✓ |
| | Terminal · Output | Ctrl+` ✚ · | mở cột pane ở đúng tab |
| | Preview ✓ · Metrics ✓ | Ctrl+Shift+B · | Metrics chỉ khi lõi chạy |
| **Go** | Next / Previous Chat Tab | Ctrl+Tab / Ctrl+Shift+Tab ✚ | Next = tab bên phải (`openTabs[idx+1]`), Previous = bên trái, vòng lại ở hai đầu; không dùng `canBack`/`canForward` (không vòng) |
| | — | | |
| | Next Chat Needing You | F8 ✚ | chat đang chờ duyệt lệnh / trả lời / duyệt plan, theo thứ tự của chip chú ý; mờ khi không có (giống "Next Problem" của VS Code) |
| **Chat** (thay Run) | Stop | | `stop()`, mờ khi chat không chạy |
| | — | | |
| | Agent ✓ · Plan ✓ · Ask ✓ | | `setMode`, như ô chọn chế độ ở composer |
| **Help** | Keyboard Shortcuts | | Settings → Shortcuts |
| | Show Logs | | tab Output |
| | Open Data Folder | | `openDataDir` (đang có) |
| | — | | |
| | Reload Window · Toggle Developer Tools | Ctrl+R · Ctrl+Shift+I | |
| | — | | |
| | About 5ilence | | Settings → About |

**Nguyên tắc (user, 2026-12-14):** AI agent viết code, người hầu như không sửa code; chỉ khi agent không có quyền vào một file (vd file quyền, `.claude/settings*`) thì user sửa giúp. Nên menu ưu tiên trông chừng agent và đường ngắn nhất để user tự sửa file **bằng VS Code** (đã có `VsCodeButton`, `vscodeTarget`), không dựng trình soạn trong Studio.

**Bỏ:** menu Edit (Undo/Copy/Paste bằng chuột phải có cách tốt hơn, xem dưới; phím Ctrl+C/V/Z đã chạy sẵn), Selection (nhiều con trỏ, chép dòng: Studio không có trình soạn), Run (debug), Terminal (gộp vào View). Find/Replace, Go to Symbol/Definition, Toggle Comment, Auto Save, Revert, Split.

**Menu chuột phải (ảnh 1, 9):** menu tab chat đã có Close / Close Others / Close to the Right / Close All như VS Code. Phần còn thiếu đáng làm thuộc việc khác (Phát sinh).

**Cách làm:**
- `renderer/appMenu.ts` (thuần, có vitest): dựng mô hình menu từ trạng thái (nhãn, phím, mờ, ✓, gạch ngăn) và bảng phím tắt dùng chung cho menu lẫn `onKey` của App (`shortcutFor(e)`), để phím ghi trên menu luôn khớp phím thật.
- Main: menu ứng dụng ẩn của riêng mình (`Menu.setApplicationMenu`), mẫu dựng ở file thuần `main/appMenu.ts`, chỉ gồm vai trò cần: undo, redo, cut, copy, paste, selectAll, reload, forceReload, toggleDevTools, resetZoom, zoomIn, zoomIn thứ hai ẩn (`visible: false`) cho phím `CmdOrCtrl+=`, zoomOut, togglefullscreen; macOS thêm `{ role: 'appMenu' }` đầu danh sách. Bỏ close (Ctrl+W) và minimize (Ctrl+M). Phím zoom, F11, Ctrl+R, Ctrl+Shift+R, Ctrl+C/V… giữ nguyên như hôm nay.
- Main: kênh IPC `silence-app-command` nhận đúng 3 lệnh `reload` · `devTools` · `quit` (chuỗi, đúng `win.webContents` gửi; còn lại từ chối); `quit` đi qua `quitAsked()`.
- `previewKeys.ts`: chuyển thêm Ctrl+N, Ctrl+, và F8 khi focus trong Xem trước; không chuyển Ctrl+W/Ctrl+Tab/Ctrl+P (thuộc trang web đang xem).
- `App.tsx`: phím mới đi qua `actionsRef.current` (gán lại mỗi lần render) để không dùng trạng thái cũ (listener hiện chỉ đăng ký lại khi `shellView` đổi); bỏ qua khi focus trong `.xterm` hoặc đang mở hộp thoại (`[role=dialog]`, vd ConfirmDialog không chặn Tab). `shortcutFor` so theo `e.code` (phím chuyển từ Xem trước chỉ có `code`). F8 không chạy khi focus trong khung xem file (Monaco giữ F8): chấp nhận, ghi spec.
- `TitleBar.tsx`: vẽ theo mô hình: phím canh phải, gạch ngăn, ✓, mục mờ; Esc đóng menu.
- Settings → Shortcuts: nhóm phím menu vẽ từ `SHORTCUTS` của `appMenu.ts` (không chép tay, khỏi lệch); bỏ dòng Ctrl+Shift+E (Evals) vì không có code nào xử lý phím đó.

**Đã thử, bỏ (phản biện vòng 1):**
- Edit → Copy/Paste qua `webContents.copy()`: bấm tiêu đề menu làm ô nhập mất focus nên lệnh không chạy vào đâu; cần giữ/trả focus, tốn mà phím đã có.
- Alt+← / Alt+→: trùng Ctrl+Tab; trong Xem trước Alt+← phải là Back của trang.
- Ctrl+P (Go to File), Ctrl+Shift+F (Search Chats), F2 (Rename), zoom trong menu, rê chuột đổi menu: để sau, giữ PR vừa.
- Chat → Rename/Fork/Pin/Copy/Archive: trùng menu chuột phải của tab và ⋯ ở lịch sử.

## Kế hoạch

1. [x] `renderer/appMenu.ts` + `appMenu.test.ts`: kiểu mục menu, `buildMenus(state)` trả File/View/Go/Chat/Help theo bảng Thiết kế; bảng `SHORTCUTS` + `shortcutFor({code, ctrlKey, shiftKey, altKey})` trả id lệnh (theo `code`); `stepTab(ids, activeId, ±1)` vòng hai đầu; `nextNeedingYou(rows, activeId)` lấy chat `waiting` kế sau chat đang mở (vòng lại đầu). Kiểm: vitest — mọi mục có lệnh, nhãn phím trên menu = `SHORTCUTS`, `shortcutFor` đúng từng phím kể cả sự kiện không có `key`, `stepTab`/`nextNeedingYou` vòng đúng.
2. [x] Main: `main/appMenu.ts` (thuần: `appMenuTemplate(platform)`, `isAppCommand`) + `appMenu.test.ts` (không có vai trò close/minimize; có reload, forceReload, toggleDevTools, zoom, fullscreen; darwin có appMenu; lệnh lạ/không phải chuỗi bị từ chối); `index.ts` gọi `Menu.setApplicationMenu` và handler `silence-app-command` (kiểm `e.sender` như mẫu `liveContents()` ở ~dòng 260; `quit` → `quitAsked`); preload thêm `appCommand(cmd)`; `renderer/global.d.ts`. Kiểm: vitest main, tsc.
3. [x] `previewKeys.ts` chuyển thêm Ctrl+N, Ctrl+Comma, F8 (+ test trong `previewKeys.test.ts`).
4. [x] File → Open File / Open Folder in VS Code dùng lại `window.silence.vscode.available/open` và `vscodeTarget` (file đang xem: đường dẫn + gốc như `DiffPane` truyền cho `VsCodeButton`; không có dòng thì mở đầu file). `TitleBar.tsx` vẽ từ `buildMenus`, phím canh phải, gạch ngăn, ✓, Esc đóng; CSS trong `styles.css`. `App.tsx`: truyền state + hành động; `onKey` gọi `actionsRef.current[shortcutFor(e)]` (ref gán mỗi render), bỏ qua khi focus trong `.xterm` hoặc có `[role=dialog]` đang mở. Chữ mới vào `i18n.ts`.
5. [x] `ShortcutsSection.tsx`: nhóm phím menu vẽ từ `SHORTCUTS`; bỏ Ctrl+Shift+E.
6. [x] E2E `apps/studio/e2e/menus.spec.ts` (fake AI): File → New Chat mở tab mới; Ctrl+N cũng vậy; Ctrl+W đóng tab và cửa sổ vẫn hiện; Ctrl+Tab sang tab bên phải; View → Terminal mở cột ở tab Terminal; Help → Keyboard Shortcuts mở Settings đúng mục; không còn mục "Not wired"; `app.evaluate(Menu.getApplicationMenu())` không có mục Ctrl+W.
7. [x] Docs: `docs/frontend/layout.md` (TitleBar, menu, phím), `.claude/rules/frontend-shell.md` (một câu), `docs/codemap.md` nếu có mục menu.

## Tiêu chí xong

- [x] Mỗi menu chỉ có mục chạy được, không còn "Not wired"; có File/View/Go/Chat/Help như bảng — kiểm: `pnpm --filter @silence/studio exec vitest run src/renderer/appMenu.test.ts` + e2e `menus.spec.ts` → vitest 25 pass (3 file); e2e `menus.spec.ts` 2 pass
- [x] Phím mới chạy: Ctrl+N, Ctrl+O, Ctrl+W/Ctrl+F4, Ctrl+,, Ctrl+`, Ctrl+Tab/Ctrl+Shift+Tab, F8 — kiểm: e2e `menus.spec.ts` (Ctrl+N, Ctrl+W, Ctrl+Tab) + vitest `shortcutFor` → vitest `shortcutFor` xanh; e2e Ctrl+N / Ctrl+Tab / Ctrl+Shift+Tab / Ctrl+W xanh
- [x] Menu ẩn của app không còn Ctrl+W (đóng cửa sổ) mà vẫn có Ctrl+R, Ctrl+Shift+R, Ctrl+Shift+I, zoom, F11, Ctrl+C/V — kiểm: vitest `main/appMenu.test.ts` + e2e `Menu.getApplicationMenu()`; (user) Ctrl+W khi focus trong Xem trước không ẩn cửa sổ → vitest `main/appMenu.test.ts` xanh; e2e không có close/minimize, có reload
- [x] Kênh `silence-app-command` chỉ nhận 3 lệnh, Quit qua `quitAsked` — kiểm: vitest `main/appMenu.test.ts` → vitest `isAppCommand` xanh
- [x] tsc + vitest Studio xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test` → tsc sạch, 91 file / 605 test pass; cả bộ e2e fake 28 pass
- [x] Spec + rule cập nhật — kiểm: `pnpm check:docs`, `pnpm check:rules` → check:docs OK 31 file, check:rules OK 6 rule
- [ ] (user) Bấm thử từng menu trên Studio thật; File → Quit 5ilence hỏi khi còn chat chạy

## Phát sinh

- Thẻ báo chặn / thẻ "agent nhờ bạn sửa file": có nút **Open in VS Code** ngay trên thẻ khi lệnh bị chặn vì đụng file agent không được sửa (vd `POLICY_TAMPER`), để user sửa giúp trong một cú bấm — hợp nguyên tắc ở Thiết kế, đáng làm sớm hơn T-087.
- T-087 (lưu file ngay trong khung xem): theo nguyên tắc trên, đề xuất bỏ, để VS Code lo việc sửa.

- Menu chuột phải cho file ở Explorer và đầu khung xem file (Copy Path, Copy Relative Path, Reveal in File Explorer, Add File to Chat = đính kèm như `@`, Open in VS Code) và cho tab chat (Reveal chat folder, Open in VS Code) — ảnh 9.
- Menu chuột phải Cut/Copy/Paste cho ô nhập và chữ chọn (hôm nay chuột phải trong ô nhập không có gì), dùng sự kiện `context-menu` của main với vai trò Electron — thay cho menu Edit.
- Go to File (Ctrl+P), Search Chats (Ctrl+Shift+F), Find trong chat (Ctrl+F), chia đôi khung chat (Split, ảnh 1).
- Nút Evals trên thanh tiêu đề không hiện vì App không truyền `evals` cho TitleBar (spec vẫn ghi có).

## Nhật ký

### 2026-12-14 · design · Opus
- Quyết định: 2 vòng phản biện độc lập (subagent); vòng 1 cắt menu Edit, Alt+←/→, Ctrl+P, Ctrl+Shift+F, F2, Chat → Rename…; vòng 2 sửa kế hoạch (ref hành động, chiều tab, mẫu menu thuần + test, phím theo `code`, forceReload, macOS appMenu).
- Bước kế: cổng duyệt (2 câu hỏi mở), rồi build từ bước 1.
- 👤 **Chọn** (cổng, 2026-12-14): duyệt; Run → **Chat**; Ctrl+W đóng tab chat.

### 2026-12-14 · build + verify · Opus medium
- Quyết định: phím đi qua `menuRef` (gán mỗi render) nên listener không cần deps; guard `[aria-modal="true"]` thay `[role=dialog]` vì thẻ quyền trong chat cũng là `alertdialog`.
- Phát hiện: chat trống được New Chat dùng lại, e2e phải gửi một tin trước Ctrl+N.
