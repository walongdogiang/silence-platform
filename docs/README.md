---
description: Mục lục build cho agent — brand ↔ code, danh sách docs kèm khi nào đọc, quy ước viết docs.
type: index
---
# Tài liệu 5ilence (mục lục build)

Đọc file này trước khi đọc sâu docs khác. Đây là **mục lục cho agent khi xây repo `5ilence`**, không phải sách hướng dẫn end-user.

Cách dùng: chọn **một hoặc hai** file theo việc → đọc file đó. Không đọc hết catalog mỗi lần.

Playbook vận hành (stack, lệnh, ràng buộc): [`AGENTS.md`](../AGENTS.md) ở gốc repo.

Tìm code ("X nằm ở đâu?"): [`codemap.md`](codemap.md) — câu hỏi → file + tên hàm. Đọc bảng đó trước khi grep rộng.

Xem nhanh mọi file là gì mà không mở file: `rg -m1 "^description:" docs`.

Quy ước viết docs (để agent đọc từng phần, không đọc cả file):

- Mỗi file mở đầu bằng frontmatter (CI kiểm tra bằng `npm run check:docs`):

  ```yaml
  ---
  description: Một câu ≤ 200 ký tự nói file CHỨA GÌ (không viết ": " — YAML không cho).
  type: index | prd | adr | spec | roadmap | reference
  status: draft | superseded   # chỉ ghi khi không còn active
  code:                        # tuỳ chọn — path code mà tài liệu mô tả; phải tồn tại
    - apps/studio/src/renderer/components/ChatPane.tsx
  ---
  ```

- Mỗi file một chủ đề. Heading `##` ổn định, đặt tên theo nội dung — `grep "^## " <file>` phải ra được dàn ý.
- Trỏ tới path / tên hàm thay vì chép code. File quá ~150 dòng thì tách.
- Thêm file mới thì thêm một dòng vào bảng dưới (hoặc `frontend/README.md`), có cột "Khi nào đọc".

---

## Tên sản phẩm (brand) ↔ code

Monorepo **`5ilence`**. Bốn tên dưới đây là bề mặt sản phẩm / trách nhiệm — **không** phải bốn repository. Năm 1: Studio + Engine; CLI để backlog.

| Brand | Vai trò | Path / artifact hiện tại |
| --- | --- | --- |
| **5ilence** | Nền tảng / tên repo | Thư mục repo (đổi từ `5ilence-planning`) |
| **5ilence Studio** | Desktop GUI (editor, chat, terminal, Git) | `apps/studio` (package `@silence/studio`) |
| **5ilence Engine** | Runtime, harness, session, tool execution | `crates/runtime` (binary / crate `silence-engine`) + `tools`, `mcp`, `router`, `sandbox` |
| **5ilence Agent** | Vòng agent / plan / tool calls | Module trong Engine (`crates/runtime/src/agent/`) — chưa tách process |
| **5ilence CLI** | Agent trong terminal | **Không làm**: 5ilence điều khiển CLI của hãng (Claude, Codex, agy), không viết CLI riêng ([ADR 0007](adr/0007-multi-ai-orchestration.md)) |

Họ crate phụ vẫn `silence-*` (protocol, tools, …). Không đổi sang tên bắt đầu bằng số `5…` — identifier Rust không hợp lệ.

## Sản phẩm / kiến trúc

