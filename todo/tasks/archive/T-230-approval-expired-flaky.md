---
id: T-230
title: Test e2e approval-expired chập chờn khi máy tải nặng
type: fix
status: done
phase: verify
area: [core, agent-kit]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-230-expired-note-order
pr: PR_NUM
created: 2026-12-21
updated: 2026-12-21
---

## Ý bạn

- 🤖 **Cảnh báo:** T-228.4 gặp `approval-expired` hỏng 1 lần trong cả bộ khi máy tải nặng; chạy riêng thì qua.
- 👤 **Chọn:** làm T-230 trước (gợi ý Khuyến nghị) · 2026-12-21

## Mục tiêu

Bài kiểm `approval-expired` hết chập chờn khi máy bận, và dòng "Approval expired" luôn hiện khi lượt kết thúc với thẻ còn chờ.

## Thiết kế

**Nguyên nhân thật (khác điều nghi ban đầu):** AI giả (`fakeClaude.ts`, kịch bản `cli-crash`) chờ 500 ms xem lệnh hỏi đầu có bị dừng mềm để chuyển worktree (T-228) không. Máy bận thì lõi trả lời muộn hơn 500 ms, AI giả tưởng thẻ đang chờ, đếm 3 giây rồi chết khi thẻ chưa từng hiện: chat chỉ có lỗi, không thẻ, không dòng ghi chú. Cùng bài kiểm ở 4 luồng: code gốc hỏng 9/10, chỉ sửa thứ tự sự kiện hỏng 7/10, nới cửa sổ lên 4 giây qua 10/10.

**Đã chốt:**
- `fakeClaude.ts`: `SPLIT_ANSWER_MS = 4000` thay 500 ms (chỉ chậm hơn khi thẻ thật sự chờ).
- Lõi: `finishTurn` gửi `done` **trước**, rồi mới `permission_expired` / `question_resolved` của thẻ còn chờ (`cancelPending` + `announceClosed`). Trước đó Studio nhận sự kiện đóng thẻ trước `done`; nếu React vẽ lại giữa hai tin thì `done` không thấy thẻ và mất dòng "expired". Đây là lỗi thật nhưng không phải nguyên nhân của lỗi chập chờn; test lõi đỏ trước, xanh sau.

**Đã thử, bỏ:**
- Đồng bộ `permsRef`/`questionsRef` lúc đặt state ở `App.tsx`: chỉ là suy đoán, không chữa được lỗi chập chờn (vẫn hỏng 8/10 ở 4 luồng), nên gỡ ra.
- Studio tự nhớ thẻ vừa đóng để ghi chú khi `done`: sai với thẻ hết đếm ngược giữa lượt.

## Kế hoạch

1. [x] Test lõi đỏ: `done` đứng trước `permission_expired` / `question_resolved` (`staleApproval.test.ts`).
2. [x] `manager.ts`: tách `denyPending` thành `cancelPending` + `announceClosed`; `finishTurn` tự gửi `done` rồi đóng thẻ.
3. [x] `fakeClaude.ts`: `SPLIT_ANSWER_MS`.
4. [x] Docs: `protocol.md`, `codemap.md`, `testing-e2e.md`.

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/staleApproval.test.ts` → 2 đỏ (`done` ở vị trí 4, đóng thẻ ở vị trí 3), sau sửa 7 pass
- [x] Typecheck lõi và Studio — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .` → sạch
- [x] Test các bên dùng sự kiện này — kiểm: `vitest run src/sessions/staleApproval.test.ts src/sessions/pendingCards.test.ts src/api/remote.test.ts src/testing/fakeClaude.test.ts` → 46 pass
- [x] `approval-expired` hết chập chờn — kiểm: `playwright test --project=fake e2e/approval-expired.spec.ts --repeat-each=10 --workers=4` → 10/10 (code gốc 9/10 hỏng)
- [x] Cả bộ e2e qua — kiểm: `pnpm studio:e2e` → 45 pass
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK
- [ ] Toàn bộ test lõi xanh — kiểm: `ci-ok` của PR

## Phát sinh

- Chạy `--workers=4` không phải cấu hình của repo (`workers: 1`); dùng làm thử tải thôi.

## Nhật ký

### 2026-12-21 14:00 · xong · Opus/Sonnet
- Quyết định: gỡ thay đổi `App.tsx` (đồng bộ ref) vì không chữa được lỗi chập chờn, chỉ là suy đoán.
- Phát hiện: nguyên nhân thật nằm ở cú chờ 500 ms của AI giả, có từ T-228; ảnh chụp trang lúc hỏng (có lỗi, không thẻ, không ghi chú) chỉ ra điều đó.
