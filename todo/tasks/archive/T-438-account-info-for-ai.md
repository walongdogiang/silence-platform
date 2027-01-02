---
id: T-438
title: AI trả lời được mọi thông tin tài khoản AI: email, gói, hạn mức
type: feature
status: done
phase: verify
area: [core]
size: M
model:
model-build:
effort:
effort-build:
depends: [T-418.3]
branch: feat/T-438-account-info
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Hỏi:** Claude desktop trả lời được email, gói, hạn mức của tài khoản đang chạy; "làm sao để 5ilence cũa trả lời được như vậy"
- 🤖 **Đề xuất:** 5ilence giữ thông tin, AI hỏi qua công cụ `current_account` (PR 726); AI không tự đọc `~/.claude.json`, không tạo thêm file ở `~/.5ilence`. AI khác thì che email.
- 👤 **Bác** phần che email: "tôi muốn AI khác được toàn quyền xem mọi thông tin, trừ những thông tin nhạy cảm bảo mật thì chỉ AI của chính nó được xem"
- 👤 **Chọn:** "Xem được, không che email"
- 👤 **Yêu cầu:** hạn mức phải chia theo tài khoản, không theo AI (T-418.3).
- Nguồn: phiên `9f008761` · 2027-01-02

## Mục tiêu

Ở chat dùng AI nào, user hỏi về tài khoản của bất kỳ AI nào trong 5ilence cũng có câu trả lời đúng, vd "tài khoản nào còn nhiều hạn mức nhất?".

## Phạm vi

**Làm:** mở rộng `current_account`.
- **Mọi AI xem được, không hiện thẻ hỏi:** danh sách tài khoản của mọi AI; mỗi tài khoản có tên user đặt, email, gói, hạn mức đã dùng, giờ đặt lại, và chat này đang dùng tài khoản nào. Có ngày tạo, tên tổ chức thì cũng trả.
- **Chỉ AI của chính tài khoản đó xem được:** mã tài khoản, mã tổ chức.
- **Không AI nào nhận:** token, mật khẩu, khoá đăng nhập.
- Hạn mức kèm lúc đo; số cũ hay không có thì nói rõ, không đoán.

**Không làm:** AI tự đọc file tài khoản; AI đổi tài khoản; màn hình mới.

## Đọc trước

- `packages/core/src/accounts/accountTool.ts`, `accounts/accounts.ts` → `runsAs`, `list`; hạn mức theo tài khoản: [T-418.3](../T-418-account-per-chat/T-418.3-limits-per-account.md).
- `docs/security/permissions.md` → `current_account`: đang ghi "không kể tài khoản khác", phải sửa (đường dẫn rủi ro cao, cần user duyệt lúc merge).
- [T-437](../T-437-own-logins/README.md) cũng đổi chỗ đăng nhập: xem việc nào làm trước.

## Đo trên máy thật (2027-01-02, không tốn token)

- **Claude:** `.claude.json` → `oauthAccount` có email, `organizationType` (`claude_pro`), `organizationRateLimitTier`, `organizationName`, `accountCreatedAt`, `subscriptionCreatedAt`. SDK `usage_EXPERIMENTAL…({skipBehaviors:true})` trả hạn mức 5 giờ và tuần sau ~2 giây với tài khoản terminal; với tài khoản đã thêm thì `rate_limits: null` cả 4 lần dù đăng nhập còn hạn. Chưa rõ vì sao.
- **Codex:** `app-server` → `account/rateLimits/read` có `planType` (`free`), `primary` / `secondary` (% và giờ đặt lại). `id_token` cũng có `chatgpt_plan_type`.
- **agy 1.6.7:** `agy usage --json` với tài khoản đã thêm trả % theo nhóm model và giờ đặt lại. **Không có gói** ở đó, ở `agy login --status` hay ở file đăng nhập (`tier_display_name` không có).

## Thiết kế

**Đã chốt (user duyệt 2027-01-02):** giữ tên `current_account`, không tham số, `INTERNAL`. Câu trả lời: chat này chạy bằng tài khoản nào, rồi mọi tài khoản của mọi AI. **Chỉ dùng số lõi đã có, không mở thêm tiến trình Claude hay Codex.**

- **Hồ sơ** (`accounts/profile.ts`): gói, tên tổ chức, ngày tạo. Claude: chỉ đọc `oauthAccount` trong `.claude.json` của đúng thư mục (terminal: ở thư mục home, trừ khi có `CLAUDE_CONFIG_DIR`). Codex: claim của `id_token`; ở keyring thì "chưa biết". agy: "agy không cho biết gói". Đọc hỏng thì bỏ trường đó.
- **Từng cửa sổ hạn mức:** sự kiện `quota` thêm `windows?: {name, used, resetsAt?}[]`; `LimitTable` giữ theo tên, mỗi cửa sổ có `at` riêng (báo cáo thiếu một cửa sổ thì cửa sổ kia còn). Mang qua đủ `read`, `report`, `worked`, `stillHolds`. `use` / `out` và mọi luật chờ giữ nguyên. Không đưa vào `ai.limits`.
- **agy đang dùng:** số quá 5 phút thì nhờ `UsageReads` có sẵn hỏi lại, chờ tối đa 5 giây.
- **Terminal:** gọi `lookAtTerminal(cli, true)` trước khi đọc, như `accounts.best`; không chạy CLI khi `askWho` tắt.
- **Nói đúng điều biết:** mỗi số kèm lúc đo; cửa sổ đã qua giờ đặt lại → "đã đặt lại, chưa có số mới"; có dấu đã hết, đã đăng xuất, cần đăng nhập lại; kho khoá → "không đọc được", không nói "không có". "Còn nhiều nhất" so theo cửa sổ chặt nhất của từng tài khoản, chỉ giữa các tài khoản có số, và kể tên tài khoản chưa có số.
- **AI user tự thêm:** "dùng đăng nhập của chính nó, 5ilence không biết".
- **Chữ lạ:** nhãn, tên tổ chức qua `JSON.stringify`, cắt ngắn, bỏ ký tự điều khiển.
- **Không AI nào nhận:** token, mật khẩu, khoá; cả mã tài khoản, mã tổ chức (chat đổi sang AI khác, và `chat.jsonl`, thì AI khác đọc được, nên "chỉ AI của chính nó" không giữ được).

