---
description: Danh mục clone Claude desktop app (tab Code) sang 5ilence — tính năng app, bản 5ilence, hiện trạng, ưu tiên, mã việc, đối chiếu với Claude CLI; nguồn để chọn việc ngang tính năng.
type: roadmap
status: superseded
---
# Danh mục clone Claude desktop app

> **Đã bị thay (2026-12-03):** [ADR 0007](../adr/0007-multi-ai-orchestration.md) đưa app desktop ra khỏi phạm vi; 5ilence giờ điều phối nhiều AI coding qua CLI. Bảng dưới chỉ còn để tra lịch sử và tra Claude CLI đã có gì, không còn là lộ trình.

Lập theo mục đích tầng 2 cũ của [ADR 0004](../adr/0004-backend-adapters.md) (desktop app có gì thì 5ilence có bản tương đương), nay đã bị ADR 0007 thay. Cách làm theo **Hoà giải với nguyên tắc cũ** và **thứ tự cơ chế** trong ADR (CLAUDE.md → skill → hook → MCP của lõi → app).

Lập 2026-11-28 (T-038) từ những gì desktop app có lúc đó. Cột:

- **Hiện trạng:** `có`, `một phần` (thiếu gì ghi ở ghi chú), `đường cũ` (có trong Studio nhưng còn chạy qua Engine Rust), `chưa`.
- **Ưu tiên:** `Now` (cần để thay app hằng ngày), `Next` (dùng hằng tuần), `Later` (chưa dùng hoặc hiếm).
- **Việc:** mã trong `todo/`, hoặc `đề xuất` (chưa có việc; người dùng chọn rồi mới thêm vào `todo/`).
- **Tài liệu Claude:** dòng nào đã tra thì gắn link mục tài liệu chính thức ngay ở cột tính năng (tra bằng `/search-claude`, T-090). Điền khi có việc chạm dòng đó, không tra cả bảng một lần.

Ưu tiên lấy từ những thứ người dùng dùng hằng tuần ghi trong ADR (session song song, theo dõi PR/Auto-fix, việc theo lịch, browser preview) cộng điều khiển từ điện thoại. Gặp điểm bất tiện mới thì sửa cột ưu tiên ở đây.

## Nền: Claude chạy như terminal

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Nạp cấu hình user/project/local, đủ tool của Claude Code, môi trường đầy đủ | Adapter theo ADR 0004 Decision 6 | một phần: chỉ `project`, 15 tool, env rút gọn | Now | T-074 |
| Câu hỏi có lựa chọn (`AskUserQuestion`) | Thẻ hỏi trong chat, trả lời qua hook | có | Now | T-074 |
| Plan mode, duyệt plan | Chế độ plan + duyệt plan 4 nút | có | — | — |

