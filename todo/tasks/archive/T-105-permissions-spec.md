---
id: T-105
title: Viết lại spec quyền theo lõi TS và ADR 0007 (gộp T-144)
type: docs
status: done
phase: verify
area: [docs]
size: M
model: opus
model-build: sonnet
depends: [T-102]
branch: docs/T-105-permissions-spec
pr: 308
created: 2026-12-04
updated: 2026-12-13
---

## Ý bạn

- 🤖 **Đề xuất:** gộp T-105 và T-144 vì cùng sửa `docs/security/permissions.md`; tài liệu nửa sau tả Engine Rust đã xoá.
- 👤 **Yêu cầu:** "Làm T-105: Tự động làm, không cần hỏi tôi" — đề xuất bằng Opus high, rà bằng phản biện độc lập tới khi sạch (≤ 3 vòng), tự làm tới merge.
- Nguồn: chat «task trong later cần thiết làm» · 2026-12-13

## Mục tiêu

`docs/security/permissions.md` chỉ tả hành vi thật của lõi TS với cả ba CLI (Claude, Codex, agy), kể cả ADR 0007 Decision 1 (CLI không gửi được yêu cầu duyệt) và nút Dừng (T-110, T-144). Người đọc spec không còn bị dẫn sai bởi phần Engine Rust đã xoá ở T-035.

## Phạm vi

**Làm:** viết lại `docs/security/permissions.md`; sửa các chỗ trỏ vào mục bị xoá (`docs/security/backlog.md` dòng Sandbox / Tự chủ / Bypass, `docs/frontend/chat.md` khối thẻ Engine, `docs/README.md` dòng mục lục); sửa các dòng Engine Rust trong rule `.claude/rules/security-permissions.md` (rule chép lại spec, AGENTS.md → "đổi hành vi thì cập nhật spec + rule").
**Không làm:** đổi code, đổi hành vi app; sửa comment code cũ (ghi Phát sinh); viết lại `risk-catalog.md`, `threat-model.md`.

## Đọc trước

- Code: `packages/core/src/permissions/modes.ts` (`levelOf`, `modeAction`, `askModeAllows`), `sessions/manager.ts` (`decideInner` bước 0–3, `abort`, `denyPending`, `askUser`, `taint`, `toClient` case `tool.end`), `risk/classify.ts` (dòng `TAINTED_CONTEXT`), `backends/*/index.ts` (`decide: "callback"`, comment đầu file), `backends/claude/toolMap.ts::isUntrustedOutput`, `backends/codex/toolMap.ts` (`mcpToolCall` → `untrusted`), `backends/agy/index.ts` (strict check, `untrusted`).
- `docs/adr/0007-multi-ai-orchestration.md` → Decision 1, Decision 6, "Đã kiểm (T-102)".
- Policy: `packages/core/policy/default_policy.yaml` (`hard_block`, `bypass_countdown`, `bypass_ask`, `never_remember`, `taint_codes`).

## Bối cảnh

- T-035 xoá Engine Rust (sandbox Windows, Tự chủ, thẻ leo thang, `.silence/permissions.json`, `proc_start`/`http_check` của Engine).
- T-102 kiểm thật: Codex (`approvalPolicy: "untrusted"`) và agy (`--gemini-dir` + `toolPermission: "strict"`) đều gửi được yêu cầu duyệt về lõi.
- T-110: Dừng từ chối thẻ đang chờ và mọi lệnh sau đó.

## Thiết kế