**Đã cân nhắc, bỏ: hỏi trực tiếp Claude và Codex** (AI riêng rà, 2027-01-02). Tài khoản Claude đã thêm trả rỗng 4/4 lần, tức không giúp đúng chỗ thiếu số. Đổi lại: thêm `usage()` cho hai AI này làm chat tự chạy tiếp ở ca nay phải chờ user (`manager.ts` → `usage`); tiến trình còn sống lúc xoá hay đăng nhập lại có thể ghi lại đăng nhập; chờ ở cổng làm đổi tài khoản hỏng; giết CLI lúc nó làm mới token có thể mất đăng nhập (chưa đo).

## Kế hoạch

1. [x] Hồ sơ · `accounts/profile.ts`, `accounts/slots.ts` · `accounts/profile.test.ts`
2. [x] Cửa sổ hạn mức · `backends/types.ts`, `claude/index.ts` → `onRateLimit`, `codex/index.ts` → `onRateLimits`, `sessions/limitTable.ts` · test hai adapter; bảng: báo cáo → lượt xong → khởi động lại
3. [x] Ghép câu trả lời · file mới `accounts/accountInfo.ts`, `accountTool.ts`, `core.ts` · `accounts/accountInfo.test.ts`, `sessions/chatAccounts.test.ts`
4. [x] Docs: `security/permissions.md`, `security/accounts.md`, `security/risk-catalog.md`, `adapters/protocol.md`, `codemap.md`
5. [x] Chạy AI thật · `accountTool.live.test.ts` thêm câu "tài khoản nào còn nhiều hạn mức nhất?"

## Tiêu chí xong

- [x] Chat AI nào cũng nhận đủ tài khoản của mọi AI: tên, email, gói, từng cửa sổ hạn mức, giờ đặt lại, lúc đo, cái đang dùng — kiểm: `vitest run src/sessions/chatAccounts.test.ts` → pass
- [x] Không biết, số cũ, đã qua giờ đặt lại, đã hết, đã đăng xuất, kho khoá: mỗi ca nói đúng như vậy — kiểm: `vitest run src/accounts/accountInfo.test.ts` → pass
- [x] Câu trả lời không có token, khoá, mã tài khoản, mã tổ chức — kiểm: cùng file, dò giá trị mẫu → pass
- [x] Luật chờ và tự chạy tiếp không đổi — kiểm: `vitest run src/sessions/limitTable.test.ts src/sessions/limitChats.test.ts src/sessions/limitWaits.test.ts` → pass, file test cũ không phải sửa ca nào
- [x] Claude, Codex, agy thật gọi công cụ và trả lời đúng với dữ liệu mẫu — kiểm: `SILENCE_LIVE_ACCOUNT=claude,codex,agy vitest run accountTool.live` → 6/6 pass
- [x] Typecheck lõi, `pnpm check:docs` xanh → xanh
- [ ] Toàn bộ test lõi (CI)
- [ ] (user) Hỏi trong Studio: "tài khoản nào còn nhiều hạn mức nhất?"

## Nhật ký

### 2027-01-02 · plan · Opus
- T-437 đang được tách ở chat khác, chưa sửa code; nó sẽ bỏ hàng terminal, việc này chỉ thêm hàm cạnh đó.
- AI riêng rà kế hoạch: 2 nặng, 6 vừa, 6 nhỏ. Bỏ phần hỏi trực tiếp nên hết lỗi 1–4, 13; các lỗi còn lại đã đưa vào Thiết kế.
- 👤 **Chọn** ở cổng duyệt: "Duyệt, không đưa mã cho AI nào".

### 2027-01-02 · build, verify · Opus
- Quyết định: từng cửa sổ giữ ở phần `windows` riêng của `limits.json`, không nằm trong `AiLimit`, nên luật chờ và `ai.limits` không đổi.
- AI thật chạy với tài khoản bịa; chưa chạy trọn đường với tài khoản thật trong Studio.

### 2027-01-02 · soát PR · Opus
- Hai vòng soát còn lỗi nặng, đều ở phần lõi suy luận thay AI: gộp số của hai lần đăng nhập, đoán mức nào còn đúng, xếp hạng sẵn.
- 👤 **Chọn:** "Bỏ phần suy luận rồi merge". Nay lõi chỉ đưa báo cáo gần nhất của từng hàng kèm lúc đo, AI tự so sánh. Thay phần Thiết kế nói về giữ cửa sổ cũ theo tên và "còn nhiều nhất".
- Khi làm T-437.3 (bỏ hàng terminal): sửa cả `accounts/accountInfo.ts`.
