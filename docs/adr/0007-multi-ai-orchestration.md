---
description: 5ilence điều phối nhiều AI coding qua CLI (Claude, Codex, agy), AI tự giao việc; lưu chat do lõi giữ, giao việc, quyền do user chọn, phản biện chéo, thứ tự làm.
type: adr
status: draft
code:
  - packages/core/src/backends/types.ts
---
# ADR 0007 — 5ilence điều phối nhiều AI coding qua CLI

**Status:** Proposed — chuyển Accepted sau khi T-102 có kết quả (sửa ADR theo kết quả trước) · **Date:** 2026-12-03 · **Sửa:** 2026-12-03 (T-104: thứ tự làm, quyền do user chọn, bảng giữ/mất, đường dẫn đa nền tảng) · **Việc:** T-102 (kiểm Codex/agy), T-103 (làm)
**Thay thế:** phần **Mục đích** tầng 1 (đồng bộ hai chiều với phiên Claude CLI) và tầng 2 (clone Claude desktop app) của [ADR 0004](0004-backend-adapters.md). Giữ nguyên phần còn lại của ADR 0004: lõi TS ở khay, Claude qua Agent SDK, Risk Engine, Tailscale, `~/.silence`.

## Context

- 2026-12-02 user đổi mục đích: 5ilence không còn là "giao diện cho Claude CLI" mà là **một app nối nhiều AI coding qua CLI của hãng**. 2026-12-03 user nói rõ: mục đích là **các AI tự giao việc cho nhau**; "chọn AI trả lời từng lượt" chỉ là ví dụ.
- Harness (môi trường chạy agent: vòng agent, tool, prompt) của hãng chạy tốt nhất với model của hãng đó. 5ilence là **orchestrator** (lớp điều phối) đứng trên các harness, không làm lại vòng agent.
- Công cụ cùng loại đã có (đọc 2026-12-03, xem **Nguồn**):
  - **T3 Code** (mã nguồn mở): AI giao việc qua công cụ MCP `delegate_task`, con chạy trên hãng/model bất kỳ; Codex qua `app-server`, Claude qua Agent SDK, Antigravity qua ACP; SQLite ghi sự kiện, outbox; đổi hãng giữa chừng thì "mất bớt" ngữ cảnh (gửi tối đa 16k token); quyền của AI con chuyển lên AI cha, agent không tự duyệt yêu cầu của mình.
  - **Orca**: báo khả năng điều phối bằng CLI + skill; mỗi agent một worktree. **Conductor**, **Vibe Kanban**: nhiều agent song song, mỗi việc một worktree; Conductor nói rõ worktree không phải ranh giới an toàn.
  - **Codex subagents**: mặc định chỉ một tầng (`agents.max_depth = 1`), tối đa 6 luồng, con thừa hưởng sandbox.
- Bằng chứng: Cognition — nhiều agent cùng ghi một việc thì quyết định mâu thuẫn, hệ thống thật đa số chỉ cho agent con đọc. MAST — lỗi hệ nhiều agent chủ yếu do thiết kế (giao việc mơ hồ, lệch nhau, không ai kiểm). Review khác hãng: chiều review quan trọng; review cùng model ở **phiên mới** gần ngang khác hãng; một lần cùng model + một lần khác hãng tốt hơn hai lần cùng model.
- Ràng buộc: một người dùng, Windows, quota Claude Pro là giới hạn thật.

## Mục đích (user chốt 2026-12-03)

| Câu | Chốt |
| --- | --- |
| Ai quyết gọi AI khác | Theo chế độ quyền của 5ilence (bảng ở Decision 6) |
| Dùng nhiều hãng để làm gì | Cả ba: phản biện chéo, san quota, thế mạnh riêng |
| 5ilence có phải app duy nhất | Có. T3 Code, Orca chỉ để học |
| CLI nào | Claude, Codex, Antigravity (`agy`) cùng một đợt |

## Decision

### 1. Vai trò và adapter

