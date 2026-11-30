---
id: T-099
title: Terminal theo từng chat, giống Claude desktop
type: feature
status: todo
phase:
area: [studio]
size: M
model: opus
model-build:
depends: []
branch:
pr:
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
- Bước 1: mỗi chat giữ nội dung Terminal riêng (bộ đệm theo chat, có giới hạn); đổi chat thì xoá khung và hiện lại phần của chat đó; output của chat nền vẫn được lưu; chat đang mở chạy lệnh trong Terminal thì cột pane tự mở.
- Bước 2: cột pane phải nhớ mở/đóng và tab đang chọn theo từng chat. Bỏ được bước 2 mà vẫn giữ bước 1 (quay về cách C) nếu thấy bố cục nhảy khó chịu.

**Không làm:** nhiều tab Terminal trong một chat; đổi cỡ pty (T-080); terminal cho chat mở lại từ lịch sử (T-081), trừ khi làm chung rẻ hơn — quyết ở pha design.

## Đọc trước

- `apps/studio/src/renderer/App.tsx`: nhánh `!here && … ev.type === "terminal"` (~dòng 1074) bỏ output của chat nền; `term.current?.write` (~1086); không có `reset/clear` khi đổi chat; `panelOpen` là cờ chung `localStorage silence.shell.panel` (~334, ~735); `panelTab` ở `silence.shell.panelTab`.
- `packages/core/src/terminal/terminals.ts`: `Terminals` giữ một pty cho mỗi chat (`byChat`); `start` gọi `stop` trước.
- Spec: `docs/frontend/layout.md` → Cột pane; bảng cờ localStorage.
- Việc liên quan: T-080 (resize), T-081 (terminal khi mở lại chat).

```
Claude làm gì: Claude desktop (tab Code) mở Terminal trong thư mục làm việc của từng phiên, chung môi trường với Claude của phiên đó; phiên có thể ở worktree riêng hoặc máy SSH, và hai phiên hiện cạnh nhau được. Tài liệu không nói lý do, cũng không nói khung Terminal đóng/mở theo phiên (thấy qua dùng thực tế).
Nguồn: https://code.claude.com/docs/en/desktop#run-commands-in-the-terminal, https://code.claude.com/docs/en/desktop#run-a-session-in-its-own-worktree, https://code.claude.com/docs/en/desktop#work-in-parallel-with-sessions
```
