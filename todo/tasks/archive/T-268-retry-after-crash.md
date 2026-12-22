---
id: T-268
title: Tiến trình AI chết giữa lượt, bấm Retry thì chat chạy tiếp
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
effort: high
depends: [T-253]
branch: fix/T-268-retry-after-crash
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Yêu cầu** (qua phiên điều phối): sửa lỗi có từ trước, tìm ra khi làm T-253; tái dùng cơ chế mở lại phiên có sẵn, kiểm cả Codex, agy và lúc chat rảnh.
- Nguồn: chat T-253 `local_602f6722-058f-4617-9207-9fe81d9db945` · 2026-12-22

## Mục tiêu

Tiến trình CLI chết (giữa lượt hay lúc rảnh) thì tin kế tiếp, kể cả nút Retry, chạy trong tiến trình mới và nối lại lịch sử cũ.

## Tái hiện

- Claude: chết giữa lượt → Retry → lượt không bao giờ kết thúc (tin vào hàng đợi không ai đọc). Chết lúc rảnh → hiện thẻ lỗi dù không có lượt nào, tin kế cũng treo.
- Codex, agy: không treo, nhưng mọi tin sau đó đều báo `backend_crashed` (gửi vào tiến trình đã chết), kể cả khi chết lúc rảnh.

## Thiết kế

- **Đã chốt:** adapter báo qua `SessionHandle.exited()` (kèm chỗ nối tiếp), lõi coi phiên đó là `stale` và đi qua `reopenStale` có sẵn. Không dựa vào mã `backend_crashed` ở lõi: chết lúc rảnh không có sự kiện nào.
- **Claude chỉ báo phiên không nối được khi có tin đầu** (`start` không ném lỗi): chết trước `init` ở tin đầu → lần sau mở phiên mới kèm cả chat, không lặp lại lỗi mãi. Chết trước `init` khi rảnh → mở lại đúng như lúc đầu, giữ điểm cắt của rewind.

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau, cả ba AI, giữa lượt và lúc rảnh — kiểm: `vitest run src/sessions/deadCli.test.ts` → 10 đỏ, rồi 12 pass (thêm một test đổi chế độ khi tiến trình đã chết)
- [x] `auth_required`, đổi tài khoản, Rewind giữ hành vi cũ — kiểm: cùng lệnh với `errorCards`, `accounts`, `rewind`, `historyRepair`, `reopen`, `switchCli`, test ba adapter, `fakeClaude` → 196 pass
- [x] Claude thật (Haiku) bị giết lúc rảnh rồi giữa lượt vẫn nhớ chat — kiểm: test tạm, đã xoá → pass
- [x] Bấm Retry trên Studio (bản build, AI giả) — kiểm: `test:e2e approval-expired.spec.ts` → pass
- [x] Typecheck lõi, docs — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs` xanh
- [ ] (CI) toàn bộ test lõi và e2e
