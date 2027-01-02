---
id: T-437
title: 5ilence có đăng nhập riêng cho mọi AI, không chạy bằng đăng nhập của terminal nữa
type: feature
status: todo
area: [core, studio]
size: L
depends: [T-418.3]
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Muốn:** "tài khoản trong terminal và 5ilence không ảnh hưởng và đồng bộ nhau, terminal tài khoản A, 5ilence tài khoản B không sao, và 2 cái thay đổi cũng không đổi cái kia"; trong 5ilence vẫn mở được terminal.
- 👤 **Hỏi:** "tại sao 5ilence từ hối trùng terminal, bỏ luật này không"
- 🤖 **Trả lời:** luật đó để khỏi có hai hàng cho cùng một tài khoản khi hàng terminal còn; bỏ hàng terminal thì bỏ luật. Hiện Claude và Codex trên máy user đang chạy bằng đăng nhập của terminal, agy thì không.
- 👤 **Muốn (2026-12-31):** "ở cmd tôi đang nhập claude bằng tài khoản A, thì trong 5ilence tôi muốn sử dụng claude, tôi phải đang nhập tài khoản A,B,C,... chứ 5ilence không mặc định lấy tài khoản có sẵn của cli". Lúc đó agent hứa ghi việc cho cả ba AI, nhưng T-418 chỉ nhận phần Codex.
- 👤 **Chọn:** "chưa có tài khoản nào thì user phải đăng nhập mới được dùng, chứ không tự động dung terminal của máy xài".
- 👤 **Chọn:** tách khỏi PR của T-418.3; làm trước T-418.4, để nút chọn tài khoản không có hàng terminal.
- Nguồn: phiên `c67b4705` · 2026-12-31, phiên `85939749` · 2027-01-02

## Mục tiêu

Terminal và 5ilence mỗi bên giữ tài khoản của mình; đăng nhập, đổi hay đăng xuất ở bên này không đổi gì ở bên kia. Mức Rủi ro: đụng đăng nhập, lịch sử chat và chat cũ đang chạy bằng terminal.

## Phạm vi

**Làm (sơ bộ):**
- Claude, Codex, agy trong 5ilence chỉ chạy bằng tài khoản đã thêm trong Settings → Accounts. Bỏ hàng "Terminal account" ở Settings, ô chọn của chat và điện thoại.
- Bỏ luật từ chối tài khoản trùng với terminal (`same_account`): thêm được đúng tài khoản terminal đang dùng, với đăng nhập riêng.
- Chưa có tài khoản nào: chat báo cần đăng nhập, có nút đăng nhập tại chỗ; không lặng lẽ dùng đăng nhập của terminal.
- Chuyển tiếp cho người đang chạy bằng terminal: hướng dẫn đăng nhập một lần cho từng AI. Chat cũ giữ lịch sử.
- Terminal mở trong 5ilence vẫn dùng đăng nhập của máy, như một terminal ngoài.
- Bỏ phần theo dõi terminal đổi người (T-387, T-418.3) khi không còn chat nào chạy bằng terminal.

**Không làm:** chép đăng nhập của terminal sang 5ilence (hai bản token, một bên làm mới thì bên kia có thể bị đăng xuất); tách lịch sử chat, skill, cài đặt dùng chung với thư mục chính.

## Đọc trước

- `docs/security/accounts.md`; `accounts/slots.ts` → `useShared`, `usesShared`, `adopt`; `sessions/inUse.ts` → `TERMINAL`. Studio `SignInSteps.tsx` (`same_account`), `AccountsSection.tsx`. T-378: vì sao hàng terminal từng phải có.
- AI user tự thêm (T-367) không có kho tài khoản: vẫn dùng đăng nhập của chính nó.

## Thiết kế chung

**Máy user lúc thiết kế (2027-01-02, chỉ đọc nhãn):** agy chạy bằng tài khoản riêng. Claude và Codex chạy bằng terminal; Claude có một tài khoản đã thêm, khác email terminal, chưa dùng; Codex chưa có tài khoản nào. Không chat nào ghim `"shared"`. Không có máy chủ MCP cấp user ở `~/.claude.json` hay `~/.codex/config.toml`, nên đổi sang thư mục riêng không mất công cụ nào.

