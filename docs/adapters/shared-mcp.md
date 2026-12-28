---
description: Máy chủ MCP dùng chung (T-379) — kho niêm, client MCP của lõi, che khoá, duyệt danh sách công cụ, RPC `mcp.*`, đưa cho mọi AI bằng vé dùng một lần, màn Settings → Tools, giới hạn.
type: spec
code:
  - packages/core/src/mcp/servers.ts
  - packages/core/src/mcp/store.ts
  - packages/core/src/mcp/client.ts
  - packages/core/src/mcp/validate.ts
  - packages/core/src/mcp/mask.ts
  - packages/core/src/mcp/tools.ts
  - packages/core/src/mcp/chat.ts
  - packages/core/src/backends/shared/pipe.ts
  - packages/core/src/backends/claude/sharedMcp.ts
  - packages/core/src/backends/codex/sharedMcp.ts
  - packages/core/src/backends/agy/sharedMcp.ts
  - packages/core/src/backends/shared/acp/sharedServers.ts
---
# Máy chủ MCP dùng chung

TL;DR: user khai một máy chủ MCP một lần trong Studio; chỉ lõi giữ khoá và nối tới máy chủ, AI không được đưa khoá. Thiết kế chung và lý do: [T-379](../../todo/tasks/archive/T-379-shared-mcp/README.md). **Đã có:** kho, client, RPC (T-379.1), chat Claude, Codex (T-379.3) và agy (T-379.4) gọi được, màn Settings → Tools (T-379.5), AI thêm qua ACP (T-379.6).

## Kho

- Một file `<coreDataDir>/mcp/servers.bin`, niêm **cả danh sách** bằng `Vault` ([accounts.md](../security/accounts.md)) kèm nhãn loại dữ liệu. Sửa file, tráo file niêm của việc khác, khoá khác → `locked`: không nối, không ghi đè. `mcp.reset` (user bấm) đổi tên file cũ thành `….old` rồi bắt đầu lại.
- Lõi đọc một lần. Ghi: file tạm, đẩy xuống đĩa, đọc lại, rồi đổi tên; mỗi lúc một thay đổi.
- Không có khoá của Studio → `no_key`; khoá tới sau thì dùng được ngay.

## Khai một máy chủ

| Loại | Luật |
| --- | --- |
| Địa chỉ | `https`, trừ máy này (`localhost`, `127.0.0.1`, `[::1]`); không có `user:pass@`. Khoá để ở header |
| Lệnh | Chương trình tìm trong `PATH`, không qua shell (`cmd`, `bash`… bị từ chối). `npx`, `uvx` phải có phiên bản chính xác; trình quản lý gói khác (`npm`, `pnpm`, `bunx`, `uv tool`…) bị từ chối; `docker` phải có image theo digest (`@sha256:`). Tham số giống khoá bị từ chối vì chương trình khác đọc được dòng lệnh |
| Tên | 1–32 chữ, số, `-`, `_`; không có `__`, không đầu hay cuối bằng `_`; không bắt đầu bằng `silence`, `claude_ai`: tên nằm trong luật quyền `mcp__<tên>__<công cụ>` |

- Biến và header mặc định là bí mật (`secret`). `mcp.list` không trả giá trị bí mật, và chỉ trả `origin` của địa chỉ vì đường dẫn cũng có thể là khoá.
- Lưu mà bỏ trống giá trị = giữ khoá cũ, nhưng chỉ khi lệnh / địa chỉ không đổi; đổi thì `secrets_needed`. Nếu không, khoá cũ sẽ được gửi tới chỗ mới.

## Duyệt

1. `mcp.save`: chỉ lưu, không chạy gì.
2. `mcp.check { id, revision }` (user bấm): chạy chương trình hoặc nối, trả danh sách công cụ và mã băm. Đây là chạy chương trình **ngoài `decide`**, nên Studio cho xem đúng lệnh trước, và `revision` là bản user đang xem: đã khác thì `stale`, không chạy gì. `mcp.check_cancel { id }` dừng nó; huỷ trước khi chương trình khởi động thì chương trình không chạy.
3. `mcp.approve { id, revision, hash }`: chỉ nhận đúng cái `check` vừa cho xem.

