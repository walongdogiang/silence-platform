---
id: T-421
title: Xác minh tài khoản Antigravity ngay lúc đăng nhập trong Settings
type: feature
status: done
phase: verify
area: [core, studio]
size: M
model:
effort: high
depends: []
branch: feat/T-421-agy-verify-sign-in
created: 2027-01-01
updated: 2027-01-01
---

## Ý bạn

- 👤 **Hỏi:** "chứ lúc đăng nhập thì không hiện được hả, mà phải chat mới hiện"
- 👤 **Muốn:** dùng 5ilence phải tiện hơn làm trong agy: "giúp người dùng cắt bớt bước" (kèm 7 ảnh các bước trong agy).
- 🤖 **Đề xuất:** làm trong Settings → Accounts: Add account → chọn tài khoản → Verify → Continue → Ready; không cần terminal. Có hình 5 màn hình.
- 👤 **Chọn:** "compact trước rồi làm" = duyệt thiết kế, viết code, tự merge khi CI và AI soát đạt · 2027-01-01
- Nguồn: phiên `e3a6a79e`, tiếp T-417 · 2027-01-01

## Mục tiêu

Google đòi xác minh thì user thấy và làm xong ngay trong Settings, chỉ còn các bước Google bắt buộc. Hiện nay Add account với tài khoản đó báo "did not finish, so nothing was saved". Mức Rủi ro: đụng đăng nhập và link thuộc về tài khoản.

## Phạm vi

**Làm:** luồng Add account của agy; nút Verify cho tài khoản thêm trong Settings trên thẻ lỗi của chat, chạy đúng luồng đó.
**Không làm:** bỏ đăng nhập của máy cho mọi AI (user muốn, việc lớn hơn, làm riêng; phần Codex đã có ở T-418); xác minh từ điện thoại; tự bấm hay tự điền trang của Google.

## Đọc trước

- `packages/core/src/accounts/login.ts` (`runLogin`, `lastWords`), `accounts.ts` (`add`, `addCancel`, `LoginEvent`), `slots.ts` (`AgySlot.adopt`), `accounts/verify.ts` (`VerifyMarks`, `checkAnswers`, `oneCheck`), `backends/agy/verify.ts` (`demands`, `noLinks`), `core.ts` (`accounts.verify_check`).
- Studio `settings/AccountsSection.tsx`, `components/ErrorCard.tsx`, `errorCopy.ts` (`ofTerminal`), `runs.ts`, `i18nVerify.ts`; test `aiNames.test.ts` cấm viết cứng tên AI.
- T-417 (`archive/`): dấu "Needs verification", và vì sao link chưa từng được giữ. `docs/security/accounts.md`.

## Bối cảnh

Thử thật trên agy 1.6.7, thư mục tạm, `hieuvule1113` đang bị đòi (2027-01-01):

- `agy login` (đúng lệnh Add account đang chạy) tự mở trình duyệt, không phải dán mã. Chọn tài khoản xong thì thoát mã **1** và in: `Error: Account verification is required for your personal Antigravity plan. Verify your account to continue.Alternatively, select another available plan, or try signing in with a different personal Google account. (https://accounts.google.com/v3/signin/continue?…`
- Không lưu gì: không có file token, `agy login --status` → "not signed in". Nên xác minh xong phải đăng nhập lại từ đầu.
- Link hết hạn sau vài phút (chữ trên màn hình agy). Lời báo không có email.

## Thiết kế

**Đã chốt (user duyệt):**

1. **Add account** → trình duyệt mở, user chọn tài khoản (như cũ).
2. Bị đòi: hàng đăng nhập hiện nhãn vàng "Needs verification", "Google wants to verify this account before you can use it. The page opens in your browser.", nút chính **Verify**, nút Cancel.
3. Bấm Verify → mở trang; chuyển sang "Finished verifying? Sign in once more and choose the same account." với **Open page again** và **Continue** (nút chính).
4. **Continue** → chạy lại đăng nhập. Còn bị đòi → về bước 2 với link mới.
5. Đăng nhập được → 5ilence hỏi thử agy một câu ngắn **bằng tài khoản đó** → nhãn xanh **Ready**. Không bị đòi thì đi thẳng từ 1 sang 5. agy không trả lời được thì vẫn lưu tài khoản, nói lý do.

**Link:** đổi so với T-417, user đã duyệt. Lõi giữ trong bộ nhớ tới khi đăng nhập lại, huỷ hay hết giờ; chỉ mở khi user bấm. Không vào log, audit, sự kiện `detail`, điện thoại, AI. Chỉ mở `https://accounts.google.com/`; khác thì không có nút.

