---
id: T-151
title: Test tự động Studio bằng Playwright (AI giả trên CI, Claude thật chạy tay)
type: feature
status: done
phase: verify
area: [studio, core, ci, docs]
size: M
model: opus
model-build:
depends: []
branch: feat/T-151-studio-e2e
pr: 219
created: 2026-12-08
updated: 2026-12-08
---

## Ý bạn

- 👤 **Hỏi:** vì sao kiểm Studio phải dùng "Claude is using your computer"; Playwright có thay được không, có giảm token không.
- 🤖 **Đề xuất:** việc A — cài Playwright vào repo (công cụ dev) để có bộ test e2e cho Studio; việc B (trình duyệt cho agent, T-152) chỉ thiết kế.
- 👤 **Chọn:** "A trước, B thiết kế" và "AI giả + Claude thật chạy tay"; duyệt plan (gồm cả job CI mới).
- Nguồn: chat «T-112 Claude deny interrupt» (`local_1063f3ec`) · 2026-12-08

## Mục tiêu

Kiểm Studio bằng một lệnh thay vì điều khiển máy (chậm, tốn vài chục nghìn token, chiếm màn hình). Xong khi: mở Studio thật, gửi tin, Dừng, duyệt lệnh chạy tự động với AI giả trên máy và CI; có thêm test Claude thật chạy tay.

## Phạm vi

**Làm:** `@playwright/test` (devDependency `apps/studio`), AI giả trong lõi bật bằng `SILENCE_E2E_FAKE_AI=1`, 3 spec AI giả + 1 spec live, job CI `studio-e2e`, docs `docs/testing-e2e.md`.
**Không làm:** trình duyệt cho agent (T-152); test cho Codex/agy; so ảnh giao diện.

## Đọc trước

- Plan đã duyệt: `C:\Users\Silence\.claude\plans\encapsulated-fluttering-spark-of-1063f3ec-64f4-4d5e-9110-cd9c94bfe5d5.md`.
- Studio main `apps/studio/src/main/index.ts` (nạp `out/renderer` khi không có `ELECTRON_RENDERER_URL`; IPC `silence-pick-folder` → `dialog.showOpenDialog`); lõi fork ở `apps/studio/src/main/core.ts` `startCore`.
- Chọn backend: `packages/core/src/core.ts:53`; `ClaudeBackend` nhận `queryFn`; mẫu fake: `packages/core/src/sessions/manager.test.ts`.
- Biến dữ liệu: `SILENCE_CORE_DATA`, `SILENCE_HOME`, `SILENCE_WORKTREES`.

## Kế hoạch

1. [x] Cài Playwright, chứng minh `_electron.launch` mở được bản build `out/` — spec thử thấy Explorer, `--user-data-dir` có tác dụng.
2. [x] AI giả `packages/core/src/testing/fakeClaude.ts` (từ khoá `slow` / `race` / `ask` / còn lại trả lời) + nhánh `SILENCE_E2E_FAKE_AI` trong `host/utility.ts` + `fakeClaude.test.ts` — 3 pass.
3. [x] `apps/studio/e2e/fixtures.ts` (thư mục tạm, repo git tạm, thay hộp chọn thư mục, chốt chặn quota, dọn cả khi mở lỗi) + `playwright.config.ts` (project `fake` / `live`).
4. [x] `smoke.spec.ts`, `stop.spec.ts`, `approval.spec.ts` — 3 pass.
5. [x] `e2e/live/stop.spec.ts`, script `test:e2e:live` (project `live` thay cho biến `SILENCE_LIVE_CLAUDE`: chạy script là chủ ý).
6. [x] Job CI `studio-e2e` (windows-latest, bộ lọc `code`) + thêm vào `needs` của `ci-ok`.
7. [x] `docs/testing-e2e.md`, mục lục `docs/README.md`, `docs/codemap.md`.

## Tiêu chí xong

