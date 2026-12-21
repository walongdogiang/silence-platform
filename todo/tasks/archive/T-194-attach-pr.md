---
id: T-194
title: Gắn tay PR tạo ngoài chat vào chat
type: feature
status: done
phase: verify
area: [core, studio, docs]
size: M
model: opus
model-build: sonnet
depends: [T-101]
branch: feat/T-194-attach-pr
pr: 389
created: 2026-12-12
updated: 2026-12-22
---

## Ý bạn

- 🤖 **Đề xuất:** huy hiệu PR (T-101) chỉ bắt PR do chính chat chạy `gh pr create`; PR tạo ở terminal hay trên web thì chat không biết.
- 👤 **Chọn:** cho gắn tay PR tạo ngoài chat (dán link), dùng lại sổ PR của lõi.
- Nguồn: Phát sinh T-101 · 2026-12-12

## Mục tiêu

User gắn được một PR mở ngoài chat (terminal, web, chat khác) vào một chat bằng cách dán link; từ đó huy hiệu PR của chat đó chạy như PR do chat tự tạo (đọc trạng thái, nhịp theo dõi, xoá chat thì gỡ).

## Phạm vi

**Làm:** mục "Attach PR…" trong menu ⋯ của dòng chat ở lịch sử → hộp thoại dán link; lõi kiểm link (đúng dạng PR GitHub, đúng repo của chat, PR có thật) rồi gắn vào sổ `prs.json`; lỗi hiện ngay trong hộp thoại.
**Không làm:** gỡ PR khỏi chat (ghi Phát sinh); mục này ở menu chuột phải của tab (menu tab không có các mục quản lý khác như Xoá); tự dò PR theo nhánh (`gh pr list --head`).

## Đọc trước

- Lõi: `packages/core/src/github/prs.ts` (`firstPrUrl`, `PrWatch.link`, `parseView`, `drain`), `packages/core/src/core.ts` (RPC `pr.list`), `sessions/manager.ts::folder` (thư mục của chat, kể cả chat chưa mở lại).
- Test: `packages/core/src/github/prs.test.ts`, `prLink.test.ts` (lõi thật + backend giả).
- Studio: `components/ChatHistoryPanel.tsx::menuItems`, `components/ConfirmDialog.tsx` (khung hộp thoại), `App.tsx` (`<ChatHistoryPanel`, state `prs`), `main/coreRoute.ts` (danh sách RPC renderer được gọi).
- Spec: `docs/frontend/status.md` → Huy hiệu PR (T-101); `docs/frontend/layout.md` → History (danh sách mục menu ⋯); rule `.claude/rules/frontend-shell.md` (dòng PR badge).

## Thiết kế

**Luồng.** ⋯ của dòng chat → **Attach PR…** → hộp thoại "Attach pull request": một ô nhập (placeholder `https://github.com/owner/repo/pull/123`), Cancel / Attach. Enter = Attach, Esc / bấm nền = Cancel. Bấm Attach → nút thành "Checking…", khoá ô nhập; lõi trả kết quả: ok → đóng hộp thoại, huy hiệu hiện qua `pr.changed` như PR thường; lỗi → dòng đỏ dưới ô nhập (`role="alert"`), giữ chữ đã dán để sửa.

**Khi nào có mục.** Chỉ khi lõi TS chạy (`coreOn`) và chat đã có `sessionId`. Đặt sau Fork, trước nhóm Copy: cùng nhóm "làm gì với chat này". Không đặt ở menu tab.

**RPC `pr.attach { session_id, url } → PrAttachResult`** (chỉ client local, như `pr.list`). Lỗi sản phẩm là **kết quả**, không ném lỗi RPC, để renderer hiện đúng câu:
`{ ok: true, pr: PrInfo, already?: true } | { ok: false, reason: "invalid_url" | "no_folder" | "no_repo" | "other_repo" | "not_found" | "gh_missing" | "gh_failed", repos?: string[] }`.
Thứ tự kiểm ở lõi:
1. `parsePrInput(url)`: chuỗi đã trim, không khoảng trắng, đúng một link `https://github.com/<owner>/<repo>/pull/<n>` (nhận thiếu `https://`, có `www.`, đuôi `/files`, `#…`, `?…`). Sai → `invalid_url`.
2. Thư mục của chat: `sessions.folder()` (chat đang chạy hoặc chat cũ còn mở lại được, thư mục còn). Không có → `no_folder`.
3. Repo của chat: mọi remote GitHub của thư mục (`git remote -v`, cả https lẫn ssh, bỏ `.git`) — nhận cả `upstream` để PR từ fork vẫn gắn được. Không remote GitHub nào → `no_repo`. Repo của link không nằm trong danh sách (so không phân biệt hoa thường, như GitHub) → `other_repo` kèm `repos`. Khớp thì đi tiếp; URL lưu trong sổ là link `gh` trả về (`--json url`), để `Acme/App` dán tay và `acme/app` do `gh pr create` in ra không thành hai bản ghi (phản biện vòng 1).
4. `PrWatch.attach(sessionId, found)`: đọc PR bằng `gh pr view` **trước** khi gắn (không lưu PR không có thật). gh không có → `gh_missing`; gh báo không có PR (`Could not resolve to a PullRequest`, `not found`) → `not_found`; lỗi khác → `gh_failed`. Đọc được → gắn như `link` (đã có thì thêm chat vào `sessions`, đã gắn chat này rồi → `already: true`) kèm kết quả đọc, rồi lên nhịp theo dõi như PR thường.

