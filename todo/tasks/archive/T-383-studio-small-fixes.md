---
id: T-383
title: Hai lỗi nhỏ ở Studio: tách nhánh mất trí nhớ, Ctrl+J trong terminal
type: fix
status: done
phase: verify
area: [studio, core]
size: M
model: opus
depends: []
branch: fix/T-383-studio-small-fixes
created: 2026-12-28
updated: 2026-12-30
---

## Ý bạn

- 👤 **Hỏi:** "có thể gộp các việc nào lại chung với nhau để làm chung 1 lần"
- 🤖 **Đề xuất:** gộp T-383, T-384, T-373 vì đều nhỏ và cùng phải kiểm trên app thật; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "ghi cả 4 nhóm vào danh sách việc" · 2026-12-28

## Mục tiêu

Sửa hai lỗi nhỏ user gặp ở Studio trong một PR (lỗi thứ ba, T-384, tách ra 2026-12-30). Mỗi lỗi có test đỏ trước khi sửa.

## Phạm vi

### T-383

Tách nhánh một chat chưa mở lại từ lần chạy trước thì AI bắt đầu với trí nhớ trống, chỉ báo ở Output (`App.tsx` → `forkLiveSession`): mở lại phiên gốc rồi mới tách để AI nhớ; không được thì nói rõ ngay trong chat. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus

### T-384

Tách ra lại thành việc riêng, user chọn để sau 2026-12-30: `todo/tasks/T-384-deleted-chat-name.md`.

### T-373

Ctrl+J (và phím tắt khác của app ghi `inTerminal`) không chạy khi con trỏ đang trong terminal: đo 2026-12-27 thì Ctrl+J không đóng khung công cụ, xterm có vẻ nuốt phím trước `App.tsx → onKey`. Thêm e2e đỏ trước (`e2e/terminal.spec.ts`). Phát sinh T-372.2, user chọn 2026-12-27 · type fix, size S · model: sonnet

## Mức (skill `giao-viec`)

| Phần | Mức | Vì sao |
|---|---|---|
| A · T-383 tách nhánh chat cũ | Thường | 3 file code ở Studio; dùng lại đúng đường mở lại chat mà gửi tin và Rewind đã dùng; không xoá gì của user |
| C · T-373 Ctrl+J trong terminal | Nhỏ | 2 file code, cách sửa rõ |
| B · T-384 tên chat đã xoá | **Rủi ro** | Làm Studio tự bỏ chat khỏi danh sách đã lưu. Bản lưu đó có các bước, diff, thẻ mà lõi không giữ: bỏ nhầm là mất hẳn. Còn đụng RPC và `manager.ts` |

**Đề xuất: PR này (và bản thử hai AI) chỉ gồm A + C. B làm ở PR riêng**, kế hoạch ở `T-384-deleted-chat-name.md`; trước khi code B cần một AI riêng rà kế hoạch đó (chưa làm).
A + C gộp: mức Thường. Script lúc merge không soát (không đụng `reviewPaths`, dự kiến dưới 15 file và 600 dòng) nên cần một AI riêng soát code trước khi commit.

## Đọc trước

