---
id: T-352
title: Luật merge cho repo chỉ có AI viết code
type: chore
status: todo
phase:
area: [agent-kit, ci]
size: M
model: opus
model-build: sonnet
effort: high
effort-build: medium
depends: []
branch:
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 👤 **Hỏi:** chỉ có AI làm việc, người không đụng vào project và code, thì nên làm như nào.
- 🤖 **Đề xuất:** người duyệt kết quả, máy duyệt code; sửa CI cho đáng tin trước (T-324), rồi ba luật ở Phạm vi.
- 👤 **Chọn:** thêm cả ba, làm sau T-324.
- 👤 **Muốn:** con người "chỉ có duyệt và đưa ý tưởng"; đừng áp "mọi ràng buộc khó khăn của con người" vào đây, vì AI đã giải quyết được (viết code, ngôn ngữ khó viết).
- Nguồn: chat chốt đợt `/sprint` T-327.6 + T-280.12 (phiên `ab45783c`) · 2026-12-26

## Mục tiêu

User không phải duyệt thứ họ không đọc (kích thước diff). Máy và AI độc lập giữ chất lượng code; `main` không chồng thêm lỗi lên lỗi.

## Phạm vi

**Làm:**
1. **PR lớn:** vượt `maxFilesAutoMerge` / `maxLinesAutoMerge` thì một AI chưa tham gia viết soát, ưu tiên khác hãng; đạt thì tự merge, không hỏi user. Giờ `pr-merge.mjs` trả exit 2 để hỏi.
2. **`main` đỏ:** `pr-merge.mjs` ngừng merge PR code, chỉ cho qua PR sửa chính lỗi đó. Giờ chỉ cảnh báo (`mainCiWarning`).
3. **Hỏng thì gỡ trước:** PR làm `main` hỏng thì tự mở PR revert, sửa sau ở PR khác.

**Không làm:** bỏ bước hỏi user với `highRiskPaths`, xoá dữ liệu, nới quyền hay bảo mật, tốn nhiều tiền, đổi hành vi sản phẩm.

## Đọc trước

- `scripts/pr-merge.mjs` (`mainCiWarning`, `needsUser`), `scripts/pr-merge.test.mjs`, `.claude/git-policy.json`.
- `AGENTS.md` → Tự chủ, Quy trình Git; `.claude/skills/task-git/SKILL.md` → Merge.
- Các file này gần như đều nằm trong `highRiskPaths`: cổng duyệt phải kể tên từng file.

## Câu hỏi mở

- [ ] Ghi kết quả soát ở đâu để script kiểm được, thay vì tin lời agent viết PR?
- [ ] AI soát hết hạn mức thì chờ hay dùng hãng khác?
- [ ] Đỏ do test chập chờn thì phân biệt với hỏng thật thế nào, để không revert nhầm? Phụ thuộc kết quả T-324.
- [ ] User duyệt ở chat điều phối của `/sprint` nhưng chế độ Auto của Claude Code chặn chat con chạy `pr-merge.mjs --user-approved` (PR 562, 2026-12-26): nó không thấy lời duyệt đó. Để chat điều phối merge, hay hỏi thẳng user ở chat con ngay từ đầu? Không lách bộ kiểm.
