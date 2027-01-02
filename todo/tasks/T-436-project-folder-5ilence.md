---
id: T-436
title: Xem có nên có thư mục .5ilence trong mỗi dự án, giữ skill, quy định và lệnh kiểm tra dùng chung cho mọi AI
type: research
status: todo
phase:
area: [core]
size: M
model:
model-build:
effort:
effort-build:
depends: [T-435]
branch:
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Muốn:** làm việc với dự án qua 5ilence thì tự tạo `.5ilence` riêng, chứa các thư mục giống trong `.claude`, `.codex`, `.agy`.
- 🤖 **Trả lời:** hiện chưa có; 5ilence chỉ đọc `.silence/verify.yaml` trong dự án nếu có, còn lại ở `~/.silence` trên máy user.
- 🤖 **Đề xuất:** không chép y nguyên từng thư mục (một skill thành 3–4 bản, dễ lệch); giữ một bản chung rồi đưa cho từng AI.
- 👤 **Chọn:** "đưa ra 1 task riêng trong todo để xem có nên làm không", làm sau T-435.
- Nguồn: chat hỏi về logic tạo worktree · 2027-01-02

## Mục tiêu

Kết luận nên hay không nên có `.5ilence/` dùng chung trong dự án; nên thì chứa gì và đưa cho từng AI thế nào. Dừng ở kết luận, không code.

## Phạm vi

**Làm:** trả lời các câu hỏi dưới đây kèm phương án a/b/c và khuyến nghị, gồm cả phương án không làm.
**Không làm:** code; worktree (T-435); hồ sơ cá nhân ở `~/.silence`.

Nháp để đánh giá:

```text
.5ilence/
  worktrees/     không commit (T-435)
  skills/        dùng chung cho mọi AI
  rules/         quy định dự án, gồm cả worktree
  verify.yaml    chuyển từ .silence/ sang
```

## Đọc trước

- `docs/adr/0004-backend-adapters.md`: cấu hình cá nhân không ghi vào repo của người khác.
- `docs/adr/0007-multi-ai-orchestration.md`: một nguồn, nhiều bản chiếu; `AGENTS.md` là nguồn của dự án.
- `packages/core/src/repoConfig/`, `packages/core/src/verify/verify.ts`, `packages/core/src/sessions/personal.ts`.

## Câu hỏi mở

- [ ] Nó thêm được gì so với `AGENTS.md` và thư mục sẵn có của từng AI?
- [ ] Từng AI đọc bản chung bằng cách nào (nối thư mục, chép, hay lõi gửi khi mở chat), và còn đúng khi chạy AI đó ngoài 5ilence không?
- [ ] Tự tạo khi mở dự án, hay chỉ khi cần? Phần nào commit, phần nào không?
- [ ] File trong repo là dữ liệu chưa tin: skill và lệnh ở đó có phải duyệt như `verify.yaml` hiện nay không?
- [ ] `.silence/` đang có thì đổi sang `.5ilence/` hay giữ cả hai?
