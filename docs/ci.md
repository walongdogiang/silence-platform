---
description: CI của repo — workflow nào chạy khi nào, bộ lọc code, studio_docs và sandbox, check tổng ci-ok, main-guard và ruleset bảo vệ main.
type: reference
code:
  - .github/workflows/ci.yml
  - .github/workflows/cache-cleanup.yml
  - .github/workflows/docs-check.yml
  - .github/workflows/main-guard.yml
---
# CI

Đọc khi sửa workflow, khi CI của PR đỏ, hoặc khi thêm test TS đọc file trong `docs/` / `*.md`. Quy trình git chung: `AGENTS.md` → **Quy trình Git**; sửa CI đỏ: skill `task-git` → **CI đỏ**.

- CI chạy trên mọi PR, base là `main` hay nhánh khác (PR xếp chồng cũng có CI):
  - `ci.yml` chạy trên **mọi** PR, kể cả PR chỉ đổi `docs/` hay `*.md`, để luôn có `ci-ok` (cổng merge `scripts/pr-merge.mjs` cần nó). `tsc` của lõi + Studio và `vitest` của Studio (job `studio`), `vitest` của lõi (job `core-tests`, ba máy, `--shard`) chạy khi có file ngoài `docs/` và `*.md` (bộ lọc `code`) hoặc đụng file docs mà test TS đọc (bộ lọc `studio_docs`, hiện là `docs/security/risk-catalog.md`), còn lại là skipped. Bước type-check của lõi kiểm cả `packages/protocol`. Check tổng `ci-ok` đỏ khi có job hỏng hoặc bị huỷ. File trong `docs/` hoặc `*.md` mà test TS đọc thì thêm vào `studio_docs`.
  - Job `studio-e2e` (Playwright) chạy khi có file khớp bộ lọc `code`, chia bốn máy theo nhóm: `phone`, `phone-more`, và `studio` chia đôi. Nhóm chọn bằng `E2E_GROUP`, định nghĩa ở `apps/studio/playwright.config.ts`; spec mới tự rơi vào một nhóm. `--shard` một mình chia theo số test nên dồn các spec điện thoại, chiếm nửa thời gian, vào một máy. `fail-fast: false` để mọi máy cùng báo hết lỗi.
  - Một lượt CI không nhanh hơn file test lâu nhất cộng ~1 phút cài đặt: lõi là `jobs/publish.test.ts`, e2e là `phone.spec.ts` (mỗi file ~3,5 phút, đo 2026-12-26). Muốn nhanh hơn thì tách hai file đó, thêm máy không giúp.
  - Job `sandbox` (Rust, `native/sandbox`, ADR 0008) chỉ chạy khi `native/sandbox/**` hoặc `ci.yml` đổi (bộ lọc `sandbox`): clippy, `cargo test`, rồi `attack/lifecycle.mjs` cài thật, ngắt giữa chừng, tấn công, phá từng lớp, gỡ và so trạng thái trước với sau. Chạy được vì máy ảo dùng xong là bỏ; script từ chối chạy ngoài CI. Bộ tấn công trên máy user: `node native/sandbox/attack/attack.mjs`.
  - PR không bắt buộc cập nhật theo `main` trước khi merge (ruleset không bật "up to date"): chỉ kéo `main` về khi có xung đột. Lỗi do hai PR ghép lại lộ ra ở lượt CI của `main`; `pr-merge.mjs` in cảnh báo khi lượt gần nhất của `main` đỏ.
  - pnpm: `pnpm/action-setup` (≥ v6.1, cần cho pnpm 12) cài đúng bản trong `packageManager`, rồi `pnpm install --frozen-lockfile`. Từ pnpm 11, lockfile có thêm phần ghi chính pnpm (bản + mã toàn vẹn); nhánh cũ rebase bị xung đột `pnpm-lock.yaml` thì lấy bản của `main`, chạy `pnpm install`, commit kết quả (T-170). Ở máy, mọi worktree dùng chung một kho gói (`virtualStoreType: global`, `pnpm-workspace.yaml`); CI đặt lại `project` bằng biến môi trường, nên lỗi chỉ có ở kiểu kho chung thì CI không thấy.
  - `cache-cleanup.yml`: PR đóng thì xoá cache của PR đó.
  - `docs-check.yml`: rule `.claude/rules` hợp lệ, frontmatter docs hợp lệ, `docs/codemap.md` nhắc đủ mọi file code (nên chạy cả khi PR chỉ sửa code trong `packages/*/src`, `apps/studio/src`), test của `scripts/check-docs-meta.mjs`, `scripts/todo-*.mjs` và `scripts/pr-merge.mjs`. Không nằm trong `ci-ok`; `pr-merge.mjs` tự chặn khi có check nào khác đỏ hoặc đang chạy.
  - Không có workflow eval trên CI (ADR 0004).
  - `main-guard.yml` chạy sau mỗi lần push `main`: commit không đi qua PR đã merge với CI xanh (hoặc force-push) thì mở issue nhãn `main-guard` và job đỏ. Repo public có ruleset cho `main` (bắt PR, bắt check `ci-ok`, chặn force-push và xoá, không ai bypass) nên GitHub chặn ở phía server; `main-guard` là lưới phát hiện khi ruleset bị tắt hoặc bị vượt.
