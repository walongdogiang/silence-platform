---
id: T-161
title: Lệnh nguy hiểm không còn nút "Luôn cho phép" (never_remember)
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: opus
depends: []
branch: fix/T-161-never-remember
pr: 269
created: 2026-12-09
updated: 2026-12-10
---

## Mục tiêu

`never_remember` trong `packages/core/policy/default_policy.yaml` (xoá, git huỷ thay đổi, secrets, ngoài workspace, inline/dynamic, taint…) không được lõi TS dùng: thẻ hỏi vẫn có "Luôn cho phép", và một luật allow (lưu từ thẻ hay tự viết trong settings) cho các lệnh đó chạy không hỏi. `docs/security/permissions.md` nói ngược lại. Phát sinh từ T-152.1.

## Thiết kế

Quyết định (user cho tự làm, 2026-12-10): theo đúng spec, không đổi danh sách mã.

- `askUser` (`sessions/manager.ts`): verdict `neverRemember()` thì không có `allow_rule` → Studio không hiện "Luôn cho phép"; trả `allow_always` cũng chỉ là `allow_once`, không lưu gì.
- `decideInner`: luật allow không phủ verdict `neverRemember()` (như đã không phủ lệnh đỏ). Luật deny/ask vẫn áp. Bypass không đổi (theo bảng chế độ).
- Lệnh verify của repo giữ nguyên: "Luôn cho phép" ở đó duyệt đúng một lệnh nguyên văn (đổi lệnh là hỏi lại), không phải mẫu; nhiều lệnh verify là `node -e …` (INLINE_CODE), áp luật này sẽ hỏi mỗi lượt.
- Studio không cần sửa: nút "Luôn cho phép" đã chỉ hiện khi có `risk.allow_rule`.

Đã cân nhắc, bỏ: áp `never_remember` cho cả verify (hỏi mỗi lượt với lệnh `node -e`, đổi sang mẫu khác là việc riêng).

Ảnh hưởng thấy được: trong lượt đã nhận nội dung từ mạng/MCP (taint), lệnh như `pnpm test` hỏi lại dù có luật allow — đúng spec; taint hết khi sang lượt mới (T-162).

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/permissions/permissions.test.ts` → đỏ (không có thẻ hỏi cho `rm notes.txt` khi có `Bash(rm:*)`), sau sửa 27 pass
- [x] Test liên quan xanh — kiểm: vitest `permissions`, `verify`, `delegate`, `risk` → 78 pass
- [x] typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Spec cập nhật — kiểm: `pnpm check:docs`
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR

## Phát sinh

- "Luôn cho phép" theo tiền tố lệnh chỉ trong lượt/chat (ý tưởng ShanFlow ghi ở dòng việc): chưa làm, cần quyết định sản phẩm.
- Mục "Card hỏi" trong `docs/security/permissions.md` còn tả Engine Rust cũ (bốn nút, `scope` session/workspace, `.silence/permissions.json`); lõi TS lưu luật vào `.claude/settings.local.json`. Cần viết lại theo lõi TS.
