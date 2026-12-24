---
id: T-321
title: Chat Codex thường không để lệnh nào chạy mà lõi chưa được hỏi
type: fix
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: opus
effort: high
effort-build: medium
depends: [T-280.5]
branch: fix/T-321-codex-chat-undecided
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 🤖 **Cảnh báo:** làm T-280.5 (PR 503, việc vắng mặt với Codex) thấy hai đường để lệnh chạy mà lõi không được hỏi; việc vắng mặt đã tránh, chat thường chưa.
- Nguồn: chat của T-280.5 giao sang · 2026-12-25. User chưa tự nêu; chờ duyệt ở cổng.

- 👤 **Chọn:** "Duyệt" · 2026-12-25

## Mục tiêu

Mọi lệnh và sửa file của chat Codex qua `decide` trước khi chạy. Cái nào vẫn lọt thì lượt dừng và báo lỗi.

## Phạm vi

**Làm:** `backends/codex/index.ts` cho chat (kể cả phiên con của `delegate`, cùng adapter); test; test chạy thật với API giả; spec.
**Không làm:** đổi việc vắng mặt; xoá dòng `trust_level` mà các chat trước đã ghi vào `~/.codex/config.toml` (không phân biệt được với dòng user tự ghi); lệnh chỉ đọc chạy không hỏi trên macOS/Linux (giới hạn đã ghi sẵn).

## Đọc trước

- `packages/core/src/backends/codex/index.ts` → `open`, `threadConfig`, `onRequest`, `onNotify`, `stopUndecided` (bản sau PR 503)
- `packages/core/src/backends/codex/away.live.test.ts`; `docs/adapters/codex-app-server.md` → Việc vắng mặt
- `docs/security/permissions.md` → bảng cách ba CLI hỏi lõi, các giới hạn ngay dưới bảng, và "Phạm vi theo CLI"
- T-204 (PR 324): `threadConfig` và lưới dừng lượt cho MCP

## Tái hiện

Đo 2026-12-25, Codex 0.178.0 thật, API giả, `CODEX_HOME` mới, `windows.sandbox = "unelevated"`, đúng tham số chat gửi. Repo thử có `.codex/rules` cho phép `node`, và một máy chủ MCP trong `.codex/config.toml`.

| Mở hội thoại | Kết quả |
| --- | --- |
| Agent (`workspace-write`) | ghi `trust_level = "trusted"` cho repo; `node -e …` chạy **không hỏi** và ghi được file; MCP của repo tự khởi động; `.codex/config.toml` được nạp |
| Ask / Plan (`read-only`), repo chưa tin | mọi lệnh đều hỏi, không tin repo, MCP không chạy |
| mở `read-only` rồi `workspaceWrite` theo lượt, repo **đã tin từ trước** | vẫn chạy không hỏi: cách của việc vắng mặt không đủ cho chat |
| Gõ vào terminal, sandbox `read-only` | **không hỏi**, chỉ có `terminalInteraction` |
| Gõ vào terminal, Agent, chương trình do luật của repo cho chạy | có hỏi: `requestApproval` `kind: "writeStdin"` |
| Gõ vào terminal, Agent, chương trình user vừa duyệt | **chưa đo được**: PowerShell trong sandbox ghi được treo ở `START` (4 lần, cả ngoài Temp). Suy ra cũng không hỏi, như `read-only` và `externalSandbox` |

Suy ra, chưa đo riêng: lệnh do luật của repo cho phép chạy **ngoài** sandbox của Codex (nó ghi file ngay, trong khi mọi lệnh trong sandbox ghi được đều treo).

## Thiết kế

Đo các cách sửa:

| Cách | Kết quả |
| --- | --- |
| `config.projects[<cwd>].trust_level = "untrusted"` ở `thread/start` | repo chưa tin: đủ. Repo đã tin: chỉ ăn khi khoá viết **thường**; đúng hoa thường thì không |
| như trên, cwd là thư mục con của repo đã tin | không ăn; thêm mọi thư mục cha thì ăn |
| worktree của repo đã tin | ăn |
| `thread/resume` một chat cũ đã tin repo | ăn |
| `config/read { cwd }` rồi ghi đè theo tên | `thread/start` lỗi `invalid transport`: tên máy chủ của repo không còn trong cấu hình. `config/read {}` thì không |
| `features.unified_exec_tty = false` trong `config` của `thread/start` | ăn: "TTY execution is disabled" |

