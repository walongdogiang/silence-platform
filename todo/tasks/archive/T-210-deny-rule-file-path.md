---
id: T-210
title: "Luôn từ chối" trên file chỉ chặn đúng file đó
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
depends: []
branch: fix/T-210-deny-rule-file-path
pr: 316
created: 2026-12-13
updated: 2026-12-13
---

## Ý bạn

- 👤 **Chọn:** làm T-210 tự động tới merge, rà kế hoạch bằng phản biện độc lập tối đa 3 vòng (chat "code mode", 2026-12-13).

## Mục tiêu

"Luôn từ chối" (`deny_always`) trên thẻ đọc/sửa file lưu luật chỉ chặn đúng file đó. Trước đây luật lấy thư mục chứa file, nên file ở gốc dự án (vd `.env`) thành `Read(**)`, chặn đọc cả dự án. Phát sinh T-209.

## Thiết kế

- `ruleFor(call, shellPattern, behavior)` trong `packages/core/src/permissions/rules.ts`: `deny` cho file → `Read|Edit(./<đường dẫn tương đối>)`; `allow` giữ nguyên (phủ thư mục). Lệnh shell, WebFetch, MCP không đổi.
- Không đưa luật từ chối (trả `null`) khi: chính thư mục làm việc (spec rỗng sẽ thành `Read` = chặn hết), tìm kiếm (đường dẫn thường là thư mục, luật đúng đường dẫn gần như vô dụng), tên có `* ? [ ]` (Claude Code ở terminal đọc thành mẫu glob), ngoài workspace.
- `manager.ts::askUser` dùng `ruleFor(call, pattern, "deny")` cho `deny_rule`.
- Phản biện độc lập vòng 1 tìm ra ba trường hợp `null` trên (spec rỗng, tìm kiếm, `[ ]`); đã nhận cả ba.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `vitest run src/permissions/permissions.test.ts src/delegate/delegate.test.ts -t "T-210|T-209"` → trước sửa 3 đỏ (`Read(**)` thay vì `Read(./.env)`); sau sửa xanh
- [x] Test liên quan xanh — kiểm: `vitest run src/permissions/permissions.test.ts src/delegate/delegate.test.ts src/verify/verify.test.ts` → 60 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Spec quyền ghi hành vi mới và cách gỡ luật `Read(**)` cũ — kiểm: `pnpm check:docs` → OK
- [ ] Test lõi xanh trên CI — kiểm: `ci-ok` của PR
