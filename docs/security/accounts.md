---
description: Kho tài khoản CLI của Studio (T-227) — cất bản sao đăng nhập Claude/Codex/agy thế nào, khoá ở đâu, ai đọc được, đổi tài khoản không làm mất đăng nhập ra sao, giới hạn.
type: spec
code:
  - packages/core/src/accounts/vault.ts
  - packages/core/src/accounts/slots.ts
  - packages/core/src/accounts/gate.ts
  - packages/core/src/accounts/accounts.ts
  - packages/core/src/accounts/login.ts
  - packages/core/src/backends/agy/account.ts
  - apps/studio/src/main/accountsKey.ts
---
# Kho tài khoản CLI

TL;DR: Studio cất bản sao file đăng nhập của từng CLI, mã hoá bằng khoá chỉ user Windows đó mở được; đổi tài khoản = đổi file đăng nhập của CLI khi CLI rảnh, luôn cất lại bản đang dùng trước. Không có token nào đi qua RPC, log hay audit. Thiết kế và lý do: [T-227](../../todo/tasks/T-227-multi-account/README.md) → Thiết kế chung.

## Cất gì, ở đâu

| Thứ | Chỗ | Bí mật? |
| --- | --- | --- |
| Bản sao file đăng nhập của mỗi tài khoản | `<coreDataDir>/accounts/<cli>/<id>.bin` — AES-256-GCM, iv ngẫu nhiên | Có, đã mã hoá |
| Danh sách: nhãn, email, khoá danh tính (`account_id` + email), ngày thêm/dùng | `<coreDataDir>/accounts/index.json` | Không (không có token) |
| Khoá 32 byte | `<coreDataDir>/accounts/key.bin` — niêm bằng Electron `safeStorage` (Windows: DPAPI của user) | Có, đã niêm |
| Đăng nhập đang dùng | chỗ của CLI (Codex `~/.codex/auth.json`) | Có, chữ thường — như trước, do CLI quản |
| Tài khoản agy đang dùng | `<coreDataDir>/agy/antigravity-cli/antigravity-oauth-token-unified` (agy tự ghi; kèm file rỗng `…-unified-session`) + `<coreDataDir>/agy/silence-account.json` (email, không bí mật) | Có, chữ thường, chỉ khi đã chọn một tài khoản đã cất |

- Studio main mở khoá rồi gửi cho lõi qua `parentPort` (`{type: "vault-key"}`) trước `connect`; **không** qua biến môi trường (lõi truyền env cho CLI con). Lõi chỉ giữ khoá trong bộ nhớ.
- Không mở được khoá (user Windows khác, hồ sơ bị đặt lại) → kho báo `unavailable`, không xoá gì; mục không giải mã được hiện "cần đăng nhập lại".
- Ai đọc được: process chạy dưới đúng user Windows đó (DPAPI). Kho chống lộ qua bản sao lưu / thư mục dữ liệu bị chép đi; **không** chống mã độc chạy dưới cùng user (nó đọc được cả file đăng nhập chữ thường của CLI).

## Không bao giờ

- Trả token qua RPC (`accounts.*` chỉ trả nhãn, email, trạng thái), ghi vào log, audit (`account_switch` / `account_add` / `account_remove` chỉ có cli, nhãn), hay sự kiện.
- Cho client từ xa (điện thoại) gọi `accounts.*`.
- Đăng xuất CLI khi xoá tài khoản khỏi Studio: đăng xuất có thể huỷ token trên máy chủ; xoá chỉ bỏ bản sao trong kho.
- Chạy lệnh đăng nhập trên thư mục cấu hình đang dùng: `codex login` trên `~/.codex` đã đăng nhập thì huỷ token cũ trên máy chủ (phép thử 2026-12-18). Thêm tài khoản luôn dùng thư mục trống tạm `<coreDataDir>/accounts/tmp-<id>`, xoá ngay sau đó; lõi khởi động thì xoá thư mục tạm và file tạm `auth.json.*.tmp` còn sót.

## Đổi tài khoản không làm mất đăng nhập

1. Chỉ khi CLI rảnh: không chat nào đang chạy lượt bằng CLI đó, không review/delegate nào dùng nó.
2. Mọi tiến trình của CLI đi qua **cổng** (`accounts/gate.ts`): đóng cổng, đóng các phiên đang mở, chờ mọi tiến trình thoát (Windows: theo dõi tới khi cả cây tiến trình đóng ống; quá hạn thì `taskkill /T /F`). Không còn tiến trình nào có thể ghi token cũ đè token mới.
3. **Lưu ngược theo danh tính**: bản đang dùng (token có thể đã tự làm mới) cất vào đúng mục khớp danh tính; không khớp mục nào thì thêm mục mới.
4. Ghi bản mới bằng file tạm + đổi tên. Lỗi ở bất kỳ bước nào → file cũ còn nguyên, cổng mở lại.
5. Sau mỗi lượt, bản đang dùng được cất lại vào mục khớp (token tự làm mới không làm bản trong kho cũ đi).

## agy (T-227.4)

- Đăng nhập agy của terminal và app Antigravity nằm ở Windows Credential Manager. Studio **không đọc, không sửa** nó; đó là hàng "Same sign-in as agy in the terminal", mặc định.
- Chọn tài khoản đã cất → lõi ghi token vào thư mục agy riêng của lõi và chạy `agy acp` với `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true` (agy bỏ qua Credential Manager). Terminal và app Antigravity không đổi theo.
- Chế độ xét theo `silence-account.json`, không theo token: Google thu hồi đăng nhập thì agy báo cần đăng nhập, không lặng lẽ chạy bằng tài khoản của terminal.
- Thêm tài khoản: `agy login` với `USERPROFILE` / `HOME` trỏ vào thư mục tạm; email lấy từ `agy login --status`. Xoá tài khoản đang dùng → về đăng nhập chung trước.
- Biến trên không có trong tài liệu của Google (kiểm trên agy 1.6.0, 2026-12-22). Bản sau bỏ nó thì agy quay về đăng nhập chung trong khi Settings vẫn ghi tài khoản đã chọn: kiểm lại khi nâng agy.
- Điều khoản: Antigravity mục 6(a) cấm dùng token của họ trong phần mềm ngoài runtime chính thức; Studio cất token nhưng chỉ `agy` dùng nó, và chưa ai xác nhận việc đổi giữa các tài khoản của mình khi hết quota là được phép. User đã biết và chọn cách này (2026-12-22).

## Giới hạn đã biết

- Codex chạy ngoài Studio (terminal, VS Code, terminal trong Studio) dùng chung file đăng nhập: không qua cổng, cũng chuyển sang tài khoản mới; Settings cảnh báo nên đóng chúng trước khi đổi.
- Chỉ Windows. Claude: chưa hỗ trợ (T-227.3; điều khoản Anthropic không cho nhà phát triển cất đăng nhập Claude.ai, hướng đã chọn là thư mục cấu hình riêng). Codex cấu hình `cli_auth_credentials_store` khác `"file"` (keyring): chưa hỗ trợ.
