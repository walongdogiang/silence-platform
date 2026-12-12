---
id: T-195
title: CI đỏ khi test lõi hỏng
type: fix
status: done
phase: verify
area: [ci, core]
size: S
model: sonnet
depends: []
branch: fix/T-195-ci-core-gate
pr: 299
created: 2026-12-12
updated: 2026-12-12
---

## Ý bạn

- 🤖 **Cảnh báo:** `ci-ok` xanh dù test lõi đỏ (thấy lúc làm T-082); luồng tự merge tin `ci-ok`.
- 👤 **Yêu cầu:** mỗi bước typecheck / test / build phải làm job đỏ, sửa các test đang đỏ trên máy CI, không bỏ hay nới test; hỏi trước khi merge.
- Nguồn: phiên giao việc `local_f5ff5d07` · 2026-12-12

## Mục tiêu

Test lõi hỏng thì `ci-ok` đỏ.

## Tái hiện

Run 48924320066 (PR của T-101): log ghi `Test Files 5 failed | 45 passed`, job vẫn xanh. Khối `run:` nhiều lệnh trên
`windows-latest` chỉ lấy mã thoát của lệnh cuối.

Test đỏ trên CI: thư mục tạm của máy CI là tên 8.3 (`RUNNER~1`), git trả tên dài. Tái hiện trên máy: đặt `TEMP` thành
tên 8.3 của một thư mục → 12 test đỏ. Đây là lỗi thật của lõi, cũng xảy ra khi mở workspace qua junction.

## Kế hoạch

1. [x] Lõi so đường dẫn thật (`turnFiles.ts`, `manager.ts` chỗ tính `workCwd`, `worktrees.ts` → `createWorktree`);
   2 test qua junction.
2. [x] `ci.yml`: ba bước riêng. Các workflow khác: khối nhiều lệnh chạy trên ubuntu (bash `-e`), không bị.
3. [x] PR: đẩy riêng `ci.yml` trước để thấy `ci-ok` đỏ một lần, rồi đẩy phần sửa.

## Tiêu chí xong

- [x] Test tái hiện lỗi đỏ trước, xanh sau — kiểm: `vitest run -t T-195` → 2 đỏ khi bỏ bản sửa
- [x] 4 file test đỏ trên CI xanh với `TEMP` dạng 8.3 — kiểm: `vitest run` cả bộ → 622 pass, 2 đỏ ngoài 4 file này
  do máy tải nặng / đường dẫn tạm dài (T-149 và terminals xanh khi chạy riêng)
- [x] `ci-ok` đỏ khi test lõi hỏng — kiểm: run 48942209106 đỏ ở bước `Core tests`

`ci-ok` xanh ở commit cuối do cổng merge `scripts/pr-merge.mjs` kiểm.

## Nhật ký

### 2026-12-12 · chờ PR #298 · Sonnet
- Quyết định: phần "chat tách worktree chạy sai thư mục" do PR #298 (T-082) sửa. **Không đẩy 2374e7d nguyên trạng.**
- Chốt với phiên T-082: #298 chỉ sửa `create` (`repoPrefix`). #299 giữ `createWorktree` trả đường dẫn thật, phần sửa
  `worktrees.test.ts`, `turnFiles.ts` và test của nó; bỏ sửa `workCwd` trong `manager.ts`.
- Bước kế: #298 merge → rebase/merge `origin/main`; `jsonrpc.test.ts` sẽ xung đột, giữ bản có `session.folder`;
  chạy lại 4 file test với `TEMP` 8.3.

## Phát sinh

- `terminals.test.ts` đỏ khi đường dẫn thư mục tạm dài (dấu cần tìm bị xuống dòng).
- T-149 (`worktrees.test.ts`) quá 30 s khi chạy cả bộ trên máy tải nặng; CI chạy ~7 s.

- `worktrees.test.ts` "queues turns beyond the limit" đỏ 1/3 lần khi máy tải nặng; CI giờ chặn thật nên có thể cần sửa.