| File | Mục đích | Khi nào đọc |
| --- | --- | --- |
| [PRD.md](PRD.md) | Yêu cầu sản phẩm: điều phối nhiều AI coding qua CLI cho một người dùng; việc cần làm, không làm, yêu cầu nền, số đo | Lập kế hoạch, đổi phạm vi sản phẩm |
| [adr/0001-architecture.md](adr/0001-architecture.md) | **Đã bị thay** (ADR 0004): Electron + Rust sidecar, JSON-RPC, Monaco | Chỉ khi tra lịch sử |
| [adr/0002-harness-architecture.md](adr/0002-harness-architecture.md) | **Đã bị thay** (ADR 0004, 0007): harness Rust — event log, kernel, tool registry | Chỉ khi tra lịch sử |
| [adr/0003-pr-watch.md](adr/0003-pr-watch.md) | Quyết định theo dõi PR / Auto-fix: chủ là PR, local + khay, hợp đồng sẵn cho cloud, 4 lớp bảo vệ main, lộ trình PR | Trước khi làm bất kỳ phần theo dõi PR, lease, bảo vệ main |
| [adr/0004-backend-adapters.md](adr/0004-backend-adapters.md) | Quyết định harness cá nhân: tám trụ, lõi TS chạy ở khay thay Engine Rust, Claude qua Agent SDK, điều khiển từ xa qua Tailscale; mục đích tầng 1–2 bị ADR 0007 thay | **Đọc trước mọi việc lớn** cùng ADR 0007: kiến trúc hiện hành |
| [adr/0005-skill-architecture.md](adr/0005-skill-architecture.md) | Kiến trúc skill cá nhân: 4 tầng theo cách nạp, mdm/skm, vòng đời có cổng duyệt, global qua plugin, ánh xạ sơ đồ Trang-3 | Thêm hoặc sắp xếp skill, rule, subagent, hook |
| [adr/0006-session-coordination.md](adr/0006-session-coordination.md) | Điều phối nhiều phiên: sổ sự kiện chung, schema, vùng file, hộp thư, master tuỳ chọn | Sửa `scripts/todo-*.mjs`, phối hợp nhiều chat/phiên |
| [adr/0007-multi-ai-orchestration.md](adr/0007-multi-ai-orchestration.md) | Mục đích mới: điều phối nhiều AI coding qua CLI (Claude, Codex, agy), AI tự giao việc; lưu chat do lõi giữ, giao việc, quyền do user chọn, phản biện chéo, giữ/mất khi bỏ kho chat Claude | **Đọc trước mọi việc lớn** cùng ADR 0004; mọi việc về backend thứ hai, giao việc, lưu chat |
| [adapters/protocol.md](adapters/protocol.md) | API lõi (MessagePort/WebSocket) và interface Backend: ToolCall, decide, sự kiện, vòng đời, kiểm chứng, hàng đợi, quota | Code `packages/core`, adapter, hàng đợi job |
| [adapters/claude-sdk.md](adapters/claude-sdk.md) | Adapter Claude ánh xạ sang Agent SDK, thứ tự hook/permission, test cần xác minh; adapter riêng của Claude; bảng Codex/agy | Code adapter Claude hoặc thêm backend mới |
| [adapters/codex-app-server.md](adapters/codex-app-server.md) | Adapter Codex: `codex app-server`, duyệt từng lệnh qua `decide`, bóc vỏ lệnh shell, sự kiện, quota, giới hạn | Code adapter Codex |
| [adapters/agy-acp.md](adapters/agy-acp.md) | Adapter agy: `agy acp`, thư mục cài đặt riêng với `strict`, kiểm `strict` theo phiên bản và lúc chạy, duyệt qua `decide`, gửi lý do từ chối, sự kiện, giới hạn | Code adapter agy |
| [adapters/migration.md](adapters/migration.md) | Mang gì từ Rust sang TS, xoá gì và khi nào, lộ trình 6 giai đoạn (giai đoạn 5 là đa AI) | Chọn việc tiếp theo, chia PR |
| [adapters/desktop-parity.md](adapters/desktop-parity.md) | Danh mục clone Claude desktop app: tính năng → bản 5ilence → hiện trạng → ưu tiên → việc; đối chiếu việc nào Claude CLI đã có. **Đã bị thay bởi ADR 0007**, không còn là lộ trình | Chỉ khi cần tra Claude CLI đã có tính năng gì |
| [pr-watch.md](pr-watch.md) | Spec Watch/Incident/Run/Lease, vòng đời, monitor `gh`, lượt sửa, commit status, RPC `watch.*`, UX Đang chạy | Khi code Engine/protocol/Studio cho theo dõi PR |
| [threat-model.md](threat-model.md) | Tài sản, trust boundary, giảm thiểu đe dọa local agent | Đổi permission, sandbox, MCP, mạng |
| [security/permissions.md](security/permissions.md) | 4 tầng rủi ro, chế độ Thận trọng/Cân bằng/Tự chủ, Risk Engine, taint, card hỏi, nạp hướng dẫn cho AI | Đổi permission, `ask_perm`, Risk Engine, chế độ quyền |
| [security/backlog.md](security/backlog.md) | Việc bảo mật cố ý chưa làm: duyệt trước theo plan, nhóm deploy, allowlist domain, sandbox mạng, policy workspace — kèm điều kiện để làm | Trước khi làm tiếp bảo mật/quyền; tránh làm sớm |
| [security/risk-catalog.md](security/risk-catalog.md) | Bảng mã rủi ro: lệnh nào chặn / hỏi / tự chạy | Thêm hoặc đổi luật trong `risk/default_policy.yaml` |