- [x] Bộ e2e AI giả không chập chờn, không sót cửa sổ, thư mục tạm bị xoá — kiểm: `npx playwright test --project=fake --repeat-each=5` → 15 pass; `tasklist` không còn electron.exe; 0 thư mục `silence-e2e-*`
- [x] Test bắt được lỗi Dừng — kiểm: bỏ tạm `s.handle.interrupt()` trong `SessionManager.abort` → `stop.spec` đỏ; bỏ tạm `continue: false` (T-112) trong adapter Claude → test lõi `race` đỏ; trả lại → xanh
- [x] Lõi: typecheck + test xanh — kiểm: `npm run typecheck --workspace @silence/core` sạch; `npm test --workspace @silence/core` → 463 pass, 12 skip
- [x] Studio: tsc + vitest xanh — kiểm: `npx tsc --noEmit -p apps/studio` sạch (gồm `e2e/`); `npm test --workspace @silence/studio` → 466 pass
- [x] Test Claude thật chạy tay xanh, đúng Haiku, không để phiên rác — kiểm: `npx playwright test --project=live` → 1 pass (18 s), sự kiện `ready` báo haiku; 0 thư mục `silence-e2e-*` trong `~/.claude/projects`
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 30 file
- [x] CI: `studio-e2e` và `ci-ok` xanh trên PR — kiểm: `gh pr checks 219` → mọi check pass (`studio-e2e` 1 phút 48 giây)

## Phát sinh

- T-153 (đã thêm Later): menu model trống khi lõi lên sau giao diện; test Claude thật tạm tải lại cửa sổ.
- Cache Electron trên CI: không cần — job `studio-e2e` lần đầu 2 phút 18 giây (gồm build).

## Nhật ký

### 2026-12-08 · bắt đầu · Opus
- Quyết định: dùng mã T-151 (sổ chung đã cấp T-151, T-152; T-150 không được cấp nên bỏ qua để tránh trùng). Worktree vẫn tên thư mục `T-150`.
- Quyết định: dòng todo của T-152 đi chung PR này (skill todo: chat đang làm việc thì gom vào PR của việc).

### 2026-12-08 · bước 1–7 · Opus
- Phát hiện: ô soạn tin chỉ có sau New Agent; New Agent không làm gì khi workspace/lõi chưa sẵn → fixture bấm lại tới khi thấy ô soạn tin. Tên ô là aria-label, không phải placeholder.
- Phát hiện: `core.info` không mở cho renderer (`coreRoute.ts` PASS) → chốt chặn đọc dòng `[core] ready` ở stdout của main; host `electron-utility+fake-ai`.
- Đã thử, bỏ: chạy test khi `packages/core/dist` cũ → gọi nhầm Claude thật một lượt (quota nhỏ); vì vậy thêm chốt chặn và script `test:e2e` luôn build.
- Phát hiện: Dừng có thể tới AI giả trước khi nó bắt đầu chờ (hook còn đang trả về) → AI giả nhớ cờ `stopped`, giống CLI thật.

### 2026-12-08 · sửa sau rà soát · Opus
- Phát hiện: test Claude thật chạy Opus (chọn Haiku lặng lẽ hỏng) và để lại phiên trong `~/.claude/projects` (xoá chat chỉ chạy thật sau 8 giây hoàn tác) → bắt buộc Haiku + kiểm sự kiện `ready`; fixture xoá thư mục phiên theo mã ngẫu nhiên của lần chạy. Đã xoá 4 phiên rác (tổng cộng 2 lần gọi nhầm Opus trước khi có chốt chặn).
- Quyết định: đường lỗi T-112 (`race`) kiểm ở test lõi, không qua giao diện; `stop.spec` bỏ câu kiểm không thể hỏng.
- Phát hiện: fixture bấm New Agent lần hai khi chat mở chậm → 2 chat, chập chờn 1/9; `openNewChat` chỉ bấm khi chưa có tab và bắt đúng 1 tab.
- Đã thử, bỏ (CI lần 1 đỏ): tưởng do tạo phiên chậm hơn 5 s → chờ 20 s trước khi bấm lại; CI lần 2 vẫn đỏ, trace cho thấy test chỉ bấm một lần.
- Phát hiện: mở thư mục thì app tự mở một chat (`openWorkspace`); trên máy, lõi chưa lên lúc mở thư mục nên chat đó hỏng và test phải bấm New Agent; trên CI lõi lên kịp, chat của app tới sau lần bấm → 2 chat. Sửa: chờ lõi rồi mới mở thư mục, chờ chat của app, chỉ bấm New Agent khi không có. Máy: fake 9/9, live 1/1, 0 phiên rác.
