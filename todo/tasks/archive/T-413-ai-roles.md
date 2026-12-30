---
id: T-413
title: Bảng phân vai AI — đặt một lần AI và model cho từng vai
type: feature
status: done
phase: verify
area: [core, studio, docs]
size: M
model:
model-build:
effort:
effort-build:
depends: []
branch: feat/T-413-ai-roles
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 👤 **Hỏi:** các tính năng còn thiếu, hay "luồng phân phối AI", để dùng 5ilence hoàn thiện.
- 🤖 **Đề xuất:** chín tính năng; làm trước ba cái: bảng phân vai, AI chính tự giao việc đọc (T-414), hết hạn mức thì tự chuyển (T-415).
- 👤 **Chọn:** thêm cả ba vào danh sách và thiết kế bảng phân vai trước · 2026-12-31
- Nguồn: chat `/todo đề xuất các task cần thiết` (phiên `4e076fbc`) · 2026-12-31

## Mục tiêu

User đặt một lần: AI nào, model nào, mức suy nghĩ nào cho từng vai. AI chính giao việc theo vai, lõi chọn đúng AI và model. Hôm nay `delegate` chỉ chọn được hãng, không chọn được model, và không nhớ ý user.
Mức **Thường**: không đổi quyền hay luật chặn; `delegate/` và `manager.ts` thuộc `reviewPaths` nên script soát lúc merge.

## Phạm vi

**Làm:** hai vai mới cho việc giao khi user nhờ (`review`, `research`); trang Settings → AI roles gom bốn vai về một chỗ; bước trong chat và thẻ xin phép ghi đúng AI, model; docs, ADR 0007.
**Không làm:** AI tự giao khi user không nhờ (T-414); AI dự phòng (T-415); vai do user tự đặt tên; phân vai riêng từng dự án hay từng chat; giao quyền sửa file (T-136); chỉnh bảng từ điện thoại (chat mở từ điện thoại vẫn theo bảng).

## Đọc trước

- Lõi: `packages/core/src/delegate/delegate.ts` (`parseDelegateArgs`, `delegateTool`, `DELEGATE_HINT`, `CHILD_SYSTEM`); `sessions/sideRuns.ts` (`delegate`, `runSide`: chỗ chọn `model`); `sessions/manager.ts` (`withTarget` và hai chỗ gọi, `coreTools`); mẫu file cài đặt: `phone/settings.ts`; đăng ký RPC: `core.ts` → `phone.set`.
- Studio: `components/settings/ChatSection.tsx` (`NewChatPick`, hàng review), `ReviewersEditor.tsx` (`useModels`), `settingsIndex.ts`, `SettingsDialog.tsx`, `chatMeta.ts` (`delegateDetail`), `main/coreRoute.ts` (`PASS`, `coreModel`).
- T-133 (danh sách AI review theo chat; chọn AI = đồng ý gửi code cho hãng đó), T-103.6 (hoãn giao quyền sửa), T-367.2 (không nói AI nào thì là AI của chat).

## Bối cảnh

- [ADR 0007](../../../docs/adr/0007-multi-ai-orchestration.md) Decision 8 đã định ánh xạ vai → CLI·model, để trong `~/.silence/team.yaml`.
- Hai vai đã có chỗ đặt, nằm ở prefs của Studio: AI của chat mới (`newChatPick`), AI review tự động (`newChatReviewers`).
- `models.list` trả mã model lõi nhận, trừ Claude (`claude-opus@cli` thay cho `opus`): main đổi khi gửi, trang đổi lại khi hiện.
- Dữ liệu của lõi đã được chặn ghi (`risk/classify.ts` → `inCoreData`): AI không tự sửa bảng để gửi code sang hãng khác.

## Thiết kế

