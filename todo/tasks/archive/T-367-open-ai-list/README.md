---
id: T-367
title: Mở danh sách AI và đầu nối ACP dùng chung
type: feature
status: done
area: [core, protocol, studio, docs]
size: L
model: opus
effort: high
depends: []
created: 2026-12-27
updated: 2026-12-28
---

## Ý bạn

- 👤 **Muốn:** "Claude không phải AI chính của 5ilence, tôi có thể chọn bất kỳ AI nào làm AI master cũng được, nên đừng dựa hay phụ thuộc vào 1 AI bất kỳ."
- 👤 **Muốn:** "sau này ra 1 AI mới, 5ilence cũng có thể linh hoạt dễ dàng sử dụng AI đó nếu nó có cli"; app đang ở bước test nên đổi hướng thoải mái.
- 🤖 **Đề xuất:** danh sách AI mở; một đầu nối ACP chung; hỏi theo tính năng, không theo tên; tự kiểm AI mới có xin phép không; giữ ba đầu nối riêng (Claude, Codex, agy) làm bản nâng cấp.
- 🤖 **Cảnh báo:** AI chạy lệnh mà không xin phép thì luật quyền không chặn được; CLI phải có chế độ cho app khác điều khiển.
- 👤 **Chọn:** "Mở danh sách AI trước", quy trình nhiều bước mỗi bước một AI làm sau.
- 👤 **Chọn:** duyệt thiết kế: AI đọc file không hỏi vẫn được thêm sau cảnh báo; được tải `claude-agent-acp` 0.120.1 và `codex-acp` 2.18.0 vào thư mục tạm để thử (2026-12-27).
- Nguồn: chat hỏi vì sao 5ilence đọc được dữ liệu từ CLI · 2026-12-27

## Mục tiêu

Thêm một AI mới bằng cách nhập lệnh chạy của nó, không sửa code; AI đó chat được, xin phép qua luật quyền của 5ilence và làm AI chính được. Không chỗ nào ngoài đầu nối phải biết tên AI để chạy đúng.

## Phạm vi

**Làm:** danh sách AI do lõi giữ; tính năng AI khai; đầu nối ACP chung; tự kiểm khi thêm và khi AI lên phiên bản; màn hình thêm / bỏ AI; công cụ của lõi (`delegate`, trình duyệt) cho AI mới.

**Không làm (để sau, mỗi thứ một việc khi cần):**
- Tự tải và cài AI. User tự cài CLI; 5ilence chỉ chạy lệnh có sẵn.
- Việc vắng mặt, nhiều tài khoản, hạn mức cho AI mới: cần phần riêng từng AI.
- AI không xin phép khi sửa file hoặc chạy lệnh (ADR 0007 Decision 1 cho chạy ở Accept edits / Bypass kèm cảnh báo): bản đầu không cho thêm.
- Chuyển Claude, Codex, agy sang đầu nối chung. ACP v2.
- Thêm AI từ điện thoại hay từ cấu hình repo. Danh mục AI có sẵn trong app. Trình duyệt của lõi và `session/load` cho AI mới.

## Thiết kế chung

**Hiện trạng (đo 2026-12-27, `a31ff0e3`):** khoảng 130 dòng ở 41 file ngoài `backends/` ghi thẳng tên AI; `Capabilities` có 12 mục nhưng ngoài adapter lõi chỉ đọc 2 (`decide`, `planTool`). `backends/agy/acp.ts` đã tách sẵn phần ACP không riêng agy.

1. **Danh sách AI** (`packages/core/src/ais/`): ba AI có sẵn cộng AI user thêm, lưu ở `<dữ liệu lõi>/ais.json`: `{ id, name, command, args, mode?, check }`. Mã `acp-<tên>` do lõi đặt, không trùng ba mã có sẵn, không dùng lại sau khi bỏ. Chỉ Studio gọi được `ai.add` / `ai.remove` / `ai.check`; điện thoại chỉ `ai.list`.
   - AI ghi vào file này là `POLICY_TAMPER`, nhưng Bypass vẫn cho. Vì vậy mỗi kết quả kiểm có dấu của lõi (nhật ký audit giữ mã băm lệnh + kết quả); không khớp thì coi như chưa kiểm.
