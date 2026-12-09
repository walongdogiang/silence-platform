---
id: T-183
title: Tăng tốc bộ test lõi
type: chore
status: done
phase: verify
area: [core, ci]
size: M
model: sonnet
model-build:
depends: []
branch: chore/T-183-core-test-speed
pr: 266
created: 2026-12-10
updated: 2026-12-10
---

## Ý bạn

Việc của agent chạy lâu (15–60 phút); đo log T-174, T-178, T-180 thấy mỗi lần chạy toàn bộ test lõi mất 4–5,5 phút ở máy, CI ~4 phút. Đã đổi luật cho agent không chạy toàn bộ ở máy (PR chore/core-test-scope), nhưng CI và mỗi vòng sửa CI đỏ vẫn tốn chừng đó. Muốn bộ test nhanh hơn để mọi việc ngắn lại.

- 👤 **Yêu cầu:** bắt đầu T-183, tự rà đề xuất tới khi hết rủi ro rồi làm và merge, không hỏi · 2026-12-10

## Mục tiêu

`pnpm --filter @silence/core test` nhanh hơn rõ rệt ở máy và trên CI, không bỏ test nào đang kiểm hành vi thật. Mục tiêu ban đầu "dưới ~2 phút ở máy" không đạt được chỉ bằng sửa test (xem Thiết kế); CI đã dưới 2 phút từ trước.

## Phạm vi

**Làm:** đo thời gian từng file test, sửa chỗ tốn nhất phía test / cấu hình test.
**Không làm:** test `*.live.test.ts` (chạy tay); đổi code sản phẩm (xem Phát sinh).

## Bối cảnh

Số đo ở máy (Windows, 4 luồng), `npx vitest run` trong `packages/core`:

| Lần đo | Thời gian | Tổng thời gian các file |
|---|---|---|
| Gốc (`origin/main` c795ec4) | ~320 s | 787 s |
| + tắt `git maintenance` / `gc --auto` trong test | ~220 s | — |
| + thử 4 luồng thay mặc định | ~227 s (không hơn) | — |
| + hai test xoá bản lưu cũ dùng ref tạo sẵn (bản cuối) | **188 s** | 477 s |

- Mỗi tiến trình trên máy này tốn ~80–100 ms chỉ để khởi động (cả `cmd`, `node`, `git`), nên thời gian tỉ lệ với số lần gọi git: ~4.000 lần cho cả bộ test (đếm bằng `GIT_TRACE2_EVENT`).
- `git commit` trong repo test tự chạy `git maintenance run --auto` (122 lần) và gc nền — tốn ~30% thời gian.
- CI (`windows-latest`): bước "Core (type-check, test, build)" ~1 phút 54 giây trước việc này.

## Thiết kế

- **Đã chốt:** (1) `vitest.config.ts` đặt `GIT_CONFIG_COUNT` cho `maintenance.auto=false`, `gc.auto=0` — chỉ ảnh hưởng git do test chạy, không đổi hành vi sản phẩm. (2) Hai test xoá bản lưu cũ (`snapshot.test.ts` "prunes start and end…", `store.test.ts` "keeps the newest snapshots only") tạo các bản lưu cũ bằng một lệnh `git update-ref --stdin`, rồi gọi `takeSnapshot` thật để kích phần xoá: 42 s → 4 s và 33 s → 3 s. Đã kiểm ngược: làm hỏng phần xoá trong `pruneSnapshots` thì cả hai test đỏ.
- **Đã thử, bỏ:** tăng số luồng vitest lên 4 — không nhanh hơn (máy bị giới hạn CPU khi mở tiến trình).
- **Cân nhắc, để việc khác:** giảm số lần gọi git trong `src/git/snapshot.ts` (gộp `rev-parse` gitdir + HEAD, bỏ `rev-parse --verify` trước `diff-tree`/`ls-tree`, xoá ref cũ trong một `update-ref --stdin`): ước tính chỉ thêm ~10% cho bộ test nhưng đụng code bản lưu dùng cho quay lui (an toàn dữ liệu); lợi chính là mỗi lượt chat nhanh hơn ~0,5 s trên Windows → việc sản phẩm riêng. Dùng chung repo git mẫu cho các test: ~8%, phải sửa helper ở nhiều file — không đáng.

## Tiêu chí xong

- [x] Bộ test lõi ở máy nhanh hơn rõ rệt — kiểm: `npx vitest run` trong `packages/core` → 188 s (gốc ~320 s), 556 pass / 0 fail
- [x] Hai test đã sửa vẫn bắt lỗi xoá bản lưu — kiểm: tắt vòng xoá trong `pruneSnapshots` → 2 test đỏ; khôi phục → xanh
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → không lỗi
- [x] Test lõi xanh trên CI — kiểm: `ci-ok` PR #266 xanh; bước "Core (type-check, test, build)" 1 phút 50 giây (trước ~1 phút 54 giây: CI gần như không đổi, lợi chủ yếu ở máy Windows)

## Phát sinh

- Giảm số lần gọi git mỗi lượt chat trong `src/git/snapshot.ts` (~32 lần/lượt → ~26): lượt chat nhanh hơn ~0,5 s trên Windows, bộ test nhanh thêm ~10% (đề xuất Later).

## Nhật ký

### 2026-12-10 · build + verify · Opus
- Quyết định: chỉ sửa phía test; mục tiêu "< 2 phút ở máy" không đạt được nếu không đổi code sản phẩm, CI đã < 2 phút.
- Phát hiện: chi phí mở tiến trình ~80–100 ms trên máy này là gốc rễ; `maintenance run --auto` sau mỗi commit chiếm ~30%.
