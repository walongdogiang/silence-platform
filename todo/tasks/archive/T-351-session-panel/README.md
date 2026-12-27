---
id: T-351
title: Bảng thông tin của chat ở bên phải Studio (môi trường, thay đổi và PR, file AI tạo, việc chạy nền)
type: feature
status: done
area: [studio, core]
size: L
model: opus
depends: []
created: 2026-12-26
updated: 2026-12-27
---

## Ý bạn

- 👤 **Muốn:** Studio có bảng bên phải bố cục như app Claude (gửi 7 ảnh chụp), "nhất là phần PR và icon tròn status xanh lá, tím".
- 👤 **Yêu cầu:** kiểm đã có hay đã có việc nào chưa; "nếu chưa thì thêm task vào todo để làm sau".
- 🤖 **Trả lời:** huy hiệu PR xanh/tím đã có ở danh sách chat (T-101); bảng bên phải mới là phác thảo S2, S4 trong `docs/frontend/status.md`, chưa làm và chưa có việc.
- 👤 **Yêu cầu (2026-12-26):** "Bắt đầu T-351 luôn, từ thiết kế phần PR", tham khảo Claude desktop và tài liệu Claude, "có thể cải thiện nếu muốn".
- Nguồn: chat hỏi về bảng bên phải (phiên `3b826ec9`) · 2026-12-26

## Mục tiêu

Mở một chat là thấy ở một chỗ: đang làm ở thư mục và nhánh nào, đã đổi bao nhiêu, PR tới đâu, AI đã tạo file gì, còn gì chạy nền. Không phải mở GitHub hay cuộn lại chat.

## Phạm vi

Bố cục theo ảnh, từ trên xuống; mục không có gì thì ẩn:

| Mục | Trong ảnh | 5ilence hiện có |
| --- | --- | --- |
| Environment | máy, thư mục, nhánh + nhãn Worktree, Instructions, Memory, công tắc Remote Control | có thư mục, nhánh, nhãn Worktree (T-351.2); bỏ Instructions, Memory, công tắc Remote control (user chọn 2026-12-27: bảng Context đã có Memory files, Remote control có nút ở thanh tiêu đề và là công tắc của cả máy); tên máy không cần vì Studio chỉ chạy ở máy này |
| Connectors | số connector đang nối, bấm để mở | có (T-351.2) với Claude và Codex; agy không báo |
| Changes, chưa có PR | `+2,429 −200`, nút Create PR | nút Create PR và số dòng đã đổi thuộc T-089 (user chọn 2026-12-27) |
| Changes, có PR | icon theo trạng thái (xanh lá = đang mở, tím = đã merge), tên PR, `#543 +2,456 −202`, chấm tròn bên phải | có (T-351.1) |
| Menu ⋯ của PR | Open on GitHub, Copy link, View changes, Auto-fix, Merge when ready, Auto-archive on merge or close, Convert to draft, Dismiss | có Open, View changes, Copy link (T-351.1), Auto-archive (T-351.4), Dismiss là Detach; Auto-fix, Merge when ready, Convert to draft thuộc T-009 |
| Outputs | file AI tạo ra, bấm để mở | có (T-351.2) |
| Background tasks | lệnh đang chạy + thời gian + nút dừng, "27 finished", "4 failed" | có (T-351.3) với Claude và Codex; agy không báo |

**Làm:** theo mục Việc con.

**Không làm:** nút Create PR và luồng đưa code lên GitHub (T-089); Auto-fix và Merge when ready (T-009). Bảng chừa chỗ, hai việc đó cắm vào sau.

## Đọc trước

- `docs/frontend/status.md` → Huy hiệu PR, Lộ trình (S2, S4), Session rail (phác thảo); `docs/frontend/layout.md` → Cột pane.
- PR: `packages/core/src/github/prs.ts` (`PrWatch`), `apps/studio/src/renderer/prBadge.ts` (`prKind`, `PR_TONE`: dùng lại, không đặt màu mới).
- Khung bên phải hiện có: `apps/studio/src/renderer/components/SidePanel.tsx` (Terminal, Output, Preview, Browser).
- T-348 (danh sách bước của AI) cũng sửa `status.md` mục S3 và nhiều file renderer; đọc bản mới nhất trên `main`.

## Thiết kế chung

- **Chỗ đặt (user duyệt 2026-12-26):** khối của chat đang mở, nằm đầu cột lịch sử bên phải. Các việc con sau thêm mục vào cùng khối. Lý do và phương án khác: [T-351.1](T-351.1-pr-card.md) → Thiết kế.
- Mục không có gì thì ẩn; dữ liệu do lõi đưa, renderer không gọi GitHub hay git.

## Việc con

- [x] T-351.1 Khung khối và mục Changes khi chat có PR · [chi tiết](T-351.1-pr-card.md)
- [x] T-351.2 Environment (thư mục, nhánh, worktree), Outputs và Connectors · [chi tiết](T-351.2-session-sections.md)
- [x] T-351.3 Background tasks: lệnh AI để chạy nền, dừng được · [chi tiết](T-351.3-background-tasks.md)
- [x] T-351.4 Auto-archive on merge or close · [chi tiết](T-351.4-auto-archive.md)
- [x] T-351.5 Tự lưu trữ chừa chat đang mở; xoá và lưu trữ chat đang chạy thì dừng AI · [chi tiết](T-351.5-stop-before-archive.md)

## Tiêu chí xong

- [x] Mỗi mục của bảng ở Phạm vi đã có, hoặc ghi rõ thuộc việc khác (T-089, T-009) — kiểm: đối chiếu bảng với `docs/frontend/status.md` → 2026-12-27: đủ, trừ các mục ghi trong bảng là thuộc T-089, T-009 hoặc user chọn bỏ
- [x] (user) Dùng thử trên màn hình 1366×768: khối không làm chật chat và danh sách chat — user xem ảnh chụp app thật 2026-12-27: chấp nhận được, hơi rối

## Ghi cho lần đổi bố cục sau

- 👤 **Dự định (2026-12-27):** đưa lịch sử chat sang trái, chỉnh khối này sau đó.
- Đo ở 1366×728: khung chat 816px, cột lịch sử 310px. Khối đầy cao 341px (nửa cột) mà nội dung cần 450px; danh sách chat còn 214px, khoảng 6 dòng.
- Chat có 3 PR thì Outputs và Background tasks nằm dưới chỗ cuộn, không thấy lệnh nền đang chạy.
