---
id: T-102
title: Kiểm Codex app-server và agy ACP trước khi làm đa AI
type: research
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build:
depends: []
branch: docs/T-102-verify-codex-agy
pr:
created: 2026-12-03
updated: 2026-12-04
---

## Ý bạn

- 👤 **Muốn:** các AI (Claude, Codex, agy) tự giao việc cho nhau trong 5ilence; làm cả ba CLI cùng đợt.
- 🤖 **Cảnh báo:** cả thiết kế dựa vào việc lõi điều khiển và chặn được từng lệnh của Codex/agy, điều này mới thấy qua PR và SDK bên thứ ba, chưa chạy thử.
- 👤 **Chọn:** viết ADR 0007 trước, tiêu chí đầu tiên của việc đa AI là kiểm Codex và agy.
- Nguồn: chat thảo luận đa AI (side session của «5ilence chat history storage») · 2026-12-03

## Mục tiêu

Chạy thử thật `codex app-server` và `agy` qua ACP trên máy Windows của user, để biết mỗi CLI có qua được **cổng vào** của [ADR 0007](../../../docs/adr/0007-multi-ai-orchestration.md) (Decision 1) không, rồi sửa ADR và bảng "Backend sau" theo kết quả.

## Phạm vi

**Làm:** script thử nhỏ (ngoài `packages/core`, có thể bỏ sau) trả lời từng câu ở mục **Chưa kiểm** của ADR 0007:
- Codex: tên request xin duyệt theo từng loại (lệnh, sửa file, MCP, đọc); `decline` có chặn thật; lệnh chỉ đọc có bỏ qua bước duyệt không (thử `approvalPolicy` các mức); `thread/resume` sau khi tắt tiến trình; gọi được một công cụ MCP do script cung cấp (config hoặc `dynamicTools`); đăng nhập bằng tài khoản ChatGPT.
- agy: `session/request_permission` có phủ mọi lệnh sửa/chạy; chạy không có terminal trên Windows; mở lại phiên; gọi MCP ngoài.
- Ghi kết quả vào ADR 0007 (mục Chưa kiểm → Đã kiểm) và [claude-sdk.md → Backend sau](../../../docs/adapters/claude-sdk.md).

**Không làm:** adapter thật trong `packages/core` (thuộc T-103); Claude (đã có adapter).

**Cần user:** cài/đăng nhập Codex CLI và `agy` nếu máy chưa có; tự gõ `/search-claude agent sdk subscription third-party` cho phần điều khoản Claude.

## Thiết kế (kết luận)

Chi tiết từng câu: [ADR 0007 → Đã kiểm](../../../docs/adr/0007-multi-ai-orchestration.md). Script: `scripts/probes/codex-app-server.mjs`, `scripts/probes/agy-acp.mjs`, `scripts/probes/mcp-echo-server.mjs`.

- **Codex:** qua đủ cổng vào. Lõi thấy và chặn được mọi lệnh, sửa file, MCP không chỉ đọc. `delegate` làm bằng `dynamicTools`.
- **agy:** mặc định đọc/sửa file trong workspace không hỏi (thiết kế, có trong tài liệu); luật `ask`/`deny` bị bỏ qua. **Giải:** lõi chạy `agy acp --gemini-dir <thư mục lõi>` với `settings.json` `{"toolPermission":"strict"}` → mọi đọc/sửa/shell/MCP đều hỏi, từ chối chặn thật, không đụng cài đặt agy của user, đăng nhập vẫn dùng được. Thử bằng `PROBE_AGY_ARGS='["--gemini-dir","<dir>"]' node scripts/probes/agy-acp.mjs permedit|allowall`.

## Tiêu chí xong

- [x] Codex: 6 kịch bản chạy thật, có kết quả — kiểm: `node scripts/probes/codex-app-server.mjs <approvals|readonly|onrequest|resume|mcp|dynamic>` → 6/6 RESULT, decline chặn thật
- [x] agy: 6 kịch bản chạy thật, có kết quả — kiểm: `node scripts/probes/agy-acp.mjs <perm|permedit|permfs|readonly|resume|mcp>` (+ `mcp --destructive`) → 7 RESULT, sửa file không hỏi
- [x] ADR 0007 mục Chưa kiểm → Đã kiểm, bảng backend trong `claude-sdk.md` cập nhật — kiểm: đọc diff
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK, 28 file
- [x] agy: tìm cách bắt hỏi trước khi sửa file mà không đụng cài đặt của user — kiểm: `permedit` với `strict` → hỏi, từ chối thì không có file; `allowall` với `strict` → hỏi cả đọc và sửa, chấp nhận thì có file; `ask`/`deny` không có tác dụng
- [x] User duyệt kết luận (cổng duyệt) (user, chặn) — user chọn "1" 2026-12-04: duyệt + gộp 4 điểm của chat fork vào ADR 0007 (Decision 4, 7, 10)

## Nhật ký

### 2026-12-04 · design · Opus
- Quyết định: script thử ở `scripts/probes/` và commit lại, T-103 dùng lại khi viết adapter.
- Đã thử, bỏ: truyền MCP cho Codex bằng `-c` → cmd.exe làm hỏng mảng TOML khi spawn `codex.cmd`; dùng `config` của `thread/start`.
- Phát hiện: agy dừng cả lượt sau lần bị từ chối đầu tiên, nên kịch bản sửa file phải chạy riêng (`permedit`).
- Bước kế: user chọn a/b/c → ghi vào ADR, `check:docs`, PR.

### 2026-12-04 · design · Opus
- Phát hiện: agy không hỏi khi sửa file là thiết kế (tài liệu: workspace tự cho phép), luật `ask`/`deny` bị bỏ qua (báo lỗi cộng đồng 6/2026); `toolPermission: "strict"` thì hỏi đủ.
- Quyết định: cô lập bằng `--gemini-dir` thay vì sửa `~/.gemini/antigravity-cli/settings.json` của user.
- Chờ: lời nhắn từ chat fork đề nghị gộp 4 điểm review/xác minh vào ADR 0007 (`_notes/T-102-adr0007-input.md`), chưa gộp, hỏi user ở cổng.
- Bước kế: user duyệt → `check:docs`, commit, PR, merge.