Sự thật đã đối chiếu với code (2026-12-13; phản biện độc lập vòng 1 xác nhận và bổ sung):
- **Cả ba adapter khai `decide: "callback"`**: mọi lệnh sửa file và chạy lệnh của model đi qua `decide` → `decideInner` ở mọi chế độ quyền (đã kiểm trên Windows, T-102). Chế độ của CLI không bao giờ nới hơn lõi: Claude `default`/`plan`, Codex `untrusted` + sandbox `workspace-write`/`read-only`, agy `strict`. Nhóm "không gửi được" của Decision 1 hiện rỗng; agy không đạt `strict` thì mọi `start` bị từ chối tới khi lõi khởi động lại (chặt hơn Decision 1). `Capabilities.decide = "mcpOnly"` chỉ được đọc ở `startTurn` (chờ snapshot trước khi gửi tin); UI làm mờ Manual/Auto theo CLI và luật `delegate` từ chối CLI không gửi được (Decision 6) **chưa làm**.
- **Ngoại lệ phải ghi rõ** (lõi không thấy trước khi chạy):
  - Codex: công cụ MCP có `readOnlyHint` chạy không hỏi (chỉ `mcpServer/elicitation/request` tới `decide`), kể cả ở Ask/Plan; MCP của user trong `~/.codex` được nạp.
  - Codex trên macOS/Linux: `untrusted` tự chạy lệnh chỉ đọc "an toàn" (`docs/adapters/codex-app-server.md`); T-102 chỉ kiểm Windows.
  - Codex `webSearch`: không có trong `itemStart`/`itemEnd` → không `decide`, không taint (chưa kiểm Codex có bật mặc định không).
  - agy: ghi trong thư mục dữ liệu riêng của agy (plan, ghi chú) không hỏi, theo thiết kế; kiểm `strict` lúc chạy phát hiện **sau khi** lệnh đã chạy (`breaksStrict` khi `completed`), loại ngoài `GATED` không kiểm.
  - Hook của user trong CLI (Claude nạp `settingSources` có `user`) chạy lệnh ngoài `decide`.
- **Thứ tự quyết định** (`decide` + `decideInner`): chờ snapshot đầu lượt (bỏ qua khi đã Dừng) → (0) đã Dừng: từ chối, không thẻ → (1) luật deny → file plan của Claude ở Plan: cho phép → (2) Ask/Plan chỉ đọc → (3) chặn cứng / ngoại lệ Bypass → luật ask → luật allow (không cho đỏ, không cho `never_remember`) → chế độ → Manual hỏi `delegate` (trừ khi luật allow khớp) → cần hỏi mà không người trông: từ chối → thẻ. Lỗi trong harness = từ chối.
- **Dừng** (`abort`): lượt còn trong hàng chờ → bỏ khỏi hàng; nếu không: từ chối mọi thẻ đang chờ, đặt `aborted`, ngắt AI con, chỉ ngắt CLI khi tin đã gửi (`running && sent`); lệnh sau đó bị từ chối (`STOPPED_REASON`, audit `stopped: true`), không thẻ. agy sau khi ngắt trả `CANCELLED` không gọi `decide` nên không có dòng audit `stopped`. Thẻ câu hỏi đang chờ thành "user bỏ qua". AI con: spec chỉ ghi "bị ngắt" (bản sao `view` giữ `aborted` cũ → lỗi, ghi Phát sinh). Thẻ hết hạn vì lượt kết thúc trước (T-107) → từ chối.
- **Taint**: đặt khi kết quả công cụ được adapter báo `untrusted` (Claude `WebFetch`/`WebSearch`/MCP ngoài lõi; Codex MCP; agy `fetch`/`other`), công cụ của lõi tự báo, review (T-185). Lệnh shell tải mạng (`curl`, `iwr`) **không** gây taint (`bringsExternalContent` không ai gọi). Spec ghi đúng hiện trạng.
- **Bypass**: `FS_DELETE_SYSTEM`, `DISK_DESTROY` hỏi + đếm ngược 30 s rồi từ chối; `SECRET_EXFIL` hỏi; `POLICY_TAMPER` chạy. Luật deny và Ask/Plan vẫn thắng.
- **Trả lời thẻ dạng cũ** `{allow, scope}`: `scope: session|workspace` hoặc `remember` = `allow_always` (luật lưu đĩa).
- Lõi TS không có sandbox riêng, Tự chủ, thẻ leo thang, `.silence/permissions.json`, trace `policy.blocked`.
- Mục TS đang nằm trong phần Engine phải giữ: `never_remember` + ngoại lệ lệnh verify (T-161), thông báo desktop. Có thật ở TS: cổng cấu hình repo (`repoConfig/review.ts`) → mục ngắn "Cấu hình repo và MCP".

