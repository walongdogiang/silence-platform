---
id: T-332
title: Ảnh gửi cho Codex và agy tới được AI
type: fix
status: done
area: [core, studio]
size: S
model: opus
model-build: sonnet
depends: []
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 👤 **Muốn:** dùng một AI trong 5ilence phải được chất lượng và sức mạnh như ở app gốc của nó, 5ilence chỉ thêm cấu hình và harness của app và của user (ý tóm lại, 2026-12-25).
- 🤖 **Cảnh báo:** dán ảnh vào chat Codex hoặc agy thì chat hiện ảnh nhưng AI không nhận được, và không có lời báo.
- 🤖 **Đề xuất:** a) gửi ảnh thật cho cả hai (khuyến nghị); b) chỉ chặn và báo.
- 👤 **Chọn:** đưa việc này vào `todo/` ("Bốn việc đầu"); phương án vẫn duyệt ở cổng.
- Nguồn: nghiên cứu [T-330](T-330-native-parity.md) · 2026-12-25

## Mục tiêu

Ảnh user dán vào chat Codex hay agy tới được AI; model không đọc được ảnh thì báo trước khi gửi, không bỏ trong im lặng.

## Phạm vi

**Làm:** adapter Codex và agy gửi ảnh; ô soạn tin báo khi model không đọc ảnh; spec adapter.
**Không làm:** gửi ảnh từ điện thoại, âm thanh.

## Đọc trước

- `backends/codex/index.ts` → `send`, `CODEX_CAPABILITIES.images`; `backends/agy/index.ts` → `send`, `prompt`, `AGY_CAPABILITIES.images`; `backends/claude/index.ts` → `send` (mẫu).
- `apps/studio/src/renderer/components/Composer.tsx` → `noVision` (bỏ qua mọi AI khác Claude).

## Tái hiện

1. Mở chat Codex (hoặc agy), dán ảnh, hỏi trong ảnh có gì.
2. Mong đợi: AI tả ảnh. Thực tế: tin của user có ảnh, AI chỉ nhận chữ.

Đo 2026-12-25 qua `CodexBackend` với API giả: request không có `input_image`. agy: đọc code, `send` chỉ gửi chữ.

## Bối cảnh

- Codex 0.178.0: `turn/start` nhận `{ type: "image", url: "data:image/png;base64,…" }`, request gửi model có `input_image` (đo).
- agy 1.6.0: khai `promptCapabilities.image`; khối `{ type: "image", mimeType, data }` trong `session/prompt` chạy, agy nói đúng màu ảnh (đo).
- Codex `model/list` có `inputModalities` cho từng model.
- Cùng sửa `backends/agy/index.ts` với T-326: làm sau khi T-326 merge, hoặc báo nhau.

## Kết quả

PR 524. Codex nhận ảnh dạng data URL, agy nhận khối ảnh ACP; model không đọc được ảnh thì ô soạn tin khoá nút gửi và lõi từ chối kèm lý do. Chạy thật mỗi CLI một lượt: đúng màu ảnh. Chưa thử trong cửa sổ Studio.
