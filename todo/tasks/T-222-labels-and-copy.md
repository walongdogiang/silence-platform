---
id: T-222
title: Thống nhất chữ và nhãn: Chat, chế độ, chip ô nhập, đồ chưa làm
type: feature
status: in-progress
phase: verify
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: feat/T-222-labels-and-copy
pr:
created: 2026-12-14
updated: 2026-12-19
---

## Ý bạn

- 👤 **Yêu cầu:** đánh giá lại giao diện chat, thẻ, nút, bố cục (UX, dễ nhìn, quen như VS Code / Cursor / Claude desktop; nút dễ nhận ra, màu nền nút đúng nghĩa).
- 🤖 **Đề xuất:** 5 việc theo thứ tự, qua 2 vòng phản biện độc lập; đây là việc 3.
- 👤 **Chọn:** "Đưa cả 5 việc vào danh sách việc, làm việc 1 trước".
- Nguồn: chat «Đánh giá giao diện chat, thẻ, bố cục» (phiên 08e371eb) · 2026-12-14 · ảnh chụp `D:/vuhieu/5ilence-worktrees/ui-review-shots/` (ngoài repo)

## Mục tiêu

Một chức năng một tên, không có chữ gây nhầm, không hiện thứ chưa dùng được.

## Phạm vi

**Làm:**
- Một tên "Chat": hiện có "New Agent" (thanh lịch sử, `i18n.ts:685`), "New chat" (`:671`), "New Chat" (`:798`), "Agents Sidebar" (`:809`).
- Màn chào: thẻ "Plan / Code" (`:316-317`) → đúng chế độ Ask / Agent / Plan; gợi ý cứng "Plan adding tests for the core", "Review the files just opened" (`:319-320`) → câu chung cho mọi repo.
- Placeholder "Plan, Build, …" (`:645`) bỏ "Build" (không có chế độ Build).
- Bỏ chip "N Files" trên ô nhập (thực ra là cây file workspace, tới "401 Files" kèm thư mục và dòng "...truncated...", `workspaceFs.ts:84-92`); menu file (thêm ảnh, xem context usage) chuyển hẳn sang nút kẹp giấy — hiện kẹp giấy chỉ mở menu khi 0 file (`Composer.tsx:551-555`), phải sửa cùng; sửa `composer.md`.
- Hai chip "Auto" cạnh nhau ở chat trống (quyền, worktree): ghi rõ ("Worktree: Auto").
- Khối "Local / Developer" ở chân thanh lịch sử (`ChatHistoryPanel.tsx:760-766`, tĩnh) → trạng thái lõi + quota, hoặc bỏ.
- **Cần user chốt ở cổng duyệt** (đảo quyết định trong spec): ẩn Automations, chế độ Debug / Review mờ, tab Problems / Debug Console (`layout.md:57,86`, `composer.md:31`); bỏ chế độ "Review" vì trùng dòng Review (reviewer) trong menu model.
- Cập nhật selector e2e theo tên mới; chữ EN + VI.

**Không làm:** đổi bố cục lớn.

## Đọc trước

- `docs/frontend/composer.md`, `docs/frontend/layout.md` (History, cột pane, tab), `.claude/rules/frontend-composer.md`, `docs/frontend/i18n.md`.

## Bối cảnh (đã kiểm 2026-12-19)

- UI chỉ còn tiếng Anh từ T-117 (`i18n.ts` chỉ có `en`), nên "chữ EN + VI" trong Phạm vi chỉ còn EN; `composer.md` vẫn ghi placeholder VI → sửa luôn.
- "New Agent": nút ở thanh lịch sử (`ChatHistoryPanel.tsx` ~690) và tooltip nút + của thanh tab (`ChatTabBar.tsx` 176), key `history.newAgent`. "New chat" là tiêu đề mặc định của chat; menu File ghi "New Chat" (menu theo kiểu Title Case như VS Code).
- "Agents Sidebar" (menu View), "Toggle Agents Side Bar (Ctrl+Alt+U)", "Show/Hide Agents bar": đều là thanh lịch sử chat.
- Màn chào (`ChatPane.tsx` 98-99, 1059-1083): thẻ Plan / Code gọi `onChip` → `App.tsx onChip` (`Code` → agent). Gợi ý `hub.prompt1..3` chỉ điền chữ vào ô nhập.
- Chip "N Files" (`Composer.tsx` 469-478) là cây workspace từ `fs.tree` (`App.tsx` 1801, `max_entries: 400`) — chỉ Composer dùng `tree`. Menu của nó: 12 file đầu (bấm mở file), "Add images…", "Show context usage". Kẹp giấy luôn mở cùng menu đó (`toggleFiles`), chỉ khác chỗ neo.
- Số dòng trong Phạm vi đã cũ (lệch ~6 dòng, kẹp giấy ở `Composer.tsx` 563-567): tìm theo tên key.
- Chip worktree (`Worktree.tsx` ~197) ghi ngắn `wt.short.*` = "Auto/Always/Never", đứng cạnh chip quyền "Auto" → hai chữ "Auto" liền nhau (chỉ ở chế độ Agent; Ask/Plan chip quyền ghi "Read-only").
- Khối "Local / Developer" chân thanh lịch sử (`ChatHistoryPanel.tsx` 760-766): chữ tĩnh, không bấm được.
- Chưa làm mà vẫn hiện: mode Debug / Review mờ (`Composer.tsx` 55-56), nút Automations (bấm chỉ hiện "not wired"), tab Problems / Debug Console của cột pane (`SidePanel.tsx` 16-17, `paneByChat.ts` 18). Mode "Review" trùng tên dòng Review (người duyệt) trong menu model.

