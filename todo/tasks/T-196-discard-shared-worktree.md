---
id: T-196
title: Discard không xoá worktree mà chat khác đang dùng
type: fix
status: in-progress
phase: plan
area: [core, studio, docs]
size: S
model: sonnet          # nguyên nhân đã tái hiện bằng test
depends: []
branch: fix/T-196-discard-shared-worktree
pr:
created: 2026-12-12
updated: 2026-12-12
---

## Ý bạn

- 👤 **Yêu cầu:** Discard trên chat có worktree không được xoá thư mục mà chat khác đang làm việc; hỏi trước khi chốt hành vi.
- Nguồn: chat cha `local_f5ff5d07` (phát hiện khi làm T-082) · 2026-12-12

## Mục tiêu

Bấm Discard không làm mất việc chưa commit của chat khác dùng chung thư mục, và thẻ gộp nói vì sao.

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `fork`, `worktreeDiscard`, `tidyWorktree`
- `apps/studio/src/renderer/App.tsx` → `discardWorktreeHere` (lỗi của lõi đã hiện sẵn trên thẻ qua `setWtOutcome`)

## Tái hiện

Chat tách worktree → sửa file → fork → Discard ở chat gốc.
**Mong đợi:** thư mục còn. **Thực tế:** thư mục và nhánh bị xoá, chat fork mất việc.

## Câu hỏi mở

- [ ] Worktree dùng chung thì Discard làm gì: a) từ chối (khuyến nghị), b) chỉ tách chat này ra, c) cảnh báo rồi vẫn cho xoá.

## Kế hoạch

(Theo phương án a.)

1. [x] Test đỏ trong `packages/core/src/worktrees/worktrees.test.ts` — đỏ: thư mục bị xoá.
2. [ ] `manager.ts`: một hàm chung tìm chat khác dùng worktree cho `tidyWorktree` và `worktreeDiscard`; discard từ chối **trước** khi đóng chat, nêu tên chat kia.
3. [ ] Test: từ chối từ cả chat gốc và chat fork; xoá chat kia rồi thì Discard chạy.
4. [ ] Spec `docs/frontend/chat.md` và kiểm thẻ gộp trên Studio.

## Tiêu chí xong

- [ ] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/worktrees/worktrees.test.ts`
- [ ] Lõi đúng kiểu — kiểm: `pnpm --filter @silence/core typecheck`
- [ ] Thẻ gộp hiện lý do, thư mục còn nguyên — kiểm: Playwright (`pnpm studio:e2e`)
- [ ] Studio đúng kiểu và test xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test`
- [ ] Spec cập nhật — kiểm: `pnpm check:docs`
