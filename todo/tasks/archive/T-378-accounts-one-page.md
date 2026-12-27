---
id: T-378
title: "Settings → Accounts: một màn, AI nào đang dùng tài khoản nào"
type: feature
status: done
phase: verify
area: [studio, docs]
size: S
model: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-378-accounts-one-page
created: 2026-12-27
updated: 2026-12-27
---

## Ý bạn

- 👤 **Bác:** dòng "Same sign-in as Claude in the terminal": "Tôi không cần thông tin đó, tôi chỉ muốn trong 5ilence, tài khoản nào đang được dùng để làm việc với AI nào".
- 🤖 **Đề xuất:** bỏ 3 tab, hiện cả ba AI; dòng của terminal mang tên email như mọi tài khoản, không có nhãn "From terminal".
- 👤 **Chọn:** "Duyệt", kế hoạch effort high, code medium, git low; có verify, review và phản biện.
- Nguồn: chat về màn Accounts · 2026-12-27

## Mục tiêu

Mở Settings → Accounts là thấy ngay mỗi AI đang dùng email nào, đổi bằng một nút. Chữ giải thích cơ chế chỉ hiện khi user cần làm gì.

## Phạm vi

**Làm:** `AccountsSection.tsx`, chữ trong `i18n.ts`, CSS, test, e2e, spec `docs/frontend/layout.md`, codemap.
**Không làm:** lõi, cách cất và đổi đăng nhập, dải hết quota, MCP dùng chung (T-379), `docs/security/accounts.md` (đường dẫn rủi ro cao; tên dòng cũ còn ở đó, sửa cùng T-379).

## Thiết kế

- Mỗi AI một nhóm: tên AI và nút **Add account** trên một hàng, dưới là các tài khoản. Bỏ tab và khoá `silence.accounts.tab`.
- Dòng đăng nhập của terminal (`shared`): tên là email. Vẫn phải có, vì đó là đường về tài khoản ấy: lõi từ chối thêm tài khoản trùng với terminal (`same_account`).
- Chữ chỉ hiện khi cần:
  - Terminal đã đăng xuất mà đang dùng nó → **Not signed in** kèm lệnh đăng nhập, không có nhãn **In use**. Không dùng nó thì ẩn dòng (như dải hết quota, `otherAccounts`).
  - Email của terminal trùng một tài khoản đã thêm → hai dòng giống hệt nhau, nên dòng này có thêm chữ **Signed in in the terminal**.
  - Chưa biết email → **terminal account**.
  - Codex có tài khoản khác để đổi → một dòng nhắc terminal và VS Code dùng chung đăng nhập (đổi ở đây là đổi cả ở đó).
  - Claude: "lịch sử chat gửi bằng tài khoản đang chọn" và "MCP server cấp user không theo sang" chuyển vào lúc đăng nhập tài khoản mới.
- Ràng buộc không được phá: đổi tài khoản khi CLI bận vẫn bị khoá kèm số chat; đóng Settings giữa chừng thì đăng nhập vẫn chạy.

## Kế hoạch

1. [x] `AccountsSection.tsx`: `AccountsView` thành nhóm của một AI; `AccountsSection` vẽ cả ba. Trạng thái "đang đổi", "đã chép", kết quả phải theo từng AI (`"shared"` là id chung của Claude và agy).
2. [x] `i18n.ts`, `styles.css`, `aiNames.test.ts` (bỏ `loadTab`).
3. [x] Test, e2e, ảnh chụp mọi trạng thái (tối, sáng).
4. [x] `docs/frontend/layout.md`, `docs/codemap.md`.

## Tiêu chí xong

- [x] Ba AI cùng một màn, mỗi AI đúng một dòng **In use** mang email; không còn chữ "Same sign-in" — kiểm: `AccountsSection.test.tsx`, `accounts.spec.ts` → đạt
- [x] Đang đổi hay báo lỗi ở Claude không hiện ở Antigravity (cùng id `shared`) — kiểm: `AccountsSection.test.tsx` (`AccountsPage`) → đạt
- [x] Terminal đăng xuất, trùng email, chưa biết email: đúng chữ, không có hai dòng giống hệt — kiểm: `AccountsSection.test.tsx` → đạt
- [x] Thêm, đổi, đổi tên, xoá vẫn chạy trên app thật — kiểm: `test:e2e accounts.spec.ts` → 2 pass, đã xem 4 ảnh chụp (nền tối)
- [ ] (CI) Toàn bộ test Studio và e2e

## Nhật ký

### 2026-12-27 · plan · Opus
- Tự phản biện 1 vòng (UI, không đụng quyền hay bí mật), sửa 5 lỗi của bản đầu: id `shared` trùng giữa hai AI; hai dòng cùng email; **In use** cạnh "Not signed in"; hai lần đăng nhập cùng lúc dùng chung chữ "Copied"; mất lời nhắc Codex đổi cả terminal.

### 2026-12-27 · verify · Opus
- AI riêng soát code: 0 nặng, 5 vừa, 7 nhỏ. Sửa 10: xoá tài khoản khi terminal đã đăng xuất thì nói rõ; hai thao tác cùng lúc không mở khoá nhau; kết quả theo từng AI; **No account in use**; không hỏi lại danh sách giữa lúc đổi; test thiếu.
- Không làm 2: nhắc lịch sử chat trước mỗi lần **Use** (T-227.3 chốt nói lúc thêm tài khoản); nhắc connector claude.ai (5ilence tắt chúng ở mọi tài khoản, `toolMap.ts`).
