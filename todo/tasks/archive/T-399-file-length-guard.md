---
id: T-399
title: Chặn file code đã quá dài tiếp tục dài thêm
type: chore
status: done
phase: verify
area: [ci, agent-kit]
size: S
model: sonnet
model-build: 
effort:
effort-build:
depends: []
branch: chore/T-399-file-length-guard
created: 2026-12-29
updated: 2026-12-29
---

## Ý bạn

- 👤 **Hỏi:** `manager.ts` 5.902 dòng, `App.tsx` 4.138 dòng thì nên làm thế nào, và "tại sao AI lại để file dài như vậy".
- 🤖 **Trả lời:** mỗi chat chỉ lo việc của mình và thêm vào chỗ có sẵn; không có luật hay bước kiểm nào chặn, nên file dài dần qua hơn 130 commit.
- 🤖 **Đề xuất:** chặn dài thêm trước (việc này, làm sớm), rồi tách dần sau T-372 (T-400).
- 👤 **Chọn:** thêm cả hai vào todo.
- Nguồn: chat «Hạn mức sử dụng 5 giờ» · 2026-12-29
- 👤 **Chọn (2026-12-29, lúc lập kế hoạch):** áp cho mọi file code; mỗi PR được thêm tối đa 10 dòng vào file quá ngưỡng; bật sau khi PR #656 merge. Duyệt kế hoạch cùng ngày.

## Mục tiêu

File code đã quá 2.000 dòng thì không dài thêm được nữa; chức năng mới phải nằm ở file riêng. Đo 2026-12-29: `sessions/manager.ts` 5.902, `renderer/styles.css` 4.427, `App.tsx` 4.138, `i18n.ts` 2.088.

## Phạm vi

**Làm:** bước kiểm trong CI so số dòng với nhánh đích; một dòng luật trong `AGENTS.md`; test cho script.
**Không làm:** tách file có sẵn (T-400).

## Thiết kế

- Đỏ khi `dòng mới > max(2000, dòng cũ + 10)`; file mới có dòng cũ = 0. Không có cách khai báo để vượt.
- PR gỡ (`revert/<sha>`) được trả thêm đúng số dòng `<sha>` đã bớt: không có thì gỡ một lần tách file làm `ci-ok` đỏ và kẹt `main`. Script chỉ tin tên nhánh: so nội dung đúng từng byte sẽ chặn cả lần gỡ hợp lệ có sửa xung đột.
- Script nằm trong `highRiskPaths`, để PR tự nới luật không tự merge được.
- Chi tiết: `docs/ci.md`, job `long-files`.

## Tiêu chí xong

- [x] Thêm 11 dòng vào file quá ngưỡng thì đỏ, 10 dòng thì đạt. `node --test scripts/check-long-files.test.mjs` → 16/16 pass.
- [x] Đỏ đúng file trên nhánh PR #656 (trước khi nó merge): `App.tsx` 4138 → 4207, `i18n.ts` 2088 → 2103, `manager.ts` 5902 → 5973; nhánh T-399 đạt.
- [ ] PR của T-399 có job `long-files` xanh, nằm trong `ci-ok`. (CI)
- [x] `pnpm check:docs`, `pnpm check:rules` xanh (chạy bằng `node scripts/…`).

## Phát sinh

- Cho T-400: tách và chuyển file trong một PR (git không nhận ra đổi tên) sẽ đỏ; rút ngắn tại chỗ trước, chuyển sau.
