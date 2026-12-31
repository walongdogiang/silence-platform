---
id: T-417
title: Nhắc xác minh tài khoản khi Antigravity bắt xác minh
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model:
effort: high
depends: []
branch: feat/T-417-agy-verify-mark
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 👤 **Yêu cầu:** "bạn phải phải cảnh báo hoặc nhắc tôi xác nhận tài khoản agy đó nếu agy bắt xác nhận tài khoản đó, để được sử dụng agy"
- 🤖 **Trả lời:** 5ilence chưa nhận ra lỗi này; nếu agy chỉ trả lời "Verification required" thì chat coi là câu trả lời bình thường (đọc code, chưa thấy lúc chạy thật).
- 🤖 **Đề xuất:** thẻ báo kèm nút Xác minh và Try again, dấu "Cần xác minh" ở chỗ chọn AI, thông báo về điện thoại.
- 👤 **Chọn:** ghi vào danh sách, làm trước T-415; chưa viết code · 2026-12-31
- Nguồn: phiên `7867a346` · 2026-12-31

## Mục tiêu

Google bắt xác minh tài khoản thì user biết ngay là tài khoản nào, cần làm gì, và chạy tiếp được sau khi xác minh, thay vì tưởng agy đã trả lời xong. Mức Rủi ro: đụng bước kiểm `strict` của agy và trạng thái tài khoản.

## Phạm vi

**Làm:**
- Nhận ra agy đòi xác minh, cả trong lượt, lúc mở phiên và trong bước kiểm `strict`; lượt đó kết thúc bằng lỗi mã `verify_required`.
- Bước kiểm `strict` gặp đòi xác minh thì lần mở đó hỏng, **không khoá agy** và không ghi là đã qua.
- Thẻ lỗi ở Studio: lý do, email, nút **Verify**, nút gửi lại sẵn có. Điện thoại: lý do, "làm trên máy tính", nút **Try again**.
- Dấu "Needs verification" ở Settings → Accounts và danh sách AI; lõi có hàm để T-415 bỏ AI đó khỏi đề xuất.
- Thông báo đẩy tới điện thoại.

**Không làm:**
- Tự mở, tự bấm trang xác minh; đưa link xác minh vào nhật ký, thẻ hay tin nhắn của 5ilence.
- Nút Verify cho tài khoản lưu trong Settings (chỉ có hướng dẫn, xem Thiết kế).
- Biết sớm bằng `agy usage --json`; việc vắng mặt trong sandbox (chỉ dừng với lời của Google).

## Đọc trước

- `packages/core/src/backends/agy/failure.ts` → `KINDS`, `splitFailure`, `shownLength`; `agy/index.ts` → `checkStrict`, `open`, `signedOut`, `promptFailed`, `settle`, `gaveUp`; `agy/retryLog.ts` → `RetryWatch`.
- `sessions/manager.ts` → `NAMED_ERRORS`, `startError`, hai chỗ `auth_required` → `reopen`; `sideRuns.ts`, `oneCall.ts` → `login`.
- `terminal/runs.ts` → `Runs.start`; `push/webPush.ts` → `Notice`; `apps/studio/src/remote/public/sw.js`.
- T-347 (hết hạn mức nằm trong câu trả lời; cùng cách làm), T-253 (thẻ lỗi có lời riêng), T-394 (chạy lệnh từ thẻ), T-326 (cấu hình repo của agy).
- Giới hạn +10 dòng: `manager.ts`, `App.tsx`, `i18n.ts`.

## Bối cảnh

Thấy trên máy user, 2026-12-31:

