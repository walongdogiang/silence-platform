---
id: T-375
title: Sửa bốn lỗi của cổng merge PR
type: fix
status: todo
area: [agent-kit]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-375, T-371, T-360, T-368 vì cùng sửa một chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28

## Mục tiêu

Cổng merge xét đúng lượt CI mới nhất, báo đúng nguyên nhân khi AI soát hỏng, cho PR gỡ lỗi đi qua và dừng hỏi user khi soát quá 2 vòng. `scripts/pr-merge.mjs` và `scripts/pr-review.mjs` thuộc `highRiskPaths`: gộp để user duyệt một lần.

## Phạm vi

### T-375

`scripts/pr-merge.mjs` đọc check `ci-ok` đầu tiên (`find`, dòng 64, 94, 145) thay vì mới nhất: một commit có hai lượt CI (đóng rồi mở lại PR) thì lượt cũ đỏ chặn merge dù lượt mới xanh. Gặp thật ở PR #595, 2026-12-27; `otherChecks` đã xét lần mới nhất, dùng lại cách đó · model: sonnet

### T-371

`scripts/pr-review.mjs` báo sai nguyên nhân khi AI soát hỏng: in cảnh báo "workspace has not been trusted" từ stderr, che mất lỗi thật trong stdout (2026-12-27: Claude Code hết hạn đăng nhập, PR #585 soát hỏng 2 lần). In lỗi trong stdout trước, và nói rõ khi cần `claude auth login` · model: sonnet

### T-360

Hai lỗi nhỏ AI soát thấy ở cổng merge (T-352, PR 567): (1) hai commit cùng làm hỏng `main` ở hai job khác nhau thì gỡ từng cái đều bị chặn (`provesFix` đòi mọi job đỏ phải xanh), cần cho PR gỡ qua khi nó sửa đúng phần của mình, hoặc hướng dẫn sửa cả hai trong một PR; (2) `gh pr merge` merge xong mới lỗi thì nhánh trên GitHub có thể còn mà script vẫn in "xoá nhánh" · model: opus

### T-368

Cổng merge phải thật sự dừng hỏi user khi quá 2 vòng soát còn lỗi nặng: giờ `pr-review.mjs::verdict` chỉ xét commit cuối, nên chat sửa rồi push tiếp thì script soát lại như thường và không ai được hỏi (PR 581: ít nhất 7 vòng, vòng 3–5 không hỏi). Cách sửa: từ vòng thứ 3, commit mới cũng bị giữ tới khi user cho sửa tiếp hoặc nhận lỗi còn lại; ghi rõ trong `task-git` và `sprint`. Phát sinh T-351.5, user chọn 2026-12-27 · model: opus