**Đã chốt (chi tiết kỹ thuật):**
- **Vai trong lõi:** `review`, `research`. Mỗi vai `{ cli, model?, effort? }`; thiếu model = model mặc định của AI đó. Vai chưa đặt = như hôm nay: phiên mới của chính AI đang chat, model của chat.
- **Lưu ở lõi**, `<coreDataDir>/roles.json`, không phải `team.yaml`: lượt từ điện thoại cũng cần, và thư mục này AI không ghi được. Đọc một lần lúc khởi động, giữ trong bộ nhớ để tra đồng bộ; ghi file tạm rồi đổi tên. File hỏng → coi như chưa đặt vai nào (không gửi gì sang hãng khác), trang Settings nói rõ và đặt lại được.
- **RPC** `role.list {}`, `role.set { role, pick | null }`, chỉ client cục bộ; ghi audit. `cli` phải có trong danh sách AI; `model` với AI không cho chọn model thì bỏ.
- **`delegate` thêm `role`** (`review` mặc định, `research`). Ai nhận việc, theo thứ tự: `cli` AI chính ghi (chỉ khi user gọi tên AI) → AI của vai → AI của chat. `cli` trùng AI của vai thì dùng model của vai. Mô tả công cụ không ghi tên AI của vai: mô tả cố định từ lúc mở phiên, còn bảng đổi được giữa chừng.
- **Chọn AI một lần** khi lời gọi tới cổng quyền (`Targets`), thẻ, bước và lúc chạy dùng chung kết quả đó (đổi 2026-12-31, user chọn; bản đầu tra lại lúc chạy). Lời gọi không khớp lời đã duyệt thì từ chối.
- **`runSide`** nhận `effort` không kèm `model`, và phân biệt "model mặc định của AI" với "model của chat" (vai đặt đúng AI của chat mà để model Default thì không lấy model của chat).
- **AI con `research`** có lời dặn riêng (`RESEARCH_SYSTEM`): tìm hiểu, trả lời kèm file:dòng; diff hiện tại không gửi kèm trừ khi có `scope`. `DELEGATE_HINT` giữ luật "chỉ khi user nhờ", thêm vai tìm hiểu.
- **Hiện cho user:** bước ghi "Requesting review" hoặc "Asking for research" · "Codex · gpt-5.5 (new session) · mục tiêu". Bản ghi `dispatch` thêm `role?`, `model?`; log cũ đọc như trước.
- **AI của vai không dùng được** (gỡ, hết hạn mức, chưa đăng nhập): báo lỗi như hôm nay, AI chính nói với user; không tự đổi AI (T-415).

**Trang Settings → AI roles** (bốn hàng, mỗi hàng AI · model · effort):
1. *Writes code*: AI của chat mới (chuyển từ Settings → Chat, dữ liệu giữ nguyên).
2. *Reviews on its own*: AI review tự động và khi nào review (chuyển từ Settings → Chat, kèm số liệu review).
3. *Reviews when you ask*: vai `review`, mặc định "Same AI as the chat".
4. *Looks things up*: vai `research`, mặc định như trên.

Dưới hàng 3 và 4 có một câu: chọn AI của hãng khác là cho gửi phần code liên quan sang hãng đó.

**Đã cân nhắc, bỏ:**
- `~/.silence/team.yaml`: AI sửa được file này thì đổi được nơi nhận code; phải thêm luật chặn riêng.
- Để vai trong prefs của Studio rồi gửi kèm mỗi tin (như reviewers): điện thoại không có prefs đó.
- Gộp vai `review` với AI review tự động: tự động tắt khi danh sách trống, còn nhờ tay thì luôn phải có AI nhận.

**Ràng buộc:** `manager.ts` và `i18n.ts` quá 2.000 dòng, mỗi file chỉ thêm tối đa 10 dòng → chuyển cụm chữ về review và AI của chat mới ra file riêng.

## Kế hoạch

1. [x] Test đỏ rồi lõi: `packages/core/src/delegate/roles.ts` (`Roles`: đọc, ghi, `get`, file hỏng; `resolveTarget`) — kiểm: `roles.test.ts`.
2. [x] `delegate.ts` (`role`, `RESEARCH_SYSTEM`, mô tả, `DELEGATE_HINT`), `sideRuns.ts` (`delegate`, `runSide`), `manager.ts` (`withTarget`, truyền `Roles`), `store/chatLog.ts` (`dispatch`) — kiểm: `delegate.test.ts`: backend giả nhận đúng AI, model, effort; thẻ Manual ghi đúng AI.
3. [x] RPC và hợp đồng: `core.ts`, `packages/protocol/src/index.ts` (kiểu, tăng `PROTOCOL_VERSION`), `apps/studio/src/main/coreRoute.ts`, `renderer/types.ts`, `docs/adapters/protocol.md` — kiểm: typecheck, `coreRoute.test.ts`, test từ chối client từ xa.
4. [x] Studio: `settings/RolesSection.tsx` (dùng lại `NewChatPick`, `ReviewersEditor`), `SettingsDialog.tsx`, `settingsIndex.ts`, bỏ các hàng đã chuyển khỏi `ChatSection.tsx`, `chatMeta.ts`; tách chữ khỏi `i18n.ts` — kiểm: vitest related, ảnh chụp hai nền.
5. [x] e2e `ai-roles.spec.ts`: đặt vai review sang AI giả thứ hai, nhờ review, bước ghi đúng AI và model; mở lại app vẫn còn.
6. [x] Docs: ADR 0007 Decision 8 (`team.yaml` → `roles.json`, lý do), `docs/frontend/chat.md`, `composer.md`, `layout.md` nếu có nhắc chỗ cũ, codemap.

