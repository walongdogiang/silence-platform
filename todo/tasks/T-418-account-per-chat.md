---
id: T-418
title: Mỗi chat dùng tài khoản riêng, Codex tách khỏi đăng nhập của terminal
type: feature
status: todo
phase:
area: [core, studio]
size: L
model:
effort: high
depends: []
branch:
created: 2026-12-31
updated: 2026-12-31
---

## Ý bạn

- 👤 **Hỏi:** Codex trong terminal cũng bị đổi tài khoản theo, "tại sao không tách riêng giồng claude và agy"
- 🤖 **Trả lời:** do cách làm cũ (T-227.1 tráo file đăng nhập chung), chưa thấy lý do bắt buộc.
- 👤 **Yêu cầu:** đánh giá cách tối ưu và cách các công cụ khác đang dùng.
- 🤖 **Đề xuất:** mỗi chat một tài khoản, như T3 Code và AgentsRoom; bỏ hướng chờ AI rảnh rồi đổi mọi chat.
- 👤 **Chọn:** hướng này; chat mới lấy tài khoản mặc định cố định đặt trong Settings; chưa viết code · 2026-12-31
- Nguồn: phiên `7867a346`, tách sang `74251dc0` · 2026-12-31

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

## Câu hỏi mở

- [ ] **Thử trước, trên bản sao `~/.codex`, không trên dữ liệu thật:** hai tài khoản Codex chạy cùng lúc, chat tạo bằng tài khoản này mở lại bằng tài khoản kia, cơ sở dữ liệu không hỏng. Không đạt thì báo user; riêng Codex quay về cách chờ AI rảnh rồi đổi.
- [ ] Một tài khoản có mặt ở hai nơi (terminal và thư mục riêng): token tự làm mới có làm nơi kia bị đăng xuất không?
- [ ] Tách việc con thế nào (thử Codex · lõi theo chat · hạn mức theo tài khoản · Studio · điện thoại)?
