---
id: T-159
title: Test e2e stop.spec.ts lúc đạt lúc hỏng
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
depends: []
branch: fix/T-159-stop-e2e-flaky
pr: PR_NUMBER
created: 2026-12-08
updated: 2026-12-08
---

## Mục tiêu

`apps/studio/e2e/stop.spec.ts` hỏng 2/4 lần trên máy user: sau Dừng, gửi tin mới thì "Fake reply: after stop" tới sau ~5 s (quá hạn chờ mặc định 5 s của Playwright). Tìm xem do hạn chờ ngắn hay lượt sau Dừng chậm thật, sửa đúng nguyên nhân.

## Tái hiện

- `npx playwright test --project=fake stop.spec.ts --repeat-each=8` → hỏng 6/8; ảnh chụp lúc hỏng: tin "after stop" đã gửi, "Working · 4s", nút Stop hiện.
- Đo (spec tạm): nút Dừng tắt sau 20–25 ms; tin thường sau Dừng tới sau 2.6–7.5 s; một lần chính lượt đầu ("Running a slow command.") cũng quá 5 s.
- Đo riêng hàm git của lõi trên repo một file (máy user, đang bận): chụp đầu lượt `takeSnapshot` 0.8–1.5 s, `turnFiles` (chụp cuối lượt + diff) 1.6–3.5 s. Lượt mới chờ `closing` của lượt trước rồi chụp đầu lượt trước khi gửi tin cho AI (`manager.ts::startTurn`) → ~15 lần chạy git nối tiếp.

**Kết luận:** không phải lỗi đường Dừng. Mọi lượt đều chậm vì điểm hoàn tác git (việc cần làm trước khi AI sửa file, T-103.11); hạn chờ 5 s của test quá ngắn cho Windows.

## Thiết kế

- **Đã chốt:** `expect.timeout` 20 s cho mọi test AI giả (`apps/studio/playwright.config.ts`); giữ hạn 5 s riêng cho "nút Dừng tắt" vì đó là phần phải nhanh. `rewind.spec.ts` đã dùng 20 s vì cùng lý do.
- **Không làm ở đây:** giảm số lần chạy git mỗi lượt (lợi cho user thật, không riêng test) → Phát sinh.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `npx playwright test --project=fake stop.spec.ts --repeat-each=8` → trước 6/8 hỏng; `--repeat-each=10` sau khi sửa → 10/10 pass
- [x] Cả bộ e2e AI giả xanh — kiểm: `npx playwright test --project=fake` → 5 pass
- [x] Studio typecheck + vitest xanh — kiểm: `npx tsc --noEmit -p apps/studio` → 0 lỗi; `npm test --workspace @silence/studio` → 466 pass
- Lõi không đổi nên không chạy test lõi.

## Phát sinh

- Mỗi lượt chat chờ 1–5 s trên Windows trước khi tin tới AI, do ~15 lần chạy git nối tiếp cho điểm hoàn tác (chụp cuối lượt trước + đầu lượt này). Có thể giảm: dùng lại cây vừa `write-tree` thay vì `rev-parse` lại, nhớ `git dir`/`repo top` theo thư mục, tỉa ref không cần mỗi lượt. Đề xuất mã T-163 (đã giữ chỗ).

## Nhật ký

### 2026-12-08 · Opus
- Quyết định: nới hạn chờ thay vì sửa lõi vì độ chậm là việc thật (điểm hoàn tác), đo được, và không riêng Dừng.