Phương án cho phần Engine Rust:
- **a) Xoá khỏi spec, giữ bài học** (đã chốt; phản biện độc lập đồng ý là rẻ và an toàn nhất): bài học sandbox Windows gom vài dòng vào `backlog.md`; bản đầy đủ: `git show bc4facd:docs/security/permissions.md`.
- b) File lưu trữ riêng: bỏ, git đã giữ. c) Giữ kèm banner: bỏ, đó là lỗi cần sửa.

Bố cục mới: Tóm tắt → Mức rủi ro → Chế độ quyền → Work mode Ask/Plan → CLI gửi yêu cầu duyệt về lõi (+ ngoại lệ, + luật Decision 1/6 chưa làm) → Thứ tự quyết định → Luật allow/ask/deny → Thẻ hỏi → Dừng → Taint (tổng quát; chi tiết công cụ lõi giữ ở mục trình duyệt) → Công cụ của lõi và trình duyệt của agent (giữ nguyên tên mục và nội dung) → Cấu hình repo và MCP → Không người trông → Nạp hướng dẫn cho AI → Tham khảo → Chưa làm.

Ràng buộc: không tả hành vi chưa có như đã có; mỗi khẳng định trỏ được tới code/test hoặc ADR đã kiểm. Giữ đúng tên mục "Công cụ của lõi và trình duyệt của agent" và mục "Taint giữ cho cả chat" (link từ `playwright.ts`, `protocol.md`, `risk-catalog.md`).

## Kế hoạch

1. [x] Viết lại `docs/security/permissions.md` theo bố cục trên; frontmatter `description` mới, `code:` thêm ba file `backends/{claude,codex,agy}/index.ts` (check:docs kiểm từng đường dẫn, không nhận glob).
2. [x] `docs/security/backlog.md`: dòng Sandbox và Tự chủ ghi là việc của Engine đã xoá, lõi TS chưa có, kèm bài học; dòng "Bypass/YOLO" chuyển sang đã làm; không link vào mục đã xoá.
3. [x] `docs/frontend/chat.md`: bỏ khối "Engine Rust (đóng băng)" của thẻ quyền (UI hiện hành không dùng).
4. [x] `docs/README.md`: dòng mục lục của permissions.md.
5. [x] `.claude/rules/security-permissions.md`: bỏ dòng Engine (thẻ leo thang, Tự chủ, `rpc::client_permission_allowed`, `silence_tools::mutates`, `.silence/*.json`, "workspace policy", eval `ask_perm`), thay bằng điều của lõi TS. Rule chỉ đổi chữ, không đổi luật chặn → không cần chạy toàn bộ test lõi ở máy (ghi trong PR).
6. [x] Đóng việc trong PR: xoá dòng T-105 khỏi mục lục, `DONE.md`, chuyển file vào archive.

## Tiêu chí xong