**Đã chốt (hướng):**
- **Đăng nhập riêng bằng lần đăng nhập mới**, kể cả tài khoản trùng terminal: mỗi bên một phiên đăng nhập do hãng cấp, không bên nào giữ token của bên kia.
- **Trạng thái mới "chưa có tài khoản"** thay cho "đang dùng terminal". Nó khác `UNNAMED` (`""` = chưa đọc xong). Mọi đường mở AI (chat, AI phụ, lời commit, danh sách model, đọc hạn mức) dừng ở lõi với lỗi `auth_required`; không đường nào được tự mở AI bằng thư mục mặc định. Chặn ở chỗ thấp nhất: hàm `account` của `ClaudeBackend`/`CodexBackend` ném `LoginNeeded`; agy: `spawnAgy`, `listModels`, `readUsage` từ chối khi thiếu `silence-account.json`. Chỉ dựa vào biến môi trường thì chưa đủ: `agy usage` lúc đó đọc `~/.gemini` thật, và token mồ côi sau một lần đổi dở vẫn dùng được.
- **Tài khoản đầu tiên** thêm vào lúc chưa dùng tài khoản nào thì được dùng ngay. Đã có tài khoản lưu mà chưa dùng cái nào: user bấm **Use**, lõi không tự chọn (chat sẽ sang tài khoản khác mà user không biết). Kiểm "chưa dùng cái nào" và đổi nằm trong cùng một khoá, để không đè lựa chọn user vừa bấm.
- **Xoá tài khoản đang dùng** → về "chưa có tài khoản", không về terminal, không tự sang tài khoản khác.
- **Chat cũ** không phải chuyển gì: lịch sử Claude và Codex đã dùng chung thư mục chính, resume qua tài khoản khác đã có (`--allow-account-switch`, junction `sessions`). Chat đang chờ hạn mức của terminal thì tắt lịch (`off: "account"`), user bấm Try again. Số hạn mức của hàng terminal bị bỏ.
- **`"shared"` còn lại** chỉ cho AI không có kho tài khoản: AI user tự thêm, và máy không phải Windows (kho chưa hỗ trợ).
- **Terminal mở trong 5ilence** không đổi: nó nhận môi trường của máy, lõi không đặt `CLAUDE_CONFIG_DIR`/`CODEX_HOME` vào đó. Có test giữ điều này.
- **Lùi lại được:** không xoá đăng nhập hay file nào của terminal. Cài bản cũ thì nó chạy bằng tài khoản đang dùng trong 5ilence, và có lại hàng terminal để chọn.
- **Ngoại lệ:** lệnh `codex`, `claude`, `agy` mà AI tự gõ trong shell của nó là lệnh của máy, có thể dùng đăng nhập của terminal. Không chặn.

**Gộp T-424** (ô chọn AI cảnh báo AI chưa đăng nhập, có nút đăng nhập) thành T-437.2: cùng màn hình, và phải có trước khi bỏ terminal.

**Bỏ:** chép token của terminal (hai bản, một bên làm mới thì bên kia có thể bị đăng xuất); hỏi "dùng tạm terminal không" (user đã bác); tự chọn tài khoản đã lưu.

## Việc con

- [x] T-437.1 Lúc nào cũng thêm được tài khoản, kể cả đúng tài khoản terminal đang dùng; thử thật hai nơi cùng lúc · [chi tiết](T-437.1-same-account.md)
- [ ] T-437.2 AI chưa đăng nhập: ô chọn AI và chat báo rõ, có nút đăng nhập (gộp T-424) · [chi tiết](T-437.2-sign-in-prompt.md)
- [ ] T-437.3 Bỏ hẳn đăng nhập của terminal: lõi, Settings, dải hết hạn mức, điện thoại · [chi tiết](T-437.3-leave-terminal.md) · blocked-by: T-437.1, T-437.2
- [ ] T-437.4 Dọn phần theo dõi terminal đổi người và xác minh tài khoản qua terminal · [chi tiết](T-437.4-drop-terminal-watch.md) · blocked-by: T-437.3

## Tiêu chí xong

- [ ] Không đường nào 5ilence tự mở Claude, Codex, agy lại chạy bằng đăng nhập của terminal — kiểm: test lõi của T-437.3 quét mọi đường mở AI
- [ ] (user) Terminal tài khoản A, 5ilence tài khoản B; rồi cả hai cùng A: đổi hay đăng xuất một bên, bên kia vẫn trả lời

## Câu hỏi mở

- [ ] Cùng một tài khoản đăng nhập hai nơi có chạy lâu dài không: thử thật ở T-437.1. Suy ra là được (mỗi lần đăng nhập là một phiên riêng, như hai máy), chưa kiểm. Không được thì dừng trước T-437.3 và hỏi user.

## Nhật ký

### 2027-01-02 · thiết kế · Opus
- Một AI riêng rà kế hoạch: 2 lỗi nặng, 6 vừa, 6 nhỏ. Hai lỗi nặng: kho không mở khoá được thì hết đường vào; agy chặn bằng biến môi trường chưa đủ. Đã kiểm lại các lỗi nặng và vừa bằng code, đưa vào Thiết kế chung và các con.
- Chưa kiểm: hành vi thật của hai lần đăng nhập cùng một tài khoản (T-437.1).
- 👤 **Duyệt** cách chia, kèm ba hành vi: tài khoản đầu tiên được dùng ngay; đã lưu mà chưa dùng thì phải bấm **Use**; xoá tài khoản đang dùng thì về "chưa đăng nhập".
- T-437.1 xong phần code. Còn chờ user đăng nhập Claude và Codex bằng tài khoản của terminal trong Settings, rồi hỏi lại hai bên sau ít nhất một ngày; ghi kết quả vào `docs/security/accounts.md`. Chưa có kết quả thì không merge T-437.3.
