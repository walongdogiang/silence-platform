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

- Mỗi file mở đầu bằng frontmatter (CI kiểm tra bằng `pnpm check:docs`):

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

Monorepo **`5ilence`**. Các tên dưới đây là bề mặt sản phẩm / trách nhiệm — **không** phải nhiều repository.

| Brand | Vai trò | Path / artifact hiện tại |
| --- | --- | --- |
| **5ilence** | Nền tảng / tên repo | Thư mục repo (đổi từ `5ilence-planning`) |
| **5ilence Studio** | Desktop GUI (editor, chat, terminal, Git) | `apps/studio` (package `@silence/studio`) |
| **Lõi** (core) | Phiên chat, Risk Engine, chế độ quyền, nhật ký sự kiện, giao việc giữa các AI, adapter từng CLI | `packages/core` (package `@silence/core`), chạy trong utility process của Studio |
| **Agent** | Vòng agent / plan / tool calls | Không tự viết: dùng harness của CLI hãng (Claude Code qua Agent SDK, Codex `app-server`, agy ACP) ([ADR 0004](adr/0004-backend-adapters.md), [ADR 0007](adr/0007-multi-ai-orchestration.md)) |
| **5ilence CLI** | Agent trong terminal | **Không làm**: 5ilence điều khiển CLI của hãng (Claude, Codex, agy), không viết CLI riêng ([ADR 0007](adr/0007-multi-ai-orchestration.md)) |

Tên package dùng `silence-*` / `@silence/*`, không bắt đầu bằng số `5…`. **5ilence Engine** (Rust, `crates/`) đã xoá ở T-035; "Risk Engine" là bộ phân loại lệnh trong lõi TS, không phải Engine cũ.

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
| [adr/0008-own-windows-sandbox.md](adr/0008-own-windows-sandbox.md) | Việc vắng mặt chạy trong sandbox Windows tự làm (tài khoản ẩn, Rust) thay container Docker | Sửa `native/sandbox`, làm việc con của T-280 |
| [adapters/protocol.md](adapters/protocol.md) | API lõi (MessagePort/WebSocket) và interface Backend: ToolCall, decide, sự kiện, vòng đời, kiểm chứng, hàng đợi, quota | Code `packages/core`, adapter, hàng đợi job |
| [adapters/claude-sdk.md](adapters/claude-sdk.md) | Adapter Claude ánh xạ sang Agent SDK, thứ tự hook/permission, test cần xác minh; adapter riêng của Claude; bảng Codex/agy | Code adapter Claude hoặc thêm backend mới |
| [adapters/codex-app-server.md](adapters/codex-app-server.md) | Adapter Codex: `codex app-server`, duyệt từng lệnh qua `decide`, bóc vỏ lệnh shell, sự kiện, quota, giới hạn | Code adapter Codex |
| [adapters/agy-acp.md](adapters/agy-acp.md) | Adapter agy: `agy acp`, thư mục cài đặt riêng với `strict`, kiểm `strict` theo phiên bản và lúc chạy, duyệt qua `decide`, gửi lý do từ chối, sự kiện, giới hạn | Code adapter agy |
| [adapters/shared-mcp.md](adapters/shared-mcp.md) | Máy chủ MCP dùng chung cho mọi AI: kho niêm, client của lõi, che khoá, duyệt công cụ, RPC, giới hạn | Đổi kho hay client MCP, đưa công cụ MCP cho AI |
| [adapters/acp.md](adapters/acp.md) | Đầu nối chung cho AI bất kỳ nói ACP: mở phiên, mode đã kiểm, đọc lời gọi theo nội dung, việc làm mà không hỏi, chạy và tắt trên Windows, giới hạn | Code đầu nối ACP, thêm AI mới |
| [adapters/migration.md](adapters/migration.md) | Lộ trình 6 giai đoạn từ Engine Rust sang lõi TS (2.1 xoá Rust đã xong ở T-035; giai đoạn 5 là đa AI) | Chọn việc tiếp theo, chia PR |
| [adapters/desktop-parity.md](adapters/desktop-parity.md) | Danh mục clone Claude desktop app: tính năng → bản 5ilence → hiện trạng → ưu tiên → việc; đối chiếu việc nào Claude CLI đã có. **Đã bị thay bởi ADR 0007**, không còn là lộ trình | Chỉ khi cần tra Claude CLI đã có tính năng gì |
| [pr-watch.md](pr-watch.md) | Spec Watch/Incident/Run/Lease, vòng đời, monitor `gh`, lượt sửa, commit status, RPC `watch.*`, UX Đang chạy (viết thời Engine Rust; làm lại trên lõi TS ở T-009) | Khi code theo dõi PR |
| [threat-model.md](threat-model.md) | Tài sản, trust boundary, giảm thiểu đe dọa local agent | Đổi permission, sandbox, MCP, mạng |
| [security/permissions.md](security/permissions.md) | Mức rủi ro, chế độ Auto/Manual/Accept edits/Bypass, Ask/Plan chỉ đọc, Claude/Codex/agy gửi yêu cầu duyệt về lõi, thứ tự quyết định, luật, thẻ hỏi, Dừng, taint, trình duyệt của agent | Đổi quyền, Risk Engine, chế độ quyền, adapter CLI |
| [security/accounts.md](security/accounts.md) | Kho tài khoản CLI: cất bản sao đăng nhập Claude/Codex/agy mã hoá ở đâu, khoá, đổi tài khoản không mất đăng nhập, giới hạn | Đụng `packages/core/src/accounts/`, đổi chỗ đăng nhập của CLI |
| [security/backlog.md](security/backlog.md) | Việc bảo mật cố ý chưa làm: duyệt trước theo plan, nhóm deploy, allowlist domain, sandbox mạng, policy workspace — kèm điều kiện để làm | Trước khi làm tiếp bảo mật/quyền; tránh làm sớm |
| [security/risk-catalog.md](security/risk-catalog.md) | Bảng mã rủi ro: lệnh nào chặn / hỏi / tự chạy | Thêm hoặc đổi luật trong `packages/core/policy/default_policy.yaml` |
| [testing-e2e.md](testing-e2e.md) | Test end-to-end Studio bằng Playwright: lệnh, AI giả, test Claude thật, cô lập dữ liệu | Kiểm Studio thật sau khi sửa UI/lõi; thêm test e2e |
| [ci.md](ci.md) | CI: workflow nào chạy khi nào, bộ lọc `code`/`studio_docs`, `ci-ok`, `main-guard`, ruleset `main` | Sửa workflow, CI đỏ, thêm test TS đọc file docs |