- Mỗi CLI một adapter theo interface hiện có (`packages/core/src/backends/types.ts`): Claude qua Agent SDK (đã có), Codex qua `codex app-server` (JSON-RPC qua stdio), `agy` qua ACP.
- **Quyền do user chọn, user chịu trách nhiệm** (user chốt 2026-12-03). Không loại CLI nào; mỗi chế độ của 5ilence (Manual, Accept edits, Auto, Bypass; work mode chỉ đọc Ask/Plan) ánh xạ sang chế độ tương đương của CLI đó.
  - CLI **gửi được yêu cầu duyệt sang lõi** (lõi trả `deny` thật cho từng lệnh sửa file và chạy lệnh; Claude qua Agent SDK đã đạt, Codex và agy chờ T-102): dùng đủ mọi chế độ, chặn cứng có hiệu lực.
  - CLI **không gửi được**: Manual và Auto mờ trong menu của CLI đó, kèm lý do ("CLI này không gửi yêu cầu duyệt sang 5ilence"), vì hai chế độ này cần hỏi từng lệnh. Work mode chỉ đọc (sandbox chỉ đọc của CLI), Accept edits và Bypass vẫn chọn được.
  - **Cảnh báo trước chế độ rủi ro cao**, như Bypass hôm nay ([permissions.md](../security/permissions.md)): người dùng xác nhận rồi mới chạy. Với CLI không gửi được yêu cầu duyệt, cảnh báo nói rõ **chặn cứng không áp được** (`FS_DELETE_SYSTEM`, `DISK_DESTROY`, `POLICY_TAMPER`, `SECRET_EXFIL`) vì lõi chỉ thấy lệnh sau khi đã chạy. Mọi bước vẫn hiện trong chat và ghi audit.

### 2. Lưu chat

- Mỗi chat một thư mục do lõi giữ: `<thư mục dữ liệu lõi>/chats/<chat-id>/`. Thư mục dữ liệu lõi theo `coreDataDir()` (`packages/core/src/sessions/personal.ts`): Windows `%LOCALAPPDATA%\silence\core`, macOS/Linux `~/.local/share/silence/core`, ghi đè bằng biến `SILENCE_CORE_DATA`. `chat.jsonl` là **nguồn đúng duy nhất**, định dạng trung lập, **lõi là bên ghi duy nhất**, chỉ nối thêm (rewind = cắt đuôi).
- File chat riêng của từng CLI chỉ là bản nháp/cache, không đọc như sự thật.
- Mỗi CLI gắn với chat bằng một bản ghi `{"type":"link","cli":"codex","session":"…"}`. Mở lại phiên cũ của CLI khi được; không thì phiên mới + chuyển giao (mục 3). Rewind cắt qua lượt CLI đã thấy thì CLI đó mất link.
- Lệnh gọi công cụ lưu một dòng tóm tắt ("sửa src/x.ts +48 −2"), không lưu toàn bộ output; che bí mật trước khi ghi.

### 3. Chuyển giao ngữ cảnh (delta)

- Mỗi lượt gửi cho một CLI: các bản ghi **sau câu trả lời cuối của chính CLI đó**, nguyên văn, có giới hạn (~8k token), ghi tác giả từng đoạn và **đánh dấu là dữ liệu, không phải lệnh của user**. Phần cũ không gửi thì kèm đường dẫn `chat.jsonl` để AI tự đọc khi cần.
- Không tóm tắt cuốn chiếu, không bộ chuyển định dạng.

### 4. Giao việc

- Lõi cung cấp công cụ MCP `delegate` cho mọi CLI. Tham số bắt buộc: mục tiêu, phạm vi được đụng (đường dẫn), cách biết là xong, quyền (`read` | `edit` | `shell`), CLI hoặc vai trò.
- Mô hình **cha → con** (RPC tree), **một tầng**: con không gọi `delegate`.
- Con **chỉ đọc** (review, tìm hiểu, kế hoạch test) chạy song song, tối đa 3. Con **được sửa** chạy từng con một trong thư mục chat; song song chỉ khi việc độc lập, mỗi con một worktree.
- Cha chờ con theo mặc định; kết quả trả về như kết quả công cụ. Con cần hỏi thì trả câu hỏi về cha như một kết quả.
- **Chưa làm hộp thư** (mailbox). Làm khi log cho thấy hỏi qua lại nhiều.

