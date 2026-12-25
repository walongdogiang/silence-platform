---
id: T-347
title: agy hết hạn mức thì báo đúng là hết quota, không khoá agy
type: fix
status: done
area: [core]
size: S
model: opus
effort: medium
depends: []
branch: fix/T-347-agy-quota-message
created: 2026-12-26
updated: 2026-12-26
---

## Ý bạn

- 🤖 **Cảnh báo:** thấy khi làm T-343 (PR 533): kiểm thật agy báo "strict" hỏng, trong khi lý do thật là tài khoản Google hết hạn mức. Lỗi có từ trước T-343.
- Nguồn: chat làm T-343 giao việc này sang chat riêng (`local_03d0d98e-5847-4193-a007-374adc7c51c6`) · 2026-12-26

## Mục tiêu

agy hết hạn mức thì chat và bước kiểm quyền đều nói "hết quota" kèm giờ có lại, và agy dùng lại được ngay khi có hạn mức, không phải mở lại 5ilence.

## Tái hiện

agy 1.6.0 kết thúc lượt `end_turn`, không `usage`, cả câu trả lời là `⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.`

1. Trong chat: mong đợi lượt kết thúc `quota`; thực tế câu đó thành câu trả lời, lượt `completed`.
2. Trong `checkStrict`: mong đợi báo hết quota; thực tế báo agy không áp dụng `strict` và khoá agy tới khi mở lại 5ilence.

## Thiết kế

- `failure.ts` nhận dòng này khi nó là dòng cuối của câu trả lời; có chữ sau nó thì là AI đang trích lại, không phải báo lỗi.
- `checkStrict`: agy báo lỗi trong câu trả lời (hết quota hay lỗi API khác) → lần mở này hỏng, không ghi "đạt", không khoá. Đọc file mà không hỏi vẫn khoá, dù sau đó agy báo gì.
- `start` ném `OutOfQuota`; lõi đổi thành `quota_exhausted` cho chat, hàng đợi, mở lại chat và AI phụ.
- agy giờ gửi sự kiện `quota`, nên lõi nhớ nó hết quota tới giờ có lại. agy không bao giờ báo "đã có lại", nên một lượt chạy xong sẽ xoá ghi nhớ đó.

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `vitest run src/backends/agy src/sessions/errorCards.test.ts src/sessions/quota.test.ts src/delegate/delegate.test.ts` → 10 đỏ trước khi sửa; sau: 161 pass, 9 skip
- [x] Không hỏng phiên chat — kiểm: `vitest run src/sessions/manager.test.ts` → 48 pass
- [x] Lõi typecheck sạch, docs hợp lệ — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs`
- [ ] (CI) toàn bộ test lõi

## Nhật ký

### 2026-12-26 · Opus
- Phát hiện: `src/jobs/agy.test.ts` có hai test sát ngưỡng 150 giây ở máy này; trên code gốc một test cũng hết giờ, test kia mất 128 giây.
- Chưa kiểm thật: agy hết hạn mức tới khoảng 2027-01-01. Chưa thấy hết hạn mức giữa lượt, sau khi agy đã viết chữ, nên không biết dòng đó có xuống dòng riêng không.
