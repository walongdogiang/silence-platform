---
id: T-169
title: Chuyển monorepo từ npm workspaces sang pnpm
type: chore
status: done
phase: verify
area: [ci, agent-kit, studio, core, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: chore/T-169-pnpm
pr: 244
created: 2026-12-09
updated: 2026-12-09
---

## Ý bạn

- 👤 **Muốn:** mỗi worktree không phải mang một `node_modules` đầy đủ của npm (nhiều chat song song, mỗi chat một worktree).
- 🤖 **Đề xuất:** pnpm (kho chung, cài nhanh mỗi worktree) nhưng khuyên chờ vì rủi ro node-pty/electron, Electron với `node_modules` dạng symlink, nhiều chỗ nhắc npm.
- 👤 **Chọn:** chuyển ngay.
- Nguồn: chat dọn worktree (`local_5748fe5b`) · 2026-12-09

## Mục tiêu

Repo dùng pnpm thay npm: `pnpm-lock.yaml` thay `package-lock.json`; script, CI, hook, tài liệu agent đều dùng pnpm; Studio, terminal (node-pty), e2e vẫn chạy.

## Phạm vi

**Làm:** file workspace pnpm, lock, script gốc và Studio, CI, hook, `scripts/`, AGENTS.md/CLAUDE.md/skill/rule/docs đang hướng dẫn lệnh của repo này.
**Không làm:** chuỗi `npm …` trong code sản phẩm nói về repo của user (luật rủi ro, test thẻ quyền, gợi ý cài Codex); file task đã lưu trữ (`todo/tasks/archive/`); pnpm không chặn được việc Node đi ngược lên `node_modules` của thư mục chính (T-100 đã xử lý phần lõi).

## Đọc trước

- `apps/studio/src/main/core.ts` → `coreDir` (T-100): lõi lấy từ `packages/core/dist` của chính checkout.
- `packages/core/src/browser/electron.ts` → `findElectron`; test thật `electron.test.ts` → `repoElectron()` resolve `electron` từ `packages/core` (npm hoist ra gốc; pnpm không).
- pnpm 10 chặn script cài của dependency; cho phép bằng `onlyBuiltDependencies` trong `pnpm-workspace.yaml` (v11+ đổi thành `allowBuilds`).

## Thiết kế

- **Đã chốt:** pnpm 10.28.2 (bản đang cài trên máy), ghim bằng `packageManager` ở `package.json` gốc; CI dùng `pnpm/action-setup` đọc field đó.
- **Đã chốt:** `node-linker` mặc định (isolated, symlink). Thử trên Windows: cài sạch được, electron/node-pty chạy script cài; không cần `hoisted`.
- `onlyBuiltDependencies`: `electron`, `esbuild`, `node-pty` (đúng 3 gói pnpm báo "Ignored build scripts").
- Studio phụ thuộc lõi bằng `workspace:*` (pnpm 10 mặc định không tự link theo số phiên bản).
- Script `predev`/`prebuild`/`pretest` của Studio: gộp vào chính script (`pnpm --filter @silence/core build && …`) để không phụ thuộc pre/post script.
- Lock: `pnpm import` từ `package-lock.json` để giữ đúng phiên bản đang dùng.

## Kế hoạch

1. [x] Workspace + lock: `pnpm-workspace.yaml`, `packageManager`, bỏ `workspaces`, `workspace:*`, `pnpm import`, xoá `package-lock.json`, `.gitignore`/`.gitattributes` nếu cần — kiểm: `pnpm install --frozen-lockfile` từ sạch.
2. [x] Script: `package.json` gốc + Studio, `scripts/studio-watch.mjs`, `scripts/silence.ps1`, `scripts/install-hooks.mjs`, `scripts/todo-claims.mjs`, comment test trong `scripts/` — kiểm: `pnpm studio:e2e`, `pnpm test:todo`, `pnpm test:pr-merge`.
3. [x] Test Electron thật trong lõi resolve `electron` từ `apps/studio` — kiểm: `electron.test.ts` chạy (không skip).
4. [x] CI + hook: `.github/workflows/ci.yml`, `docs-check.yml` (comment), `.githooks/pre-push` (comment), PR template — kiểm: CI xanh.
5. [x] Kit + docs: AGENTS.md, CLAUDE.md, `.claude/settings.json` (quyền `pnpm …`, chặn đọc `pnpm-lock.yaml`), `.claude/git-policy.json`, skill/rule, README, `docs/` — kiểm: `pnpm check:docs`, `pnpm check:rules`.

## Tiêu chí xong

- [x] Cài sạch trên Windows — kiểm: xoá `node_modules`, `pnpm install --frozen-lockfile` → 45 s, có `electron.exe` và `node-pty/build/Release`
- [x] Lõi: typecheck + test xanh — kiểm: `pnpm --filter @silence/core typecheck` sạch, `pnpm --filter @silence/core test` → 501 pass, 12 skip; `electron.test.ts` (Electron thật) 6 pass sau khi sửa
- [x] Studio: tsc + vitest xanh — kiểm: `pnpm --filter @silence/studio exec tsc --noEmit -p .` sạch, `pnpm --filter @silence/studio test` → 501 pass
- [x] Studio mở được và terminal (node-pty) chạy — kiểm: `pnpm studio:e2e` → 10 pass, gồm `terminal.spec.ts` mới
- [x] Docs/rule xanh — kiểm: `pnpm check:docs` → OK 30 file, `pnpm check:rules` → OK 6 rule; `pnpm test:todo` 44 pass, `pnpm test:pr-merge` 8 pass
- [x] Không còn hướng dẫn `npm …` cho repo này ngoài archive, việc đã xong và chuỗi sản phẩm — kiểm: `grep -rnE "npm|npx"` trên AGENTS/README/.claude/docs/scripts/CI
- [ ] (user) `pnpm install` ở thư mục chính sau khi pull; `run sw` vẫn chạy

## Phát sinh

- Lên pnpm 11/12 (máy đang 10.28.2; bản mới nhất 12.x đổi `onlyBuiltDependencies` thành `allowBuilds`).

## Nhật ký

### 2026-12-09 · design/plan · Opus
- Phát hiện: pnpm 10.28.2 đã cài toàn cục (không cần cài thêm); bản mới nhất là 12.x.
- Phát hiện: thử trên worktree, `pnpm import` + `pnpm install` OK; cài lại khi có kho: 12 giây.

### 2026-12-09 · build/verify · Opus
- Quyết định: test Electron thật của lõi resolve `electron` từ `apps/studio/package.json` (pnpm không hoist ra gốc; trước đó test sẽ tự skip im lặng).
- Quyết định: quyền `.claude/settings.json` cho phép từng lệnh `pnpm --filter … test/typecheck/build/exec tsc…`, không mở `pnpm:*` (sẽ gồm `pnpm add`/`dlx`).
- Chưa kiểm: `pnpm studio` / `pnpm studio:watch` ở chế độ dev (e2e chạy bản build).
- Tiêu chí "CI xanh" bỏ khỏi danh sách: `pr-merge.mjs` chặn merge khi `ci-ok` chưa xanh (skill todo: không có dòng tiêu chí về merge).
- CI lần 1 đỏ: test Studio import `yaml` mà Studio không khai báo (npm hoist che lỗi). Trên máy không thấy vì Node đi ngược lên `node_modules` npm của thư mục chính; sửa: `yaml` vào devDependencies của Studio.
