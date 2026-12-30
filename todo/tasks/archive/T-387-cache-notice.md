---
id: T-387
title: Cho thấy cache của chat và báo trước việc làm mất cache
type: feature
status: done
phase: verify
branch: feat/T-387-cache-notice
area: [core, studio]
size: M
model: opus
effort: medium
model-build: opus
effort-build: medium
depends: []
created: 2026-12-28
updated: 2026-12-31
---

## Ý bạn

- 👤 **Muốn:** mỗi chat cho thấy cache còn sống hay đã hết hạn, và app báo khi nào nên làm gì để đỡ tốn token.
- 🤖 **Đề xuất:** không tự nén chat; không nhắc nén khi cache còn sống (Claude đã tự nén); lời nhắc nằm trên ô nhập vì cột phải nhường chỗ khi mở khung công cụ.
- 👤 **Yêu cầu:** "những việc làm mất cache thì phải thông báo", giống hộp "Chuyển mô hình?" của app Claude, "có thể cải thiện tốt hơn".
- 🤖 **Cảnh báo:** lợi ích chỉ có khi user chat hằng ngày trong 5ilence; số đo dưới đây lấy từ app Claude.
- Nguồn: chat «Prompt caching Claude, Codex, Agy» (`4094139b`) · 2026-12-28

## Mục tiêu

User biết trước khi một thao tác khiến AI phải đọc lại cả chat, và biết chat đang mở còn cache hay không. Việc hiện và nhắc không gọi model, nên không tốn token.

## Phạm vi

**Làm:**
- Chỉ số của chat: Claude hiện thời gian còn lại của cache; Codex, agy hiện phần của lần gọi gần nhất được đọc từ cache (không đếm ngược).
- Báo trước, chỉ khi chat dài và cache còn sống: đổi model, đổi tài khoản, bật/tắt máy chủ MCP nếu đo thấy có mất cache. Lời báo nói số token phải đọc lại, và có "không hỏi lại".
- Nhắc khi quay lại chat dài đã hết cache, kèm nút Summarize có sẵn (hỏi trước khi làm). Ngưỡng dự kiến 150 nghìn token.
- Lời nhắc có cả trên app điện thoại.

**Không làm:** tự nén; giữ ấm cache bằng tin tự gửi; đổi thời hạn cache của agent con; bố cục cột phải (T-388).

## Bối cảnh

Đo trên ~35 000 lần gọi của chat Claude trong repo này, 21 ngày tới 2026-12-28 (script tạm, không commit):

- Nghỉ 5–60 phút: 0/1 470 lần mất cache. Nghỉ quá 1 giờ: 184/220 lần mất, khoảng 9% chi phí đầu vào theo giá API; 179 lần do chính user nhắn lại.
- Đổi model: gần như lần nào cũng mất, khoảng 117 nghìn token mỗi lần, khoảng 4% chi phí. Đổi về model cũ trong 55 phút vẫn phải đọc lại phần lớn chat (39/43 lần). Đổi effort: 0/276 lần mất.
- Tóm tắt khi quay lại chat nguội: ước tính giảm tối đa 8–10% chi phí đầu vào, nếu lần nào có lợi cũng làm.
- Mở lại phiên Claude ở tiến trình mới giữ cache (chạy thử). Codex có lần còn cache sau 38 phút, có lần mất sau 20 phút, nên không đếm ngược được.
- Nén khi cache đã hết hạn gần như không lợi: AI vẫn phải đọc lại cả chat. Summarize đọc `chat.jsonl` nên rẻ hơn.
- Cache không dùng chung giữa các tổ chức ([tài liệu API](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)), nên đổi tài khoản được coi là mất cache (suy ra, chưa đo).
- T-176 từng kết luận không cần cảnh báo mất cache vì đếm theo số lượt (0,8%); điều mới là tính theo chi phí thì lớn hơn nhiều.

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `onResult`: usage là tổng cả lượt, có thể gồm agent con. Thời hạn thật (5 phút hay 1 giờ) nằm ở `usage.cache_creation` của từng tin `assistant` thuộc chat chính.
- `packages/core/src/backends/claude/index.ts` → `setModel`, `syncMcp`; `sessions/manager.ts` → `summarizeTurns`.
- `docs/frontend/composer.md` → Context, Nén phiên; `components/ContextPanel.tsx`.
- Hành vi hộp "Chuyển mô hình?" của app Claude chưa tra: `/search-claude switch model prompt cache warning`.

