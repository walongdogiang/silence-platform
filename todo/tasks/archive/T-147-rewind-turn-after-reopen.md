---
id: T-147
title: Tua lại code sau khi mở lại chat xoá nhầm file
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
depends: []
branch: fix/T-147-rewind-turn-after-reopen
pr: 217
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 🤖 **Cảnh báo:** khi kiểm tay T-121 trên Studio thật, "Khôi phục code tới đây" xoá mất `t121.txt` thay vì đưa nó về bản trước tin nhắn.
- Nguồn: chat «T-121» (`local_078cc508-6392-4a45-b20f-d44e6a334fc3`) giao cho chat này · 2026-12-07

## Mục tiêu

Tua lại code (và xem trước, tóm tắt, tạo bản sao chat) phải dùng đúng lượt của tin nhắn user chọn, kể cả khi số lượt trong `chat.jsonl` bị nhảy cóc. Không còn mất file.

## Tái hiện

1. Lượt 1: AI tạo `t.txt`. Tua lại về trước tin 1, có "Khôi phục cả code" → chat rỗng, file bị xoá. Hoàn tác → file về.
2. Đóng rồi mở lại chat (`session.close` + `session.create` với `reopen_session_id`).
3. Gửi tin mới, AI sửa `t.txt`. "Khôi phục code tới đây" trên tin đó.

Mong đợi: `t.txt` về bản trước tin đó. Thực tế: file bị xoá ("0 put back, 1 deleted").

Nguyên nhân: khi mở lại, `manager.ts` lấy số lượt từ `chat.jsonl`, rỗng thì lấy snapshot cao nhất (1) → tin mới là lượt 2. Studio gửi `keep_user_turns = 0` (số tin đang hiện), lõi đổi thành lượt `keep + 1 = 1` → dùng snapshot cũ của lượt 1, lúc file chưa có.

## Thiết kế

- **Đã chốt:** đổi `keep_user_turns` sang lượt thật của tin user thứ `keep + 1` trong `chat.jsonl` (`turnAfter` trong `manager.ts`), dùng ở `session.rewind`, `session.rewind_preview`, `session.summarize`, `session.fork`. Chặn được mọi khoảng nhảy cóc của số lượt, không chỉ ca này.
- **Đã thử, bỏ:** đánh số lượt khi mở lại chỉ theo `chat.jsonl` (bỏ dự phòng snapshot). Chat cũ được nhập (T-103.10) có `chat.start` mà không có tin user, nên số lượt của chúng sẽ quay về 1 và đè snapshot cũ (T-098).

## Kế hoạch

1. [x] Test tái hiện trong `packages/core/src/sessions/rewind.test.ts` — đỏ trước sửa (file nằm ở "remove").
2. [x] `turnAfter` + thay `keep + 1` trong rewind / preview / summarize / fork (`manager.ts`).
3. [x] Typecheck + test lõi.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `npx vitest run packages/core/src/sessions/rewind.test.ts -t T-147` → đỏ trước sửa (`remove: ["t.txt"]`), xanh sau
- [x] Bản sao chat giữ đúng tin khi số lượt nhảy cóc — kiểm: cùng test (fork `keep_user_turns: 1` chép tin "edit it")
- [x] Typecheck lõi sạch — kiểm: `npm run typecheck --workspace @silence/core`
- [x] Test lõi xanh — kiểm: `npm test --workspace @silence/core`
- [ ] (user) Làm lại 3 bước Tái hiện trên Studio thật: file về bản trước tin, không bị xoá

## Nhật ký

### 2026-12-07 · Opus
- Quyết định: chỉ sửa phép đổi số, giữ nguyên cách đánh số khi mở lại (lý do ở Thiết kế).
