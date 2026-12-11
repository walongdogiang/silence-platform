---
id: T-015
title: 4.2 Renderer chạy trên web, PWA cho điện thoại
type: feature
status: done
area: [studio, core]
size: L
model: opus
depends: [T-014]
created: 2026-12-12
updated: 2026-12-12
---

## Ý bạn

- 👤 **Yêu cầu:** làm việc tiếp theo (T-015) với Opus; tự rà đề xuất bằng phản biện tới khi hết rủi ro rồi làm luôn, tự merge.
- 🤖 **Đề xuất:** web app nhỏ riêng cho điện thoại do lõi phát qua cổng của T-014, không đưa cả Studio lên điện thoại; tách 3 việc con.
- Nguồn: lộ trình [`docs/adapters/migration.md`](../../../../docs/adapters/migration.md) mốc 4.2 · chat T-015 · 2026-12-12

## Mục tiêu

Từ điện thoại (qua `tailscale serve`), user mở được các chat đang chạy trong Studio, xem lịch sử gần đây và câu hỏi đang chờ, gửi tin, dừng lượt, trả lời câu hỏi; Studio thấy tin gửi từ điện thoại.

## Phạm vi

**Làm:** ba việc con dưới đây.
**Không làm:** duyệt lệnh rủi ro từ xa (T-016), hướng dẫn `tailscale serve` (T-017), đọc file từ xa `fs.*` (T-188, Later: chưa có màn hình nào cần, lại là nới quyền nhạy cảm).

## Thiết kế chung

**Đã chốt (b):** web app nhỏ riêng `apps/studio/src/remote/`, lõi phát file tĩnh trên cùng cổng `47615` của T-014.
- **Đã bỏ (a)** đưa cả renderer Studio lên web qua lớp giả `window.silence`: bố cục IDE không dùng được trên điện thoại, đa số RPC bị chặn từ xa, nhiều API preload không có trên web.
- **Đã bỏ (c)** host ở chỗ khác: cần internet, khác origin.

Ràng buộc (từ phản biện độc lập 2026-12-12):
- **Lịch sử là nguồn chính:** `chat.jsonl` chỉ ghi câu trả lời khi lượt kết thúc, nên điện thoại tải lại lịch sử khi gắn vào, khi `done`, khi nối lại và khi app hiện lại; luồng sự kiện chỉ vẽ lượt đang chạy. Lịch sử giới hạn theo byte (client chậm quá 8 MiB bị ngắt).
- **Một lượt một lúc:** điện thoại và Studio cùng gửi thì chỉ một lượt chạy (cờ đang bắt đầu đặt trước mọi `await` trong `prompt`).
- **Thẻ câu hỏi đóng ở mọi client** khi một bên trả lời (sự kiện `question_resolved`); T-016 làm tương tự cho thẻ quyền.
- **Bong bóng tin của điện thoại vẽ từ sự kiện `user_prompt`**, không vẽ trước, để không hiện hai lần.
- **Giữ kết nối sống:** lõi ping/pong, ngắt socket chết; điện thoại nối lại khi app hiện lại.
- **File tĩnh:** liệt kê thư mục một lần khi bật thành bảng URL → file, chỉ phát đúng bảng đó (không ghép đường dẫn lúc request); CSP chặt (`object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`). File tĩnh không cần token (không có bí mật, repo public); WebSocket vẫn cần token. Kiểm Origin/Host ở bắt tay không chặn được DNS rebinding (hai header cùng host kẻ tấn công), nên không làm; token 256 bit là lớp chặn.
- **Ghép điện thoại:** link `<địa chỉ>/#k=<token>` (fragment không tới server/log) hoặc dán link/mã vào app. iOS: app thêm vào màn hình chính có kho lưu riêng với Safari, nên dán mã trong app là đường chính. Không có service worker (tránh app cũ cache lệch giao thức; điều khiển từ xa không cần offline).
- **Lượt từ điện thoại giữ cài đặt của chat:** AI, model, review tự động, reviewer là những gì Studio đặt cho chat ở lượt gần nhất (đã nằm trên Session); không thêm trạng thái mới.

## Việc con

- [x] T-015.1 Lõi cho điện thoại: lịch sử, một lượt một lúc, thẻ câu hỏi đóng ở mọi nơi, tin điện thoại hiện ở Studio · [chi tiết](T-015.1-core-for-phone.md)
- [x] T-015.2 Web app điện thoại do lõi phát · [chi tiết](T-015.2-phone-app.md)
- [x] T-015.3 Settings Studio: bật điều khiển từ điện thoại, mã ghép một lần + QR · [chi tiết](T-015.3-settings-pairing.md)

## Tiêu chí xong

- [ ] (user) Điện thoại qua `tailscale serve` ghép được, thấy chat đang chạy, mở xem lịch sử + câu hỏi chờ, gửi tin, dừng, trả lời câu hỏi; Studio thấy tin từ điện thoại và trạng thái đang chạy.

## Nhật ký

### 2026-12-12 · đóng việc cha · cả 3 con đã merge (PR #286, #287, T-015.3); tiêu chí chung chỉ còn dòng (user) kiểm trên điện thoại thật; QR sang T-189

### 2026-12-12 · T-015.1 xong (PR #286) · cha giữ ở Now vì T-015.2 bắt đầu ngay trong cùng chat

### 2026-12-12 · design · Opus
- Quyết định: phương án (b); phản biện độc lập (subagent) thêm 4 ràng buộc ở Thiết kế chung, bỏ English UI không bắt buộc (vẫn theo i18n nếu rule frontend đòi).
- Phát hiện: `prompt()` kiểm "đang chạy" trước các `await` rồi mới đặt `running` → hai client gửi cùng lúc chạy hai lượt (sửa ở T-015.1).
