---
id: T-197
title: Test lõi đỏ thất thường
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-197-flaky-core-tests
pr: 303
created: 2026-12-12
updated: 2026-12-13
---

## Ý bạn

- 👤 **Chọn:** làm T-197 tiếp theo; Opus (high) tìm nguyên nhân, Sonnet (medium) viết code.
- 👤 **Yêu cầu:** tự rà đề xuất, chưa tối ưu thì dùng `/phan-bien`, hết lỗ hổng thì tự làm.
- Nguồn: phát sinh T-195 (`todo/tasks/archive/T-195-ci-core-gate.md`) · 2026-12-13

## Mục tiêu

Từ PR #299 (T-195) test lõi hỏng là chặn merge. Ba test đỏ vì máy chậm hay đường dẫn dài, không vì code sai; sửa để chúng chỉ đỏ khi code sai.

## Phạm vi

**Làm:** 3 test ghi ở Later (dưới). **Không làm:** sửa code lõi; rà cả bộ test tìm test thất thường khác.

## Đọc trước

- `packages/core/src/worktrees/worktrees.test.ts` → "queues turns beyond the limit", "deleting a chat removes its rewind snapshots (T-149)"
- `packages/core/src/terminal/terminals.test.ts` → "Terminals (real node-pty)"
- `packages/core/src/sessions/manager.ts` → `pump`, `startTurn` (lượt xếp hàng bắt đầu sau vài thao tác file)

## Tái hiện

1. **T-149 quá 30 s.** 6 vòng lặp đốt CPU + chạy test: 32,0 s và 32,5 s (đỏ 2/2), máy rảnh 7,9 s. Test tạo 9 bản lưu rewind (3 chat × 3 loại), mỗi bản vài lệnh git.
2. **Queue.** Sau `finish(0)` test chờ cứng 20 ms rồi đòi lượt B đã gửi. B bắt đầu qua `pump` (microtask) → `startTurn` đọc `chat.jsonl`, ghi bản ghi `user`, chờ snapshot → `send`: thao tác file, máy bận (cả bộ test chạy git song song) dễ quá 20 ms. Dưới tải CPU 5/5 xanh: không tái hiện được bằng tải CPU; nguyên nhân suy từ code.
3. **Terminal.** `TEMP` dài (`…\scratchpad\a-rather-long-temp-folder-name-for-t197`): đỏ sau 90 s. PowerShell in `pwd` dạng bảng vừa 120 cột nên cắt tên thư mục thành `silence...`; test không thấy tên thư mục. Dòng prompt cũng bị ngắt dòng ở cột 120.

## Thiết kế

- **Queue:** thay `await t.tick()` bằng `vi.waitFor(() => expect(sent).toEqual(["A","B"]), { timeout: 10_000 })`: chờ đến khi B gửi, không chờ cứng. Giữ `tick` (test T-196 còn dùng, ở đó `running` đã tắt đồng bộ trong `finishTurn` nên không thất thường).
- **T-149:** thêm timeout 120 s như các test cùng nhóm (T-166, T-196); giữ nguyên nội dung test.
- **Terminal:** `cols: 120` → `500`: rộng hơn mọi đường dẫn thật (giới hạn thường 260 ký tự) nên PowerShell không cắt và dòng không bị ngắt.
- **Đã thử, bỏ:** bớt bản lưu từ 3 còn 1 mỗi chat (phản biện: timeout một mình đã đạt, không cần giảm phần kiểm). bỏ ký tự xuống dòng / mã màu trước khi so: không cứu được chữ đã bị cắt thành `...`. Đổi `pwd` thành `echo "$PWD"`: vẫn bị ngắt dòng ở cột 120.

## Kế hoạch

1. [x] Terminal: `cols: 500` + chú thích — kiểm: đỏ với `TEMP` dài (đã thấy), xanh sau sửa.
2. [x] Queue: `vi.waitFor` thay `tick` — kiểm: chạy với tick đổi tạm thành 0 ms trước sửa thấy đỏ; sau sửa xanh 5 lần dưới tải.
3. [x] T-149: timeout 120 s — kiểm: dưới tải xanh.
4. [x] typecheck lõi + 2 file test.

## Tiêu chí xong

- [x] Test terminal xanh khi `TEMP` dài: đỏ trước, xanh sau — kiểm: `TEMP=<dài> pnpm --filter @silence/core exec vitest run src/terminal/terminals.test.ts` → đỏ sau 90 s trước sửa; 7/7 xanh sau sửa (0,8 s)
- [x] Test queue không còn chờ cứng; xanh 5/5 dưới tải CPU — kiểm: `vitest run src/worktrees/worktrees.test.ts -t "queues turns"` ×5 kèm `burn.js` → tick 0 ms trước sửa đỏ (`['A']`); sau sửa 5/5 xanh dưới 6 vòng đốt CPU
- [x] T-149 xanh dưới tải CPU (trước sửa đỏ ở 30 s) — kiểm: như trên, `-t "rewind snapshots"` → trước sửa đỏ 2/2 (32 s); sau sửa 5/5 xanh dưới tải
- [x] typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → exit 0; 2 file test 26/26
- Test lõi xanh trên CI: cổng merge giữ (`pr-merge.mjs` từ chối PR #303 khi `ci-ok` chưa xanh); đóng việc trước trong cùng PR để không phải chạy CI lần hai.

## Phát sinh

- GitHub báo khi push (2026-12-13): 123 cảnh báo bảo mật thư viện trên `main` (6 critical, 30 high); chưa xem.

## Nhật ký

### 2026-12-13 · design → plan · Opus
- Phát hiện: lỗi terminal không phải ngắt dòng mà PowerShell cắt chữ `silence...` để vừa bảng 120 cột.
- Phát hiện: tải CPU không làm queue đỏ; tải đĩa/git của cả bộ test mới đủ.
