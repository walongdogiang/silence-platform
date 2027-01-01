---
id: T-418
title: Mỗi chat dùng tài khoản riêng, Codex tách khỏi đăng nhập của terminal
type: feature
status: todo
area: [core, studio]
size: L
model:
depends: []
created: 2026-12-31
updated: 2027-01-01
---

## Ý bạn

- 👤 **Hỏi:** Codex trong terminal cũng bị đổi tài khoản theo, "tại sao không tách riêng giồng claude và agy"
- 🤖 **Trả lời:** do cách làm cũ (T-227.1 tráo file đăng nhập chung), chưa thấy lý do bắt buộc.
- 👤 **Yêu cầu:** đánh giá cách tối ưu và cách các công cụ khác đang dùng.
- 🤖 **Đề xuất:** mỗi chat một tài khoản, như T3 Code và AgentsRoom; bỏ hướng chờ AI rảnh rồi đổi mọi chat.
- 👤 **Chọn:** hướng này; chat mới lấy tài khoản mặc định cố định đặt trong Settings; chưa viết code · 2026-12-31
- Nguồn: phiên `7867a346`, tách sang `74251dc0` · 2026-12-31
- 👤 **Chọn:** lập kế hoạch và code đều bằng Opus · medium · 2027-01-01

## Mục tiêu

Hai chat của cùng một AI chạy song song bằng hai tài khoản mà không ảnh hưởng nhau hay terminal, để AI dự phòng (T-419) chạy được ngay bằng đúng tài khoản user chọn. Mức Rủi ro: đụng đăng nhập và lịch sử chat Codex.

## Phạm vi

**Làm (sơ bộ), Codex và Claude trước:**
- Mỗi chat nhớ tài khoản của nó; đổi tài khoản trong một chat chỉ đổi chat đó. Chat cũ giữ tài khoản đang dùng lúc nâng cấp.
- Settings → Accounts: tài khoản **mặc định** của từng AI cho chat mới; ban đầu là tài khoản đang dùng. Đổi mặc định không đổi chat cũ.
- Ô chọn AI chọn được tài khoản; AI có từ hai tài khoản thì tên tài khoản hiện cạnh tên AI, cả trên điện thoại.
- Hạn mức và trạng thái đăng nhập tính theo từng tài khoản, không theo AI.
- Mặc định hết hạn mức lúc mở chat mới: báo và đề xuất tài khoản còn nhiều nhất, user bấm mới đổi.
- Fork theo tài khoản của chat gốc. AI phụ cùng hãng dùng tài khoản của chat, khác hãng dùng mặc định của hãng đó.
- Tài khoản của chat bị xoá hay đăng xuất: báo, để user chọn; không lặng lẽ đổi.
- Codex: mỗi tài khoản thêm có đăng nhập riêng, dùng chung lịch sử, skill, cài đặt; không ghi đè `~/.codex/auth.json` nữa.

**Không làm:** agy nhiều tài khoản cùng lúc (xét sau; AgentsRoom ghi hạn mức agy là một số cho cả máy); tự đổi tài khoản hay AI (T-419); đăng nhập trong sandbox (T-408).

## Đọc trước

- `docs/security/accounts.md`; `packages/core/src/accounts/` (`accounts.ts`, `gate.ts`, `slots.ts`, `claudeHome.ts`): `gate.ts` đang đóng cả một AI khi đổi. T-227.1 (Codex), T-227.3 (Claude: thư mục riêng, `--allow-account-switch` khi resume).
- `sessions/manager.ts` → `quotaUntil`, `closeCli`, `accountSwitched`; Studio `quotaState.ts`, `quotaUse.ts`: đều theo tên AI.
- Bản T-227 từng loại "tài khoản riêng cho từng chat" vì lúc đó một CLI chỉ có một chỗ đăng nhập; nay Claude đã có thư mục riêng.
- T3 Code (MIT), `apps/server/src/provider/Drivers/CodexHomeLayout.ts`: thư mục Codex phụ giữ riêng `auth.json`, `auth.lock`, `models_cache*.json`; nối chung `sessions`, `skills`…; mở cơ sở dữ liệu chung qua `CODEX_SQLITE_HOME`, vì trên Windows nối thẳng file SQLite sinh ra WAL thứ hai. `codex.exe` 0.178 trên máy user có chuỗi `CODEX_SQLITE_HOME` (chưa chạy thử).
- AgentsRoom: https://agentsroom.dev/docs/account-auto-switch.md (chuyển tài khoản ghi vào agent, không đổi mặc định; không chuyển giữa lượt).
- `account/login/start` kiểu `chatgptAuthTokens` của Codex app-server: schema ghi chỉ dành cho nội bộ OpenAI, không dùng.

## Thiết kế chung

