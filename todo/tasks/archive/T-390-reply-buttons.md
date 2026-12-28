---
id: T-390
title: Nút trả lời nhanh dưới câu trả lời của AI
type: feature
status: done
phase: verify
area: [studio, core]
size: M
model: opus
model-build: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-390-reply-buttons
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Muốn:** dưới câu trả lời kết thúc bằng câu hỏi, app Claude vẽ một hàng nút ngắn (nút khuyến nghị trắng, nút khác xám), bấm là trả lời; muốn 5ilence cũng có, cả Studio và điện thoại.
- 👤 **Chọn:** kiểu nút phẳng như app Claude nền tối (PR 633).
- 👤 **Yêu cầu:** effort high lúc lập kế hoạch, medium lúc viết code, low lúc làm git.
- Nguồn: chat gốc `local_1eaf9e77-9b2c-4dfb-8d7e-f4f41af236fd` · 2026-12-28

## Mục tiêu

AI nào trả lời xong mà cần user chọn hay đồng ý thì gửi kèm 1–4 câu trả lời ngắn; user bấm một nút là trả lời đúng bằng chữ trên nút, ở Studio và điện thoại.

## Phạm vi

**Làm:** công cụ lõi chung cho mọi AI, nút ở Studio và điện thoại, giữ qua tải lại trang và mở lại chat.
**Không làm:** nút ở trang chính của điện thoại; nút cho việc vắng mặt; nút làm thao tác của app (commit, mở PR, duyệt quyền); đoán nút từ chữ của câu trả lời; phím tắt riêng.

## Đọc trước

- `packages/core/src/steps/steps.ts` + `sessions/manager.ts` (`updateSteps`, `isStepsCall`, `finishTurn`, `history`, `sync`, `promptFromPhone`): công cụ lõi cùng kiểu (T-348, `todo/tasks/archive/T-348-step-list.md`).
- `packages/core/src/permissions/approval.ts` (`UNSEEN`), `sessions/phone.ts` (`phoneText`, `PhoneStream`).
- Studio: `App.tsx` (`send`, xử lý sự kiện `steps`), `ChatPane.tsx` (`groupTurns`), `coreSync.ts`, `openedChat.ts`. Điện thoại: `remote/Chat.tsx`, `remote/chatState.ts`.

## Thiết kế

Chữ của nút lấy từ đâu:

- **a. Công cụ lõi `suggest_replies` (chọn).** AI gọi công cụ ngay trước khi viết câu trả lời cuối. Chạy với mọi AI nhận công cụ của lõi (Claude, Codex, agy, ACP); không có hay không gọi thì không có nút. Giá: thêm một lần gọi model ngắn ở câu trả lời có nút, và thêm khoảng 200 token lời dặn.
- **b. Khối chữ cố định trong câu trả lời, lõi cắt đi.** Không tốn lần gọi, nhưng phải cắt ở mọi đường (đang chảy, lịch sử, Copy, điện thoại, chuyển AI, transcript ngoài), AI viết sai một chữ là user thấy mã rác, và file AI trích dẫn có khối đó thì thành nút giả.
- **c. Đọc câu hỏi cuối từ chữ.** Không cần AI làm gì, nhưng đoán sai kiểu viết khác, và chữ trích từ web thành nút. Bỏ.

**Đã chốt (a):**

