---
description: 5ilence điều phối nhiều AI coding qua CLI (Claude, Codex, agy), AI tự giao việc; lưu chat do lõi giữ, giao việc, quyền do user chọn, phản biện chéo, thứ tự làm.
type: adr
status: draft
code:
  - packages/core/src/backends/types.ts
  - packages/core/src/backends/codex/index.ts
  - packages/core/src/backends/agy/index.ts
---
# ADR 0007 — 5ilence điều phối nhiều AI coding qua CLI

**Status:** Accepted 2026-12-04 (sau kết quả T-102) · **Date:** 2026-12-03 · **Sửa:** 2026-12-03 (T-104: thứ tự làm, quyền do user chọn, bảng giữ/mất, đường dẫn đa nền tảng); 2026-12-04 (T-102: kết quả kiểm Codex/agy, review không chốt chiều, cổng kiểm của `delegate`); 2026-12-04 (T-103.1: lõi cưỡng chế một bên ghi, tối đa 2 vòng review, ai kích hoạt review); 2026-12-04 (T-103.3: adapter agy, kiểm `strict`); 2026-12-06 (T-103.6: master viết code, hoãn đợt 2) · **Việc:** T-102 (kiểm Codex/agy), T-103 (làm)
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
| CLI thiếu hoặc kém một chức năng (chốt 2026-12-04) | Lõi tự bù để mọi AI trong 5ilence có cùng chức năng và chất lượng; "CLI không có" không phải giới hạn. Thiết kế: xét từng CLI qua đường 5ilence điều khiển (không phải giao diện riêng của CLI), lõi làm bản chung, chỉ dùng phần riêng của CLI khi nó khớp vào bản chung (vd rewind: lõi trả code cho mọi CLI, hội thoại cắt bằng lệnh của từng CLI) |

## Decision

### 1. Vai trò và adapter

- **Danh sách AI mở, không AI nào là chính** (user chốt 2026-12-27, T-367): lõi giữ danh sách, mỗi AI tự khai tên và tính năng, và lõi quyết định theo tính năng, không theo tên. Tính năng không khai thì coi như không có. AI mặc định của chat mới là AI user chọn, không thì AI đầu tiên đã cài.
- Mỗi CLI một adapter theo interface hiện có (`packages/core/src/backends/types.ts`): Claude qua Agent SDK (đã có), Codex qua `codex app-server` (JSON-RPC qua stdio), `agy` qua ACP.
- **Quyền do user chọn, user chịu trách nhiệm** (user chốt 2026-12-03). Không loại CLI nào; mỗi chế độ của 5ilence (Manual, Accept edits, Auto, Bypass; work mode chỉ đọc Ask/Plan) ánh xạ sang chế độ tương đương của CLI đó.
  - CLI **gửi được yêu cầu duyệt sang lõi** (lõi trả `deny` thật cho từng lệnh sửa file và chạy lệnh; Claude qua Agent SDK đã đạt, Codex và agy chờ T-102): dùng đủ mọi chế độ, chặn cứng có hiệu lực.
  - CLI **không gửi được**: Manual và Auto mờ trong menu của CLI đó, kèm lý do ("CLI này không gửi yêu cầu duyệt sang 5ilence"), vì hai chế độ này cần hỏi từng lệnh. Work mode chỉ đọc (sandbox chỉ đọc của CLI), Accept edits và Bypass vẫn chọn được.
  - **Cảnh báo trước chế độ rủi ro cao**, như Bypass hôm nay ([permissions.md](../security/permissions.md)): người dùng xác nhận rồi mới chạy. Với CLI không gửi được yêu cầu duyệt, cảnh báo nói rõ **chặn cứng không áp được** (`FS_DELETE_SYSTEM`, `DISK_DESTROY`, `POLICY_TAMPER`, `SECRET_EXFIL`) vì lõi chỉ thấy lệnh sau khi đã chạy. Mọi bước vẫn hiện trong chat và ghi audit.

### 2. Lưu chat

