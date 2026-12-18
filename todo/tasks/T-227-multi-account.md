---
id: T-227
title: Nhiều tài khoản Claude / Codex / agy, bấm để đổi
type: feature
status: todo
phase:
area: [core, studio, docs]
size: L
model: opus
model-build: sonnet
depends: []
branch:
pr:
created: 2026-12-18
updated: 2026-12-18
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

**Làm:**
- Kho tài khoản của Studio (lõi), mã hoá (vd Electron `safeStorage` / DPAPI); Studio không bao giờ thấy mật khẩu.
- Chọn tài khoản = hoán đổi chỗ đăng nhập của CLI: **lưu ngược** bản đang dùng về mục của tài khoản cũ rồi mới đặt bản mới; **chỉ đổi khi CLI đó rảnh** (tiến trình chat Claude sống lâu, giữ token trong bộ nhớ, có thể ghi đè), lượt kế mở lại phiên (resume).
- Thêm tài khoản: mở terminal chạy lệnh đăng nhập của CLI, xong thì cất vào kho.
- Nút "Đổi tài khoản" trên dải hết quota (T-103.7); quota hiện theo AI → cân nhắc theo tài khoản.
- agy là bước cuối: thử không được thì tab agy ghi "chưa hỗ trợ", Claude / Codex vẫn chạy.

**Không làm:** chọn tài khoản riêng cho từng chat (một CLI chỉ có một chỗ đăng nhập dùng tại một lúc); tự làm luồng OAuth thay CLI; đưa token qua biến môi trường (ADR 0004 Decision 6 chặn).

## Bối cảnh

- Chỗ đăng nhập trên máy user (kiểm tên, không đọc nội dung, 2026-12-18): Claude `~/.claude/.credentials.json`; Codex `~/.codex/auth.json`; agy **Windows Credential Manager** mục `gemini:antigravity-unified` (không phải file; có file trống `~/.gemini/antigravity-unified-session`). macOS khác (Keychain) — chưa xét.
- Đổi CLI giữa chat + gửi lại cả chat khi không resume được: T-103.5 (`todo/tasks/archive/T-103-multi-ai/T-103.5-switch-cli.md`). Dải hết quota: T-103.7.
- Lõi chặn biến đổi nguồn đăng nhập: `packages/core/src/backends/claude/env.ts` (`AUTH_VARS`), kiểm gói thuê bao `SUBSCRIPTION_KEY_SOURCE`.
- Đụng `docs/security/` (cất bí mật) → cần user duyệt ở cổng.
- ⚠️ Điều khoản dùng nhiều tài khoản thuê bao: chưa tra; user gõ `/search-claude` nếu cần.

## Phép thử tay (2026-12-18)

**Codex 0.178.0, 2 tài khoản ChatGPT free: đạt.**
- Đổi bằng chép `~/.codex/auth.json` (lưu ngược bản đang dùng trước) A → B → A: mỗi lần `codex exec resume <thread>` làm tiếp đúng chat tạo bằng A (nhớ đúng chữ đã dặn), không lỗi 401.
- **Ràng buộc 1 — thêm tài khoản trong thư mục trống:** `codex login` chạy trên `~/.codex` đang có token khác thì **huỷ token cũ trên máy chủ** (lần sau dùng bản A đã cất → `401 token_revoked`). Đăng nhập với `CODEX_HOME=<thư mục trống>` rồi chép `auth.json` vào kho thì không huỷ gì. → Nút "Thêm tài khoản" phải làm vậy.
- **Ràng buộc 2 — lưu ngược trước mỗi lần đổi:** token tự làm mới, `last_refresh` đổi; bản trong kho cũ dần nếu không chép lại.
- `codex login --device-auth` cần user bật "đăng nhập bằng mã thiết bị" trong cài đặt bảo mật ChatGPT; luồng trình duyệt thường không cần. Trình duyệt đã đăng nhập sẵn thì tự vào tài khoản đó → thêm tài khoản khác cần cửa sổ ẩn danh hoặc chọn tài khoản.
- Script đã dùng (ngoài repo, scratchpad): sao/đổi `auth.json` + `codex exec resume`; nhận tài khoản bằng `tokens.account_id` / email trong `id_token`, không in bí mật.

**Claude:** user chưa cần nhiều tài khoản Claude → chưa thử. Phát hiện thêm: ngoài `.credentials.json`, Claude ghi tài khoản (email, org) vào `~/.claude.json` → `oauthAccount`; khi thử phải xem có cần đổi cả mục này không. `claude auth logout` có thể huỷ token (suy đoán, như Codex).

**agy:** chưa thử.

## Câu hỏi mở

- [x] (user, chặn) Phép thử Codex — đạt với 2 ràng buộc ở trên (2026-12-18).
- [ ] Phép thử agy: cất/đặt lại mục Credential Manager `gemini:antigravity-unified`, thêm tài khoản thứ hai, làm tiếp chat cũ.
- [ ] Phạm vi: Claude làm sau (user chưa cần) hay vẫn làm cùng?
- [ ] Size L → tách con khi bắt đầu (gợi ý: phép thử + thiết kế kho · lõi Claude/Codex · Studio Settings + dải quota · agy).
