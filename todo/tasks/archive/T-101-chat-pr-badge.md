---
id: T-101
title: Huy hiệu PR gắn vào từng chat ở thanh bên Studio
type: feature
status: done
phase: verify
area: [studio, core]
size: M
model: opus
model-build:
depends: []
branch: feat/T-101-chat-pr-badge
pr: 296
created: 2026-11-30
updated: 2026-12-12
---

## Ý bạn

- 👤 **Hỏi:** icon tím / xanh lá cạnh chat trong thanh bên Claude desktop là gì (trạng thái PR: tím = đã merge, xanh lá = đang mở, kèm số PR và "Conflict" khi hover).
- 👤 **Muốn:** "giao diện hóa để user nhìn thấy và thuận tiện theo dõi như claude desktop"; tận dụng Claude CLI, CLI không có thì 5ilence tự viết; tham khảo cách desktop xử lý.
- 🤖 **Trả lời:** chưa có dữ kiện CLI có tính năng này hay không; cần tra bằng `/search-claude` ở pha design.
- Chat gốc: phiên cb6daf27 · 2026-11-30

## Mục tiêu

Mỗi chat trong thanh bên Studio hiện huy hiệu PR mà chat đó tạo ra hoặc gắn vào: số PR, trạng thái (mở / nháp / xung đột / CI đỏ / đã merge / đã đóng), nhiều PR thì hiện số đếm; hover ra danh sách PR (tiêu đề, repo, +/-), bấm mở PR trên GitHub. Chỉ **xem**, không tự sửa (tự sửa là T-009).

## Phạm vi sơ bộ

- **Pha design, tra trước (user gõ):** `/search-claude pull request status session sidebar desktop CLI` — CLI có lưu PR gắn với phiên không (transcript, `/ship`, `/steward`), desktop gắn PR vào chat ra sao. Chép khối "Claude làm gì + link" vào đây.
- **Đã biết (có link):** CLI có `/ship`, `/steward` nhưng không theo dõi được trên Windows native ([đối chiếu](../../../docs/adapters/desktop-parity.md), mục T-009).
- **Quan sát (chưa có tài liệu):** desktop cho agent các công cụ gắn PR vào phiên (`bind_pr`), đọc trạng thái (`get_status`), bật theo dõi CI; tức là PR gắn với **phiên**, không suy từ nhánh. Cần kiểm lại khi tra.
- Hướng nếu CLI không có: lõi phát hiện PR khi agent chạy `gh pr create` (hoặc nhánh của worktree có PR), gắn vào chat; poll `gh pr view --json state,mergeable,statusCheckRollup`, không gọi model.
- Liên quan: T-009 (theo dõi PR + tự sửa, [ADR 0003](../../../docs/adr/0003-pr-watch.md): chủ của Watch là PR, chat là nơi xem `linked_sessions`), T-019 (bảng Việc có cột PR/CI). Huy hiệu nên dùng chung nguồn trạng thái PR với T-009 để không poll hai lần.

## Đọc trước

- Lõi: `packages/core/src/sessions/manager.ts` → `toClient` (case `tool.start`/`tool.end`, tên tool đã chuẩn hoá `shell` + `args.command` cho cả 3 CLI), `finishTurn`, `delete`, `prune`; `packages/core/src/core.ts` (đăng ký RPC, mẫu `fs.watch` giữ `ctx.notify`).
- Studio: `apps/studio/src/main/index.ts` (`onNotification` chuyển `fs.changed`), `main/coreRoute.ts` (`PASS`), `renderer/components/ChatHistoryPanel.tsx` → `row()`, `components/chatMenu.tsx` (`ChatMenu`), `theme/tokens.css`.
- Rule: `.claude/rules/protocol.md`, `.claude/rules/frontend-shell.md`.

## Bối cảnh

