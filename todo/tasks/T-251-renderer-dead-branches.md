---
id: T-251
title: Dọn nhánh renderer chỉ Engine Rust dùng
type: chore
status: in-progress
phase: verify
area: [studio]
size: M
model: opus
model-build: sonnet
depends: []
branch: chore/T-251-renderer-dead-branches
pr:
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 🤖 **Đề xuất:** dọn các nhánh renderer chỉ Engine Rust (đã xoá ở T-035) dùng, gom từ Phát sinh T-250.
- 👤 **Yêu cầu:** chạy việc tự động tới merge, chỉ hỏi khi là quyết định sản phẩm (công tắc "Name chats automatically", khối SVG `VisualBlock`).
- Nguồn: phiên điều phối 7 việc song song (`local_162f22e4-b274-411d-b59c-13465e0db99a`) · 2026-12-22

## Mục tiêu

Renderer không còn code cho tình huống lõi TS không bao giờ tạo ra (mã lỗi, nút, trường của Engine Rust), để người đọc code và spec không tưởng các nhánh đó còn chạy. Hành vi user thấy không đổi, trừ hai quyết định sản phẩm ở **Thiết kế**.

## Phạm vi

**Làm:** `errorCopy.ts` + `ErrorCard` (mã `PROVIDER_*`/`CLI_*`/`NETWORK`/`TIMEOUT`, nút "Choose another model" chỉ các mã đó bật); `DiffCard`/`DiffPane` (Apply/Reject, Undo, trường `applied` ở renderer); nhánh `hosts` của thẻ quyền (`PermissionCard.tsx` phần `EngineCard`, `permissionUi.ts`, `risk.hosts` ở protocol); `supportsImages`/`IMAGES_MIN_PROTOCOL`; `mode`/`model` của `session.context` (renderer + protocol); spec `docs/frontend/` + rule `frontend-composer.md`.
**Không làm:** gỡ cả `EngineCard` (T-219 sẽ sửa `PermissionCard.tsx`; ghi Phát sinh); ánh xạ mã lỗi lõi (`auth_required`, `rate_limited`…) sang lời riêng (tính năng mới, ghi Phát sinh); đổi lõi.

## Đọc trước

- Mã lỗi lõi gửi: `packages/core/src/backends/types.ts::BackendErrorCode`, `sessions/manager.ts` (`case "error"` ~L3411, `worktree_split_failed` ~L1592). Renderer chỉ có lời riêng cho `quota_exhausted`.
- Diff: lõi luôn gửi `diff{applied:true}` (`manager.ts` ~L3257). `App.tsx` không truyền `onApplyDiff`/`onRejectDiff`/`onSwitchModel` cho `ChatPane`, không truyền `onApply`/`onReject` cho `DiffPane` → Apply/Reject/Undo/Choose another model không bao giờ hiện.
- Quyền: lõi luôn gửi `risk.level` → luôn `CoreCard`; không chỗ nào trong lõi đặt `risk.hosts`.
- `session.context`: `SessionManager.context` chỉ đọc `session_id`.
- `supportsImages`: chỉ được import ở `App.tsx`, không gọi.
- Spec: `docs/frontend/chat.md` (Lỗi trong lượt, Thẻ Diff, Card xin quyền dạng C/B, Hình minh hoạ, Chat trên lõi TS), `composer.md` (ảnh, context), `layout.md` (Settings → Trò chuyện), `chat-markdown-roadmap.md`; rule `.claude/rules/frontend-composer.md`.

## Thiết kế