## Giao diện

Mục lục chi tiết UI: [frontend/README.md](frontend/README.md).

| File | Mục đích | Khi nào đọc |
| --- | --- | --- |
| [frontend/layout.md](frontend/layout.md) | Shell TitleBar, Chat Workspace, panel | Sửa khung cửa sổ / layout |
| [frontend/chat.md](frontend/chat.md) | Hội thoại Cursor-like, Copy, checkpoint | Sửa ChatPane / hợp đồng tin nhắn |
| [frontend/composer.md](frontend/composer.md) | Ô nhập, mode, Auto, tools | Sửa Composer |
| [frontend/status.md](frontend/status.md) | Chỉ báo phiên (elapsed, token, chờ duyệt, gộp Read, duyệt plan 4 nút, description lệnh, rail, todo, background) | Sửa run pulse / bước narrate / duyệt plan / session rail / task list |
| [frontend/tokens.md](frontend/tokens.md) | Token màu, appearance | Sửa theme / appearance |
| [frontend/evals.md](frontend/evals.md) | Trang Evals trong Studio: chọn task/nguồn, ước tính, chạy, chi tiết | Sửa trang Evals hoặc RPC `eval.*` |
| [frontend/i18n.md](frontend/i18n.md) | Ngôn ngữ giao diện VI/EN, từ điển `i18n.ts`, thuật ngữ không dịch, chuỗi còn từ Engine | Thêm hoặc sửa chữ hiển thị trên UI |
| [frontend/chat-markdown-roadmap.md](frontend/chat-markdown-roadmap.md) | Việc Markdown chat cố ý chưa làm | Tránh làm sớm / mở lại backlog Markdown |

Đổi UI: đọc spec tương ứng rồi `.claude/rules/frontend-*.md`.

## Cấu hình / eval (ngoài `docs/`)

| File | Mục đích | Khi nào đọc |
| --- | --- | --- |
| [../config/models.yaml](../config/models.yaml) | Cấu hình model / route | Đổi Auto-model hoặc danh sách model |
| [../evals/README.md](../evals/README.md) | Eval: cách chạy, ghim model, lịch sử, ngân sách; task ở `evals/*/manifest.yaml` | Đổi vòng agent / thêm eval / chạy eval |

## Kit agent trong app (không phải playbook build repo)

Đây là tài liệu **agent sản phẩm** (copy `templates/silence` → `.silence/`), tách khỏi mục lục build ở trên.

| File | Mục đích | Khi nào đọc |
| --- | --- | --- |
| [../templates/silence/AGENTS.md](../templates/silence/AGENTS.md) | Luật agent trong app | Chỉ khi task đụng kit Silence / hành vi agent workspace |

Không sửa `templates/silence/` trừ khi task yêu cầu rõ.
## Không còn đúng

| File | Ghi chú |
| --- | --- |
| [archive/ui-app.md](archive/ui-app.md) | Task UI cũ (Axiom Studio). **Không** dùng làm nguồn sự thật — dùng `docs/frontend/`. |
