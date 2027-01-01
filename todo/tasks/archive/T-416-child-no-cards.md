---
id: T-416
title: AI phụ cần quyền vượt phạm vi thì bị từ chối và báo về AI của chat, không hiện thẻ cho user
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model: opus
effort: high
depends: []
branch: feat/T-416-child-no-cards
created: 2026-12-31
updated: 2027-01-01
---

## Ý bạn

- 👤 **Chọn:** AI phụ cần quyền vượt phạm vi thì bị từ chối và báo về AI của chat, không hiện thẻ cho user; AI của chat tự bỏ qua, tìm cách khác, hoặc tự làm và tự xin user · 2026-12-31
- 🤖 **Cảnh báo:** không để AI của chat duyệt thay, vì nó sẽ nhờ AI phụ làm điều chính nó phải hỏi.
- 👤 **Chọn:** bắt đầu · 2027-01-01

## Mục tiêu

User chỉ nhận thẻ xin quyền từ AI của chat; AI phụ không làm việc đứng chờ. Mức Rủi ro: đổi luật quyền (chỉ siết, không nới).

## Phạm vi

**Làm:** mọi phiên phụ do lõi mở và đi qua `sideView`: `delegate` (review, tìm hiểu) và review tự động. Gỡ phần code chỉ phục vụ thẻ của AI phụ.
**Không làm:** AI phụ riêng của CLI (Claude `Task`, Codex `spawn_agent`; `parentCallId`): giữ như nay. AI phụ sửa file (T-136). Sửa `backends/codex/**` (T-418.1 đang giữ).

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `decideInner` (nhánh `action.kind === "ask"`), `askUser`, `cancelPending`, review tự động (`sideView` + `runSide`).
- `packages/core/src/sessions/sideRuns.ts` → `delegate`, `sideView`, `noteCards`, `waitingIn`, `halt`.
- `packages/core/src/delegate/delegate.ts` → `CHILD_SYSTEM`, `RESEARCH_SYSTEM`, `delegateHint`, `wrapResult`; `review/` → `REVIEWER_SYSTEM`.
- ADR 0007 Decision 6; `docs/security/permissions.md` → Thứ tự quyết định, AI con. T-205, T-209 (Dừng và quyền đọc thẳng từ chat cha), T-372.7 (thẻ của từng AI con), T-414.

## Bối cảnh

- AI phụ chạy work mode Ask nên sửa file, mạng, MCP đã bị từ chối sẵn. Thẻ chỉ còn hiện khi: đọc file ngoài repo (`FS_OUTSIDE_WS`), đọc file bí mật (`SECRET_READ`), luật ask của user, và các mã Bypass vẫn hỏi.
- Đọc trong repo và lệnh chỉ đọc (`READ_CMD`, `GIT_READ`, `VERSION`) là tầng `auto`, tự chạy cả ở Manual: từ chối thẻ không làm AI phụ mất khả năng đọc code.
- Codex hiểu từ chối thường là user từ chối (`tellWhy` chỉ dùng cho việc vắng mặt và file vừa đổi); AI thêm qua ACP chỉ nghe lý do khi lượt kết thúc bằng `cancelled`; Claude và agy nhận được.
- Giới hạn có sẵn, không đổi: Bypass vẫn tự cho đọc ngoài repo và file bí mật; Codex ngoài Windows và AI ACP có `readsUnasked` tự đọc mà không hỏi lõi.
- Vì vậy lời dặn nằm trong system prompt của AI phụ, và lõi tự báo cho AI của chat, không dựa vào lời AI phụ.

## Thiết kế