- [ADR 0003](../../../docs/adr/0003-pr-watch.md): chủ của theo dõi là **PR**, chat chỉ là nơi xem (`linked_sessions`); monitor không gọi model. T-101 làm phần "xem" theo đúng mô hình đó để T-009 (tự sửa) dùng lại sổ PR.
- Tra tài liệu Claude (`/search-claude`) **không cần**: theo hướng đa CLI (memory harness 2026-12-04, "CLI nào thiếu thì lõi bù"), bản này nằm ở lõi và chạy như nhau cho Claude, Codex, agy, không dựa vào tính năng riêng của Claude CLI.

## Thiết kế

### Gắn PR vào chat — chọn (a)

- **(a) Lõi bắt URL PR từ lệnh tạo PR của chính chat** *(chọn)*: khi một lệnh shell có `gh pr create` (hoặc tool MCP có tên kiểu `create_pull_request`) kết thúc, lấy URL `https://github.com/<owner>/<repo>/pull/<n>` **đầu tiên** trong output và gắn vào chat. Không cần lệnh thành công: `gh pr create` khi PR đã có in "already exists: <url>" rồi thoát 1 — vẫn gắn (chat đang làm trên PR đó). Ưu: chính xác, chạy cho cả 3 CLI, không poll để dò. Nhược: PR user tạo ngoài chat không có huy hiệu.
- (b) Theo nhánh của thư mục chat (`gh pr list --head`): bắt cả PR tạo ngoài chat, nhưng mọi chat ở thư mục chính dùng chung nhánh sẽ cùng hiện PR, chat đổi nhánh thì PR nhảy theo → sai. Bỏ.
- (c) (a) + nút "Gắn PR…" tay: thêm UI và ô nhập; để sau nếu thiếu.

### Trạng thái PR

- Sổ PR ở lõi, khoá theo URL: `{ url, repo, number, title, state, draft, mergeable, checks, additions, deletions, sessions[], linked_at, checked_at, error? }`, lưu `prs.json` trong thư mục dữ liệu lõi (ghi tạm rồi rename). `checks` rút gọn từ `statusCheckRollup`: `pass | fail | pending | none`.
- Đọc bằng `gh pr view <url> --json number,title,state,isDraft,mergeable,statusCheckRollup,additions,deletions` (execFile, mảng tham số, không shell, `windowsHide`, timeout 20s, `GH_PROMPT_DISABLED=1`). Không gọi model, chỉ đọc.
- Khi nào đọc: ngay khi gắn; khi một lượt của chat có PR kết thúc (agent có thể vừa push/merge); định kỳ 60s **chỉ PR còn mở** và chỉ khi có client đã gọi `pr.list` (Studio đang chạy). Merged/closed thôi đọc. Đọc lần lượt từng PR, lượt trước chưa xong thì bỏ lượt sau.
- `gh` không có / chưa đăng nhập / lỗi mạng: giữ ảnh chụp cũ, ghi `error`; `gh` không có thì 10 phút mới thử lại.
- Xoá chat (`session.delete`, `session.prune`): gỡ id khỏi `sessions[]`; PR không còn chat nào thì xoá khỏi sổ. Fork không mang PR theo.

### Protocol

- `PrInfo` (như trên), RPC `pr.list` → `{ prs: PrInfo[] }` (đăng ký người nhận thông báo), thông báo `pr.changed` `{ prs: PrInfo[] }` (cả danh sách, nhỏ). Chỉ client local (không vào `REMOTE_ALLOW`). `PROTOCOL_VERSION` 0.1.26.
- Studio main: thêm `pr.list` vào `PASS`; chuyển `pr.changed` cho renderer dạng `{ pr_changed: … }`.

### Hiển thị ở danh sách chat (cột lịch sử)

