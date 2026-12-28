---
id: T-379
title: "MCP dùng chung: thêm một lần, mọi tài khoản và mọi AI đều dùng, token không rời lõi"
type: feature
status: done
phase: verify
area: [core, studio, docs]
size: L
model: opus
effort: high
effort-build: medium
depends: [T-376, T-377]
created: 2026-12-27
updated: 2026-12-28
---

## Ý bạn

- 👤 **Muốn:** "tôi muốn đồng bộ giữa các tài khoản claude, mà còn muốn động bộ giữa các AI (claude, codex, agy, khác)".
- 🤖 **Trả lời:** làm được; máy chưa có máy chủ MCP cấp user nào ở cả ba AI nên chưa gấp.
- 👤 **Yêu cầu:** kế hoạch effort high, có phản biện, "nhất là những việc cần độ bảo mật cao làm lộ key, api".
- Nguồn: chat về màn Accounts · 2026-12-27

## Mục tiêu

User khai một máy chủ MCP trong Settings một lần; chat nào, tài khoản nào, AI nào cũng gọi được. Lõi không bao giờ đưa token của máy chủ cho tiến trình AI, model, nhật ký hay điện thoại.

**Giới hạn phải nói với user:** đây không phải tường chống chương trình độc chạy dưới cùng tài khoản Windows (như `docs/security/accounts.md`). Máy chủ chạy bằng lệnh giữ token trong tiến trình của nó, lệnh shell của AI chạy cùng user nên có thể đọc được; máy chủ HTTP đỡ hơn nhưng chương trình cùng user vẫn mở được kho.

## Phạm vi

**Làm:** kho máy chủ, lõi tự nối (HTTP có header cố định; lệnh có phiên bản ghim), cầu không token cho Claude, Codex, agy, rồi AI thêm qua ACP; Settings → Tools.
**Không làm:** connector claude.ai; đọc hay ghi cấu hình MCP riêng của CLI (vẫn chạy như cũ); đăng nhập OAuth; resource và prompt; màn so sánh công cụ đã đổi; tắt riêng theo AI (AI không giữ token nên không cần).

## Thiết kế

**Phương án**
- **a. Lõi làm cổng, AI nối qua cầu không token (chọn):** lõi là client duy nhất giữ token. Mỗi AI nhận mỗi máy chủ như một máy chủ MCP thường: Claude bằng máy chủ trong tiến trình lõi (không pipe), Codex (`config.mcp_servers`) và agy / ACP (`mcpServers` của phiên) bằng cầu nối vào named pipe của lõi. Nhờ vậy tên `mcp__máy-chủ__công-cụ`, schema gốc, mở lại chat, `kind: "mcp"` và taint đi đường đã có.
- **b. Đưa thẳng khai báo cho AI:** mọi tiến trình AI giữ token. Bỏ.
- **c. Chép vào file cấu hình của CLI** (ADR 0007 Decision 9 đang ghi vậy): token chữ thường ở nhiều file. Bỏ, sửa ADR.
- **Đã bỏ sau phản biện vòng 1:** đưa qua `coreTools`. Đường đó gắn `kind: "agent"` và tên `mcp__silence__…` (`codex/toolMap.ts::coreToolCall`, agy cũng vậy) nên luật allow `mcp__silence` mở hết, luật deny `mcp__github` không khớp; tham số chỉ có chữ và danh sách chữ; Codex chỉ nhận lúc tạo chat.

