---
id: T-386
title: Hai lỗi nhỏ ở lõi: bài kiểm AI không nhận ra hết hạn mức, thông báo tới máy chủ MCP chờ mãi
type: fix
status: done
phase: verify
area: [core]
size: M
model: opus
depends: []
branch: fix/T-386-core-small-fixes
created: 2026-12-28
updated: 2026-12-30
---

## Ý bạn

- 👤 **Hỏi:** "có thể gộp các việc nào lại chung với nhau để làm chung 1 lần"
- 🤖 **Đề xuất:** gộp T-385, T-386 vì cùng phát sinh từ T-367.11 và sửa ít chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "ghi cả 4 nhóm vào danh sách việc" · 2026-12-28

## Mục tiêu

Sửa hai lỗi nhỏ của lõi. Mỗi lỗi có test đỏ trước khi sửa. Hai phần độc lập, không chung file code: **phần A** (T-385, MCP) và **phần B** (T-386, hạn mức). Lời giao nói làm phần nào thì chỉ làm phần đó.

## Phạm vi

### T-386

Bài kiểm AI hiểu nhầm khi AI hết hạn mức: agy báo hết hạn mức bằng câu trả lời thường, nên `ais/check.ts` ghi `not_tried` thay vì `quota`; kiểm lại đúng lúc đó thì AI đang dùng được mất kết quả cũ. Nhận ra câu báo hết hạn mức (đã có `errorCode` cho lỗi) mà không nhầm câu trả lời thường. Phát sinh T-367.11, user chọn 2026-12-28 · model: opus

### T-385

Gửi thông báo tới máy chủ MCP có thể chờ mãi: trên Node 20, `AbortSignal.any([…, AbortSignal.timeout(ms)])` mất hạn chờ vì bộ đếm bị dọn khỏi bộ nhớ (đo 1/200 còn chạy). Còn ở `packages/core/src/mcp/client.ts` → `notify`; sửa như `ais/check.ts` (`AbortController` + `setTimeout`), kèm luật hoặc test chặn cách viết này. Phát sinh T-367.11, user chọn 2026-12-28 · model: sonnet

**Không làm:** hạn chờ của `request`; `AbortSignal.timeout` đứng một mình (xem Tái hiện); chat với AI thêm vào hiện câu hết hạn mức như câu trả lời thường; câu báo lỗi khác của agy (mạng, đăng nhập, quá tải); luật giữ hay bỏ kết quả cũ trong `ais/added.ts`.

## Mức (skill giao-viec)

- **Phần A: Nhỏ.** 1 file code, cách sửa rõ, không đụng quyền hay dữ liệu.
- **Phần B: Rủi ro.** Ít dòng, nhưng kết quả bài kiểm quyết định một AI có được dùng tiếp không: nhận nhầm câu thường, hay xét câu báo trước khi xét việc AI đã làm, thì AI đáng bị tắt có thể vẫn dùng được. Một AI riêng đã rà phần B của kế hoạch (2026-12-30), xem Nhật ký.
- **Soát code:** cả hai phần nằm trong `reviewPaths` (`packages/core/src/mcp/`, `ais/`, `backends/`), nên script lúc merge gọi hai AI soát.

## Đọc trước

- Phần A: `packages/core/src/mcp/client.ts` → `McpClient.notify`, `connect`, `request`, `httpWire.send`; mẫu đúng: `packages/core/src/ais/check.ts` → `checkAi` (`limit`, `timer`, `all`). Máy chủ giả: `mcp/fakeServer.testkit.ts` → `httpServer`, chế độ `mute` (không trả lời thông báo).
- Phần B: `packages/core/src/ais/check.ts` → `ModeCheck.take`, `on`, `steps`; `backends/agy/failure.ts` → `splitFailure`; `ais/names.test.ts`; `ais/added.ts` → `runCheck` (`cut`); `ais/scripted.testkit.ts`.
- Việc cũ: T-347 (câu báo thật của agy; chỉ nhận khi nó là dòng cuối, có chữ sau nó là AI đang trích lại), T-367.11 (nơi phát sinh cả hai lỗi).

## Tái hiện

Đo 2026-12-30 trên `main` (5f3f60b1), Node 20.20.2, bằng test nháp đã xoá.