## Thiết kế

Mức Thường (chỉ hiện và nhắc; không đổi quyền, tài khoản, dữ liệu chat). Kế hoạch: tự rà. Soát code: script lúc merge (đụng `backends/`, `sessions/manager.ts`).

Đổi model hay tài khoản trong 5ilence chưa tốn gì cho tới khi gửi tin kế (`applyPick` và `reopenStale` chạy trong `startTurn`). Nên chỉ cần báo trước lúc gửi.

- **a (khuyến nghị): một dải nhắc trên ô nhập.** Không chặn. Hiện khi tin kế sẽ phải đọc lại chat, vì một trong ba lý do: đổi model, đổi tài khoản, cache hết hạn. Có số token, nút quay lại (đổi model) hoặc Summarize (hết hạn), và × để ẩn ở chat này. Chọn lại model cũ thì dải tự mất.
- **b: hộp hỏi ngay khi chọn model**, như app Claude. Chắc chắn thấy, nhưng chặn thao tác, cần thêm "không hỏi lại", và không hợp cho cache hết hạn.

Quy tắc:
- Ngưỡng: đổi model hay tài khoản từ 50 nghìn token; hết hạn từ 150 nghìn. Nhiều lý do cùng lúc thì hiện một: hết hạn, rồi tài khoản, rồi model.
- Số token = `cache_read + cache_creation + input` của lần gọi cuối thuộc chat chính (`parent_tool_use_id == null`). Thời hạn lấy từ `usage.cache_creation` (1 giờ hay 5 phút); lần gọi không ghi cache thì giữ thời hạn đã biết. Chưa biết thời hạn thì không đếm và không báo hết hạn.
- So model bằng lựa chọn của lượt trước (`pick`), không bằng id đầy đủ.
- Đổi effort không báo (0/276 lần mất).
- Dải chỉ cho Claude. Codex hiện phần đọc từ cache của lần gọi gần nhất trong bảng Context.
- Chỉ báo khi tài khoản lúc đo khác tài khoản bây giờ (`AccountTimes`): đăng nhập lại, hoặc đổi đi rồi đổi về thì không báo.
- Lần đổi tài khoản nhớ trong bộ nhớ của lõi; mở lại app thì quên (chấp nhận: cache cùng lắm sống 1 giờ).

Ra khỏi phạm vi đợt này:
- Bật/tắt MCP: chưa đo, Claude Code có thể nạp công cụ MCP sau nên không chắc mất cache.
- agy: đo cùng T-301.
- Đổi sang AI khác: AI mới nhận chat dạng chữ, là chi phí khác, chưa đo.

## Câu hỏi mở

- [x] User chọn a (2026-12-31): dải nhắc trên ô nhập.

## Kế hoạch

`manager.ts`, `App.tsx`, `i18n.ts` đã quá 2.000 dòng: mỗi file thêm tối đa 10 dòng, phần chính viết ở file mới.

1. [x] Thử Summarize trên 3 chat cũ dài, hỏi lại 5 chi tiết mỗi chat. Đúng từ 12/15 thì dải "hết hạn" có nút Summarize; dưới mức đó thì chỉ nhắc, không có nút. Ghi kết quả vào Nhật ký.
2. [x] Adapter báo cache: sự kiện `cache {read, input, ttlMs?}` ở `backends/types.ts`; `backends/claude/index.ts` (nhánh `assistant`, bỏ agent con); `backends/codex/index.ts` (`tokenUsage.last`). Kiểm: `claude.test.ts`, `codex.test.ts`.
3. [x] Lõi giữ và lưu: file mới `sessions/cacheMeter.ts`, bản ghi `cache {cli, at, ttl_ms, read, input, pick}` trong `chat.jsonl` lúc hết lượt; `link` hoặc `compact` thì bỏ. Đổi tài khoản thì đánh dấu mất. Trả về trong `session.context` và `session.history` (kể cả chat chưa mở). Kiểu ở `packages/protocol`. Kiểm: `cacheMeter.test.ts`, `context.test.ts`.
4. [x] Hàm thuần `renderer/cacheNotice.ts`: (cache, lựa chọn model, giờ) → lý do, số token, giờ hết hạn. Dùng chung cho Studio và điện thoại. Kiểm: `cacheNotice.test.ts` (từng lý do, dưới ngưỡng, thứ tự, thời hạn chưa biết).
5. [x] Studio: `components/CacheNotice.tsx` trên ô nhập; dòng cache trong `ContextPanel.tsx`; hẹn giờ một lần tới lúc hết hạn; ẩn khi đang chạy lượt. Kiểm: test component, e2e `context.spec.ts`, ảnh chụp sáng và tối.
6. [x] Điện thoại: một dòng trên ô nhập ở `remote/Chat.tsx`, chữ ở `remote/text.ts`, không có nút (máy chưa cho điện thoại gọi Summarize). Kiểm: test `src/remote`.
7. [x] Docs: `docs/frontend/composer.md`, `docs/frontend/phone.md`, `docs/codemap.md`.