## Thiết kế

Bảng chữ (cũ → mới), chỉ tiếng Anh (T-117):

| Chỗ | Cũ | Mới |
|---|---|---|
| Nút lịch sử, tooltip nút + thanh tab | New Agent | New chat |
| Menu View | Agents Sidebar | Chat History |
| Nút ẩn/hiện thanh lịch sử | Toggle Agents Side Bar (Ctrl+Alt+U) · Show / Hide Agents bar | Toggle Chat History (Ctrl+Alt+U) · Show chat history · Hide chat history |
| Màn chào, thẻ chế độ | Plan / Code | Ask / Agent / Plan (mô tả dùng chung `mode.*Desc` của menu chế độ; lưới `.hub-modes` đã 3 cột) |
| Màn chào chưa mở thư mục | "… with the agent. Plan before editing files." | "Open a project folder to chat with the agent." |
| Gợi ý | Plan adding tests for the core · Review the files just opened | Find likely bugs and explain them · Review my uncommitted changes (giữ "Explain this project's structure") |
| Placeholder ô nhập | Plan, Build, / for skills, @ for context | Describe a task, / for skills, @ for context (không dùng "Ask …" vì trùng tên chế độ Ask chỉ đọc) |
| Chip trên ô nhập | N Files (cây workspace) | bỏ |
| Kẹp giấy | mở menu Files | mở thẳng hộp chọn ảnh, tooltip "Add images"; Context Usage mở bằng vòng gauge như hiện có |
| Chip worktree | Auto / Always / Never | Worktree: auto / always / never; khi hẹp chip này co trước (cắt "…"), nút model giữ tối thiểu 5rem, vòng gauge không bị đẩy (luật T-220) |
| Chân thanh lịch sử | Local / Developer | bỏ |

**Đồ chưa làm** (cần user chốt; đảo quyết định cũ trong spec):
- **a (khuyến nghị)** Bỏ hẳn: mode Debug / Review, nút Automations, tab Problems / Debug Console, nút + "New Terminal" (luôn mờ), hai công cụ mờ "Remove background" / "Erase object" của trình sửa ảnh. Tab đã lưu là problems/debug tự về Terminal (`paneByChat.ts` 34). Làm lại khi có việc xây chúng.
- **b** Giữ mờ như hiện tại, chỉ đổi mode Review → "Code review".

**Chân thanh lịch sử:** bỏ (khuyến nghị). Hiện trạng thái lõi + quota là tính năng mới → nếu muốn thì thêm việc Later.

Dọn kèm (không đổi hành vi khác):
- `App.tsx`: state `tree` + `fs.tree` khi mở workspace (Explorer tự gọi `fs.tree`, RPC lõi giữ nguyên); nhánh `Code` / `More` trong `onChip`.
- `Composer.tsx`: prop `files`, `filesMenu`, `filesOpen`, `filesRef`, `showUsage` vẫn mở từ gauge.
- Key i18n không còn dùng: `history.newAgent`, `hub.planDesc`, `hub.codeDesc`, `mode.soon`, `files.*` (trừ key còn dùng), `composer.files`, `composer.voice` (chỉ `tooltip.test.ts` dùng → đổi mẫu test), `history.local/developer/automations/automationsHint`, `wt.short.*`, `panel.problems/debug/notWired/newTerminal`, `ie.removeBg/eraseObject/noEditModel` (nếu không còn chỗ dùng).
- `SidePanel.tsx` (phương án a): cờ `live`, title "not wired", nhánh hiển thị problems/debug.
- CSS chết: `.composer-ctx`, `.composer-files*`, `.files-chev`, `.files-empty`, `.files-menu*`, `.history-user`.

## Kế hoạch

