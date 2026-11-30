---
id: T-095
title: Menu chuột phải trên tab chat
type: feature
status: done
phase: verify
area: [studio]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: feat/T-095-chat-tab-menu
pr:
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Hỏi:** menu chuột phải trên tab chat của Cursor là gì.
- 👤 **Yêu cầu:** đánh giá mục nào cần cho 5ilence khi tương tác với chat, tham khảo docs, lên kế hoạch.
- 🤖 **Đề xuất:** gắn menu lên tab, dùng lại hành động của menu ⋯ lịch sử; thêm nhóm đóng tab; bỏ Split, New Window, Give Feedback, Close Saved, Keep Open, Git history, Xoá.
- 👤 **Chọn:** phương án a (bản nhỏ nhất), Ghim theo nghĩa lịch sử (đưa lên nhóm Đã ghim), không phải ghim tab kiểu VS Code.
- Nguồn: chat về menu chuột phải tab Cursor · 2026-11-30

## Mục tiêu

Thao tác với một chat ngay trên tab đang nhìn, không phải mở lịch sử. Xong thì chuột phải (hoặc Shift+F10 / phím Menu) trên tab mở menu có đủ các mục dưới, cùng hành vi với menu ⋯ ở lịch sử.

## Phạm vi

**Làm:**
- Tách phần dựng danh sách hành động của menu ⋯ (`ChatHistoryPanel.tsx`, khoảng dòng 420) thành hàm dùng chung cho lịch sử và tab.
- Menu trên `ChatTabBar.tsx`: Đổi tên · Fork · Ghim | Copy Markdown · Copy session ID | Đóng · Đóng các tab khác · Đóng tab bên phải · Đóng tất cả | Lưu trữ. Cùng kiểu menu đang dùng (lật khi sát mép, Esc, chữ cái tắt).
- Đổi tên ngay trên tab (double-click cũng được; Enter lưu, Esc huỷ), cùng đường `session.rename` như lịch sử.
- Chuột giữa đóng tab.
- Chữ trong `i18n.ts` (VI/EN); cập nhật `docs/frontend/layout.md` và `.claude/rules/frontend-shell.md`; test vitest cho nhóm đóng tab và hàm dùng chung.

**Không làm:** Xoá trong menu tab (giữ ở lịch sử); xuất transcript ra file; mở lại tab vừa đóng; Split / tách cửa sổ (danh mục clone xếp Later); ghim tab kiểu VS Code.

## Thiết kế

Chọn: tách file mới `components/chatMenu.tsx` (không để tab import ngược từ ChatHistoryPanel), gồm:
- `MenuItem` + `ChatMenu` (chuyển nguyên `HistoryItemMenu`; thêm neo theo điểm chuột cho chuột phải).
- các hàm tạo mục lẻ (`pinItem`, `renameItem`, `forkItem`, `copyMarkdownItem`, `copySessionIdItem`, `archiveItem`) thay cho một hàm `chatActions` (đơn giản hơn, user duyệt); mỗi nơi tự sắp thứ tự và thêm mục riêng (lịch sử: mở ở tab, xoá; tab: nhóm đóng).
- `closeTargets(tabIds, id, mode)` hàm thuần: `self | others | right | all` → danh sách id cần đóng.

App.tsx: `closeTab` tổng quát thành `closeTabs(ids)` (chọn tab kế khi đóng cả tab đang mở).

## Kế hoạch

- [x] 1. `chatMenu.tsx`: chuyển `MenuItem`/`HistoryItemMenu`, thêm `chatActions`, `closeTargets`; `ChatHistoryPanel` dùng lại — kiểm: test hiện có của ChatHistoryPanel vẫn xanh
- [x] 2. `ChatTabBar.tsx`: chuột phải / Shift+F10 / phím Menu mở `ChatMenu`; đổi tên tại chỗ (double-click, Enter/Esc); chuột giữa đóng — kiểm: tsc
- [x] 3. `App.tsx`: truyền onRename/onPin/onArchive/onFork/forkDisabled, `closeTabs` — kiểm: tsc
- [x] 4. `i18n.ts` (VI/EN) + CSS nhỏ cho ô đổi tên trên tab — kiểm: `i18n.test.ts`
- [x] 5. Test vitest `chatMenu.test.ts` (closeTargets, chatActions) — kiểm: `npm test --workspace @silence/studio`
- [x] 6. Cập nhật `docs/frontend/layout.md`, `.claude/rules/frontend-shell.md` — kiểm: `npm run check:docs`, `npm run check:rules` → cả hai OK

## Tiêu chí xong

- [ ] Chuột phải / Shift+F10 trên tab mở menu đúng nhóm và thứ tự trong Phạm vi; Esc đóng, lật lên khi sát mép — kiểm: tay trên Studio (user)
- [ ] Đổi tên trên tab (double-click, Enter lưu, Esc huỷ) đi qua `session.rename`; chuột giữa đóng tab — kiểm: tay trên Studio (user)
- [x] Nhóm đóng (một / khác / bên phải / tất cả) đúng — kiểm: vitest `closeTargets` → 5 test pass (chọn tab kế khi đóng tab đang mở: dùng lại logic `closeTab` cũ trong `closeTabs`, chưa chạy tay)
- [x] Menu ⋯ ở lịch sử giữ nguyên hành vi, dùng hàm chung — kiểm: vitest `chatMenu.test.tsx` (4 test) + test cũ → 423 pass
- [x] `npx tsc --noEmit -p apps/studio` và `npm test --workspace @silence/studio` xanh → tsc sạch, vitest 63 file / 423 test pass
- [x] Docs + rule đã cập nhật — kiểm: `npm run check:docs`, `npm run check:rules` → cả hai OK

## Phát sinh

- Đóng tab đang chạy lượt không dừng lượt (giống `closeTab` cũ); nhóm đóng hàng loạt cũng vậy. Chưa có việc riêng.
- Ghim từ tab không có dấu hiệu nhìn thấy trên tab khi lịch sử đang ẩn.