- Huy hiệu nằm giữa tiêu đề và giờ: icon + `#123`. Một trạng thái hiển thị cho mỗi PR (thứ tự): Đã merge (tím, `GitMerge`) · Đã đóng (xám, `GitPullRequestClosed`) · Xung đột (đỏ) · CI đỏ (đỏ) · Nháp (xám, `GitPullRequestDraft`) · CI đang chạy / Đang mở (xanh lá, `GitPullRequest`).
- Nhiều PR: hiện PR cần chú ý nhất (xung đột/CI đỏ > mở > merged > đóng; hoà thì PR gắn sau) kèm `+n`.
- Tooltip (một dòng, `TooltipLayer`): `#123 Tiêu đề · owner/repo · Xung đột · +40 −3`; nhiều PR: "n PR · bấm để xem".
- Bấm: 1 PR → mở trên GitHub (`openExternal`, main kiểm URL); nhiều PR → `ChatMenu` liệt kê từng PR (icon, #số, tiêu đề, trạng thái), chọn để mở. Bấm huy hiệu không mở chat.
- Màu: token mới `--pr-merged` (tím, bản dark + light); còn lại dùng `--success`, `--error`, `--text-muted`.
- Logic trạng thái là hàm thuần `renderer/prBadge.ts` (có test).

### Sửa sau phản biện độc lập (v2, 2026-12-12) — thay các điểm tương ứng ở trên

- Studio **main** gọi `pr.list` trong `onUp` (mỗi lần lõi khởi động, kể cả tự khởi động lại) và chuyển `pr.changed` cho renderer dạng `{ pr_changed }`; renderer cũng gọi `pr.list` (qua `PASS`) khi `coreOn` để lấy danh sách lúc tải lại. Lý do: `fs.watch` chỉ giữ `ctx.notify` cuối, lõi restart thì không ai đăng ký lại.
- `tool.end` không mang lệnh: thêm map `callId → command` trong session (điền ở `tool.start` khi tên `shell`, xoá ở `tool.end`), gọi `createdPr(command, output)`. Lệnh `gh pr create` chạy nền không in URL → không bắt (chấp nhận, ghi docs).
- Chat đổi id (reopen thất bại, App.tsx tạo session mới): trong `core.ts` bọc `session.create`, `reopen_session_id` có mà `reopened === false` → `prs.rename(cũ, mới)`.
- Nhịp đọc theo `docs/pr-watch.md` → Monitor: 60 s khi CI đang chạy / mergeable `UNKNOWN` / lỗi đọc; 5 phút khi rảnh; 15 phút sau 24 giờ không đổi. Bỏ luật riêng "gh không có thì 10 phút".
- Cắt: khớp tool MCP tạo PR (repo này luôn dùng `gh pr create`); `ChatMenu` cho nhiều PR — thay bằng: bấm mở PR cần chú ý nhất, tooltip một dòng liệt kê `#13 Xung đột · #12 Đã merge`.
- ADR 0003 / `docs/pr-watch.md`: ghi rằng sổ `pr.*` (`prs.json`) là lớp ảnh chụp chỉ-xem; T-009 dựng Watch trên nó (Watch giữ theo dõi kể cả khi chat bị xoá). Không đổi tên sang `watch.*` lúc này.

## Kế hoạch

- [x] 1. Protocol `PrInfo`/`PrListResult`, 0.1.26; bản sao `renderer/types.ts`.
- [x] 2. Lõi `github/prs.ts` (`createdPr`, `rollupChecks`, `parseView`, `PrWatch`) + `prs.test.ts`.
- [x] 3. `manager.ts` (`prCommands`, `linkPr`, `turnEnded` ở `finishTurn`), `core.ts` (`pr.list`, `forget`, `rename`) + `prLink.test.ts`.
- [x] 4. Studio main (`onUp` → `pr.list`, `pr_changed`), `coreRoute` `PASS`.
- [x] 5. `prBadge.ts`, `ChatHistoryPanel` (nút anh em của ⋯), `App.tsx`, token `--pr-merged`, i18n + `prBadge.test.tsx`.
- [x] 6. Docs: `status.md` → Huy hiệu PR, `adapters/protocol.md`, `tokens.md`, codemap, ADR 0003 + `pr-watch.md`, rule `frontend-shell`.

## Tiêu chí xong

- [x] `gh pr create` của chat gắn PR, `gh pr view` thì không; hết lượt đọc lại; xoá chat gỡ PR — kiểm: `npx vitest run src/github/` (packages/core) → 17 pass
- [x] Nhịp đọc 60 s / 5 phút / 15 phút, lỗi `gh` giữ ảnh chụp cũ, chat đổi id mang PR theo — kiểm: như trên (`prs.test.ts`)
- [x] Typecheck lõi + Studio — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/studio exec tsc --noEmit -p .` → không lỗi
- [x] Huy hiệu: chữ trạng thái, màu, `+n`, tooltip, nằm ngoài nút mở chat — kiểm: `pnpm --filter @silence/studio test` → 548 pass (gồm `prBadge.test.tsx`)
- [x] Test lõi liên quan — kiểm: `staleApproval.test.ts`, `reopen.test.ts` → xanh
- [x] Docs/rule — kiểm: `pnpm check:docs`, `pnpm check:rules` → OK
- [x] Test lõi toàn bộ xanh — kiểm: `ci-ok` của PR #296 (`pr-merge.mjs` chỉ merge khi xanh)
- [ ] (user) Trên Studio thật: chat chạy `gh pr create` → dòng chat hiện `#số` xanh lá; merge → tím; bấm mở đúng PR

## Phát sinh

- Gắn PR tạo ngoài chat (nút "Gắn PR…" hoặc theo nhánh worktree riêng của chat) — chỉ làm nếu thấy thiếu.
- Chat cũ đã tạo PR trước khi có tính năng này không có huy hiệu (có thể quét `events.jsonl` tìm `gh pr create` một lần).

## Nhật ký

### 2026-12-12 09:10 · design xong, build bước 1 · Opus
- Quyết định: thiết kế v2 ở trên (đã qua tự rà + phản biện độc lập subagent, 5 điểm, nhận 4 + cắt 2). User bảo làm luôn không cần cổng duyệt.
- Xong: protocol `PrInfo`/`PrListResult` + `PROTOCOL_VERSION` 0.1.26; `packages/core/src/github/prs.ts` (`createdPr`, `rollupChecks`, `parseView`, `PrWatch` có `subscribe/link/turnEnded/forget/rename`) + `prs.test.ts` → 16 pass (`npx vitest run src/github/prs.test.ts` trong `packages/core`). Chưa commit.
- Bước kế: (2) manager — map `callId → command`, gọi `prs.link` ở `tool.end`, `prs.turnEnded` ở `finishTurn` (option mới `prs` trong `SessionManagerOptions`) + test; (3) `core.ts` — tạo `PrWatch({ file: join(dataDir,"prs.json") })`, RPC `pr.list` (local only, `subscribe(ctx.notify)`), `forget` sau `session.delete`/`session.prune`, `rename` ở `session.create`; (4) Studio main `onUp` + `PASS`; (5) renderer `prBadge.ts` + test, `ChatHistoryPanel` row, `App.tsx` map theo `t.sessionId`, token `--pr-merged` (dark+light), i18n; (6) docs: `frontend-shell` rule, `docs/frontend/status.md`/`tokens.md`, codemap, ADR 0003 + `pr-watch.md`; (7) typecheck + test theo phạm vi, PR, Auto-fix, merge, dọn worktree.

### 2026-12-12 · build + verify · Opus
- Xong bước 2–6, mọi kiểm theo phạm vi xanh. `prs.ts` thêm `opensPr` (manager chỉ giữ lệnh `gh pr create` tới khi xong). Đọc PR ở hết lượt và khi gắn không đi qua `track()`: `settle()` (xoá, fork) không phải chờ `gh`.
- Lõi ngoài Studio (`host !== electron-utility`) không gọi `gh` thật trừ khi test truyền `gh`.
- Phát hiện: test "core entry" của Studio cần `packages/core/dist` → worktree mới phải `pnpm --filter @silence/core build` trước.