- Đổi lệnh, địa chỉ, tên, tên biến, giá trị không bí mật → mất duyệt. Chỉ đổi khoá thì không, nếu tên biến cho biết đó là khoá (`NODE_OPTIONS` đánh dấu bí mật vẫn mất duyệt). Duyệt danh sách công cụ mới → số bản tăng, lời gọi đã cho phép trước đó không chạy.
- Mỗi lần nối, và khi máy chủ báo công cụ đã đổi (`list_changed`, xem lại trên cùng kết nối; máy chủ HTTP không báo được thì lõi tự hỏi lại sau mỗi 10 phút), lõi so lại mã băm (tên, mô tả, schema của mọi công cụ): khác → tắt máy chủ (`changed`), user xem lại. Mô tả công cụ là chữ của người lạ mà AI đọc như chỉ dẫn.
- Tên công cụ ngoài `[A-Za-z0-9_-]{1,64}` bị bỏ qua (`skipped`): `*` trong luật quyền nghĩa là cả máy chủ.

## Client (`client.ts`)

- Tự viết, không dùng SDK: mọi byte đi vào được đếm và che ở một chỗ. Chỉ công cụ; máy chủ hỏi gì khác ngoài `ping` thì bị từ chối.
- **HTTP:** không theo chuyển hướng nào (header mang khoá). **Lệnh:** chạy trong `<coreDataDir>/mcp/run/<id>`, không phải repo (`npx` ưu tiên `node_modules` của repo); chỉ nhận biến hệ thống và biến của nó. Dừng = tắt cả cây tiến trình.
- Trần 8 MB mỗi câu trả lời; hạn nối 120 s, liệt kê 30 s, gọi 300 s. Lời gọi không bao giờ được thử lại: lần đầu có thể đã làm xong.
- **Che khoá** (`mask.ts`): kết quả, lỗi, mô tả công cụ, cuối stderr; khoá từ 8 ký tự, dạng thường, URL, JSON, base64, hex. Là lưới, không phải tường.
- `McpError.message` là chữ của lõi, ghi log được; `detail` là chữ của máy chủ (đã che), chỉ cho user hoặc AI, không vào log hay audit.

## Trong chat (T-379.3)

AI tới máy chủ bằng đường riêng của nó, và đường đó tự nó không chạy được gì: lõi chỉ chạy lời gọi có **vé** (`mcp/chat.ts::ChatMcp`).

1. AI hỏi như mọi công cụ. Adapter gắn `ToolCall.mcp.shared` = mã máy chủ, chỉ khi biết chắc lời gọi tới máy chủ đó; tên không đủ để biết.
2. `SessionManager.decide` cho phép → để lại vé `{máy chủ, số bản, công cụ, tham số}`. Số bản đọc trước khi hiện thẻ: user sửa máy chủ trong lúc thẻ chờ thì cái "cho phép" đó không tính.
3. Lời gọi tới bằng đường của AI: khớp vé thì taint chat, ghi audit `mcp_call` (mã máy chủ, công cụ, số bản, không tham số), rồi chạy **tham số trong vé**. Không khớp → trả lỗi cho AI, máy chủ không nhận gì.

- **Vé:** dùng một lần, hạn 10 phút, so tham số bằng `canonical`. Không gắn mã lời gọi: Codex không nói mã lúc hỏi. Từ chối một lời gọi thì huỷ mọi vé giống hệt.
- **Mất vé:** lời gọi kết thúc, Dừng, rewind, đóng hay mở lại AI. Dừng và đóng còn huỷ lời gọi đang chạy; máy chủ có thể đã làm xong, và câu trả cho AI nói vậy. "Cho phép" tới sau khi Dừng không để vé.
- **Quyền:** [permissions.md](../security/permissions.md) → Máy chủ MCP dùng chung.
- **Ai không có:** chat không người trông, AI phụ do lõi mở, việc vắng mặt. Ask và Plan vẫn thấy công cụ, `decide` từ chối.
- **Kho không mở được, pipe không mở được** → chat mở như thường, không có máy chủ dùng chung.
- Adapter chỉ nhận hai hàm (`SharedMcp`: `servers`, `call`), không nhận đối tượng giữ kho: `StartOptions` có thể bị ghi ra nhật ký.
- Resource trong câu trả lời: AI nhận chữ của nó, hoặc một dòng nói lõi không mở được.

