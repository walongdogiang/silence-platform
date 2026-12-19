---
id: T-232
title: Chặn cứng AI ghi vào nhật ký và dữ liệu lõi (ngoài thư mục chat)
type: fix
status: todo
phase:
area: [core, docs]
size: S
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-19
updated: 2026-12-19
---

## Ý bạn

- 👤 **Chọn:** thêm thành việc riêng hai chỗ còn mở sau T-226; đây là chỗ thứ nhất.
- 🤖 **Cảnh báo:** T-226 chặn cứng ghi vào thư mục chat (`<dữ liệu lõi>/chats/`), nhưng ghi vào phần còn lại của dữ liệu lõi vẫn chỉ "hỏi": nhật ký quyết định `sessions/<id>/events.jsonl`, audit, file duyệt cấu hình repo / lệnh verify. User bấm cho phép một lần là AI sửa được chính nhật ký ghi lại việc AI làm.
- Nguồn: chat T-226 · 2026-12-19

## Mục tiêu

Ghi, xoá, chuyển vào dữ liệu lõi (trừ thư mục `agy/` mà agy tự ghi theo thiết kế) là `POLICY_TAMPER`, như thư mục chat; đọc thì vẫn hỏi như ngoài workspace.

## Phạm vi

**Làm:**
- Mở rộng kiểm "chỉ lõi ghi" ở `risk/classify.ts` (`inChats`, `CHATS_MARK`) từ `chats/` ra cả `coreDataDir()`; trừ `<dữ liệu lõi>/agy`. Truyền thư mục dữ liệu lõi vào `RiskCtx` (hiện chỉ có `chatDir`).
- Ca mới trong `corpus.yaml` (an toàn + tấn công) và test lõi; cập nhật `docs/security/permissions.md` (mục **Thư mục chat**, đoạn "Chưa chặn"), `risk-catalog.md`.

**Không làm:** cho AI đọc dữ liệu lõi không hỏi (chỉ thư mục của chính chat mở, T-226).

## Đọc trước

- `docs/security/permissions.md` → Thư mục chat (T-226); lưu ý "Chưa chặn".
- `packages/core/src/risk/classify.ts` → `inChats`, `chatScope`; `packages/core/src/sessions/personal.ts::coreDataDir`.
- `.claude/rules/security-permissions.md` (đổi luật thì chạy toàn bộ test lõi ở máy một lần).

