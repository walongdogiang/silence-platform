---
id: T-414
title: AI chính tự giao việc đọc cho AI khác
type: feature
status: done
phase: verify
area: [core, studio, docs]
size: M
model:
effort: high
depends: [T-413]
branch: feat/T-414-auto-delegate
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 🤖 **Báo:** AI chính được dặn chỉ gọi AI khác để review khi user nhờ, tối đa 2 lần mỗi tin.
- 👤 **Chọn:** thêm vào danh sách, làm sau bảng phân vai (T-413) · 2026-12-31
- 🤖 **Khuyên:** đo lợi ích trước; chỉ đánh dấu "đã đọc nội dung ngoài" khi AI phụ thật sự đọc nội dung ngoài; có công tắc, ban đầu tắt.
- 👤 **Chọn:** lên kế hoạch kỹ rồi trình duyệt, vì phần này khó · 2026-12-31
- 👤 **Duyệt** kế hoạch này, gồm phần nới luật taint; chạy nền và sửa file để cho T-136 · 2026-12-31
- Nguồn: phiên `4e076fbc`, `7a8ec760` · 2026-12-31

## Mục tiêu

Gặp việc phải đọc nhiều, AI chính tự nhờ AI user đã đặt cho vai tìm hiểu, không chờ user nhắc, mà không tiêu hạn mức vô ích và không làm chat bị hỏi quyền nhiều hơn.
Mức **Rủi ro**: đổi khi nào chat bị taint (luật quyền), và nhiều AI con chạy cùng lúc.

## Phạm vi

**Làm:** công tắc tự giao cho vai `research`; lời dặn và giới hạn riêng cho việc tự giao; AI con chạy song song; `delegate` chỉ taint chat khi AI con đã nhận nội dung ngoài hoặc không biết chắc; docs, ADR 0007.
**Không làm:** AI tự gọi review (ADR 0007 Decision 7); giao quyền sửa file (T-136); AI dự phòng khi hết hạn mức (T-415); nút xem hoặc bỏ taint trên UI (phần còn lại của T-186); đổi cách AI phụ riêng của Claude, Codex, agy chạy; bật công tắc từ điện thoại.

## Đọc trước

- `packages/core/src/delegate/delegate.ts` (`parseDelegateArgs`, `delegateTool`, `DELEGATE_HINT`, `CHAT_SYSTEM`), `delegate/roles.ts` (`parsePick`, `Targets`, `keyOf`), `sessions/sideRuns.ts` (`delegate`, `sideView`, `runSide`, `notReadyText`, `KEEP_PICK`).
- `sessions/manager.ts`: `coreTools` / `systemAppend` trong `start`, `tainting`, `unasked`, chỗ `s.delegates = 0`; `backends/claude/coreTools.ts`; `backends/types.ts` (`Capabilities`, `CoreTool`).
- T-162 (taint theo chat; Phát sinh đã nêu "chỉ taint khi AI con đã đọc nội dung ngoài"), T-185 (review tự động đã theo đúng luật đó), T-413 (bảng phân vai).

## Bối cảnh

- **AI phụ riêng của từng CLI đã có sẵn:** Claude (`Task` / `Agent`, tự chạy, không taint chat trừ khi đọc web), Codex, agy. Phần chỉ 5ilence làm được là nhờ hãng khác hoặc model khác.
- **AI con không đọc web hay MCP được:** nó chạy ở Ask, `askModeAllows` từ chối `fetch` và `mcp`; Codex tắt tìm web ở phiên phụ. Còn agy tự tìm web phía máy chủ, và luật allow của user.
- **Taint đang quá rộng:** mọi câu trả lời `delegate` đều taint cả chat. Sau đó shell phải hỏi; ở Ask, Plan và chat `unattended` thì bị từ chối, kể cả `git status`.
- **Claude gọi công cụ của lõi lần lượt:** thiếu `readOnlyHint` (đo dưới).

### Đo thử (2026-12-31, ngoài repo, chỉ đọc)

AI chính Sonnet, AI con Haiku, cùng câu hỏi trên repo này, một lần mỗi ô.

| Câu hỏi | Cách | Ngữ cảnh AI chính | Chi phí AI chính | Tổng cả AI con | Thời gian |
|---|---|---|---|---|---|
| Rộng 1 (taint) | như nay | 101k | 0,555 $ | 0,555 $ | 101 s |
| | tự giao, 3 con song song | 64k | 0,361 $ | 0,424 $ | 135 s |
| Rộng 2 (hết hạn mức) | như nay | 120k | 0,625 $ | 0,625 $ | 72 s |
| | tự giao, 3 con **lần lượt** (không `readOnlyHint`) | 55k | 0,302 $ | 0,444 $ | 262 s |
| Hẹp | như nay / tự giao | 22k / 23k | 0,091 / 0,098 $ | bằng | 31 / 32 s |

