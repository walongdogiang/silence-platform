---
id: T-183
title: Tăng tốc bộ test lõi
type: chore
status: todo
phase:
area: [core, ci]
size: M
model: sonnet
model-build:
depends: []
branch:
pr:
created: 2026-12-10
updated: 2026-12-10
---

## Ý bạn

Việc của agent chạy lâu (15–60 phút); đo log T-174, T-178, T-180 thấy mỗi lần chạy toàn bộ test lõi mất 4–5,5 phút ở máy, CI ~4 phút. Đã đổi luật cho agent không chạy toàn bộ ở máy (PR chore/core-test-scope), nhưng CI và mỗi vòng sửa CI đỏ vẫn tốn chừng đó. Muốn bộ test nhanh hơn để mọi việc ngắn lại.

## Mục tiêu

`pnpm --filter @silence/core test` dưới ~2 phút ở máy và trên CI, không bỏ test nào đang kiểm hành vi thật.

## Phạm vi

- Đo thời gian từng file test (vitest reporter có thời gian, vd `--reporter=verbose` hoặc JSON), tìm vài file chiếm phần lớn.
- Số liệu đã có: `vitest related src/sessions/manager.ts` chọn 25/51 file, 196 s; cấu hình vitest ghi test chạy git thật chậm khi máy tải nặng (T-119).
- Hướng sửa có thể: dùng chung repo git mẫu thay vì `git init` mỗi test, bỏ `sleep`/timer thật bằng fake timer, chia pool/thread hợp lý.
- Ngoài phạm vi: test `*.live.test.ts` (chạy tay).
