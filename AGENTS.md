# 5ilence — hướng dẫn cho agent (Claude Code) khi build repo này

Repo monorepo xây nền tảng 5ilence (Electron Studio + lõi TS `packages/core`). Engine Rust đã xoá ở T-035.

Danh mục tài liệu: [`docs/README.md`](docs/README.md) — đọc mục lục đó rồi mới mở file docs cần thiết. Brand ↔ code: mục **Tên sản phẩm** trong file đó.

Tìm code: [`docs/codemap.md`](docs/codemap.md) (câu hỏi → file + hàm) trước khi grep rộng.

## Stack và lệnh

- Studio (UI): `apps/studio` — renderer chỉ `window.silence.rpc` → main → lõi TS (`packages/core`, chạy trong utility process, JSON-RPC qua MessagePort).
- Lõi / harness: `packages/core` — Risk Engine, chế độ quyền, nhật ký sự kiện, adapter từng CLI (Claude qua Agent SDK, Codex `app-server`, agy ACP).
- Protocol: `packages/protocol` (TS). Lệnh RPC đăng ký ở `packages/core/src/core.ts`.
- Shell: PowerShell.
- Chạy UI: `pnpm install` rồi `pnpm studio` (`pnpm desktop` vẫn alias). Live watch (UI HMR; sửa `packages/core` thì build lại lõi và mở lại Studio): `pnpm studio:watch` (README → Live watch).

## Ràng buộc

- Renderer không gọi model; không fs/shell/MCP trực tiếp; không napi-rs làm IPC chính.
- Không fork VS Code trong phạm vi năm 1 của [`docs/PRD.md`](docs/PRD.md).
- Sản phẩm: diff + audit; chế độ quyền mặc định **Auto** (an toàn thì tự chạy có hiển thị; vàng/đỏ thì hỏi kèm giải thích; chặn cứng thì từ chối — `docs/security/permissions.md`). **Bypass permissions** chỉ do user tự bật bằng công tắc trong Settings (cấu hình repo không bật được); vẫn hiển thị mọi bước và ghi audit. Chặn cứng ở Manual / Accept edits / Auto: xoá hệ thống (`FS_DELETE_SYSTEM`), phá đĩa/khởi động (`DISK_DESTROY`), sửa file quyền (`POLICY_TAMPER`), gửi bí mật ra ngoài (`SECRET_EXFIL`). Không bind LAN.
- Nói với user tiếng Việt.

## Sửa X thì đụng đâu

- Lõi / adapter: thêm hoặc sửa test lõi (chạy theo **Test theo phạm vi** bên dưới); test chạy CLI thật (`*.live.test.ts`) chỉ chạy tay khi đổi adapter.
- UI: đọc spec `docs/frontend/` và rule `.claude/rules/frontend-*.md` trước khi sửa; đổi hành vi thì cập nhật spec + rule.
- Câu trả lời agent trong app (Markdown user-facing): dùng system prompt có sẵn của từng CLI, phần 5ilence nối thêm ở `packages/core/src/delegate/delegate.ts` (`DELEGATE_HINT`, `CHILD_SYSTEM`); hợp đồng UI/Copy: `docs/frontend/chat.md`; việc chưa làm: `docs/frontend/chat-markdown-roadmap.md`.
- Rule agent: `.claude/rules/*.md` (frontmatter `paths:`) — sửa xong chạy `pnpm check:rules`.
- Docs: mỗi file trong `docs/` có `description` ở frontmatter; sửa docs thì `pnpm check:docs`.

## Test theo phạm vi

- `packages/core/**`: `pnpm --filter @silence/core typecheck` và **chỉ file test của phần vừa sửa** (vd `pnpm --filter @silence/core exec vitest run src/sessions/manager.test.ts`). Toàn bộ test lõi (~4–5 phút) để CI chạy, không chạy ở máy; tiêu chí "test lõi xanh" tick bằng `ci-ok` của PR. Chạy toàn bộ ở máy đúng một lần khi: đổi luật chặn lệnh (`.claude/rules/security-permissions.md`), hoặc CI vừa đỏ vì lỗi lan. `vitest related` không thay được: với `manager.ts` nó chọn nửa bộ test (~3 phút). Sửa `src/browser/` thì chạy `src/browser/electron.test.ts` ở máy (CI không tải Electron nên luôn bỏ qua file này).
- `apps/studio/**`: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và `pnpm --filter @silence/studio test` (vitest). UI thuần kiểm theo spec frontend.
- Kiểm Studio trên app thật (kể cả khi user nhờ "mở app test giúp"): Playwright trước (`pnpm studio:e2e`, `docs/testing-e2e.md`); điều khiển máy (computer use) chỉ cho phần Playwright không với tới — hộp thoại Windows, khay, kéo thả từ Explorer, xem bằng mắt. Chi tiết: `.claude/rules/studio-e2e.md`.
- `docs/**`, rule: `pnpm check:docs` / `pnpm check:rules`.

## Tự chủ