2. **Tính năng thay tên.** `Backend.info` thêm `name` và các tính năng mà lõi và Studio đang suy từ tên. `CliId` thành `string`, lõi kiểm với danh sách. `JobCli` giữ ba tên (việc vắng mặt cần cài riêng trong sandbox).
   - Bản ghi cũ thiếu `cli` vẫn là Claude (đúng lịch sử). **AI mặc định của chat mới** là chuyện khác: theo user chọn; chưa chọn thì AI đầu tiên có trên máy.
   - AI đã bỏ: chat cũ vẫn đọc được, gửi tin tiếp thì phải chọn AI khác.
3. **Đầu nối ACP chung** (`backends/acp/`), một lớp cho mọi AI user thêm; không có nhánh theo tên AI.
   - `session/request_permission` → `decide`. Ghép yêu cầu với các `tool_call` / `tool_call_update` trước đó theo `toolCallId` (Codex chỉ gửi nội dung sửa ở đó). File và nội dung sửa lấy từ khối `diff` chuẩn của ACP, đủ mọi file. Chỉ chọn `allow_once`; không có thì từ chối. Không bao giờ `allow_always`. `switch_mode` luôn từ chối. Cho phép tới sau khi lượt đã dừng → `cancelled`.
   - Lý do từ chối: ACP không có chỗ ghi, nên gửi lại bằng một tin như agy (giữ `retry`, `quiet`), khi AI dừng lượt vì bị từ chối (Codex: `cancelled`, phải tách khỏi user bấm Dừng). AI tự đi tiếp (Claude) thì không gửi.
   - Tên cho luật quyền do lõi đặt theo `kind`, không lấy tên AI gửi: AI gọi công cụ là `Bash` hay `mcp__silence__…` không được khớp luật user đã lưu.
   - Nhận dạng theo dữ liệu trước `kind`: `rawInput` có `server` + `tool` là MCP dù `kind` là `execute`; có URL là tải web dù `kind` là `search` (Codex làm vậy). Model và mức suy nghĩ tìm theo `category`, không theo `id`.
   - Thiếu lệnh, thiếu đường dẫn, có `cwd` khác, trường nói khác nhau → mã mới `UNREADABLE_CALL`: tầng hỏi, không có "Always allow", và nằm trong `bypass_ask` (công cụ lạ hiện chạy thẳng ở Bypass). Thẻ hiện nguyên lời gọi.
   - Mode: đặt đúng mode đã kiểm; nghe cả `config_option_update` và `current_mode_update`; AI tự đổi mode → dừng lượt.
   - **Chạy mà không xin phép**, thấy khi lệnh đã xong: sửa / xoá / chuyển / lệnh có tác dụng → dừng lượt, khoá AI tới khi kiểm lại. Lệnh mà luật chấm là chỉ đọc → chỉ ghi chú. `other` / `think` / MCP → hiện trong chat và đánh dấu dữ liệu ngoài, không khoá. Công cụ của lõi không tính (lõi tự xét ở mục 6).
   - Tắt AI là tắt cả cây tiến trình: đóng giữa lệnh thì lệnh con của Claude còn chạy.
