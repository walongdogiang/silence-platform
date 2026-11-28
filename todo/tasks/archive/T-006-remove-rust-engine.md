---
id: T-006
title: 2.1a Kiểm kê RPC còn qua Engine Rust, quyết định mang sang lõi hay bỏ
type: chore
status: done
phase: verify
area: [engine, studio, docs]
size: M
model-build: sonnet
depends: []
branch: chore/T-006-rpc-inventory
pr:
created: 2026-11-23
updated: 2026-11-28
---

## Mục tiêu

Bước đầu của 2.1 (xoá Engine Rust). Việc gốc cỡ L đã tách thành T-006 → T-031 → T-032 → T-033 → T-034 → T-035. Việc này chỉ làm bảng kiểm kê: mọi RPC Studio còn đi qua Engine, mỗi cái mang sang lõi hay bỏ cùng UI; kết quả quyết định phạm vi thật của T-031, T-032, T-034.

## Phạm vi

**Làm:** liệt kê RPC từ `apps/studio/src/main/coreRoute.ts` (nhánh `to: "engine"`) và `packages/protocol`; mỗi RPC ghi: UI nào dùng, mang/bỏ, việc nào lo (T-031/T-032/T-034). Ghi bảng vào task này rồi cập nhật phạm vi các việc sau. Không đổi code.

**Không làm:** chuyển hay xoá bất cứ thứ gì (việc của T-031 trở đi).

## Bối cảnh

- Danh sách xoá: dòng "Giai đoạn 2" trong bảng **Xoá** của `docs/adapters/migration.md`; mang sang lõi: bảng **Mang từ Rust sang `packages/core`**. Khôi phục từ tag `archive/pre-harness-pivot`.
- Docs phải sửa theo: mục **Docs cần sửa theo** cuối `docs/adapters/migration.md` (codemap, ADR 0001/0002, threat model, security, `AGENTS.md`, `CLAUDE.md`, `ci.yml`).

## Đọc trước

- `apps/studio/src/main/coreRoute.ts` (`routeRpc`): lệnh nào không khớp nhánh lõi thì **mặc định đi Engine**; lệnh có `session_id` của phiên lõi mà không nằm trong `FORWARD`/`NOOP_ON_CORE` thì **báo lỗi** (UI thường nuốt lỗi).
- `apps/studio/src/main/index.ts` (`routedRpc`, `silence-open-data-dir`); `apps/studio/src/main/credentials.ts` (`MAIN_ONLY_RPC`).
- Lõi đang phục vụ: `session.{create,prompt,abort,permission,set_mode,set_model,set_permission,close,list,external,external_messages}`, `worktree.{status,merge,discard}`, `core.{info,ping,set_limit}`, `profile.status`, `permissions.rules`, `metrics.summary`, `lesson.*`, `repo_config.*`.

## Thiết kế

Luật (ADR 0004 → Mục đích, chốt 2026-11-28): **Claude CLI/SDK đã có thì dùng và đồng bộ, không làm lại**; chỉ tự làm chỗ CLI không có mà desktop app có, ghi lý do.

Kiểm kê 2026-11-28 (grep `rpc("…")` trong `apps/studio/src`, bỏ test). Chỉ liệt kê lệnh **còn tới Engine** khi bật lõi (`SILENCE_CORE=1`) hoặc chỉ Engine có. Tên SDK lấy từ docs chính thức (agent-sdk/typescript, checkpointing, model-config); trường dữ liệu trả về kiểm khi làm.

