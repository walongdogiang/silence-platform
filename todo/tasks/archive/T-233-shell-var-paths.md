---
id: T-233
title: Đường dẫn đặt qua biến shell bị coi như nằm trong workspace
type: fix
status: done
phase:
area: [core, docs]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-350-dir-read-shell-vars
pr:
created: 2026-12-19
updated: 2026-12-26
---

## Ý bạn

- 👤 **Chọn:** thêm thành việc riêng hai chỗ còn mở sau T-226; đây là chỗ thứ hai.
- 🤖 **Cảnh báo:** `$d='C:\\ngoai'; Set-Content $d\\x y` — phép gán bị bỏ qua và `$d\\x` được tính theo workspace, nên ghi ra ngoài (kể cả vào thư mục chat, chặn cứng ở T-226) không bị gắn `FS_OUTSIDE_WS` / `POLICY_TAMPER`. Lỗ có sẵn với mọi đường dẫn ngoài, không riêng thư mục chat.
- Nguồn: chat T-226 · 2026-12-19

## Mục tiêu

Đường dẫn bắt đầu bằng biến shell (`$d\\x`, `$base/x`) được coi là không xác định: lệnh ghi/xoá ra thẻ hỏi (hoặc chặn cứng nếu đoán được là thư mục chat), thay vì tự chạy.

## Phạm vi

> **Cập nhật sau T-235:** `resolvePath` đã trả `null` cho mọi đường dẫn bắt đầu bằng `$` (trừ `$PWD`), nên `$d\x` và `$base/x` đã xong. Còn lại cho việc này: biến trần không có dấu `/` hay `\` (`Set-Content $d y`, `looksLikePath` không coi là đường dẫn), biến giữa đường dẫn (`src/$X/…`), và theo dõi phép gán `$d='C:\x'`.

**Làm:**
- ~~`risk/classify.ts::resolvePath`: đường dẫn bắt đầu bằng `$` ... trả `null`~~ (T-235 đã làm). Cân nhắc đọc: có thể gây thêm thẻ hỏi cho `cd $dir`, `Get-Content $f`; chọn mức nào là **quyết định sản phẩm** (hỏi user, khuyến nghị: chỉ ghi/xoá).
- Ca mới trong `corpus.yaml` (an toàn + tấn công: `$d='C:\\x'; Set-Content $d\\y z`), test, `docs/security/permissions.md` (xoá dòng "chưa chặn" ở mục Thư mục chat), `risk-catalog.md`.

**Không làm:** chạy shell thật để giải biến; chỉ đoán theo chữ.

## Đọc trước

- `packages/core/src/risk/classify.ts` → `resolvePath`, vòng gán `VAR=value` (~dòng 648), `looksLikePath`.
- `packages/core/policy/corpus.yaml` (có `rm -rf $TARGET` → `UNPARSED`).
- `.claude/rules/security-permissions.md`.

## Tiêu chí xong

- [x] Lệnh ghi/xoá qua biến trần, biến giữa đường dẫn, biến gán trong lệnh: hỏi; lệnh đọc giữ như cũ — kiểm: `corpus.yaml`, `risk/secretTrees.test.ts` xanh
- [x] Số thẻ hỏi thêm trên lệnh thật dưới 1% — kiểm: 28.428 lệnh của agent → phần T-233 thêm 0 thẻ
- [ ] (CI) Toàn bộ test lõi xanh

## Nhật ký

### 2026-12-26 · làm chung PR với T-350 · Opus
- Phát hiện: T-315 đã bịt gần hết (`Set-Content $d y`, `cp a src/$X/b` đã hỏi `WRITE_UNCLEAR`). Phần còn lại là thư mục ra của lệnh build (`tsc --outDir $X`).
- Quyết định (user): chỉ hỏi khi ghi hoặc xoá.