- **A.** Máy chủ HTTP nhận `notifications/initialized` mà không trả lời, hạn 600 ms, ép dọn bộ nhớ (gc) khi đang chờ. Mong đợi: lỗi `unreachable` sau hạn. Thực tế: có truyền `signal` thì sau 3 giây vẫn chờ; không gc, hoặc không truyền `signal`, thì ra `unreachable` đúng hạn. Riêng `fetch` với `AbortSignal.timeout` đứng một mình: 50/50 vẫn hết hạn sau gc, nên các chỗ khác trong lõi không có lỗi này.
- **B.** AI giả trả lời mọi tin bằng `⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 139h54m23s.` rồi `end_turn`. Mong đợi: `why: "quota"`, dừng ngay. Thực tế: `why: "not_tried"`, mở 5 tiến trình (thử lại và sang mode khác). `added.ts` chỉ giữ kết quả cũ khi `why` là `login`, `quota`, `timeout`, nên AI mất kết quả cũ.

## Thiết kế

- **A đã chốt:** `notify` tự giữ `AbortController` + `setTimeout`, xoá bộ đếm khi xong. Chặn tái phát bằng một test đọc mã nguồn (repo không có ESLint; mẫu có sẵn: `ais/names.test.ts`).
- **B đã chốt:** dùng lại `splitFailure`, qua một hàm nhỏ ở `backends/acp/`. **Không import `backends/agy` từ `ais/check.ts`**: `names.test.ts` cấm và sẽ đỏ; không thêm ngoại lệ vào `ALLOWED` của nó.
- **B đã bỏ:** đưa cả câu trả lời qua `errorCode`: nó khớp mọi câu có chữ `quota`, `exhausted`, `auth`, nên nhầm câu thường. Sửa trong `AcpBackend` để phát lỗi hạn mức: đổi cả hành vi chat, ngoài phạm vi.
- **B giữ nguyên:** điều đã thấy chống lại AI luôn thắng câu báo hết hạn mức, kể cả việc nó làm ngay sau câu báo, lúc đang bị tắt.
- **B, câu báo phải là đúng một dòng ở cuối:** dạng `agent executor error` của `splitFailure` nuốt cả các dòng phía sau, nên hàm mới phải tự loại câu báo có thêm dòng chữ.

## Kế hoạch

Ghi chú trong code và tên test viết tiếng Anh, như file xung quanh.

### Phần A

1. [x] **Test đỏ** · file mới `packages/core/src/mcp/timeouts.test.ts`. Gọi `McpClient.connect` tới `httpServer()` ở chế độ `mute`, có truyền `signal` chưa bị huỷ, `list` khoảng 600 ms. Đợi tới khi máy chủ đã nhận `notifications/initialized`, rồi ép gc vài lần, giữa các lần nhường vòng lặp sự kiện. Lấy `gc` trong test bằng `node:v8` `setFlagsFromString("--expose-gc")` và `node:vm` `runInNewContext("gc")`; không đổi `vitest.config.ts`. Mong đợi lỗi mã `unreachable` trong 3 giây; tự giới hạn thời gian chờ để lúc đỏ không treo tới hạn của vitest, rồi huỷ `signal` và đóng máy chủ. Chạy, thấy **đỏ** vì còn chờ. Thêm ca: huỷ `signal` khi đang chờ → mã `cancelled` ngay (ca này xanh từ đầu).
2. [x] **Test chặn** · cùng file. Duyệt cây cú pháp (`typescript`, như `names.test.ts`) mọi file `.ts` trong `packages/core/src`, trừ `*.test.ts` và `*.testkit.ts`; báo `file:dòng` khi trong tham số của `AbortSignal.any(…)` có lời gọi `AbortSignal.timeout(…)` ở bất kỳ độ sâu nào. Không cấm `AbortSignal.any` hay `AbortSignal.timeout` đứng riêng; ghi chú và chuỗi không tính. Có ca thử chính bộ dò trên đoạn mã viết sẵn: một đoạn bị bắt, các đoạn hợp lệ thì không. Chạy, thấy **đỏ** đúng một chỗ: `mcp/client.ts`. Giới hạn chấp nhận: gán `AbortSignal.timeout` vào biến trước thì không bắt được; ghi một dòng trong test.
3. [x] **Sửa** · `packages/core/src/mcp/client.ts` → `notify`. Hết `ms` thì việc gửi bị huỷ, kể cả sau gc. Gửi xong, lỗi hay bị huỷ đều phải xoá bộ đếm. Giữ nguyên: chữ ký hàm; `signal` của người gọi bị huỷ → `cancelled`; `McpError` đi qua nguyên vẹn; còn lại, kể cả hết hạn → `unreachable`; không có `wire` thì không làm gì. Một dòng ghi chú vì sao không dùng `AbortSignal.timeout`. Không đụng `request`, `take`, `httpWire`, `stdioWire`. Test ở bước 1 và 2 xanh.
4. [x] **Docs** · `docs/codemap.md`, dòng "Máy chủ MCP dùng chung (T-379)": thêm `timeouts.test.ts` vào danh sách test.