## Tiêu chí xong

- [x] Giao việc theo vai chạy đúng AI, model, effort đã đặt; vai chưa đặt thì như trước; `cli` user gọi tên thắng vai — kiểm: `pnpm --filter @silence/core exec vitest run src/delegate` → 33 pass
- [x] Thẻ xin phép và bước trong chat ghi đúng AI sẽ chạy, cả khi AI chính không ghi `cli` — kiểm: `delegate.test.ts`, `chatMeta.test.ts` → pass; ảnh `step.png`: "Demo AI · demo-1 (new session)"
- [x] Bảng còn sau khi mở lại; file hỏng thì không giao sang hãng khác; điện thoại không đọc, không sửa được bảng — kiểm: `roles.test.ts`, test RPC → 7 pass; mở lại app thật ở `ai-roles.spec.ts`
- [x] Settings → AI roles đủ bốn vai, cài đặt cũ giữ nguyên giá trị, tìm trong Settings ra đúng trang; đã xem ảnh hai nền — kiểm: `pnpm --filter @silence/studio exec vitest related --run …` → 677 pass; `pastedImages.test.ts` quá giờ khi chạy 5 bộ cùng lúc, chạy riêng thì xanh; đã xem ảnh hai nền
- [x] Cả luồng trên app — kiểm: `pnpm --filter @silence/studio test:e2e ai-roles.spec.ts` → 1 pass; `ai-list`, `child-ai` → 7 pass
- [x] Typecheck lõi và Studio, `check:docs`, `check:long-files` xanh → xanh
- [ ] (CI) toàn bộ test lõi, Studio, e2e
- [ ] (user) Đặt vai review sang Codex, nhờ review một thay đổi thật

## Phát sinh

- Settings: bấm một kết quả tìm kiếm xong thì phím Esc không đóng hộp (nút vừa bấm biến mất nên con trỏ rơi ra ngoài). Có sẵn từ trước, thấy khi viết `ai-roles.spec.ts`.

- Nhãn của bước giao việc có thể ghi AI cũ (việc vẫn chạy đúng AI): AI thêm qua ACP gọi `delegate` hai lần y hệt trong một lượt, và user đổi vai ở giữa. Bước tới trước khi lời gọi qua cổng quyền nên `Targets.shown` lấy lời gọi trước. AI soát nêu ở PR 681, chưa tái hiện.

## Nhật ký

### 2026-12-31 · plan · Opus
- Đã rà code: `inCoreData` chặn AI ghi `roles.json`; tên AI trên thẻ xin phép tính ở `withTarget`, tách khỏi chỗ chạy → phải dùng chung một hàm.
- User duyệt, giữ cả bốn vai ở trang mới.

### 2026-12-31 · build, verify · Opus
- Quyết định: AI giả "Demo AI" nay khai `listModels`; trước đó không chọn được model của nó trong Settings.
- Chưa kiểm: AI thật có tự bỏ trống `cli` để theo bảng, và có dùng đúng vai `research` không; mới chạy với AI giả.
- Hai AI soát PR 681, vòng 1: 3 lỗi, đúng cả 3, đã sửa kèm test. Mã model Claude của ô chọn (`claude-opus@cli`) khác mã CLI nhận (`opus`); hai lần chọn liền nhau có thể lưu ngược thứ tự; AI của vai hết hạn mức thì lời báo lại xui AI chính chọn AI khác.
- Vòng 2–3: còn một lỗi nặng, đổi bảng lúc thẻ Manual đang chờ thì code sang AI khác AI trên thẻ. Kế hoạch từng ghi là rủi ro chấp nhận nhưng không nói ở cổng duyệt. 👤 **Chọn:** chốt AI ngay lúc hiện thẻ · 2026-12-31.