- Nhật ký `cli-*.log` của agy lúc bị đòi: "Account ineligible: Account verification is required for your personal Antigravity plan. Verify your account to continue." Cùng lúc API trả 403 `SUBSCRIPTION_REQUIRED`, "You do not have a valid license of this product…".
- Chuỗi có trong `agy.exe` 1.6.7: "Verification required. Please complete verification in your browser to continue.", "Please verify your account in your browser to continue:" (sau đó là link), `VALIDATION_REQUIRED`, `validation_url`.
- "Eligibility check failed" đứng một mình **không** phải đòi xác minh: agy cũng dùng nó khi dịch vụ lỗi tạm (changelog trong `agy.exe`).
- `--gemini-dir` chỉ dùng được với `agy acp`; `agy --gemini-dir …` báo "flags provided but not defined".
- `strict-check.json` của Studio còn ghi 1.6.0, agy đang là 1.6.7: lần chat kế với agy sẽ chạy lại bước kiểm `strict`. Nếu tài khoản đang bị đòi xác minh, câu trả lời không có `⚠` nên `checkStrict` kết luận "không hỏi quyền" và khoá agy tới khi lõi khởi động lại (đọc code; bước 1 tái hiện bằng test).

## Thiết kế

**Nhận ra**

- **Bằng câu chữ:** tin cuối của lượt chỉ là lời báo của agy: dưới ~600 ký tự, bắt đầu (sau `⚠` nếu có) bằng một câu ở Bối cảnh, phần còn lại chỉ là câu của lời báo và link. Lượt đã chạy công cụ vẫn nhận. Cũng nhận trong `⚠ agent executor error:` và lỗi của `session/new`, `session/load`, `session/prompt`. `shownLength` giữ chữ lại khi câu đang tới còn có thể là lời báo này.
- **Bằng nhật ký:** lượt hoặc lần mở hỏng vì lý do không rõ, hay vì 403 "valid license", thì đọc `acp-server-*-<pid>.log` của đúng tiến trình đó, từ lúc nó mở. Dòng kết quả đăng nhập **mới nhất** là "Account ineligible: … verification is required" thì là `verify_required`; tiến trình mở trước lần xác minh gần nhất thì không dùng. File này có các dòng `server_oauth.go` (55/56 file trên máy user), nhưng chưa thấy đúng dòng "Account ineligible" trong nó.
- **Bước kiểm `strict`:** agy không gọi công cụ nào và câu trả lời không có nội dung `README.md` thử thì **chưa kết luận được**: lần mở đó hỏng, không khoá, không ghi đã qua, lần sau kiểm lại. Không dựa vào câu chữ. Câu trả lời có nội dung file, hay một công cụ chạy mà không hỏi, thì vẫn khoá như cũ.
- **Link:** bỏ mọi URL khỏi `message` trước khi phát hay ném lỗi, kể cả lỗi mở phiên của việc vắng mặt (`jobs/agy.ts`).

**Tài khoản và dấu**

- Lỗi mang định danh tài khoản không bí mật (email, hoặc id của tài khoản lưu) lấy lúc mở phiên. Thẻ hiện email này, không hỏi lại sau.
- Dấu theo AI **và** tài khoản, trong bộ nhớ. Đặt dấu thì `outdate("agy")` để mọi chat mở lại tiến trình agy. Xoá khi: lượt của tiến trình mở **sau** lúc đặt dấu chạy xong; đổi tài khoản; email của terminal (`sharedWho`) khác lúc đặt; terminal Verify đóng (lượt kế hỏng thì đặt lại). AI vẫn chọn được. Lõi khởi động lại thì mất dấu.
- `reopenStale` coi `verify_required` như `auth_required`: ném lỗi, không mở phiên mới, để chat không mất hội thoại agy.
- AI phụ: thêm lý do `verify` vào `Unready` với lời riêng; hết dấu thì thôi giữ 5 phút.

**Nút Verify** (tài khoản của terminal)

- RPC `accounts.verify { cli, account, session_id, run_id }`, chỉ máy này gọi được; từ chối khi tài khoản đang dùng khác tài khoản trên thẻ, hay là tài khoản đã lưu. Bấm hai lần thì trả về lần đang chạy; quá 4 lệnh cùng chạy thì báo `too_many`.
- Lõi tự chọn lệnh cố định `agy`, chạy trong terminal của chat: PowerShell `-NoProfile`, bỏ biến `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`, thư mục tạm trống mới, xoá khi xong. Không mở ở repo vì agy sẽ chạy hook của repo (T-326). Có dòng audit. Không có nút "Ask the AI to fix it" cho lần chạy này, vì màn hình có link.
- **Tài khoản lưu trong Settings:** không có nút; thẻ ghi chạy `agy` trong terminal, đăng nhập đúng email đó, theo link. **Đã bỏ:** chép token đã lưu ra thư mục tạm để mở agy bằng tài khoản đó.