## Tiêu chí xong

- [x] Claude: đúng số token, đúng thời hạn, không tính agent con; Codex: đúng phần đọc từ cache — kiểm: `claude.test.ts`, `codex.test.ts` → đạt (246 test lõi của 9 file liên quan)
- [x] Số còn đúng sau khi mở lại app, bỏ khi nén hay tóm tắt, báo mất khi đổi tài khoản — kiểm: `cacheMeter.test.ts`, `context.test.ts` → đạt (tóm tắt: qua bản ghi `link` rỗng)
- [x] Dải hiện đúng ba lý do kèm số token, không hiện dưới ngưỡng, mất khi chọn lại model cũ — kiểm: `cacheNotice.test.ts`, `CacheBar.test.tsx`, e2e `context.spec.ts` → đạt; e2e `core-sync.spec.ts` đi qua ca hết hạn và nút Summarize sau khi mở lại app; ca đổi tài khoản chỉ có test đơn vị
- [x] Điện thoại hiện lời nhắc — kiểm: `vitest run src/remote`, e2e `phone.spec.ts` (T-387) → đạt
- [x] Typecheck lõi và Studio, `check:docs`, `check:rules`, `check:long-files` xanh
- [ ] Toàn bộ test lõi, Studio, e2e (CI)
- [ ] Đổi model trong một chat dài thật, thấy dải và số token hợp lý (user)

## Phát sinh

- Đo xem bật/tắt máy chủ MCP và đổi sang AI khác có làm AI đọc lại cả chat không, rồi mở rộng dải nhắc.
- Claude không báo model mặc định là gì, nên chuyển sang Default luôn bị coi là đổi model, kể cả khi trùng model.

## Nhật ký

### 2026-12-31 · plan · Opus
- Quyết định: MCP, agy, đổi AI ra khỏi đợt này vì chưa có số đo.
- Phát hiện: điện thoại không đổi được model và không gọi được `session.summarize`, nên chỉ cần lời nhắc.
- Bước kế: cổng duyệt.

### 2026-12-31 · build, verify · Opus
- Thử Summarize: trong 5ilence chưa có chat dài nào (dài nhất 34K token), nên thử trên 3 chat Claude cũ của repo này (ngữ cảnh 503–564K). Nhớ đúng 5/5, 5/5, 4/5 = 14/15 → giữ nút Summarize. Câu hỏi và bản chấm do Opus làm.
- Phát hiện: `phoneHistory` chỉ cho qua các mục có tên; e2e điện thoại bắt được việc thiếu `cache`.
- Nút Summarize tóm tắt các tin trước tin cuối (`upto`), để không ghi đè chữ đang soạn; chat một tin thì không có nút.
- AI soát PR nêu 5 lỗi, đều có thật, đã sửa: hook giờ tự vẽ lại mãi khi không còn cache; Summarize báo lỗi ở chat chưa mở lại (`inCore` trong `App.tsx`); phiên AI mới vẫn lấy số cũ; đăng nhập lại cùng tài khoản bị coi là đổi; lần gọi model giữa hai lượt không được ghi.
- E2e tìm thêm: tắt app ngay sau câu trả lời thì số cache mất, nên lõi ghi nó trước bước chụp git.
- Sửa sau merge (2 lỗi nhỏ AI soát nêu, user bảo sửa 2026-12-31): đổi tài khoản rồi đổi về vẫn bị nhắc; lưu trữ hay dừng lúc chat đang mở lại để tóm tắt mà tóm tắt vẫn chạy.