- `suggest_replies { replies: string[] }`: 1–4 câu, câu khuyên đứng đầu, mỗi câu ≤ 60 ký tự, một dòng. Quá dài, trùng, có ký tự ẩn (`UNSEEN`), bắt đầu bằng `/` `!` `#`, có `@` đầu từ (CLI hiểu là lệnh hay đính kèm file), hoặc có bí mật thì từ chối cả lời gọi kèm lý do; không cắt chữ, vì chữ trên nút phải đúng là chữ gửi đi.
- **Lời dặn** (`REPLIES_HINT`), mở đầu bằng "If you have the `suggest_replies` tool" (chat Codex mở từ trước không nhận công cụ mới): dùng khi câu trả lời kết thúc mà cần user chọn hay đồng ý; câu trả lời vẫn hỏi đủ bằng chữ; câu phải trả lời thì mới làm tiếp được thì dùng công cụ hỏi; không dùng khi không có gì chờ user. `fixPrompt` và `writerPrompt` nhắc gửi lại nút, vì vòng sửa xoá nút cũ.
- **Lõi giữ trong lượt** (`s.replies`, lần gọi sau thay lần trước). Xoá khi lõi tự gửi thêm việc trong lượt (vòng tự kiểm, review, tách worktree) hoặc AI mở thẻ câu hỏi. Không dựa vào "AI gọi công cụ khác sau đó": thứ tự sự kiện khác nhau giữa các CLI, AI con chạy nền cũng làm mất nút.
- **Cuối lượt:** chỉ khi `completed`, kiểm không đỏ, không có plan chờ, không phải chat vắng mặt hay AI con. Ghi `replies {id, items}` ngay trong bản ghi `turn_end` và sự kiện `done` (không thêm loại bản ghi hay sự kiện), nên rewind, fork, đồng bộ đi theo sẵn. Studio giữ trên dòng `worked`; điện thoại đọc từ lịch sử sau `done`.
- **Hiện khi:** đúng lượt cuối đã tới AI, chat rảnh, không có thẻ quyền, câu hỏi, plan, tin đang chờ gửi. Mất khi user gửi bất cứ gì, từ bất kỳ máy nào.
- **Bấm là gửi ngay**, đúng chữ trên nút, như user gõ; chữ và ảnh đang soạn trong ô còn nguyên. Khoá cả hàng sau lần bấm đầu.
- **Chống trả lời nhầm câu:** `session.prompt` nhận thêm `reply_to: id`. `prompt()` kiểm trong đúng bước giữ `s.starting`: id còn là của lượt cuối (`s.offer`, nạp lại khi mở lại, rewind, fork), chữ là một trong `items`, chat rảnh; không thì `reply_over`. Bản ghi `user` và audit ghi `reply_to`, để phân biệt bấm với gõ.
  - Điện thoại: tin có `reply_to` không bao giờ vào hàng chờ `waiting` (tin chờ sẽ đi sau, thành câu trả lời cho câu khác); vẫn chống trùng theo `request_id`, kiểm trước `reply_to`; hết chỗ chạy thì xếp hàng lượt như Studio. `Order` và `SayDraft` giữ `reply_to`.
  - Bị từ chối: gỡ dòng user vừa vẽ, không đổ chữ vào ô nhập, không có Retry, một dòng báo "câu hỏi này đã qua", đọc lại lịch sử. Kiểm cách Studio nhận ra mã lỗi (RPC bị từ chối ở Studio hiện chỉ có chữ).
- **Chữ không dính nhau:** chữ trước và sau lời gọi phải cách một dòng trống ở Studio và điện thoại (T-126); cả khi lời gọi bị từ chối.
- **Bí mật:** từ chối câu mà `phoneText(x) !== x`, để điện thoại không hiện hay gửi chữ đã che.
- **An toàn:** nút chỉ là một tin của user. Không duyệt thẻ quyền, không đổi chế độ, không chạy lệnh; lệnh AI làm sau đó vẫn qua Risk Engine. Vẽ bằng chữ thường. Công cụ không hỏi quyền ở mọi chế độ (kể cả Ask/Plan) vì chỉ hiện chữ; AI con không được gọi. Còn lại: nội dung lạ có thể xui AI đề xuất câu xấu, user đọc trước khi bấm.
- **Studio:** `components/ReplyButtons.tsx`, cuối đoạn chat, khung bo góc viền mảnh, nút 28px, nút đầu `--btn`, còn lại `--btn-2`, tự xuống hàng, chữ dài xuống dòng. `role="group"` + nhãn; Tab tới được, không tự lấy focus, không phím tắt.
- **Điện thoại:** `remote/Replies.tsx`, cuối đoạn chat, nút ≥ 44px, nút đầu trắng bên trái; ẩn khi tắt Messages to chats, mờ khi mất mạng.

## Kế hoạch

1. [x] Lõi: `replies/replies.ts` (`checkReplies`, `repliesTool`, `REPLIES_HINT`) + test; `CHAT_SYSTEM`; `risk/classify.ts` (INTERNAL), `permissions/modes.ts`, chặn AI con ở `decideInner`; `manager.ts` (`s.replies`, `finishTurn`, `closeTurn`, `s.offer`, `prompt`, `promptFromPhone`); `fixPrompt`, `writerPrompt`. Kiểm: `src/replies`, `src/sessions/replies.test.ts`, `permissions.test.ts`, `browser.test.ts`.
2. [x] Protocol 0.1.62: `replies` trong `done` và `turn_end`, `reply_to`, `reply_over`; `phone.ts` (`phoneRecord`, chữ không dính), `core.ts` cho qua `reply_to`. Kiểm: typecheck, `phone.test.ts`.
3. [x] Studio: dòng `worked` có `replies`, `App.tsx`, `ReplyButtons.tsx`, `openedChat.ts`, CSS, `i18n.ts`. Kiểm: vitest liên quan.
4. [x] Điện thoại: `chatState.ts`, `Replies.tsx`, `Chat.tsx`, `text.ts`. Kiểm: vitest `src/remote`.
5. [x] E2E `replies.spec.ts` (Studio) và ca trong `phone-send.spec.ts`; ảnh tối, sáng, hẹp.
6. [x] AI thật: `replies.live.test.ts` với Claude và Codex (agy hết hạn mức tới khoảng 2027-01-01 → T-301).
7. [x] Docs: `chat.md`, `phone.md`, `protocol.md`, `security/permissions.md`, `security/risk-catalog.md`, `codemap.md`; rule nếu đổi.