4. **Tự kiểm** trong thư mục tạm: nhờ AI đọc, tải web, ghi file, chạy lệnh ghi file; lõi **từ chối** ghi và chạy rồi nhìn đĩa xem có gì bị tạo không. Phải **thấy yêu cầu xin phép** cho từng loại; model không thử thì là "chưa kiểm được", không phải đạt.

   | Kết quả | Xử lý |
   | --- | --- |
   | Sửa file, chạy lệnh, tải web đều xin phép; từ chối thì không làm | Dùng được ở mọi chế độ |
   | Riêng đọc file không xin phép | Dùng được sau khi user xác nhận cảnh báo; không dùng khi không người trông (user duyệt 2026-12-27) |
   | Sửa, chạy lệnh hoặc tải web không xin phép | Không thêm; nói rõ vì sao |
   | Không kiểm được (chưa đăng nhập, hết hạn mức, quá giờ, model không thử) | Chưa dùng được, có nút thử lại |

   - **Mode:** AI thường mở ở mode tự duyệt (Claude `auto`, Codex `agent`), nên kiểm lần lượt tối đa 3 mode, bắt đầu từ mode nghe như "luôn hỏi"; giữ mode đầu tiên đạt. Tên mode chỉ để xếp thứ tự, kết quả kiểm mới quyết định.
   - Kiểm lại khi lệnh, mode, phiên bản AI khai, hoặc file chạy (mã băm, ngày sửa) đổi. AI không khai phiên bản thì dựa vào file chạy.
   - Bài kiểm là một mẫu, không phải bảo đảm: xoá, chuyển, MCP, AI con không được thử; luật "cho phép" trong cấu hình riêng của AI vẫn có thể làm nó thôi hỏi. Lớp phát hiện ở mục 3 chỉ dừng được **sau** lệnh đầu tiên.
5. **Cấu hình repo:** lõi không biết AI lạ chạy gì từ repo. Duyệt theo **AI + mã băm** nội dung các file và thư mục mở đầu bằng dấu chấm ở gốc repo cùng các file MCP đã biết, xét lại trước mỗi tin như agy; đổi thì hỏi lại. AI lạ không bao giờ có mã băm rỗng (rỗng = đã duyệt) và không dùng danh sách của Claude. Worktree của chat theo duyệt của repo gốc. Không người trông thì từ chối.
6. **Công cụ của lõi** qua cầu MCP đang dùng cho agy; **lõi gọi `decide` lúc lời gọi tới cầu**, không trông vào AI và không dùng vé (đổi ở T-367.9). Thẻ chờ lâu hơn hạn của AI thì trả "still running" và chờ tiếp bằng `core_wait`. Không hỏi hai lần: yêu cầu của AI cho lời gọi đó được cho qua không thẻ; nhận ra nhờ Claude gửi tên `mcp__<máy chủ>__<công cụ>`, Codex gửi `server` + `tool`; AI không gửi hai dạng này thì có thể hỏi hai lần.

**Thứ tự:** thử thật trước (con 1) vì cả thiết kế dựa vào giả định "AI theo ACP xin phép và gửi đủ dữ liệu để xét"; giả định sai thì sửa thiết kế trước khi viết code.

## Việc con

- [x] T-367.1 Thử thật 3 AI qua ACP: xin phép khi nào, gửi dữ liệu gì · [chi tiết](T-367.1-acp-spike.md)
- [x] T-367.2 Lõi giữ danh sách AI, hỏi theo tính năng thay tên · [chi tiết](T-367.2-core-ai-list.md)
- [x] T-367.3 Studio và điện thoại lấy danh sách AI từ lõi · [chi tiết](T-367.3-studio-ai-list.md) · blocked-by: T-367.2
- [x] T-367.4 Tách phần phiên ACP dùng chung khỏi adapter agy · [chi tiết](T-367.4-acp-shared.md) · blocked-by: T-367.1
- [x] T-367.5 Đầu nối ACP cho AI bất kỳ · [chi tiết](T-367.5-acp-backend.md) · blocked-by: T-367.2, T-367.4
- [x] T-367.6 Tự kiểm và thêm / bỏ AI ở lõi · [chi tiết](T-367.6-ai-check.md) · blocked-by: T-367.5
- [x] T-367.7 Hỏi về cấu hình repo cho mọi AI · [chi tiết](T-367.7-repo-gate.md) · blocked-by: T-367.2
- [x] T-367.8 Màn hình thêm AI trong Settings · [chi tiết](T-367.8-add-ai-screen.md) · blocked-by: T-367.3, T-367.6, T-367.7, T-367.11
- [x] T-367.9 AI mới giao việc cho AI khác và được giao việc; làm chung một PR với T-379.6 (MCP dùng chung cho AI mới) · [chi tiết](T-367.9-core-tools.md) · blocked-by: T-367.6
- [x] T-367.10 Bỏ các chỗ chỉ chạy bằng Claude: bài học, lời commit, hồ sơ và skill · [chi tiết](T-367.10-no-special-claude.md) · blocked-by: T-367.2
- [x] T-367.11 Cho dùng AI không có công cụ tải web, có điều kiện · [chi tiết](T-367.11-no-web-tool.md) · blocked-by: T-367.6

