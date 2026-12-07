---
id: T-121
title: Giữ nút "Undo rewind" khi mở lại chat
type: fix
status: done
phase: verify
area: [studio, core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-121-undo-rewind-reopen
pr: 216
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 🤖 **Đề xuất:** phát sinh khi làm T-103.14 — nút "Undo rewind" chỉ sống trong bộ nhớ Studio, mở lại chat là mất dù lõi vẫn hoàn tác được tới lượt kế.
- 👤 **Yêu cầu:** làm tự động tới merge, tự rà đề xuất tới khi không còn lỗ hổng (chat điều phối T-112 / T-138+T-120 / T-121) · 2026-12-07

## Mục tiêu

Sau một lần rewind có khôi phục code, nút "Undo rewind" vẫn hiện khi chuyển sang chat khác rồi quay lại, hay khi tắt mở lại Studio, cho tới khi có lượt mới (lõi khi đó không hoàn tác được nữa).

## Phạm vi

**Làm:** lõi cho biết chat có rewind code hoàn tác được không (kể cả chat chưa mở lại trong lần chạy này) và hoàn tác được trên chat đó; Studio hỏi lõi khi mở chat.
**Không làm:** đổi chữ/vị trí nút; hoàn tác rewind hội thoại (không bao giờ hoàn tác được).

## Đọc trước

- Lõi: `packages/core/src/sessions/manager.ts` → `rewindUndo`, `reopenable`, `chatRecords`; `sessions/rewindCode.ts` → `lastUndoable`; bản ghi `rewind` ở `store/chatLog.ts`.
- Studio: `apps/studio/src/renderer/App.tsx` → state `rewound`, `codeRewound`, `undoRewind`, `send` (xoá `rewound`); prop `rewound` của `ChatPane`.

## Tái hiện

1. Rewind có tick "Also restore code" → dưới chat hiện "Rewound … · Undo rewind".
2. Tắt Studio rồi mở lại (hoặc rewind ở chat B rồi quay về chat A) → mở chat đó.
- Mong đợi: nút "Undo rewind" vẫn còn (chưa có lượt mới).
- Thực tế: mất. Nguyên nhân: `rewound` chỉ là state React một ô; Studio không đọc `chat.jsonl`. Thêm nữa, sau khi khởi động lại, chat chỉ được mở lại ở lõi khi gửi tin kế (`session.set_mode` lỗi `unknown session` → `reopen_session_id`), nên `session.rewind_undo` lúc đó báo `unknown session`.

## Thiết kế

- a) **Đã chốt:** RPC đọc mới `session.rewind_state { session_id }` → `{ undo: { restored, removed } | null }`, đọc `chat.jsonl` theo id (chat đang sống hay chưa mở lại đều được). `session.rewind_undo` nhận cả chat chưa mở lại (lấy thư mục từ `reopenable`, không khởi động CLI). Studio gọi `rewind_state` mỗi khi chat đang mở đổi hoặc hết bận, hiện lại dòng "Rewound … · Undo rewind" từ số liệu trong bản ghi.
- b) Đã bỏ: gắn vào kết quả `session.create` khi reopen — Studio chỉ reopen lúc gửi tin kế, lúc đó undo đã hết hiệu lực, nên vô dụng.
- c) Đã bỏ: lưu `rewound` vào localStorage — không phải nguồn sự thật (lõi có thể đã có lượt mới / đã undo), và vẫn vướng `unknown session` khi bấm.
- Ràng buộc: lõi vẫn là nơi quyết (`lastUndoable`); nút mất ngay khi gửi tin (như cũ); fork không mang bản ghi rewind (đã vậy từ T-103.11) nên không có nút.

### Nhật ký tự rà

- Vòng 1: (1) kết quả `rewind_state` về muộn sau khi user vừa rewind → ghi đè nút mới bằng `null` → chặn bằng bộ đếm `rewindSeq` (mỗi lần rewind/undo tăng; kết quả cũ bị bỏ). (2) Kết quả về sau khi đã gửi tin → `busy` nằm trong deps, cleanup bỏ kết quả. (3) Sau undo, refetch trả `null` sẽ xoá dòng "Undid rewind" → `null` chỉ xoá mục còn `undo: true`. (4) Lõi cũ chưa có method / chat không còn → bắt lỗi, im lặng.
- Vòng 2: (5) chat sống nhưng đang chạy lượt: `rewind_state` chờ `settle` như `chatRecords`; Studio không hỏi khi `busy`. (6) Undo trên chat chưa mở lại mà thư mục đã mất → `reopenable` null → lỗi `unknown session` hiện qua alert cũ `rewind.undoFailed`. (7) Lõi từ chối undo cũ (đã có lượt) → alert cũ, nút mất. (8) Hai client cùng lúc: Studio là client duy nhất; chấp nhận.
- Vòng 3: không thấy gì mới. Kiểm thêm: `coreRoute.ts` có danh sách method cho phép → phải thêm; test danh sách method của lõi (`jsonrpc.test.ts`) phải thêm (dòng chung với T-138 → rebase sau khi họ merge).

## Kế hoạch

1. [x] Test đỏ lõi: rewind code → `session.close` → `rewind_state` trả số liệu, `rewind_undo` chạy được; lượt mới → `null`; fork → `null` · `rewind.test.ts`.
2. [x] Lõi: `lastUndoable` trả thêm `restored/removed`; `rewindState`, `rewindUndo` cho chat chưa mở lại · `manager.ts`, `rewindCode.ts`, `core.ts`, protocol.
3. [x] Studio: `coreRoute.ts` cho phép method; `App.tsx` hỏi lõi khi mở chat · test `rewindState` thuần.
4. [x] Spec `docs/frontend/chat.md` (mục rewind) + codemap.

## Tiêu chí xong

- [x] test tái hiện lõi: đỏ trước, xanh sau — kiểm: `npm test --workspace @silence/core -- src/sessions/rewind.test.ts` → trước sửa 2 test T-121 hỏng (method chưa có), sau sửa 16/16 pass
- [x] lõi typecheck + toàn bộ test xanh — kiểm: `npm run typecheck --workspace @silence/core` → sạch, `npm test --workspace @silence/core` → 37 file pass, 6 file live bỏ qua (sau rebase lên #214, #215)
- [x] Studio typecheck + vitest xanh — kiểm: `npx tsc --noEmit -p apps/studio` → sạch, `npm test --workspace @silence/studio` → 71 file, 466 pass (sau rebase lên T-138); 3 test mới `mergeRewindState` đỏ trước, xanh sau
- [x] docs hợp lệ — kiểm: `npm run check:docs` → OK 29 file
- [ ] (user) Trên Studio thật: rewind có khôi phục code → tắt mở lại Studio → mở chat → còn nút Undo rewind, bấm được; gửi tin mới → nút mất.

## Nhật ký

### 2026-12-07 08:45 · bước 1–4 · Opus
- Phát hiện: Studio chỉ mở lại chat ở lõi khi gửi tin kế, nên phương án gắn vào `session.create` vô dụng → RPC đọc riêng + `rewind_undo` cho chat chưa mở lại.
- Đã thử: số đếm của `rewind_undo` trong test ban đầu ghi sai (1/1); đúng là 2 file đặt lại, 0 xoá.
- Rebase lên T-138 (#214): xung đột chỉ ở danh sách method, `chat.md` mục 4–5, `rewind.test.ts`, `todo/README.md`; giữ cả hai bên.
