---
id: T-333
title: Codex và agy mở skill mà không hỏi user mỗi lần
type: feature
status: todo
area: [core]
size: M
model: opus
effort: high
depends: []
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 👤 **Muốn:** dùng một AI trong 5ilence phải được chất lượng và sức mạnh như ở app gốc của nó, 5ilence chỉ thêm cấu hình và harness của app và của user (ý tóm lại, 2026-12-25).
- 🤖 **Cảnh báo:** Codex và agy mở skill bằng cách đọc file ngoài thư mục chat, nên lõi hỏi mỗi lần và thẻ không có "Luôn cho phép".
- 🤖 **Đề xuất:** a) cho đọc tự do trong thư mục skill của chính AI đó, chỉ đọc, vẫn chặn tên bí mật (khuyến nghị); b) "Luôn cho phép" theo thư mục; c) giữ nguyên.
- 👤 **Chọn:** đưa việc này vào `todo/` ("Bốn việc đầu"); phương án vẫn duyệt ở cổng.
- Nguồn: nghiên cứu [T-330](archive/T-330-native-parity.md) · 2026-12-25

## Mục tiêu

AI dùng skill (có sẵn hoặc user cài) mà không dừng lại hỏi chỉ để đọc hướng dẫn của skill đó. Mọi lệnh skill bảo chạy vẫn qua lõi như thường.

## Phạm vi

**Làm:** đọc file trong thư mục skill của AI đang chạy, bằng công cụ đọc và bằng lệnh shell chỉ đọc.
**Không làm:** ghi vào các thư mục đó, chạy script nằm trong skill, skill của repo (đã ở trong thư mục chat).

## Đọc trước

- `risk/classify.ts` (mã `FS_OUTSIDE_WS`), `backends/agy/ownFiles.ts` → `isOwnFile` (ngoại lệ hẹp đã có), `docs/security/permissions.md` → File riêng của agy.
- Rule `.claude/rules/security-permissions.md`: đổi luật chặn lệnh thì chạy toàn bộ test lõi một lần.

## Bối cảnh

- Đo 2026-12-25 ở `classify()`: đọc `SKILL.md` trong thư mục agy của lõi, `~/.gemini/config/skills`, `~/.codex/skills` và `~/.claude/skills` đều ra `ask` (`FS_OUTSIDE_WS`). Chưa xem thẻ trong app.
- agy 1.6.0 đọc `SKILL.md` bằng `read_file` và xin quyền, kể cả skill có sẵn (đo). Codex 0.178.0 chỉ cho model đường dẫn file skill (đo).
- Claude mở skill bằng công cụ `Skill` nên không bị; file phụ của skill thì vẫn hỏi.
- Đụng `docs/security/` (`highRiskPaths`), và cùng vùng với T-326.

## Câu hỏi mở

- [ ] User duyệt a hay b ở cổng.
- [ ] Danh sách thư mục lấy từ đâu để repo không tự thêm được thư mục của mình.