## Session

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Nhiều session song song | Chat song song, giới hạn + hàng đợi | có (1.11) | — | — |
| Worktree riêng cho session | Tự tách worktree khi trùng thư mục | có (1.11) | — | — |
| Lịch sử, tiếp tục session của terminal/app | Lịch sử + session ngoài (`listSessions`) | đường cũ | Now | T-032 |
| Rewind, fork — CLI [`/rewind`](https://code.claude.com/docs/en/checkpointing#rewind-and-summarize); VS Code [3 nút fork/rewind](https://code.claude.com/docs/en/vs-code#rewind-with-checkpoints); web ["Rewind to here"](https://code.claude.com/docs/en/claude-code-on-the-web#cant-rewind-to-this-message); SDK [sessions](https://code.claude.com/docs/en/agent-sdk/sessions), [file-checkpointing](https://code.claude.com/docs/en/agent-sdk/file-checkpointing) | `session.rewind` / `fork` trên lõi (checkpoint của Claude); "Summarize from here / up to here" ([#guide-a-summary](https://code.claude.com/docs/en/checkpointing#guide-a-summary)) → `session.summarize` của lõi cho mọi CLI | có (T-032.3, tóm tắt T-103.13) | — | — |
| Tách việc sang session mới (thẻ "New task") | MCP của lõi cho agent đề xuất session, thẻ trong chat | chưa | Next | đề xuất |
| Chapter, mục lục transcript | MCP của lõi đánh dấu chapter, thanh mục lục | chưa | Later | đề xuất |
| Tìm trong transcript các session | Tìm trên event log | chưa | Later | đề xuất |
| Ghim, nhóm session ở thanh bên | Ghim/nhóm trong lịch sử | chưa | Later | đề xuất |

## Trong một lượt

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Danh sách task ghim dưới tin nhắn | Danh sách bước ở cuối lượt, chung cho mọi AI (công cụ lõi `update_steps`; danh sách riêng của từng CLI không đọc) | có | — | T-348 |
| Câu hỏi cuối thành nút bấm | `systemPrompt.append` quy ước dòng hỏi + nút trong chat | chưa | Next | đề xuất |
| Quota, usage | Sự kiện `quota`/`usage`, trang Số liệu | một phần: chưa có cảnh báo theo bước | Later | T-013 |

## Pane

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Diff của session | DiffPane | có; chưa nằm trong cột pane phải | Later | đề xuất |
| Terminal | Pane Terminal (`node-pty` trên lõi), nội dung và cột pane theo từng chat như desktop (T-099) | đường cũ | Now | T-031, T-099 |
| Xem file | Đọc file qua `fs.*` | đường cũ | Now | T-031 |
| Browser preview dev server | Tab Xem trước | có (T-003) | — | — |
| Thẻ dev server (chạy/dừng, mở vào Xem trước) | Quản lý tiến trình trên lõi | chưa | Later | đề xuất (sau T-034) |
| Chia đôi pane | Chia cột pane | chưa | Later | đề xuất (sau khi lõi quản lý tiến trình) |

## GitHub và nền

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Theo dõi PR, Auto-fix CI/xung đột/review | Theo dõi PR trên lõi ([ADR 0003](../adr/0003-pr-watch.md)) | chưa | Next | T-009 |
| Việc theo lịch | Lịch ở lõi, chạy bù khi máy thức | chưa | Next | T-010 |
| Chạy tiếp khi đóng cửa sổ | Lõi ở khay | chưa | Next | T-007 |
| Giữ máy thức khi đang chạy | Chặn ngủ khi có lượt chạy | chưa | Later | đề xuất |
| Thông báo khi xong / cần duyệt | Thông báo hệ điều hành, đẩy lên điện thoại | có | — | T-280.10, T-327.4 |

## Từ xa và cloud (chỉ bản cục bộ)

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Remote Control, dùng từ điện thoại | WebSocket loopback + `tailscale serve` + PWA | chưa | Next | T-014, T-015, T-017 |
| Duyệt lệnh rủi ro từ xa | Duyệt một chạm, công tắc trong Studio | có | — | T-327.4 |
| Session chạy trên cloud | Không làm; container cục bộ cho job không người trông | chưa | Later | T-011 |
| Artifact (trang chia sẻ) | Trang HTML cục bộ mở trong Xem trước | chưa | Later | đề xuất |
| Connector claude.ai | MCP cục bộ do người dùng khai báo | có (MCP của project/plugin) | — | — |

## Làm sau cùng

| Tính năng desktop app | Bản 5ilence | Hiện trạng | Ưu tiên | Việc |
| --- | --- | --- | --- | --- |
| Computer use | Người dùng tự bật trong Settings; Risk Engine + audit riêng | chưa | Later | đề xuất |
| Điều khiển Chrome | Như trên | chưa | Later | đề xuất |

## Chỉ 5ilence có (không phải clone)

Risk Engine và audit, kiểm chứng theo phạm vi file, vòng học, hồ sơ cá nhân, số liệu so với Claude trần: xem tám trụ trong ADR 0004.

## Đối chiếu với Claude CLI (2026-11-30)

Tra tài liệu chính thức: tính năng 5ilence tự làm hay định làm mà Claude đã có. Tài liệu là của CLI mới nhất; binary đi kèm SDK đi sau CLI nên "CLI có" chưa chắc dùng được qua SDK. Làm việc nào trong bảng thì tra lại trước.

**Tự làm, có lý do:**

| Việc 5ilence | Claude có | Vì sao tự làm |
| --- | --- | --- |
| T-009 theo dõi PR | `/ship`, `/steward` trong CLI; Auto-fix trên cloud | Windows native không bắt đầu theo dõi ([ship-command](https://code.claude.com/docs/en/ship-command#prerequisites-for-ship-and-steward)); Auto-fix cần cloud + GitHub App ([web](https://code.claude.com/docs/en/claude-code-on-the-web#auto-fix-pull-requests)) |
| T-010 việc theo lịch | `/loop` chỉ chạy khi phiên mở, không chạy bù ([scheduled-tasks](https://code.claude.com/docs/en/scheduled-tasks#limitations)); lịch cục bộ chỉ desktop app, routines trên cloud ([so sánh](https://code.claude.com/docs/en/desktop-scheduled-tasks#compare-scheduling-options)) | CLI thiếu đúng phần chạy bù, không cần mở phiên |
| Risk Engine | Auto mode: model thứ hai duyệt lệnh ([permission-modes](https://code.claude.com/docs/en/permission-modes#choose-a-permission-mode)) | Luật riêng, tô đoạn nguy hiểm, audit (ADR 0004) |
| 1.6 duyệt cấu hình repo | Workspace trust; thư mục chưa tin không tự duyệt MCP của project ([mcp](https://code.claude.com/docs/en/mcp#project-server-approvals-and-workspace-trust)) | Trùng một phần; `.mcp.json`, `env` khi headless chưa thử ([claude-sdk.md](claude-sdk.md)) |
| T-014, T-015, T-017 điện thoại | Remote Control, có trên Pro ([remote-control](https://code.claude.com/docs/en/remote-control#requirements)) | Đi vòng qua harness (ADR 0004) |
| Pane: cây file, terminal, diff, xem trước | Chỉ desktop app ([desktop](https://code.claude.com/docs/en/desktop)) | Tầng 2 của mục đích |
| Computer use, Chrome | Computer use trong CLI chỉ macOS, desktop app có Windows ([computer-use](https://code.claude.com/docs/en/computer-use)); CLI có `claude --chrome` ([chrome](https://code.claude.com/docs/en/chrome#get-started-in-the-cli)) | Chrome sau này xét dùng `--chrome` |

**Trùng, xem lại trước khi làm:**

| Việc 5ilence | Claude có | Đề xuất |
| --- | --- | --- |
| T-012 quy trình khai báo | Workflows: Claude viết, chạy, lưu kịch bản điều phối subagent; phát hành qua plugin ([workflows](https://code.claude.com/docs/en/workflows)) | Tra SDK có chạy workflow không |
| T-013 đổi model theo bước | `opusplan` ([model-config](https://code.claude.com/docs/en/model-config#opusplan-model-setting)); `model` riêng mỗi subagent ([sub-agents](https://code.claude.com/docs/en/sub-agents#which-version-a-model-alias-selects)) | Thu lại còn cảnh báo quota |
| Thông báo (T-280.10, T-327.4) | Hook `Notification` khi chờ trả lời hoặc chờ duyệt ([hooks-guide](https://code.claude.com/docs/en/hooks-guide#get-notified-when-claude-needs-input)) | Thông báo trên máy qua hook; đẩy lên điện thoại tự làm |
| 1.8 kiểm chứng | Hook `Stop` loại `agent` chạy test trước khi dừng ([hooks-guide](https://code.claude.com/docs/en/hooks-guide#agent-based-hooks)) | Hook đứng trước app trong thứ tự cơ chế: ghi lý do giữ, hoặc chuyển sang hook |
| T-007 lõi ở khay, chat song song | Agent view + background service: phiên chạy tiếp sau khi đóng terminal ([agent-view](https://code.claude.com/docs/en/agent-view#the-supervisor-process)) | Tài liệu không nói phiên SDK dùng được, không nói rõ Windows native; tra thêm |
| 1.9 vòng học, hồ sơ | Auto memory theo repo ([memory](https://code.claude.com/docs/en/memory)); vẫn nạp trong SDK bất kể `settingSources` ([hosting](https://code.claude.com/docs/en/agent-sdk/hosting#multi-tenant-isolation)) | Giữ (hồ sơ không thuộc hãng); biết là có hai nguồn trí nhớ cùng lúc |
| T-089 worktree | `--worktree`, tool `EnterWorktree` có trong SDK ([worktrees](https://code.claude.com/docs/en/worktrees), [SDK](https://code.claude.com/docs/en/agent-sdk/typescript#enterworktree)) | Adapter đang chặn `EnterWorktree`; T-089 xét |

Chưa tra: T-008 (tài liệu chỉ có số liệu giới hạn 5 giờ / 7 ngày, [statusline](https://code.claude.com/docs/en/statusline#rate-limit-usage), không nhắc hàng đợi), T-019, việc `[kit]`.