- Câu rộng: ngữ cảnh AI chính giảm 36% và 54%; chậm hơn. Câu hẹp: không giao, đúng ý.
- Câu trả lời rộng 1: đúng ý chính như nhau; cách tự giao bỏ sót vài ca hiếm (mở lại khi không đọc được log), nhưng tìm ra ca Ask/Plan bị taint. Chưa so câu rộng 2.
- Giới hạn: 2 câu, 1 lần mỗi ô, giá quy đổi. AI con cùng model với AI chính thì chưa đo; nhiều khả năng không rẻ hơn.

## Thiết kế

**Phương án:**
- **a) Tự giao chỉ khi user đã đặt AI cho vai tìm hiểu và bật công tắc (chọn).** Chưa đặt thì như nay, AI dùng AI phụ riêng của nó.
- b) Tự giao ở mọi chat, chưa đặt vai thì giao cho chính AI đó. Bỏ: trùng AI phụ riêng của CLI, tốn thêm mà không san hạn mức.
- c) Không tự giao, chỉ sửa taint. Rẻ nhất, nhưng bỏ phần giảm ngữ cảnh đã đo được.

**Đã chốt (chi tiết kỹ thuật):**
- **Công tắc:** `roles.json` → `research.auto: true`, chỉ có nghĩa khi vai có AI. Mặc định tắt. Đổi sang AI khác thì về tắt (đồng ý gửi code là cho từng hãng); đổi model, effort thì giữ: `Roles.set` tự giữ khi thiếu `auto` mà cùng `cli`, `auto: false` là tắt. `core.ts` (`known`) phải giữ `auto` cả với AI không cho chọn model. File hỏng = tắt. `role.set` chỉ client cục bộ như cũ.
- **AI khai ai khởi xướng:** `delegate` thêm `asked: "user" | "self"`, bắt buộc. Chat Codex cũ giữ mô tả công cụ cũ nên có thể thiếu: thiếu + `research` + công tắc bật = `self`, còn lại = `user`. `asked` vào `keyOf`. Đây là lời AI tự khai: không phải hàng rào bảo mật, quyền của lời gọi không đổi.
- **Từ chối `self` ở cổng, trước khi hiện thẻ** (`decideInner`, chỗ `handsOver`): công tắc tắt lúc gọi (nên tắt là có hiệu lực ngay); vai `review`; `cli` khác AI của vai; chế độ Manual (khỏi thêm thẻ hỏi); lời gọi từ AI phụ riêng của CLI (`parentCallId`); quá giới hạn. Lời từ chối bảo tự đọc tiếp.
- **Lời dặn:** `CHAT_SYSTEM` thành hàm nhận `auto`, tính khi mở phiên CLI. Bật có hiệu lực với chat mới; trang Settings nói rõ. Nội dung: định đọc hơn ~5 file hoặc chưa biết tìm ở đâu thì giao, mỗi việc một câu hỏi trọn vẹn, tối đa 3 cùng lúc; một hai lần tìm là ra thì tự đọc; mở lại đúng dòng được nêu trước khi dựa vào. Mô tả công cụ theo cùng điều kiện.
- **Giới hạn**, đếm riêng: `review` 2 mỗi tin (như nay); `research` 4 mỗi tin, tối đa 3 đang chạy (đếm từ `SideRuns.children`, vì bộ đếm theo tin về 0 khi có tin mới). Giữ chỗ trước `await` đầu tiên nên hai lời gọi cùng lúc không vượt.
- **Hỏng thì không kẹt:** lời gọi `self` có trần 10 phút, tính cả lúc chờ user. Quá giờ thì đánh dấu dừng (giá trị riêng, không dùng `"turn"`) và gọi `denyChild` để gỡ thẻ của con, như `stopOne`. AI của vai bị gỡ, hết hạn mức, chưa đăng nhập, quá giờ hay lỗi: trả lời "tự đọc rồi làm tiếp, không cần hỏi user" (thay `KEEP_PICK` và câu trong `parseDelegateArgs`); không tự đổi sang AI khác. User bấm dừng AI con: như nay.
- **Song song:** `CoreTool.readOnly?: true` cho `delegate` → `annotations.readOnlyHint` ở `claude/coreTools.ts`. Mọi lời gọi vẫn qua hook và `decide`. Codex, agy giữ cách gọi hiện tại; chạy lần lượt thì chỉ chậm hơn.
- **Taint (nới luật):** `SideRuns.delegate` trả `untrusted` = taint của con; `delegateTool` không đặt cứng nữa. `runSide` gọi `o.taint()` (nên review tự động cũng theo) khi:
  1. con nhận kết quả `untrusted`, trừ lời gọi mà lõi đã từ chối (nhớ `callId` bị từ chối; không lọc theo `ok`, vì lần tải lỗi vẫn có thể mang chữ của trang);
  2. con chạy một lệnh shell mà `classify` không xếp hết vào `read_only_shell`: ở Ask lõi không cho lệnh đó, nên nó đã chạy không qua lõi (Codex ngoài Windows);
  3. con là AI user tự thêm: luôn taint, vì lõi không biết chắc nó có tự tìm web phía máy chủ không.
  Lỗi của con cũng trả taint đó, vì câu lỗi có thể chứa chữ của con. Nội dung file trong repo không tính là ngoài, như khi AI chính tự đọc. Câu trả lời vẫn được gói là dữ liệu, không phải lệnh.