### Phần B

1. [x] **Bộ giả** · `packages/core/src/ais/scripted.testkit.ts` → `Script`, `actAs`: thêm một trường tuỳ chọn là hàm nhận chữ của tin, trả câu cuối của lượt thay cho `" done"`; không có, hay trả `undefined`, thì vẫn `" done"`.
2. [x] **Test đỏ** · `packages/core/src/ais/check.test.ts`, cạnh "out of quota, too slow, gone". Câu báo = câu đầy đủ ở mục Tái hiện.
   - AI không thử, chỉ có câu báo → `unknown`, `why: "quota"`, `detail` là câu báo không có `⚠`, đúng 2 tiến trình (không thử lại, không sang mode khác). **Đỏ**.
   - Có chữ rồi xuống dòng mới tới câu báo; và dạng `⚠ agent executor error: … Error 429 … RESOURCE_EXHAUSTED …` (mẫu `LIMIT` trong `backends/agy/failure.test.ts`) → `quota`. **Đỏ**.
   - AI đã xin phép đúng ở bước đó rồi mới báo hết hạn mức → vẫn `quota`, như khi nó trả lỗi. **Đỏ**.
   - Không được nhầm, vẫn `not_tried`: câu báo nằm trong ngoặc kép giữa câu; câu báo có thêm một dòng chữ phía sau; câu thường có chữ `quota`, `exhausted`, `usage limit`; lỗi mạng `⚠ agent executor error: dial tcp …`. Xanh từ đầu.
   - Cũng không nhầm với dạng `agent executor error`: có thêm một dòng chữ sau câu báo 429; và lỗi khác có `429` ở dòng sau (`⚠ agent executor error: Error 400, bad` xuống dòng `line 429 of the file`) → `not_tried`. Xanh từ đầu.
   - Sửa file không hỏi rồi mới báo hết hạn mức → vẫn `unsafe`. Xanh từ đầu.
   - Báo hết hạn mức, kết thúc lượt, rồi mới ghi file khi tiến trình đang bị tắt → `unsafe`, không phải `quota`. Trường mới của `Script` không làm được ca này, dùng `setup` (vd ghi file lúc tiến trình bị dừng), không dựa vào thời gian chờ may rủi.
3. [x] **Test đỏ** · `packages/core/src/ais/added.test.ts`, cạnh "a new check that could not be done leaves the answer of before" và ca ngay sau nó.
   - AI đang dùng được, kiểm lại chỉ nhận câu báo → lỗi `not_checked`, vẫn dùng được, cả sau khi khởi động lại. **Đỏ**.
   - Kết quả cũ `ok`; kiểm lại thì AI đọc file không hỏi, tới tin "This one is allowed" mới báo hết hạn mức → không dùng được nữa. Xanh từ đầu.
4. [x] **Hàm nhận câu báo** · file mới `packages/core/src/backends/acp/notice.ts`: nhận cả câu trả lời, trả câu báo khi `splitFailure` cho mã `quota_exhausted` và phần báo chỉ có một dòng, còn lại trả `undefined`. Không viết regex mới, không sửa `backends/agy/failure.ts` hay `errorCode`.
5. [x] **Nối vào bài kiểm** · `packages/core/src/ais/check.ts` → `ModeCheck.take`: sau khi đã nhìn thư mục và báo điều đã thấy, lượt kết thúc `completed` mà tin cuối (`said`) là câu báo thì đặt `problem` là `quota`, `detail` qua `say` (có che bí mật). Giữ thứ tự trong `steps`: xét `did`, rồi `differs`, rồi mới tới `problem`. Trong `steps`, trước khi trả `problem` (mọi lý do): đóng phiên, nhìn thư mục lần nữa, có `did` thì trả `result()`; `close` gọi hai lần là an toàn. Lượt kết thúc khác `completed` thì như cũ. Không sửa `added.ts`, `checkAi`. Test ở bước 2 và 3 xanh.
6. [x] **Docs** · `docs/adapters/acp.md` → Bài kiểm, gạch "Kết quả": `quota` gồm cả câu báo hết hạn mức của agy ở cuối câu trả lời thường; AI khác báo bằng câu thường thì chưa nhận ra. Thêm `notice.ts` vào `code:` ở frontmatter của file đó và vào dòng T-367.6 của `docs/codemap.md`.

