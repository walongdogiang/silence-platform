---
id: T-243
title: Rà các cờ nhận mẫu còn lại của cờ ngắn dính (ghi chú "Còn hở" của T-241)
type: docs
status: done
phase: verify
area: [core, docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: docs/T-243-glued-options
pr: 373
created: 2026-12-21
updated: 2026-12-21
---

## Ý bạn

- 👤 **Chọn:** làm T-243 bằng /work; ở plan mode chọn phương án "chỉ sửa docs + test, không đổi code chặn lệnh".
- 🤖 **Đề xuất:** rà code thì hầu hết cờ trong ghi chú không phải lỗi thật; sửa ghi chú cho đúng và chốt hành vi bằng corpus.
- Nguồn: chat /work T-243 · 2026-12-21

## Mục tiêu

Ghi chú "Còn hở" của T-241 nói `grep -E/…`, `rg -g/…`, `tar -T/…`, `awk -v` bị hỏi thừa. Xong thì docs nói đúng từng cờ và corpus chốt hành vi hiện tại.

## Phạm vi

**Làm:** docs `docs/security/permissions.md`, 3 dòng corpus, một câu comment trên `GLUED_NOT_PATH`.
**Không làm:** đổi logic `gluedValue`; thêm cờ vào `GLUED_NOT_PATH`.

## Bối cảnh

- `grep -E` không nhận giá trị dính.
- `tar -T/-C/-X` là đường dẫn thật: hỏi ngoài workspace là đúng.
- `rg -g` giữ ngoài bảng để `rg -g.env` còn `SECRET_READ`; chỉ hỏi thừa khi mẫu bắt đầu bằng `/` hoặc `~`.
- `awk -v OFS=/` hỏi vì luật tách `=` của T-238, không phải cờ dính.

## Kế hoạch

1. [x] Corpus: 3 dòng (`tar -T`, `rg -g.env`, `rg -g*.ts`)
2. [x] Comment trên `GLUED_NOT_PATH`
3. [x] Docs: thay câu "Còn hở"; sửa câu sai "`rg -g.env*` thành `SECRET_READ`"

## Tiêu chí xong

- [x] 3 dòng corpus đúng tầng và mã — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → 36 pass
- [x] Không đổi logic chặn lệnh — kiểm: `git diff origin/main -- packages/core/src` → chỉ dòng comment
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Docs đúng — kiểm: `pnpm check:docs` → OK 32 file
- [ ] `ci-ok` xanh trên PR

## Phát sinh

- `.env*` (có dấu `*`) không khớp `secret_patterns` (chỉ `.env` và `.env.*`), nên glob như `rg -g.env*` hay `rg -g .env*` không báo `SECRET_READ`: có từ trước, chưa sửa.
- `awk -v OFS=/`: luật tách `=` coi `/` đơn lẻ là đường dẫn gốc nên hỏi thừa; awk chưa phân loại nên đằng nào cũng hỏi.

## Nhật ký

### 2026-12-21 · đóng việc · Sonnet
- Quyết định: user chọn thêm cả hai phát sinh vào Later: T-244 (`awk -v`), T-245 (`.env*`).

### 2026-12-21 · bước 3 · Sonnet
- Phát hiện: `rg -g.env*` thực ra tự chạy, ghi chú T-241 sai; dòng corpus đổi thành `rg -g.env`.
