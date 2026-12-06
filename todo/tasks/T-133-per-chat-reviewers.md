---
id: T-133
title: AI review theo từng chat — không, một hoặc nhiều, mỗi AI một model bắt buộc
type: feature
status: in-progress
phase: verify
area: [core, studio]
size: M
model: opus
model-build:
depends: [T-132]
branch: feat/T-133-per-chat-reviewers
pr:
created: 2026-12-06
updated: 2026-12-07
---

## Ý bạn

- 👤 **Muốn:** "AI review có thể không chọn, hoặc chọn nhiều, và khi chọn AI Review nào, thì bắt buộc phải chọn model cụ thể đi kèm"; chọn theo từng chat; mặc định không chọn.
- 🤖 **Cảnh báo:** nhiều reviewer cần luật chạy và tốn quota gấp N; đề xuất song song, độc lập, gộp góp ý, người viết sửa một vòng, tối đa 3.
- 👤 **Chọn:** làm đủ, tách 3 việc · chat T-103.7 · 2026-12-06

## Mục tiêu

Mỗi chat có danh sách reviewer 0..3, mỗi dòng = AI + model (+ effort) bắt buộc. Thay cặp ghép cố định `pickReviewer` (T-103.8). Reviewer chạy song song, góp ý gộp một danh sách ghi rõ của AI nào, người viết sửa một vòng. Reviewer đang hết quota thì bỏ qua với lý do `quota` (gộp T-131).

## Phạm vi

**Làm:** danh sách reviewer theo chat (lõi + protocol + Studio); `runSide` chạy đúng model/effort đã chọn; nhiều reviewer chạy song song, góp ý gộp, người viết sửa một vòng; bỏ qua reviewer đang hết quota; thẻ review hiện AI + model; docs (ADR 0007 Decision 7, `docs/frontend/chat.md`, `composer.md`, codemap).
**Không làm:** hội đồng AI (T-127); review khi AI giao việc (`delegate`); thống kê mới ngoài `review.stats` hiện có.

## Đọc trước

- Lõi: `packages/core/src/review/auto.ts` (`shouldReview`, `pickReviewer`, `parseFindings`, `forUser`, `writerPrompt`, `parseDecisions`); `packages/core/src/sessions/manager.ts` → `prompt` (đọc `auto_review`, `review_consent`), `reviewTurn`, `closeReview`, `runSide` (dòng `...(s.model && o.cli === s.backend ? { model } : {})`), `takeDailyReview`, `reviewStats`.
- Protocol: `packages/protocol/src/index.ts` → `PromptParams`, `ReviewItem`, sự kiện `{type: "review"}`, bản ghi chat `review` / `review_decision`.
- Studio: `apps/studio/src/renderer/App.tsx` (~1884, gửi `auto_review`/`review_consent`), `prefs.ts` (`autoReview`, `reviewConsent`, `newChatPick`), `models.ts` → `ChatThread`, `chatPick.ts`, `components/Composer.tsx` (menu AI · model · effort), `components/ReviewCard.tsx` + `reviewView.ts`, `components/settings/ChatSection.tsx`.
- Spec/rule: `docs/frontend/chat.md` → thẻ Review; `docs/frontend/composer.md`; `.claude/rules/frontend-composer.md`; ADR 0007 Decision 7.

## Bối cảnh