### 5. Mã giao việc và chịu lỗi

- Mỗi lần giao có **dispatch id**; `chat.jsonl` ghi `dispatch` (lúc giao) và `dispatch_end` (lúc xong/huỷ).
- Kết quả đến với id đã hết hiệu lực (đã huỷ, đã giao lại) thì bỏ.
- Lõi khởi động lại: `dispatch` không có `dispatch_end` được ghi là đã chết và báo cho AI cha ở lượt kế. Không cần outbox hay SQLite: lõi là tiến trình duy nhất ghi.

### 6. Quyền

`delegate` là một lệnh gọi công cụ loại `agent`, được duyệt như việc nguy hiểm nhất nó cho con làm:

| Chế độ | `read` | `edit` | `shell` |
| --- | --- | --- | --- |
| Manual | hỏi | hỏi | hỏi |
| Accept edits | tự chạy | tự chạy | hỏi |
| Auto | tự chạy | tự chạy | theo Risk Engine (vàng/đỏ thì hỏi) |
| Bypass permissions | tự chạy | tự chạy | tự chạy (vẫn hiện và ghi audit) |

Luật ở mọi chế độ:
- Con **thừa hưởng** chế độ và phạm vi của cha, không bao giờ cao hơn. Mỗi lệnh của con vẫn qua `decide` của lõi.
- **Chỉ user duyệt.** Không AI nào duyệt thay AI khác; yêu cầu quyền của con đi lên user.
- Giao `edit`/`shell` cho CLI không gửi được yêu cầu duyệt (Decision 1) chỉ khi chế độ đang là Accept edits hoặc Bypass; ở Manual/Auto thì `delegate` trả lỗi kèm lý do, cha chọn CLI khác hoặc chỉ giao `read`.
- AI không đề xuất luật "luôn cho phép"; chỉ user tự tạo. Chặn cứng hiện có (`POLICY_TAMPER`…) giữ nguyên.
- Kết quả của con là dữ liệu chưa tin. Worktree chỉ để đỡ đụng file, không phải lớp an toàn.

### 7. Phản biện chéo

- Người review luôn chạy **phiên mới**. Review khác hãng là lớp thêm, không thay. Không có luật cứng "review luôn là Codex".
- Ghi kết quả từng lần review (chiều review, có bắt được lỗi thật không) để biết chiều nào có ích.

### 8. Quota và vai trò

- CLI báo hết quota: chat chuyển trạng thái "hết lượt", đề xuất giao tiếp cho CLI khác hoặc chờ reset; không tự chuyển khi user chưa cho trong `team.yaml`.
- Sau: `~/.silence/team.yaml` ánh xạ vai trò → CLI·model (plan, code, review, test, dự phòng khi hết quota).

### 9. Tài nguyên chung (sau)

Một nguồn, nhiều bản chiếu: hồ sơ, skill, `mcp.json`, `team.yaml` ở `~/.silence`; `AGENTS.md` là nguồn của project. Lõi tạo/nối file gốc của từng CLI và báo lệch. Không chia sẻ đăng nhập; chat không bao giờ vào `~/.silence`.

### 10. Thứ tự làm

Hai đợt, đợt sau chỉ bắt đầu khi đợt trước dùng được hằng ngày:

1. **Review khác hãng, chỉ đọc.** Claude viết; Codex (hoặc agy) review ở **phiên mới** qua `delegate` quyền `read`. Đủ để đo chiều review nào có ích (Decision 7) mà không có rủi ro hai AI cùng ghi.
2. **Giao việc được sửa file** (`edit`, `shell`), từng con một rồi mới song song theo worktree (Decision 4).

### 11. Giữ / mất khi bỏ kho chat của Claude