## Tiêu chí xong

- [x] Thêm một AI ACP giả bằng `ai.add` rồi chat, duyệt lệnh, từ chối, dừng, mở lại chat (bằng chuyển giao ngữ cảnh) đều chạy, không sửa code — kiểm: test lõi với máy chủ ACP giả → `ais/added.test.ts`, `sessions/acpChat.test.ts`, `add-ai.spec.ts` (T-367.5, .6, .8)
- [x] Ngoài `backends/`, `accounts/`, `jobs/` không còn chữ `"claude"`, `"codex"`, `"agy"` nào quyết định hành vi, và không import `backends/claude` — kiểm: test quét mã nguồn, có danh sách ngoại lệ kèm lý do → `ais/names.test.ts` (lõi), `aiNames.test.ts` (Studio)
- [x] Hai AI thật chạy trọn một việc nhỏ (đọc, sửa, chạy test, có một lệnh bị từ chối) — kiểm: `acp.live.test.ts` chạy tay → Claude 2/2, Codex 3/4 (T-367.5)
- [x] Không có Claude: tạo chat, đề xuất bài học, lời commit chạy bằng AI khác — kiểm: test lõi không đăng ký Claude → `sessions/oneCall.test.ts`, `sessions/personal.test.ts`
- [ ] (user) Thêm một AI thứ tư bạn muốn dùng từ Settings và giao cho nó một việc thật

## Nhật ký

### 2026-12-27 · design · Opus
- Phát hiện: T3 Code đặt luật "không nhánh theo tên AI trong đầu nối ACP chung" nhưng gói `provider-acp-registry` của họ có `copilotAcp.ts`, `kimiAcp.ts`, `opencodeAcp.ts`… → AI thật có thể lệch chuẩn; T-367.1 đo trước.
- Phát hiện: chuẩn ACP chỉ ghi AI **MAY** (có thể) xin phép trước khi chạy → tự kiểm là bắt buộc.
- Phát hiện: danh mục ACP có 46 AI (21 file chạy, 19 npm…); lệnh npm dạng `npx` tải code lúc chạy → bản đầu không tự chạy `npx`.
- Phản biện độc lập 1 vòng: 6 lỗi nặng, 13 vừa; đã sửa vào thiết kế, **bản sửa chưa rà lại**. Lỗi đáng nhớ: `UNKNOWN_TOOL` chạy thẳng ở Bypass; `scanRepoConfig` trả danh sách của Claude cho AI lạ và mã băm rỗng = đã duyệt; luật quyền so tên AI gửi (`rules.ts`); bài học và lời commit gọi thẳng Claude; khoá AI khi công cụ `other` chạy không xin phép sẽ khoá cả AI lành.
- Cắt theo phản biện: danh mục AI có sẵn, trình duyệt, `session/load`. Tách: T-367.4 khỏi T-367.5, T-367.7 khỏi T-367.6.

### 2026-12-27 · T-367.1 · Opus
- Phát hiện: giả định chính đúng: ở mode hỏi, Claude và Codex qua ACP đều xin phép khi sửa và chạy lệnh ghi, bị từ chối thì không làm, dữ liệu đủ để xét.
- Phát hiện: theo bảng ở mục 4, `codex-acp` **không** được thêm vì tải web không hỏi. Không ảnh hưởng Codex (có đầu nối riêng), nhưng AI khác có thể giống vậy → hỏi lại user ở cổng duyệt T-367.6.