**Chạy đúng cái đã duyệt**
- Biết token của pipe không đủ để gọi: lõi chỉ chạy khi có **vé** do `decide` để lại, gắn với pipe của chat, máy chủ, số bản, công cụ và **toàn bộ** tham số (không phụ thuộc thứ tự khoá; bỏ `toolSummary` của agy ở cả hai phía nếu công cụ không khai nó). Không gắn mã lời gọi: agy không gửi mã, Codex chỉ đoán được (`codex/index.ts`). Một lần từ chối huỷ mọi vé giống hệt chưa dùng; vé có hạn giờ. Dùng một lần; lõi chạy bản tham số trong vé.
- Vé mất khi lời gọi kết thúc (nếu biết mã), khi bấm Dừng và khi đóng chat; quyết định tới muộn thì bỏ. Không xoá theo lượt: AI con chạy nền của Claude sống lâu hơn lượt. Sửa hay xoá máy chủ → mọi vé cũ hỏng.
- Lõi tự taint chat và ghi audit lúc cầu gọi về, không trông vào AI báo: lệnh shell của AI có thể dùng mất vé trước.
- **agy:** mỗi máy chủ mang tên ngẫu nhiên, mới mỗi lần mở hay nạp lại (T-379.4: thay cho so với cấu hình agy của repo), lõi đổi ngược về tên thật; bị từ chối thì trả từ chối thật cho agy, không trả `allow_once` như công cụ lõi. Nếu không, máy chủ cùng tên do repo khai sẽ chạy lời gọi user vừa từ chối. Phải có bảng riêng cho ra `kind: "mcp"`, `mcp__máy-chủ__công-cụ`, `untrusted`; hôm nay máy chủ lạ thành `other` nên không dùng được đường đó.
- **Codex:** ép `default_tools_approval_mode = "prompt"`; thiếu `tool_params` coi là `{}` (công cụ không tham số), vé chặn mọi tham số khác.
- **Trùng tên** (đổi ở T-379.3): Codex nhận tên riêng cho từng chat, như agy, nên không bao giờ trộn với máy chủ của user hay plugin; Claude từ chối tên của máy chủ chung khi `mcp_server.source` không phải của lõi.

**Bí mật**
- **Một file niêm cho cả danh sách** (lệnh, tham số, origin, giá trị, mã băm công cụ đã duyệt), có nhãn loại dữ liệu; lõi nạp một lần, không đọc lại khi đang chạy. Sửa URL hay tráo file thì không mở được. Chép lại bản niêm cũ lúc 5ilence tắt thì vẫn mở được: giới hạn, ghi rõ. Không có khoá → tính năng tắt, nói lý do.
- Bí mật chỉ nhập ở ô biến môi trường hoặc header. Từ chối URL có `user:pass@` hay tham số giống khoá, và lệnh có tham số giống khoá.
- Chỉ ghi, không đọc lại qua RPC. Lỗi và stderr của máy chủ không ghi nguyên văn.
- Một hàm che dùng cho mọi thứ từ máy chủ đi ra (kết quả, lỗi, mô tả, schema): giá trị từ 8 ký tự, cả dạng base64, URL, JSON. Là lớp phụ, không phải bảo đảm.
- HTTP: chỉ `https` trừ loopback; không theo chuyển hướng sang origin khác.
- Tiến trình máy chủ: chỉ biến hệ thống cần thiết và biến của nó; chạy trong thư mục trống của lõi (không phải repo: `npx` ưu tiên bản trong `node_modules` của repo); `npx` / `uvx` phải ghim phiên bản.

**Quyền**
- `MCP_CALL` qua `decide` như MCP hiện nay; không tin `readOnlyHint`. Kết quả **và lỗi** đều taint.
- Tham số chứa thứ giống khoá (`findLeaks`) → mã mới `SECRET_ARG`: luôn hỏi, kể cả ở Bypass và khi đã có luật allow; việc vắng mặt thì từ chối. Không dùng `SECRET_EXFIL`: mã đó chặn cứng ở Auto / Manual, nhận nhầm thì user không cho qua được. Áp cho mọi MCP, kể cả máy chủ lạ của agy (mã `UNKNOWN_TOOL`); bản đồng bộ có trần kích thước, quá trần thì hỏi; bỏ qua tên phân trang (`page_token`, `cursor`). Là lưới, không phải bảo đảm.
- `unattended`, AI phụ do lõi mở, việc vắng mặt: không đưa máy chủ vào (Ask và Plan vẫn thấy công cụ, đổi ở T-379.3: nếu không, mỗi lần đổi Ask ↔ Agent phải mở lại Codex và tắt lệnh chạy nền); cả năm trường hợp `decide` đều từ chối **trước khi** xét luật allow, theo mã máy chủ do adapter gắn chứ không theo tên (tên có thể là máy chủ riêng của CLI). AI con của chính Claude/Codex thì dùng được, vẫn hỏi như chat.
- Tên: `[A-Za-z0-9_-]`, không có `__`, không bắt đầu hay kết thúc bằng `_`, không bắt đầu bằng `silence`, không trùng máy chủ CLI tự nạp. Luật allow cũ khớp tên đó không có tác dụng: "Always allow" cho máy chủ chung nằm trong kho niêm, theo dự án (T-379.3), nên màn Settings phải có chỗ xem và thu hồi (T-379.5).
- Chỉ Studio sửa được danh sách, có màn xác nhận ghi đúng lệnh sẽ chạy. Danh sách công cụ (tên, mô tả, schema) đổi so với lúc duyệt → tắt máy chủ tới khi user duyệt lại.
- Bấm Dừng thì huỷ lời gọi (cần thêm tín hiệu huỷ) và nói rõ yêu cầu đã gửi có thể đã có tác dụng; có hạn giờ và trần kích thước kết quả.