- **Mã lỗi:** bỏ `CODES`/`SWITCHABLE`, các khoá `err.PROVIDER_*`/`err.CLI_*`/`err.NETWORK`/`err.TIMEOUT` và `err.switchModel`, trường `canSwitchModel` + prop `onSwitchModel` (`ErrorCard`, `ChatPane`). Type `ErrorCode` (protocol + bản sao renderer) đổi sang mã lõi thật gửi (`BackendErrorCode` + `worktree_split_failed`). Bỏ `UNKNOWN` và `ErrorInfo.status` (lõi không gửi; lỗi không mã thì lõi gửi không có `error`). Chat cũ thời Engine còn lưu mã cũ → hiện thẻ chung (chấp nhận).
- **Diff:** `DiffCard` luôn hiện chân "✓ Applied" (+ dòng "Already merged into…"), bỏ `onApply`/`onReject`, Undo, chân Reject/Apply; `DiffPane` bỏ hai nút. Bỏ `applied` khỏi `models.Diff` và chỗ ánh xạ ở `App.tsx`; protocol/sự kiện vẫn giữ `applied?` (lõi còn gửi). Khoá `diff.undo` (trình sửa ảnh mượn làm aria-label → chuyển sang khoá mới `ie.undo`), `diff.undoTip`, `common.apply`, `common.reject` bỏ.
- **Hosts:** bỏ khối hosts trong `EngineCard`, `permHosts`/`hostsText`, nhánh host của `scopeLabels`, `r.hosts` trong `permLayout`, vòng `risk.hosts` trong `permMarks`, khoá `perm.hostsLabel`/`perm.allowHost*`, CSS `.perm-hosts` (giữ `.perm-hosts-label` vì dòng "blocked" của thẻ leo thang dùng), mức tô `net` của `PermMark` + `.perm-mark-net`, trường `hosts` ở `PermissionRisk` (protocol + renderer).
- **Ảnh:** bỏ `IMAGES_MIN_PROTOCOL`, `supportsImages`, test của nó, import ở `App.tsx`.
- **Context:** `session.context` chỉ gửi `{ session_id }`; `SessionContextParams` bỏ `mode`/`model`; giữ nguyên deps `[mode, model]` của effect để thời điểm làm mới không đổi.
- **Quyết định sản phẩm (hỏi user):** công tắc "Name chats automatically" và khối `VisualBlock` — kết quả ghi ở **Câu hỏi mở**.

## Câu hỏi mở

