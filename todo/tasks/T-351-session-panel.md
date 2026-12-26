---
id: T-351
title: Bảng thông tin của chat ở bên phải Studio (môi trường, thay đổi và PR, file AI tạo, việc chạy nền)
type: feature
status: todo
phase:
area: [studio, core]
size: L
model: opus
model-build: sonnet
depends: []
branch:
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Muốn:** Studio có bảng bên phải bố cục như app Claude (gửi 7 ảnh chụp), "nhất là phần PR và icon tròn status xanh lá, tím".
- 👤 **Yêu cầu:** kiểm đã có hay đã có việc nào chưa; "nếu chưa thì thêm task vào todo để làm sau".
- 🤖 **Trả lời:** huy hiệu PR xanh/tím đã có ở danh sách chat (T-101); bảng bên phải mới là phác thảo S2, S4 trong `docs/frontend/status.md`, chưa làm và chưa có việc.
- Nguồn: chat hỏi về bảng bên phải (phiên `3b826ec9`) · 2026-12-26

## Mục tiêu

Mở một chat là thấy ở một chỗ: đang làm ở thư mục và nhánh nào, đã đổi bao nhiêu, PR tới đâu, AI đã tạo file gì, còn gì chạy nền. Không phải mở GitHub hay cuộn lại chat.

## Phạm vi

Bố cục theo ảnh, từ trên xuống; mục không có gì thì ẩn:

| Mục | Trong ảnh | 5ilence hiện có |
| --- | --- | --- |
| Environment | máy, thư mục, nhánh + nhãn Worktree, Instructions, Memory, công tắc Remote Control | nhánh chỉ hiện ở banner khi chat có worktree; Remote control là một công tắc ở chỗ khác (T-345) |
| Connectors | số connector đang nối, bấm để mở | chưa có trong bảng |
| Changes, chưa có PR | `+2,429 −200`, nút Create PR | thẻ gộp worktree; nút mở PR cho chat thuộc T-089 |
| Changes, có PR | icon theo trạng thái (xanh lá = đang mở, tím = đã merge), tên PR, `#543 +2,456 −202`, chấm tròn bên phải | đủ dữ liệu (`pr.list`: tên, trạng thái, CI, xung đột, số dòng), mới vẽ ở danh sách chat |
| Menu ⋯ của PR | Open on GitHub, Copy link, View changes, Auto-fix, Merge when ready, Auto-archive on merge or close, Convert to draft, Dismiss | có mở GitHub và Detach PR; còn lại chưa |
| Outputs | file AI tạo ra, bấm để mở | chưa |
| Background tasks | lệnh đang chạy + thời gian + nút dừng, "27 finished", "4 failed" | chưa; lõi chưa theo dõi lệnh nền |

**Làm**, dự kiến tách việc con theo thứ tự (chốt ở design):

1. Khung bảng, Environment và Changes có PR (icon, chấm, menu với các mục làm được ngay). Phần user cần nhất, dữ liệu đã có.
2. Outputs và Connectors.
3. Background tasks: lõi theo dõi lệnh nền của từng CLI, dừng được.
4. Auto-archive on merge or close.

**Không làm:** nút Create PR và luồng đưa code lên GitHub (T-089); Auto-fix và Merge when ready (T-009). Bảng chừa chỗ, hai việc đó cắm vào sau.

## Đọc trước

- `docs/frontend/status.md` → Huy hiệu PR, Lộ trình (S2, S4), Session rail (phác thảo); `docs/frontend/layout.md` → Cột pane.
- PR: `packages/core/src/github/prs.ts` (`PrWatch`), `apps/studio/src/renderer/prBadge.ts` (`prKind`, `PR_TONE`: dùng lại, không đặt màu mới).
- Khung bên phải hiện có: `apps/studio/src/renderer/components/SidePanel.tsx` (Terminal, Output, Preview, Browser).
- T-348 (danh sách bước của AI) cũng sửa `status.md` mục S3 và nhiều file renderer; đọc bản mới nhất trên `main`.

## Câu hỏi mở

- [ ] Bảng nằm đâu: tab mới trong cột pane, hay bảng nổi riêng có nút trên thanh tiêu đề như app Claude?
- [ ] Chấm tròn bên phải dòng PR nghĩa là gì: đoán là CI (xanh = đạt), chưa kiểm với app Claude. Khi CI đang chạy, CI hỏng hoặc xung đột thì hiện gì?
- [ ] Codex và agy có báo lệnh chạy nền không? Không thì mục Background tasks hiện gì cho hai AI đó?