| Lệnh | UI dùng | Trên phiên lõi hôm nay | Claude Code đã có gì | Quyết định | Việc |
| --- | --- | --- | --- | --- | --- |
| `fs.tree`, `fs.read` | Cây file, mở file (`App.tsx`) | Đi Engine (không theo phiên) | Không (desktop app có) | Lõi tự làm | T-031 |
| `fs.read_image` | Ảnh trong workspace (`workspaceImages.ts`) | Đi Engine | Không | Lõi tự làm | T-031 |
| `terminal.start`, `terminal.write` (+ sự kiện terminal) | Pane terminal | **Lỗi** (theo `session_id` của phiên lõi) | Không (desktop app có terminal) | Lõi tự làm (`node-pty`), khoá theo workspace/chat thay vì phiên Engine | T-031 |
| `engine.data_dir` | Settings → Dữ liệu → Mở thư mục (`DataSection.tsx`, main) | Đi Engine | Không áp dụng | Lõi trả thư mục dữ liệu của lõi | T-031 |
| `session.list` | Danh sách chat khi mở app | Đi Engine (lõi **đã có** `session.list` nhưng chưa route) | `listSessions()`, `getSessionInfo()` | Dùng của Claude: danh sách + tên từ SDK; event log lõi chỉ thêm audit/số liệu. Chat tạo ở 5ilence phải thấy trong `claude --resume` | T-032 |
| `session.delete`, `session.prune` | Xoá chat, dọn chat cũ (Settings) | Đã tách lõi/Engine; prune đi Engine | Không có lệnh xoá phiên trong SDK (chưa thấy) | Lõi tự làm: xoá/ẩn bản ghi của lõi; **không** xoá file jsonl của Claude khi chưa hỏi user | T-032 |
| `session.context` | Ô ngữ cảnh/token của chat | **Lỗi** | `/context` ở CLI; đường SDK **chưa kiểm** | Dùng của Claude nếu SDK có; không thì tính từ `usage` của SDK | T-032 |
| `session.rewind`, `session.fork` | Quay lại / tách chat từ một tin | **Lỗi** | `/rewind`; SDK `enableFileCheckpointing` + `rewindFiles()`, `resumeSessionAt`, `forkSession` | Dùng của Claude; snapshot git lõi chỉ bù thay đổi qua shell | T-032 |
| `chat.title` | Tự đặt tên chat sau lượt đầu | **Lỗi** → chat lõi không tự có tên | CLI tự sinh tên (`ai-title` trong jsonl); SDK `listSessions().summary`, `renameSession()` | Dùng của Claude, bỏ lệnh `chat.title`; đổi tên trong Studio gọi `renameSession` (CLI thấy cùng tên). Phiên SDK không tự có tên → dự phòng câu đầu | T-032 |
| `diff.apply` (hoàn tác), `diff.reject` | Thẻ diff: nút hoàn tác file | **Lỗi** (lõi gửi diff `applied: true`, chỉ nút hoàn tác hỏng) | Không có nút hoàn tác từng file; chỉ `/rewind` | Bỏ nút; quay lại bằng rewind | T-034 |
| `proc.list`, `proc.stop` | Danh sách tiến trình nền của chat | **Lỗi** | Claude tự quản lệnh nền | Bỏ | T-034 |
| `models.list` | Bộ chọn model, trang Models | Đi Engine (`config/models.yaml`, xoá ở T-035) | `/model`; SDK `supportedModels()` | Lõi trả danh sách từ `supportedModels()`; bỏ trang Models | T-034 |
| `providers.{status,cli_info,set_preferred}`, `providers.set_credential` (main) | Nguồn model, API key (`ProviderSources`, `CliDetails`, `AboutSection`) | Đi Engine | Đăng nhập do Claude CLI giữ | Bỏ | T-034 |
| `auto.set_config` | Trang Auto | Đi Engine | `default` / `opusplan` của `/model` | Bỏ | T-034 |
| `eval.*` (9 lệnh) | Trang Evals, `evalLive.ts` | Đi Engine | Không áp dụng | Bỏ | T-034 |
| `sandbox.{status,setup}` | Huy hiệu/cài sandbox | Đi Engine | Option `sandbox` của SDK (không có trên Windows native) | Bỏ | T-034 |
| `network.{list,revoke}`, `permissions.{list,revoke}` | Settings → Quyền (`PermissionsSection.tsx`) | Đi Engine | Luật quyền trong `settings.json` của Claude (T-074) | Bỏ; quyền đọc/ghi qua `permissions.rules` của lõi | T-034 |
| `cost.summary` | Tổng chi phí ở thanh trên | Đi Engine (audit Rust) | `usage` trong luồng SDK | Bỏ; thay bằng `metrics.summary` của lõi | T-034 |
| `auth.hello` (main) | Bắt tay TCP với Engine | — | — | Bỏ cùng kết nối Engine | T-035 |