- a) **Không bao giờ tin repo trong chat** (khuyến nghị): `.codex/` của repo (luật, MCP, chỉ dẫn, hook) không được nạp. `AGENTS.md` và `~/.codex` vẫn nạp. Hợp với cổng duyệt cấu hình repo: cổng đó không hiện `.codex/`, nên user chưa từng duyệt nó.
- b) Vẫn tin repo, chỉ dựa vào lưới dừng lượt: giữ MCP của repo, nhưng lệnh đã chạy xong mới dừng. Trái nguyên tắc.
- c) Đưa `.codex/` vào cổng duyệt cấu hình repo: đúng nhất về lâu dài, nhưng app-server không có cách tắt riêng `rules` (`--ignore-rules` chỉ có ở `codex exec`), nên duyệt rồi thì lệnh vẫn lọt.

**Đã chốt:** a. **Phát hiện khi làm:** repo `untrusted` thì Codex bỏ cả `AGENTS.md`, và `trust_level` không có giá trị nào khác (rỗng, `null` đều lỗi) → lõi tự đọc rồi gửi trong `developerInstructions` (`agentsMd.ts`).

Lưới dừng lượt cho **lệnh** chỉ bật trên Windows: macOS/Linux, Codex tự chạy lệnh chỉ đọc theo thiết kế, bật lưới là mỗi `ls` dừng một lượt. Sửa file: bật mọi nền tảng.

## Kế hoạch

Làm sau khi PR 503 merge (sửa cùng các hàm); cập nhật nhánh từ `main` trước.

1. [x] Test đỏ trong `codex.test.ts`: tham số mở và mở lại; `writeStdin` của chat; lệnh, sửa file, `terminalInteraction` chưa qua `decide` trong chat.
2. [x] `index.ts::threadConfig`: `projects` = cwd, đường dẫn thật (`realpath`) và mọi thư mục cha, viết nguyên và viết thường, đều `untrusted`; `features.unified_exec_tty: false`; `config/read` không gửi `cwd`.
3. [x] `index.ts::open`: `approvalsReviewer: "user"` cho cả chat (tài khoản có thể mặc định để AI của Codex duyệt thay).
4. [x] `index.ts::onRequest` / `onNotify`: `writeStdin` → `decline`; bỏ điều kiện `away` ở lưới (lệnh: Windows hoặc `away`).
5. [x] `chat.live.test.ts` (Codex thật, API giả, ≤ ~1 phút): repo đã tin và chưa tin, thư mục con, mở lại chat, có MCP; kiểm `AGENTS.md` vẫn nạp; luật trong `~/.codex/rules`. Thử lại ca gõ terminal ở Agent.
6. [x] `docs/adapters/codex-app-server.md`, `docs/security/permissions.md`, `docs/codemap.md`.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/backends/codex/codex.test.ts` → 5 đỏ trước khi sửa; sau: `src/backends/codex` cùng 2 file `sessions` liên quan 98 pass
- [x] Codex thật: luật của repo không cho lệnh nào chạy không hỏi, MCP của repo không khởi động, chat mở được, kể cả repo đã tin, thư mục con, chat mở lại — kiểm: `SILENCE_LIVE_CODEX_CHAT=1 … vitest run codex/chat.live` → 5 pass
- [x] Codex thật: không gõ được vào chương trình đang chạy — kiểm: cùng file → pass (Agent không mở được terminal; Ask: "stdin is closed")
- [x] Việc vắng mặt không đổi — kiểm: `SILENCE_LIVE_CODEX_AWAY=1 … vitest run away.live` → 8 pass; `src/jobs/codex.test.ts` → 16 pass
- [x] Spec và quyền ghi đúng; typecheck lõi — kiểm: `pnpm check:docs`, `pnpm --filter @silence/core typecheck` → sạch
- [ ] Test lõi và e2e xanh (CI)

## Nhật ký

### 2026-12-25 06:20 · design + plan · Opus
- Phát hiện: `~/.codex/config.toml` của user đã có `D:\vuhieu\5ilence-test` và nhiều thư mục tạm của các lần thử trước trong `[projects]`.
- Đã thử, bỏ: đổi thư mục thử ra ngoài Temp và dùng `USERPROFILE` thật để PowerShell trong sandbox ghi được hết treo → vẫn treo.
- Script đo: `probe.mjs`, `m1/m5/m6.mjs` trong thư mục ghi chú chung của nhóm phiên.
