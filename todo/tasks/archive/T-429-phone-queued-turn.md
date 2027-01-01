---
id: T-429
title: Lượt điện thoại bấm mà phải chờ chỗ thì xét lại quyền khi tới phiên
type: fix
status: done
phase: verify
area: [core, studio]
size: S
model:
effort: high
depends: []
branch: fix/T-429-phone-queued-turn
created: 2027-01-01
updated: 2027-01-02
---

## Ý bạn

- 🤖 **Cảnh báo:** AI soát PR 711 (T-415.5) thấy lượt do nút bấm trên điện thoại, khi phải chờ chỗ, không được xét lại quyền lúc chạy.
- 👤 **Chọn:** đưa vào danh sách việc, nên làm sớm · 2027-01-01
- 👤 **Yêu cầu:** làm việc này trước T-418 vì nhỏ hơn · 2027-01-02

## Mục tiêu

User rút quyền của điện thoại thì lượt điện thoại đã bấm mà chưa chạy cũng không được chạy, như tin nhắn thường. Mức Rủi ro (`effort: high`): đổi cách xét quyền, nhiều chat cùng chờ chỗ.

## Phạm vi

**Làm:** lượt của điện thoại trong `SessionManager.queue`: nút đổi AI (`goOnWith`), nút trả lời nhanh (`click`).
**Không làm:** lượt của Studio; lượt đã bắt đầu chạy; tin nhắn thường (`sendOut` đã xét); giữ lượt bị huỷ lại để gửi sau.

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `prompt` (`full`), `pump`, `abort`, `closeSession`, `sendOut`, `click`, `goOnWith`, `phoneIsOut`
- `packages/core/src/sessions/phonePick.ts` → `undo`, `answered`; `limitWaits.ts` → `ended`, `moved`
- T-415.5 (archive), `docs/security/permissions.md` → T-415.5; `docs/frontend/phone.md` → Tin chờ

## Tái hiện

1. Hết chỗ chạy (giới hạn 1, chat khác đang chạy). Trên điện thoại bấm nút đổi AI, hoặc nút trả lời nhanh → lượt vào hàng chờ.
2. Ở Studio tắt **Messages to chats** (hoặc ngắt điện thoại, tắt Remote control).
3. Chat kia xong.

Mong đợi: lượt không chạy. Thực tế (đọc code): `pump` gọi thẳng `start()`, lượt chạy; `phoneIsOut` chỉ giữ `waiting`, không đụng `queue`.

## Thiết kế

**Đã chốt:** tới phiên thì hỏi lại; không còn quyền thì lượt kết thúc như khi bấm **Stop** lúc đang chờ, kèm lý do. Không ghi tin vào `chat.jsonl`, nên bản ghi chờ hạn mức còn nguyên để bấm lại.

- **Hỏi lại khi tới phiên, theo thứ tự:** `goOnWith` hỏi dự án còn được phép không (chậm, chạy git), rồi mới `phoneMayWrite`. Sau đó, không `await` nữa: mục đó còn trong hàng, lõi không đang tắt, chat không ở Bypass, bộ đếm không đổi → chạy. Hỏi lỗi hay quá 15 giây (`within`) = từ chối, để một ổ mạng treo không giữ chỗ của mọi chat.
- **Trong lúc hỏi:** mục vẫn nằm trong hàng, đánh dấu đang hỏi, giữ chỗ bằng `draining`. `pump` **bỏ qua** mục đang hỏi (không thì lặp vô tận khi giới hạn ≥ 2). Stop, Stop everything, đóng chat gỡ nó như hiện nay. So theo **mục**, không theo chat: sau Stop, Studio có thể xếp một lượt mới của chính chat đó.
- **Bộ đếm `outs`:** tăng ở dòng đầu `phoneIsOut`, trước mọi `await`. Đọc cùng chỗ đọc `stops` (`promptFromPhone`, `goOnWith`) rồi truyền xuống, để bắt cả lúc chat còn đang được mở lại.
- **`phoneIsOut`** huỷ ngay các lượt của điện thoại đang chờ. `remote.set { enabled: false }` gọi thêm một lần **sau** khi đã ngắt: hôm nay lần bấm lọt vào giữa vẫn chạy.
- **Tin thường đứng sau lượt bị huỷ:** giữ với lý do `off`, không phải "lượt trước lỗi".
- **Lý do hiện cho user:** sự kiện `error` mang mã (`chats_off`, `chat_bypass`, `not_allowed`) để điện thoại hiện câu đã dịch.
- **Như tin thường:** tắt công tắc rồi bật lại trước khi tới phiên thì vẫn chạy. Nút trả lời nhanh không xét lại dự án, vì tin thường đang chờ cũng không xét.
- **Chấp nhận:** nút trả lời nhanh hiện lại trên điện thoại, còn Studio thì không, giống Stop lúc đang chờ hôm nay.
- Lựa chọn AI chưa chắc (`picks.begin`) để nguyên: `of` đã bỏ qua nó, như khi Stop. Cùng `request_id` gửi lại: trả lời như cũ, không chạy (giữ luật T-415.5); bấm mới thì chạy.
- **Bỏ:** đưa lượt của nút vào `waiting` như tin thường, vì nút trả lời nhanh không được gửi muộn (T-390), và nút đổi AI cần mang theo mã AI. **Bỏ:** ném lỗi trong `startTurn`, vì ở đó tin bị ghi là chưa gửi được và làm mất bản ghi chờ hạn mức.