| | Claude (`claude/sharedMcp.ts`) | Codex (`codex/sharedMcp.ts`) |
| --- | --- | --- |
| Đường đi | Máy chủ trong tiến trình lõi (`type: "sdk"`), tự viết để giữ nguyên JSON Schema | Cầu `bridge/agy-mcp-bridge.mjs`, một tiến trình mỗi máy chủ, nối về lõi qua named pipe; mỗi máy chủ một token |
| Tên với AI | Tên thật | `<tên>-5i<12 chữ hex>`, riêng từng chat: Codex trộn khai báo trùng tên với `config.toml` của user. Thẻ, luật, nhật ký, lịch sử ghi tên thật. 4 chữ cuối kiểm phần trước, nên máy chủ của user có tên trông giống vậy vẫn giữ tên trong lịch sử (`withoutAlias`) |
| Trùng tên với máy chủ của user hay repo | Claude nạp cả hai; lời gọi tới cái không phải của lõi bị từ chối kèm lý do | Không đụng nhau |
| Danh sách đổi khi chat đang mở | Trước tin kế: `setMcpServers`; cùng tên mà đổi công cụ thì `tools/list_changed`. Không mở lại, việc chạy nền còn nguyên | Mở lại hội thoại trước tin kế (`outdated`), nhưng chờ khi còn lệnh chạy nền |

**agy** (`agy/sharedMcp.ts`, T-379.4; đo trên 1.6.4 thật):

- **Đường đi:** cầu như Codex, trên cùng pipe với công cụ lõi, mỗi máy chủ một token. Đọc mô tả công cụ không hỏi ([permissions.md](../security/permissions.md) → File riêng của agy).
- **Tên:** `<8 ký tự đầu>-5i<8 hex>`, **ngẫu nhiên mỗi lần mở hay nạp lại**. Máy chủ do repo khai mà trùng tên và có sẵn lúc mở phiên thì agy gọi máy chủ của repo; tên ngẫu nhiên thì repo không biết trước. Thêm vào repo khi phiên đang mở thì agy không nạp. Thẻ, luật, nhật ký ghi tên thật; mô tả công cụ mở đầu bằng `[MCP server <tên thật>]` để AI phân biệt.
- **Công cụ tên dài hơn 38 ký tự** mang tên ngắn có mã băm: agy lặng lẽ bỏ công cụ khi `mcp_<máy chủ>_<công cụ>` quá 64 ký tự.
- **`toolSummary`:** agy thêm vào tham số lúc hỏi, bỏ đi lúc gọi. Lõi bỏ ở cả hai lúc, trừ khi công cụ khai nó; nếu không, vé không khớp.
- **Từ chối** trả `reject_once` thật (công cụ lõi thì trả "cho" rồi từ chối trong cầu): agy kết thúc prompt, lý do đi ở prompt kế.
- **Quá 150 giây:** AI nhận mã rồi gọi `core_wait` của máy chủ lõi (agy tự huỷ sau 3 phút).
- **Danh sách đổi:** trước tin kế, `session/load` ngay trong tiến trình đang chạy (~0,2 giây) với tên mới; lệnh nền của agy còn nguyên. Phải đổi tên vì agy giữ danh sách công cụ cũ của tên đã biết. agy từ chối nạp thì tin vẫn đi, tin sau mở tiến trình mới; quá 20 giây thì báo lỗi để user gửi lại.

**AI thêm qua ACP** (`acp/index.ts`, T-379.6): cầu và tên ngẫu nhiên như agy (phần chung: `shared/acp/sharedServers.ts`), nhưng lõi hỏi `decide` **lúc lời gọi tới**, vì có AI gọi mà không xin phép; vé do `decide` để lại được dùng ngay sau đó. Danh sách đổi thì tin kế mở lại AI. Chi tiết: [acp.md](acp.md) → Công cụ của lõi.

## "Always allow"

