# 5ilence — hướng dẫn cho agent (Claude Code) khi build repo này

Repo monorepo xây nền tảng 5ilence (Electron Studio + lõi TS `packages/core`). Engine Rust cũ (`crates/`) đã xoá ở T-035; Rust chỉ còn ở `native/sandbox`.

Danh mục tài liệu: [`docs/README.md`](docs/README.md), hoặc `rg -m1 "^description:" docs` (mỗi file một dòng mô tả); rồi chỉ mở 1–2 file cần thiết. Brand ↔ code: mục **Tên sản phẩm** trong `docs/README.md`.

Tìm code: grep từ khoá trong [`docs/codemap.md`](docs/codemap.md) (`rg -n "<từ khoá>" docs/codemap.md`; câu hỏi → file + hàm) trước khi grep rộng; không đọc cả file.

## AI làm, người duyệt

Chỉ AI viết, đọc và sửa code ở repo này; user đưa ý tưởng, duyệt kết quả và rủi ro (user, 2026-12-26).

- **Không lấy giới hạn của người viết code làm lý do.** Trước khi áp một luật hay thói quen, hỏi: nó còn đúng khi chỉ AI đọc và viết code không? Không thì bỏ. Đừng bác một phương án vì khó viết, nhiều code, phải viết lại hay ngôn ngữ khó (vd Rust); chọn theo kết quả: đúng, nhanh, an toàn, máy kiểm được.
- **Giới hạn vẫn thật thì nêu ra:** kiểm chứng được hay không, thời gian CI và máy, hạn mức AI, các chat sửa đụng nhau, việc không hoàn tác được (mất dữ liệu, lộ bí mật), thời gian chú ý của user.
- **Không hỏi user về code.** Hỏi về kết quả, hành vi và rủi ro, nói hậu quả bằng lời thường.
- Không nới các mục **Hỏi user trước** ở phần Tự chủ, và không phải cớ để làm quá phạm vi việc.

## Stack và lệnh

- Studio (UI): `apps/studio` — renderer chỉ `window.silence.rpc` → main → lõi TS (`packages/core`, chạy trong utility process, JSON-RPC qua MessagePort).
- Lõi / harness: `packages/core` — Risk Engine, chế độ quyền, nhật ký sự kiện, adapter từng CLI (Claude qua Agent SDK, Codex `app-server`, agy ACP).
- Protocol: `packages/protocol` (TS). Lệnh RPC đăng ký ở `packages/core/src/core.ts`.
- App điện thoại (PWA): `apps/studio/src/remote` — không phải renderer Studio; nối lõi qua WebSocket (`packages/core/src/api/remote.ts`), không qua `window.silence.rpc`. Spec: `docs/frontend/phone.md`.
- Sandbox cho việc vắng mặt: `native/sandbox` (Rust, chỉ Windows) — `docs/adr/0008-own-windows-sandbox.md`.
- Shell: PowerShell.
- Chạy UI: `pnpm install` rồi `pnpm studio` (`pnpm desktop` vẫn alias). Live watch (UI HMR; sửa `packages/core` thì build lại lõi và mở lại Studio): `pnpm studio:watch` (README → Live watch).

## Ràng buộc

- Renderer không gọi model; không fs/shell/MCP trực tiếp; không napi-rs làm IPC chính.
- Không fork VS Code trong phạm vi năm 1 của [`docs/PRD.md`](docs/PRD.md).
- File code quá 2.000 dòng được thêm tối đa 10 dòng mỗi PR (job CI `long-files`; thử ở máy: `pnpm check:long-files`): chức năng mới viết ở file riêng, cần thêm dây nối thì chuyển một cụm liên quan ra ngoài trong cùng PR. Không chia PR nhỏ để lách.
- Sản phẩm: diff + audit; chế độ quyền mặc định **Auto** (an toàn thì tự chạy có hiển thị; vàng/đỏ thì hỏi kèm giải thích; chặn cứng thì từ chối — `docs/security/permissions.md`). **Bypass permissions** chỉ do user tự bật bằng công tắc trong Settings (cấu hình repo không bật được); vẫn hiển thị mọi bước và ghi audit. Chặn cứng ở Manual / Accept edits / Auto: xoá hệ thống (`FS_DELETE_SYSTEM`), phá đĩa/khởi động (`DISK_DESTROY`), sửa file quyền (`POLICY_TAMPER`), gửi bí mật ra ngoài (`SECRET_EXFIL`). Không bind LAN.
- Nói với user tiếng Việt.

## Sửa X thì đụng đâu

