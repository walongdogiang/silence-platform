---
id: T-152
title: Trình duyệt cho agent trong Studio (kiểm web app / app Electron của project)
type: feature
status: todo
phase:
area: [core, studio, docs]
size: L
model: opus
depends: [T-151]
created: 2026-12-08
updated: 2026-12-08
---

## Ý bạn

- 👤 **Hỏi:** app AI coding có Playwright thì có thao tác được trên project của tôi không, hay phải cài vào từng project.
- 🤖 **Trả lời:** kiểm nhanh khi đang code thì công cụ nằm trong app, không cài vào project; bộ test lâu dài mới cài vào project.
- 👤 **Chọn:** "A trước, B thiết kế" — việc này (B) chỉ viết đề xuất, chưa code.
- Nguồn: chat «T-112 Claude deny interrupt» (`local_1063f3ec`) · 2026-12-08

## Mục tiêu

Agent trong Studio (Claude, Codex, agy) tự mở web app hoặc app Electron của project, bấm thử, đọc lỗi console, chụp ảnh — mà không phải cài gì vào project. Model `opus`: quyết định kiến trúc + luật quyền.

## Phạm vi

**Làm (khi tới lượt):** pha design chốt phương án, rồi tách việc con.
**Không làm:** điều khiển app native ngoài trình duyệt/Electron.

## Đọc trước

- Luật rủi ro có sẵn: `LOCAL_BROWSER` / `BROWSER_NOT_LOCAL` ở `packages/core/src/risk/classify.ts` (khoảng dòng 122-133), `packages/core/policy/default_policy.yaml`, `docs/security/risk-catalog.md`.
- Sự kiện `browser` trong protocol `packages/protocol/src/index.ts`; tab Browser `apps/studio/src/renderer/browserView.ts`, nhãn bước `apps/studio/src/renderer/chatMeta.ts`.
- Kênh công cụ lõi: Claude `packages/core/src/backends/claude/coreTools.ts` (SDK MCP `silence`), Codex `dynamicTools` (`backends/codex/index.ts`), agy gửi `mcpServers: []` (`backends/agy/index.ts`).
- Lịch sử: công cụ `browser_*` cũ chạy Playwright trong Engine Rust, bỏ ở T-035 (`docs/threat-model.md`, `docs/adapters/migration.md`).

## Thiết kế

Phương án (chưa chốt):
- **a) Lõi chạy Playwright, đưa `browser_open/act/snapshot/screenshot/console` thành core tool cho cả 3 CLI** (Khuyến nghị): dùng lại luật rủi ro `LOCAL_BROWSER` (localhost tự chạy, trang ngoài thì hỏi), sự kiện `browser` và tab Browser đã có; một chỗ cho mọi CLI.
- **b) Cắm Playwright MCP có sẵn qua `mcpServers`:** nhanh nhất, nhưng lõi chỉ thấy `MCP_CALL` (luôn hỏi), không chấm được theo localhost; agy/Codex phải cấu hình riêng.
- **c) Chỉ cho Claude:** ít việc nhất, nhưng trái hướng đa AI (ADR 0007).

## Câu hỏi mở

- [ ] Trình duyệt: Edge có sẵn trên Windows (không tải thêm) hay Chromium do Playwright tải (~150 MB, một lần, thư mục chung)?
- [ ] Luật quyền cho thao tác trình duyệt (sửa `docs/security/` cần user duyệt); có cấm `browser_act` ở chế độ Ask/Review như catalog cũ không.
- [ ] App nặng thêm bao nhiêu khi đóng gói Playwright vào lõi.
- [ ] Tên `mcp__silence__browser_open` phải được bỏ tiền tố trước khi chấm rủi ro (`backends/claude/toolMap.ts`), nếu không sẽ thành `MCP_CALL`.