## Việc con

- [x] T-379.1 Lõi: kho niêm, client MCP, che khoá, duyệt công cụ, RPC `mcp.*` · [chi tiết](T-379.1-mcp-store.md)
- [x] T-379.2 Mã rủi ro `SECRET_ARG` cho tham số giống khoá: mọi MCP, công cụ lạ, tải trang · [chi tiết](T-379.2-mcp-secret-arg.md)
- [x] T-379.3 Cầu và vé, đưa cho Claude và Codex · [chi tiết](T-379.3-mcp-claude-codex.md)
- [x] T-379.4 agy (đã có cầu) · [chi tiết](T-379.4-mcp-agy.md)
- [x] T-379.5 Settings → Tools; xem và thu hồi "Always allow"; Connectors của Claude; ADR 0007 Decision 9 · [chi tiết](T-379.5-mcp-settings.md)
- [x] T-379.6 AI thêm qua ACP; làm chung một PR với T-367.9 (user chọn 2026-12-28); phạm vi và kết quả ghi ở file của T-367.9

## Tiêu chí chung (mỗi việc con chia lại)

- [x] Token giả không xuất hiện trong file nào của lõi, nhật ký, audit, sự kiện, dòng lệnh và biến môi trường của AI — kiểm: test quét toàn bộ thư mục dữ liệu và tiến trình giả → `sharedMcp.test.ts`, `acpTools.test.ts` (cả lệnh, biến môi trường và tin gửi AI), chạy thật ở T-379.3, T-379.4
- [x] Gọi thẳng vào pipe bằng token của cầu, không có vé → bị từ chối — kiểm: test
- [x] Sửa hay tráo file danh sách → máy chủ không chạy — kiểm: `mcp.test.ts` → đạt (T-379.1)
- [x] agy: từ chối lời gọi khi repo có máy chủ cùng tên → không máy chủ nào chạy — kiểm: test và chạy thật
- [x] Từng AI: deny, ask, allow, Ask, Plan, `unattended` đúng; allow `mcp__silence` không mở máy chủ nào — kiểm: test theo từng adapter → luật ở `decide` chung mọi AI (`sharedMcp.test.ts`), đường riêng từng AI ở test adapter và `acpTools.test.ts`

## Nhật ký

### 2026-12-27 · plan · Opus
- Phản biện vòng 1 (AI riêng): 5 nặng, 12 vừa; tự kiểm trong code thì các lỗi nặng đều có thật. Đổi lớn nhất: bỏ đường `coreTools`, dùng cầu MCP không token và vé.
- Phản biện vòng 2 (AI riêng khác): 3 nặng, 8 vừa, đều ở phần mới (vé, agy, mã rủi ro); đã đưa cách sửa vào Thiết kế.
- User duyệt kế hoạch 2026-12-27. Phản biện vòng 3: vé theo mã lời gọi không làm được → đổi cách gắn; phần kho xây được sau khi chốt cách cất, cách chạy máy chủ, cách giữ khoá khỏi nhật ký (ghi ở việc con 1).
