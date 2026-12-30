---
id: T-405
title: Rewind, Restore code và Fork cắt đúng tin user chọn khi màn hình có tin mà lõi không có
type: fix
status: done
phase: verify
area: [core, studio]
size: M
model: opus
effort: high
depends: []
branch: fix/T-405-rewind-cut
created: 2026-12-30
updated: 2026-12-31
---

## Ý bạn

- 🤖 **Báo:** phát sinh khi làm T-372.16: khung chat đếm cả tin mà lõi chưa từng nhận nên Rewind có thể cắt lệch.
- 👤 **Chọn:** thêm vào danh sách việc · 2026-12-30
- 👤 **Yêu cầu:** "Dựng lại lỗi Rewind cắt lệch tin, lập kế hoạch rồi hỏi bạn duyệt" · 2026-12-31

## Mục tiêu

User chọn tin nào thì Rewind, Restore code, Fork cắt đúng tin đó, hoặc báo lỗi và không đổi gì. Không bao giờ lặng lẽ cắt ở tin khác.
Mức **Rủi ro** (skill `giao-viec`): sửa chỗ quyết định phần chat bị xoá và file bị ghi đè.

## Phạm vi

**Làm:** cắt đúng tin ở Rewind, Restore code, Fork, Summarize; cộng bước 4 (Fork chat Codex / agy) nếu user đồng ý ở cổng duyệt.
**Không làm:** đổi cách đánh số lượt; xoá khỏi màn hình tin chưa gửi được; app điện thoại (không có Rewind).

## Đọc trước

- `packages/core/src/sessions/rewind.ts` → `checkImage`, `cutInCli`, `turnAfter`; `rewindChat.ts` → `preview`, `rewindInner`; `manager.ts` → `forkInner`, `summarizeInner` (đã so nội dung tin, là mẫu), `abort`, `startTurn` (khối `catch` ghi `undelivered`).
- `apps/studio/src/renderer/messageMenu.ts` → `cutParams`; `coreSync.ts` → `match` (đã ghép được tin trên màn hình với tin của lõi, kể cả tin lõi không có); `App.tsx` → `cutEngineHistory`, `previewRewind`, `restoreCodeTo`, `forkChat`, `forkFrom`, `summarize…`.
- Việc cũ: T-147 (số lượt nhảy cóc), T-269 / PR 428 (tin AI không khởi động được thì lõi vẫn giữ, cờ `undelivered`), T-381 (`session.sync`), T-372.16 / PR 665 (`checkImage`).

## Tái hiện

`packages/core/src/sessions/miscount.test.ts`, Codex và agy giả, 6 ca đỏ trên `main` bbf89496.

1. Gửi "one", "two"; khi "two" đang chạy gửi "lost" → lõi từ chối ("a turn is already running"), màn hình vẫn giữ "lost" kèm thẻ lỗi. Gửi tiếp "three", "four".
2. Rewind về "three": Studio gửi `keep_user_turns: 3, text: "three"`.
- **Mong đợi:** lõi còn "one", "two".
- **Thực tế:** trả `ok`, lõi còn "one", "two", **"three"**; chỉ "four" bị bỏ. Màn hình bỏ "three", nên AI vẫn nhớ tin user tưởng đã bỏ, và Restore code không trả file của lượt đó.

Các ca khác:
- Tin bị Stop lúc còn xếp hàng: lõi không ghi gì, màn hình vẫn giữ → lệch như trên.
- Restore code to here: `session.rewind {conversation: false, code: true}` không so `text` với AI nào, **kể cả Claude**; `session.rewind_preview` không nhận `text`, nên bảng file xem trước cũng của lượt khác.
- Tin trùng chữ ("go on" bị từ chối rồi gửi lại): so nội dung không phát hiện được, vẫn cắt lệch một tin (đã thử).
- Chat chỉ có Claude: Rewind bị `cutPoint` từ chối, nên không rewind được tới tin nào sau tin lạc. Trừ khi đã nén ngữ cảnh: `cutPoint` không chạy, cắt lệch như trên (đọc code).
- **Fork từ giữa một chat Codex hoặc agy luôn hỏng**, dù đếm đúng: `forkInner` tìm chỗ cắt bằng `cutFor`, chỉ đọc được transcript của Claude. Studio thay bằng chat trống, AI không nhớ gì (`forkSession.ts` → `forgot`).

Hướng lệch: màn hình đếm **thừa** nên lõi cắt **muộn** (bỏ sót), không xoá nhiều hơn user chọn.

## Thiết kế