**Thẻ lỗi trong chat:** tài khoản thêm trong Settings (`account.saved`) có nút Verify, dẫn vào cùng luồng; xong thì Retry. Chọn tài khoản Google khác với tài khoản trên thẻ thì nói rõ, không tính là đã xác minh.

**Đã tự quyết:** Studio main mở trang (lõi đưa link cho main, renderer không thấy). Hỏi thử bằng bản chép đăng nhập trong thư mục tạm `accounts/tmp-<id>`, không qua cổng và không đụng dấu "Needs verification" của tài khoản đang dùng. Link quá 10 phút thì bỏ, bước vẫn mở, còn Continue. Chọn nhầm tài khoản (đi từ thẻ chat) thì không lưu gì.

**Đổi sau khi soát (user chọn 2027-01-01: "Làm ở Settings"):** Verify trên thẻ chat mở Settings → Accounts và làm các bước ở đó. Đã bỏ cách hiện các bước ngay trên thẻ: thẻ giữ bản sao trạng thái đăng nhập riêng nên hai vòng AI soát liên tiếp ra lỗi nặng (huỷ nhầm lần đăng nhập ở Settings, trạng thái dính sang chat khác, kẹt ở "Checking").

## Kế hoạch

1. [x] Test đỏ: `runLogin` gặp đúng lời trên (cả khi bị cắt khúc) → kết quả `verify`, link không nằm trong `detail` · `accounts/login.ts`, dùng `demands` của agy qua slot, không viết tên AI vào `login.ts`.
2. [x] Lõi: `LoginEvent` thêm trạng thái cần xác minh, RPC mở link và làm tiếp, giữ và xoá link, hỏi thử sau khi thêm; protocol, `coreRoute.ts`, `jsonrpc.test.ts` · test huỷ giữa chừng, hết giờ, bấm hai lần, link lạ, từ chối điện thoại.
3. [x] Studio: `AccountsSection.tsx` theo 5 màn hình; giữ trạng thái khi đóng rồi mở lại Settings.
4. [x] Thẻ lỗi: Verify cho tài khoản đã lưu; chọn nhầm tài khoản.
5. [x] agy giả cho e2e, ảnh chụp từng bước (tối và sáng); docs `security/accounts.md`, `agy-acp.md`, `protocol.md`, `layout.md`, `chat.md`, codemap. Xem `highRiskPaths` trong `.claude/git-policy.json` trước khi sửa docs bảo mật.

## Tiêu chí xong

- [x] Bị đòi xác minh lúc Add account thì có Verify, làm tiếp được tới Ready; không bị đòi thì như cũ — kiểm: `vitest run src/accounts` → 99 pass (kèm `jsonrpc`, `names`)
- [x] Huỷ, hết giờ, chọn nhầm tài khoản, bấm hai lần đều có kết quả rõ, không kẹt — kiểm: `signIn.test.ts` → 7 pass
- [x] Link không có trong log, audit, sự kiện lỗi, không tới được điện thoại — kiểm: test dò chuỗi link trong sự kiện, danh sách, log, mọi file dữ liệu, điện thoại → pass; e2e dò cả trang → pass
- [x] Settings và thẻ chat đúng 5 màn hình — kiểm: e2e mới với agy giả, ảnh chụp → `verify-sign-in.spec.ts` pass, đã xem 16 ảnh tối và sáng
- [x] typecheck, `check:docs`, `check:long-files`, `aiNames` xanh → đạt cả
- [ ] Toàn bộ test lõi, Studio, e2e (CI)
- [ ] (user) Thử thật với `hieuvule1113`: Add account → Verify → Continue → Ready

## Nhật ký

### 2027-01-01 · thiết kế · Opus
- User duyệt, chọn nén phiên trước khi code. Chưa có dòng code nào.
- Chưa kiểm thật: Continue sau khi xác minh xong (user được dặn tạm chưa xác minh `hieuvule1113`).
- Bước kế: bước 1 của Kế hoạch. Trong worktree chạy `pnpm install` và `pnpm build:core` trước.

### 2027-01-01 · bước 1–5 · Opus
- Phát hiện: `agy login` có thể in lời đòi sau khi thoát, nên `runLogin` chờ hết ống in, tối đa 0,3 giây, khi lệnh hỏng.
- Phát hiện: test "once per chat" của T-417 đỏ thất thường vì giả định thứ tự của hai lệnh gọi cùng lúc; đã sửa test.
- Chưa kiểm thật: Continue, hỏi thử và Ready với agy thật (tiêu chí `(user)`).
