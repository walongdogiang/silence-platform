---
id: T-209
title: AI phụ theo chế độ quyền, luật và taint hiện tại của chat cha
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-209-child-permissions
pr: 314
created: 2026-12-13
updated: 2026-12-13
---

## Mục tiêu

AI phụ (`delegate`, review tự động) quyết định quyền theo trạng thái **hiện tại** của chat cha, không theo bản chụp lúc nó bắt đầu. Phát sinh T-205.

## Tái hiện

`SessionManager.sideView` chép nông chat cha (`{ ...s }`) lúc AI phụ bắt đầu; T-205 chỉ làm `aborted`/`cardGen` đọc sống. Còn cũ:
- `permMode`: đổi Bypass → Manual giữa chừng, lệnh kế của con vẫn tự chạy.
- `rules`: luật lưu từ thẻ của con chỉ thay `rules` của bản sao; chat cha dùng luật cũ tới lượt sau.
- `tainted`: chat cha bị taint sau khi con bắt đầu, con vẫn chạy shell chỉ đọc như chưa taint.
- `remoteTurn`: cùng kiểu (không có test riêng).

## Thiết kế

- `sideView` thêm getter đọc từ chat cha cho `permMode`, `remoteTurn`; `rules` có getter + setter ghi vào chat cha; `tainted` = taint riêng của con **hoặc** của cha (setter chỉ ghi taint riêng, con không taint cha qua đường này).
- Phát hiện khi viết test: con chạy work mode Ask nên thẻ của con gần như không bao giờ cho "Luôn cho phép" (đọc ngoài thư mục và shell chỉ đọc không lưu được luật). Trường hợp thật là "Luôn từ chối" trên thẻ đọc file bí mật → test dùng trường hợp đó.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `vitest run src/delegate/delegate.test.ts -t T-209` → bỏ phần sửa: 3 đỏ (đổi chế độ treo chờ thẻ; luật: `allow` thay vì `deny`; taint: `allow` thay vì `deny`); có phần sửa: 16/16 pass cả file
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Review tự động và thẻ cũ không đổi — kiểm: `vitest run src/review/auto.test.ts src/review/autoReview.test.ts src/sessions/staleApproval.test.ts` → 48 pass
- [x] Spec quyền mục AI con ghi hành vi mới — kiểm: `pnpm check:docs`
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR

## Phát sinh

- "Luôn từ chối" trên thẻ đọc `.env` ở gốc thư mục lưu luật `Read(**)` (`permissions/rules.ts::ruleFor` lấy thư mục chứa file), tức chặn đọc mọi file trong dự án; nên lưu đúng đường dẫn file đó.

## Nhật ký

### 2026-12-13 · design → verify · Opus
- User cho chạy thẳng không qua cổng duyệt; rà bằng phản biện độc lập (subagent).
- Đã thử, bỏ: test luật bằng "Luôn cho phép" trên đọc ngoài thư mục / `git log` — thẻ của con không lưu được luật allow.
