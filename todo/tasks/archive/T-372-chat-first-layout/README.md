---
id: T-372
title: Bố cục Studio lấy chat làm chính
type: feature
status: done
area: [studio, core]
size: L
model: opus
effort: high
model-build: opus
effort-build: medium
depends: []
created: 2026-12-27
updated: 2026-12-30
---

## Ý bạn

- 👤 **Muốn:** giao diện "thông minh và thân thiện", học Claude, Codex, Cursor, Antigravity; "quá nhiều chức năng chung 1 chỗ, người dùng nhìn vào bị ngộp".
- 👤 **Yêu cầu:** lịch sử chat sang trái; cây file ẩn sẵn; chia phần liên quan vào chung một chỗ; bỏ chữ và nút không còn cần; nút nào cũng có chú thích, nút hay dùng có phím tắt.
- 👤 **Chọn (2026-12-27, sau 9 lượt góp ý trên bản mẫu):** duyệt [bản mẫu 2](https://claude.ai/artifact/MBcUe4C88WgXT9ZhUumg19) (riêng tư của user), bỏ hàng tab chat, gộp các việc giao diện đang có vào đây.
- 👤 **Cách làm:** lập kế hoạch effort high, viết code medium, soát lại khi xong, git low.
- Nguồn: chat «Bố cục giao diện người dùng» (phiên `8d67dbf8`) · 2026-12-27

## Mục tiêu

Mở Studio là thấy chat và việc cần mình, không phải công cụ lập trình. Mỗi cột một việc: trái là các chat, giữa là hội thoại, phải là thông tin của chat đang mở hoặc một công cụ.

## Phạm vi

**Làm:** các việc con dưới đây. Gộp vào đây: T-179 (chat con và nút dừng), T-198 (báo trước khi bỏ thay đổi ở thư mục dùng chung), T-369, T-370 (hai lỗi mở và hoàn tác chat), phần "số dòng đã đổi khi chưa có PR" của T-089.

**Không làm:** nút tự đẩy code và mở PR (T-089); khung bản mẫu (T-328), chat phụ (T-181), xem trình duyệt AI (T-175): sau này là tab trong khung công cụ của T-372.4. App điện thoại giữ nguyên. Hướng dẫn, Bộ nhớ, công tắc Remote control trong cột phải (user đã bỏ ở T-351.2).

## Thiết kế chung

**Bố cục**

| Vùng | Có gì | Mặc định | Phím |
| --- | --- | --- | --- |
| Cột trái: các chat | Chat mới, Tìm, Việc vắng mặt, More; chat gom theo dự án; đáy: Settings và vòng hạn mức | 220px (180–420), kéo được, bấm đúp về cỡ cũ | Ctrl+B |
| Giữa: hội thoại | Tên chat và menu ⋯; ô nhập; thẻ xin phép | phần còn lại, tối thiểu 420px | |
| Cột phải: chi tiết chat | Thứ tự: Changes, việc chạy nền, file AI tạo, nơi làm việc, Connectors. Chỉ của chat đang mở | 280px (230–440); chat trống thì không có | Ctrl+Alt+U |
| Khung công cụ | Changes, Preview, Terminal, Files, mỗi lần một tab | đóng; mở thì cột chi tiết nhường chỗ | Ctrl+J |

Luôn nằm bên trái: không có tuỳ chọn đổi bên.

**Màu** (nền tối; nền sáng tính lại từ cùng ý nghĩa, chữ phải đạt 4.5:1)

- Chữ chính `#efefef`, tiêu đề nhóm và chữ phụ `#a3a3a3`; nền cột `#1f1f1f`, nền giữa `#191919`, viền `#303030`. Xám trung tính, không ngả xanh.
- Nút và viền thẻ chỉ xám và trắng: nút chính nền `#ffffff` chữ `#171717`, có quầng trắng hắt xuống (user đổi 2026-12-27, trước là `#cfcfcf`); nút phụ viền `#505050`. Không dùng màu nhấn cho nút.
- Màu nhấn mặc định giữ cam `#E5A05B`; Settings rút còn cam, xanh da trời, hồng.
- Chấm 7px, không quầng: chờ bạn `#ffb42b`; thất bại hoặc conflict `#ff7d78`; đang chạy `#c8c8c8` nhấp nháy 2,6 giây xuống 50%; xong mà chưa mở `#3ee65c` (mở chat thì tắt). Ưu tiên khi trùng: chờ > hỏng > chạy > xong.
- PR: đã merge tím `#b796ff`, đang mở xanh lá, conflict hoặc CI hỏng đỏ; hai hình icon như `PrIcon.tsx` đang có, nét 2.5, số đếm màu xám. Số dòng: `+` xanh lá, `−` `#ff7d78`.

**Chữ và khoảng cách:** tên chat 14px, tiêu đề nhóm 13px đậm, dòng cao 34px, nhóm cách nhau 16px. Icon menu 20px nét 2, icon trong cột phải 18px. Nút bấm tối thiểu 24×24.

**Chú thích:** một kiểu cho cả app (`TooltipLayer`): nền `#303030`, viền `#3d3d3d`, bo 8px, chữ 13px, phím tắt màu xám; hiện phía trên nút nếu đủ chỗ. Phím ghi trong chú thích lấy từ bảng `SHORTCUTS`, không gõ tay trong `i18n.ts`.

**Luật:** thẻ xin phép và câu hỏi không bao giờ bị che: phóng to khung công cụ thì tự thu lại khi AI cần hỏi (T-372.4); Esc không từ chối thẻ đang không thấy (làm ở T-372.1). Renderer không gọi git, GitHub hay model.

## Việc con

- [x] T-372.1 Ba cột mới: chat bên trái, chi tiết chat bên phải, cây file ẩn sẵn · [chi tiết](T-372.1-columns.md)
- [x] T-372.2 Màu, chữ, icon, nút và chú thích theo thiết kế chung · [chi tiết](T-372.2-look.md) · blocked-by: T-372.1
- [x] T-372.3 Danh sách chat: gom theo dự án, icon đứng một cột, chat con, thẻ thông tin, lọc, lưu trữ nhanh · [chi tiết](T-372.3-chat-list.md) · blocked-by: T-372.2
- [x] T-372.4 Khung công cụ: mọi file AI đã đổi, cây file thành tab · [chi tiết](T-372.4-tools-panel.md) · blocked-by: T-372.1
- [x] T-372.5 Thanh trên một hàng, bỏ tab và 5 menu · [chi tiết](T-372.5-header-start.md) · blocked-by: T-372.3, T-372.4
- [x] T-372.15 Search chung (cả trong tin nhắn), màn mở app, vòng hạn mức · [chi tiết](T-372.15-start-search.md) · blocked-by: T-372.5
- [x] T-372.6 Nút Merge và nhờ AI sửa conflict ở cột phải · [chi tiết](T-372.6-composer-actions.md) · blocked-by: T-372.3
- [x] T-372.16 Ô nhập và ảnh có số · [chi tiết](T-372.16-composer-images.md) · blocked-by: T-372.3
- [x] T-372.7 AI con của `delegate` nằm dưới chat cha, xem và dừng được · [chi tiết](T-372.7-child-ai.md) · blocked-by: T-372.3

## Tiêu chí xong

- [x] 12 việc hay làm xong trong tối đa 2 lần bấm trên app thật (trả lời AI đang chờ, dừng AI, xem thay đổi, mở Terminal, tìm chat theo chữ trong tin, đổi AI, chat mới ở dự án khác, xử lý conflict, xếp theo trạng thái, gập dự án, dùng từ điện thoại, chọn quyền) — kiểm: spec e2e của T-372.5, T-372.6 và T-372.16 → `attention`, `stop`, `tools-panel`, `search`, `composer-menus`, `worktree-merge`, `chat-list`, `top-row` pass (2026-12-30); đếm theo thao tác trong spec: không việc nào quá 2 lần bấm, tìm chat có thêm bước gõ chữ; mở trên điện thoại (More → Use from your phone) theo `phone.spec.ts`, CI chạy
- [x] Nút chỉ có icon nào cũng có tên và chú thích — kiểm: test của T-372.2 → `iconButtons.test.ts` pass
- [ ] (user) Dùng một ngày trên màn hình 1366×768: không thấy rối, không phải tìm chức năng cũ

## Nhật ký

### 2026-12-27 · thiết kế · Opus
- Quyết định: chia theo vùng màn hình, mỗi con một PR dùng được ngay; T-372.4 cần lõi trả danh sách file đã đổi vì renderer chỉ giữ một diff.
- Đã thử, bỏ: nhóm "Needs you" trên đầu danh sách (dòng nhảy dưới con trỏ; chấm màu và cách xếp theo trạng thái là đủ); dòng chữ lý do dưới tên chat (user bỏ, chuyển vào thẻ thông tin); số ảnh nằm dưới ảnh (tốn chỗ, user chọn rê chuột mới hiện).
- AI độc lập soi kế hoạch với code: 1 lỗi nặng (nâng số ảnh, T-372.6) và 14 lỗi vừa; đã sửa vào từng con. Thứ tự đổi: T-372.5 chờ cả T-372.4, T-372.6 chờ T-372.3.
