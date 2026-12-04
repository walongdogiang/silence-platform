---
id: T-035
title: 2.1f Xoá crates/, Cargo, job Rust trong CI, sửa docs
type: chore
status: done
phase: verify
area: [engine, ci, docs, kit]
size: M
model: opus
model-build: sonnet
depends: [T-034]
branch: chore/T-035-remove-rust
pr: 160
created: 2026-11-26
updated: 2026-12-04
---

## Mục tiêu

Repo không còn Rust. Xong thì T-007/T-008 và giai đoạn 3 mở được.

## Phạm vi

**Làm:** xoá `crates/`, `Cargo.*`, `rust-toolchain.toml`, `scripts/cargo-msvc.bat`, `config/models.yaml`, `templates/silence/`, `evals/`, job Rust trong `ci.yml`; viết lại `scripts/studio-watch.mjs`; sửa codemap, ADR 0001/0002, threat model, `AGENTS.md`, `CLAUDE.md`. Chạm `.github/workflows`, `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, `docs/security/` → hỏi user ở cổng duyệt.

**Dời từ T-034** (đổi cùng phía Rust): xoá kiểu chỉ phục vụ Engine trong `packages/protocol` (`DiffApply/RejectParams`, `AuthHelloParams`, `ProviderStatus`, `CliInfo`, `AutoConfig`, `Eval*`, `SetCredentialParams`, `SandboxStatus`, `NetworkList`…); bỏ `prestudio: npm run build:engine` và phần Engine trong README; dọn chuỗi i18n và CSS không còn dùng (`eval.*`, `ports.*`, `mcp.*`, `models.*`, `sandbox.*`, `auto.*`, `app.oldEngineBalanced`). Main đã hết kết nối Engine ở T-034.

**Không làm:** viết lại mọi chú thích code nhắc "Engine" (chỉ sửa chỗ trỏ tới đường dẫn `crates/…` không còn); `config/mcp.internal.json` (chưa rõ ai dùng, để nguyên).

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.

Kiểm kê 2026-12-04 (rg trên `origin/main` sau PR #159): Studio main và `packages/core` không đọc gì trong `crates/`, `evals/`, `templates/`, `config/models.yaml` lúc chạy; chỉ còn chú thích. Chỗ còn trỏ vào Rust: `package.json` (9 script), `README.md`, `ci.yml` (job `engine`, bộ lọc `rust`), `scripts/studio-watch.mjs`, `scripts/todo-events.mjs` (`CONTRACT_PATHS`), `scripts/pr-merge.test.mjs` (đường dẫn mẫu `crates/`), `.claude/settings.json` (allow `cargo …`), `.claude/git-policy.json` (`crates/sandbox/`, `Cargo.lock`), rule `rust-harness.md`, `protocol.md`, `security-permissions.md`, `frontend-boundary.md`, `.github/pull_request_template.md`, `packages/core/policy/*.yaml` (`cargo-msvc`), ~20 file `docs/`.

## Kế hoạch

1. [x] **Xoá Rust**: `git rm -r crates Cargo.toml Cargo.lock rust-toolchain.toml scripts/cargo-msvc.bat config/models.yaml templates evals`; `.gitignore` bỏ `target/`, `evals/results/`. Kiểm: `git ls-files | rg -i "\.rs$|Cargo"` rỗng.
2. [x] **Script npm + watch**: `package.json` bỏ `prestudio`, `build:engine`, `runtime`, `evals*`; `scripts/studio-watch.mjs` chỉ còn chạy Studio (HMR) + build lại `@silence/core` khi sửa `packages/core` (giữ nếu đã có, không thì chỉ bỏ phần Engine). Kiểm: `node --check scripts/studio-watch.mjs`; chạy `npm run studio:watch` thấy dòng khởi động không nhắc Engine.
3. [x] **CI**: `ci.yml` bỏ job `engine`, bộ lọc `rust`, `needs` của `ci-ok`; sửa chú thích đầu file. `.github/pull_request_template.md` bỏ ví dụ `cargo`. Kiểm: YAML parse (`node -e` với `yaml` có sẵn trong core), PR có `ci-ok` xanh.
4. [x] **Protocol + renderer**: xoá kiểu chỉ Engine trong `packages/protocol/src/index.ts` (danh sách ở Phạm vi), sửa chỗ import còn sót; xoá khoá i18n và CSS không còn ai dùng (rg từng khoá trước khi xoá); chú thích trỏ `crates/…` ở `pastedImages.ts`, `workspaceImages.ts`, `redact.ts`, `risk/*.ts` đổi thành "port từ Engine Rust cũ (đã xoá ở T-035)". Kiểm: `npx tsc --noEmit -p apps/studio`, `npm run typecheck --workspace @silence/core`, vitest Studio + core.
5. [x] **Kit**: `scripts/todo-events.mjs` bỏ `crates/protocol/` khỏi `CONTRACT_PATHS`; `scripts/pr-merge.test.mjs` đổi đường dẫn mẫu sang file còn tồn tại trong `highRiskPaths`; `.claude/git-policy.json` bỏ `crates/sandbox/`, `Cargo.lock`; `.claude/settings.json` bỏ allow `cargo …`/`cargo-msvc` và deny `target/**`, `Cargo.lock`; xoá rule `rust-harness.md`; `protocol.md` chỉ còn TS; `security-permissions.md` bỏ path `crates/…`; `frontend-boundary.md` đổi "→ silence-engine" thành "→ lõi TS"; `packages/core/policy/*.yaml` bỏ mục `cargo-msvc` (corpus + policy cùng lúc). Kiểm: `npm run test:todo`, `npm run test:pr-merge`, `npm run check:rules`, test core risk.
6. [x] **Docs**: README (bỏ phần Engine, build MSVC, `auth.hello`, link `config/models.yaml`, `evals/`); `AGENTS.md` + `CLAUDE.md` (Stack và lệnh, Test theo phạm vi, CI, Harness/eval); codemap; ADR 0001/0002 thêm dòng trạng thái "Engine Rust đã xoá ở T-035, xem ADR 0004" (không viết lại lịch sử); threat model; `docs/frontend/*`, `docs/adapters/migration.md` (đánh dấu 2.1 xong); `docs/security/permissions.md`, `risk-catalog.md` chỉ sửa đường dẫn `crates/…`. Kiểm: `npm run check:docs`; `rg -i "crates/|cargo|silence-engine" --glob '!todo/**'` chỉ còn chỗ nói về lịch sử.
7. [x] **Đóng việc** trong PR: Next bỏ dòng T-035, gỡ `blocked-by: T-035` ở T-106, T-007; DONE.md; archive.

## Tiêu chí xong

- [x] Không còn file Rust trong repo — kiểm: `git ls-files | rg -i "\.rs$|Cargo\.|rust-toolchain"` → rỗng
- [x] Không còn chỗ dùng (khác chú thích lịch sử) trỏ tới Rust — kiểm: `rg -i "crates/|cargo|silence-engine|build:engine" --glob '!todo/**' --glob '!docs/adr/**'` → còn: luật rủi ro `cargo …` cho dự án Rust của user (policy, corpus, risk-catalog, chatMeta), dữ liệu test (`verify.test.ts`, `risk.test.ts`, `syntax.test.ts`, `fileIcons.ts`), docs ghi lịch sử (phần Engine của `permissions.md` đã đánh dấu, `pr-watch.md`, `migration.md`, `codemap.md`, `docs/README.md`)
- [x] TS xanh → tsc core + Studio OK; vitest core 281 pass / 6 skip, Studio 371 pass — kiểm: `npx tsc --noEmit -p apps/studio`, `npm run typecheck --workspace @silence/core`, `npm test --workspace @silence/studio`, `npm test --workspace @silence/core`
- [x] Kit xanh → test:todo 42 pass, test:pr-merge 8 pass, check:rules OK, check:docs OK — kiểm: `npm run test:todo`, `npm run test:pr-merge`, `npm run check:rules`, `npm run check:docs`
- [x] CI chỉ còn `changes`, `studio`, `ci-ok` và `ci-ok` xanh trên PR → PR #160: changes, studio, ci-ok, docs-check pass — kiểm: `gh pr checks`
- [x] `npm run studio` khởi động không build Engine — kiểm: chuỗi script `studio` → `dev` (`predev` chỉ build `@silence/core`), không còn `prestudio`; `npx electron-vite build` của Studio xanh. Chưa mở cửa sổ app thật (nằm trong dòng `(user)`)
- [ ] (user) Mở Studio thật, gửi một lượt chat, xem diff và terminal vẫn chạy

## Nhật ký

### 2026-12-04 · design → plan · Opus
- Quyết định: ADR cũ chỉ thêm dòng trạng thái, không viết lại; chú thích "Engine" trong renderer để nguyên trừ chỗ trỏ đường dẫn `crates/`.
- Phát hiện: T-086 (chat im 4 ngày) khai vùng `crates/protocol`, `crates/tools`, `crates/runtime` — sẽ xung đột nếu chat đó làm tiếp.
- Bước kế: chờ cổng duyệt, rồi làm bước 1.

### 2026-12-04 · verify · Opus
- Quyết định: giữ `target/` trong `.gitignore` và deny `target/**`, `Cargo.lock` trong settings (vô hại, an toàn hơn); giữ `why.*` + `escalationText` (ChatPane còn dùng); chỉ xoá chuỗi i18n/CSS nhóm Engine không còn ai dùng; giữ luật rủi ro `cargo …` vì user có thể có dự án Rust.
- Làm cùng T-106 (user chọn ở cổng duyệt).