- a) Lõi chỉ từ chối khi nội dung không khớp: chat có tin lạc thì không rewind được tới các tin sau nó, và không bắt được tin trùng chữ.
- **b) Studio gửi danh sách tin đang hiện, lõi tự ghép với tin nó có.** Khuyến nghị.
  - Tham số mới `shown`: mỗi tin user trên màn hình `{ text, unsent? }`, dòng tóm tắt là `{ turns }`; kèm `pick` = vị trí tin được chọn. `unsent` = Studio biết chắc lõi không nhận.
  - Lõi tìm mọi cách ghép "tin của lõi là dãy con của tin trên màn hình". Mọi cách ghép ra cùng một chỗ cắt → cắt ở đó. Ra nhiều chỗ, hoặc không ghép được → từ chối, không đổi gì. Thử bỏ các tin `unsent` trước, không ra thì thử lại với đủ tin.
  - Mô phỏng 2026-12-31 (600.000 chat ngẫu nhiên, 1–8 tin, chỉ 1–4 câu khác nhau, ~25% tin lạc): cắt nhầm 0; không có dấu `unsent` thì từ chối 24%, có dấu thì 0%. Cách đếm hiện nay nhầm ~29%.
- c) Xoá tin chưa gửi được khỏi màn hình: mất chữ và lỗi user đang đọc.

**Đã thử, bỏ:**
- Studio tự ghép bằng `coreSync.ts` → `match` rồi gửi số đếm: `match` dừng khi hết tin của lõi nên có ca trả "không có gì để cắt", màn hình cắt mà lõi thì không (AI rà nêu).
- Lõi ghi tin bị Stop lúc xếp hàng thành `undelivered`: sai thứ tự với `turn_end` của lượt trước; cách b) không cần.
- Chỉ gửi thêm tổng số tin: chọn đúng tin lạc trùng chữ với tin trước nó thì cắt mất thêm một tin thật.

**Ràng buộc:** so chữ bằng `startsAlike` (`chat.jsonl` bị che bí mật); chat Claude nối từ phiên ngoài vẫn rewind như cũ; client không gửi `shown` thì chạy như cũ; `manager.ts` và `App.tsx` mỗi file thêm tối đa 10 dòng.

## Rà kế hoạch

Một AI riêng rà bản đầu 2026-12-31: 3 nặng, 7 vừa, 3 nhỏ. Đã đổi thiết kế theo lỗi nặng 1, vừa 4–7. Bản mới này tự rà, chưa AI nào rà lại; PR đụng `reviewPaths` nên hai AI soát code lúc merge.

## Kế hoạch

1. [x] Test đỏ lõi · `packages/core/src/sessions/miscount.test.ts` → 6 đỏ. Bước 2 đổi test sang gửi `shown`/`pick`, và thêm ca: tin trùng chữ, chọn chính tin lạc, Claude, Claude đã nén ngữ cảnh, nối từ phiên ngoài, tin bị che, dòng tóm tắt, không gửi `shown`.
2. [x] Lõi, hàm ghép · file mới `packages/core/src/sessions/locate.ts` (thuần, có test riêng gồm mô phỏng trên với hạt giống cố định). Bỏ qua đuôi "(n images)" mà Studio trước 2026-12-30 gắn vào tin từ điện thoại.
3. [x] Lõi, dùng ở mọi đường cắt · `rewindChat.ts` → `preview`, `rewindInner` (cả khi `conversation: false`); `manager.ts` → `forkInner`, `summarizeInner`. Ghép **trước khi** đổi gì, không miễn cho AI nào.
   - Claude: `cutFor` ghép cùng cách với transcript để ra chỗ cắt của Claude. Chat nối từ ngoài: tin không có giờ gửi được đánh dấu `outside` nên không lẫn với tin của lõi; chọn một tin cũ ở ngoài thì lõi cắt từ lượt đầu tiên nó có.
   - Từ chối: "message not found in the chat (the chat and the core disagree)"; Studio hiện câu dễ hiểu.
4. [x] Lõi, Fork của AI không tự chép phiên · `manager.ts` → `forkInner`: `multi` thêm `!this.ais.can(s.backend, "fork")`, cho cả Fork giữa chat lẫn cả chat. Bản sao mở phiên mới và nhận các lượt đã giữ.
5. [x] Studio · `messageMenu.ts`: `cutParams` gửi thêm `shown`, `pick`; `App.tsx` → `send`: đánh dấu `unsent` khi lõi báo đang bận hoặc lỗi trước khi gọi `session.prompt`; preview gửi cùng tham số. Retry một tin lạc ở cuối chat: lõi không cắt gì, tin được gửi lại.
6. [x] e2e · `rewind.spec.ts`: chat có một tin bị từ chối, Rewind về tin sau nó → màn hình và `chat.jsonl` còn cùng các tin.
7. [x] Docs · `docs/frontend/chat.md`, `docs/adapters/protocol.md`, kiểu và `PROTOCOL_VERSION` ở `packages/protocol`, `docs/codemap.md`.

