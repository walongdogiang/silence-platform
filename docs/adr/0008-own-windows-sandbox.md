---
description: Việc chạy khi vắng mặt nằm trong sandbox Windows tự làm (tài khoản ẩn, Rust), thay container Docker của ADR 0004 điểm 8 — lý do, các lớp tường, rủi ro còn lại.
type: adr
status: draft
code:
  - native/sandbox/src/win/install.rs
  - native/sandbox/src/win/selfcheck.rs
  - native/sandbox/src/win/session.rs
  - native/sandbox/src/win/tree.rs
---
# ADR 0008 — Sandbox Windows của riêng 5ilence

**Status:** Accepted 2026-12-23 · **Việc:** T-280 (thiết kế), T-280.1 (phép thử), T-280.2 (bản thật), T-280.3 (lõi dùng nó cho việc vắng mặt với Claude)
**Thay thế:** điểm 8 của [ADR 0004](0004-backend-adapters.md) ("Không tự dựng sandbox", mỗi việc không người trông một container). Phần còn lại của ADR 0004 giữ nguyên.

## Context

- User muốn giao việc rồi đi, máy tự làm, rủi ro tránh được hoặc phục hồi được. Không ai ngồi duyệt lệnh thì Risk Engine không đủ: lệnh lạ phải được chạy ở chỗ nó không phá được gì.
- User bác Docker: nặng máy, thêm một phụ thuộc.
- Sandbox có sẵn của Claude Code không chạy trên Windows gốc; của Codex chỉ bao lệnh của Codex. Cần một tường cho cả ba CLI, kể cả phần CLI tự sửa file.
- T-280.1 chứng minh Claude, Codex, agy đăng nhập và làm trọn một việc thật dưới tài khoản Windows ẩn.

## Decision

1. **Cả cây tiến trình của CLI** chạy dưới tài khoản Windows ẩn `silence-sbx`, qua `silence-sandbox.exe` (Rust, `native/sandbox/`). Phần còn lại của app vẫn TypeScript. Chat thường không dùng sandbox.
2. **Các lớp tường:** token bỏ nhóm và quyền thừa; màn hình (window station) riêng; runner tự khoá; job do launcher giữ, launcher chết thì Windows diệt hết; cấm đọc và ghi theo đích danh tài khoản trên các ổ; tường lửa chặn ra ngoài và vào; bộ lọc cổng trong máy chỉ mở cổng proxy và dải 49152–65535.
3. **Khoá ổ đĩa bằng một mục cấm trên từng file**, do chương trình tự đi từng file. Không dùng cách lan quyền của Windows: cách đó không báo tiến độ, ngắt thì làm lại, và tính lại quyền thừa kế của mọi file nên không trả lại được như cũ. Ngoại lệ duy nhất: chính thư mục Thùng rác riêng của từng tài khoản (`$RECYCLE.BIN\<SID>`), khi nó vốn chỉ cho chủ, SYSTEM và quản trị viên vào. Thêm mục cấm ở đó thì Windows báo Thùng rác của cả ổ bị hỏng và đòi xoá hết. Những thứ bên trong và thư mục chung vẫn có mục cấm, vì file đã xoá giữ quyền cũ của nó, có thể cho mọi tài khoản đọc (`tree.rs::private_bin`).
4. **Không có đường bỏ qua tự kiểm.** `run` nào cũng kiểm từ ngoài và từ trong; chỉ "Windows từ chối" mới tính là chặn, lỗi khác là chưa chứng minh và không chạy.
5. **Không để gì sống sang việc sau:** không nạp hồ sơ Windows; `clean` xoá nhà sandbox, chỉ giữ file đăng nhập.
6. **Một lần UAC** để cài và một lần để gỡ. Gỡ thì trả lại từng quyền cũ.

Cách dùng, bảng rủi ro còn lại: [permissions.md → Sandbox](../security/permissions.md).

## Các phương án đã bỏ

| Phương án | Vì sao bỏ |
| --- | --- |
| Container Docker / WSL2 | User bác; nặng, công cụ Windows của dự án không chạy bên trong |
| AppContainer, token có restricting SID | Mất TLS của Windows (curl, cargo, .NET), đo ở bản Rust cũ |
| Cấm đi xuyên ở gốc ổ thay vì từng file | Chia sẻ file trong máy (`\\localhost\D$`) và mở file theo mã số vẫn lọt |
| Quyền cấm đăng nhập từ mạng cho tài khoản ẩn | Không chặn được `\\localhost`, đã thử |

## Consequences

- Repo có lại một phần Rust: job CI riêng (`docs/ci.md`), máy dev cần Rust chỉ khi sửa `native/sandbox`.
- Chỉ Windows, ổ NTFS. Cắm USB exFAT hay FAT32 thì sandbox không chạy tới khi rút ra.
- Mọi file trên các ổ dữ liệu có thêm một mục quyền cho tới khi gỡ. Đo trên máy user (ổ cứng cơ, 951 nghìn mục): khoá lần đầu 16 phút, mở 3 phút, khoá lại 3 phút; tự kiểm trước mỗi `run` 0,3–0,6 giây.
- Docker vẫn là đường lui nếu một CLI sau này không chạy được trong sandbox.