- **Còn hở, ghi vào `permissions.md`:** chữ do hook hay plugin cá nhân của CLI con chèn vào thì lõi không thấy, như ở chat chính hôm nay; trước đây `delegate` luôn taint nên che được.
- **Ghi lại:** `dispatch` và audit có `asked: "self"`, để sau này đếm được bao nhiêu lần tự giao.

**Đã cân nhắc, bỏ:**
- Nhắn ghi chú vào chat đang mở khi user đổi công tắc: thêm trạng thái phải nhớ qua mở lại và đổi CLI, chỉ lợi ngay sau lúc bật.
- Lõi tự quyết lúc nào giao (đếm số file đã đọc): AI đã đọc rồi thì giao không còn tiết kiệm.
- Bỏ hẳn taint của `delegate`: mất bảo vệ ở ba ca trên.
- Tự giao ở Manual: mỗi tin thêm tối đa 4 thẻ hỏi.

**Ràng buộc:** `manager.ts` quá 2.000 dòng, chỉ thêm tối đa 10 dòng; logic nằm ở `delegate/` và `sideRuns.ts`.

## Kế hoạch

1. [x] Taint: test đỏ trước (con chỉ đọc file → `npm test` sau đó không hỏi), rồi sửa `sideRuns.ts` (`delegate`, `runSide`), `delegate.ts` (`delegateTool`) — kiểm: `delegate.test.ts`: chỉ đọc, và web bị từ chối (qua adapter Claude thật, không tự dựng sự kiện) = sạch; web, MCP, lệnh ngoài chỉ-đọc, AI user tự thêm = taint, cả khi con lỗi; đổi test cũ "a delegate answer taints the turn"
2. [x] Công tắc và luật gọi: `roles.ts` (`auto`, `keyOf`, `Roles.set`), `delegate.ts` (`asked`, lời dặn, mô tả), `sideRuns.ts` (từ chối ở cổng, hai giới hạn, trần giờ, câu lỗi), `manager.ts` (một dòng gọi ở `handsOver`, `systemAppend`, bộ đếm) — kiểm: `roles.test.ts`, `delegate.test.ts` (không thẻ nào hiện cho lời bị từ chối; quá giờ thì thẻ của con biến mất; thiếu `asked`)
3. [x] Song song: `types.ts` (`readOnly`), `claude/coreTools.ts` — kiểm: `claude.test.ts`; hai lời gọi cùng lúc ở `delegate.test.ts`: chạy chồng nhau, dừng một con không ảnh hưởng con kia, đủ hai câu trả lời đúng chỗ
4. [x] Hợp đồng: `core.ts` (`role.set`, giữ `auto` với AI không chọn được model), `packages/protocol/src/index.ts` (kiểu, `PROTOCOL_VERSION`), `store/chatLog.ts` (`dispatch`), `main/coreRoute.ts`, `renderer/types.ts` — kiểm: typecheck, `coreRoute.test.ts`
5. [x] Studio: `RolesSection.tsx` (công tắc dưới "Looks things up", chỉ hiện khi đã chọn AI), `i18nRoles.ts`, `settingsIndex.ts` — kiểm: vitest related, ảnh hai nền, `ai-roles.spec.ts` thêm ca bật, đổi AI, mở lại app
6. [x] Kiểm với AI thật trên repo dùng một lần (`5ilence-test`, dữ liệu lõi riêng): Claude tự giao câu rộng, không giao câu hẹp, các con chạy chồng nhau, chat không taint, `decide` vẫn thấy từng lời gọi; Codex làm AI chính: ghi lại có song song không
7. [x] Docs: `docs/security/permissions.md` (Taint, AI con), ADR 0007 Decision 4, 7, 8, `docs/adapters/protocol.md`, `docs/frontend/layout.md` nếu nhắc trang vai, codemap; dòng T-186 trong `todo/README.md` bớt phần đã làm

