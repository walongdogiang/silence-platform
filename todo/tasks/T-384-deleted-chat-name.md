---
id: T-384
title: Tên chat đã xoá còn trong danh sách khi app bị giết ngay sau khi xoá
type: fix
status: todo
area: [studio, core]
size: S
model: opus
effort: medium
depends: []
created: 2026-12-28
updated: 2027-01-01
---

## Ý bạn

- 🤖 **Báo:** phát sinh khi làm T-381: xoá chat xong mà app bị giết ngay thì tên chat còn nằm trong danh sách.
- 👤 **Chọn:** thêm vào danh sách việc · 2026-12-28; gộp vào T-383 cùng ngày
- 🤖 **Đề xuất:** tách khỏi T-383 vì mức Rủi ro: bỏ nhầm một chat khỏi danh sách là mất hẳn bản Studio giữ.
- 👤 **Chọn:** để T-384 lại sau · 2026-12-30
- 👤 **Chọn:** lập kế hoạch bằng Opus · medium, không high · 2027-01-01

## Mục tiêu

Chat lõi đã xoá không hiện lại trong danh sách, và không bao giờ bỏ nhầm chat còn dùng.
Mức **Rủi ro** (skill `giao-viec`): Studio tự bỏ chat khỏi danh sách đã lưu; bản lưu đó có các bước, diff, thẻ mà lõi không giữ.

⚠️ Kế hoạch dưới đây **chưa ai rà**: cần một AI riêng rà trước khi code. Lập lúc `main` ở `5f3f60b1`; kiểm lại tên hàm trước khi làm.

## Bối cảnh

**Nguyên nhân.** Lõi xoá chat xong, nhưng Chromium chưa kịp ghi danh sách mới và dấu `silence.chat.removed` xuống đĩa. Lần mở sau Studio đọc danh sách cũ; `session.sync` chỉ trả các chat **có file**, nên không ai nói chat kia đã xoá. Lõi chỉ nhớ id đã xoá (`deleted`) trong lần chạy hiện tại; bằng chứng còn lại sau khi mở lại là dòng `session.delete` trong `audit.jsonl` (`newFromPhone` đã dùng nó cho đúng câu hỏi này).

**Quy tắc.** Lõi chỉ báo "đã xoá" khi đủ cả ba: chat không đang mở, không còn file ở `sessions/` lẫn `chats/`, và audit có `session.delete` của nó. Thiếu một điều, hoặc đọc file bị lỗi, thì không báo (thà sót tên còn hơn mất chat).

Việc liên quan: T-381 (`archive/T-381-screen-core-sync.md`) làm ra `session.sync` và dấu `silence.chat.removed`.

## Kế hoạch

1. [ ] Test đỏ lõi · `packages/core/src/sessions/coreSync.test.ts`: tạo hai chat, xoá một, mở lõi thứ hai cùng `dataDir`; `session.sync` với `known` gồm chat đã xoá, chat còn, và một id lõi chưa từng có → chỉ báo chat đã xoá. Thêm ca: xoá thất bại (`deleteBackend` lỗi) thì không báo; có file nhưng audit ghi đã xoá thì không báo; gọi kèm `session_id` thì không báo gì.
2. [ ] Lõi · file mới `packages/core/src/sessions/goneChats.ts`, gọi từ `manager.ts` → `sync` (file này chỉ được tăng tối đa 10 dòng). Kết quả thêm trường `gone: string[]`. Kiểm file bằng `stat`, không đọc cả log; chỉ đọc `audit.jsonl` khi có id thiếu file, và chỉ một lần. Id không hợp lệ thì bỏ qua.
3. [ ] Hợp đồng · `packages/protocol/src/index.ts` (`SessionSyncResult`, tăng `PROTOCOL_VERSION`; xem T-386 có tăng cùng lúc không), `docs/adapters/protocol.md`.
4. [ ] Studio · `coreSync.ts`: hàm thuần bỏ các chat trong `gone` khỏi danh sách, có test; `App.tsx` → `syncWithCore` gọi nó (`gone` thiếu = lõi cũ, bỏ qua). **Giữ lại** chat đang mở trên màn hình, đang chạy, đang gửi tin, hoặc đang ghim; lần mở app sau xét lại.
5. [ ] e2e · `core-sync.spec.ts`: chờ danh sách lưu xong, chép các khoá `silence.chat.*` và khoá danh sách; xoá chat, đóng thông báo Undo, chờ thư mục chat trong lõi mất; ghi trả các khoá cũ rồi `win.reload()` → tên chat không quay lại. Cách này đỏ ổn định, không phụ thuộc lúc Chromium ghi đĩa.
6. [ ] Docs · `chat.md` (đoạn Mất điện), `codemap.md`. Kiểm: `pnpm --filter @silence/core typecheck`, hai file `coreSync.test.ts`, e2e `core-sync.spec.ts`, tsc Studio, `check:docs`, `check:long-files`.

## Tiêu chí xong

- [ ] Lõi chỉ báo chat đã xoá khi đủ bằng chứng; đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/coreSync.test.ts` và `pnpm --filter @silence/core typecheck`
- [ ] Tên chat đã xoá không quay lại; chat đang mở, đang chạy, đang gửi, đang ghim và chat lõi chưa từng có thì giữ — kiểm: `pnpm --filter @silence/studio exec vitest related --run src/renderer/coreSync.ts` và `pnpm --filter @silence/studio test:e2e core-sync.spec.ts`
- [ ] Kiểu Studio, docs, độ dài file đạt — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .`, `pnpm check:docs`, `pnpm check:long-files`
- [ ] (CI) toàn bộ test lõi, Studio, e2e

## Rủi ro còn lại

Chat bị dọn theo Settings → Data (giữ N ngày) cũng có dòng `session.delete`, nên bản xem lại trong Studio, nếu còn sót, sẽ mất theo. App bị giết đúng lúc lõi đã xoá file mà chưa ghi audit thì tên vẫn sót như hiện nay.
