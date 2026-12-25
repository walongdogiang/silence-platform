---
id: T-331
title: Claude trong 5ilence dùng model mới như CLI trên máy
type: chore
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
- 🤖 **Cảnh báo:** chọn Opus trong 5ilence ra Opus 5.5, Sonnet ra 5.5; CLI trên máy user có Opus 5.6 và Sonnet 5.6.
- 🤖 **Đề xuất:** a) nâng Agent SDK và thêm lời nhắc khi nó cũ hơn CLI trên máy (khuyến nghị); b) chạy bằng `claude.exe` của user; c) giữ nguyên.
- 👤 **Chọn:** đưa việc này vào `todo/` ("Bốn việc đầu"); phương án vẫn duyệt ở cổng.
- Nguồn: nghiên cứu [T-330](archive/T-330-native-parity.md) · 2026-12-25

## Mục tiêu

Chọn Opus hay Sonnet trong 5ilence thì được đúng đời model mà CLI `claude` trên cùng máy đang có, và lần sau SDK tụt lại thì có người biết.

## Phạm vi

**Làm:** nâng `@anthropic-ai/claude-agent-sdk`, chạy lại các test live của adapter Claude, một cách nhận ra SDK đã cũ hơn CLI trên máy.
**Không làm:** đổi model mặc định của chat, thêm tính năng mới của Claude Code.

## Đọc trước

- `packages/core/package.json` (khoá `0.3.327`), `backends/claude/index.ts` → `SDK_VERSION`, `options()`; `toolMap.ts` → `DISALLOWED`, `MAP` (công cụ mới của preset phải có dòng).
- `docs/adapters/claude-sdk.md` → Tiến trình ("đặt lịch nâng định kỳ", chưa làm), Kết quả spike.

## Bối cảnh

- Đo 2026-12-25, cùng tài khoản, `supportedModels()`: Claude Code 2.1.327 (kèm SDK) → Opus 5.5, Sonnet 5.5; CLI 2.1.354 → Opus 5.6, Sonnet 5.6. npm đang có SDK 0.3.358 (kèm 2.1.358), chưa thử.
- Phương án b: SDK cũ chạy với `claude.exe` của user trả lời được các lệnh hỏi danh sách, chưa thử cả lượt. Rủi ro: CLI tự cập nhật thì hook chặn lệnh chưa được kiểm với bản đó.
- `pnpm-lock.yaml` nằm trong `highRiskPaths`: merge cần user duyệt ở cổng.

## Câu hỏi mở

- [ ] Nhắc SDK cũ ở đâu: test, CI hay trong Studio.
- [ ] Truyền tên đầy đủ `claude-opus-5-6` cho bản cũ có chạy không (chưa đo).