**Điện thoại**

- **Try again** gửi lại chữ của tin cuối. Không có nút khi tin có ảnh hoặc có chữ bị che (`[REDACTED]`), vì điện thoại không giữ bản gốc.
- Thông báo loại mới `acct`, sau 60 giây nếu dấu còn và chưa ai bấm Verify, mỗi lần đặt dấu một lần, không kèm email. Bấm vào mở danh sách chat, không phải trang việc vắng mặt; không tính là `JobNotice`.

## Câu hỏi mở

- [x] Câu agy trả qua ACP: chưa thử được. Nhận các câu có trong `agy.exe` và nhật ký; phần chưa kiểm thật ghi vào `agy-acp.md`.
- [x] `agy usage --json` lúc chưa xác minh: chưa rõ, không dùng.
- [x] Nút Xác minh trên điện thoại: không có; thẻ nói làm trên máy tính.

## Kế hoạch

Hai PR, vì cả việc quá 600 dòng: PR 1 = bước 1–3 (hết khoá nhầm, chat báo đúng), PR 2 = bước 4–7, đóng việc.

1. [x] Test đỏ: `checkStrict` gặp lời đòi xác minh, gặp câu lạ, gặp câu trống thì agy không bị khoá; agy trả nội dung file mà không hỏi thì vẫn khoá; lượt chỉ có lời đòi thì kết thúc `error` · `agy.test.ts`, `failure.test.ts`.
2. [x] Nhận ra: `failure.ts`, `retryLog.ts`, `agy/index.ts`, `jobs/agy.ts`; mã `verify_required` và `VerifyNeeded` ở `backends/types.ts` · thêm ca câu trả lời thường nhắc "verification required", "Eligibility check failed" tạm thời, 403 không có dòng nhật ký, dòng nhật ký cũ, link sau khi đã chạy công cụ.
3. [x] Lõi và thẻ: `manager.ts` (`NAMED_ERRORS`, `startError`, `reopen`, `reopenStale`), `sideRuns.ts`, `oneCall.ts`, protocol; `errorCopy.ts`, chữ điện thoại; docs `agy-acp.md`, `protocol.md`, `chat.md` · test resume giữ hội thoại.
4. [x] Dấu: file mới `accounts/verify.ts`; `accounts.list`, `ai.list` có `needsVerify`, phát `ai.changed` · test hai chat, kết quả tới trễ, đổi tài khoản, terminal đổi người.
5. [x] `accounts.verify` ở `core.ts`, `runs.ts` · test từ chối điện thoại, sai tài khoản, tài khoản đã lưu; bấm hai lần; lệnh, thư mục, biến môi trường, audit.
6. [x] Studio: `ErrorCard.tsx` (Verify), `runs.ts`, `AccountsSection.tsx`, chỗ chọn AI · `vitest related`, e2e agy giả, ảnh chụp các trạng thái.
7. [x] Điện thoại: Try again, `acct` ở `webPush.ts`, `push.ts`, `sw.js`; docs `phone.md`, codemap.

## Tiêu chí xong

