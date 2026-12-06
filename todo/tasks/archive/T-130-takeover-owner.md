---
id: T-130
title: claim --takeover chuyển cả chủ worktree
type: fix
status: done
phase: verify
area: [agent-kit]
size: S
model: sonnet
branch: fix/T-130-takeover-owner
pr: 206
created: 2026-12-06
updated: 2026-12-07
---

## Mục tiêu

`node scripts/todo-claims.mjs claim T-xxx --takeover [--force]` chuyển việc sang chat mới nhưng chủ worktree (sổ `worktrees`) vẫn là chat cũ, nên hook git chặn chat vừa nhận. Gặp khi app mở lại chat với mã phiên mới sau đổi model (T-103.7).

## Kế hoạch

1. [x] Test đỏ: `takeWorktree` (chưa tồn tại) — `scripts/todo.test.mjs`.
2. [x] `takeWorktree` trong `scripts/todo-claims.mjs` gọi `setOwner(..., transfer: takeover)`; `claim` dùng nó.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước (thiếu export), xanh sau — kiểm: `npm run test:todo` → 52 pass cùng `test:pr-merge`
- [x] `claim` thường vẫn không cướp chủ worktree của chat khác — kiểm: cùng test (nhánh `takeover: false`)

## Nhật ký

### 2026-12-07 · Sonnet
- Quyết định: chỉ `--takeover` mới `transfer`, vì cổng hoạt động (chat cũ im hoặc `--force`) đã chạy trong `claim` trước đó.
- Không kiểm: chưa chạy lệnh `claim --takeover` thật qua CLI trên hai chat; chỉ kiểm hàm.