1. [x] **Chữ và tên Chat** — `i18n.ts` (bảng trên), `ChatHistoryPanel.tsx` + `ChatTabBar.tsx` dùng `history.newChat`. Kiểm: `rg -n 'New Agent|Agents bar|Agents Side|Agents Sidebar|Plan, Build' apps/studio/src/renderer -g '!*.test.*'` rỗng.
2. [x] **Màn chào** — `ChatPane.tsx` `MODES` thành Ask/Agent/Plan (id khớp `App.tsx onChip`), `PROMPTS` mới; `onChip` bỏ `Code`/`More`. Kiểm: vitest Studio.
3. [x] **Ô nhập** — `Composer.tsx`: bỏ chip Files + menu, kẹp giấy gọi `pickRef.current?.click()` (ẩn khi không có `onImages`), tooltip "Add images"; `App.tsx` bỏ `tree` + `fs.tree`. `Worktree.tsx`: trigger ghi `t(cur.label)` trong span cắt "…", aria-label không lặp "Worktree:". CSS: `.composer-bar > .mode-dd:has(.wt-trigger)` và trigger của nó `flex: 0 10 auto; min-width` cỡ icon + chevron (`.composer-bar .mode-trigger` và `.mode-dd` đang `flex: none`, `styles.css` ~2183/2189), span `overflow: hidden; text-overflow: ellipsis`; nút model giữ `min-width: 5rem`. Kiểm: tsc + vitest; e2e `layout-squeeze` (nút model > 80px ở 1366×728).
4. [x] **Đồ chưa làm** (theo phương án user chốt) — `Composer.tsx` MODES, `ChatHistoryPanel.tsx` Automations + chân, `SidePanel.tsx` + `paneByChat.ts` tab, nút + New Terminal, cờ `live`; `ImageEditor.tsx` hai công cụ mờ. Kiểm: tsc.
5. [x] **Dọn key + CSS chết + test** — xoá key/CSS ở mục Dọn kèm (rg từng key trước khi xoá); `tooltip.test.ts` đổi mẫu `composer.voice` sang key khác; `langSweep.test.tsx` bỏ prop `files` (~75) và đổi placeholder (~168); test khác vitest báo. Kiểm: tsc + vitest.
6. [x] **E2E** — `fixtures.ts`: ô nhập tìm theo `/for skills, @ for context/`; thêm helper bấm "New chat" **trong thanh lịch sử** (khoanh theo `aside` của `ChatHistoryPanel`, `exact: true`; tránh trúng nút tab tên "New chat" hay "Close New chat"), dùng ở `fixtures.ts`, `search`, `attention`, `explorer-worktree`. "Hide/Show Agents bar" → "Hide/Show chat history" ở `layout-squeeze`, `smoke`, `delete-running`. Kiểm: `rg -n 'New Agent|Agents bar|Plan, Build' apps/studio/e2e` rỗng; `pnpm studio:e2e`.
7. [x] **Docs + rule** — `docs/frontend/composer.md` (mục 1-5, placeholder chỉ EN, menu mode, Worktree, bảng mode "Agent / Code" + Debug/Review, kẹp giấy ~115, bỏ mục "Files menu"), `layout.md` (Agents / New Agent / Automations / History / tab cột pane: ~49, 57, 72, 74, 86, 102, 114, 121), `.claude/rules/frontend-composer.md` (~11, 15, 16, 19), `frontend-shell.md` (~13, 22, 23, 24), `docs/codemap.md` (~133 "thanh Agents"). Kiểm: `pnpm check:docs`, `pnpm check:rules`.

## Tiêu chí xong

- [x] Không còn chữ cũ — kiểm: `rg -n 'New Agent|Agents bar|Agents Side|Agents Sidebar|Plan, Build|"Files"' apps/studio/src apps/studio/e2e` rỗng; phương án a thêm `rg -n 'Coming soon|Automations|Debug Console' apps/studio/src` rỗng → cả hai rg rỗng (exit 1)
- [x] Typecheck Studio — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → exit 0
- [x] Vitest Studio xanh — kiểm: `pnpm --filter @silence/studio test` → 95 file, 639 pass
- [x] E2E xanh — kiểm: `pnpm studio:e2e` ở máy hoặc job `studio-e2e` của PR → ở máy 34 pass (6.0 phút)
- [x] Docs + rule — kiểm: `pnpm check:docs` và `pnpm check:rules` → OK 32 docs, OK 6 rule
- [ ] (user) Mở Studio: màn chào 3 thẻ Ask/Agent/Plan, kẹp giấy mở chọn ảnh, chip "Worktree: auto", không còn mục mờ

## Nhật ký

### 2026-12-19 · design/plan · Opus
- Rà độc lập 2 vòng (subagent Opus): vòng 1 ra 9 lỗi (e2e placeholder, "New chat" trùng "Close New chat", chip worktree tràn, sót đồ chưa làm, docs), vòng 2 ra 8 lỗi kế hoạch (2 spec e2e, CSS `flex: none` ở wrapper, rg trên PowerShell, `langSweep` prop `files`); đã sửa hết vào Thiết kế/Kế hoạch.
- Quyết định: placeholder "Describe a task…" (không "Ask…" vì trùng chế độ Ask); kẹp giấy mở thẳng chọn ảnh (Context Usage đã có ở gauge).
- Cổng duyệt 2026-12-19: user duyệt kế hoạch, chọn **a** (gỡ hẳn đồ chưa làm); chân thanh lịch sử bỏ.

### 2026-12-19 · build/verify · Opus
- Xong 7 bước. Thêm: helper `newChatButton` (e2e/fixtures.ts) khoanh trong `aside.history-panel`; `layout-squeeze` kiểm thêm vòng context còn hiện ở 1366×728.
- Phát hiện: `fs.tree` ở App chỉ chạy khi chọn thư mục bằng hộp thoại, nên chip "N Files" trước đây chỉ hiện sau Open Folder.
- Giữ `common.notWired` (TooltipLayer còn tách ghi chú "not wired yet" khỏi tooltip).
