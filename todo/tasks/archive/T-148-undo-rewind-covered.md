---
id: T-148
title: Nút "Undo rewind" bị che sau khi tua lại toàn bộ hội thoại
type: fix
status: done
phase: verify
area: [studio]
size: S
model: sonnet
branch: fix/T-148-undo-rewind-covered
pr: 222
created: 2026-12-07
updated: 2026-12-08
---

## Ý bạn

- 👤 **Yêu cầu:** làm ngay T-148, song song với T-149 (lõi) và T-153 (menu model), không đụng file của nhau.
- Nguồn: chat điều phối (`local_a8336900-86b2-4817-af12-39aea67332fe`) · 2026-12-08

## Mục tiêu

Sau khi tua lại cả hội thoại (kèm trả code), nút **Undo rewind** phải thấy trọn và bấm được ngay.

## Phạm vi

**Làm:** chỗ đặt và CSS của dòng "Code restored … · Undo rewind".
**Không làm:** menu model / `core.status` (T-153), `packages/core` (T-149).

## Đọc trước

- `apps/studio/src/renderer/components/ChatPane.tsx` → khối `props.rewound` (`.msg-rewound`), effect cuộn xuống đáy.
- `apps/studio/src/renderer/styles.css` → `.msg-rewound`, `.perm-dock`, `.log:has(.empty-hub)`.
- `docs/frontend/chat.md` → "Rewind và trả code", mục 4.

## Tái hiện

1. Gửi một tin, trong lượt đó có file đổi.
2. Chuột phải tin đầu → Rewind to here → giữ tick "Also restore code" → Rewind.

- Mong đợi: thấy nút Undo rewind.
- Thực tế (đo trên app dựng thật, cửa sổ 1366×728): khung chat cao tới y=516, nút nằm ở y=542–564, tức ngoài khung.

**Nguyên nhân:** hội thoại trống nên màn chào "How do you want to start?" chiếm hết khung, dòng thông báo nằm
dưới nó; effect tự cuộn xuống đáy bỏ qua khi không còn tin nào.

## Thiết kế

- **a) (đề xuất)** Ghim dòng thông báo ngay trên ô soạn tin, ngoài vùng cuộn (cùng cách với thẻ xin quyền).
  Luôn thấy, kể cả khi "Restore code to here" lúc đang cuộn ở giữa chat dài. Tốn ~30px tới khi gửi tin mới.
- **b)** Chỉ khi chat trống thì đưa dòng lên đầu, trên màn chào. Giữ nguyên chỗ cũ ở chat còn tin; ca cuộn
  giữa chat dài vẫn không thấy dòng (suy từ code, chưa thử).

## Câu hỏi mở

- [x] User chọn **a** (2026-12-08).

## Kế hoạch

1. [x] Test tái hiện `apps/studio/e2e/rewind.spec.ts` (đã viết, đỏ ở `toBeInViewport`).
2. [x] `ChatPane.tsx`: chuyển khối `.msg-rewound` ra khỏi `SoftScroll`, đặt trước `.perm-dock`.
3. [x] `styles.css`: `.msg-rewound` rộng theo cột chat như `.perm-dock`, không co, xuống dòng khi hẹp.
4. [x] `docs/frontend/chat.md` mục 4: đổi "dưới lượt cuối" thành "ngay trên ô soạn tin".

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau; sau tua cả hội thoại, nút thấy trọn và bấm được — kiểm: `npm run test:e2e --workspace @silence/studio` → đỏ trước khi sửa, sau sửa 4 pass
- [x] Kiểu Studio sạch — kiểm: `npx tsc --noEmit -p apps/studio` → sạch
- [x] Vitest Studio xanh — kiểm: `npm test --workspace @silence/studio` → 466 pass
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK

## Phát sinh

- Sau khi tua cả hội thoại, thanh bên ghi "No chats yet." dù tab chat vẫn mở (thấy trong ảnh chụp e2e; chưa kiểm
  đóng tab rồi có mở lại được để Undo không).

## Nhật ký

### 2026-12-08 · design/plan · Sonnet
- Phát hiện: tua kèm trả code mất hơn 5 giây trong e2e, test phải chờ nút tới 20 giây.
- Quyết định: user duyệt cách a.
