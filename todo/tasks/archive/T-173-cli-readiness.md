---
id: T-173
title: Kiểm AI sẵn sàng trước khi giao việc / review
type: feature
status: done
phase: verify
area: [core, studio]
size: S
model: opus
model-build: sonnet
depends: []
branch: feat/T-173-cli-readiness
pr: 274
created: 2026-12-09
updated: 2026-12-10
---

## Ý bạn

- 🤖 **Đề xuất:** từ ShanFlow: phân biệt AI chưa cài, chưa đăng nhập, hết quota, báo lý do rõ thay vì lỗi chung (2026-12-09)
- 👤 **Chọn:** làm T-173, tự rà đề xuất rồi tự làm tới merge, không hỏi
- Nguồn: chat «task tiếp theo» · 2026-12-10

## Mục tiêu

Khi một AI phụ (reviewer tự động, AI con của `delegate`) không chạy được vì chưa cài, chưa đăng nhập hay hết quota, app nói đúng lý do và lần sau bỏ qua AI đó trước khi chạy (không tốn lượt review trong ngày, không chờ khởi động), thay vì lỗi chung "error".

## Phạm vi

**Làm:** lõi phân loại lỗi AI phụ (`not_installed`, `login`, `quota`); nhớ 5 phút AI chưa cài / chưa đăng nhập; review bỏ qua trước khi chạy; `delegate` từ chối ngay với lời rõ khi AI đã biết là không chạy được (kể cả hết quota, kèm giờ hồi); thẻ review hiện lý do mới.
**Không làm:** kiểm chủ động bằng lệnh `--version` / gọi thử; chat chính (đã có thẻ lỗi riêng); sửa luật đoán lỗi đăng nhập của agy.

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `runSide`, `maybeReview` (vòng chọn reviewer), `runDelegate`, `noteQuota` / `outOfQuota`, `mapEvent` case `turn.end`.
- `apps/studio/src/renderer/reviewView.ts` → `reviewReason`; `i18n.ts` khoá `review.why.*`.
- Spec: `docs/adapters/protocol.md` (sự kiện `review`), `docs/frontend/chat.md` (thẻ review).

## Thiết kế

- **Đã chốt:** phân loại theo tín hiệu có sẵn của adapter, không đoán theo chữ: `start` ném `CliNotFoundError` (Codex, agy) → `not_installed`; sự kiện `error` mã `auth_required` → `login`; quota như T-133. Nhớ `not_installed` / `login` 5 phút (`unready`), xoá sớm khi một lượt chat chính của AI đó xong `completed`.
- **Đã thử, bỏ:** nhớ tới khi có lượt thành công (không hạn) — AI chỉ dùng làm reviewer sẽ bị bỏ mãi; kiểm chủ động trước mỗi lần (`codex --version`) — tốn thời gian mỗi review, không biết đăng nhập.
- Rủi ro chấp nhận: luật đoán `auth_required` của agy rộng (`/auth/`) có thể nhận nhầm → bỏ agy 5 phút; chỉ ảnh hưởng AI phụ, chat chính vẫn chạy và xoá nhớ.
- Ràng buộc: lý do mới chỉ thêm giá trị vào `reason` (chuỗi) — thẻ cũ / UI cũ hiện chuỗi thô, không vỡ.

## Kế hoạch

1. [x] `CliNotFoundError` trong `backends/types.ts`; Codex, agy ném nó khi CLI không có · kiểm: test adapter hiện có xanh
2. [x] `runSide` reject `SideFailure(reason)`; `unready` + `noteUnready`; xoá ở `turn.end` completed · kiểm: test mới `autoReview.test.ts`
3. [x] Review: bỏ qua trước khi chạy (`not_installed` / `login`), lỗi khi chạy ghi đúng lý do · kiểm: test mới
4. [x] `runDelegate`: AI đã biết không chạy được → lỗi ngay, lời rõ, không tính lượt giao · kiểm: test mới
5. [x] Studio: `reviewReason` + i18n `review.why.not_installed` / `login` · kiểm: `ReviewCard.test.tsx`
6. [x] Docs: `protocol.md`, `chat.md`, comment `ReviewerState` · kiểm: `pnpm check:docs`

## Tiêu chí xong

- [x] Reviewer chưa cài / chưa đăng nhập: thẻ ghi lý do đúng; lần review sau trong 5 phút bỏ qua trước khi chạy, không tính lượt trong ngày — kiểm: `vitest run src/review/autoReview.test.ts` → 23 pass (test T-173 mới)
- [x] `delegate` tới AI đã biết hết quota / chưa cài / chưa đăng nhập: lỗi ngay, lời nêu lý do — kiểm: `vitest run src/delegate/delegate.test.ts` → xanh (test T-173 mới); cùng codex/agy test: 85 pass
- [x] Typecheck lõi + Studio xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .` → sạch
- [x] vitest Studio xanh — kiểm: `pnpm --filter @silence/studio test` → 507 pass
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 30 file
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR #274
- [ ] (user) Gỡ đăng nhập Codex, đặt Codex làm reviewer, sửa file: thẻ review ghi "this AI is not logged in"

## Nhật ký

### 2026-12-10 · design → build · Opus
- Quyết định: tự rà đề xuất theo yêu cầu user, không qua cổng duyệt (user cho tự làm tới merge).
- Phát hiện: Claude báo `auth_required` cả khi dùng nguồn đăng nhập khác gói thuê bao → thẻ ghi "not logged in", hơi lệch chữ, chấp nhận.

## Phát sinh

- Luật đoán lỗi đăng nhập của agy (`/auth/` trong `agy/index.ts`) rộng, có thể nhận nhầm → bỏ agy làm AI phụ 5 phút.
