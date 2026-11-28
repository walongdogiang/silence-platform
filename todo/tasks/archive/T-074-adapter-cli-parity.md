---
id: T-074
title: Adapter Claude chạy như Claude trong terminal (4 chỗ lệch)
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model: opus
model-build: opus
depends: [T-038]
branch: feat/T-074-adapter-cli-parity
pr: 115
created: 2026-11-28
updated: 2026-11-28
---

## Ý bạn

- 👤 **Hỏi:** 5ilence chạy qua Claude CLI, có bù được những chỗ CLI yếu hơn desktop app không
- 🤖 **Đề xuất:** bám CLI, chỉ cộng thêm harness, bù chỗ yếu bạn gặp hằng ngày
- 👤 **Muốn:** 5ilence bù chỗ yếu của CLI, bám CLI + harness, và "Desktop app có gì thì 5ilence cũng clone về như vậy" — "đây là mục đích tôi làm app này"
- 🤖 **Cảnh báo:** có 4 chỗ ngược mục đích cũ; trong đó adapter đang chạy khác Claude trong terminal ở 4 điểm
- 👤 **Chọn:** theo đề xuất → chốt ở T-038 (ADR 0004); việc này là phần code
- Nguồn: chat «App như harness của Claude CLI» (`local_18d3a694`) · 2026-11-27

## Mục tiêu

Sửa code adapter Claude (`packages/core/src/backends/claude/`) theo 4 quyết định ở ADR 0004 Decision 6 (T-038) để Claude trong 5ilence chạy như Claude trong terminal, trước khi T-033 bật lõi mặc định. `model: opus` vì đụng quyền và bảo mật; `model-build: opus` vì build có spike và luật quyền.

## Phạm vi

**Làm:** 4 chỗ lệch (`settingSources`, luật quyền chung với Claude, tool preset + thẻ `AskUserQuestion`, `env` đầy đủ) và đường đi của `EnterPlanMode`; docs đổi theo.
**Không làm:** bật lõi mặc định (T-033); đo/giảm token tạo cache (chỉ ghi số đo); UI quản lý luật trong Settings; Engine Rust (đường Engine giữ nguyên).

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `ClaudeSession.options()` (option SDK), hook `preToolUse`, `canUseTool`.
- `packages/core/src/backends/claude/env.ts` (`KEEP`, `AUTH_VARS`, `claudeEnv`), `toolMap.ts` (`CLAUDE_TOOLS`, `MAP`, `toToolCall`).
- `packages/core/src/permissions/rules.ts` → `loadRules`, `addRule`, `ruleFor`; `sessions/manager.ts` → `askUser` (~dòng 770–796, lưu luật "Luôn cho phép").
- `packages/core/src/risk/classify.ts` → `checkPath` (`POLICY_TAMPER`); `packages/core/policy/default_policy.yaml` → `policy_files`.
- `packages/core/src/repoConfig/review.ts` → `collectReview` (hiện chỉ đọc `.claude/settings.json`, `.mcp.json`, lệnh slash/skill).
- Protocol: `packages/protocol/src/index.ts` (`SessionEvent`, `PROTOCOL_VERSION` 0.1.21) và `crates/protocol`. Studio: `renderer/App.tsx` (nhánh `ev.type === "permission"`), `components/PermissionCard.tsx`, `main/coreRoute.ts`.

## Bối cảnh