## Tiêu chí xong

- [x] AI con chỉ đọc file, hoặc xin đọc web mà bị từ chối, thì chat không bị taint; đủ các ca taint ở Thiết kế vẫn taint; test tái hiện đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/delegate` → 4 ca đỏ trước khi sửa; sau: cả `src/delegate` xanh; ca web bị từ chối có thêm test ở `claude.test.ts`
- [x] Công tắc tắt: AI chính không được dặn tự giao và lời gọi `self` bị từ chối; bật: chạy đúng AI, model của vai; `self` không gọi được review, AI khác vai, hay ở Manual, và không hiện thẻ nào — kiểm: như trên → pass
- [x] Quá giới hạn, hết hạn mức, quá giờ hoặc lỗi: AI chính được bảo tự đọc tiếp, không dừng lại hỏi user — kiểm: như trên → pass
- [x] Settings → AI roles có công tắc, mặc định tắt, đổi AI thì tắt, đổi model thì giữ, còn sau khi mở lại app, cả với AI không chọn được model — kiểm: `ai-roles.spec.ts`, `RolesSection.test.tsx`, ảnh hai nền → pass; đã xem ảnh hai nền
- [x] AI thật: bước 6 đạt, ghi số đo vào Nhật ký → Claude đạt; Codex: xem Nhật ký
- [x] Typecheck lõi và Studio, `check:docs`, `check:long-files` xanh → xanh
- [ ] (CI) toàn bộ test lõi, Studio, e2e
- [ ] (user) Đặt vai tìm hiểu, bật công tắc, dùng vài ngày rồi quyết có để mặc định bật không

## Phát sinh

- Chat chính cũng bị taint khi AI xin đọc web mà bị từ chối (chưa đọc được gì): adapter Claude và Codex đánh dấu theo tên công cụ. Việc này chỉ sửa cho AI con.

## Nhật ký

### 2026-12-31 · design, plan · Opus
- Quyết định: chỉ tự giao khi vai tìm hiểu đã có AI và bật công tắc, vì Claude, Codex, agy đều có AI phụ riêng.
- Đo thử: script tạm ngoài repo; kết quả ở Bối cảnh.
- Một AI riêng rà kế hoạch: 0 lỗi nặng, 6 vừa, 5 nhỏ; đã đối chiếu code 6 lỗi vừa, đúng cả, đã sửa vào Thiết kế.
- Bước kế: user duyệt ở cổng, rồi bước 1.

### 2026-12-31 · build, verify · Opus
- Chạy thật qua cả lõi (`auto.live.test.ts`, repo tạm 24 file, con là Haiku): Claude tự giao 3 việc cùng lúc (24, 38, 49 giây), câu hẹp tự đọc, chat không taint, lệnh sau không bị hỏi.
- Codex làm AI chính: **không tự giao** với repo nhỏ này (đọc hết bằng vài lệnh), được bảo thì gọi hai con cùng lúc. Chưa thấy Codex tự giao trên repo lớn; agy chưa thử.
- Lần chạy thật đầu quá 300 giây không xong, chưa rõ chắc vì sao; nghi do thẻ xin quyền không ai trả lời (đã thấy đúng ca đó với Codex). Từ khi phép thử tự từ chối thẻ thì không gặp lại.
- Đổi so với kế hoạch: AI user tự thêm nhận ra bằng `tellsOutside` mà adapter khai (thiếu = taint), không dò tên. Lệnh lõi đã duyệt cho con thì tin; chỉ xét lệnh chạy không qua lõi.
- `asked` bắt buộc nên lời gọi thiếu nó bị SDK của Claude trả lỗi để AI gọi lại; AI giả của test phải điền.

### 2026-12-31 · sau hai vòng AI soát PR 687 · Opus
- Quyết định (user chọn): bỏ hai chỗ lõi đoán, vì chúng gây hầu hết lỗi mà chỉ phục vụ ca hiếm. Thiếu `asked` = user nhờ (Thiết kế ghi `self` là bản cũ); không xét lệnh shell của con nữa, thay vào đó Codex ngoài Windows không khai `tellsOutside` nên luôn taint như trước.
- User chấp nhận rủi ro còn lại của phần nới taint: chữ trong file dự án (AI của chat tự đọc cũng không taint) và chữ do hook hay plugin cá nhân của CLI con chèn vào.
- Sửa thêm: AI không khai `tellsOutside` khi review chỉ taint chat nếu chính nó có nhận xét, không làm vướng AI review bên cạnh.
- Quyền của AI con (báo về AI của chat thay vì hỏi user): việc riêng, T-416.