`McpServerView.allowed` liệt kê từng quyền: công cụ và thư mục dự án. `mcp.revoke { id, dir, tool }` thu một quyền, `mcp.revoke { id }` thu hết của máy chủ; chỉ gửi một trong hai trường `dir`, `tool` thì bị từ chối. Có hiệu lực từ lời gọi kế ở mọi chat đang mở. Số bản không đổi: máy chủ vẫn là máy chủ đó.

## Màn Settings → Tools (T-379.5)

Cách dùng và từng trạng thái: [layout.md](../frontend/layout.md) → Settings → Tools. Về khoá:

- Ô giá trị là ô của trang, React không giữ giá trị. Studio đọc một lần lúc bấm Save; lưu xong hay rời màn thì ô mất. Không vào `localStorage`, log, sự kiện.
- Ô bí mật che chữ, không chép ra được. Đã lưu thì chỉ thấy "Saved"; địa chỉ chỉ thấy `origin`.
- Lỗi của `mcp.*` tới trang kèm `code` và `detail` (`window.silence.rpcResult`, chỉ nhận `mcp.*`); các lệnh khác vẫn chỉ có câu lỗi.

## RPC

`mcp.list`, `mcp.save`, `mcp.check`, `mcp.check_cancel`, `mcp.approve`, `mcp.tools` (công cụ đã duyệt, không chạy gì), `mcp.set_enabled`, `mcp.revoke`, `mcp.remove`, `mcp.reset`; kiểu ở `packages/protocol` → Shared MCP servers. Chỉ client cục bộ, điện thoại bị từ chối ở cả danh sách cho phép lẫn từng lệnh. Audit (`mcp_add`, `mcp_change`, `mcp_approve`, `mcp_changed`, `mcp_grant`, `mcp_revoke`…) có mã máy chủ, loại, số bản, và công cụ cùng thư mục khi cho hay thu quyền; không có tên, vì user có thể dán nhầm khoá vào đó.

## Giới hạn

- Không chống được chương trình độc chạy dưới cùng user Windows: nó mở được kho, và đọc được biến môi trường của máy chủ chạy bằng lệnh.
- Chép lại bản niêm **cũ** lúc 5ilence đang tắt thì vẫn mở được (máy chủ đã xoá sống lại).
- Ghim phiên bản không ghim các gói mà gói đó kéo theo.
- Chương trình gốc tự thoát trước chương trình con của nó thì lõi không tìm ra con để tắt. `taskkill` hỏng thì lõi thôi chờ sau 2 giây, không báo.
- Lõi chết đột ngột: máy chủ chạy bằng lệnh chỉ tự thoát khi thấy stdin đóng.
- Lệnh shell của AI đọc được token của cầu (cùng user Windows): nó chỉ cướp được đúng lời gọi user vừa cho phép, chat vẫn bị taint và có audit.
- Hai lời gọi giống hệt cùng lúc, một bị từ chối: cái kia có thể bị từ chối theo.
- Codex: mỗi máy chủ là một tiến trình cầu (~46 MB, đo bằng Node) cho mỗi chat, và thêm một cho mỗi AI con.
- Codex: máy chủ riêng của user trùng tên vẫn chạy, và thẻ của nó trông giống thẻ của máy chủ dùng chung.
- agy: token của cầu nằm trong lịch sử hội thoại của nó (`conversations/*.db`), chết cùng pipe. Khoá của máy chủ không có ở đó.
- agy: sau khi nạp lại, nó có thể gọi tên cũ còn trong hội thoại, bị báo lỗi rồi xem lại danh sách. Lịch sử đọc lại từ agy (lõi chết giữa lượt) hiện tên riêng.
- Thẻ MCP không cho phép được từ điện thoại, chỉ từ chối.

## Kiểm thật

`SILENCE_LIVE_MCP=1 pnpm exec vitest run sharedMcp.live` (trong `packages/core`, ~1 phút, không tốn hạn mức; thêm `-t agy` để chỉ chạy một AI): Claude Code, Codex và agy thật, API giả trên máy này. Chạy sau mỗi lần nâng phiên bản. Đo 2026-12-28 với Agent SDK 0.3.358, Codex 0.178.0, agy 1.6.4. API giả của agy phải trả các cờ `enable-customization-kind-*` ở `listExperiments`: thiếu chúng thì agy không có công cụ MCP, hook hay agent hạn chế.
