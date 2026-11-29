---
id: T-090
title: Bộ tra cứu tài liệu Claude Code / Agent SDK cho agent (RAG)
type: research
status: todo
phase:
area: [docs, agent-kit, core]
size: M
model: opus
model-build:
depends: []
branch:
pr:
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Muốn:** agent (Claude Code trong repo này và agent trong 5ilence) tra được tài liệu chính thức của Claude (code.claude.com/docs: CLI, desktop, Agent SDK TypeScript…) mà không phải đọc cả trang dài ~100k–340k ký tự.
- 👤 **Lý do:** tra rewind/fork phải đọc từng khúc trang TypeScript và desktop, sót thông tin, kết luận sai (desktop có nút "Rewind to here" mà tài liệu đọc được không nhắc).
- 👤 **Muốn:** "bộ này để agent tra cứu và tham khảo cho các tính năng của tôi chạy đúng ý nghĩa và logic của nó nhất có thể, có thể tham khảo các chức năng của claude".
- 👤 **Yêu cầu:** pha design, chưa code; đưa a/b/c theo bản nhỏ nhất trước; dừng ở cổng duyệt chờ chọn.
- Nguồn: chat thêm việc T-090 · 2026-11-30

## Mục tiêu

Agent tra đúng đoạn tài liệu Claude cần (vd rewind, fork, session, hook) trong vài lệnh, không đọc cả trang, để tính năng 5ilence bám đúng ý nghĩa và logic của tính năng tương ứng ở Claude Code / desktop / Agent SDK. Opus vì là thiết kế nguồn dữ liệu + cách agent gọi, ảnh hưởng cả kit lẫn lõi.

## Phạm vi

**Làm (pha design):**
1. Kiểm nguồn: code.claude.com có `llms.txt` / `llms-full.txt` hoặc bản `.md` từng trang không; dung lượng; cập nhật bao lâu một lần.
2. Phương án a/b/c, bản nhỏ nhất trước, ví dụ:
   - **a)** tải tài liệu dạng `.md` về thư mục cục bộ, chia theo mục, agent tìm bằng `rg` + một skill/lệnh tra cứu;
   - **b)** như (a) thêm chỉ mục embedding cục bộ (không dịch vụ trả phí);
   - **c)** MCP server tra cứu tài liệu có sẵn (nếu có bản chính thức).
   Mỗi phương án: chi phí, độ tươi, cách cập nhật, agent gọi thế nào (Claude Code trong repo và agent trong 5ilence).
3. Cách dùng để đối chiếu tính năng: khi làm một tính năng mô phỏng Claude (rewind, fork, session…), agent tra tài liệu tương ứng trước và ghi nguồn vào file task.
4. Dừng ở cổng duyệt, chờ user chọn.

**Ràng buộc:**
- Repo public: KHÔNG commit nội dung tài liệu của Anthropic vào repo; để ngoài repo hoặc thư mục bị gitignore.
- Dùng cá nhân, không thêm dịch vụ trả phí.
- Kit đóng băng tới khi T-033 xong: phương án cần sửa skill / `CLAUDE.md` / `AGENTS.md` thì ghi rõ và hỏi.

**Không làm:** code trước cổng duyệt; tra tài liệu ngoài Claude/Anthropic.
