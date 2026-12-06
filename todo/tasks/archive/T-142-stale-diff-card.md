---
id: T-142
title: "Studio: khung diff của chat đã xoá còn hiện ở chat kế"
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: fix/T-142-stale-diff-card
pr: 203
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 👤 **Yêu cầu:** "mở Studio, đổi giữa hai chat sau khi chat có diff bị xoá, xem khung diff cũ có còn sót không"
- Nguồn: thấy khi thử T-133 (mở lại chat "Hello.py" sau khi xoá chat thử, còn khung `c.py +1 -0`) · 2026-12-07

## Mục tiêu

Xoá chat đang mở thì chat hiện ra thay nó không mang theo khung diff (và kế hoạch, ô nhập) của chat vừa xoá.

## Phạm vi

**Làm:** đường xoá chat đang mở trong `App.tsx`; khung diff chỉ hiện khi thuộc chat đang mở.
**Không làm:** đổi giao diện thẻ diff; đổi lõi.

## Đọc trước

- `apps/studio/src/renderer/App.tsx` → `deleteThread` (~dòng 1770), `showThread` (~1683), sự kiện `diff` trong bộ định tuyến sự kiện (~967, `if (here) setDiff(...)`).
- `apps/studio/src/renderer/components/ChatPane.tsx` → `props.diff && <DiffCard …>` (~1241).
- Spec: `docs/frontend/chat.md` → Thẻ Diff.

## Tái hiện

Suy từ code, khẳng định bằng test `chatDiff.test.ts` (chưa chạy trên Studio):
1. Chat A có lượt sửa file → khung diff `c.py +1 -0` ở cuối chat A.
2. Xoá chat A khi đang mở nó.
3. **Mong đợi:** chat B hiện ra, không có khung diff. **Thực tế:** chat B hiện khung diff của A.

Nguyên nhân: `diff` là một state chung của App, không gắn với chat. Mọi đường đổi chat (`showThread`, `newChat`, đóng tab) đều `setDiff(null)`; riêng `deleteThread` tự đổi sang chat kế bằng tay (`setActiveThreadId` / `switchSession` / `setLines`) mà bỏ sót `setDiff(null)`, kế hoạch (`plan`), ô nhập và ảnh. Đổi sang chat khác rồi quay lại thì khung biến mất (đi qua `showThread`), nên trông như "hiển thị tạm".

## Thiết kế

- a) `deleteThread` gọi `showThread(next)` thay cho đoạn đổi chat tự viết: một đường duy nhất để hiện chat. Không có test tự động đỏ-trước (App không có test render).
- b) a) + gắn diff với session: state giữ `sessionId` của diff, helper thuần `diffFor(diff, sessionId)` chỉ trả diff khi đúng chat đang mở; ChatPane và panel dùng helper đó. Đường đổi chat nào sau này quên dọn cũng không sót; có test đỏ trước xanh sau.
- **Đã chốt:** b) (user duyệt 2026-12-07) vì chặn được mọi đường đổi chat sau này và có test đỏ/xanh.

## Kế hoạch

1. [x] Test đỏ: `apps/studio/src/renderer/chatDiff.test.ts` — `diffFor` trả `null` khi diff thuộc session khác, trả diff khi đúng session, `null` khi chưa có diff. Chạy thấy đỏ (chưa có helper). Kiểm: `npx vitest run src/renderer/chatDiff.test.ts` trong `apps/studio`.
2. [x] `apps/studio/src/renderer/chatDiff.ts` → `diffFor`; App: state diff mang `sessionId` (đặt ở sự kiện `diff`), chỗ đọc diff (`ChatPane` prop `diff`, `visibleDiff` cho panel) đi qua `diffFor(diff, sessionId)`. Kiểm: test bước 1 xanh.
3. [x] `deleteThread` gọi `showThread(next)` (dọn diff, plan, ô nhập, ảnh như mọi lần đổi chat). Kiểm: `npx tsc --noEmit -p apps/studio`.
4. [x] Spec `docs/frontend/chat.md` → Thẻ Diff: một dòng "thẻ diff thuộc chat đang mở; xoá/đổi chat thì không mang sang". Kiểm: `npm run check:docs`.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `npx vitest run src/renderer/chatDiff.test.ts` (apps/studio) → trước: 1 failed (diff chat khác vẫn hiện), sau: 3 passed
- [x] Typecheck Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → exit 0
- [x] vitest Studio xanh — kiểm: `npm test --workspace @silence/studio` → 70 file, 458 pass
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 29 file
- [ ] (user) Trên Studio: chat có khung diff → xoá chat đó khi đang mở → chat hiện ra thay không còn khung diff cũ

## Nhật ký

### 2026-12-07 · design → plan · Opus
- Phát hiện: nguyên nhân tìm được bằng đọc code (`deleteThread` không qua `showThread`), chưa chạy Studio thật.
- Bước kế: chờ user duyệt a/b ở cổng, rồi bước 1.

### 2026-12-07 · build → verify · Opus
- Quyết định: `deleteThread` gọi `showThread` nên ô nhập/ảnh của chat bị xoá cũng được dọn (nháp đó thuộc chat đã xoá).
- Phát hiện: `diffMergedInto` so `diff === wtMergedDiff` theo tham chiếu; `diffFor` trả đúng object đã lưu nên vẫn khớp.