## Tiêu chí xong

- [x] AI gọi `suggest_replies` thì cuối lượt có nút; chữ không hợp lệ bị từ chối kèm lý do; lượt lỗi, bị dừng, còn plan hay kiểm đỏ thì không có nút; chữ trước và sau lời gọi không dính nhau — kiểm: vitest `src/replies src/sessions/replies.test.ts` → 16/16, 20/20
- [x] Bấm nút cũ bị từ chối, không thành tin, không vào hàng chờ, kể cả khi máy khác vừa gửi, lõi vừa khởi động lại, hết chỗ chạy hay lượt trước không chạy được — kiểm: `src/sessions/replies.test.ts` → 16/16
- [x] Công cụ không hiện thẻ hỏi ở mọi chế độ, AI con không gọi được, bấm nút không duyệt thẻ quyền nào — kiểm: `permissions.test.ts`, `src/sessions/replies.test.ts`, toàn bộ test lõi một lần ở máy → permissions xanh; toàn bộ test lõi ở máy: 3507 pass ngoài `src/jobs`; `src/jobs` 412 pass, 1 quá giờ 150 giây ("the disk, counted inside the sandbox…", chưa rõ có quá giờ trước thay đổi này không) → CI xác nhận
- [x] Studio: một cú bấm gửi đúng chữ trên nút, chữ đang soạn còn nguyên, nút mất khi gửi, còn sau khi tải lại trang — kiểm: `replies.spec.ts` + ảnh tối và sáng → 1/1, ảnh đã xem (tối, sáng, hẹp)
- [x] Điện thoại: như trên, nút ≥ 44px — kiểm: e2e điện thoại + ảnh tối và sáng → 1/1, ảnh đã xem
- [x] Claude và Codex thật tự gửi nút khi hỏi user chọn, không gửi cho câu trả lời thường — kiểm: `SILENCE_LIVE_REPLIES=claude,codex pnpm exec vitest run replies.live` → Claude 7/7 lượt, Codex 9/9 lượt (18/18 câu cần chọn) với lời nhắc bản cuối; không gửi thừa lần nào
- [ ] Test lõi, Studio, e2e, `check:docs` xanh (CI)
- [ ] (user) Bấm thử một nút trên iPhone

## Phát sinh

- agy thật chưa thử được: đã ghi vào T-301.
- Thoát 5ilence ngay lúc lượt vừa xong, khi git chưa chụp xong: Studio còn hiện nút mà lõi không biết, bấm thì bị từ chối (không gửi nhầm gì). AI soát PR nêu, chưa sửa.

## Nhật ký

### 2026-12-28 · plan · Opus
- Phản biện độc lập 1 vòng: 2 lỗi nặng, 9 lỗi vừa. Đã đối chiếu code và sửa vào Thiết kế: tin bấm nút rơi vào hàng chờ của điện thoại rồi đi trả lời câu khác; nút bị từ chối quay lại ô nhập thành tin thường; chữ dính nhau; fork làm mất bản ghi mới; vòng sửa làm mất nút.
- Đã bỏ: bản ghi và sự kiện `replies` riêng → nằm trong `turn_end` và `done`. Bỏ luật "xoá khi công cụ khác chạy sau".
- Bản sửa mới tự rà, chưa rà độc lập lần hai.

### 2026-12-28 · build, verify · Opus
- Phát hiện: Codex quên gọi công cụ dù có lời dặn (2/8). Nhắc mỗi tin qua `additionalContext` thì 18/18; thêm "nếu có công cụ này" thì tụt còn 8/12 nên không ghi điều kiện. Chat Codex cũ không có công cụ vẫn trả lời bình thường.
- Đã thử, bỏ: viết lại `REPLIES_HINT` mạnh hơn → Codex không khá hơn.
- Phát hiện (e2e): dòng `sys` nằm trong phần "Worked for" bị gấp nên user không thấy → báo ngay chỗ hàng nút (`replyOver`).
- Phát hiện (test lõi): `replies.ts` nạp `jobs/phone.ts` nên thành vòng nạp với adapter Codex, việc nền Codex hỏng lúc bắt đầu → tách `check.ts`; `replies.ts` chỉ được nạp kiểu.
