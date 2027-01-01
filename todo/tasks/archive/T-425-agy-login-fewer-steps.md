---
id: T-425
title: Antigravity bị đòi xác minh thì chọn tài khoản 2 lần thay vì 3, và nói thật khi Google chưa nhận
type: fix
status: done
phase: verify
area: [core, studio, docs]
size: S
model:
model-build:
effort:
effort-build:
depends: []
branch: fix/T-425-agy-login-steps
created: 2027-01-01
updated: 2027-01-01
---

## Ý bạn

- 👤 **Hỏi:** "bước 1 đã chọn 1113, mà bước 3 lại phải chọn lại 1113, có cách nào bỏ bước 3 không" (T-422).
- 👤 **Báo lỗi:** "bị vòng lặp và không cách nào verify được" (1114, 1213, sau PR #698).
- 🤖 **Đề xuất:** quay về `agy login` làm lệnh chính, và đổi câu báo khi đã xác minh mà Google vẫn từ chối.
- 👤 **Yêu cầu:** bàn giao lại vì sắp hết hạn mức.
- 👤 **Duyệt:** cách sửa dưới đây, gồm cả sửa `docs/security/accounts.md`, làm tới merge.
- Chat gốc: e3a6a79e · 2027-01-01.

## Mục tiêu

Tài khoản Antigravity bị Google đòi xác minh chỉ phải chọn hai lần (trước và sau khi xác minh). Xác minh rồi mà Google chưa nhận thì Settings nói đúng như vậy, không mời xác minh lại như lần đầu.

## Phạm vi

- Trong: lệnh đăng nhập agy, câu báo và nút ở bước Verify, tài liệu.
- Ngoài: làm cho Google nhận tài khoản (5ilence không làm được); đăng nhập Claude, Codex.

## Đọc trước

- `todo/tasks/archive/T-422-agy-login-once.md`, PR #695, #697, #698, #700.
- `docs/adapters/agy-acp.md` → Các cách đăng nhập; `docs/security/accounts.md` → agy.

## Bối cảnh

Thử thật với agy 1.6.7, 2027-01-01:

- **Giả định của T-422 sai:** với tài khoản bị từ chối, `authenticate` trong `agy acp` cũng không lưu gì. Nó còn không trả lời, chỉ ghi nhật ký `[auth-login] … done … error_kind=ineligible`; sau 5 phút mới trả `-32603 Sign-in timed out`. PR #698 đọc dòng nhật ký đó rồi chạy `agy login`, nên thành 3 lần chọn.
- **`agy login`** in link xác minh ngay sau lần chọn đầu rồi thoát, không phải dán mã; tài khoản bình thường thì lưu luôn.
- **Trang của agy** (`127.0.0.1:<cổng>/onboarding`) sau khi bị từ chối có nút Verify và tự hỏi lại Google khi user quay về tab, nhưng hết 5 phút là đóng và quên tài khoản. Tải lại hay mở tab thứ hai thì chỉ thấy màn hình đầu. API của trang đòi mã CSRF: không lách.
- **Giao diện `agy` trong terminal** có mục Retry hỏi lại Google mà không phải chọn lại tài khoản. Chưa thấy Retry thành công lần nào.
- **Google có thể vẫn từ chối sau "Xác thực thành công":** 1113 vào được sau chừng 5–25 phút; 1114 sau hơn 40 phút vẫn bị (06:29); 1213 sau 3 phút vẫn bị, chưa thử lại. Chạy `agy` ngoài 5ilence cũng vậy, và diễn đàn của Google có nhiều báo cáo giống thế. Đừng hứa thời gian chờ.
- **ShanFlow** (2.9.3): `agy acp --login` trong terminal nhúng, phải dán mã; bị đòi xác minh thì mở terminal cho user tự mở link. Không có cách nào hơn.

## Thiết kế (đã duyệt 2027-01-01)

1. `accounts/login.ts` → `defaultLoginSpawn`: agy luôn chạy `agy login`. Bỏ `backends/agy/login.ts` (`agyAcpLogin`) và phần dự phòng chỉ phục vụ nó (`old`, `askOld`, `unclear`, `aboutAccount`, `reopened`, `again`), sau khi kiểm từng chỗ còn ai dùng. Giữ việc đọc cả hai file đăng nhập: tài khoản đã lưu theo cách mới vẫn phải chạy.
2. Đã mở trang xác minh, bấm Continue mà vẫn bị từ chối: Settings nói Google vẫn chưa cho dùng tài khoản này, thử lại sau hoặc dùng tài khoản khác. Continue là nút chính, mở lại trang xác minh là nút phụ.
3. Sửa `docs/security/accounts.md` (rủi ro cao, cần user duyệt), `agy-acp.md`, `protocol.md`, `layout.md`, codemap.

Đã bỏ: giữ `agy acp` mở để tự chờ (chỉ sống 5 phút); chạy ngầm giao diện `agy` và tự bấm Retry (phải đọc màn hình terminal, chưa thấy Retry thành công).

## Tiêu chí xong

- [x] Tài khoản bị đòi xác minh: chọn 2 lần là tới Ready — kiểm: `login.test.ts` (chỉ chạy `agy login`; đỏ trước, xanh sau), `signIn.test.ts`, e2e `verify-sign-in.spec.ts` → pass
- [x] Xác minh rồi vẫn bị từ chối: câu báo mới, không mời xác minh như lần đầu — kiểm: `signIn.test.ts` đỏ trước, xanh sau; `AccountsSection.test.tsx`, e2e `verify-sign-in` → pass
- [x] Tài khoản đã lưu ở `antigravity-oauth-token` vẫn dùng được — kiểm: `signIn.test.ts` (đổi qua lại giữa hai loại file), `agySlot.test.ts` → pass
- [ ] (user) Thử thật `agyLogin.live.test.ts` với một tài khoản bình thường và một tài khoản bị đòi xác minh
- [ ] Toàn bộ test (CI)

## Nhật ký

### 2027-01-01 06:40 · bàn giao · Opus
- Dở: chưa sửa code, chưa có nhánh code; không còn tiến trình hay thư mục thử nào.
- Bước kế (lúc đó): hỏi user duyệt Thiết kế (kèm việc sửa `docs/security/accounts.md`), rồi viết test đỏ cho tiêu chí 1 và 2.

### 2027-01-01 · build, verify · Opus
- Quyết định: đăng nhập đã lưu mà lần hỏi thử bị từ chối, không kèm link, thì kết thúc và nói lý do (thêm lại tài khoản sẽ có link). Đã mở trang rồi thì giữ bước Continue.
- Quyết định: bỏ sự kiện `browser`, `again`, `missed` trong protocol vì không còn ai phát.
- Chưa kiểm: thử thật phải có người chọn tài khoản Google trong trình duyệt. `agy login` in link sau một lần chọn đã thấy thật ở phiên trước (Bối cảnh).