Ngoài bảng (đã xử lý trên lõi hoặc trong main, khi bỏ Engine thì dọn theo): `core.status` (main trả), `NOOP_ON_CORE` (`session.set_effort`, `session.set_style`, `session.carry_spend`, `session.budget_continue`, `session.approve_plan`) và `toEngineMode` → T-033/T-034.

Phát hiện khi kiểm kê: hôm nay ở chat lõi, terminal, tên chat tự động, ngữ cảnh, rewind/fork và nút hoàn tác diff đều **hỏng âm thầm** (lỗi bị nuốt). T-031/T-032 sửa đúng các chỗ này.

Đã chốt với user 2026-11-28: tên chat, rewind, danh sách model lấy của Claude (không chọn: tự gọi Haiku đặt tên, nút hoàn tác từng file, danh sách model cố định). Mục đích ba tầng ghi vào ADR 0004; đoạn diff/snapshot của `docs/adapters/claude-sdk.md` sửa theo.

## Kế hoạch

- [x] 1. Chốt 3 điểm (tên chat, nút hoàn tác, danh sách model) vào bảng; thêm cột "Claude Code đã có gì".
- [x] 2. Ghi mục đích ba tầng + luật "dùng thứ CLI đã có" vào ADR 0004 → Mục đích; sửa đoạn diff/snapshot trong `docs/adapters/claude-sdk.md`.
- [x] 3. Sửa **Phạm vi** của `T-031`, `T-032`, `T-034`, `T-035` theo bảng, kèm link về bảng.
- [x] 4. `npm run check:docs`; đóng việc trong PR: T-031 và T-032 hết `blocked-by: T-006`.

## Tiêu chí xong

- [x] Mọi lệnh renderer/main gửi qua `rpc(…)` mà lõi không phục vụ đều có dòng trong bảng — kiểm: grep `rpc("…")` trong `apps/studio/src` (bỏ test), đối chiếu từng tên với bảng và danh sách lệnh lõi ở **Đọc trước** → đủ (thiếu `core.status` và nhóm `NOOP_ON_CORE`, đã thêm vào dòng "Ngoài bảng").
- [x] Mỗi dòng bảng có cột "Claude Code đã có gì" và không còn ô "Câu hỏi" — kiểm: đọc bảng; `rg "Câu hỏi [0-9]"` trên file task rỗng → rỗng, 19 dòng đều có cột.
- [x] Phạm vi 4 việc sau khớp bảng — kiểm: mỗi nhóm lệnh trong bảng có trong Phạm vi đúng một việc (`rg` tên lệnh trong `todo/tasks/T-03[1245]-*.md`) → 19 nhóm, mỗi nhóm đúng một file.
- [x] ADR 0004 và `claude-sdk.md` ghi luật mới, docs hợp lệ — kiểm: `npm run check:docs` xanh → OK 27 file.
- [x] Mục lục: T-006 đã xoá, T-031/T-032 không còn `blocked-by: T-006` — kiểm: `rg "T-006" todo/README.md` rỗng → rỗng.

## Nhật ký

### 2026-11-28 · đóng · Opus
- Quyết định: user chốt mục đích "giao diện hoá Claude CLI + harness cộng thêm, đồng bộ với CLI"; ghi vào ADR 0004. Tên chat, rewind, model lấy của Claude.
- Phát hiện: chat lõi hôm nay hỏng âm thầm ở terminal, tên chat, ngữ cảnh, rewind/fork, nút hoàn tác.
