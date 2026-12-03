---
id: T-104
title: Rà docs theo mục đích đa AI, sửa ADR 0007
type: docs
status: in-progress
phase: verify
area: [docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: docs/T-104-docs-multi-ai-realign
pr:
created: 2026-12-03
updated: 2026-12-03
---

## Ý bạn

- 👤 **Yêu cầu:** không còn theo luật "chỉ Claude"; mục đích là đa nền tảng AI, không phụ thuộc một hãng, có lẽ không cần Agent SDK. Rà lại docs, mục đích, các việc để thấy chỗ nào trái mục đích mới; xem lại ngôn ngữ, công nghệ; rà ADR 0007.
- 👤 **Yêu cầu:** hiện chỉ một mình dùng; có thể share cho team nhỏ sau, bây giờ không cần quan tâm.
- 🤖 **Trả lời:** giữ Agent SDK làm adapter riêng của Claude; thứ cần gỡ là lõi coi kho chat của Claude là sự thật (`listSessions`/`renameSession`/`deleteSession`/`archiveSession` trong `core.ts`, `rewindFiles`, `getContextUsage`, luật đọc `~/.claude/settings.json`). Giữ TypeScript cả app (Electron + lõi Node), xoá Rust (T-034, T-035).
- 👤 **Chọn:** thêm việc docs lên đầu Next, làm ở chat mới.
- Nguồn: chat review T-102 (`local_5cc5f756`) · 2026-12-03

## Mục tiêu

Docs nói đúng một hướng: 5ilence điều phối nhiều AI coding qua CLI ([ADR 0007](../../docs/adr/0007-multi-ai-orchestration.md)), một người dùng, lõi TS. Phiên sau đọc docs không còn bị dẫn về "bám Claude CLI / clone Claude desktop / Engine Rust".

## Phạm vi

**Làm:**
- `docs/PRD.md`: viết lại Mục đích, Audience (một người, có thể share team nhỏ sau — không thiết kế cho việc đó), Jobs, Non-goals, NFR (bỏ sidecar Rust, `config/models.yaml`).
- ADR 0001, 0002: đánh dấu đã bị thay (Engine Rust). ADR 0004: ghi rõ phần Mục đích bị ADR 0007 thay (ADR 0007 đã nói, file 0004 chưa).
- `docs/adapters/migration.md`: giai đoạn 3 bỏ "ngang Claude desktop", giai đoạn 5 "Backend thứ hai" trỏ sang ADR 0007 / T-103.
- `docs/adapters/desktop-parity.md`: chuyển lưu trữ hoặc đánh dấu không còn là lộ trình; sửa link tới nó.
- `docs/adapters/claude-sdk.md`: bảng "Backend sau" bỏ dòng Cursor và ghi chú "agy dự phòng MCP", trỏ sang ADR 0007; ghi Agent SDK là adapter riêng của Claude.
- ADR 0007, sửa theo review 2026-12-03:
  1. Thứ tự trong đợt: làm trước review khác hãng chỉ đọc (Claude viết, Codex review ở phiên mới), rồi mới giao việc được sửa file.
  2. Bảng tính năng giữ/mất khi bỏ kho chat của Claude (tên chat, xoá, lưu trữ, rewind, đếm context); rewind chuyển sang bản chụp git của lõi (`packages/core/src/git/snapshot.ts`) cho mọi CLI.
  3. Đường dẫn lưu chat cho macOS/Linux (đang chỉ `%LOCALAPPDATA%`).
  4. Ghi: chuyển Accepted sau khi T-102 có kết quả (không tự đổi ở việc này).
  5. Decision 1: quyền do user chọn — xem Thiết kế (chốt ở cổng duyệt).
- `docs/README.md`, `docs/codemap.md` theo các file trên; `npm run check:docs`.

**Không làm:** sửa code; `AGENTS.md`/`CLAUDE.md` (mục Stack còn tả Rust — sửa sau T-035, cần hỏi user); viết lại spec UI `docs/frontend/`.

## Đọc trước

- `docs/PRD.md` (75 dòng, cả file); `docs/adr/0007-multi-ai-orchestration.md` (cả file).
- `docs/adr/0001-architecture.md`, `0002-harness-architecture.md`: chỉ frontmatter + dòng Status.
- `docs/adr/0004-backend-adapters.md`: frontmatter, dòng "Bị thay một phần" (đã có), mục **Mục đích**.
- `docs/adapters/migration.md`: frontmatter, đầu file, Giai đoạn 3, Giai đoạn 5, Docs cần sửa theo.
- `docs/adapters/claude-sdk.md`: đầu file, mục **Backend sau (chưa làm)** (cuối file).
- `docs/README.md` dòng ~47 (5ilence CLI "dùng chung Engine"), ~55–66 (mô tả PRD, ADR, migration).
- Dữ kiện cho bảng giữ/mất của ADR 0007: `packages/core/src/core.ts` dòng 1, 49–54 (`listSessions`/`renameSession`/`deleteSession`/`archiveSession` của Agent SDK); `packages/core/src/backends/claude/context.ts` (đếm context); `packages/core/src/git/snapshot.ts` (bản chụp git); `packages/core/src/sessions/personal.ts` → `coreDataDir()` (`SILENCE_CORE_DATA`, không thì `%LOCALAPPDATA%`, không thì `~/.local/share`, + `silence/core`).

## Bối cảnh

- `desktop-parity.md` **đã** có `status: superseded` và khung "Đã bị thay" (làm cùng ADR 0007); chỉ còn sửa câu dẫn dòng 9 cho khỏi nói như lộ trình hiện hành. Không chuyển file vào lưu trữ: T-090 và nhiều việc trong archive link tới nó.
- ADR 0004 đã có dòng "Bị thay một phần"; còn thiếu: description trong frontmatter vẫn nói "quanh Claude CLI", và mục Mục đích chưa có ghi chú tại chỗ.

## Thiết kế

- **Một hướng:** PRD là nguồn mục đích ngắn, trỏ ADR 0007 cho chi tiết; không chép lại.
- **Đánh dấu thay, không xoá:** ADR cũ giữ nội dung, thêm dòng "Bị thay" + `status: superseded` trong frontmatter, để lịch sử còn tra được.
- **Quyền do user chọn, user chịu trách nhiệm** (user chốt ở cổng duyệt 2026-12-03, thay câu hỏi "CLI trượt cổng vào"): không loại CLI nào. Chế độ 5ilence ánh xạ sang chế độ tương đương của CLI. CLI gửi được yêu cầu duyệt sang lõi → đủ mọi chế độ. CLI không gửi được → Manual và Auto mờ trong menu của CLI đó kèm lý do; Accept edits, Bypass và work mode chỉ đọc (Ask/Plan) vẫn chọn được, kèm cảnh báo rủi ro (như Bypass hôm nay). Cảnh báo phải nói chặn cứng không áp được với CLI đó. `delegate` quyền `edit`/`shell` sang CLI không gửi được yêu cầu duyệt chỉ khi chế độ là Accept edits hoặc Bypass.
- Spec quyền `docs/security/permissions.md` không sửa ở việc này (đường dẫn cần hỏi); lệch thì ghi Phát sinh.

## Kế hoạch

- [x] 1. `docs/PRD.md`: viết lại frontmatter description, dòng Status/Audience/Success, Mục đích (đa AI qua CLI, trỏ ADR 0007; tám trụ giữ một câu), Persona → "Người dùng" (một người, có thể share team ≤4–5 sau, không thiết kế cho việc đó), Jobs (chat với AI chọn được; AI giao việc cho AI khác; review khác hãng; diff + audit + Risk Engine; điều khiển từ điện thoại), Non-goals (fork VS Code, đa tenant, gọi API model trực tiếp, làm lại vòng agent của hãng), NFR (bỏ sidecar Rust, named pipe → TCP loopback + token; lõi TS tách tiến trình), Success metrics (bỏ eval 22 task/Auto; thay bằng số liệu phiên từ event log), Principles (bỏ gateway OpenAI-compatible, `config/models.yaml`). Kiểm: `rg -n "Rust|models.yaml|Engine|Claude desktop|gateway" docs/PRD.md` chỉ còn câu nói đã bỏ.
- [x] 2. ADR 0001, 0002: frontmatter `status: superseded`, dòng `**Bị thay:**` trỏ ADR 0004 (lõi TS) + T-035 (xoá Rust). ADR 0004: sửa description; ghi chú ngay đầu mục **Mục đích** "tầng 1, 2 bị ADR 0007 thay; tầng 3 còn hiệu lực". Kiểm: đọc lại 3 đầu file.
- [x] 3. `docs/adapters/migration.md`: description; đầu file trỏ ADR 0007; Giai đoạn 3 đổi tên "Việc nền và quy trình" (bỏ "ngang Claude desktop", "Xong khi" không còn dựa vào danh mục clone); Giai đoạn 5 → "Đa AI" trỏ ADR 0007 / T-103 / T-102; mục Docs cần sửa theo bỏ dòng đã làm. `desktop-parity.md` dòng 9: câu dẫn ở thì quá khứ. Kiểm: `rg -n "desktop-parity|ngang tính năng" docs/adapters/migration.md`.
- [x] 4. `docs/adapters/claude-sdk.md`: đầu file ghi Agent SDK là adapter riêng của Claude, một trong nhiều adapter (ADR 0007); mục Backend sau → "Backend khác": bỏ dòng Cursor, Codex/agy trỏ ADR 0007 + T-102, đoạn dự phòng MCP ghi là "Later, chỉ làm khi cần".
- [x] 5. ADR 0007: (a) mục mới **Thứ tự làm**: đợt 1 review khác hãng chỉ đọc (Claude viết, Codex review ở phiên mới), đợt 2 giao việc được sửa file; (b) bảng **Giữ/mất khi bỏ kho chat của Claude**: tên chat, xoá, lưu trữ, rewind (→ `git/snapshot.ts` cho mọi CLI), đếm context, danh sách phiên ngoài (terminal) — mỗi dòng: hiện dùng gì, sau ADR thì sao; (c) Decision 2 đường dẫn: `<thư mục dữ liệu lõi>/chats/<chat-id>/`, theo `coreDataDir()` (Windows `%LOCALAPPDATA%\silence\core`, macOS/Linux `~/.local/share/silence/core`, ghi đè bằng `SILENCE_CORE_DATA`); (d) Status: "Chuyển Accepted sau khi T-102 có kết quả"; (e) Decision 1 viết lại theo **Thiết kế** (quyền do user chọn, mờ Manual/Auto khi CLI không gửi được yêu cầu duyệt, cảnh báo nói rõ chặn cứng không áp được); Decision 6 thêm luật `delegate` tương ứng.
- [x] 6. `docs/README.md` (mô tả PRD, ADR 0001/0002/0004, migration, dòng 5ilence CLI), `docs/codemap.md` nếu có câu trỏ sai; `npm run check:docs`.

## Tiêu chí xong

- [x] PRD không còn tả Engine Rust, `config/models.yaml`, gateway, "thay Claude desktop" như hướng hiện hành; Mục đích trỏ ADR 0007 — kiểm: `rg -n "Rust|models.yaml|gateway|desktop app" docs/PRD.md` + đọc lại → chỉ còn câu nói đã bỏ (dòng 7, 32, 33)
- [x] ADR 0001, 0002 có `status: superseded` và dòng Bị thay; ADR 0004 description và mục Mục đích ghi phần bị ADR 0007 thay — kiểm: `rg -n "^status:|Bị thay" docs/adr/000[124]*.md` → 0001, 0002 `superseded` + dòng Bị thay; 0004 có ghi chú ở dòng 16 và mục Mục đích
- [x] migration.md không còn "ngang tính năng Claude desktop" làm mục tiêu; Giai đoạn 5 trỏ ADR 0007/T-103 — kiểm: `rg -n "ngang|desktop-parity|Backend thứ hai" docs/adapters/migration.md` → không còn "ngang", "Backend thứ hai"; dòng 107 "Giai đoạn 5 — Đa AI"
- [x] claude-sdk.md không còn dòng Cursor; ghi Agent SDK là adapter riêng của Claude — kiểm: `rg -n "Cursor|adapter riêng" docs/adapters/claude-sdk.md` → không còn Cursor; dòng 10 "adapter riêng"
- [x] ADR 0007 có đủ 5 sửa (thứ tự làm, bảng giữ/mất, đường dẫn đa nền tảng, ghi chú Accepted sau T-102, Decision 1 quyền do user chọn) — kiểm: `rg -n "Thứ tự làm|Giữ / mất|SILENCE_CORE_DATA|Accepted|mờ" docs/adr/0007-multi-ai-orchestration.md` → thấy đủ: Status dòng 10, Decision 1 mờ dòng 40, SILENCE_CORE_DATA dòng 45, mục 10, mục 11
- [x] `npm run check:docs` xanh — kiểm: `npm run check:docs` → OK: 28 file docs


## Phát sinh

- Spec quyền `docs/security/permissions.md` chưa tả luật mới của ADR 0007 Decision 1 (chế độ mờ theo CLI, cảnh báo "chặn cứng không áp được"); sửa khi làm T-103 (đường dẫn `docs/security/` cần hỏi user).
- Bảng Tên sản phẩm trong `docs/README.md` còn tả 5ilence Engine/Agent là Rust; sửa cùng T-035.

## Nhật ký

### 2026-12-03 · cổng duyệt · Opus
- Quyết định: user duyệt Kế hoạch, chọn "quyền do user chọn" cho Decision 1 (xem Thiết kế); `desktop-parity.md` giữ tại chỗ
- Bước kế: bước 1 (PRD)

### 2026-12-03 · bước 6 · Opus
- Xong 6 bước; rút gọn description của claude-sdk, ADR 0004, 0007 (giới hạn 200 ký tự của check:docs)
- Bước kế: PR, merge, đóng việc