- Lõi / adapter: thêm hoặc sửa test lõi (chạy theo **Test theo phạm vi** bên dưới); test chạy CLI thật (`*.live.test.ts`) chỉ chạy tay khi đổi adapter.
- UI: đọc spec `docs/frontend/` và rule `.claude/rules/frontend-*.md` trước khi sửa; đổi hành vi thì cập nhật spec + rule.
- Câu trả lời agent trong app (Markdown user-facing): dùng system prompt có sẵn của từng CLI, phần 5ilence nối thêm ở `packages/core/src/delegate/delegate.ts` (`DELEGATE_HINT`, `CHILD_SYSTEM`); hợp đồng UI/Copy: `docs/frontend/chat.md`; việc chưa làm: `docs/frontend/chat-markdown-roadmap.md`.
- Rule agent: `.claude/rules/*.md` (frontmatter `paths:`) — sửa xong chạy `pnpm check:rules`.
- Docs: mỗi file trong `docs/` có `description` ở frontmatter; sửa docs thì `pnpm check:docs`.

## Test theo phạm vi

- `packages/core/**`: `pnpm --filter @silence/core typecheck` và **chỉ file test của phần vừa sửa** (vd `pnpm --filter @silence/core exec vitest run src/sessions/manager.test.ts`). Toàn bộ test lõi để CI chạy, không chạy ở máy (máy đang nhiều chat thì mất hơn 30 phút); tiêu chí "test lõi xanh" ghi `(CI)`, để trống, đạt khi `ci-ok` xanh. Chạy toàn bộ ở máy đúng một lần khi: đổi luật chặn lệnh (`.claude/rules/security-permissions.md`), hoặc CI vừa đỏ vì lỗi lan. `vitest related` không thay được: với `manager.ts` nó chọn nửa bộ test (~3 phút). Sửa `src/browser/` thì chạy `src/browser/electron.test.ts` ở máy (CI không tải Electron nên luôn bỏ qua file này).
- `apps/studio/**`: `pnpm --filter @silence/studio exec tsc --noEmit -p .` và **chỉ test liên quan tới file vừa sửa**: `pnpm --filter @silence/studio exec vitest related --run <file đã sửa, tính từ apps/studio>` (nhiều file được). Cả bộ test Studio để CI chạy, tiêu chí ghi `(CI)`. `related` chỉ theo `import`: sửa `.css`, `.html` hay file mà test đọc từ đĩa thì nó không chọn test nào mà vẫn báo xanh, nên chạy thêm `pnpm --filter @silence/studio exec vitest run contrast PermissionCard src/remote`. Báo không tìm thấy `@silence/core` thì chạy `pnpm build:core` trước. UI thuần kiểm theo spec frontend.
- Kiểm Studio trên app thật (kể cả khi user nhờ "mở app test giúp"): Playwright trước, ở máy **chỉ chạy file spec liên quan** (`pnpm --filter @silence/studio test:e2e <tên>.spec.ts`), cả bộ để CI chạy (`docs/testing-e2e.md`); điều khiển máy (computer use) chỉ cho phần Playwright không với tới — hộp thoại Windows, khay, kéo thả từ Explorer, xem bằng mắt. Chi tiết: `.claude/rules/studio-e2e.md`.
- `packages/protocol/**`: `pnpm --filter @silence/core typecheck` (kiểm cả lõi lẫn protocol).
- `native/sandbox/**`: đứng trong thư mục đó chạy `cargo clippy --all-targets --locked -- -D warnings` và `cargo test --locked`; máy đã cài sandbox thì thêm bộ tấn công (`docs/security/permissions.md` → Sandbox). Cài và gỡ thật (`attack/lifecycle.mjs`) chỉ CI chạy.
- `scripts/**`: test cùng tên — `pnpm test:todo` (`todo-*.mjs`), `pnpm test:pr-merge`, `pnpm test:worktree-clean`, `pnpm test:git-hooks` (`.githooks/`), `pnpm test:long-files`. `pnpm test:pr-merge` gồm cả `pr-review.mjs`, `main-state.mjs`. CI chạy `todo`, `pr-merge`, `long-files`; hai lệnh còn lại phải chạy ở máy.
- `docs/**`, rule: `pnpm check:docs` / `pnpm check:rules`.

## Tự chủ