- Quyết định gốc: [ADR 0004](../../../docs/adr/0004-backend-adapters.md) Decision 6–7; đích chi tiết: [claude-sdk.md](../../../docs/adapters/claude-sdk.md) → "Cấu hình như terminal"; luật quyền: [permissions.md](../../../docs/security/permissions.md) → "Luật allow / ask / deny" (bảng claude-user / claude-local).
- Dòng `AskUserQuestion` trong [desktop-parity.md](../../../docs/adapters/desktop-parity.md); mốc 2.1x trong [migration.md](../../../docs/adapters/migration.md).
- Phát hiện lúc design (2026-11-28): chạy trong Claude desktop app, môi trường có ~35 biến của app chủ: `CLAUDECODE`, `CLAUDE_CODE_*` (vd `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SIMPLE`, `CLAUDE_CODE_DISABLE_CRON`, `CLAUDE_CODE_ENABLE_ASK_USER_QUESTION_TOOL`, `CLAUDE_CODE_MESSAGING_TOKEN`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_USER_EMAIL`…), `CLAUDE_AGENT_SDK_*`, `CLAUDE_PID`, `CLAUDE_EFFORT`, `CLAUDE_PREVIEW_*`, `MCP_*`, `ANTHROPIC_BASE_URL`. Danh sách bỏ phải theo **tiền tố**, không theo tên rời. `CLAUDE_CODE_ENABLE_ASK_USER_QUESTION_TOOL` gợi ý headless có thể cần bật `AskUserQuestion` bằng biến này → spike.

## Thiết kế

**Đã chốt (ADR 0004, T-038):** 4 đích ở claude-sdk.md. Dưới đây là cách làm từng chỗ.

1. **`settingSources`.** `projectConfig !== false` → `['user','project','local']`; `false` (từ chối duyệt hoặc không người trông) → `['user']`. Duyệt cấu hình repo mở rộng sang `.claude/settings.local.json` (cùng các mục như `settings.json`: hooks, env, `apiKeyHelper`…), vì `local` giờ được nạp. `~/.claude/settings.json` không duyệt (của người dùng, tin như terminal). Kiểm `apiKeySource` giữ nguyên.
2. **Luật quyền chung.** `loadRules` đọc thêm nguồn `claude-user` (`~/.claude/settings.json` → `permissions`, đủ allow/ask/deny; đường dẫn theo `CLAUDE_CONFIG_DIR` nếu có) và `claude-local` (`<ws>/.claude/settings.local.json`; **chỉ ask/deny** nếu file được git theo dõi, kiểm bằng `git ls-files`). "Luôn cho phép" (và "Luôn từ chối" vẫn nhận qua RPC) ghi vào `permissions.allow`/`deny` của `.claude/settings.local.json` (giữ nguyên các khoá khác, giữ thụt lề JSON); file `~/.silence/projects/<repo>/permissions.yaml` chỉ còn đọc. `ruleFor` giữ cú pháp Claude nên luật dùng được ngay trong terminal. `POLICY_TAMPER`: thêm so khớp **đường dẫn tuyệt đối** cho `~/.claude/settings.json` và `<ws>/.claude/settings.local.json` trong `checkPath` (không dùng `endsWith` vì sẽ dính cả `.claude/settings.json` của repo — file đó vẫn sửa được như hiện nay, có hỏi theo luật thường).
3. **Tool.** `tools: { type: 'preset', preset: 'claude_code' }` + `disallowedTools` từ một bảng `DISALLOWED` trong `toolMap.ts`, mỗi tên một lý do. Danh sách khởi đầu (chốt lại theo `system/init.tools` thật ở spike): `RemoteTrigger`, `PushNotification`, `SendToProject*`, `Artifact*` (cần cloud / app chủ), `CronCreate`/`CronDelete`/`CronList` (lịch thuộc lõi, ADR Decision 9), `EnterWorktree`/`ExitWorktree` (lõi quản worktree, Risk Engine tính workspace theo `cwd` lúc start), connector `mcp__claude_ai_*`. Mỗi tool còn lại của preset có dòng trong `MAP` (vd `ToolSearch`, `Task*`, `TodoWrite` → internal; `LSP`, `NotebookRead` → read; `Monitor`/`BashOutput`/`KillShell` theo thực tế), tool lạ vẫn `other` → hỏi. Ghi số token tạo cache (preset so với 15 tool) vào claude-sdk.md, không tối ưu.
4. **`env`.** Giữ toàn bộ `process.env`, bỏ: `AUTH_VARS`; tiền tố `CLAUDE_CODE_`, `CLAUDE_AGENT_SDK_`, `CLAUDE_PREVIEW_`, `ELECTRON_`, `MCP_`; tên `CLAUDECODE`, `CLAUDE_PID`, `CLAUDE_EFFORT`. Ngoại lệ giữ (biến người dùng tự đặt như terminal): `CLAUDE_CODE_GIT_BASH_PATH`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS`. Adapter tự đặt biến cần cho headless nếu spike cho thấy cần (vd `CLAUDE_CODE_ENABLE_ASK_USER_QUESTION_TOOL=1`).
5. **`AskUserQuestion`.** Hook vẫn gọi Risk Engine (`kind: internal` → cho phép). Đường trả lời chốt ở spike, theo thứ tự thử: (a) hook chờ câu trả lời rồi trả `allow` + `updatedInput: { questions, answers }`; (b) hook không trả quyết định với tool này, `canUseTool` hỏi rồi trả `updatedInput`. Lõi phát sự kiện mới `question` (`request_id`, `questions[]`: `question`, `header`, `options[{label, description}]`, `multiSelect`) và nhận RPC `session.answer { session_id, request_id, answers }` hoặc `cancel: true` → `deny` "người dùng bỏ qua". Protocol 0.1.22, đổi cả TS và Rust. Studio: thẻ hỏi trong chat (`QuestionCard`) — mỗi câu một nhóm nút (một lựa chọn: bấm là chọn; nhiều lựa chọn: ô tick), ô "Khác" gõ tay, nút **Gửi** và **Bỏ qua**; báo desktop như thẻ quyền. Không người trông → `deny`. Spec vào `docs/frontend/chat.md`.
6. **`EnterPlanMode`.** Map `kind: plan`, `name: enter_plan`, Risk Engine cho phép (chỉ thu hẹp quyền). Spike xem nó qua hook hay `canUseTool`, và SDK báo đổi mode thế nào; lõi đổi `mode` của session sang `plan` và phát `mode_changed` để Studio đồng bộ menu chế độ.

**Ràng buộc không được phá:** hook `PreToolUse` vẫn là cổng duy nhất quyết mọi lệnh gọi; `permissionMode` chỉ `default`/`plan`; chặn cứng thắng mọi luật allow (cả của Claude); allow của Claude không cho phép được mức đỏ; không truyền biến xác thực; đường Engine Rust không đổi hành vi.

**Đã chốt (cổng duyệt 2026-11-28):** một PR. **Spike 2026-11-28:** `AskUserQuestion` đi đường (a), không cần biến bật; `EnterPlanMode` chỉ qua hook, SDK báo `system/status.permissionMode`. Chi tiết: bảng spike trong `claude-sdk.md`.

## Kế hoạch

1. [x] **Spike sống** (Haiku, ~5 lượt, tốn ít quota Pro): test `packages/core/src/backends/claude/claude.live.test.ts`, chỉ chạy khi `SILENCE_LIVE_CLAUDE=1` (mặc định skip). Ghi: `init.tools` của preset trong 5ilence so với trong terminal; token tạo cache preset vs 15 tool; `AskUserQuestion` đi đường (a) hay (b), có cần biến bật không; `EnterPlanMode` đi đường nào và message báo đổi mode. Kết quả vào bảng spike của `claude-sdk.md` → kiểm: chạy với `SILENCE_LIVE_CLAUDE=1`, mặc định `vitest` skip.
2. [x] **env** → `env.ts`: `claudeEnv` giữ hết, bỏ theo tiền tố/tên, ngoại lệ giữ; xoá `KEEP` → kiểm: test bảng biến (mẫu ~35 tên của desktop app ở Bối cảnh) trong `claude.test.ts`.
3. [x] **settingSources + duyệt** → `index.ts` `options()`; `repoConfig/review.ts` đọc thêm `.claude/settings.local.json` → kiểm: test option `settingSources` hai nhánh; test review liệt kê hook/env trong settings.local.json.
4. [x] **Tool preset** → `toolMap.ts`: `DISALLOWED` (tên → lý do), bỏ `CLAUDE_TOOLS`, bổ sung `MAP` theo `init.tools` của spike; `index.ts` truyền preset + `disallowedTools` → kiểm: test option; test mọi tên trong bảng spike đều map được hoặc nằm trong `DISALLOWED`.
5. [x] **Luật quyền** → `rules.ts`: nguồn `claude-user`/`claude-local`, kiểm git theo dõi, `addClaudeRule` ghi JSON; `manager.ts` `askUser` ghi vào settings.local.json; `classify.ts` + `default_policy.yaml`: `POLICY_TAMPER` theo đường dẫn tuyệt đối → kiểm: test trong `permissions.test.ts`, `risk.test.ts` (Edit và lệnh shell ghi vào 2 file → chặn; `.claude/settings.json` của repo không chặn).
6. [x] **EnterPlanMode** → `toolMap.ts` + `manager.ts` theo kết quả spike → kiểm: test replay trong `claude.test.ts`/test manager.
7. [x] **AskUserQuestion** → protocol (TS + `crates/protocol`, 0.1.22); `index.ts` (đường a hoặc b); `manager.ts` sự kiện `question`, RPC `session.answer`, huỷ khi abort/close; `api/` đăng ký method; Studio `QuestionCard.tsx` + nhánh trong `App.tsx`, i18n; `docs/frontend/chat.md` + rule frontend nếu có → kiểm: test lõi (replay), `QuestionCard.test.tsx`, `jsonrpc.test.ts` danh sách method.
8. [x] **Docs** → `claude-sdk.md` (bỏ "Code chưa đổi", bảng spike), `permissions.md` (bỏ "chưa đổi"), `desktop-parity.md` dòng `AskUserQuestion`, codemap nếu có hàm mới → kiểm: `npm run check:docs`.

## Tiêu chí xong

- [x] `settingSources` là `['user','project','local']`, từ chối duyệt → `['user']`; duyệt cấu hình repo gồm cả `.claude/settings.local.json` — kiểm: `npm test --workspace @silence/core` → 146 pass (`claude.test.ts`, `review.test.ts`)
- [x] Risk Engine áp luật trong `~/.claude/settings.json` và `.claude/settings.local.json` (file git theo dõi chỉ ask/deny); "Luôn cho phép" ghi vào `.claude/settings.local.json`; agent sửa 2 file đó (Edit hay shell) bị chặn `POLICY_TAMPER` — kiểm: `npm test --workspace @silence/core` → 146 pass (`permissions.test.ts` 4 test mới, `risk.test.ts` + 2 dòng corpus)
- [x] `tools` là preset `claude_code` + `disallowedTools` có lý do từng tên; mọi tool của preset (theo spike) được map hoặc bị loại — kiểm: `npm test --workspace @silence/core` + bảng spike trong `claude-sdk.md` → 146 pass; bảng spike #12 trong `claude-sdk.md`
- [x] `env` giữ toàn bộ trừ biến xác thực và biến của app chủ; chạy từ desktop app, `init.tools` không có tool của app chủ — kiểm: `npm test --workspace @silence/core` + spike sống → 146 pass; live `SILENCE_LIVE_CLAUDE=1 npx vitest run claude.live` → 3 pass, `init.tools` không có `Artifact*`
- [x] `AskUserQuestion`: thẻ hỏi trong Studio, câu trả lời tới Claude; Bỏ qua → từ chối; protocol 0.1.22 cả TS và Rust — kiểm: `npm test --workspace @silence/core`, `npm test --workspace @silence/studio`, `cargo test -p silence-protocol` (tên crate kiểm lại), spike sống → core 146 pass, studio 388 pass, `cargo test -p silence-protocol` 4 pass (+ `cargo check --workspace --tests` sạch), live 3 pass
- [x] `EnterPlanMode` đi đúng đường đã spike, Studio đổi sang chế độ Plan — kiểm: `npm test --workspace @silence/core` → 146 pass (`manager.test.ts`), live pass
- [x] tsc + docs xanh — kiểm: `npx tsc --noEmit -p packages/core`, `npx tsc --noEmit -p apps/studio`, `npm run check:docs` → tsc core/studio không lỗi; check:docs "OK: 27 file"
- [ ] (user) Chạy Studio với `SILENCE_CORE=1`: hỏi Claude một câu cần chọn → thẻ hỏi hiện, trả lời được; bấm "Luôn cho phép" một lệnh → thấy luật trong `.claude/settings.local.json`, terminal `claude` không hỏi lại lệnh đó

## Phát sinh

- Tool `Workflow` xuất hiện trong preset khi Claude chạy với thư mục cấu hình rỗng (không có trong cấu hình thật của bạn); chưa map nên nếu gặp sẽ rơi vào hỏi (`UNKNOWN_TOOL`). Map khi biết input của nó.
- Luật cũ trong `~/.silence/projects/<repo>/permissions.yaml` vẫn được đọc nhưng không còn được ghi; có thể chuyển một lần sang `.claude/settings.local.json` nếu muốn terminal dùng chung.

## Nhật ký

### 2026-11-28 · design + plan · Opus
- Phát hiện: env của desktop app có ~35 biến app chủ (xem Bối cảnh) → bỏ theo tiền tố
- Phát hiện: `repoConfig/review.ts` chưa đọc `settings.local.json`; `policy_files` so `endsWith` nên không dùng được cho `~/.claude/settings.json`
- Bước kế: chờ cổng duyệt; duyệt xong làm bước 1 (spike)

### 2026-11-28 · build + verify · Opus
- Quyết định: thêm `Decision` `answer` và `ToolKind` `question` (trung lập), adapter tự dựng `updatedInput`; `BackendEvent` `mode` cho đổi chế độ từ backend
- Quyết định: tool bị loại vẫn bị hook từ chối (kể cả theo tiền tố `mcp__claude_ai_`), không hỏi lõi
- Phát hiện: test lõi từng đọc `~/.claude/settings.json` thật → `packages/core/vitest.config.ts` trỏ `CLAUDE_CONFIG_DIR` sang thư mục rỗng; test sống bỏ biến này
- Đã thử, bỏ: test sống với `CLAUDE_CONFIG_DIR` rỗng → Claude không có đăng nhập, preset khác (`WebFetch`, `Workflow`)
