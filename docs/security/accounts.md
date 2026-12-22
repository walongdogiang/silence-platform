---
description: Kho tài khoản CLI của Studio (T-227) — cất bản sao đăng nhập Claude/Codex/agy thế nào, khoá ở đâu, ai đọc được, đổi tài khoản không làm mất đăng nhập ra sao, giới hạn.
type: spec
code:
  - packages/core/src/accounts/vault.ts
  - packages/core/src/accounts/slots.ts
  - packages/core/src/accounts/gate.ts
  - packages/core/src/accounts/accounts.ts
  - packages/core/src/accounts/login.ts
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

## Giới hạn đã biết

- CLI chạy ngoài Studio (terminal, VS Code, terminal trong Studio) dùng chung file đăng nhập: không qua cổng, cũng chuyển sang tài khoản mới; Settings cảnh báo nên đóng chúng trước khi đổi.
- Chỉ Windows. Claude, agy: chưa hỗ trợ tới khi có phép thử tay (T-227.3, T-227.4). Codex cấu hình `cli_auth_credentials_store` khác `"file"` (keyring): chưa hỗ trợ.