Lõi thôi coi kho chat của Claude (`~/.claude/projects/`) là sự thật; `chat.jsonl` thay. Những gì đang đọc kho của Claude:

| Tính năng | Hôm nay | Sau ADR này |
| --- | --- | --- |
| Danh sách, tên chat | `listSessions`, `renameSession` của Agent SDK (`packages/core/src/core.ts`) | Từ `chat.jsonl`; tên chat là bản ghi của lõi |
| Xoá, lưu trữ chat | `deleteSession`, `archiveSession` của Agent SDK | Lõi xoá/đánh dấu thư mục chat; phiên của từng CLI xoá theo nếu CLI cho, không thì để lại |
| Rewind | file checkpoint của Claude (`rewindFiles`) + bản chụp git của lõi cho file đổi ngoài Claude | Chỉ bản chụp git của lõi (`packages/core/src/git/snapshot.ts`), dùng chung mọi CLI; hội thoại rewind = cắt đuôi `chat.jsonl` |
| Đếm context | `getContextUsage` của Claude (`backends/claude/context.ts`) | Giữ trong adapter Claude; CLI khác báo được thì hiện, không thì ước lượng hoặc ẩn |
| Phiên mở từ terminal (`claude --resume`) | hiện trong lịch sử, tiếp tục được | **Mất** đồng bộ hai chiều; nhập một phiên ngoài vào chat của lõi là việc riêng nếu cần |
| Luật quyền đọc từ `~/.claude/settings.json` | áp cho chat Claude | Giữ cho adapter Claude; luật chung của 5ilence ở `~/.silence` (Decision 9) |

## Consequences

- **Tốt:** đúng mục đích mới; ít phụ thuộc định dạng nội bộ của từng CLI; một cổng quyền cho mọi AI.
- **Xấu:** ba adapter phải bảo trì theo CLI của ba hãng; đổi hãng giữa chừng vẫn mất bớt ngữ cảnh; tốn quota hơn khi AI tự giao việc.
- **Việc đổi hướng:** tiêu đề chat, xoá, rewind, đếm context (T-032.x) đang đọc file chat của Claude phải chuyển sang `chat.jsonl`. [Danh mục clone desktop](../adapters/desktop-parity.md) không còn là lộ trình. Ý tưởng T-018 (backend thứ hai) được thay bằng T-103.

## Chưa kiểm (T-102)

- Codex `app-server`: tên request xin duyệt (`item/commandExecution/requestApproval`, `item/fileChange/requestApproval` mới thấy ở PR và SDK bên thứ ba); lệnh chỉ đọc có bỏ qua bước duyệt không; `decline` có chặn thật không; `thread/resume` sau khi khởi động lại; gọi được công cụ MCP của lõi.
- `agy` qua ACP: `session/request_permission` có phủ mọi lệnh sửa/chạy không; chạy ổn trên Windows không có terminal; mở lại phiên.
- Đăng nhập bằng gói thuê bao khi app khác điều khiển CLI, và điều khoản của từng hãng (phần Claude: user tra `/search-claude`).

## Nguồn

- T3 Code: [release v0.1.0](https://newreleases.io/project/github/pingdotgg/t3code/release/v0.1.0), [deep dive](https://flaviocopes.com/t3-code). Orca: [README](https://github.com/stablyai/orca). Conductor: [git worktrees](https://conductor.build/docs/concepts/git-worktrees).
- Codex: [App Server](https://developers.openai.com/codex/app-server), [Subagents](https://developers.openai.com/codex/subagents), [PR #12560](https://github.com/openai/codex/pull/12560).
- [Cognition: Don't build multi-agents](https://cognition.ai/blog/dont-build-multi-agents), [MAST](https://arxiv.org/abs/2503.13657v2), [Cross-model review Claude ↔ Codex](https://arxiv.org/html/2607.21656v1), [When does a second model help?](https://arxiv.org/html/2610.01471v2), [From Approval to Abuse](https://arxiv.org/pdf/2610.22987).