- [x] Bước kiểm `strict`: lời đòi xác minh hay câu lạ thì không khoá và không ghi đã qua (đỏ trước, xanh sau); đọc file không hỏi thì vẫn khoá — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/agy` → xanh (6 test mới đỏ trước khi sửa)
- [x] Lượt bị đòi xác minh kết thúc bằng `verify_required`, không có link trong sự kiện hay hồ sơ việc vắng mặt; câu trả lời thường không bị nhận nhầm; chat giữ hội thoại agy — kiểm: lệnh trên, cùng `src/sessions/errorCards.test.ts`, `src/jobs/agy.test.ts` → xanh
- [x] Dấu đúng theo tài khoản, cả khi hai chat cùng chạy; hết sau khi xác minh hay đổi tài khoản; T-415 đọc được từ `ai.list` — kiểm: `pnpm --filter @silence/core exec vitest run src/accounts/verify.test.ts` → xanh
- [x] `accounts.verify` chỉ chạy `agy` trong thư mục trống, từ chối điện thoại, sai tài khoản và tài khoản đã lưu — kiểm: cùng file test → xanh (12 test)
- [x] Studio: thẻ có email, Verify, gửi lại; Settings và danh sách AI ghi "Needs verification" — kiểm: `vitest related` cho file đã sửa, một e2e với agy giả → 648 pass; `verify-account.spec.ts` 6/6 lần xanh
- [x] Điện thoại: thẻ, Try again (ẩn khi có ảnh hoặc chữ bị che), thông báo `acct` — kiểm: `pnpm --filter @silence/studio exec vitest run src/remote` và test `push` → xanh, cùng e2e trên
- [x] typecheck lõi và Studio, `check:docs`, `check:long-files` xanh → cả bốn xanh
- [ ] Toàn bộ test lõi, Studio, e2e (CI)
- [ ] (user) Lần sau Google đòi xác minh: thẻ hiện, bấm Verify thấy link, xong thì hiện "Verified", gửi lại chạy được

## Nhật ký

### 2026-12-31 · plan · Opus
- Quyết định: không mở agy bằng tài khoản đã lưu (xem Thiết kế); điện thoại chỉ báo, không xác minh.
- Phát hiện: `checkStrict` có thể khoá nhầm agy khi bị đòi xác minh; lần chat agy kế tiếp sẽ chạy bước kiểm đó.
- AI riêng rà kế hoạch: 13 điểm (2 nặng, 8 vừa, 3 nhỏ), đều có căn cứ, đã sửa vào Thiết kế. Hai điểm nặng: `strict` vẫn khoá khi agy nói câu khác; đọc nhật ký có thể trúng dòng cũ.
- User duyệt ở cổng, gồm tự merge hai PR.
- Xong bước 1–3 (PR 1). Lỗi khoá nhầm có thật: test ra "agy does not apply toolPermission strict".
- Khác kế hoạch: email lấy từ nhật ký của đúng tiến trình agy (hoặc file tài khoản lưu), không hỏi `agy login --status`; lượt trống trơn cũng xem nhật ký.
- AI soát PR 1: nhận nhầm câu trả lời ngắn chỉ có dòng đầu giống lời đòi → nay cả câu trả lời phải là lời đòi; bấm Stop lúc agy đang đòi làm lộ link → bỏ link ở `flushMessage`.
- AI soát vòng 2: vẫn nhận nhầm lỗi API khác. **User chọn 2026-12-31:** chỉ nhận đúng câu đã biết nguyên văn (hoặc mã `VALIDATION_REQUIRED` của dịch vụ agy), thà sót còn hơn báo nhầm. Bỏ link ở một chỗ (`safeAnswer`, `safeError`), cả lịch sử và nhật ký nạp lại MCP.
- Bước kế: bước 4, nhánh mới từ `main` sau khi PR 1 merge.

### 2026-12-31 · bước 4–7 · Opus
- Quyết định: dấu gắn ở `gatedBackend`, nơi mọi tiến trình agy đi qua (chat, AI phụ, danh sách model), nên không thêm dòng nào vào `manager.ts`.
- Quyết định: email của terminal chỉ được so khi câu trả lời mới hơn dấu (quá 15 giây), vì `sharedWho` nhớ câu cũ.
- Phát hiện: mở tab Terminal từ một việc không phải cú bấm thì focus tới trước khi khung được vẽ, phím gõ không tới `agy` → `flushSync` ở `App.tsx`.
- Chưa kiểm thật: agy thật lúc bị đòi (tiêu chí `(user)`).

### 2026-12-31 22:30 · thiết kế lại sau 2 vòng soát (PR #693) · Opus
- **User chọn:** bỏ phần đoán lúc gỡ dấu. 5ilence tự kiểm agy; chạy được mới hiện xanh. Được gửi một câu rất ngắn tới agy mỗi lần kiểm (tốn chút hạn mức). Làm trong PR #693, tự merge khi soát và CI đạt.
- Luồng: vàng "Needs verification" + **Verify** (mở `agy` trong terminal) → "Checking…" khi terminal đó đóng hoặc user bấm **Check** → xanh "Verified" rồi Retry; chưa được thì vẫn vàng, kèm lý do.
- Kiểm = mở phiên agy (khoảng 1 giây, không tốn hạn mức), mở được thì gửi một câu ngắn trong thư mục tạm trống; có câu trả lời mới tính là được.
- Dấu: đặt hoặc thay theo lần đòi mới nhất, kể cả email khác. Gỡ khi kiểm đạt, khi một lượt của tiến trình mới hơn chạy xong, khi đổi tài khoản trong Settings. Bỏ: so email terminal (`look`), gỡ khi terminal đóng (`opened` trả hàm gỡ).
- Vòng soát 3 (đều có thật): (nặng) `mark()` bỏ qua lần đòi của email khác nên `look()` gỡ nhầm; (nhỏ) điện thoại: tin từng xếp hàng rồi bị từ chối có cả Send và Try again → ẩn Try again khi tin đó đang bị giữ; (nhỏ) lượt chạy xong gỡ dấu thì `outdate` mở lại agy vừa chạy tốt, dừng lệnh nền → chỉ `outdate` khi đặt dấu và khi kiểm đạt.
- Thấy thật (agy 1.6.7): đăng nhập tài khoản cần xác minh thì agy dừng ở "Select plan", đúng câu đã nhận ra, có link hết hạn sau vài phút, và mục `2. Retry` phải chọn **trong agy** sau khi xác minh. Lúc đó tiến trình khác chỉ thấy chưa đăng nhập: `agy login --status` → "not signed in", `agy acp` `session/new` → `-32000 Authentication required`, nhật ký "You are not logged into Antigravity" → chat hiện thẻ `auth_required`.
- Vì vậy: thẻ `auth_required` của agy (tài khoản của terminal) cũng có nút mở `agy` và Check; lời hướng dẫn nói chọn Retry trong agy trước.
- Không đổi: tài khoản lưu trong Settings chỉ có hướng dẫn; điện thoại chỉ báo.
- Chưa kiểm: ca kiểm đạt với agy thật (chờ user xác minh xong).
- Đã làm theo đúng các dòng trên. Thêm: tiến trình khởi động sau cùng là bên biết đăng nhập mới nhất, nên lần đòi của tiến trình cũ hơn không đổi dấu.

### 2026-12-31 · vòng soát 5 của PR #693 · Opus
- Bản `c6e7587f` còn 1 lỗi nặng, 1 nhỏ, đều có thật, cùng gốc: lần kiểm đạt gỡ dấu bằng một đường riêng (`marks.clear` ở `core.ts`), không xét dấu đó của tiến trình nào.
- **User chọn:** một luật cho mọi nguồn, theo thứ tự khởi động tiến trình. Lần đòi thay dấu của tiến trình cũ hơn; lượt xong (kể cả lần kiểm) chỉ gỡ dấu của tiến trình khởi động trước nó. Bỏ `Mark.n`, bỏ `clear` khi lượt xong hay kiểm đạt (chỉ còn khi đổi tài khoản). `outdate` khi lần kiểm thật sự gỡ được dấu.
- Đổi lại: tiến trình cũ báo trễ sau khi đã đạt có thể đặt dấu nhầm, tới khi lượt kế chạy xong.

## Phát sinh

- Điện thoại chỉ thấy lỗi của lượt nó đang theo dõi: bấm thông báo rồi mở chat đã hỏng từ trước thì không thấy lý do. Có sẵn từ trước, đúng với mọi loại lỗi (`chatState.ts` → `errors`; `session.history` không có lỗi).