- T-103.8 (PR #187): review tự động sau lượt có kiểm chứng xanh; lõi chọn **một** reviewer theo cặp cố định khác hãng (Claude↔Codex, agy→Claude), model mặc định của CLI đó; không đồng ý gửi code hoặc lỗi → lùi về CLI của chính chat.
- T-132 (PR #196): mỗi chat giữ AI + model + effort riêng (`ChatThread.cli/model/effort`), gửi kèm mỗi `session.prompt`.
- T-131 (bỏ, gộp vào đây): không chọn AI đang hết quota.
- T-134: đổi mặc định review thành "không" + sửa ADR 0007.

## Thiết kế

**Đã chốt (tự quyết, chi tiết kỹ thuật):**
- `PromptParams.reviewers?: {cli, model, effort?}[]` (tối đa 3, `model` bắt buộc, không nhận `""`/`auto`). Mảng rỗng hoặc thiếu = không review. Bỏ `review_consent`: chọn AI làm reviewer trong chat là đồng ý gửi code cho hãng đó. `auto_review` (khi nào: Large / Every) giữ nguyên, toàn app.
- Bỏ `pickReviewer` và cặp `CROSS`; không còn lùi ngầm về CLI khác. Reviewer lỗi/hết giờ/hết quota → chỉ dòng của nó báo lỗi, các reviewer khác vẫn chạy.
- `runSide` nhận `model`/`effort` tuỳ chọn; review truyền đúng model đã chọn (kể cả khi khác CLI của chat).
- Chạy song song (`Promise.allSettled`), mỗi reviewer tối đa `MAX_FINDINGS` (5). Người viết nhận **một** tin gộp, đánh số liên tục, mỗi mục ghi `by <AI> · <model>`; một vòng sửa như cũ.
- Giới hạn: mỗi reviewer chạy = 1 lần trong `DAILY_LIMIT` (20/ngày); review không tính vào `MAX_DELEGATES_PER_TURN` của `delegate` nữa (review có trần riêng 3/lượt). Hết lượt trong ngày giữa chừng → reviewer còn lại báo `daily_limit`.
- Quota: lõi nhớ trạng thái quota cuối của từng CLI (từ sự kiện `quota` đã có); CLI `exhausted` chưa tới `resets_at` → reviewer đó `skipped: quota`, không chạy.
- Chat log: bản ghi `review` thêm `reviewers: [{cli, model, ok, reason?}]`, mỗi phát hiện thêm `by: {cli, model}`; giữ đọc được bản ghi cũ (một `reviewer`). Sự kiện `review` thêm `reviewers` cùng dạng; `reviewStats.by_direction` tính theo từng reviewer.
- Trùng góp ý: hai AI báo cùng một lỗi thì tin cho người viết dặn "cùng một vấn đề → xử lý một lần, trả cùng quyết định cho các mục đó"; lõi không tự gộp (so khớp câu chữ không tin được).
- Trần tổng: tối đa 10 góp ý gửi người viết (bug trước, rồi risk), mỗi AI tối đa 5; thẻ hiện mọi bug và tối đa 2 risk mỗi AI.
- Quota không có `resets_at`: coi là hết trong 1 giờ hoặc tới khi CLI báo `ok`. Thứ tự: bỏ qua theo quota **trước**, rồi mới trừ lượt trong ngày (AI bị bỏ không tốn lượt).
- `review.feedback` và `reviewStats` đọc AI review từ `by` của từng góp ý (bản ghi cũ: `reviewer` chung).
- Settings → "Automatic review" bỏ lựa chọn Off (danh sách trống đã là tắt), còn Large changes / Every edit; prefs cũ `off` đọc thành `large` (không đổi gì vì danh sách mặc định trống).
- Model đã chọn bị gỡ khỏi CLI: AI review đó báo lỗi kèm lời CLI trả về; không tự đổi model.
- Rủi ro chấp nhận: 3 AI review + AI viết = 4 tiến trình CLI cùng lúc (review không tính vào `maxConcurrent` = 2, như `delegate` hiện nay).
- Thẻ review: tiêu đề "2 AIs reviewed this turn" (một AI thì giữ tiêu đề cũ kèm model), mỗi phát hiện có nhãn "Codex · gpt-5.5"; reviewer lỗi một dòng riêng.

**Cần user chọn ở cổng duyệt** (kế hoạch dưới theo phương án khuyến nghị):
- Q1 chỗ chọn reviewer: **a)** mục "Review" trong menu AI · model · effort của composer, mở menu con: tối đa 3 dòng, mỗi dòng chọn AI rồi model (không có dòng "Default") + nút xoá; nút trigger thêm "· Review 2" khi có reviewer (khuyến nghị: cùng chỗ chọn AI của chat, không thêm nút mới vào thanh). **b)** nút riêng "Review" trên thanh dưới ô nhập. **c)** chỉ trong Settings, mọi chat dùng chung (trái ý "theo từng chat").
- Q2 mặc định chat mới: **a)** Settings → Chat có "Reviewers for new chats", mặc định rỗng = không review; gộp luôn T-134 (bỏ việc đó, sửa ADR trong PR này). **b)** chat mới không review, không có mặc định trong Settings. **c)** giữ hành vi cũ làm mặc định (AI khác hãng) và để T-134 đổi sau — nhưng "model bắt buộc" thì mặc định phải ghi một model cụ thể.
- Q3 đồng ý gửi code: **a)** chọn reviewer = đồng ý; bỏ câu hỏi đồng ý trên thẻ review và công tắc trong Settings. **b)** giữ câu hỏi đồng ý lần đầu cho mỗi hãng.

## Kế hoạch

1. [x] Protocol: `PromptParams.reviewers`, bỏ `review_consent`; `ReviewItem.by`, bản ghi + sự kiện `review` thêm `reviewers`; cập nhật bản chép `apps/studio/src/renderer/types.ts` cùng lúc (rule `protocol.md`). Kiểm: `npm run typecheck --workspace @silence/core`.
2. [x] `review/auto.ts`: bỏ `pickReviewer`/`CROSS`; hàm thuần `parseReviewers` (lọc, tối đa 3, bỏ trùng cli+model, bỏ model rỗng/`auto`), `mergeFindings` (gộp + đánh số + `by`), `writerPrompt` ghi `by`. Kiểm: `auto.test.ts`.
3. [x] `manager.ts`: `runSide` nhận `model`/`effort`; `reviewTurn` chạy song song N reviewer, mỗi cái qua `takeDailyReview`, bỏ qua theo quota nhớ được, lỗi từng cái riêng, không lùi ngầm; `closeReview`, `reviewFeedback`, `reviewStats` theo `by` của từng góp ý; bộ nhớ quota theo CLI; trần 3/lượt riêng khỏi `MAX_DELEGATES_PER_TURN`. Viết lại test cặp ghép/đồng ý cũ trong `review/autoReview.test.ts`. Kiểm: test lõi (2 reviewer có 1 lỗi; reviewer hết quota bị bỏ và không tốn lượt ngày; đúng model/effort tới backend giả; danh sách rỗng không review; bản ghi cũ vẫn chấm Right/Wrong được).
4. [x] Studio dữ liệu: `ChatThread.reviewers`, `prefs.newChatReviewers` (rỗng), bỏ `reviewConsent`; `App.tsx` gửi `reviewers` của chat. Kiểm: vitest `chatPick`/`prefs`.
5. [x] Studio UI: mục Review trong menu composer (Q1a) với model theo `models.list {cli}`; Settings → Chat "Reviewers for new chats" (Q2a); `ReviewCard` nhiều reviewer + nhãn AI · model, bỏ câu hỏi đồng ý (Q3a). Kiểm: vitest `ReviewCard`/`reviewView`/Composer; `npx tsc --noEmit -p apps/studio`.
6. [x] Docs: ADR 0007 Decision 7, `docs/frontend/chat.md` (thẻ Review), `docs/frontend/composer.md` + rule `frontend-composer.md`, codemap; đóng T-134 (bỏ: gộp vào T-133). Kiểm: `npm run check:docs`, `npm run check:rules`.