**Câu chữ lỗi** (UI tiếng Anh, `i18n.ts`, khoá `pr.attach*`): invalid_url "Paste a GitHub pull request link, like https://github.com/owner/repo/pull/12." · no_folder "This chat's folder is gone, so its repository is unknown." · no_repo "This chat's folder has no GitHub remote." · other_repo "This PR is in {repo}, but this chat works in {repos}." · not_found "No pull request at this link, or gh can't see it." · gh_missing "GitHub CLI (gh) isn't installed, so the PR can't be read." · gh_failed "Couldn't read the PR with gh. Check that gh is signed in (gh auth status)."

**Đã cân nhắc, bỏ:**
- Kiểm repo ở renderer: renderer không có fs/shell (AGENTS.md → Ràng buộc).
- Gắn luôn rồi đọc sau (gọi thẳng `link`): link gõ sai số vẫn vào sổ, huy hiệu "Not read yet" mãi, không có cách gỡ.
- Chỉ so với `origin`: PR mở từ fork vào repo gốc bị từ chối dù đúng việc.
- Ném `RpcFailure` có `data`: phải kiểm đường lỗi qua main/preload có giữ `data` không; kết quả thường đơn giản hơn.

## Kế hoạch

1. [x] Lõi `prs.ts`: `parsePrInput(text)`, `githubRepos(remoteOutput)` (thuần) + `readGithubRepos(dir)` (execFile `git remote -v`, không shell), `PrWatch.attach(sessionId, found)` (đọc trước rồi gắn; trả `PrInfo` hoặc lý do). Kiểm: case mới trong `prs.test.ts`.
2. [x] Protocol: `PrAttachResult` trong `packages/protocol/src/index.ts` (cạnh `PrListResult`); bản sao ở `apps/studio/src/renderer/types.ts`.
3. [x] Lõi `core.ts`: RPC `pr.attach` (localOnly) theo thứ tự kiểm ở Thiết kế. Kiểm: case mới trong `prLink.test.ts` (thư mục chat là repo git tạm có remote `github.com/acme/app`): ok, other_repo, invalid_url, not_found, gắn hai lần → already.
4. [x] Studio: `pr.attach` vào `coreRoute.ts`; `AttachPrDialog.tsx` (khung như `ConfirmDialog`, ô nhập, lỗi inline, busy) + hàm thuần `attachPrError(result, tr)`; prop `onAttachPr` ở `ChatHistoryPanel` (mục menu); `App.tsx` mở hộp thoại và gọi RPC. Kiểm: test vitest cho `attachPrError` và mục menu chỉ hiện khi có `onAttachPr` + `sessionId`.
5. [x] Docs: `status.md` → Huy hiệu PR (gạch "Gắn PR vào chat" thêm cách gắn tay), `layout.md` → danh sách menu ⋯, rule `frontend-shell.md` (PR badge), `docs/codemap.md` (2 dòng PR). Kiểm: `pnpm check:docs`, `pnpm check:rules`.

## Tiêu chí xong

- [x] Link sai dạng, repo khác, PR không có thật đều bị từ chối và không vào sổ — kiểm: `pnpm --filter @silence/core exec vitest run src/github/prs.test.ts src/github/prLink.test.ts` → 23 pass
- [x] Link đúng repo của chat được gắn, đọc trạng thái, gửi `pr.changed`; gắn lại không nhân đôi — kiểm: như trên → 23 pass
- [x] Typecheck lõi xanh — kiểm: `pnpm --filter @silence/core typecheck` → 0 lỗi
- [x] Studio typecheck + vitest xanh (có test câu lỗi và mục menu) — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` → 0 lỗi; `pnpm --filter @silence/studio test` → 99 file, 665 pass
- [x] Spec, rule, codemap cập nhật — kiểm: `pnpm check:docs` → OK 32 file; `pnpm check:rules` → OK 6 rule
- [x] Test lõi toàn bộ xanh — kiểm: `ci-ok` của PR #389 → xanh (dedcda4)
- [ ] (user) Trên Studio: ⋯ của một chat → Attach PR… → dán link một PR của repo → huy hiệu hiện; dán link repo khác → thấy câu lỗi

## Phát sinh

- Gỡ một PR khỏi chat (gắn nhầm hiện chỉ gỡ được bằng cách xoá chat): mục "Detach PR" hoặc nút gỡ trong tooltip/menu huy hiệu.

## Nhật ký

### 2026-12-22 04:00 · bước 1–5 · Opus
- Phản biện độc lập (1 vòng, subagent chỉ nhận đề bài + dữ kiện): khớp thiết kế; điểm mới đã áp: khoá sổ theo link `gh` trả về (không theo cách viết của remote), đọc PR ngoài hàng đợi `drain` để RPC không chờ vòng đọc của PR khác, gộp vào bản ghi có sẵn để giữ `sessions`. Không còn lỗ hổng mức thiết kế nên dừng ở vòng 1.
- Quyết định: lỗi sản phẩm là kết quả RPC (`{ ok: false, reason }`), không ném `RpcFailure`; protocol lên 0.1.27.
- Chưa kiểm trên Studio thật (tiêu chí `(user)`).
