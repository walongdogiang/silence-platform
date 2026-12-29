---
id: T-399
title: Chặn file code đã quá dài tiếp tục dài thêm
type: chore
status: todo
phase:
area: [ci, agent-kit]
size: S
model: sonnet
model-build: 
effort:
effort-build:
depends: []
branch:
created: 2026-12-29
updated: 2026-12-29
---

## Ý bạn

- 👤 **Hỏi:** `manager.ts` 5.902 dòng, `App.tsx` 4.138 dòng thì nên làm thế nào, và "tại sao AI lại để file dài như vậy".
- 🤖 **Trả lời:** mỗi chat chỉ lo việc của mình và thêm vào chỗ có sẵn; không có luật hay bước kiểm nào chặn, nên file dài dần qua hơn 130 commit.
- 🤖 **Đề xuất:** chặn dài thêm trước (việc này, làm sớm), rồi tách dần sau T-372 (T-400).
- 👤 **Chọn:** thêm cả hai vào todo.
- Nguồn: chat «Hạn mức sử dụng 5 giờ» · 2026-12-29

## Mục tiêu

File code đã quá 2.000 dòng thì không dài thêm được nữa; chức năng mới phải nằm ở file riêng. Đo 2026-12-29: `sessions/manager.ts` 5.902, `renderer/styles.css` 4.427, `App.tsx` 4.138, `i18n.ts` 2.088.

## Phạm vi

**Làm:** bước kiểm trong CI so số dòng với `origin/main`: file quá ngưỡng mà dài hơn thì đỏ, kèm lời chỉ cách sửa; một dòng luật trong `AGENTS.md`; test cho script.
**Không làm:** tách file có sẵn (T-400).

## Câu hỏi mở

- [ ] Có tính `styles.css`, `i18n.ts` và file test không, hay chỉ file logic?
- [ ] Sửa lỗi gấp chỉ thêm vài dòng thì có được nới không, nới bằng cách nào để agent không lạm dụng?
- [ ] PR đang mở lúc luật có hiệu lực (vd T-372.6, PR #656) xử lý thế nào?
