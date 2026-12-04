---
id: T-115
title: Plan mode với Claude không hiện banner "Duyệt plan" (ExitPlanMode rỗng)
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-115-plan-submit-empty
pr: 169
created: 2026-12-05
updated: 2026-12-05
---

## Ý bạn

- 👤 **Yêu cầu:** chạy thử tay T-103.9 trên Studio thật; mọi thứ đạt trừ nộp plan từ Claude.
- 🤖 **Trả lời:** Claude Code hiện gọi `ExitPlanMode` với input `{}`, plan nằm trong file `~/.claude/plans/*.md` mà lõi đã chặn ghi; lõi chỉ coi là "đã nộp plan" khi có `markdown`.
- 👤 **Chọn:** "sửa ngay ở chat mới".
- Nguồn: chat T-103.9 (`local_2f6d30a1-d693-49f2-aca2-ef4b92220531`) · 2026-12-05; ghi chú chạy thử: side-session-notes `T-103.9-manual-test.md`

## Mục tiêu

Ở chế độ Plan, khi Claude nộp plan, Studio hiện banner **Duyệt plan** kèm nội dung plan và lượt dừng; Claude không tưởng plan đã được duyệt rồi đi sửa file.

## Phạm vi

**Làm:** lõi (`packages/core`): cho Claude ghi file plan của chính nó khi ở Plan; nộp plan rỗng vẫn tính là đã nộp, lấy nội dung từ file plan hoặc câu trả lời cuối; docs.
**Không làm:** T-112 (từ chối qua hook không dừng lượt), T-113 (Codex `submit_plan`). Studio không đổi (hợp đồng vẫn là sự kiện `plan { markdown }`).

## Đọc trước

- `packages/core/src/sessions/manager.ts` → `decideInner` (bước 2 chặn Plan; nhánh `submit_plan` cuối hàm), `toClient` (`lastAnswer`, `turn.end` lấy plan từ câu trả lời cuối).
- `packages/core/src/backends/claude/toolMap.ts` → `ExitPlanMode` → `submit_plan { markdown ← plan }`.
- `docs/security/permissions.md` dòng "Plan cũng do lõi cưỡng chế"; `docs/codemap.md` dòng Plan/Ask; `docs/frontend/composer.md` bảng chế độ (Plan).

## Tái hiện

1. Studio, Plan, Claude: nhờ lập plan sửa một file.
2. Mong đợi: banner "Duyệt plan" có nội dung plan, lượt dừng.
3. Thực tế: Claude ghi `~/.claude/plans/x.md` → lõi từ chối (Plan chỉ đọc); gọi `ExitPlanMode {}` → không có `markdown` nên lõi cho qua như tool nội bộ; không có sự kiện `plan`, không banner; SDK báo "plan đã duyệt", Claude thử ghi file và bị chặn.

Test tái hiện: `manager.test.ts` → hai test "(T-115)". Đỏ trước khi sửa: ghi file plan bị `deny`; `ExitPlanMode {}` được `allow`.

## Thiết kế

**Đã chốt (chờ cổng duyệt):**
- **Ngoại lệ hẹp cho file plan của Claude:** ở Plan, `write`/`edit` vào một file `.md` nằm **trực tiếp** trong `<thư mục Claude>/plans/` (`claudeDir` của lõi, mặc định `~/.claude`) thì lõi cho phép không hỏi, ghi audit `allow` kèm `plan_file: true`, nhớ đường dẫn trong phiên. Chỉ backend Claude. Luật deny của user vẫn thắng. File khác trong `plans/` (không phải `.md`, thư mục con) hay chỗ khác của `~/.claude` vẫn bị chặn như cũ.
- **Nộp plan rỗng vẫn là đã nộp (chỉ ở Plan):** nội dung = `markdown` nếu có → nếu không, đọc file plan đã nhớ → nếu không, câu trả lời cuối của lượt → nếu không, một dòng báo "Claude nộp plan nhưng không có nội dung". Luôn phát `plan` và từ chối với `PLAN_SUBMITTED_REASON` (lượt dừng, vẫn ở Plan). Ngoài Plan giữ như cũ.
- **Đã cân nhắc, bỏ:** chỉ lấy câu trả lời cuối (không cho ghi file plan) — Claude thường chỉ viết plan vào file, câu trả lời cuối có thể chỉ là "đã viết plan", banner sẽ trống ý.

## Kế hoạch

1. [x] Test tái hiện đỏ — `manager.test.ts` hai test "(T-115)"; `setup` nhận thêm `claudeDir` — kiểm: `npx vitest run src/sessions/manager.test.ts -t T-115` (trong `packages/core`) → 2 đỏ đúng lỗi.
2. [x] Ngoại lệ file plan — `manager.ts` → `decideInner`, sau luật deny, trước bước 2; thêm `planFile?: string` vào `Session`; hàm nhỏ kiểm đường dẫn (`path.resolve`, so thư mục cha không phân biệt hoa thường trên Windows, đuôi `.md`) — kiểm: test 1.
3. [x] Nộp plan rỗng — `manager.ts` → nhánh `submit_plan`: đọc file (`readFile`, lỗi thì bỏ qua) rồi lần lượt các nguồn ở Thiết kế — kiểm: test 1 + 2, test cũ "handing in the plan" vẫn xanh.
4. [x] Docs — `docs/security/permissions.md` (Plan: ngoại lệ file plan + nộp rỗng), `docs/codemap.md`, `docs/frontend/composer.md` (Plan) — kiểm: `npm run check:docs`.
5. [x] Kiểm toàn bộ — lõi typecheck + test, Studio tsc + vitest.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `npx vitest run src/sessions/manager.test.ts -t T-115` → trước: 2 đỏ; sau: `manager.test.ts` 29 pass
- [x] Lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` → sạch; `npm test --workspace @silence/core` → 312 pass, 6 skip
- [x] Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → sạch; `npm test --workspace @silence/studio` → 377 pass
- [x] Docs cập nhật (`permissions.md`, `codemap.md`, `composer.md`), check xanh — kiểm: `npm run check:docs` → OK 29 file
- [ ] (user) Studio thật: Plan → nhờ Claude lập plan → banner "Duyệt plan" hiện nội dung plan → Duyệt → Claude sửa file.

## Nhật ký

### 2026-12-05 · bước 1 · Opus
- Phát hiện: `node_modules` bị chặn đọc (`permissions.deny`) nên không xem được kiểu input `ExitPlanMode` của SDK; thiết kế chịu được cả input có `plan` lẫn `{}`.
- Bước kế: cổng duyệt, rồi bước 2.

### 2026-12-05 · bước 2–5 · Opus
- Quyết định: chữ dự phòng khi plan không có nội dung là tiếng Việt (hiện trên banner).
- Quyết định: ngoài Plan, `submit_plan` có `markdown` vẫn phát `plan` như cũ, không từ chối.