**Phép thử Codex (2027-01-01, `codex-cli` 0.178.0, Windows):** hai thư mục mới, khoá giả, máy chủ model giả ở 127.0.0.1; không đụng `~/.codex` thật. Thư mục B: `auth.json`, `config.toml` riêng; junction `sessions`, `archived_sessions`, `skills` về thư mục chính; `CODEX_SQLITE_HOME` = thư mục chính.
- Đạt: hai tiến trình mở cùng lúc trên cơ sở dữ liệu trống; 60 lượt song song (6 chat); mỗi bên gửi đúng đăng nhập của mình; chat tạo ở A làm tiếp ở B rồi về A, còn đủ lịch sử, cả khi A còn chạy; fork chéo; B bị giết giữa lượt; danh sách chat hai bên giống nhau; `integrity_check` của 7 cơ sở dữ liệu đều `ok`.
- **Lỗi 1:** không chung `thread-writer-locks` thì hai tài khoản cùng ghi được vào một chat. Nối chung thư mục đó thì bên thứ hai bị từ chối (`already has an active writer`), bên kia đóng xong thì mở được.
- **Lỗi 2:** cơ sở dữ liệu lưu đường dẫn đầy đủ qua thư mục của B (`rollout_path`). Xoá thư mục B thì chat tạo ở B không mở lại được; `thread/resume` kèm `path` cũng bị từ chối. Để lại thư mục B chỉ có junction `sessions` thì mở được.
- **Chưa thử:** hai tài khoản ChatGPT thật. Lệnh trong sandbox của Codex: thư mục thứ hai chọn đúng kiểu sandbox, không đòi cài lại, nhưng `command/exec` treo ở **cả hai** thư mục (giống lỗi treo T-145), nên chưa có kết luận.

**Đã chốt:**
- **Codex làm như Claude:** mỗi tài khoản thêm vào có thư mục riêng `~/.codex-accounts/<id>/`, Codex tự đăng nhập trong đó. Đăng nhập của terminal là một hàng riêng, 5ilence không ghi đè, không chép.
- **Không token nào nằm ở hai nơi:** không chép `auth.json` nên câu hỏi "làm mới nơi này thì nơi kia bị đăng xuất" không còn. Bản sao Codex cũ trong kho thì báo cần đăng nhập lại (máy user đang có 0 bản).
- **Bỏ một thư mục Codex** (xoá tài khoản, đăng nhập lại cùng tài khoản, dọn lúc khởi động): xoá đăng nhập và mọi thứ khác, giữ thư mục chỉ còn junction `sessions`, `archived_sessions`.
- **Mở lại hỏng thì không tự mở phiên mới** khi lý do là tiến trình cũ còn giữ khoá hoặc không thấy file lịch sử: chờ, thử lại, rồi báo lỗi. Nay `reopenStale` và `switchCli` mở phiên mới với hầu hết lỗi, chat sẽ rời lịch sử cũ.
- **Mỗi chat ghi tài khoản theo từng AI** (chat có thể đi Claude → Codex → Claude) trong bản ghi chat; AI dùng lần đầu trong chat thì lấy mặc định của AI đó. Việc gắn với chat dùng tài khoản của chat, việc khác (danh sách model, lời commit) dùng mặc định. Đổi tài khoản của chat chỉ khi chat đó không chạy lượt: đóng tiến trình của riêng chat đó, chờ thoát, mở lại bằng tài khoản mới. Chat khác không dừng.
- **agy giữ cách hiện nay:** một tài khoản cho mọi chat, đổi thì chờ agy rảnh.
- **Hạn mức theo `AI + tài khoản`**, dựng trên bảng hạn mức ở lõi của T-415.2.
- **Không lặng lẽ đổi:** tài khoản của chat bị xoá hay đăng xuất thì lượt kế báo lỗi, user chọn.
- **Chuyển tiếp an toàn:** tới khi T-418.4 xong, nút đổi tài khoản trong Settings vẫn đổi cho mọi chat của AI đó như nay, để không có bản nào lõi và giao diện hiểu khác nhau. Trước T-418.4, chat chưa được gán tài khoản thì đi theo tài khoản đang dùng, kể cả chat đang đóng; T-418.4 mới ghi cố định cho chat cũ, một lần.

**Bỏ:** tráo `auth.json` (đổi luôn terminal); hai bản cơ sở dữ liệu Codex (chat không chung); `chatgptAuthTokens` (chỉ dành cho nội bộ OpenAI).

## Việc con

- [ ] T-418.1 Codex: mỗi tài khoản thêm có đăng nhập riêng, không đổi terminal · [chi tiết](T-418.1-codex-homes.md)
- [ ] T-418.2 Lõi: mỗi chat nhớ tài khoản của nó, chat mới lấy tài khoản mặc định · [chi tiết](T-418.2-chat-account.md) · blocked-by: T-418.1, T-415.2
- [ ] T-418.3 Lõi: hạn mức và trạng thái đăng nhập theo từng tài khoản · [chi tiết](T-418.3-limits-per-account.md) · blocked-by: T-418.2
- [ ] T-418.4 Studio: chọn tài khoản trong chat, đặt mặc định trong Settings · [chi tiết](T-418.4-studio.md) · blocked-by: T-418.3
- [ ] T-418.5 Điện thoại: thấy và đổi tài khoản của chat · [chi tiết](T-418.5-phone.md) · blocked-by: T-418.4

## Tiêu chí xong

- [ ] (user) Hai chat Codex hoặc Claude chạy cùng lúc bằng hai tài khoản thật; terminal vẫn giữ tài khoản của nó

## Nhật ký

### 2027-01-01 · thiết kế · Opus
- Một AI riêng rà thiết kế: 3 lỗi nặng, 8 vừa, 2 nhỏ; đã đưa cả vào Thiết kế chung và phạm vi các con.