- `apps/studio/src/renderer/App.tsx`: `forkLiveSession`, `forkLines`, `tellAiLost`, `createLiveSession`, `cutEngineHistory` (mẫu "mở lại rồi thử lại" đã có), effect tạo `new Terminal(...)`, effect có `onKeyIn`. Tìm theo tên hàm, số dòng sẽ lệch.
- `apps/studio/src/renderer/appMenu.ts`: `SHORTCUTS`, `shortcutFor`.
- `docs/frontend/chat.md` → **Fork Chat** và **Màn hình và lõi luôn cùng số tin**; `docs/frontend/layout.md` → dòng **Phím**; rule `.claude/rules/frontend-shell.md`, `.claude/rules/studio-e2e.md`.
- Việc cũ: T-381 (`todo/tasks/archive/T-381-screen-core-sync.md`; PR #618, #623): AI treo lúc tách nhánh thì báo lỗi và **không** tạo chat trống thay thế. Giữ nguyên điều đó. T-137: chat tách nhánh chép AI, model, effort của chat gốc.

## Bối cảnh (nguyên nhân, đọc từ code ở `5f3f60b1`)

- **A.** Sau khi mở lại app, một chat cũ chỉ được mở trong lõi khi user gửi tin đầu tiên. `session.fork` gọi `this.get(id)`, chỉ thấy chat đang mở, nên trả `unknown session`. `forkLiveSession` bắt mọi lỗi (trừ lỗi hết giờ), ghi một dòng vào Output rồi tạo **chat trống**. Màn hình vẫn có tin cũ, lõi và AI thì không có gì. Rewind từng bị đúng lỗi này và đã sửa ở `cutEngineHistory`; Fork bị bỏ sót.
- **C.** `onKey` nghe ở `window`, pha bubble. Theo hiểu biết về xterm (không đọc mã thư viện), phím nào nó gửi cho shell thì nó chặn lan tiếp; Ctrl+J là ký tự xuống dòng nên bị chặn. Đo ngày 2026-12-27: Ctrl+J không đóng khung. Suy ra, chưa đo: ba phím `inTerminal` còn lại (Ctrl+Alt+U, Ctrl+Shift+D, Ctrl+Shift+B) xterm không dùng nên vẫn chạy.

## Ràng buộc cho người viết code (A + C)

- `App.tsx` (4207 dòng) và `i18n.ts` (2103 dòng) đã quá 2.000: mỗi file chỉ được **tăng tối đa 10 dòng** so với `origin/main`. Logic mới của A nằm ở file riêng.
- Chỉ sửa trong `apps/studio/` và `docs/`. Không sửa `packages/`, không đổi RPC, không đụng `coreSync.ts` và `syncWithCore` (phần B).
- Không sửa file nào trong `todo/`; chat điều phối lo việc đóng.
- Không đổi: đường tách nhánh khi chat gốc đang mở; hộp báo lỗi khi AI treo (`app.forkFailed`); danh sách phím trong `SHORTCUTS`; hành vi Ctrl+K.
- Test đỏ mà chạy ra **xanh** trước khi sửa: dừng và báo, đừng sửa test cho đỏ.

## Kế hoạch A + C

0. [x] Chuẩn bị: `pnpm install`, `pnpm build:core` ở gốc worktree.

### C · Ctrl+J trong terminal

1. [x] **Test đỏ** · `apps/studio/e2e/terminal.spec.ts`, thêm một `test` (giữ test cũ nguyên). Mở terminal như test cũ, bấm vào `.xterm`, rồi:
   - gõ `echo pty-$((6*7))ok`, **không** Enter; bấm Ctrl+J → khung công cụ đóng (`.xterm` không còn hiện);
   - bấm Ctrl+J lần nữa → khung mở lại ở tab Terminal; chữ `pty-42ok` **không** có (shell không nhận xuống dòng). Bấm vào `.xterm`, Enter → `pty-42ok` hiện;
   - với con trỏ trong terminal, Ctrl+Shift+D → tab Changes được chọn (canh ba phím kia không hỏng; có thể xanh từ đầu).
   - Kiểm: `pnpm --filter @silence/studio test:e2e terminal.spec.ts` → đỏ ở lần Ctrl+J đầu.
2. [x] **Sửa** · `App.tsx`, effect tạo `new Terminal(...)`: dùng `attachCustomKeyEventHandler` của xterm để xterm bỏ qua đúng những tổ hợp mà `shortcutFor(e, true)` trả về một lệnh; sự kiện nhờ vậy lan tới `onKey` như mọi phím khác. Quyết định "phím này của app hay của shell" chỉ lấy từ `SHORTCUTS`, không chép danh sách phím lần hai.
   - Không đụng: không chuyển các phím này sang pha capture, không tự gọi lệnh trong handler (sẽ chạy hai lần), không gọi `preventDefault` trong handler.
   - Mọi phím khác (Ctrl+C, Ctrl+W, Ctrl+B, Ctrl+K, Tab…) vẫn vào shell như cũ.
   - Kiểm: lệnh ở bước 1 → xanh; `appMenu.test.ts` xanh. Nếu thêm hàm vào `appMenu.ts` thì có test cho nó.

### A · Tách nhánh một chat của lần chạy trước

3. [x] **Test đỏ trên app** · file mới `apps/studio/e2e/fork-old-chat.spec.ts`, dùng `launchStudio({ fakeAi: true })`, `startAgain`, `openOnlyChat` (xem `core-sync.spec.ts`; đọc tin lõi có bằng cách như `inCore` ở đó):
   - Gửi `hello`, `second`; đóng app; mở lại; mở chat đó; **không gửi gì**; bấm **Fork chat** dưới câu trả lời cuối; chờ màn khoá (`.busy-veil`) hết; gửi `on` trong chat mới.
   - Mong đợi: lõi có hai chat, tin của user là `[hello, second]` và `[hello, second, on]`; không có dòng báo AI quên. Rồi mở lại chat gốc, gửi `third` → chat gốc trong lõi là `[hello, second, third]`.
   - Hiện tại: chat mới trong lõi chỉ có `[on]`.
   - Kiểm: `pnpm --filter @silence/studio test:e2e fork-old-chat.spec.ts` → đỏ.
4. [x] **Tách logic** · chuyển phần quyết định của `forkLiveSession` sang file mới `apps/studio/src/renderer/forkSession.ts`. File này không import React; nhận các hàm gọi lõi và mở chat qua tham số để test được. `App.tsx` chỉ còn phần nối. Hành vi, theo thứ tự:

   | Tình huống | Kết quả |
   |---|---|
   | `session.fork` được | Như hiện nay, kể cả `ai_lost`. Không mở lại gì |
   | Lỗi `unknown session` | Mở lại chat gốc **một lần** bằng `createLiveSession(dir, { reopen_session_id: <id gốc> }, pick)`, với `dir` là dự án **của chat gốc** (có thể khác dự án đang mở), rồi `session.fork` lại với đúng `cut` cũ |
   | Mở lại trả về id khác id gốc (lõi không còn chat đó) | Dùng luôn chat trống vừa mở làm chat tách nhánh: không tạo thêm, không để thừa chat nào trong lõi. Đánh dấu "AI không có tin cũ" |
   | Mở lại bị lỗi, hoặc tách lần hai lỗi khác hết giờ, hoặc lần đầu lỗi khác hai loại trên | Tạo chat trống như hiện nay, đánh dấu "AI không có tin cũ", lý do ghi vào Output (`app.forkHistoryFailed`) |
   | Hết giờ (`did not answer within`) ở lần tách một **hoặc** hai | Như hiện nay: hộp báo `app.forkFailed`, không có chat mới, không tạo chat trống |
   | Chat gốc không có id phiên | Tạo chat trống như hiện nay, đánh dấu "AI không có tin cũ" |
   | Tạo chat trống cũng lỗi | Như hiện nay: lỗi đi tới `noChatIn` |

   - `terminal.start` vẫn được gọi cho chat tách nhánh như hiện nay; `createLiveSession` đã tự gọi cho chat nó mở.
   - Test `apps/studio/src/renderer/forkSession.test.ts`: mỗi dòng của bảng một ca, kiểm cả số lần gọi mở lại / tạo mới.
5. [x] **Nói rõ trong chat** · `App.tsx` → `forkLines`, `tellAiLost`; `i18n.ts`. Khi có dấu "AI không có tin cũ" **và** chat mới có ít nhất một tin của user trên màn hình, hiện một dòng ngay trên ô nhập, cùng chỗ và cùng cách `tellAiLost` đang dùng (mất khi gửi tin kế, cũng ghi Output). Không dùng câu `app.aiLost`: câu đó hứa tin kế có kèm các tin ở trên, ở đây thì không.
   - Khoá mới `app.forkForgot`: `{ai} does not have the messages above: they could not be carried into this fork. Tell it again what it needs to know.`
   - Tách từ tin đầu tiên (chat mới không có tin nào) thì không hiện.
   - Kiểm: thêm ca e2e vào `fork-old-chat.spec.ts`: khi app đang đóng, xoá thư mục `sessions/<id>` và `chats/<id>` của chat trong `studio.dataDir`, mở lại, Fork → dòng trên hiện ở chat mới, gửi được tin tiếp.
6. [x] **Docs** · `docs/frontend/chat.md` → Fork Chat: chat của lần chạy trước được mở lại rồi mới tách; không được thì dòng `app.forkForgot`. `docs/codemap.md`: thêm `renderer/forkSession.ts` vào dòng `session.fork`; ghi chỗ nhường phím ở dòng về terminal. `layout.md` đã ghi đúng hành vi của C, không sửa.
7. [x] **Kiểm cuối** · mọi lệnh ở Tiêu chí xong. Đọc lại diff, xác nhận chỉ có file trong danh sách dưới.

**File sẽ sửa:** `App.tsx`, `forkSession.ts` (mới), `i18n.ts`, có thể `appMenu.ts`; test `forkSession.test.ts` (mới), `fork-old-chat.spec.ts` (mới), `terminal.spec.ts`, có thể `appMenu.test.ts`; `docs/frontend/chat.md`, `docs/codemap.md`.

## Tiêu chí xong (A + C)

- [x] Tách nhánh chat của lần chạy trước: AI có đủ tin cũ, chat gốc vẫn dùng tiếp được; test đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/studio test:e2e fork-old-chat.spec.ts` → 2/2 đạt; trước khi sửa: chat mới trong lõi chỉ có `[on]`
- [x] Không mang tin cũ theo được thì nói rõ ngay trên ô nhập; AI treo vẫn báo lỗi như cũ — kiểm: lệnh trên và `pnpm --filter @silence/studio test:e2e core-sync.spec.ts chat-list.spec.ts` → 4 spec liên quan 18/18 đạt
- [x] Con trỏ trong terminal: Ctrl+J đóng khung, shell không nhận phím đó; đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/studio test:e2e terminal.spec.ts` → 2/2 đạt; trước khi sửa: khung không đóng
- [x] Kiểu và test liên quan xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio exec vitest related --run src/renderer/App.tsx src/renderer/forkSession.ts src/renderer/appMenu.ts src/renderer/i18n.ts` → tsc đạt, 626 test đạt
- [x] Docs và độ dài file đạt — kiểm: `pnpm check:docs`, `pnpm check:long-files` → đạt
- [ ] (CI) toàn bộ test Studio và e2e

## Câu hỏi mở

User đã duyệt kế hoạch A + C:
- [x] Tách B (T-384) ra PR riêng: user chọn để T-384 lại sau, việc này chỉ làm A + C · 2026-12-30
- [x] Câu `app.forkForgot` ở bước 5: dùng đúng như đã ghi · 2026-12-30

## Nhật ký

### 2026-12-30 · verify
- Quyết định: hai bản làm độc lập từ cùng kế hoạch, một AI riêng soát ẩn danh; hành vi ngang nhau, bản này được chọn vì test canh thêm `cut`, shell và ca tách từ tin đầu tiên.
- Phát hiện: dòng `app.forkForgot` luôn mất khi gửi tin, nên phép kiểm "không có dòng báo" phải đứng trước lúc gửi.
- Phát hiện (AI soát PR, lỗi của kế hoạch): bảng ở bước 4 bảo mở lại chat gốc cả khi lõi không mở được nó; `core.ts` → `session.create` khi đó chuyển PR của chat gốc sang chat mới. Hỏi `session.folder` trước vẫn hở (thư mục mất giữa hai lời gọi), nên user chọn sửa ở lõi 2026-12-30: `session.create { only_reopen: true }` báo lỗi thay vì tạo chat thay chỗ.
- Phát hiện (AI soát PR, lỗi của kế hoạch): user bấm Cancel ở thẻ cấu hình repo bị coi là lỗi thường nên vẫn ra chat trống. Giờ Cancel dừng hẳn. Hai điều này thắng bảng ở bước 4.
