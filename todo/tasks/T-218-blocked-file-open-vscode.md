---
id: T-218
title: Nút Open in VS Code trên thẻ báo chặn file
type: feature
status: todo
phase:
area: [studio]
size: S
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-14
updated: 2026-12-14
---

## Ý bạn

- 👤 **Muốn:** nút "Open in VS Code" trên thẻ báo chặn file, để tự sửa giúp file agent không được đụng chỉ với một cú bấm
- Nguồn: chat thêm việc T-218 · 2026-12-14; nguyên tắc sản phẩm: agent viết code, người chỉ sửa file agent không có quyền (nói ở T-217)

## Mục tiêu

Khi agent bị chặn sửa một file (chặn cứng hoặc user từ chối), thẻ trong chat có nút mở đúng file đó trong VS Code, để user tự sửa mà không phải tìm file. Opus cho design vì cần chốt thẻ nào có nút và đường dẫn lấy từ đâu.

## Phạm vi

**Làm:** thêm `VsCodeButton` (đã có, T-165) vào thẻ quyền khi lệnh bị chặn/từ chối là thao tác trên một file trong thư mục chat; spec + test.
**Không làm:** trình soạn file trong Studio; nút cho lệnh shell không gắn với file.

## Đọc trước

- `apps/studio/src/renderer/components/PermissionCard.tsx` (mức `hard_block`, `perm.preview.path`)
- `apps/studio/src/renderer/components/VsCodeButton.tsx`, `main/vscode.ts` (đường dẫn phải nằm trong thư mục được đưa)
- `.claude/rules/frontend-shell.md` → "Open in VS Code"; thư mục file theo chat: `chatFolder.ts` (`chatDir`)

## Câu hỏi mở

- Thao tác bị chặn cứng hiện có hiện thẻ trong chat không, hay chỉ ghi lỗi? Nếu không có thẻ thì cần chỗ hiện nút.
- File bị chặn nằm ngoài thư mục chat (vd file cấu hình ở thư mục người dùng): `main/vscode.ts` từ chối; có mở hay không?