- **Một chỗ chặn:** `decideInner`, nhánh `ask`, ngay **trước** kiểm `unattended` (để chat không người trông cũng có danh sách): `s.delegateOf` có thì `deny(CHILD_NEEDS_USER, "policy", { needs_user: true })`, không gọi `askUser`. Các bước trước đó giữ nguyên thứ tự: Dừng, luật deny, Ask, chặn cứng, luật allow user đã lưu.
- **Thẻ kế hoạch:** AI phụ gọi `submit_plan` (kind `plan`) thì từ chối. Nay nó lọt qua Ask và hiện thẻ kế hoạch trong chat; user bấm duyệt là chat chuyển sang Agent và làm theo.
- **Lõi báo về AI của chat:** mỗi lần chạy có danh sách riêng; lõi ghi tên công cụ kèm đường dẫn hoặc lệnh (≤ 200 ký tự, bỏ mục trùng, tối đa 5 rồi "and n more"). Mục nào `hitsIn` thấy giống khoá, kể cả lệnh shell, thì chỉ ghi tên công cụ. Mỗi mục một dòng, qua `JSON.stringify`, để không thoát khỏi khối dữ liệu. `delegate` nối danh sách vào kết quả, cả khi AI phụ lỗi, trong khối đánh dấu là dữ liệu; bị Dừng thì bỏ danh sách (kết quả đó không taint chat). Câu chữ nói rõ đây chỉ là lời gọi cần user, không phải mọi lời gọi bị từ chối.
- **Lời dặn AI của chat** (chữ cố định của lõi, ngoài phần dữ liệu): bỏ qua, tìm cách khác, hoặc tự gọi nếu thật cần, khi đó user được hỏi như thường; đừng giao lại.
- **Lời gọi của AI của chat vẫn xét như mọi lời gọi của nó.** Danh sách không tạo luật, không cho phép trước điều gì.
- **Review tự động:** từ chối như trên. Có phát hiện thì danh sách đi kèm `writerPrompt`. Không có phát hiện thì không gọi AI của chat thêm lượt nào, nhưng thẻ review có một dòng nói còn n chỗ chưa đọc được, để "không có lỗi" không bị hiểu nhầm.
- **agy:** mỗi lần từ chối kết thúc lượt của agy, adapter chỉ nối lại 3 lần; phiên phụ dùng mức 10 như việc vắng mặt, vì không ai bấm tiếp.
- **Gỡ:** `noteCards`, `waitingIn`, `toldWaiting`, `denyChild`, tham số `child` của `cancelPending`, `waiting` của `ChildAi`, `child` của sự kiện `permission`, nguồn `delegate` của thẻ, chấm vàng và nhãn tương ứng ở Studio. Dải "is waiting for you" ở trang xem AI phụ giữ lại: nó báo thẻ của chính chat.

**Đã cân nhắc, bỏ:** AI của chat duyệt thay (tự nới quyền); thẻ có đếm ngược (vẫn làm phiền và vẫn chờ); giữ lại code thẻ cho T-136 (T-136 cũng theo luật này).

## Câu hỏi mở

- [x] AI phụ riêng của CLI (Claude `Task`, Codex `spawn_agent`): giữ như nay, vẫn hiện thẻ (user chọn 2027-01-01).

## Kế hoạch

1. [x] Test đỏ trước, `delegate/delegate.test.ts`: AI phụ đọc file ngoài repo và `.env` ở Auto, Manual, Accept edits; luật ask; `bypass_ask` ở Bypass → bị từ chối, không có sự kiện `permission`, kết quả có danh sách. `submit_plan` của AI phụ: không có sự kiện `plan`. Danh sách: khoá trong lệnh shell, xuống dòng kèm `[End of answer]` giả, mục trùng, Dừng giữa chừng, hai AI phụ song song, chat không người trông. AI của chat gọi đúng lệnh đó thì vẫn hiện thẻ.
2. [x] `manager.ts::decideInner` + `Session.needed`; `sideRuns.ts::sideView`, `delegate`; `delegate.ts`: hằng lý do, `wrapResult`, lời dặn hai phía; `review/auto.ts` (`REVIEWER_SYSTEM`, `writerPrompt`) và bản ghi review; `backends/agy` (mức nối lại cho phiên phụ). Kiểm: bước 1, `autoReview.test.ts`, `agy.test.ts` xanh.
3. [x] Gỡ code thẻ của AI phụ trong lõi và protocol (tăng `PROTOCOL_VERSION`); viết lại các test T-103.1, T-205, T-209, T-372.7 đang dựa vào thẻ sao cho vẫn kiểm điều cũ (Dừng, đổi chế độ, luật, taint). Kiểm: `delegate.test.ts`, `sideRuns.test.ts`, `phone.test.ts`, `review/autoReview.test.ts`, `staleApproval.test.ts`.
4. [x] Studio: `ChildAiRows.tsx`, `types.ts`, `i18n.ts`, dòng mới trên thẻ review. E2e `child-ai.spec.ts` (bài thẻ của AI phụ) và `testing/fakeClaude.ts` (`child-asks`) viết lại; dải "is waiting for you" kiểm bằng thẻ của chính chat. Giữ `resync` ở `App.tsx`. Kiểm: tsc, `vitest related`, `test:e2e child-ai.spec.ts`.
5. [x] Docs: ADR 0007 Decision 6, `permissions.md` (Thứ tự quyết định, AI con, Dừng), `protocol.md`, `layout.md`, `chat.md`, `codemap.md`. Lấy `main` mới trước khi sửa `manager.ts` và docs.