- Được: sửa code, chạy build/test, đọc log (không in API key).
- Tự làm, không cần hỏi (chỉ khi đã xong trọn một việc: code + test + docs đã kiểm, mọi tiêu chí đạt trừ tiêu chí `(CI)`, test/check theo phạm vi xanh; không commit lẻ tẻ giữa chừng): tạo nhánh việc, `git commit` (chỉ stage đúng file của việc), push nhánh việc (không force), mở PR, sửa CI đỏ trên nhánh của mình, **squash merge khi `ci-ok` xanh và PR rủi ro thấp** (không dính mục "Hỏi" dưới đây; PR lớn hoặc đụng `reviewPaths` trong `.claude/git-policy.json` thì hai AI độc lập soát thay user, `scripts/pr-merge.mjs` tự gọi), rồi xoá nhánh và cập nhật `todo/`.
- Hỏi user trước: merge PR rủi ro cao; amend hoặc force-push commit đã push, tag, release; có file thuộc việc khác (file do chính việc kéo theo — mục lục docs, codemap, test của file vừa sửa — thì làm luôn); chạm đường dẫn trong `highRiskPaths` của `.claude/git-policy.json` (đọc file, đừng nhớ danh sách); CI vẫn đỏ sau 2 lần sửa; AI soát nói PR nới quyền, nới bảo mật hoặc xoá dữ liệu user (kể cả việc đã duyệt trước, trừ khi user đã duyệt đúng điều đó); xung đột merge không tầm thường; có thay đổi dở của user trong thư mục (không được stage chúng).
  - Ngoại lệ: việc trong `todo/` mà user đã duyệt ở **cổng duyệt** (skill `todo`) — với riêng việc đó, agent được commit, push nhánh của việc, mở PR vào `main`, sửa CI, squash merge khi CI xanh và đủ tiêu chí, kể cả khi PR thuộc loại "hỏi". Tag, amend, force vẫn phải hỏi.
  - Ngoại lệ: PR gỡ đúng commit đang làm hỏng `main` thì tự merge, chỉ hỏi khi đụng `securityPaths` trong `.claude/git-policy.json` (user, 2026-12-26).
  - Việc nhỏ user nhờ trong chat (trong ngưỡng `.claude/git-policy.json`, không đụng `highRiskPaths`): câu nhờ = đồng ý, agent tự làm tới merge. Lớn hoặc rủi ro cao: hỏi một lần ở đầu. Chi tiết: skill `task-git` → Khi nào nhắc user.
- Một việc, tối đa một lần hỏi về git; không gợi ý commit/push/PR khi việc đã được đồng ý. Trình bày cho user theo thẻ trong `.claude/skills/todo/cards.md`.
- Cấm kể cả khi user bảo: push `main`, `--no-verify`, commit secrets/`.env`.
- Không commit `.env`, secrets, `node_modules/`.
- **Tự quyết hay hỏi.**
  - **Tự quyết, báo gộp một dòng** `Đã tự chọn: … — đổi thì nói` (cuối tin, trước dòng trạng thái): chi tiết trong phạm vi việc đã giao, hoàn tác được trước khi merge, không tốn thêm đáng kể. Ví dụ: tên hàm/biến/file, cách viết code, câu chữ docs nội bộ, thứ tự bước, cách test.
  - **Hỏi, phương án khuyến nghị đứng đầu:** xoá dữ liệu; quyết định sản phẩm (UI, hành vi, chữ user thấy); đổi phạm vi hay tiêu chí; tốn đáng kể (eval, model đắt, việc lớn); bảo mật/quyền; các mục "Hỏi user trước" ở trên. Không chắc thuộc nhóm nào → hỏi.
  - **Đánh giá ≠ làm:** user nhờ đánh giá / review / phản biện / đề xuất thì chỉ đề xuất (skill `phan-bien`); làm khi user nói rõ "làm / implement / áp dụng / duyệt".
  - **Đã hỏi thì chờ:** câu hỏi bị ngắt, bị từ chối hay chưa có trả lời không phải là đồng ý; hỏi lại.

## Quy trình Git

- Không push thẳng `main`. Mỗi việc một nhánh ngắn từ `origin/main`: `feat/…`, `fix/…`, `chore/…`, `docs/…`. Hook `.githooks/pre-push` từ chối push vào `main` (bật tự động khi `pnpm install`); agent trong 5ilence bị Risk Engine chặn (`GIT_PUSH_DEFAULT`, `GIT_NO_VERIFY`).
- Commit theo Conventional Commits. Xong việc thì mở PR vào `main`, đợi CI xanh, **squash merge**, xoá nhánh.
- CI chạy trên mọi PR (kể cả PR chỉ đổi docs) và luôn có check tổng `ci-ok`; merge chỉ khi `ci-ok` xanh và không check nào khác đỏ hay đang chạy (`ci-ok` không gồm `docs-check`; `scripts/pr-merge.mjs` kiểm cả hai). Test TS đọc file trong `docs/` hoặc `*.md` → thêm file đó vào bộ lọc `studio_docs` của `ci.yml`. Workflow, bộ lọc, ruleset `main`: [`docs/ci.md`](docs/ci.md).
- `main` đỏ (chạy lại một lần vẫn đỏ) thì ngừng merge PR code; gỡ PR gây hỏng trước, sửa ở PR khác. Script tự kiểm và chỉ định chat gỡ: [`docs/ci.md`](docs/ci.md) → **`main` đỏ**.
- Test RED chờ việc sau phải có `it.skip` kèm lý do và mã việc; bỏ skip khi làm việc đó. Không để CI đỏ kéo dài.