- Được: sửa code, chạy build/test, đọc log (không in API key).
- Tự làm, không cần hỏi (khi đã xong trọn một việc, mọi tiêu chí đạt, test/check theo phạm vi xanh): tạo nhánh việc, `git commit` (chỉ stage đúng file của việc), push nhánh việc (không force), mở PR, sửa CI đỏ trên nhánh của mình, **squash merge khi `ci-ok` xanh và PR rủi ro thấp** (không dính mục "Hỏi" dưới đây), rồi xoá nhánh và cập nhật `todo/`.
- Hỏi user trước: merge PR rủi ro cao; amend hoặc force-push commit đã push, tag, release; diff lớn hoặc có file thuộc việc khác (file do chính việc kéo theo — mục lục docs, codemap, test của file vừa sửa — thì làm luôn); chạm `docs/security/`, `.github/workflows`, `.githooks`, `.claude/settings*`, `AGENTS.md`, `CLAUDE.md`; CI vẫn đỏ sau 2 lần sửa; xung đột merge không tầm thường; có thay đổi dở của user trong thư mục (không được stage chúng).
  - Ngoại lệ: việc trong `todo/` mà user đã duyệt ở **cổng duyệt** (skill `todo`) — với riêng việc đó, agent được commit, push nhánh của việc, mở PR vào `main`, sửa CI, squash merge khi CI xanh và đủ tiêu chí, kể cả khi PR thuộc loại "hỏi". Tag, amend, force vẫn phải hỏi.
  - Việc nhỏ user nhờ trong chat (trong ngưỡng `.claude/git-policy.json`, không đụng `highRiskPaths`): câu nhờ = đồng ý, agent tự làm tới merge. Lớn hoặc rủi ro cao: hỏi một lần ở đầu. Chi tiết: skill `task-git` → Khi nào nhắc user.
- Một việc, tối đa một lần hỏi về git; không gợi ý commit/push/PR khi việc đã được đồng ý. Trình bày cho user theo thẻ trong `.claude/skills/todo/cards.md`.
- Cấm kể cả khi user bảo: push `main`, `--no-verify`, commit secrets/`.env`.
- Không commit `.env`, secrets, `node_modules/`.
- **Tự quyết hay hỏi.**
  - **Tự quyết, báo gộp một dòng** `Đã tự chọn: … — đổi thì nói` (cuối tin, trước dòng trạng thái): chi tiết trong phạm vi việc đã giao, hoàn tác được trước khi merge, không tốn thêm đáng kể. Ví dụ: tên hàm/biến/file, cách viết code, câu chữ docs nội bộ, thứ tự bước, cách test.
  - **Hỏi, phương án khuyến nghị đứng đầu:** xoá dữ liệu; quyết định sản phẩm (UI, hành vi, chữ user thấy); đổi phạm vi hay tiêu chí; tốn đáng kể (eval, model đắt, việc lớn); bảo mật/quyền; các mục "Hỏi user trước" ở trên. Không chắc thuộc nhóm nào → hỏi.
  - **Đánh giá ≠ làm:** user nhờ đánh giá / review / phản biện / đề xuất thì chỉ đề xuất (skill `phan-bien`); làm khi user nói rõ "làm / implement / áp dụng / duyệt".
  - **Đã hỏi thì chờ:** câu hỏi bị ngắt, bị từ chối hay chưa có trả lời không phải là đồng ý; hỏi lại.
- Chỉ commit, push, mở PR khi đã xong trọn một chức năng hoặc một việc (code + test + docs đã kiểm, mọi tiêu chí của việc trong `todo/` đạt, trừ tiêu chí tick bằng CI); không commit lẻ tẻ giữa chừng.

## Quy trình Git

- Không push thẳng `main`. Mỗi việc một nhánh ngắn từ `origin/main`: `feat/…`, `fix/…`, `chore/…`, `docs/…`. Hook `.githooks/pre-push` từ chối push vào `main` (bật tự động khi `pnpm install`); agent trong 5ilence bị Risk Engine chặn (`GIT_PUSH_DEFAULT`, `GIT_NO_VERIFY`).
- Commit theo Conventional Commits. Xong việc thì mở PR vào `main`, đợi CI xanh, **squash merge**, xoá nhánh.
- CI chạy trên mọi PR, base là `main` hay nhánh khác (PR xếp chồng cũng có CI):
  - `ci.yml` chạy trên **mọi** PR, kể cả PR chỉ đổi `docs/` hay `*.md`, để luôn có `ci-ok` (cổng merge `scripts/pr-merge.mjs` cần nó). `tsc` và `vitest` của lõi + Studio (job `studio`) chạy khi có file ngoài `docs/` và `*.md` (bộ lọc `code`) hoặc đụng file docs mà test TS đọc (bộ lọc `studio_docs`, hiện là `docs/security/risk-catalog.md`), còn lại là skipped. Check tổng `ci-ok` đỏ khi có job hỏng hoặc bị huỷ. File trong `docs/` hoặc `*.md` mà test TS đọc thì thêm vào `studio_docs`.
  - `cache-cleanup.yml`: PR đóng thì xoá cache của PR đó.
  - `docs-check.yml`: rule `.claude/rules` hợp lệ, frontmatter docs hợp lệ.
  - Không có workflow eval trên CI (ADR 0004).
  - `main-guard.yml` chạy sau mỗi lần push `main`: commit không đi qua PR đã merge với CI xanh (hoặc force-push) thì mở issue nhãn `main-guard` và job đỏ. Repo public có ruleset cho `main` (bắt PR, bắt check `ci-ok`, chặn force-push và xoá, không ai bypass) nên GitHub chặn ở phía server; `main-guard` là lưới phát hiện khi ruleset bị tắt hoặc bị vượt.
- Test RED chờ việc sau phải có `it.skip` kèm lý do và mã việc; bỏ skip khi làm việc đó. Không để CI đỏ kéo dài.
