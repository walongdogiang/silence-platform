---
description: Yêu cầu sản phẩm 5ilence — điều phối nhiều AI coding qua CLI của hãng (Claude, Codex, agy) cho một người dùng; mục đích, người dùng, việc cần làm, không làm, yêu cầu nền, số đo.
type: prd
---
# PRD — 5ilence

**Status:** viết lại 2026-12-03 (T-104) theo [ADR 0007](adr/0007-multi-ai-orchestration.md). Bản trước (Engine Rust, gateway model, clone Claude desktop) đã bị thay; tra lịch sử bằng git.
**Người dùng:** một người (cá nhân, không thương mại). Có thể chia sẻ cho team nhỏ (≤4–5 người) sau này, nhưng chưa thiết kế cho việc đó. Windows là chính, có thể macOS/Linux.
**Thành công:** làm việc lập trình hằng ngày trong 5ilence với nhiều AI cùng lúc, mỗi AI chạy bằng CLI thật của hãng; AI làm đúng cách của người dùng ngay lần đầu, tự kiểm trước khi báo xong, không làm điều nguy hiểm mà người dùng chưa cho.

## Mục đích

5ilence là **lớp điều phối nhiều AI coding qua CLI của hãng** (Claude, Codex, Antigravity `agy`): các AI tự giao việc cho nhau, review chéo, san quota ([ADR 0007](adr/0007-multi-ai-orchestration.md)). Vòng agent, tool, system prompt là của từng hãng; 5ilence không làm lại và không làm sai lệch chúng.

Phần 5ilence tự làm là phần chung cho mọi AI: lưu chat do lõi giữ, giao việc giữa các AI, cổng quyền và Risk Engine, diff + audit, hồ sơ và skill của người dùng (`~/.silence`), kiểm chứng, số liệu, và Studio làm nơi làm việc. Tám trụ của harness cá nhân vẫn giữ ([ADR 0004](adr/0004-backend-adapters.md)).

Kiến trúc: Studio (Electron) + lõi TypeScript (Node, tiến trình riêng). Mỗi CLI một adapter trong lõi; Claude qua Agent SDK là adapter riêng của Claude. Không fork VS Code.

## Việc cần làm

1. Mở workspace → chat với một AI (Claude, Codex hoặc agy) → AI đọc/sửa file, chạy lệnh → xem diff, audit.
2. Chọn chế độ quyền (Auto, Manual, Accept edits, Bypass) và người dùng tự chịu trách nhiệm; chế độ rủi ro cao có cảnh báo trước ([permissions.md](security/permissions.md), ADR 0007 Decision 1).
3. AI giao việc cho AI khác (`delegate`): review khác hãng, tìm hiểu, làm phần việc riêng; kết quả quay về chat.
4. Chạy nhiều chat song song, mỗi chat một worktree khi cần.
5. Kiểm chứng theo phạm vi file đổi; ghi bài học vào hồ sơ.
6. Xem số liệu phiên, quota từng hãng; chuyển việc sang CLI khác khi hết quota.
7. Sau: việc nền ở khay, theo dõi PR, việc theo lịch, điều khiển từ điện thoại ([lộ trình](adapters/migration.md)).

## Không làm

- Làm lại vòng agent, tool hay system prompt của hãng.
- Gọi API model trực tiếp, gateway model, khai báo provider (`config/models.yaml` đã bỏ).
- Clone Claude desktop app như mục tiêu (danh mục cũ: [desktop-parity.md](adapters/desktop-parity.md), chỉ để tra).
- Fork VS Code; marketplace extension; nhiều người dùng / đa tenant; agent trên cloud VM.

## Yêu cầu nền

- Windows hạng 1: ConPTY + PowerShell, path dài, tiếng Việt không vỡ mã hoá.
- Lõi chạy tiến trình riêng; renderer không gọi model, không fs/shell trực tiếp; UI hỏng không giết việc đang chạy.
- Kênh Studio ↔ lõi chỉ loopback, có token; không bind LAN.
- Che bí mật trước khi ghi log và trước khi gửi ngữ cảnh sang AI khác.
- Đăng nhập bằng gói thuê bao của từng hãng; không lưu hay chia sẻ đăng nhập giữa các CLI.

## Số đo

| Số đo | Lấy từ |
| --- | --- |
| Báo xong sai, vòng sửa, nhắc lại | event log của lõi (trang Số liệu) |
| Review khác hãng bắt được lỗi thật | kết quả từng lần review (ADR 0007 Decision 7) |
| Token, chi phí, quota theo hãng | báo cáo của từng CLI |
| Ngày không phải mở app AI khác | người dùng tự ghi |

## Nguyên tắc

UI không gọi model. Mọi lệnh sửa file và chạy lệnh của AI đi qua cổng quyền của lõi khi CLI cho phép, luôn hiện trong chat và ghi audit. Người dùng quyết chế độ quyền. Thay đổi lớn ghi ADR.

**AI hỏi, app giữ an toàn** (user chốt 2027-01-02): việc cần hiểu ngữ cảnh thì AI hỏi user và đề xuất, app chỉ thực hiện; việc về an toàn, mất dữ liệu, hoặc lúc AI không chạy được thì app quyết.