- [x] Spec không còn tả Engine Rust — kiểm: `rg -n "Engine Rust|crates/|\.rs\b|silence-engine|autonomous|Tự chủ|sandbox_covers|\.silence/(permissions|network|mcp)\.json|proc_start|http_check|policy\.blocked" docs/security/permissions.md` chỉ còn câu lịch sử (trỏ git) hoặc mục Chưa làm → còn 2 dòng: con trỏ git (dòng 16) và giá trị cũ `autonomous` → `auto` (dòng 50)
- [x] Spec có mục CLI gửi yêu cầu duyệt (3 CLI, ngoại lệ, Decision 1/6) và mục Dừng, khớp code — kiểm: phản biện độc lập vòng cuối không còn lỗi → vòng 3 chỉ còn lỗi chữ, đã sửa hết
- [x] Không link nào trỏ vào mục đã xoá — kiểm: `rg -n "permissions\.md\)? → (Sandbox Windows|Chế độ Tự chủ|Card hỏi|4 tầng|Gắn vào Engine|MCP server|Chọn chế độ|Lộ trình|Risk Engine)" docs .claude packages apps` rỗng → 0 dòng
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 31 file
- [x] Rule hợp lệ — kiểm: `pnpm check:rules` → OK 6 rule
- [x] CI xanh — kiểm: `ci-ok` của PR → PR #308 pass

## Phát sinh

- Lệnh shell tải mạng (`curl`, `iwr`, `NET_ACCESS`) không đặt taint: `Verdict.bringsExternalContent` không ai gọi (từ PR #41).
- Codex: công cụ MCP `readOnlyHint` chạy không qua lõi, kể cả ở Ask/Plan; `webSearch` không được map (không `decide`, không taint).
- Dừng không tới AI con: con quyết định trên bản sao `view = {...s}` nên `aborted`/`cardGen` cũ (`manager.ts` ~2360, ~2638); thẻ của con hết hạn thành EXPIRED thay vì STOPPED.
- Chữ cũ còn tả Engine/chế độ cũ: `default_policy.yaml` (dòng "only the Engine may write", link mục đã xoá), khoá chết `sandbox_covers`/`always_ask`/`never_escalate` (vẫn bắt buộc trong `policy.ts`), `risk-catalog.md` (dòng Engine/Tự chủ), `threat-model.md:28` (taint mạng, workspace policy), `backlog.md` các dòng hook `beforeShell`, "Hoàn tác cho lệnh shell", composer.md:43 (`SessionMode::read_only`), comment `App.tsx:1384`, `protocol/src/index.ts:200`, `Capabilities.sandbox` không ai đọc.
- Bấm "Luôn cho phép" khi `.claude/settings.local.json` hỏng: `addClaudeRule` ném lỗi, `askUser` không bắt → lệnh bị từ chối như lỗi harness thay vì chạy một lần (`manager.ts` ~2286).
- Comment `taint_codes` trong `default_policy.yaml` nói các mã này đặt taint, trái với code.

## Nhật ký

### 2026-12-13 · design · Opus
- Quyết định: phương án a; gộp T-144; thêm rule `security-permissions.md` vào phạm vi vì nó chép lại các dòng Engine của spec.
- Phát hiện: nhóm "không gửi được yêu cầu duyệt" của Decision 1 đang rỗng (cả 3 adapter `decide: "callback"`).
- Bước kế: phản biện độc lập rồi build bước 1.

### 2026-12-13 · phản biện vòng 1 · Opus
- Phản biện độc lập: 3 lỗi chặn (câu "mọi lệnh qua lõi" nói quá — Codex MCP chỉ đọc, agy thư mục riêng, hook CLI; tiêu chí 1 và 3 không kiểm được như viết), 9 điểm nên sửa (thứ tự quyết định thiếu bước, Dừng với AI con, `code:` không nhận glob, chat.md ngoài phạm vi…). Đã sửa Thiết kế, Kế hoạch, Tiêu chí, Phát sinh.

### 2026-12-13 · build + phản biện vòng 2–3 · Opus
- Vòng 2: 4 điểm (mục Nạp hướng dẫn, Tham khảo, phạm vi cổng cấu hình repo, câu về AI con) → đã gộp khi viết. Vòng 3 trên bản đã viết: 2 lỗi chữ (Codex có `submit_plan`; JSON hỏng làm lệnh bị từ chối) + 4 lỗi nhỏ → đã sửa. Dừng ở vòng 3 theo giới hạn.
- Rule chỉ đổi chữ, không đổi luật chặn: không chạy toàn bộ test lõi ở máy.