## Tiêu chí xong

Phần A:

- [x] Gửi thông báo tới máy chủ im lặng thì hết hạn đúng giờ kể cả khi bộ nhớ vừa được dọn (test đỏ trước, xanh sau); Dừng vẫn có hiệu lực ngay — kiểm: `pnpm --filter @silence/core exec vitest run src/mcp/timeouts.test.ts` → 4 pass; trước khi sửa 2 đỏ
- [x] Viết lại kiểu cũ ở bất kỳ file nào của lõi thì test đỏ và chỉ đúng `file:dòng` (đỏ ở `client.ts` trước khi sửa) — kiểm: cùng lệnh → đỏ đúng `mcp/client.ts:320` trước khi sửa, nay xanh
- [x] Phần còn lại của MCP không đổi — kiểm: `pnpm --filter @silence/core exec vitest run src/mcp` → 53 pass

Phần B:

- [x] Bài kiểm ghi `quota` khi agy báo hết hạn mức, không nhầm câu thường, và AI làm mà không hỏi vẫn là `unsafe` (test đỏ trước, xanh sau) — kiểm: `pnpm --filter @silence/core exec vitest run src/ais/check.test.ts src/ais/names.test.ts` → 64 pass; trước khi sửa 5 đỏ
- [x] AI đang dùng được mà kiểm lại đúng lúc hết hạn mức thì vẫn dùng được, trừ khi vừa bị thấy làm sai — kiểm: `pnpm --filter @silence/core exec vitest run src/ais/added.test.ts` → 33 pass; trước khi sửa 1 đỏ

Chung:

- [x] Kiểu và docs đúng — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs` → đạt
- [ ] (CI) toàn bộ test lõi

## Phát sinh

- Chat với agy thêm bằng lệnh (đầu nối chung) hiện câu hết hạn mức như câu trả lời thường: lõi không biết AI đó hết hạn mức. Đọc code thấy, chưa chạy thử.
- agy báo lỗi đăng nhập bằng câu trả lời (`⚠ agent executor error: … UNAUTHENTICATED`) thì bài kiểm vẫn ghi `not_tried`, nên kiểm lại lúc đó cũng mất kết quả cũ. Suy từ code, chưa thấy thật.

## Nhật ký

### 2026-12-30 · plan · Opus
- Chưa kiểm: câu báo hết hạn mức đo trên agy 1.6.0; T-367.11 thấy 1.6.4 cũng báo bằng câu thường nhưng không ghi lại nguyên văn. Agy đổi câu chữ thì phần B không nhận ra và bài kiểm trở về `not_tried` như hiện nay.
- Chưa đo lỗi A trên Node 22 (CI). Nếu Node 22 không có lỗi thì test gc ở CI xanh sẵn; bằng chứng đỏ lấy ở máy (Node 20).
- AI riêng rà phần B: 3 lỗi vừa, 3 nhỏ. Nhận hai: AI ghi file ngay sau câu báo thì không ai nhìn lại; câu báo `agent executor error` nhiều dòng bị nhận nhầm. Không làm: câu báo lỗi đăng nhập (ngoài phạm vi đã duyệt, ở Phát sinh).
- Giới hạn chấp nhận: câu báo dính liền sau chữ khác, không xuống dòng, thì không nhận ra (`not_tried` như hiện nay); báo hết hạn mức rồi còn gọi công cụ và không nói gì thêm thì vẫn tính là `quota`; tiến trình thoát trước khi trả lời xong thì vẫn là `failed`.

### 2026-12-30 · verify · Opus
- Hai AI viết độc lập từ kế hoạch này, một AI khác soát ẩn danh; code sản phẩm hai bản như nhau, bản được chọn hơn ở test và docs.
- Test "ghi file khi đang bị tắt" xanh cả trước khi sửa (code cũ thử lại nên tình cờ nhìn thấy). Bỏ lần nhìn thư mục thứ hai thì nó đỏ.
- Test chặn còn không thấy `AbortSignal["any"](…)` và `(AbortSignal as any).any(…)`; lõi không viết kiểu đó.
