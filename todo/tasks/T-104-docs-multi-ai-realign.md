---
id: T-104
title: Rà docs theo mục đích đa AI, sửa ADR 0007
type: docs
status: todo
phase:
area: [docs]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-12-03
updated: 2026-12-03
---

## Ý bạn

- 👤 **Yêu cầu:** không còn theo luật "chỉ Claude"; mục đích là đa nền tảng AI, không phụ thuộc một hãng, có lẽ không cần Agent SDK. Rà lại docs, mục đích, các việc để thấy chỗ nào trái mục đích mới; xem lại ngôn ngữ, công nghệ; rà ADR 0007.
- 👤 **Yêu cầu:** hiện chỉ một mình dùng; có thể share cho team nhỏ sau, bây giờ không cần quan tâm.
- 🤖 **Trả lời:** giữ Agent SDK làm adapter riêng của Claude; thứ cần gỡ là lõi coi kho chat của Claude là sự thật (`listSessions`/`renameSession`/`deleteSession`/`archiveSession` trong `core.ts`, `rewindFiles`, `getContextUsage`, luật đọc `~/.claude/settings.json`). Giữ TypeScript cả app (Electron + lõi Node), xoá Rust (T-034, T-035).
- 👤 **Chọn:** thêm việc docs lên đầu Next, làm ở chat mới.
- Nguồn: chat review T-102 (`local_5cc5f756`) · 2026-12-03

## Mục tiêu

Docs nói đúng một hướng: 5ilence điều phối nhiều AI coding qua CLI ([ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md)), một người dùng, lõi TS. Phiên sau đọc docs không còn bị dẫn về "bám Claude CLI / clone Claude desktop / Engine Rust".

## Phạm vi

**Làm:**
- `docs/PRD.md`: viết lại Mục đích, Audience (một người, có thể share team nhỏ sau — không thiết kế cho việc đó), Jobs, Non-goals, NFR (bỏ sidecar Rust, `config/models.yaml`).
- ADR 0001, 0002: đánh dấu đã bị thay (Engine Rust). ADR 0004: ghi rõ phần Mục đích bị ADR 0007 thay (ADR 0007 đã nói, file 0004 chưa).
- `docs/adapters/migration.md`: giai đoạn 3 bỏ "ngang Claude desktop", giai đoạn 5 "Backend thứ hai" trỏ sang ADR 0007 / T-103.
- `docs/adapters/desktop-parity.md`: chuyển lưu trữ hoặc đánh dấu không còn là lộ trình; sửa link tới nó.
- `docs/adapters/claude-sdk.md`: bảng "Backend sau" bỏ dòng Cursor và ghi chú "agy dự phòng MCP", trỏ sang ADR 0007; ghi Agent SDK là adapter riêng của Claude.
- ADR 0007, sửa theo review 2026-12-03:
  1. Thứ tự trong đợt: làm trước review khác hãng chỉ đọc (Claude viết, Codex review ở phiên mới), rồi mới giao việc được sửa file.
  2. Bảng tính năng giữ/mất khi bỏ kho chat của Claude (tên chat, xoá, lưu trữ, rewind, đếm context); rewind chuyển sang bản chụp git của lõi (`packages/core/src/git/snapshot.ts`) cho mọi CLI.
  3. Đường dẫn lưu chat cho macOS/Linux (đang chỉ `%LOCALAPPDATA%`).
  4. Ghi: chuyển Accepted sau khi T-102 có kết quả (không tự đổi ở việc này).
  5. Luật khi CLI trượt cổng vào (Decision 1): chưa chốt — xem Câu hỏi mở.
- `docs/README.md`, `docs/codemap.md` theo các file trên; `npm run check:docs`.

**Không làm:** sửa code; `AGENTS.md`/`CLAUDE.md` (mục Stack còn tả Rust — sửa sau T-035, cần hỏi user); viết lại spec UI `docs/frontend/`.

## Câu hỏi mở

- [ ] CLI trượt cổng vào (không cho lõi chặn từng lệnh): agy chỉ làm review chỉ đọc, dự phòng MCP ghi Later (agent khuyến nghị) · hay dự phòng MCP ngay · hay loại hẳn. User chưa chọn (chat review T-102, 2026-12-03).
