---
id: T-182
title: Điều khiển từ điện thoại qua Remote Control của app Claude / ChatGPT
type: research
status: done
phase: verify
area: [docs]
size: S
model: opus
model-build:
depends: []
branch: docs/T-182-remote-control
pr: 282
created: 2026-12-09
updated: 2026-12-12
---

## Ý bạn

- 👤 **Muốn:** tìm hiểu điều khiển từ điện thoại qua Remote Control của app Claude (và ChatGPT cho Codex) với phiên chạy bằng Agent SDK, như ShanFlow làm; nếu dùng được thì có thể thay T-014–T-017 (ý tưởng ShanFlow, 2026-12-09).
- 👤 **Chọn:** "bạn tự động làm"; tự kiểm đề xuất, chưa tối ưu thì dùng `/phan-bien` tới khi tối ưu; báo đề xuất kèm model và effort để thực hiện (chat T-182, 2026-12-12).

## Mục tiêu

Biết Remote Control của Claude và của ChatGPT (Codex) có điều khiển được phiên do lõi 5ilence chạy (Agent SDK, `codex app-server`) từ điện thoại không. Có thì đề xuất thay hoặc gọt T-014–T-017; không thì giữ hướng Tailscale + PWA của ADR 0004, kèm lý do có nguồn.

## Phạm vi

**Làm:** thu dữ kiện có nguồn, kết luận, đề xuất sửa `todo/` (và ADR 0004 nếu đổi quyết định).
**Không làm:** code; thử Remote Control trên máy thật (nếu cần thì thành việc riêng).

## Đọc trước

- [ADR 0004](../../docs/adr/0004-backend-adapters.md) mục **Điều khiển từ xa**: đã chọn Tailscale Serve + PWA; Remote Control của Claude bị loại vì "đi vòng qua harness, chỉ cho Claude".
- [desktop-parity.md](../../docs/adapters/desktop-parity.md) dòng Remote Control (T-014, T-015, T-017), có link `code.claude.com/docs/en/remote-control#requirements`.
- **Codex (đã tra, 2026-12-12)** — trang [Remote connections](https://learn.chatgpt.com/docs/remote-connections.md) (chuyển từ `developers.openai.com/codex/app/mobile`):
  - Máy chủ phải là **app ChatGPT desktop** trên macOS hoặc Windows; "you can't set it up from the Codex CLI or IDE extension". Không nhắc `codex app-server` hay Codex SDK.
  - Điện thoại: mở chat mới, gửi tiếp, trả lời câu hỏi, duyệt lệnh, xem diff / test / terminal / ảnh chụp, có thông báo.
  - Kết nối qua relay của OpenAI, cùng tài khoản và workspace, ghép bằng mã QR.
- **ShanFlow:** không tìm thấy nguồn công khai (WebSearch 2026-12-12); chưa rõ ShanFlow làm thế nào.
- **Claude: chưa có dữ kiện** (luật: không tự tra tài liệu Claude). Lệnh user cần gõ:
  `/search-claude remote control agent sdk: phiên tạo bằng query() của Agent SDK có bật Remote Control được không; yêu cầu (gói, Windows, phiên bản); điện thoại duyệt quyền thế nào, có đi qua canUseTool/hook của host không`

## Thiết kế

**Đã chốt: Remote Control của hãng không thay được T-014–T-017; giữ quyết định Tailscale + PWA của ADR 0004. T-014–T-017 vẫn ở Ideas.** Lý do:

- **Codex: không dùng được cho 5ilence.** Remote Control của ChatGPT chỉ điều khiển chat của app ChatGPT desktop, không điều khiển phiên `codex app-server` do lõi chạy (CLI và IDE bị loại rõ; app-server không được nhắc → suy đoán, tin cậy vừa).
- **agy:** không có kênh điều khiển từ điện thoại đã biết.
- **Claude:** không cần tra để kết luận. Kể cả khi Remote Control bật được cho phiên Agent SDK, nó chỉ phủ một trong ba AI và đi qua app Claude, không qua UI, thẻ quyền và audit của 5ilence → không thay được kênh từ xa của sản phẩm nhiều AI.
- **Cách tạm rẻ hơn nếu cần điều khiển từ điện thoại trước khi có T-014–T-017:** điều khiển màn hình máy từ xa (vd Chrome Remote Desktop / Windows App qua Tailscale) mở chính Studio: phủ cả ba AI, vẫn qua thẻ quyền và audit, không tốn code; đổi lại giao diện nhỏ trên điện thoại. Đây là cấu hình của user, không phải việc sản phẩm.

**Phản biện (2026-12-12, `/phan-bien`, 2 vòng):**
- Vòng 1 bỏ bước chờ `/search-claude`: kết luận "có thay T-014–T-017 không" không phụ thuộc hành vi của Claude, chỉ phụ thuộc Codex, agy và yêu cầu nhiều AI (memory: harness nhiều AI CLI trong một chat).
- Vòng 1 thêm hướng bác tiền đề: điều khiển màn hình từ xa rẻ và an toàn hơn Remote Control Claude cho nhu cầu tạm.
- Vòng 2: không thấy lỗi mới. Rủi ro còn lại: suy đoán về app-server sai cũng không đổi kết luận (agy vẫn không có kênh, và kênh hãng vẫn bỏ qua thẻ quyền của 5ilence).

**Xem lại khi:** Anthropic hoặc OpenAI mở kênh điều khiển từ xa cho client bên thứ ba (host tự hiển thị UI và duyệt quyền), hoặc user chỉ còn dùng một AI.

**Nếu muốn biết thêm về Claude (không bắt buộc):** `/search-claude remote control agent sdk: phiên tạo bằng query() có bật Remote Control được không; yêu cầu gói, Windows; duyệt quyền từ điện thoại có đi qua canUseTool/hook của host không`

## Nhật ký

### 2026-12-12 · design · Opus
- Phát hiện: Codex mobile chỉ cho app ChatGPT desktop (macOS + Windows), không cho CLI/IDE; app-server không nhắc tới.
- Phát hiện: không có nguồn công khai về ShanFlow.
- Quyết định: chốt không cần `/search-claude` (xem Phản biện trong Thiết kế); đóng việc, ghi một câu vào ADR 0004.