## Tiêu chí xong

- [x] Rewind, Restore code, preview, Fork cắt đúng tin user chọn hoặc từ chối mà không đổi gì; đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/miscount.test.ts src/sessions/locate.test.ts` → 44 pass (6 ca đầu đỏ trên `main`)
- [x] Fork chat Codex / agy (từ giữa và cả chat) có phiên riêng, AI nhận các lượt đã giữ — kiểm: cùng `miscount.test.ts` → đạt với AI giả; chưa chạy Codex, agy thật
- [x] Các đường cắt cũ không đổi — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/rewind.test.ts src/sessions/undelivered.test.ts src/sessions/imageNumbers.test.ts src/sessions/coreSync.test.ts src/sessions/compact.test.ts src/ais/added.test.ts` và `pnpm --filter @silence/core typecheck` → đạt, thêm `backfill`, `replies`, `splitGroundwork`, `overview`, `reopen`, `changes`, `jsonrpc`
- [x] Studio gửi đúng danh sách và dấu — kiểm: `pnpm --filter @silence/studio exec vitest related --run src/renderer/messageMenu.ts` và tsc Studio → 662 pass
- [x] Trên app: chat có tin bị từ chối vẫn Rewind đúng — kiểm: `pnpm --filter @silence/studio test:e2e rewind.spec.ts` → 2 pass; `chat-list`, `core-sync`, `fork-old-chat`, `replies` cũng đạt
- [x] Docs, độ dài file — kiểm: `pnpm check:docs`, `pnpm check:long-files` → đạt
- [ ] (CI) toàn bộ test lõi, Studio, e2e

## Phát sinh

- Bấm Stop đúng lúc tin đang chuẩn bị gửi: lõi ghi tin như bình thường dù Claude chưa nhận (`manager.ts` → `startTurn`, chỗ `s.aborted || this.quitting`), nên lõi đếm một lượt mà Claude không có. Rewind giờ vẫn tìm đúng chỗ. AI rà nêu, chưa tái hiện.

## Nhật ký

### 2026-12-31 · plan · Opus
- Phát hiện: Fork cả chat Codex / agy mở lại **đúng phiên của chat gốc** (`codex/index.ts` gửi `thread/resume` cùng id; chỉ `claude/index.ts` đọc `resume.fork`), nên hai chat ghi chung một phiên. Đọc code, chưa chạy với Codex thật.
- 👤 Duyệt, sửa cả Fork.

### 2026-12-31 · build · Opus
- Phát hiện: ngay sau một lần Rewind, transcript của Claude vẫn còn phần đã cắt tới khi có tin mới, nên bỏ phần đuôi thừa khi so (`transcriptCut`).
- Phát hiện: chat từ trước `chat.jsonl` không có tin nào ở lõi mà AI vẫn nhớ, nên không được coi là "không có gì để cắt".

### 2026-12-31 · soát PR 677 · Opus
- Hai AI soát, 2 lỗi nặng thật: bản đầu bắt mọi tin trong transcript Claude phải khớp màn hình, nên một lần Stop ("[Request interrupted by user]") làm Rewind bị từ chối, và chat có từ trước `chat.jsonl` bị cắt sai.
- Quyết định: so transcript với danh sách tin lõi biết chắc, cho phép dòng thừa; không chắc thì Claude mở phiên mới kèm các lượt đã giữ, vì lõi biết đúng các lượt đó.

### 2026-12-31 · soát vòng 2 · Opus
- Còn 2 lỗi nặng thật, đều ở chat Claude bắt đầu ngoài 5ilence. Nguyên nhân chung: chỗ cắt tính ở hai nơi (`cutInCli` theo bản ghi của lõi, `known` có cả tin cũ).
- 👤 **Chọn:** tính ở một nơi; vẫn Rewind được về tin từ bên ngoài.
- Quyết định: `askedCut` trả luôn `cli` (phần AI phải bỏ); có `shown` thì không gọi `cutInCli`. Test ngẫu nhiên với đủ loại tin tìm ra thêm một ca: tin bị Stop rồi gửi lại đúng chữ đó, ngay sau một lần Rewind; nay chỉ cắt trong phiên cũ khi hai khả năng ra cùng một chỗ.

### 2026-12-31 · soát vòng 3 · Opus
- 1 lỗi nặng thật: dòng tóm tắt đếm theo số lượt, có thể cao hơn số tin thật khi số lượt nhảy cóc. Nay lõi lấy số tin từ bản ghi `summary` của nó; không có bản ghi mà ra nhiều chỗ thì từ chối.
- 1 lỗi nhỏ thật: tin đầu tiên của Claude mà phía trên có tin lạc thì bị từ chối thừa. Nay mở phiên mới.
