---
id: T-132
title: AI master, model và mức suy nghĩ theo từng chat
type: feature
status: todo
phase:
area: [core, studio]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-12-06
updated: 2026-12-06
---

## Ý bạn

- 👤 **Muốn:** "mọi thứ rõ ràng, AI master và model master cũng được chọn"; "Chat nào chọn AI nào, thì chỉ nằm trong chat đó"; mặc định "AI Claude master, model opus medium"; model của Codex, agy là những model chính CLI đó cung cấp.
- 🤖 **Đề xuất:** tách 3 việc (T-132 model master, T-133 reviewer theo chat, T-134 mặc định review tắt); Settings có "Mặc định cho chat mới"; thử danh sách model trước.
- 👤 **Chọn:** làm đủ, tách 3 việc, thử trước · chat T-103.7 · 2026-12-06

## Mục tiêu

Mỗi chat tự chọn AI master + model + mức suy nghĩ (effort), lưu theo chat, không ảnh hưởng chat khác. Danh sách model lấy từ chính CLI. Chat mới lấy theo mục Settings "Mặc định cho chat mới" (ban đầu Claude · Opus · medium).

## Phạm vi sơ bộ

**Làm:** lưu AI/model/effort theo chat (lõi + `chat.jsonl` hoặc meta chat); Composer đọc/ghi theo chat thay cho `loadPick()` chung (`apps/studio/src/renderer/effort.ts`); Codex/agy đổi được model (`setModel` hiện `false`); Settings "Mặc định cho chat mới".
**Không làm:** reviewer (T-133), đổi mặc định review (T-134).

## Bối cảnh (thử 2026-12-06, chỉ đọc danh sách, chưa gửi lượt)

- **Codex** `codex app-server` → `model/list` trả `data[]`: `id`, `displayName`, `supportedReasoningEfforts` (low…max), `defaultReasoningEffort`, `isDefault`. Lúc thử có 2 model. Chưa thử truyền model/effort vào `thread/start` / `turn/start`.
- **agy** `agy acp` → `session/new` trả `models.availableModels` (mỗi mức suy nghĩ là một `modelId`, vd `gemini-4-hydrogen-high`) và `configOptions` (`model`, `thought_level` low/medium/high/xhigh). Chưa thử lệnh đổi (ACP `session/set_model` hoặc `session/set_config_option`). Danh sách chỉ có sau `session/new` (phải mở phiên).
- Claude: `setModel` đã có (Agent SDK).
