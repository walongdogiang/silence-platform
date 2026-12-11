---
id: T-167
title: Dọn worktree sau khi merge (gộp T-168)
type: chore
status: done
phase: verify
area: [agent-kit]
size: S
model: sonnet
branch: chore/T-167-worktree-cleanup
pr:
created: 2026-12-12
updated: 2026-12-12
---

## Ý bạn

- 👤 **Chọn:** gom T-167 + T-168, agent tự rà đề xuất (skill `phan-bien`) rồi làm, tự merge, tự bật Auto-fix, tự dọn worktree và pull main.
- Nguồn: chat «/todo task tiếp theo» · 2026-12-12

## Mục tiêu

Worktree của việc đã merge tự được dọn: luật cũ ("không có commit ngoài origin/main") không bao giờ đạt với squash merge (T-167), và `pr-merge.mjs` chạy trong worktree thì bỏ qua xoá (T-168).

## Thiết kế

**Đã chốt:** `scripts/worktree-clean.mjs`: dọn khi sạch + (không commit ngoài main và chủ đã im, **hoặc** đầu nhánh == `headRefOid` của PR đã MERGED) + không phải thư mục chính / thư mục phiên đang đứng / việc hay chat khác giữ. `pr-merge.mjs` gọi nó cho nhánh PR sau merge; phiên đang đứng trong worktree thì dọn lại từ thư mục chính.
**Đã thử, bỏ:** chỉ sửa chữ trong skill (agent vẫn tự kiểm tay, dễ sai); `--force` khi xoá (mất file chưa commit).
**Phát hiện:** trên Windows `git worktree remove` gỡ đăng ký nhưng để lại liên kết `node_modules` → thư mục sót (7 cái trong `.claude/worktrees`); `fs.rmSync` xoá sạch mà không đi theo liên kết (đã thử bằng tệp mẫu).

## Tiêu chí xong

- [x] Test cho quyết định dọn (squash merge, nhánh có commit mới, chủ lạ, thư mục chính, cwd, dirty) và thư mục sót — kiểm: `node --test scripts/*.test.mjs` → 61 pass
- [x] Xoá worktree có liên kết node_modules không mất dữ liệu thật — kiểm: thử tay bằng worktree tạm + tệp mẫu → còn nguyên
- [x] Docs/rule hợp lệ — kiểm: `pnpm check:docs`, `pnpm check:rules` → OK
- [ ] (user) Lần merge kế tiếp: worktree + nhánh local tự biến mất (hoặc báo "dọn sau từ thư mục chính")

## Phát sinh

- Sổ chủ worktree (`todo-claims.json`) còn ~90 mục của worktree đã xoá: đã có T-026.
- ~60 nhánh local đã merge không có worktree vẫn nằm lại; script chưa quét nhánh mồ côi.
