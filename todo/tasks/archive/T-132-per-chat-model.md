---
id: T-132
title: AI master, model và mức suy nghĩ theo từng chat
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model: opus
model-build:
depends: []
branch: feat/T-132-per-chat-model
pr: 196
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
- **Thử thêm 2026-12-06 (chat T-132, không gửi lượt):**
  - Codex 0.173: schema `codex app-server generate-json-schema` → `turn/start` nhận `model` và `effort` ("override for this turn and subsequent turns"). Chưa chạy lượt thật.
  - agy 1.5.23: `session/set_config_option {configId: "thought_level", value}` và `session/set_model {modelId}` đều trả OK và phát `config_option_update`. Hiện chỉ 1 model (`gemini-4-hydrogen`), 4 mức low/medium/high/xhigh (không có max).
- **Hiện trạng code (đọc, chưa chạy):**
  - AI đã theo chat: `ChatThread.cli` (Studio, localStorage), gửi kèm `session.prompt` mỗi lượt; lõi ghi `user.cli` trong `chat.jsonl`.
  - Model + effort chung cả app: `loadPick`/`savePick` (`renderer/effort.ts`), `App.tsx` state `model`/`effort`.
  - Effort **không tới lõi**: `createLiveSession` không gửi `effort`, không có RPC đổi effort, `set_model` chỉ gửi model. Chọn mức suy nghĩ hôm nay không có tác dụng (suy từ code).
  - `startHandle` chỉ truyền model/effort cho Claude; Codex/agy `setModel: false`; `models.list` chỉ có danh sách Claude.

## Đọc trước

- `packages/core/src/sessions/manager.ts`: `prompt`, `startTurn`, `switchCli`, `startHandle`, `setModel`, `models`
- `packages/core/src/backends/{claude,codex,agy}/index.ts`, `backends/types.ts` (`setModel`, `models`)
- `packages/core/src/models/catalog.ts`; `apps/studio/src/renderer/effort.ts`, `App.tsx` (`model`, `effort`, `activeCli`, `setThreadCli`, `send`), `components/Composer.tsx`
- `.claude/rules/frontend-composer.md`, `docs/frontend/` mục composer

## Thiết kế

- **Lưu ở đâu:** bộ ba `{cli, model, effort}` nằm trên `ChatThread` (Studio), như `cli` hiện nay; gửi kèm `session.prompt` mỗi lượt. Lõi áp cho CLI của lượt đó và ghi `model`/`effort` vào bản ghi `user` của `chat.jsonl` (audit). Bỏ `loadPick`/`savePick` chung.
- **Áp vào CLI:** Claude `setModel(model, effort)` (Agent SDK); Codex gửi `model`/`effort` trong `turn/start`; agy `session/set_model` + `session/set_config_option thought_level`. Chỉ gửi khi khác lượt trước.
- **Danh sách model:** `models.list {cli}`. Claude như cũ; Codex gọi `model/list` qua một `codex app-server` ngắn; agy mở `session/new` ở thư mục tạm rồi `session/close`. Nhớ trong bộ nhớ lõi mỗi lần chạy. Lỗi → chỉ dòng "Mặc định" của CLI đó.
- **Chat mới:** lấy Settings "Mặc định cho chat mới", ban đầu Claude · Opus · medium. Chat cũ chưa có bộ ba → dùng mặc định này.
- **Đổi AI giữa chat:** model + mức suy nghĩ về mặc định của AI mới (user chọn 2026-12-06, cách 1); không nhớ lựa chọn riêng từng AI trong chat.

## Kế hoạch

