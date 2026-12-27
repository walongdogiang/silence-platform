---
id: T-227
title: Nhiều tài khoản Claude / Codex / agy, bấm để đổi
type: feature
status: done
area: [core, protocol, studio, docs]
size: L
model: opus
depends: []
created: 2026-12-18
updated: 2026-12-27
---

## Ý bạn

- 👤 **Muốn:** đang chat mà Claude hết usage thì đổi sang tài khoản Claude khác, hoặc sang Codex / agy, làm tiếp **ngay trong chat đó**; có nhiều tài khoản mỗi hãng, đổi bằng terminal rất bất tiện → "1 chỗ đăng nhập, và lưu tài khoản, lần sau chỉ cần bấm vào là tự đăng nhập", chia riêng Claude / Codex / agy.
- 🤖 **Đề xuất:** ban đầu "mỗi tài khoản một thư mục cấu hình" (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
- 🤖 **Cảnh báo (phản biện):** thư mục cấu hình còn chứa `CLAUDE.md` toàn cục, settings, skill, memory, transcript (lõi đọc nguồn `user`, `backends/claude/index.ts` → `settingSources`) → tách thư mục thì mỗi tài khoản mất hết và chat không resume được. Đổi sang **hoán đổi chỗ đăng nhập, có lưu ngược**.
- 👤 **Hỏi:** sao Studio không tự lưu đăng nhập → 🤖 **Trả lời:** Studio có kho riêng; chỉ bước đăng nhập lần đầu (OAuth của hãng) và chỗ CLI đọc đăng nhập là của CLI.
- 👤 **Chọn:** hoán đổi file, Studio có kho riêng (bỏ hướng biến môi trường `CLAUDE_CODE_OAUTH_TOKEN`); agy là bước cuối của cùng việc.
- Nguồn: chat gốc «đổi tài khoản CLI trong Studio» · 2026-12-18

## Mục tiêu

Settings có mục Tài khoản, 3 tab Claude / Codex / agy. Thêm tài khoản = đăng nhập một lần qua CLI; sau đó bấm chọn là lượt kế của chat đang mở chạy bằng tài khoản đó, resume đúng chat, giữ nguyên cài đặt và memory.

## Phạm vi

**Làm:** kho tài khoản mã hoá của Studio; đổi tài khoản = hoán đổi chỗ đăng nhập của CLI (lưu ngược, chỉ khi CLI rảnh); thêm tài khoản qua lệnh đăng nhập của CLI trong thư mục trống; Settings → Tài khoản 3 tab; nút "Đổi tài khoản" trên dải hết quota (T-103.7). Thứ tự: Codex (đã thử tay) → Studio → Claude → agy.

**Không làm:** tài khoản riêng cho từng chat (một CLI chỉ có một chỗ đăng nhập dùng tại một lúc); tự làm luồng OAuth thay CLI; đưa token qua biến môi trường (ADR 0004 Decision 6); macOS/Linux (chỗ đăng nhập khác: Keychain) — tab ghi "chưa hỗ trợ trên hệ điều hành này".

## Bối cảnh

- Chỗ đăng nhập trên máy user (kiểm tên, không đọc nội dung, 2026-12-18): Claude `~/.claude/.credentials.json` (+ `~/.claude.json` → `oauthAccount`); Codex `~/.codex/auth.json`; agy **Windows Credential Manager** mục `gemini:antigravity-unified`.
- Đổi CLI giữa chat: T-103.5. Dải hết quota: T-103.7 (`renderer/quotaState.ts`, `components/QuotaBar.tsx`; lõi `SessionManager.noteQuota`).
- Lõi chặn biến đổi nguồn đăng nhập: `packages/core/src/backends/claude/env.ts` (`AUTH_VARS`).
- ⚠️ Điều khoản dùng nhiều tài khoản thuê bao: chưa tra; user gõ `/search-claude` nếu cần.

## Phép thử tay (2026-12-18)

**Codex 0.178.0, 2 tài khoản ChatGPT free: đạt.**
- Đổi bằng chép `~/.codex/auth.json` (lưu ngược bản đang dùng trước) A → B → A: mỗi lần `codex exec resume <thread>` làm tiếp đúng chat tạo bằng A, không lỗi 401.
- **Ràng buộc 1 — thêm tài khoản trong thư mục trống:** `codex login` chạy trên `~/.codex` đang có token khác thì **huỷ token cũ trên máy chủ** (`401 token_revoked`). Đăng nhập với `CODEX_HOME=<thư mục trống>` rồi chép `auth.json` vào kho thì không huỷ gì.
- **Ràng buộc 2 — lưu ngược trước mỗi lần đổi:** token tự làm mới (`last_refresh` đổi); bản trong kho cũ dần nếu không chép lại.
- `codex login --device-auth` cần bật "đăng nhập bằng mã thiết bị" trong ChatGPT; luồng trình duyệt thường không cần. Trình duyệt đã đăng nhập sẵn thì tự vào tài khoản đó → thêm tài khoản khác cần cửa sổ ẩn danh.
- Nhận tài khoản bằng `tokens.account_id` / email trong `id_token`, không in bí mật.

**Claude (đổi hướng 2026-12-22):** không tráo file đăng nhập vì điều khoản Anthropic cấm nhà phát triển cất đăng nhập Claude.ai; dùng thư mục cấu hình riêng, xem T-227.3. Ghi chú cũ: chưa thử (user chưa cần). Claude còn ghi tài khoản vào `~/.claude.json` → `oauthAccount`; `claude auth logout` có thể huỷ token (suy đoán). → T-227.3 bắt đầu bằng phép thử tay.

**agy:** chưa thử → T-227.4 bắt đầu bằng phép thử tay.

## Thiết kế chung

**Kho tài khoản (lõi, `packages/core/src/accounts/`).**
- Thư mục `<coreDataDir>/accounts/`: `index.json` (không bí mật: mỗi CLI một danh sách `{id, label, email?, accountKey, addedAt, lastUsedAt}` + `active` id) và `<cli>/<id>.bin` = bản sao chỗ đăng nhập, mã hoá AES-256-GCM (Node `crypto`).
- **Khoá** 32 byte do Studio main giữ: sinh ngẫu nhiên lần đầu, cất ở `userData/accounts.key` dưới dạng `safeStorage.encryptString` (Windows: DPAPI của user). Main gửi khoá cho lõi qua `parentPort` (`{type: "vault-key"}`) trước `connect`; **không** qua biến môi trường (lõi truyền env cho CLI con). Không có khoá (lõi chạy ngoài Studio, `safeStorage` không dùng được) → tính năng báo `unavailable`, không ghi gì. Mục trong kho không giải mã được (mất khoá) → mục đó báo "cần đăng nhập lại", không làm hỏng phần khác.
- Không bao giờ log/emit token; RPC chỉ trả nhãn, email, trạng thái. File tạm có bí mật (thư mục đăng nhập tạm) xoá ngay sau khi cất.

**Đổi tài khoản (`accounts.switch {cli, id}`).**
- **Cổng theo CLI** (`accounts/gate.ts`): bọc `Backend` của CLI (`start`, `history`, `listModels`) và hàm spawn của nó. Cổng đếm lời gọi đang dở và tiến trình còn sống (tới sự kiện `exit`). Khi đổi, cổng đóng: lời gọi mới **chờ** (không lỗi) tới khi đổi xong → phủ mọi đường spawn hiện có và sau này (mở chat, đọc lịch sử, danh sách model, review, delegate).
1. Khoá theo CLI (một lần đổi / thêm tại một lúc). Từ chối nếu CLI **đang chạy lượt** (CLI của lượt ghi ở `s.turnCli` lúc `prompt`, kể cả lượt đổi AI) hoặc có việc phụ đang chạy bằng nó; trả số chat bận, không đổi gì.
2. Đóng cổng → đóng mọi phiên CLI đó đang mở (cờ mở lại ở lượt kế) → **chờ mọi tiến trình thoát** (quá 3 s thì `taskkill /T /F` cả cây, vì `codex.cmd` chạy qua shell nên `kill()` chỉ giết `cmd.exe`) → chờ thêm 300 ms.
3. **Lưu ngược theo danh tính**: đọc chỗ đăng nhập hiện tại, nhận ra tài khoản (Codex: `account_id` + email trong `id_token`; đăng nhập bằng API key: hash có khoá của key), cất vào **đúng mục khớp danh tính**. Không khớp mục nào → tự thêm mục mới → **không bao giờ mất bản đang dùng**. Ghi kho xong, đọc lại + giải mã thử trước khi đè file.
4. Ghi bản mới vào chỗ đăng nhập (file tạm + đổi tên, thử lại khi Windows báo file đang mở). Mở cổng (cả khi lỗi). Bỏ cờ hết quota và cờ "chưa đăng nhập" (`unready`) của CLI đó trong lõi, xoá cache model, ghi audit `account_switch` (cli, nhãn; không bí mật). Studio bỏ dải hết quota của CLI đó khi đổi thành công (T-227.2).
- Lượt kế của chat bị đóng mở lại bằng resume; resume lỗi → mở phiên mới (lõi gửi lại lịch sử chat như khi đổi AI) và báo một dòng trong chat, không im lặng.
- **"Đang dùng" không lưu**: đọc chỗ đăng nhập và so danh tính mỗi lần `accounts.list` (CLI ngoài Studio có thể đã ghi đè).
- Codex cấu hình cất đăng nhập vào keyring của hệ điều hành (`cli_auth_credentials_store` trong `config.toml`, chưa kiểm khoá này có thật) → tab báo "chưa hỗ trợ", không đổi file.
- CLI ngoài Studio (terminal, VS Code) dùng chung chỗ đăng nhập → UI cảnh báo một dòng: chúng cũng sang tài khoản mới; nên đóng chúng trước khi đổi.

**Thêm tài khoản (`accounts.add {cli}`)**: lõi chạy lệnh đăng nhập của CLI với thư mục cấu hình **trống, tạm** (Codex: `CODEX_HOME=<tmp> codex login`) → không đụng đăng nhập đang dùng (Ràng buộc 1). Lõi bắt URL đăng nhập từ stdout và gửi cho UI (nút chép link, gợi ý mở cửa sổ ẩn danh); xong thì cất vào kho, xoá thư mục tạm. Huỷ được; tự huỷ sau 10 phút. Trùng danh tính với mục có sẵn → cập nhật mục đó. Lõi khởi động thì xoá thư mục đăng nhập tạm còn sót (lõi chết giữa chừng).

**Xoá khỏi Studio (`accounts.remove`)**: chỉ xoá bản trong kho; không đụng chỗ đăng nhập của CLI, không logout (logout có thể huỷ token trên máy chủ). UI hỏi xác nhận.

**RPC** (chỉ client cục bộ; điện thoại không gọi được): `accounts.list` · `accounts.add` · `accounts.add_cancel` · `accounts.switch` · `accounts.rename` · `accounts.remove`; sự kiện `accounts.login` (url / done / failed). Kiểu ở `packages/protocol`.

**Studio**: Settings → Tài khoản, 3 tab; tab của CLI chưa hỗ trợ ghi lý do. Dải hết quota có nút "Đổi tài khoản" khi CLI đó có tài khoản khác trong kho.

**Đã thử, bỏ** (Codex, agy; Claude làm cách này kèm nối chung thư mục, T-227.3): mỗi tài khoản một thư mục cấu hình (mất CLAUDE.md, memory, transcript, không resume); token qua biến môi trường (ADR 0004 Decision 6); khoá bằng DPAPI qua PowerShell trong lõi (chậm, chỉ Windows; `safeStorage` ở main làm được cả hai).

## Việc con

- [x] T-227.1 Lõi: kho tài khoản + thêm / đổi tài khoản Codex · [chi tiết](T-227.1-codex-accounts-core.md)
- [x] T-227.2 Studio: Settings → Tài khoản + nút trên dải hết quota · [chi tiết](T-227.2-accounts-ui.md) · blocked-by: T-227.1
- [x] T-227.3 Claude: thư mục cấu hình riêng · [chi tiết](T-227.3-claude-accounts.md)
- [x] T-227.4 agy: tài khoản riêng của Studio, đổi một chạm · [chi tiết](T-227.4-agy-accounts.md)

## Tiêu chí xong

- [x ] Mỗi tab Claude / Codex / agy hoặc thêm/đổi được tài khoản, hoặc ghi rõ "chưa hỗ trợ" kèm lý do — kiểm: test Studio của Settings → Tài khoản → `AccountsSection.test.tsx` 10 pass (Codex, agy thêm/đổi được; Claude ghi "not available" kèm lý do, T-227.3 gác) · 2026-12-22
- [x ] `docs/security/` có mục kho tài khoản (cất gì, khoá ở đâu, ai đọc được) — kiểm: `pnpm check:docs` → `docs/security/accounts.md` (bảng Cất gì, ở đâu; khoá `safeStorage`/DPAPI; ai đọc được), check:docs OK 33 file · 2026-12-22
- [ ] (user) Trên Studio thật: chat Codex hết quota → bấm "Đổi tài khoản" → lượt kế chạy bằng tài khoản khác, nhớ đúng chat

## Nhật ký

### 2026-12-22 · design · Opus
- Quyết định: tách 4 con (Codex lõi → Studio → Claude → agy); Claude và agy mỗi con bắt đầu bằng phép thử tay `(user, chặn)` vì chưa ai thử hoán đổi chỗ đăng nhập của chúng.
- Quyết định: khoá kho do `safeStorage` ở Studio main giữ, gửi lõi qua `parentPort` (lõi không import Electron).
- Ghi chú: mã T-227.1 không vào sổ giữ chỗ (lỗi ghi đồng thời EPERM); T-227.5, T-227.6 đã giữ chỗ nhưng không dùng.
- Codex, tra 2026-12-22: tài liệu có mô tả chép `auth.json` sang máy khác, khoá `cli_auth_credentials_store` có thật (file / keyring / auto / ephemeral): https://learn.chatgpt.com/codex/auth. Điều khoản OpenAI cấm "circumvent any rate limits or restrictions", không nói rõ về một người dùng nhiều tài khoản: https://openai.com/policies/terms-of-use/
