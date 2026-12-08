---
id: T-089
title: Tách worktree khi chat cũ còn sửa dở sau khi tắt app; xét dùng worktree của Claude
type: feature
status: todo
phase:
area: [core]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-11-30
updated: 2026-12-09
---

## Ý bạn

- 👤 **Hỏi:** chat A đang sửa dở một file, mở chat B cũng sửa file đó, sao B không được tạo worktree riêng? Claude desktop / CLI xử lý sao, có tận dụng được gì từ CLI không?
- 🤖 **Trả lời:** luật tách của lõi (1.11) chỉ đếm chat đang mở trong lần chạy này; tắt app thì lõi quên A nên B làm thẳng thư mục chính, chồng lên phần dở của A. Desktop và CLI không tự đoán: người dùng chọn worktree lúc mở chat (`claude -w`), và Claude nhớ chat nào thuộc worktree nào khi resume.
- 👤 **Chọn:** thêm vào Later, bước 1 nghiên cứu SDK, bước 2 vá lỗ hổng.
- Nguồn: chat làm T-032.2 · 2026-11-30

## Mục tiêu

Chat mới không bao giờ làm chồng lên phần sửa dở của một chat cũ, kể cả sau khi tắt mở lại app. Ưu tiên dùng cơ chế worktree của Claude nếu Agent SDK cho phép (ADR 0004: Claude có thì dùng và đồng bộ). `model: opus` vì là thiết kế lại luật tách worktree.

## Phạm vi

1. **Nghiên cứu (nhỏ):** Agent SDK có tuỳ chọn tạo worktree như `claude -w` không; resume có tự về đúng worktree không (SDK có lỗi khởi động `worktree_resume_refused` / `worktree_unverified` → Claude nhớ worktree của phiên). Có → để Claude tạo và nhớ worktree; lõi giữ phần quyết định tách và thẻ gộp/bỏ. Không → giữ `packages/core/src/worktrees/worktrees.ts`. Đã tra sẵn 2026-11-30: CLI có `--worktree`, tool `EnterWorktree` có trong SDK nhưng adapter đang chặn ([đối chiếu](../../docs/adapters/desktop-parity.md)).
2. **Vá lỗ hổng:** `SessionManager.create` (`packages/core/src/sessions/manager.ts`, đoạn `sharing`) chỉ xét `this.sessions` đang sống. Hướng chọn ở design:
   - Lõi nhớ chat cũ (event log) còn sửa dở chưa commit trong cùng thư mục khi quyết định tách.
   - Hoặc theo desktop/CLI: mọi chat luôn có worktree riêng, hoặc người dùng chọn lúc tạo.

3. **Thêm 2026-12-09 (phản biện worktree):**
   - Auto chỉ quyết một lần lúc tạo chat: chat A rảnh, cây sạch → chat B không tách; sau đó A chạy lại trong lúc B đang chạy → hai chat sửa chung một thư mục, diff và rewind lẫn nhau.
   - Cài đặt "Worktree mặc định: luôn tách" (giờ chọn theo từng chat, mặc định `auto`, không lưu).
   - Nút "Push nhánh + mở PR" bên cạnh Gộp (quyết định sản phẩm; push là thao tác ra ngoài).

Không làm: thẻ gộp cho chat đã mở lại, gộp báo thành công giả, nhắc PR khi gộp vào nhánh mặc định → T-166.