## Tự rà

- Vòng 1 (2026-12-07): đối chiếu code → thêm 9 điểm: bản chép `types.ts` của Studio (rule protocol), trùng góp ý giữa các AI, trần tổng góp ý, quota thiếu `resets_at`, thứ tự quota/lượt ngày, `review.feedback` đọc `reviewer` chung, lựa chọn Off thừa, model bị gỡ, số tiến trình CLI.
- Vòng 2: đã kiểm cả ba adapter nhận `model`/`effort` lúc mở phiên (Claude `index.ts` effort, Codex `thread/start` + lượt đầu, agy `setModel`); đồng ý gửi code không nằm trong `docs/security/` (chỉ ADR 0007) nên Q3a không cần sửa docs bảo mật. Không ra điểm mới.

## Phát sinh

- T-137 (fork chép AI · model · effort) nên chép luôn danh sách AI review của chat gốc.

## Tiêu chí xong

- [x] Chat không có reviewer thì không review; có 1–3 reviewer thì mỗi cái chạy đúng AI + model + effort đã chọn — kiểm: test lõi với backend giả ghi lại `model`/`effort` nhận được, `npm test --workspace @silence/core` → 441 pass lõi; `autoReview.test.ts` 20 pass (model/effort tới backend giả, danh sách rỗng / model `auto` không review)
- [x] Nhiều reviewer chạy song song, góp ý gộp một tin cho người viết, mỗi mục ghi của AI nào; một reviewer lỗi không làm hỏng cái khác — kiểm: test lõi → "two reviewers run side by side…", "a reviewer that fails does not stop the others…" pass
- [x] Reviewer đang hết quota bị bỏ qua với lý do `quota` và không tốn lượt ngày; vượt giới hạn ngày thì báo `daily_limit` — kiểm: test lõi → "an AI known to be out of quota is skipped…", "each reviewer counts against the daily limit" pass
- [x] Chat log cũ (một `reviewer`) vẫn hiện thẻ đúng và chấm Right/Wrong được — kiểm: vitest `reviewView` + test lõi `review.feedback` → `ReviewCard.test.tsx` (thẻ cũ có `fallback`) + lõi "a review recorded before T-133… can still be marked" pass
- [x] Composer chọn được reviewer theo chat, model bắt buộc; Settings có mặc định cho chat mới (rỗng) — kiểm: vitest Studio + `npx tsc --noEmit -p apps/studio` → `reviewers.test.ts`, `ReviewersEditor.test.tsx`, `ReviewCard.test.tsx` (prefs), `coreRoute.test.ts`, `tsc` xanh; chưa nhìn giao diện trên Studio thật
- [x] Typecheck + test lõi và Studio xanh; docs/rules hợp lệ — kiểm: `npm run typecheck --workspace @silence/core`, `npm test --workspace @silence/core`, `npm test --workspace @silence/studio`, `npm run check:docs`, `npm run check:rules` → typecheck lõi OK, lõi 441 pass / 10 skip, `tsc` Studio OK, Studio 454 pass, `check:docs` 29 file OK, `check:rules` 5 rule OK
- [ ] (user) Trên Studio thật: chat Claude chọn Codex + một model làm reviewer, sửa ≥3 file → thẻ review hiện "Codex · <model>"

## Nhật ký

### 2026-12-07 · build xong · Opus
- Quyết định: AI trả lời rỗng tính là "trả lời không đúng định dạng", không phải "không có lỗi".
- Quyết định: bỏ prop `chatCli`/`reviewConsent` của `ChatPane` (chỉ dùng cho câu hỏi đồng ý đã bỏ).
- Đã thử, bỏ: test quota với giới hạn ngày 1 → lượt đầu đã dùng hết, không chứng minh được "AI bị bỏ không tốn lượt"; đổi thành 2.
- Chưa kiểm: giao diện menu Review trên Studio thật (Electron); chỉ có test render tĩnh.
