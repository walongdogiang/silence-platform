---
id: T-032
title: 2.1c Lõi nhận lịch sử chat, session.context, rewind, fork
type: feature
status: todo
phase:
area: [core, studio]
size: L
model: opus
depends: [T-006]
branch:
pr:
created: 2026-11-26
updated: 2026-11-29
---

## Mục tiêu

Lấp các chỗ lõi còn thiếu so với Engine (migration.md mục 1.5c) để chat không còn cần Rust. `size: L`: ở design tách tiếp nếu quá một PR.

## Phạm vi

Theo [bảng kiểm kê T-006](archive/T-006-remove-rust-engine.md#thiết-kế). Luật: Claude CLI/SDK đã có thì dùng và đồng bộ (ADR 0004 → Mục đích); lõi không tự giữ lịch sử chat song song.

**Làm:**
- `session.list`: route sang lõi (lõi **đã có** `session.list`), danh sách + tên từ `listSessions()` / `getSessionInfo()`; event log lõi chỉ thêm audit/số liệu. Chat tạo ở 5ilence phải thấy được trong `claude --resume` của terminal.
- Tên chat: bỏ `chat.title`, dùng tên Claude tự sinh (`summary`); đổi tên trong Studio gọi `renameSession()`. Kiểm phiên SDK có tự được đặt tên như CLI không; không thì dự phòng câu đầu.
- `session.rewind`, `session.fork`: `enableFileCheckpointing` + `rewindFiles()`, `resumeSessionAt`, `forkSession`; snapshot git lõi chỉ bù thay đổi qua shell.
- `session.context`: lấy của Claude nếu SDK có (như `/context`), không thì tính từ `usage`.
- `session.delete`, `session.prune`: chỉ còn đường lõi; không xoá file jsonl của Claude khi chưa hỏi user.
- Bỏ chép trùng nội dung chat vào event log lõi (`store/eventLog.ts`, `sessions/manager.ts`): không ghi `user` (câu gõ) và `event` (sự kiện trả lời); chỉ giữ phần 5ilence có thêm (`session.start`/`session.backend`/`session.end`, `decision`, `verify`, `lesson`). Nơi đang đọc nội dung từ log (trang Số liệu `metrics.ts`, lịch sử UI) chuyển sang đọc transcript của Claude (`getSessionMessages`). Sửa chú thích đầu `eventLog.ts` ("source of truth for the UI") theo luật mới.

**Không làm:** eval, nút hoàn tác từng file (bỏ ở T-034).

## Ý bạn

- 👤 **Hỏi:** 5ilence làm việc qua Claude CLI thì phải chung chat với CLI, sao lại lưu chat chỗ khác (`%LOCALAPPDATA%\silence\core`)?
- 🤖 **Trả lời:** nội dung chat đang bị chép trùng vào event log lõi (thiết kế trước luật ADR 0004 2026-11-28); đề xuất bỏ phần trùng, chỉ giữ phần riêng của 5ilence.
- 👤 **Chọn:** bỏ phần trùng, ghi vào T-032.
- Nguồn: chat làm T-031 · 2026-11-29

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.
