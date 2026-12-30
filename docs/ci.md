---
description: CI của repo — workflow nào chạy khi nào, bộ lọc code, studio_docs và sandbox, check tổng ci-ok, main-guard và ruleset bảo vệ main.
type: reference
code:
  - .github/workflows/ci.yml
  - .github/workflows/cache-cleanup.yml
  - .github/workflows/docs-check.yml
  - .github/workflows/main-guard.yml
  - scripts/main-state.mjs
---
# CI

Đọc khi sửa workflow, khi CI của PR đỏ, hoặc khi thêm test TS đọc file trong `docs/` / `*.md`. Quy trình git chung: `AGENTS.md` → **Quy trình Git**; sửa CI đỏ: skill `task-git` → **CI đỏ**.

- CI chạy trên mọi PR, base là `main` hay nhánh khác (PR xếp chồng cũng có CI):
  - `ci.yml` chạy trên **mọi** PR, kể cả PR chỉ đổi `docs/` hay `*.md`, để luôn có `ci-ok` (cổng merge `scripts/pr-merge.mjs` cần nó). `tsc` của lõi + Studio và `vitest` của Studio (job `studio`), `vitest` của lõi (job `core-tests`, ba máy, `--shard`) chạy khi có file ngoài `docs/` và `*.md` (bộ lọc `code`) hoặc đụng file docs mà test TS đọc (bộ lọc `studio_docs`, hiện là `docs/security/risk-catalog.md`), còn lại là skipped. Bước type-check của lõi kiểm cả `packages/protocol`. Check tổng `ci-ok` đỏ khi có job hỏng hoặc bị huỷ. File trong `docs/` hoặc `*.md` mà test TS đọc thì thêm vào `studio_docs`.
  - Job `studio-e2e` (Playwright) chạy khi có file khớp bộ lọc `code`, chia bốn máy theo nhóm: `phone`, `phone-more`, và `studio` chia đôi. Nhóm chọn bằng `E2E_GROUP`, định nghĩa ở `apps/studio/playwright.config.ts`; spec mới tự rơi vào một nhóm. `--shard` một mình chia theo số test nên dồn các spec điện thoại, chiếm nửa thời gian, vào một máy. `fail-fast: false` để mọi máy cùng báo hết lỗi.
  - Một lượt CI không nhanh hơn file test lâu nhất cộng ~1 phút cài đặt: lõi là `jobs/publish.test.ts`, e2e là `phone.spec.ts` (mỗi file ~3,5 phút, đo 2026-12-26). Muốn nhanh hơn thì tách hai file đó, thêm máy không giúp.
  - Job `sandbox` (Rust, `native/sandbox`, ADR 0008) chỉ chạy khi `native/sandbox/**` hoặc `ci.yml` đổi (bộ lọc `sandbox`): clippy, `cargo test`, rồi `attack/lifecycle.mjs` cài thật, ngắt giữa chừng, tấn công, phá từng lớp, tạo lại thùng rác lúc rảnh và lúc đang chạy, gỡ và so trạng thái trước với sau. Chạy được vì máy ảo dùng xong là bỏ; script từ chối chạy ngoài CI. Bộ tấn công trên máy user: `node native/sandbox/attack/attack.mjs`.
  - Job `long-files` (nằm trong `ci-ok`; T-399; chạy theo bộ lọc `code` như các job code khác, vì script canh `main` coi lượt có job ngoài `changes` chạy là đã kiểm code; so độ dài chỉ ở PR, trên `main` chỉ chạy test của script): file code (`.ts .tsx .js .jsx .mjs .cjs .css .rs .html .ps1 .sh`, kể cả test) sau PR không được quá `max(2.000, số dòng ở nhánh đích + 10)`; file mới tối đa 2.000 dòng; đổi tên so với tên cũ. PR gỡ (nhánh `revert/<sha>`) được trả thêm đúng số dòng `<sha>` đã bớt; script chỉ tin tên nhánh, không so nội dung với `<sha>`, nên không đặt tên đó cho PR khác. Chuyển file dài mà git không nhận ra là đổi tên (để lại file cũ, hoặc sửa hơn nửa) thì file kia tính là mới: rút ngắn tại chỗ trước, chuyển ở PR sau. Đổi nhánh đích của PR không chạy lại CI: push thêm hoặc đóng rồi mở lại. Script `scripts/check-long-files.mjs` (`pnpm check:long-files`) nằm trong `highRiskPaths`, nên PR sửa luật này phải được user duyệt.
  - PR không bắt buộc cập nhật theo `main` trước khi merge (ruleset không bật "up to date"): chỉ kéo `main` về khi có xung đột. Lỗi do hai PR ghép lại lộ ra ở lượt CI của `main` (mục **`main` đỏ**).
  - `concurrency`: PR có commit mới thì huỷ lượt cũ; `main` thì mỗi commit một lượt riêng, không huỷ nhau, để biết commit nào làm hỏng.
  - pnpm: `pnpm/action-setup` (≥ v6.1, cần cho pnpm 12) cài đúng bản trong `packageManager`, rồi `pnpm install --frozen-lockfile`. Từ pnpm 11, lockfile có thêm phần ghi chính pnpm (bản + mã toàn vẹn); nhánh cũ rebase bị xung đột `pnpm-lock.yaml` thì lấy bản của `main`, chạy `pnpm install`, commit kết quả (T-170). Ở máy, mọi worktree dùng chung một kho gói (`virtualStoreType: global`, `pnpm-workspace.yaml`); CI đặt lại `project` bằng biến môi trường, nên lỗi chỉ có ở kiểu kho chung thì CI không thấy.
  - `cache-cleanup.yml`: PR đóng thì xoá cache của PR đó.
  - `docs-check.yml`: rule `.claude/rules` hợp lệ, frontmatter docs hợp lệ, `docs/codemap.md` nhắc đủ mọi file code (nên chạy cả khi PR chỉ sửa code trong `packages/*/src`, `apps/studio/src`), test của `scripts/check-docs-meta.mjs`, `scripts/todo-*.mjs` và của cổng merge (`scripts/pr-merge.mjs`, `pr-review.mjs`, `main-state.mjs`). Không nằm trong `ci-ok`; `pr-merge.mjs` tự chặn khi có check nào khác đỏ hoặc đang chạy.
  - Không có workflow eval trên CI (ADR 0004).
  - `main-guard.yml` chạy sau mỗi lần push `main`: commit không đi qua PR đã merge với CI xanh (hoặc force-push) thì mở issue nhãn `main-guard` và job đỏ. Repo public có ruleset cho `main` (bắt PR, bắt check `ci-ok`, chặn force-push và xoá, không ai bypass) nên GitHub chặn ở phía server; `main-guard` là lưới phát hiện khi ruleset bị tắt hoặc bị vượt.

