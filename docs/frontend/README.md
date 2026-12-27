---
description: Mục lục spec UI Electron (renderer) — layout, chat, composer, tokens; không chứa backend hay Engine.
type: index
code:
  - apps/studio/src/renderer
---
# Front-end 5ilence

Chỉ tài liệu **UI Electron** (`apps/studio/src/renderer`). Backend, Engine, infra, evals **không** nằm đây.

Khi sửa giao diện: đọc file tương ứng dưới đây, rồi `.claude/rules/frontend-*.md`.

| Spec | Nội dung |
| --- | --- |
| [layout.md](layout.md) | Shell: Chat Workspace; icon Chat trên titlebar giữa panel và Settings |
| [chat.md](chat.md) | Hội thoại Cursor-like: Worked for, Thought brief, narration, checkpoint, Explored |
| [composer.md](composer.md) | Ô nhập kiểu Cursor, mode, Auto, context usage |
| [tokens.md](tokens.md) | Token màu, appearance, localStorage |
| [status.md](status.md) | Chỉ báo phiên: run pulse, session rail, task list, background; lộ trình S0–S5 |
| [jobs.md](jobs.md) | Trang Away jobs: giao việc vắng mặt, tiến độ, trả lời câu hỏi, kết quả theo từng file, tạo nhánh, đẩy lên GitHub, bỏ việc |
| [phone.md](phone.md) | App điện thoại (PWA): bật và ghép, danh sách chat, khung chat; lõi phát trên cổng điều khiển từ xa |

**Ranh giới:** UI không gọi model. Mọi fs/shell/MCP/session qua `window.silence.rpc` → main → lõi TS `packages/core` (JSON-RPC qua MessagePort). Không bịa backend (mic, upload, automations = “not wired yet”).

**Lịch sử:** spec Axiom Studio / Agents Window cũ đã xoá (còn trong tag `archive/pre-harness-pivot`). Đã bỏ project header (Chat/Plan/Tasks…) khỏi khung chat. Các chat ở cột trái (Ctrl+B), chi tiết chat ở cột phải (Ctrl+Alt+U), cây file ẩn sẵn (Ctrl+Shift+F); cả ba nằm ngoài Chat Workspace. Icon Chat trên titlebar (giữa panel và Settings) bật/tắt cả Chat Workspace.

**Code:** `apps/studio/src/renderer/` — `App.tsx` + `components/` + `theme/`.