- [x] Công tắc Settings → Chat → "Name chats automatically": **gỡ** (user chọn 2026-12-22; không còn tác dụng).
- [x] `VisualBlock` (vẽ khối ```svg): **giữ** (user chọn 2026-12-22; model vẫn tự viết khối svg khi được nhờ vẽ). Chỉ sửa spec cho khỏi nhắc `SYSTEM` của Engine như đang chạy.

## Kế hoạch

1. [x] Mã lỗi: `errorCopy.ts`, `ErrorCard.tsx`, `ChatPane.tsx` (prop `onSwitchModel`), `i18n.ts`, `types.ts::ErrorCode`, `protocol/src/index.ts::ErrorCode`; test `errorCopy.test.ts`, `cardButtons.test.tsx`. Kiểm: tsc Studio + vitest 2 file.
2. [x] Diff: `DiffCard.tsx`, `DiffPane.tsx`, `ChatPane.tsx` (`onApplyDiff`/`onRejectDiff`), `models.ts::Diff`, `App.tsx` (~L1128), `i18n.ts`; test có `onApplyDiff`/`onApply` (ChatPane.turns, RunIndicator, LessonDialog, VerifyCard, langSweep, DiffCard, cardButtons, chatDiff). Kiểm: tsc + các test đó.
3. [x] Hosts: `PermissionCard.tsx` (chỉ khối hosts + import + câu chú thích đầu), `permissionUi.ts`, `types.ts`, `protocol` `PermissionRisk.hosts`, `i18n.ts`, `styles.css`; `permissionUi.test.ts`. Kiểm: tsc + test.
4. [x] Ảnh + context: `pastedImages.ts`, `pastedImages.test.ts`, `App.tsx` (import, `session.context`), protocol `SessionContextParams`. Kiểm: tsc + test; protocol không có typecheck riêng (không package nào import) → đọc diff; `pnpm --filter @silence/core typecheck`.
5. [x] Hai quyết định sản phẩm theo câu trả lời: gỡ công tắc = `ChatSection.tsx`, `prefs.ts` (+test), `settingsIndex.ts`, `i18n.ts`, `App.tsx` (điều kiện tiêu đề). Kiểm: tsc + `prefs.test.ts`.
6. [x] Docs + rule: các file ở **Đọc trước**, `.claude/rules/security-permissions.md` (chỉ chữ `risk.hosts`, không đổi luật chặn nên không chạy toàn bộ test lõi ở máy); `docs/codemap.md` nếu nhắc tên đã bỏ. Kiểm: `pnpm check:docs`, `pnpm check:rules`.
7. [x] Toàn bộ vitest Studio + grep sạch tên đã bỏ.

## Tiêu chí xong

- [x] Renderer không còn `PROVIDER_`, `CLI_AUTH|CLI_LIMIT|CLI_NOT_FOUND`, `canSwitchModel`, `onApplyDiff`, `onRejectDiff`, `supportsImages`, `IMAGES_MIN_PROTOCOL`, `permHosts`, `hostsText`, `perm.hostsLabel` — kiểm: `rg` trên `apps/studio/src` rỗng → 0 dòng (kể cả `autoTitle`, `err.NETWORK`, `err.TIMEOUT`)
- [x] Protocol không còn `hosts?` ở `PermissionRisk`, `mode`/`model` ở `SessionContextParams`, mã Engine trong `ErrorCode` — kiểm: đọc diff (protocol không có typecheck riêng) + `pnpm --filter @silence/core typecheck` → xanh
- [x] Typecheck Studio xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → exit 0
- [x] Vitest Studio xanh — kiểm: `pnpm --filter @silence/studio test` → 650 pass, 1 đỏ (`cardButtons` tra thẻ theo vị trí) → sửa tra theo tên, chạy lại file → 6 pass
- [x] Hai quyết định sản phẩm làm theo lựa chọn của user — kiểm: diff `ChatSection.tsx` (gỡ dòng `chat-title`), `VisualBlock.tsx` không đổi
- [x] Spec + rule khớp code — kiểm: `pnpm check:docs` → OK 32 file; `pnpm check:rules` → OK 6 rule
- [ ] Test lõi xanh — kiểm: `ci-ok` của PR
- [ ] (user) Mở Studio: thẻ diff hiện "✓ Applied", thẻ lỗi không có nút lạ, Settings → Chat đúng theo lựa chọn

## Phát sinh

- Gỡ cả `EngineCard` + `onAllow`/`PermScope`/`scopeLabels`/`tierBadge`/`permEscalation` trong `PermissionCard.tsx`/`permissionUi.ts` (lõi luôn gửi `risk.level`); làm sau T-219 để khỏi đụng nhau.
- Lời riêng cho mã lỗi lõi (`auth_required` → hướng dẫn đăng nhập, `rate_limited`/`overloaded` → chờ rồi thử lại): hiện mọi mã này ra thẻ chung.

## Nhật ký

### 2026-12-22 · build · Opus
- Quyết định: user chọn gỡ công tắc tên chat, giữ `VisualBlock` (hỏi một lần, đúng khuyến nghị).
- Phản biện độc lập (1 vòng, agent không thấy kết luận): xác nhận mọi nhận định; vá 6 lỗ — `diff.undo` còn dùng ở `ImageEditor`, sót `PermMark "net"`/CSS/test hosts, `UNKNOWN`/`status` chỉ còn ở chat cũ, protocol không có typecheck, sót 2 rule, sót test `langSweep`/`cardButtons`. Vòng 2 không cần: các lỗ đều là sót chỗ sửa, không đổi thiết kế.
- Phát hiện: tsc Studio không bật `noUnusedLocals` → import thừa (`Switch`) không báo, phải tự rà.