## Tiêu chí xong

- [x] AI phụ cần hỏi thì bị từ chối ngay, không có thẻ xin quyền hay thẻ kế hoạch, ở mọi chế độ quyền — kiểm: `pnpm --filter @silence/core exec vitest run src/delegate/delegate.test.ts` (đỏ trước, xanh sau) → 61 pass (7 đỏ trước khi sửa)
- [x] AI của chat nhận danh sách lời gọi bị từ chối, không lộ khoá, không thoát khỏi khối dữ liệu; tự gọi lại thì user vẫn được hỏi — kiểm: cùng file test → cùng lượt, `refused.test.ts` 5 pass
- [x] Dừng, đổi chế độ, luật và taint vẫn có hiệu lực với AI phụ đang chạy — kiểm: `vitest run src/sessions/sideRuns.test.ts src/review/autoReview.test.ts src/sessions/staleApproval.test.ts src/sessions/phone.test.ts` → 65 pass (`src/review` + `sideRuns`), 163 pass (agy, codex, `staleApproval`, `phone`)
- [x] Review tự động bị từ chối thì AI của chat hoặc thẻ review nói ra; agy bị từ chối nhiều lần vẫn trả lời — kiểm: `vitest run src/review/autoReview.test.ts src/backends/agy/agy.test.ts` → cùng lượt
- [x] Typecheck lõi và Studio sạch, test liên quan của Studio và e2e AI phụ xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .`, `vitest related`, `test:e2e child-ai.spec.ts` → sạch; 659 pass; e2e 7 pass (`child-ai`, `ai-roles`)
- [x] Spec và ADR ghi luật mới — kiểm: `pnpm check:docs` → OK
- [ ] (CI) Toàn bộ test lõi, Studio, e2e xanh

## Nhật ký

### 2027-01-01 · thiết kế · Opus
- Phát hiện: lệnh chỉ đọc là tầng `auto` nên Manual không hỏi; lo ngại "Codex không đọc được gì" không xảy ra.
- T-415.5 và T-418.1 cùng sửa `manager.ts`, `permissions.md`: viết code sau khi lấy `main` mới.
- Một AI riêng rà kế hoạch: 1 lỗi nặng (thẻ kế hoạch), 7 vừa, 3 nhỏ; đã đối chiếu code và đưa vào Thiết kế. Không làm: giới hạn số lần AI phụ thử lại một lời gọi bị từ chối (có sẵn từ trước, user dừng riêng được từng AI phụ).
- T-415.5 đã merge (PR 711), nhánh này đã lấy về; còn chồng với T-418.1.
- User duyệt kế hoạch 2027-01-01 (phương án 1).

### 2027-01-01 · build + verify · Opus
- Quyết định: danh sách nằm ở file riêng `delegate/refused.ts`; cờ `StartOptions.beside` cho agy biết đây là phiên phụ.
- Quyết định: danh sách đi kèm phát hiện của AI khác cũng taint chat khi trong các reviewer có AI không khai `tellsOutside`.
- Chưa kiểm: phản ứng của CLI thật khi bị từ chối nhiều lần (chỉ thử bằng AI giả).

### 2027-01-02 · soát PR 716 · Opus
- Quyết định (user): thiết kế lại phần báo cáo sau hai vòng soát còn lỗi. Bỏ con số, bỏ lời hứa "user sẽ được hỏi", bỏ ngoại lệ Bypass; thẻ review nói cả khi review thất bại.
- Đã thử, bỏ: đếm số lệnh và đoán chuyện xảy ra khi AI của chat tự gọi → mỗi chế độ quyền, work mode và luật lại là một ngoại lệ.