## `main` đỏ

`scripts/pr-merge.mjs` tự kiểm (T-352); luật nằm ở `scripts/main-state.mjs`. Việc của agent: skill `task-git` → **Merge**, **Gỡ PR làm hỏng main**.

- **Xét từng job**, lấy kết quả chắc chắn gần nhất. Job bị bỏ qua không nói gì về `main`, nên lượt của một PR chỉ đổi ghi chú (`success` mà không chạy test nào) không che được lần đỏ trước nó. Job bị huỷ tính như đỏ, vì GitHub ghi job quá `timeout-minutes` là `cancelled`. Job `changes` không xanh là CI không khởi động được: xét thành một mục riêng, thử tối đa ba lần, và lượt đó không nói gì về các job sau.
- **Đỏ một lần chưa phải là hỏng:** script chạy lại các job hỏng. Chỉ tính những lần job đó thật sự chạy và hỏng: hỏng hai lần là hỏng thật; treo hay bị huỷ ba lần thì báo là chưa chắc. Xanh, hoặc hai lần hỏng ở hai test khác nhau, là test chập chờn: merge tiếp và in tên test. Ba trong bốn lần đỏ gần nhất trước 2026-12-26 là chập chờn.
- **Hỏng thật thì ngừng merge PR code.** PR chỉ có ghi chú vẫn qua. PR code chỉ qua khi CI của nó tạo sau commit gây hỏng và đúng job đang đỏ chạy xanh trong đó: GitHub chạy CI của PR trên bản đã ghép với `main`, nên đó là bằng chứng PR sửa được lỗi. Không có cờ bỏ qua.
- **Commit gây hỏng** là lượt đỏ cũ nhất sau lần xanh cuối của job đó. Việc gỡ giao cho đúng một chat, ghi trong `pr-gate.json` cạnh sổ giữ việc; quá 2 giờ `main` vẫn đỏ thì chat khác được nhận.
- Lượt CI mới của `main` đang chạy thì không cản merge, nên hai PR merge sát nhau vẫn có thể cùng vào trước khi biết PR đầu làm hỏng.