## Kế hoạch

1. [x] Test đỏ: `goOnWith.test.ts`, `replies.test.ts` → rút quyền lúc lượt đang chờ, lượt vẫn chạy
2. [x] Chuyển hàng chờ lượt ra `packages/core/src/sessions/turnLine.ts` (thêm, gỡ theo chat, lấy lượt kế, lượt của điện thoại); `manager.ts` chỉ nối dây, không dài thêm quá 10 dòng (`pnpm check:long-files`)
3. [x] `manager.ts`: `prompt` đánh dấu lượt của điện thoại kèm điều kiện; `pump` hỏi lại; `phoneIsOut` huỷ; `core.ts` → `remote.set`. Điện thoại: câu cho mã lỗi nếu còn thiếu (`remote/text.ts`)
4. [x] Docs: `docs/security/permissions.md` (T-415.5, Dừng), `docs/frontend/phone.md` (Tin chờ), `docs/codemap.md` nếu có mục hàng chờ

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau, cho cả hai nút — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/goOnWith.test.ts src/sessions/replies.test.ts` → đỏ 4/4 trước khi sửa, sau sửa xanh
- [x] Tắt **Messages to chats**, chuyển Bypass, bỏ dự án, ngắt điện thoại: lượt đang chờ không chạy, chat vẫn chờ hạn mức bằng AI cũ, bấm mới thì chạy được — kiểm: như trên → pass
- [x] Stop, Stop everything hay đóng chat đúng lúc đang hỏi lại quyền: không chạy, chỗ trống về cho chat kế — kiểm: như trên → pass
- [x] Giới hạn 2 trở lên: hỏi lại đúng một lần, không treo; hỏi quá lâu thì từ chối và trả chỗ — kiểm: như trên → pass (48 test ở hai file)
- [x] Lượt của Studio đang chờ vẫn chạy, đúng thứ tự, không quá giới hạn — kiểm: thêm `src/sessions/waiting.test.ts`, `src/sessions/manager.test.ts` → 8 file, 220 pass
- [x] `pnpm --filter @silence/core typecheck`, `pnpm check:docs`, `pnpm check:long-files` xanh → xanh; `vitest related` của Studio: 103 pass
- [ ] (CI) toàn bộ test

## Nhật ký

### 2027-01-02 · plan · Opus
- Một AI riêng rà kế hoạch: 1 nặng, 4 vừa, 4 nhỏ. Đã kiểm trong code; đưa 7 lỗi vào Thiết kế. Hai ý nhỏ không theo: xét lại dự án cho nút trả lời nhanh, nút hiện lại trên Studio (lý do ở Thiết kế).
- T-416 cũng sửa `manager.ts` nhưng ở đoạn khác; tách `turnLine.ts` gọn để dễ merge.
- Bước kế: user duyệt, rồi bước 1.

### 2027-01-02 · build · Opus
- Quyết định: lượt bị huỷ kết thúc là `error` kèm mã (không `interrupted`), để điện thoại và Studio hiện lý do.
- Để `manager.ts` không quá dài: chuyển `toQuestions`, `toAnswer` sang `sessions/cardInput.ts`.
- Stop đúng lúc đang hỏi: lượt bỏ ngay, chỗ trống trả lại khi hỏi xong (tối đa 15 giây).
