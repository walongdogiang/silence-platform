---
id: T-400
title: Tách dần manager.ts rồi App.tsx thành các file nhỏ
type: chore
status: dropped
area: [core, studio]
size: L
model: opus
model-build: 
effort:
effort-build:
depends: [T-372, T-399]
branch: refactor/T-400-split-manager
created: 2026-12-29
updated: 2026-12-31
---

## Ý bạn

- 👤 **Hỏi:** `manager.ts` 5.902 dòng, `App.tsx` 4.138 dòng thì nên làm thế nào.
- 🤖 **Đề xuất:** tách từng cụm, `manager.ts` trước, `App.tsx` sau, chờ T-372 xong để không xung đột.
- 🤖 **Cảnh báo:** lợi chính là các chat bớt sửa đụng nhau; token chỉ đỡ một phần vì AI vốn đọc từng đoạn.
- 👤 **Chọn:** thêm vào todo.
- 🤖 **Đề xuất:** đo lại thấy tách file gần như không bớt xung đột, nên đóng việc (2026-12-31).
- 👤 **Chọn:** "đóng T-400, ghi lý do và số đo vào file việc" (2026-12-31).
- Nguồn: chat «Hạn mức sử dụng 5 giờ» · 2026-12-29

## Mục tiêu

Hai chat làm hai việc khác nhau ít phải sửa cùng một file. Từ 2026-12-15 tới 2026-12-29, 87 trong 315 commit chạm ít nhất một trong hai file này.

## Phạm vi

**Làm:** mỗi PR chuyển một cụm ra file riêng, không đổi hành vi, test cũ giữ nguyên và xanh; cập nhật `docs/codemap.md`. Cụm gợi ý ở `manager.ts` (lớp `SessionManager`): hàng đợi tin nhắn, thư mục riêng của chat (worktree), tua lại. `App.tsx`: hàm `App()` dài ~3.800 dòng, hơn 100 `useState`, gom trạng thái theo cụm trước rồi mới tách.
**Không làm:** đổi tính năng, sửa lỗi hay viết lại cùng lúc với việc chuyển code.

**Đã chuyển:** tua lại (Rewind) sang `sessions/rewindChat.ts`, làm trước riêng cụm này theo lời user 2026-12-30.

Việc cỡ L: pha design chia thành việc con, mỗi việc con một PR.

## Thiết kế

Đo trên 64 commit chạm `manager.ts` từ 2026-12-15 (script tạm, không commit), chưa đo `App.tsx`:

- Gỡ commit trước ra khỏi commit sau (`git merge-tree`, 63 cặp liền nhau): 18 cặp xung đột ở `manager.ts`. 14 cặp có chỗ xung đột nằm trong thân hàm (`startHandle`, `askUser`, `decide`…), 4 cặp chỉ ở phần import và khai báo kiểu. Chuyển hàm sang file khác thì xung đột trong thân hàm đi theo hàm.
- Chuyển cả 8 cụm (quyền, dòng sự kiện, context, danh sách chat, worktree, duyệt cấu hình repo, AI soát, tin chờ và điện thoại; ~2.570 dòng): 46/64 commit vẫn chạm `manager.ts`, vì `prompt`, `startTurn`, `startHandle`, `finishTurn` ở lại. Số cặp commit chạm cùng file: 97% → 71%; riêng cụm quyền (`decide` … `answer`, ~520 dòng) đã đưa xuống 82%.
- File chứa code quyền tách ra phải thêm vào `reviewPaths` (`.claude/git-policy.json`) và `paths` của `.claude/rules/security-permissions.md`, không thì PR sửa nó không được AI soát.

**Đã chốt:** không tách. Chỗ hay xung đột nằm trong từng hàm nên tách file không gỡ được, còn code mới đã phải ở file riêng nhờ luật file dài (T-399).

**Đã cân nhắc, bỏ:**
- Chỉ tách cụm quyền (1 PR): cụm có ích nhất, vì code quyền nằm riêng thì dễ soát, nhưng không bớt xung đột mà phải đụng phần bảo mật.
- Tách đủ 8 cụm (khoảng 8 PR): `manager.ts` vẫn còn khoảng 3.000 dòng.

**Giới hạn của phép đo:** dùng các commit liền nhau, không phải đúng lúc hai chat cùng làm; `App.tsx` chưa đo.

**Mở lại khi:** cần để code quyền riêng một chỗ cho dễ soát, hoặc đo `App.tsx` thấy nhiều xung đột ngoài thân hàm.

## Nhật ký

### 2026-12-31 · bỏ việc · Opus
- Quyết định: user chọn đóng cả việc, gồm phần `App.tsx` chưa đo; lý do và số đo ở Thiết kế. Rewind đã tách trước đó (PR 664) giữ nguyên.