1. [x] Lõi nhận `model`/`effort` trong `session.prompt` (`manager.ts::prompt`, `startTurn`), áp cho CLI của lượt khi đổi, ghi vào `user` của `chat.jsonl` (`store/chatLog.ts`). Protocol `packages/protocol` thêm trường. Kiểm: test `manager.test.ts`.
2. [x] Codex: `setModel` = nhớ model/effort, gửi trong `turn/start` kế; `models()` gọi `model/list`. Kiểm: test với `FakeServer`.
3. [x] agy: `setModel` gọi `session/set_model` + `session/set_config_option thought_level`; `models()` từ `session/new` thư mục tạm rồi `session/close`. Kiểm: test với fake ACP.
4. [x] `models.list {cli}` (`manager.ts::models`, `models/catalog.ts`): danh sách theo CLI, nhớ trong bộ nhớ; lỗi → chỉ "Mặc định". Kiểm: test lõi.
5. [x] Studio: `ChatThread` thêm `model`/`effort`; Composer đọc/ghi theo chat đang mở, danh sách model theo AI của chat; đổi AI → mặc định của AI đó; gửi kèm `session.prompt`; bỏ `loadPick`/`savePick`. Kiểm: vitest helper chọn bộ ba + tsc.
6. [x] Settings "Mặc định cho chat mới" (AI · model · mức suy nghĩ), ban đầu Claude · Opus · medium; chat mới và chat cũ chưa có bộ ba dùng nó. Kiểm: vitest.
7. [x] Docs: `docs/codemap.md`, spec composer `docs/frontend/`, rule `.claude/rules/frontend-composer.md`, `docs/adapters/` (Codex/agy đổi model). Kiểm: `npm run check:docs`, `npm run check:rules`.

## Tiêu chí xong

- [x] Lượt chat gửi đúng model + mức suy nghĩ cho Claude, Codex, agy — kiểm: `npm test --workspace @silence/core` → 431 pass (test mới: `switchCli.test.ts`, `claude.test.ts`, `codex.test.ts`, `agy.test.ts`); thêm chạy CLI thật `SILENCE_LIVE_MODELS=1 npx vitest run models.live` → 3/3 pass (Claude Haiku và Sonnet đúng model trả lời; Codex, agy đổi model + mức rồi trả lời)
- [x] `models.list` trả danh sách riêng của từng AI, lỗi thì còn "Mặc định" — kiểm: `switchCli.test.ts` → "models.list per CLI" pass; `catalog.test.ts` pass
- [x] `chat.jsonl` ghi model + mức suy nghĩ của từng lượt — kiểm: `switchCli.test.ts` → "same CLI: a changed pick…" pass
- [x] Mỗi chat giữ bộ ba riêng; đổi ở chat A không đổi chat B; tải lại app vẫn giữ — kiểm: `npm test --workspace @silence/studio` → 442 pass (`chatPick.test.ts`); giữ qua tải lại nhờ lưu trên `ChatThread` (localStorage lịch sử chat, không có test riêng)
- [x] Chat mới theo Settings, ban đầu Claude · Opus · medium — kiểm: `ChatSection.test.tsx`, `chatPick.test.ts` pass
- [x] tsc lõi + Studio, docs, rule xanh — kiểm: `npm run typecheck --workspace @silence/core` sạch, `npx tsc --noEmit -p apps/studio` sạch, `npm run check:docs` OK 29 file, `npm run check:rules` OK 5 rule
- [ ] (user) Trên Studio thật: hai chat, một Codex một Claude, chọn model khác nhau; lượt Codex/agy chạy đúng model đã chọn

## Phát sinh

- Fork một chat không chép AI · model · effort của chat gốc (chat fork lấy mặc định mới), như `cli` trước đây.
- Mức suy nghĩ của Claude đổi giữa chừng bằng `applyFlagSettings({ effortLevel })`: lệnh chạy không lỗi khi thử thật, nhưng không có cách quan sát mức thật đã áp.
- RPC `session.set_model` không còn được Studio gọi (lượt mang model); có thể bỏ cùng T-120.

## Nhật ký

### 2026-12-06 · design + plan · Opus
- Quyết định: lưu bộ ba theo `ChatThread` ở Studio, gửi mỗi lượt (theo đúng đường của `cli` từ T-103.5), không thêm meta chat ở lõi.
- Phát hiện: effort hôm nay không tới lõi (xem Bối cảnh).
- Bước kế: chờ cổng duyệt + câu hỏi đổi AI giữa chat, rồi bước 1.

### 2026-12-06 · build + verify · Opus
- Quyết định: lõi giữ `Session.pick` (lựa chọn của client) tách khỏi `Session.model` (model CLI báo trong `ready`), để so sánh và ghi `chat.jsonl` không lẫn.
- Quyết định: đổi AI sang đúng AI của Settings mặc định thì lấy model + effort ở đó, AI khác về `auto`.
- Phát hiện: Claude báo model của lượt trong `ready` (system init), không trong `usage`.

