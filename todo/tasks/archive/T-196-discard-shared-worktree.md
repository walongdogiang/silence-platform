---
id: T-196
title: Discard không xoá worktree mà chat khác đang dùng
type: fix
status: done
phase: verify
area: [core, studio, docs]
size: S
model: sonnet          # nguyên nhân đã tái hiện bằng test
depends: []
branch: fix/T-196-discard-shared-worktree
pr: 300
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

## Thiết kế

**Đã chốt (user, 2026-12-12):** a) Discard bị từ chối khi chat khác dùng chung worktree. Bỏ: b) chỉ tách chat này ra (file vẫn còn, chữ "Discard" gây hiểu nhầm), c) cảnh báo rồi vẫn cho xoá (vẫn mất việc).

## Kế hoạch

1. [x] Test đỏ trong `packages/core/src/worktrees/worktrees.test.ts` — đỏ: thư mục bị xoá.
2. [x] `manager.ts`: một hàm chung tìm chat khác dùng worktree cho `tidyWorktree` và `worktreeDiscard`; discard từ chối **trước** khi đóng chat, nêu tên chat kia.
3. [x] Test: từ chối từ cả chat gốc và chat fork; xoá chat kia rồi thì Discard chạy.
4. [x] Spec `docs/frontend/layout.md` và kiểm thẻ gộp trên Studio.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `vitest run` worktrees + reopen + manager → 70 pass
- [x] Lõi đúng kiểu — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Thẻ gộp hiện lý do, thư mục còn nguyên — kiểm: `playwright test discard-shared explorer-worktree` → 2 pass
- [x] Studio đúng kiểu và test xanh — kiểm: `tsc --noEmit` sạch; `pnpm --filter @silence/studio test` → 548 pass (trước rebase)
- [x] Spec cập nhật — kiểm: `pnpm check:docs` → OK

## Phát sinh

- Hộp xác nhận Discard vẫn hỏi "xoá nhánh + thư mục" rồi mới bị từ chối; có thể báo sớm trên thẻ (cần `worktree.status` trả thêm chat dùng chung).

## Nhật ký

### 2026-12-12 · verify
- Phát hiện: chat chưa được đặt tên thì thông báo ghi "untitled" (e2e bắt được) → lấy dòng đầu tin nhắn đầu.
- Phát hiện: test T-082 trong `reopen.test.ts` kỳ vọng hành vi cũ → xoá chat fork trước khi Discard.
- Phát hiện: CI trước PR #299 báo xanh dù test lõi đỏ; Discard từ chat fork vẫn xoá khi đường dẫn ghi khác cách (8.3 / junction) → so đường dẫn thật, thêm test junction (đỏ trước, xanh sau); 5 file test lõi → 103 pass.
