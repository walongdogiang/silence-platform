---
id: T-133
title: AI review theo từng chat — không, một hoặc nhiều, mỗi AI một model bắt buộc
type: feature
status: todo
phase:
area: [core, studio]
size: M
model: opus
model-build:
depends: [T-132]
branch:
pr:
created: 2026-12-06
updated: 2026-12-06
---

## Ý bạn

- 👤 **Muốn:** "AI review có thể không chọn, hoặc chọn nhiều, và khi chọn AI Review nào, thì bắt buộc phải chọn model cụ thể đi kèm"; chọn theo từng chat; mặc định không chọn.
- 🤖 **Cảnh báo:** nhiều reviewer cần luật chạy và tốn quota gấp N; đề xuất song song, độc lập, gộp góp ý, người viết sửa một vòng, tối đa 3.
- 👤 **Chọn:** làm đủ, tách 3 việc · chat T-103.7 · 2026-12-06

## Mục tiêu

Mỗi chat có danh sách reviewer 0..3, mỗi dòng = AI + model (+ effort) bắt buộc. Thay cặp ghép cố định `pickReviewer` (T-103.8). Reviewer chạy song song, góp ý gộp một danh sách ghi rõ của AI nào, người viết sửa một vòng. Reviewer đang hết quota thì bỏ qua với lý do `quota` (gộp T-131).

## Phạm vi sơ bộ

**Làm:** cấu hình reviewer theo chat (lõi + Studio); `runSide` chạy đúng model đã chọn thay vì mặc định CLI; chạy song song + gộp; giới hạn quota/lượt (`MAX_DELEGATES_PER_TURN`, `DAILY_LIMIT`) xét lại; thẻ review hiện AI + model.
**Không làm:** đổi mặc định review (T-134); hội đồng AI (T-127).