## Giao diện

Mục lục chi tiết UI: [frontend/README.md](frontend/README.md).

| File | Mục đích | Khi nào đọc |
| --- | --- | --- |
| [frontend/layout.md](frontend/layout.md) | Hàng trên cùng, các cột, lệnh và phím, khung công cụ | Sửa khung cửa sổ / layout |
| [frontend/chat.md](frontend/chat.md) | Hội thoại Cursor-like, Copy, checkpoint | Sửa ChatPane / hợp đồng tin nhắn |
| [frontend/composer.md](frontend/composer.md) | Ô nhập, mode, Auto, tools | Sửa Composer |
| [frontend/status.md](frontend/status.md) | Chỉ báo phiên (elapsed, token, chờ duyệt, gộp Read, duyệt plan 4 nút, description lệnh, rail, todo, background) | Sửa run pulse / bước narrate / duyệt plan / session rail / task list |
| [frontend/jobs.md](frontend/jobs.md) | Trang Away jobs (T-280.9): giao, theo dõi, trả lời câu hỏi, đọc kết quả, tạo nhánh, mở PR nháp, bỏ việc vắng mặt | Sửa trang việc vắng mặt, giữ máy thức, câu hỏi khi thoát |
| [frontend/tokens.md](frontend/tokens.md) | Token màu, appearance | Sửa theme / appearance |
| [frontend/i18n.md](frontend/i18n.md) | Chữ giao diện chỉ tiếng Anh (T-117), bảng chữ `i18n.ts`, cách thêm chữ, tên không dịch, dữ liệu cũ tiếng Việt | Thêm hoặc sửa chữ hiển thị trên UI |
| [frontend/chat-markdown-roadmap.md](frontend/chat-markdown-roadmap.md) | Việc Markdown chat cố ý chưa làm | Tránh làm sớm / mở lại backlog Markdown |

Đổi UI: đọc spec tương ứng rồi `.claude/rules/frontend-*.md`.

## Không còn đúng

| File | Ghi chú |
| --- | --- |
| [archive/ui-app.md](archive/ui-app.md) | Task UI cũ (Axiom Studio). **Không** dùng làm nguồn sự thật — dùng `docs/frontend/`. |
