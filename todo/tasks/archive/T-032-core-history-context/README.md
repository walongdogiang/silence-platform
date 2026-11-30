---
id: T-032
title: 2.1c Lõi nhận lịch sử chat, session.context, rewind, fork
type: feature
status: done
area: [core, studio]
size: L
model: opus
depends: [T-006]
created: 2026-11-26
updated: 2026-11-30
---

## Ý bạn

- 👤 **Hỏi:** 5ilence làm việc qua Claude CLI thì phải chung chat với CLI, sao lại lưu chat chỗ khác (`%LOCALAPPDATA%\silence\core`)?
- 🤖 **Trả lời:** nội dung chat đang bị chép trùng vào event log lõi (thiết kế trước luật ADR 0004 2026-11-28); đề xuất bỏ phần trùng, chỉ giữ phần riêng của 5ilence.
- 👤 **Chọn:** bỏ phần trùng, ghi vào T-032.
- Nguồn: chat làm T-031 · 2026-11-29

## Mục tiêu

Lấp các chỗ lõi còn thiếu so với Engine (migration.md mục 1.5c) để chat không còn cần Rust. Xong cả việc: chat trên lõi có danh sách, tên, quay lại/tách, ô ngữ cảnh, xoá/dọn, mở lại sau khi khởi động lại app; mọi thứ đọc từ phiên của Claude, lõi không giữ bản chat thứ hai.

## Phạm vi

Theo [bảng kiểm kê T-006](../T-006-remove-rust-engine.md#thiết-kế). Luật: Claude CLI/SDK đã có thì dùng và đồng bộ (ADR 0004 → Mục đích); lõi không tự giữ lịch sử chat song song. Chia theo **Việc con**.

**Không làm:** eval, nút hoàn tác từng file (bỏ ở T-034), bỏ công tắc `SILENCE_CORE` (T-033).

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.

Hiện trạng (đọc code 2026-11-29):
- Danh sách chat và nội dung hiển thị nằm ở **localStorage của renderer** (`loadThreads`, `HISTORY_KEY` trong `App.tsx`); `session.list` chỉ được gọi khi "Xoá toàn bộ". Lõi đã có `session.list` (đọc event log) nhưng `coreRoute.ts` chưa route.
- Mở lại app: phiên lõi cũ không còn → `session.set_model` báo `unknown session` → renderer tạo phiên **mới** (`App.tsx` ~1818), Claude mất ngữ cảnh chat cũ dù lõi đã ghi `session.backend` (id phiên Claude).
- `chat.title`, `session.context`, `session.rewind`, `session.fork` trên phiên lõi: `coreRoute.ts` trả lỗi "not available on core sessions yet", lỗi bị nuốt.
- Event log lõi (`store/eventLog.ts`) ghi cả `user` và `event` (chép trùng transcript Claude); `metrics.ts` `coreSessionMetrics` đọc hai loại này.
- SDK `@anthropic-ai/claude-agent-sdk` 0.3.327 có sẵn: `listSessions`, `getSessionInfo`, `getSessionMessages`, `renameSession`, `forkSession`, `deleteSession`, `archiveSession`/`unarchiveSession`, `tagSession`; option `title`, `resume`, `resumeSessionAt`, `forkSession`, `enableFileCheckpointing`; `Query.rewindFiles()`, `Query.getContextUsage()`. Backend Claude đã truyền `resume`/`forkSession`/`resumeSessionAt` (`backends/claude/index.ts` ~129).

## Thiết kế chung

- Nguồn sự thật của **nội dung** chat là transcript Claude (`~/.claude/projects`). Event log lõi chỉ giữ thứ 5ilence thêm: `session.start` / `session.backend` / `session.end`, `decision`, `verify`, `lesson`.
- Mỗi chat lõi gắn một id phiên Claude (`session.backend`); mọi thao tác theo phiên Claude (đổi tên, fork, rewind, xoá) đi qua id đó.
- Renderer giữ localStorage như bây giờ (bộ nhớ hiển thị); không viết lại khung lịch sử trong việc này.
- Thứ tự: .1 trước (nối id phiên Claude, tên chat) vì .2–.5 dùng lại; .6 cuối vì đổi định dạng log mà .1–.5 có thể đọc.

## Việc con

- [x] T-032.1 Tên chat và danh sách lấy của Claude · [chi tiết](T-032.1-titles-list.md)
- [x] T-032.2 Mở lại chat sau khi khởi động lại app thì nối tiếp đúng phiên Claude · [chi tiết](T-032.2-resume-after-restart.md) · blocked-by: T-032.1
- [x] T-032.3 Quay lại và tách chat từ một tin (rewind, fork) · [chi tiết](T-032.3-rewind-fork.md) · blocked-by: T-032.1
- [x] T-032.4 Ô ngữ cảnh của chat lõi (`session.context`) · [chi tiết](T-032.4-context.md)
- [x] T-032.5 Lưu trữ, xoá và dọn chat cũ trên lõi (theo Claude) · [chi tiết](T-032.5-delete-prune.md) · blocked-by: T-032.1
- [x] T-032.6 Bỏ chép trùng nội dung chat vào event log lõi; Số liệu đọc transcript Claude · [chi tiết](T-032.6-eventlog-dedupe.md)

## Tiêu chí xong

- [x] Không còn lệnh chat nào trên phiên lõi rơi vào nhánh lỗi "not available on core sessions yet" — kiểm: test `coreRoute.test.ts` liệt kê `session.list`, `session.context`, `session.rewind`, `session.fork`, `session.delete`, `session.prune`, `session.rename` đều route sang lõi → test "no chat command of a core session falls into…" xanh (22/22, 2026-11-30, T-032.5)
- [x] Event log lõi không còn bản ghi `user` / `event` — kiểm: `rg '"type": ?"(user|event)"' packages/core/src/store/eventLog.ts` rỗng và test store xanh → 0 kết quả, `store.test.ts` 7/7 (2026-11-30)
- [ ] (user) Trên Studio với `SILENCE_CORE=1`: tạo chat, đặt tên, tách, quay lại, mở lại sau khi tắt app, xoá — đều chạy; chat thấy trong `claude --resume` cùng tên

## Nhật ký

### 2026-11-29 · tách con · Opus
- Quyết định: tách 6 con theo nhóm lệnh của bảng T-006; thêm .2 (mở lại sau restart) vì đọc code thấy chat lõi mất ngữ cảnh khi mở lại app.
- Quyết định (user): Lưu trữ chat → `archiveSession` của Claude (lấy lại được); Xoá → `deleteSession` (xoá hẳn), giống Claude Code desktop.

### 2026-11-30 · cổng duyệt cha · Opus
- User duyệt danh sách 6 con; bắt đầu T-032.1 (nhánh `feat/T-032.1-titles-list`, worktree `T-032`).
