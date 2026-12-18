---
id: T-226
title: AI tự đọc thư mục phiên của chính chat (gốc 2, chỉ đọc)
type: feature
status: todo
phase:
area: [core, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-18
updated: 2026-12-18
---

## Ý bạn

- 👤 **Muốn:** Studio truyền cho CLI hai thư mục gốc: repo source code, và thư mục phiên (nhật ký, trao đổi, thảo luận của AI); AI nào nhảy vào chat cũng đọc được đủ nội dung.
- 🤖 **Trả lời:** hướng đúng; lõi đã ghi `chat.jsonl` và gửi kèm phần AI chưa thấy (delta). Chỗ hở: AI đọc `chat.jsonl` (ngoài workspace) bị Risk Engine gắn `FS_OUTSIDE_WS`, hỏi mỗi lần và không nhớ được "luôn cho phép".
- 👤 **Chọn:** ghi thành việc: AI tự đọc thư mục phiên của chính chat; ghi vẫn chặn; chat khác vẫn hỏi; kiểm Codex/agy.
- Nguồn: chat «bạn còn nhớ chat tôi thảo luận với bạn về chỗ chung để chat» (`local_75d27c80-406c-4014-ba80-be935a067c37`) · 2026-12-18

## Mục tiêu

Thư mục phiên (`<coreDataDir>/chats/<chat-id>/`) thành "gốc 2" thật sự: AI của chat đó đọc được mà không bật thẻ hỏi quyền, chỉ lõi ghi. Opus cho design vì đổi luật quyền (`docs/security/`).

## Phạm vi

**Làm:**
- Đọc file trong thư mục phiên của **chính chat đang chạy** → không gắn `FS_OUTSIDE_WS` (đọc an toàn, vẫn hiện trên Studio, ghi audit).
- Ghi/sửa/xoá trong thư mục phiên → vẫn chặn (chỉ lõi ghi; cân nhắc `POLICY_TAMPER` hay mã mới).
- Đọc thư mục phiên của chat khác → giữ như cũ (hỏi).
- Kiểm Codex (`app-server` sandbox) và agy (ACP) có tự chặn đọc ngoài dự án không; nếu có, khai thư mục phiên là thư mục thêm chỉ đọc (Claude: xem có cần `additionalDirectories` không).
- Cập nhật ADR 0007 (Decision 2/3: thư mục phiên = gốc 2, AI chỉ đọc), `docs/security/permissions.md`, `risk-catalog.md`, case `corpus.yaml` (safe + attack: `..`, symlink, chat khác).

**Không làm:** cho AI ghi vào thư mục phiên; bỏ delta (lõi vẫn gửi phần chưa thấy mỗi lượt).

## Đọc trước

- `packages/core/src/risk/classify.ts` → hàm phân loại đường dẫn (~dòng 280–295, `FS_OUTSIDE_WS`)
- `packages/core/policy/default_policy.yaml` → `FS_OUTSIDE_WS` (tier ask), `never_remember`
- `packages/core/src/sessions/delta.ts` → `buildDelta` (gửi kèm đường dẫn `chat.jsonl`)
- `.claude/rules/security-permissions.md` (đổi luật thì chạy toàn bộ test lõi ở máy một lần)
- Claude thêm thư mục: chưa tra → user gõ `/search-claude add-dir additionalDirectories`