- Mỗi chat một thư mục do lõi giữ: `<thư mục dữ liệu lõi>/chats/<chat-id>/`. Thư mục dữ liệu lõi theo `coreDataDir()` (`packages/core/src/sessions/personal.ts`): Windows `%LOCALAPPDATA%\silence\core`, macOS/Linux `~/.local/share/silence/core`, ghi đè bằng biến `SILENCE_CORE_DATA`. `chat.jsonl` là **nguồn đúng duy nhất**, định dạng trung lập, **lõi là bên ghi duy nhất**, chỉ nối thêm (rewind = cắt đuôi). Bản ghi: [protocol.md → Lưu chat](../adapters/protocol.md#lưu-chat-adr-0007-decision-2-t-1034).
- File chat riêng của từng CLI chỉ là bản nháp/cache, không đọc như sự thật.
- **Thư mục chat là "gốc thứ hai" của chat, AI chỉ đọc** (T-226): AI của chat đó (kể cả AI con, reviewer) đọc `chat.jsonl` không bị hỏi quyền; ghi, sửa, xoá, chuyển vào thư mục chat nào cũng bị chặn cứng (`POLICY_TAMPER`; Bypass vẫn cho); thư mục của chat khác vẫn như ngoài workspace (hỏi). Chi tiết và giới hạn: [permissions.md → Thư mục chat](../security/permissions.md).
- Mỗi CLI gắn với chat bằng một bản ghi `{"type":"link","cli":"codex","session":"…"}`. Mở lại phiên cũ của CLI khi được; không thì phiên mới + chuyển giao (mục 3). Rewind cắt qua lượt CLI đã thấy thì CLI đó mất link.
- Lệnh gọi công cụ lưu một dòng tóm tắt ("sửa src/x.ts +48 −2"), không lưu toàn bộ output; che bí mật trước khi ghi.

### 3. Chuyển giao ngữ cảnh (delta)

- Mỗi lượt gửi cho một CLI: các bản ghi **sau câu trả lời cuối của chính CLI đó**, nguyên văn, có giới hạn (~8k token), ghi tác giả từng đoạn và **đánh dấu là dữ liệu, không phải lệnh của user**. Phần cũ không gửi thì kèm đường dẫn `chat.jsonl` để AI tự đọc khi cần: Claude, Codex và agy đều đọc được file đó khi lõi cho phép (kiểm thật, T-226), và lõi cho phép không hỏi (Decision 2).
- Không tóm tắt cuốn chiếu, không bộ chuyển định dạng.

### 4. Giao việc

- Lõi cung cấp công cụ `delegate` cho mọi CLI: MCP do lõi chạy, hoặc công cụ khai thẳng khi CLI cho (Codex `dynamicTools`, xem **Đã kiểm**). Tham số bắt buộc: mục tiêu, phạm vi được đụng (đường dẫn), cách biết là xong, quyền (`read` | `edit` | `shell`), CLI hoặc vai trò.
- **Cổng kiểm:** "cách biết là xong" phải là **lệnh chạy được** (vd `npm test`). Con báo xong thì lõi tự chạy lại lệnh đó; hỏng thì trả về con, tối đa 2 lần thử lại, rồi báo user phần chưa kiểm được. Lý do: MAST xếp "không kiểm / kiểm sai / dừng sớm" là một trong ba nhóm lỗi chính.
- Mô hình **cha → con** (RPC tree), **một tầng**: con không gọi `delegate`.
- **AI master viết code** (user chốt 2026-12-06): AI chính của chat (master) tự thiết kế, viết code, chạy kiểm và lọc góp ý; AI khác chỉ góp ý, đánh giá, review chéo. Muốn một AI khác viết một phần thì user chọn AI đó cho lượt (T-103.5): vẫn một bên ghi, người viết có đủ ngữ cảnh qua delta (Decision 3). Lý do: giao việc viết làm mất ngữ cảnh đã chốt trong chat, master vẫn phải đọc lại diff, và lý do quota đã có cách khác (T-103.7 đổi AI khi hết quota, T-132 chọn model theo chat).
- Con **chỉ đọc** (review, tìm hiểu, kế hoạch test) chạy song song, tối đa 3. Việc **đọc** thì AI của chat được tự giao khi user bật công tắc cho AI của vai tìm hiểu (T-414, user duyệt 2026-12-31; mặc định tắt): chỉ có lợi khi AI đó có hạn mức riêng hoặc model rẻ hơn, vì mỗi CLI đã có AI phụ cùng hãng của nó. Đo thử 2 câu hỏi rộng: ngữ cảnh AI chính giảm 36% và 54%, chậm hơn. Con **được sửa** (đợt 2, Decision 10) đã **hoãn**; thiết kế giữ ở T-103.6 (lưu trữ): từng con một trong thư mục chat, song song chỉ khi việc độc lập, mỗi con một worktree.
- Cha chờ con theo mặc định; kết quả trả về như kết quả công cụ. Con cần hỏi thì trả câu hỏi về cha như một kết quả.
- **Chưa làm hộp thư** (mailbox). Làm khi log cho thấy hỏi qua lại nhiều.
- **Một bên ghi do lõi cưỡng chế** (sửa 2026-12-04): không trông AI tự giác. Con chạy `mode: "ask"` nên không sửa được file, và lõi từ chối `delegate` quyền `edit`/`shell` (test: `packages/core/src/delegate/delegate.test.ts`); khi mở lại đợt 2 thì lõi khoá ghi theo chat (thiết kế ở T-103.6). Lý do: Cognition (2025, 2026) thấy nhiều agent cùng ghi thì quyết định ngầm mâu thuẫn; Google Research (2025–2026) thấy đa agent kém hơn một agent ở việc tuần tự và ở SWE-bench, Terminal-Bench.
- Hiện thực đợt 1 (T-103.1, T-103.2, T-103.3): đích là AI bất kỳ trong danh sách (T-367.2): `claude`, `codex` ([codex-app-server.md](../adapters/codex-app-server.md)) hoặc `agy` ([agy-acp.md](../adapters/agy-acp.md)); `delegate` là **công cụ của lõi** (`StartOptions.coreTools`, [protocol.md](../adapters/protocol.md) → Công cụ của lõi); Claude thấy nó qua MCP trong tiến trình `silence`.

### 5. Mã giao việc và chịu lỗi

- Mỗi lần giao có **dispatch id**; `chat.jsonl` ghi `dispatch` (lúc giao) và `dispatch_end` (lúc xong/huỷ).
- Kết quả đến với id đã hết hiệu lực (đã huỷ, đã giao lại) thì bỏ.
- Lõi khởi động lại: `dispatch` không có `dispatch_end` được ghi là đã chết và báo cho AI cha ở lượt kế (T-122; cách báo: [protocol.md → Đổi AI giữa chat](../adapters/protocol.md#đổi-ai-giữa-chat-adr-0007-decision-3-t-1035)). Không cần outbox hay SQLite: lõi là tiến trình duy nhất ghi.

### 6. Quyền

`delegate` là một lệnh gọi công cụ loại `agent`, được duyệt như việc nguy hiểm nhất nó cho con làm. Hiện chỉ cột `read` có hiệu lực; cột `edit`, `shell` dành cho đợt 2 (hoãn, Decision 10):

| Chế độ | `read` | `edit` | `shell` |
| --- | --- | --- | --- |
| Manual | hỏi | hỏi | hỏi |
| Accept edits | tự chạy | tự chạy | hỏi |
| Auto | tự chạy | tự chạy | theo Risk Engine (vàng/đỏ thì hỏi) |
| Bypass permissions | tự chạy | tự chạy | tự chạy (vẫn hiện và ghi audit) |

Luật ở mọi chế độ:
- Con **thừa hưởng** chế độ và phạm vi của cha, không bao giờ cao hơn. Mỗi lệnh của con vẫn qua `decide` của lõi.
- **Chỉ user duyệt.** Không AI nào duyệt thay AI khác. Con cần quyền vượt phạm vi thì bị từ chối và lõi báo về AI của chat, không hiện thẻ cho user; AI của chat bỏ qua, tìm cách khác, hoặc tự gọi và tự xin user (T-416, user chốt 2026-12-31; trước đó yêu cầu của con đi lên user). Để AI của chat duyệt thay thì nó chỉ cần nhờ con làm điều chính nó phải hỏi.
- Giao `edit`/`shell` cho CLI không gửi được yêu cầu duyệt (Decision 1) chỉ khi chế độ đang là Accept edits hoặc Bypass; ở Manual/Auto thì `delegate` trả lỗi kèm lý do, cha chọn CLI khác hoặc chỉ giao `read`.
- AI không đề xuất luật "luôn cho phép"; chỉ user tự tạo. Chặn cứng hiện có (`POLICY_TAMPER`…) giữ nguyên.
- Kết quả của con là dữ liệu chưa tin. Worktree chỉ để đỡ đụng file, không phải lớp an toàn.

### 7. Phản biện chéo

- Người review luôn chạy **phiên mới**, ngữ cảnh sạch: chỉ diff + mục tiêu việc, không thấy lập luận của người viết. Review khi user nhờ: mặc định cùng AI với chat, không phải luôn là Claude (T-367.2), và cùng model. **Review tự động: mỗi chat tự chọn AI review (T-133, user chốt 2026-12-07; thay cặp ghép khác hãng cố định của T-103.8):** 0–3 AI, mỗi AI kèm một model cụ thể (không có "mặc định"), mức suy nghĩ tuỳ chọn; chat mới lấy danh sách trong Settings, mặc định **trống = không review** (gộp T-134). Chọn một AI làm reviewer là đồng ý gửi code của lượt cho hãng đó (không hỏi thêm). Nhiều reviewer chạy song song, độc lập; AI lỗi / hết giờ / hết quota chỉ hỏng phần của nó, không có AI khác đứng thay. Khác hãng vẫn là gợi ý (điểm mù khác nhau), không bắt buộc; số liệu theo chiều (`review.stats`) cho biết chiều nào có ích.
- **Review tự động (T-103.8):** chạy sau khi kiểm `verify.yaml` của lượt đã xanh; chỉ diff của lượt (từ bản chụp đầu lượt) + câu user nhờ; cài đặt Khi sửa nhiều (≥ 3 file hoặc ≥ 100 dòng, không đếm file lock/build) / Mỗi lượt sửa, mặc định Khi sửa nhiều (tắt = chat không có reviewer, T-133); không git, chỉ docs, có file bí mật (`isSecret`) thì không gửi. Mỗi `bug` phải kèm test chứng minh: người viết thêm test nguyên văn, đỏ thì sửa và giữ test, xanh thì bỏ phát hiện; lõi so test giữ lại với test gốc và gắn cờ khi khác. `risk` (không test được) không tự sửa, tối đa 2 mục lên thẻ là "chưa kiểm". Góp ý của mọi reviewer gộp một danh sách (tối đa 5 mỗi AI, 10 tất cả, bug trước), mỗi mục ghi AI · model; người viết xử lý một vòng, hai mục cùng một vấn đề thì xử lý một lần. Sau đó kiểm lại, không review lần hai. Giới hạn: 1 lần review mỗi lượt (tối đa 3 reviewer), 20 lần chạy reviewer/ngày (AI bị bỏ qua không tính), 5 phút, AI đang hết quota (theo báo cáo quota cuối; không có giờ mở lại thì 1 giờ) bị bỏ qua. Ghi từng phát hiện, quyết định của người viết, đánh dấu đúng/sai của user. Đã cân nhắc và bỏ: lặp review tới khi các AI thống nhất (bỏ phiếu giải thích phần lớn lợi ích của tranh luận, tranh luận làm mất bất đồng: Choi et al., NeurIPS 2025); AI thứ ba kiểm reviewer (test làm trọng tài thay).
- Kết quả review chỉ là **gợi ý**: người viết lọc (quyết định áp dụng gì), test là trọng tài cuối. Người review không sửa file.
- **Tối đa 2 vòng review** cho một lượt của user (lõi từ chối lần thứ 3), để người viết và người review không sửa qua sửa lại mãi (Cognition: cần khâu lọc góp ý theo ý user để tránh lặp và nới phạm vi).
- **Ai kích hoạt** (user chốt 2026-12-04): review chạy khi user nhờ (T-103.1); review tự động ở **mốc do lõi quyết** (vd lượt sửa nhiều file, có cài đặt và giới hạn quota) là T-103.8. Không để AI viết tự quyết khi nào cần review (tự giao ở T-414 chỉ cho việc đọc, lõi từ chối `review`): đó là tự chấm bài mình (Huang et al., ICLR 2024). Công cụ cùng loại (Codex, Copilot, Cursor Bugbot, Devin Review, CodeRabbit) đều review tự động theo sự kiện + gọi tay + giới hạn chi phí.
- Ghi kết quả từng lần review: chiều review, lỗi thật bắt được, và lần gợi ý biến code đúng thành sai. Không làm benchmark riêng; đo khi dùng thật.
- Bằng chứng (đọc 2026-12-04): Claude review Codex 71,6% → 89,7%, Codex review Claude 91,4% → 82,8% (11,2% đổi đúng thành sai), khác biệt giữa hai chiều chưa có ý nghĩa thống kê sau hiệu chỉnh; review khác hãng mạnh 32,3% so với cùng model phiên mới 28,6% (không có ý nghĩa), một lần cùng model + một lần khác hãng 56,7% so với hai lần cùng model 42,7%; Cognition: ghi một luồng, reviewer ngữ cảnh sạch, người viết lọc gợi ý.

### 8. Quota và vai trò

- CLI báo hết quota: chat chuyển trạng thái "hết lượt", đề xuất giao tiếp cho CLI khác hoặc chờ reset; không tự chuyển AI (dự phòng: T-419). Hạn mức mở lại thì chat tự làm tiếp bằng chính AI đó, user tắt được (T-415.1, user chọn 2026-12-31).
- **Bảng phân vai** (T-413, 2026-12-31): Settings → AI roles, bốn vai. AI viết code và AI review tự động là mặc định của chat mới, ở prefs của Studio; AI review và AI tìm hiểu khi user nhờ (`review`, `research`) ở `<coreDataDir>/roles.json`, mỗi vai một AI kèm model và effort tuỳ chọn. `delegate` nhận vai; AI mà user gọi tên thắng vai. Đặt một vai = đồng ý gửi phần code liên quan cho hãng đó.
  - Không dùng `~/.silence/team.yaml` như dự định cũ: AI sửa được file đó thì đổi được nơi nhận code; dữ liệu của lõi thì đã chặn AI ghi, và lượt mở từ điện thoại cũng đọc được.
  - Dự phòng khi hết quota: T-419.

### 9. Tài nguyên chung (sau)

Một nguồn, nhiều bản chiếu: hồ sơ, skill ở `~/.silence`; `AGENTS.md` là nguồn của project. Lõi tạo/nối file gốc của từng CLI và báo lệch. Không chia sẻ đăng nhập; chat không bao giờ vào `~/.silence`.

**MCP thì không chiếu file (T-379, user duyệt 2026-12-27).** Bỏ `mcp.json` ở `~/.silence`: chiếu ra file của từng CLI là đưa khoá cho mọi AI và mọi chương trình đọc được file đó, và lời gọi không qua lõi. Thay vào đó user khai một lần ở Settings → Tools; danh sách niêm trong thư mục dữ liệu của lõi, chỉ lõi giữ khoá và nối máy chủ, AI gọi qua lõi và qua cổng quyền ([shared-mcp.md](../adapters/shared-mcp.md)). MCP user tự khai trong cấu hình riêng của từng CLI vẫn chạy như trước.

### 10. Thứ tự làm

Hai đợt, đợt sau chỉ bắt đầu khi đợt trước dùng được hằng ngày:

1. **Review ở phiên mới, chỉ đọc.** Một AI viết; AI khác (cùng model mặc định, khác hãng là lớp thêm) review qua `delegate` quyền `read`, theo Decision 7. Đủ để đo chiều review nào có ích mà không có rủi ro hai AI cùng ghi.
2. **Giao việc được sửa file** (`edit`, `shell`), từng con một rồi mới song song theo worktree (Decision 4). **Hoãn** (user chốt 2026-12-06: master viết code, Decision 4). Mở lại khi gặp ít nhất một điều: quota của master hết thường xuyên dù đã đổi model/AI theo lượt; cần nhiều việc sửa chạy song song, mỗi việc một worktree; việc dài tới mức ngữ cảnh master đầy trước khi xong. Thiết kế sẵn: T-103.6 (lưu trữ); ứng viên đầu khi mở lại: Codex viết, Claude review.

Giữ nguyên ở mọi đợt: một bên ghi tại một thời điểm, giao việc một tầng, chỉ user duyệt, quyền theo từng lần giao, worktree không phải lớp an toàn, không mặc định bỏ qua quyền. Khác Orca (mặc định bỏ qua quyền mọi CLI, điều khiển qua terminal giả, không có quyền theo lần giao): đó là chỗ cổng quyền từng lệnh của 5ilence lấp vào.

### 11. Giữ / mất khi bỏ kho chat của Claude

Lõi thôi coi kho chat của Claude (`~/.claude/projects/`) là sự thật; `chat.jsonl` thay. Những gì đang đọc kho của Claude:

| Tính năng | Hôm nay | Sau ADR này |
| --- | --- | --- |
| Danh sách, tên chat | `listSessions`, `renameSession` của Agent SDK (`packages/core/src/core.ts`) | Từ `chat.jsonl`; tên chat là bản ghi của lõi |
| Xoá, lưu trữ chat | `deleteSession`, `archiveSession` của Agent SDK | Lõi xoá/đánh dấu thư mục chat; phiên của từng CLI xoá theo nếu CLI cho, không thì để lại |
| Rewind | file checkpoint của Claude (`rewindFiles`) + bản chụp git của lõi cho file đổi ngoài Claude | Sổ thay đổi theo lượt của lõi dựa trên bản chụp git (`packages/core/src/git/snapshot.ts`), dùng chung mọi CLI, chỉ trả file các lượt bị bỏ đã đổi, không ghi đè sửa tay khi chưa hỏi; hội thoại rewind = cắt đuôi `chat.jsonl` + lệnh cắt của từng CLI. Thiết kế: T-103.11 |
| Đếm context | `getContextUsage` của Claude (`backends/claude/context.ts`) | Giữ trong adapter Claude; CLI khác báo được thì hiện, không thì ước lượng hoặc ẩn |
| Phiên mở từ terminal (`claude --resume`) | hiện trong lịch sử, tiếp tục được | **Mất** đồng bộ hai chiều; nhập một phiên ngoài vào chat của lõi là việc riêng nếu cần |
| Luật quyền đọc từ `~/.claude/settings.json` | áp cho chat Claude | Giữ cho adapter Claude; luật chung của 5ilence ở `~/.silence` (Decision 9) |

## Consequences

- **Tốt:** đúng mục đích mới; ít phụ thuộc định dạng nội bộ của từng CLI; một cổng quyền cho mọi AI.
- **Xấu:** ba adapter phải bảo trì theo CLI của ba hãng; đổi hãng giữa chừng vẫn mất bớt ngữ cảnh; tốn quota hơn khi AI tự giao việc.
- **Việc đổi hướng:** tiêu đề chat, xoá, rewind, đếm context (T-032.x) đang đọc file chat của Claude phải chuyển sang `chat.jsonl`. [Danh mục clone desktop](../adapters/desktop-parity.md) không còn là lộ trình. Ý tưởng T-018 (backend thứ hai) được thay bằng T-103.

## Đã kiểm (T-102, 2026-12-04)

Chạy thật trên Windows 10 bằng `scripts/probes/codex-app-server.mjs` và `scripts/probes/agy-acp.mjs` (mỗi kịch bản một repo tạm, lõi giả trả lời yêu cầu duyệt).

**Codex 0.173.0 (`codex app-server`) — qua cổng vào của Decision 1.**
- Tên request xin duyệt đúng như đoán: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`; thêm `item/permissions/requestApproval`, `mcpServer/elicitation/request` (MCP), `item/tool/call` (công cụ do client cung cấp). Schema sinh bằng `codex app-server generate-json-schema`.
- `approvalPolicy: "untrusted"`: lệnh ghi file và sửa file đều hỏi; trả `decline` → mục chuyển `declined`, file không được tạo.
- Lệnh chỉ đọc (`Get-ChildItem`) **vẫn hỏi** trên Windows ở `untrusted`, nên lõi thấy mọi lệnh; Risk Engine tự duyệt lệnh an toàn.
- `on-request` + `workspace-write` trên Windows vẫn hỏi lệnh ghi file (sandbox Windows chưa bật). Trên macOS/Linux chưa kiểm; adapter dùng `untrusted` cho Manual/Auto để không phụ thuộc nền tảng.
- `thread/resume` ở tiến trình mới sau khi tắt tiến trình cũ: nhớ đúng mã đã dặn.
- MCP do lõi cung cấp (qua `config.mcp_servers` của `thread/start`): gọi được. Công cụ có `readOnlyHint` chạy không hỏi; công cụ không chỉ đọc hỏi qua `mcpServer/elicitation/request` (`_meta.codex_approval_kind: "mcp_tool_call"`).
- `dynamicTools` (cần `capabilities.experimentalApi` khi `initialize`): Codex gọi `item/tool/call` về client, nhận kết quả. `delegate` cho Codex làm được bằng cách này, không cần MCP server riêng.
- Đăng nhập ChatGPT (`codex login status`) dùng được khi app khác điều khiển. Notification `account/rateLimits/updated` báo % quota đã dùng (dùng cho Decision 8).

**agy 1.5.23 (`agy acp`) — qua, khi chạy `toolPermission: "strict"` trong thư mục cài đặt riêng.**
- Lệnh shell (kể cả chỉ đọc) và mọi lệnh MCP → `session/request_permission` (lựa chọn `allow_once`, `reject_once`); `reject_once` chặn thật, agy dừng lượt.
- Mặc định (`toolPermission: "request-review"`) **đọc và sửa file trong workspace không hỏi**. Đây là thiết kế được ghi trong tài liệu ("Workspace files: reading and writing … allowed without prompting"), không phải lỗi. Client khai `fs.writeTextFile` cũng không đổi gì: agy không gọi `fs/write_text_file`.
- Luật trong `settings.json` **không có tác dụng** với sửa file trong workspace: cả `permissions.ask: ["write_file(*)"]` lẫn `permissions.deny: ["write_file(*)"]` đều bị bỏ qua (khớp báo lỗi cộng đồng tháng 6/2026, chưa có trả lời của Google).
- **`toolPermission: "strict"` đạt:** đọc file và sửa file đều → `session/request_permission`; `reject_once` → file không được tạo; `allow_once` → file được ghi. Giống Codex `untrusted`: lõi thấy mọi lệnh, Risk Engine tự duyệt lệnh đọc.
- **Không đụng cài đặt của user:** `agy acp --gemini-dir <thư mục của lõi>` đọc `<thư mục>/antigravity-cli/settings.json` riêng; đăng nhập Google vẫn dùng được (đã chạy thật). Hệ quả: lịch sử phiên, MCP, skill của agy cũng nằm ở thư mục đó, không thấy cấu hình agy của user (hợp với Decision 9: lõi chiếu tài nguyên chung).
- `session/load` ở tiến trình mới: nhớ đúng. agent khai `loadSession`, `resume`, `fork`, `list`.
- Chạy ổn khi spawn không cửa sổ (`windowsHide`) trên Windows.
- MCP truyền trong `session/new` (`mcpServers`): gọi được, luôn hỏi (kể cả công cụ `readOnlyHint`).
- Mode ACP: `default`, `accept-edits`, `plan`. Đăng nhập Google sẵn trên máy dùng được.

**Adapter agy (T-103.3):** kiểm `strict` bằng lệnh thử một lần mỗi phiên bản agy + canh lúc chạy; không đạt thì chặn agy ở mọi chế độ (chặt hơn Decision 1, vì con review phải chỉ đọc). Chạy thật thấy thêm: agy coi thư mục khởi động tiến trình là workspace, và dừng lượt ngay khi bị từ chối (adapter gửi lý do ở prompt kế) — [agy-acp.md](../adapters/agy-acp.md).

**Hệ quả cho Decision 1:** cả Codex (`approvalPolicy: "untrusted"`) và agy (`--gemini-dir` riêng + `toolPermission: "strict"`) thuộc nhóm "gửi được yêu cầu duyệt": dùng đủ mọi chế độ, chặn cứng có hiệu lực. Adapter agy **phải** kiểm lúc khởi động là `strict` đang áp (log hoặc một lệnh thử); không áp được thì rơi về nhóm "không gửi được".

## Chưa kiểm

- agy: `strict` có giữ sau khi agy tự cập nhật bản mới; cờ `--gemini-dir` có trong `agy acp --help` nhưng tài liệu web không nhắc.
- Codex: `on-request` trên macOS/Linux; `decline` cho `mcpServer/elicitation/request`.
- Điều khoản dùng gói thuê bao khi app khác điều khiển CLI (phần Claude: user tra `/search-claude`).

## Nguồn

- T3 Code: [release v0.1.0](https://newreleases.io/project/github/pingdotgg/t3code/release/v0.1.0), [deep dive](https://flaviocopes.com/t3-code). Orca: [README](https://github.com/stablyai/orca). Conductor: [git worktrees](https://conductor.build/docs/concepts/git-worktrees).
- agy: [Agent permissions](https://antigravity.google/docs/permissions), [báo lỗi sửa file không hỏi](https://discuss.ai.google.dev/t/agy-cli-edits-without-review-ignoring-require-review-config-option/169250).
- Codex: [App Server](https://developers.openai.com/codex/app-server), [Subagents](https://developers.openai.com/codex/subagents), [PR #12560](https://github.com/openai/codex/pull/12560).
- [Cognition: Don't build multi-agents](https://cognition.ai/blog/dont-build-multi-agents), [Cognition: Multi-Agents: What's Actually Working](https://cognition.ai/blog/multi-agents-working), [Orca issue #12360](https://github.com/stablyai/orca/issues/12360), [MAST](https://arxiv.org/abs/2503.13657v2), [Cross-model review Claude ↔ Codex](https://arxiv.org/html/2607.21656v1), [When does a second model help?](https://arxiv.org/html/2610.01471v2), [From Approval to Abuse](https://arxiv.org/pdf/2610.22987).
- [Google Research: Towards a science of scaling agent systems](https://arxiv.org/abs/2512.08296), [LLMs Cannot Self-Correct Reasoning Yet](https://arxiv.org/abs/2310.01798), [Devin Review](https://docs.devin.ai/work-with-devin/devin-review), [Codex code review](https://developers.openai.com/codex/integrations/github), [Copilot automatic review](https://docs.github.com/en/copilot/how-tos/copilot-on-github/set-up-copilot/configure-automatic-review), [Cursor Bugbot](https://cursor.com/docs/bugbot).
