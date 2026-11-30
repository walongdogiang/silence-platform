---
id: T-090
title: Bộ tra cứu tài liệu Claude Code / Agent SDK cho agent (RAG)
type: feature
status: done
phase: verify
area: [docs, agent-kit, core]
size: M
model: opus
model-build: sonnet
depends: []
branch: docs/T-090-claude-docs-lookup
pr: 132
created: 2026-11-30
updated: 2026-11-30
---

## Ý bạn

- 👤 **Muốn:** agent (Claude Code trong repo này và agent trong 5ilence) tra được tài liệu chính thức của Claude (code.claude.com/docs: CLI, desktop, Agent SDK TypeScript…) mà không phải đọc cả trang dài ~100k–340k ký tự.
- 👤 **Lý do:** tra rewind/fork phải đọc từng khúc trang TypeScript và desktop, sót thông tin, kết luận sai (desktop có nút "Rewind to here" mà tài liệu đọc được không nhắc).
- 👤 **Muốn:** "bộ này để agent tra cứu và tham khảo cho các tính năng của tôi chạy đúng ý nghĩa và logic của nó nhất có thể, có thể tham khảo các chức năng của claude".
- 👤 **Yêu cầu:** pha design, chưa code; đưa a/b/c theo bản nhỏ nhất trước; dừng ở cổng duyệt chờ chọn.
- 👤 **Hỏi:** tài liệu nên giữ đầy đủ, hay dùng embedding/RAG tinh chỉnh thành bộ gọn hơn; muốn bàn từng bước.
- 🤖 **Đề xuất:** giữ đủ, gọn ở lúc tra (chỉ lấy đoạn khớp); bản tóm tắt sẽ sót đúng chi tiết lẻ như "Rewind to here"; thứ đáng làm gọn là bảng đối chiếu `desktop-parity.md` của mình.
- 👤 **Chọn:** giữ tài liệu đầy đủ, dùng MCP chính thức (2026-11-30).
- 👤 **Yêu cầu:** cần một skill/lệnh như `/todo` để tự quyết khi nào tra tài liệu Claude, khi nào không (2026-11-30).
- 👤 **Chọn:** giữ khoá cứng (`disable-model-invocation: true`): chỉ chạy khi `/search-claude` nằm đầu tin; dặn trong câu thì không có tác dụng (2026-11-30).
- 🤖 **Đề xuất:** mở khoá kèm luật vì khoá cứng đẩy agent sang WebFetch; 👤 vẫn chọn khoá cứng vì luôn tự gõ lệnh đầu tin, muốn kiểm soát chặt; thêm luật vào memory: thiếu dữ kiện về Claude thì không tự tra/đoán, đề xuất lệnh `/search-claude …` (memory `claude-docs-lookup-rule`, 2026-11-30).
- Nguồn: chat thêm việc T-090 · 2026-11-30

## Mục tiêu

Agent tra đúng đoạn tài liệu Claude cần (vd rewind, fork, session, hook) trong vài lệnh, không đọc cả trang, để tính năng 5ilence bám đúng ý nghĩa và logic của tính năng tương ứng ở Claude Code / desktop / Agent SDK. Opus vì là thiết kế nguồn dữ liệu + cách agent gọi, ảnh hưởng cả kit lẫn lõi.

## Phạm vi

**Làm (pha design):**
1. Kiểm nguồn: code.claude.com có `llms.txt` / `llms-full.txt` hoặc bản `.md` từng trang không; dung lượng; cập nhật bao lâu một lần.
2. Phương án a/b/c, bản nhỏ nhất trước, ví dụ:
   - **a)** tải tài liệu dạng `.md` về thư mục cục bộ, chia theo mục, agent tìm bằng `rg` + một skill/lệnh tra cứu;
   - **b)** như (a) thêm chỉ mục embedding cục bộ (không dịch vụ trả phí);
   - **c)** MCP server tra cứu tài liệu có sẵn (nếu có bản chính thức).
   Mỗi phương án: chi phí, độ tươi, cách cập nhật, agent gọi thế nào (Claude Code trong repo và agent trong 5ilence).
3. Cách dùng để đối chiếu tính năng: khi làm một tính năng mô phỏng Claude (rewind, fork, session…), agent tra tài liệu tương ứng trước và ghi nguồn vào file task.
4. Dừng ở cổng duyệt, chờ user chọn.

**Ràng buộc:**
- Repo public: KHÔNG commit nội dung tài liệu của Anthropic vào repo; để ngoài repo hoặc thư mục bị gitignore.
- Dùng cá nhân, không thêm dịch vụ trả phí.
- Kit đóng băng tới khi T-033 xong: phương án cần sửa skill / `CLAUDE.md` / `AGENTS.md` thì ghi rõ và hỏi.

**Không làm:** code trước cổng duyệt; tra tài liệu ngoài Claude/Anthropic.

## Đọc trước

- `packages/core/src/backends/claude/index.ts` → `settingSources: ["user","project","local"]`: agent trong 5ilence nạp cấu hình **user** như Claude Code ở terminal, nên một MCP thêm ở phạm vi user dùng được ở cả hai nơi.
- `packages/core/src/risk/classify.ts:151`: tool MCP có `readOnlyHint` được xếp `MCP_READ` (mức `logged`, Auto tự chạy); `docs/security/risk-catalog.md:75`: output của nó vẫn bị coi là nội dung bên ngoài, nên phiên bị đánh dấu taint.
- `packages/core/src/repoConfig/review.ts`: `.mcp.json` trong repo bị đưa ra để user duyệt, nên **không** khai báo MCP trong repo.
- `docs/adapters/desktop-parity.md`: danh mục tính năng desktop app ↔ 5ilence. Đây là chỗ để gắn link tài liệu Claude cho từng tính năng.

## Bối cảnh

Kiểm nguồn ngày 2026-11-30 (curl, tải vào scratchpad, không vào repo):

| Nguồn | Có không | Cỡ | Độ tươi |
| --- | --- | --- | --- |
| `code.claude.com/docs/llms.txt` | có, mục lục 232 trang, mỗi trang 1 dòng mô tả | 54 KB | mỗi ngày (Last-Modified 2026-11-29) |
| `code.claude.com/docs/llms-full.txt` | có, 226 trang nối liền, mỗi trang mở bằng `# Tiêu đề` + `Source: <url>` | 11 MB (changelog 1,4 MB; errors 0,6 MB; settings-reference 0,4 MB; agent-sdk/typescript 0,33 MB; desktop 0,24 MB) | mỗi ngày |
| Bản `.md` từng trang (`…/en/<trang>.md`) | có, `text/markdown` | theo trang | mỗi ngày |
| **MCP chính thức** `https://code.claude.com/docs/mcp` | có, HTTP, không cần đăng nhập; tài liệu Claude Code tự hướng dẫn `claude mcp add --transport http claude-code-docs https://code.claude.com/docs/mcp` | — | luôn mới (máy chủ của Anthropic) |
| MCP tài liệu API `https://platform.claude.com/docs/mcp` | có (`search_docs`, `get_doc`, `get_navigation`, `get_api_endpoint`) | — | luôn mới |
| `platform.claude.com/llms-full.txt` (API) | có | 56 MB | mỗi ngày |

MCP Claude Code Docs có 2 tool, cả hai `readOnlyHint: true`:
- `search_claude_code_docs(query)`: tìm theo nghĩa, trả về ~10 đoạn theo mục (tiêu đề, link `#anchor`, nội dung). Một lần gọi ~26 KB (~6–7k token).
- `query_docs_filesystem_claude_code_docs(command)`: `rg` / `head` / `tree` trên cây `.md` ảo (`/en/…`, 12 ngôn ngữ). `rg` trên cả `/en` bị lỗi "matching work limit exceeded", nên chỉ dùng được với từng file.

**Thử với đúng lỗi hôm trước:** tìm "Rewind to here desktop" bằng MCP thì ra ngay, trong một lần gọi, mọi đoạn liên quan: `checkpointing#rewind-and-summarize` (menu `/rewind` của CLI), `vs-code#rewind-with-checkpoints` (3 nút Fork/Rewind code/cả hai), `claude-code-on-the-web#cant-rewind-to-this-message` (**"Rewind to here"** là nút của cloud session), `agent-sdk/file-checkpointing`. Trang `desktop` thật sự không nhắc "Rewind": thông tin nằm rải ở 4 trang khác. Đọc từng trang thì sót; tìm trên cả bộ tài liệu thì không sót.

Có sẵn trong Claude Code: subagent `claude-code-guide` (WebFetch). Nó đọc trang qua WebFetch, trang dài bị tóm tắt hoặc cắt, nên gặp lại đúng lỗi hôm trước. Không dùng làm nguồn chính.

## Thiết kế

Tiêu chí tối ưu: tìm đúng đoạn trên **cả bộ** tài liệu (không sót trang); ít việc dựng và bảo trì nhất; không vào repo; không trả phí; ít token mỗi lần tra (quota Pro căng).
Giả định: máy luôn có mạng khi làm việc; chỉ một người dùng.

- **c) MCP chính thức, thêm ở phạm vi user (khuyến nghị, bản nhỏ nhất).** Một lệnh `claude mcp add --scope user --transport http claude-code-docs https://code.claude.com/docs/mcp`.
  - Chi phí: 0 đồng, 0 dòng code, không vào repo. Mỗi lần tìm ~6–7k token.
  - Độ tươi: luôn mới. Cập nhật: không cần làm gì.
  - Agent gọi thế nào: Claude Code trong repo và agent trong 5ilence đều thấy tool `mcp__claude-code-docs__search_claude_code_docs`. Mô tả của tool đã đủ để agent tự dùng khi hỏi về Claude Code, không cần sửa kit. Trong 5ilence: `MCP_READ` chạy luôn ở Auto, nhưng đánh dấu taint phiên (xem Đọc trước).
  - Yếu: cần mạng; tìm theo nghĩa nên đôi khi kèm đoạn lạc đề (vd mods, communications-kit); không `rg` được trên cả bộ.
- **a) Bản sao cục bộ + `rg`.** Script tải `llms-full.txt` (11 MB) về thư mục ngoài repo (vd `%LOCALAPPDATA%\silence\claude-docs\`), tách theo dòng `Source:` thành một file `.md` mỗi trang; agent dùng `rg -n -C3` trên đó.
  - Chi phí: ~1 script nhỏ (`scripts/claude-docs.mjs`, không thuộc kit đóng băng). Mỗi lần tra rẻ nhất (chỉ các dòng khớp, thường < 2k token). Tìm chính xác theo chữ, không sót, chạy được khi mất mạng.
  - Độ tươi: theo lần tải cuối; script tự tải lại khi bản cũ hơn 1 ngày.
  - Agent gọi thế nào: agent không tự biết thư mục này. Phải thêm 1 dòng vào `CLAUDE.md` hoặc một skill, mà **kit đang đóng băng** (đợi T-033, hoặc xin ngoại lệ). Agent trong 5ilence cần thêm dòng tương tự trong `SYSTEM` hoặc kit `.silence/`.
- **b) Như (a) + embedding cục bộ.** Cần thư viện/model embedding chạy máy (~25–100 MB) và chỉ mục dựng lại mỗi ngày. Việc tìm theo nghĩa đã có ở (c) miễn phí. **Không khuyến nghị.**
- **c + a (sau, nếu cần).** Dùng (c) trước; chỉ làm (a) khi thấy tốn token hoặc hay mất mạng. Lúc đó kit đã hết đóng băng, nên thêm dòng `CLAUDE.md` được.

**Mục tiêu thứ 2: tính năng 5ilence bám đúng Claude.** Tra cứu thôi chưa đủ, agent còn phải *nhớ tra* khi làm tính năng giống Claude. Cách nhỏ nhất, không đụng kit:
- Mỗi dòng của `docs/adapters/desktop-parity.md` có thêm link mục tài liệu Claude tương ứng, điền dần: việc nào chạm dòng nào thì thêm link dòng đó. Không điền cả bảng một lần vì tốn token.
- Mẫu việc `todo/tasks/_template.md` → mục **Đọc trước** thêm một gợi ý: tính năng giống Claude thì ghi link mục tài liệu Claude (tra bằng MCP) và một câu "Claude làm gì".

**Đã chốt (2026-11-30):** phương án (c) MCP chính thức, giữ tài liệu đầy đủ; không tự dựng bản tóm tắt hay embedding, vì tóm tắt sót chi tiết lẻ mà không ai thấy, tài liệu đổi mỗi ngày, và MCP đã tìm theo nghĩa trên cả bộ.

**Đổi (2026-11-30), vì user muốn tự kiểm soát lúc tra:** không cài MCP vào Claude Code (cài rồi thì agent tự gọi bất cứ lúc nào). Thay bằng **skill ở phạm vi user** `~/.claude/skills/search-claude/` (user chọn tên `/search-claude`):
- `SKILL.md` có `disable-model-invocation: true`: chỉ chạy khi user gõ `/tra-claude …`, agent không tự gọi (tài liệu `skills#control-who-invokes-a-skill`).
- Kèm `search.mjs` (Node, không thư viện ngoài) gọi thẳng máy chủ MCP chính thức qua HTTP: `search "<câu>"` → các đoạn khớp kèm link, cắt gọn (vd ≤ 5 đoạn, ≤ 1.500 ký tự mỗi đoạn) để rẻ hơn ~26 KB của MCP; `page <trang> [chữ cần tìm]` → đọc một mục cụ thể từ bản `.md`.
- Phạm vi user nên dùng được ở mọi dự án, và agent trong 5ilence cũng thấy (SDK nạp skill `~/.claude/skills/` khi `settingSources` có `user`, tài liệu `agent-sdk/skills`). Không thuộc kit repo, không vào git.
- Chưa kiểm: composer 5ilence có chuyển `/tra-claude …` cho SDK như lệnh không; lõi 5ilence xếp lệnh `node …search.mjs` (ra mạng) vào mức nào (có thể bị hỏi quyền ở Auto).

**Đã chốt (2026-11-30):** giữ khoá cứng. Phát hiện: khoá này ẩn skill khỏi danh sách agent thấy, nên chat khác (tin có `/search-claude` ở giữa câu) không thấy skill, tra lại bằng WebFetch và báo "T-090 chưa làm". Ghi vào docs ở bước 5: lệnh phải ở đầu tin.

Ràng buộc không được phá: không commit nội dung tài liệu của Anthropic (chỉ link); không `.mcp.json` trong repo; không sửa `CLAUDE.md`/`AGENTS.md`/`.claude/skills/` khi kit còn đóng băng.

## Câu hỏi mở

- [x] Chọn phương án → (c) máy chủ MCP chính thức, giữ tài liệu đầy đủ; gọi qua skill `/search-claude` (user tự quyết lúc tra), không cài MCP.
- [x] Có làm phần "bám đúng Claude" → có: link trong `desktop-parity.md`, gợi ý trong mẫu việc, docs (link trong `desktop-parity.md` + gợi ý trong mẫu việc) trong việc này không.
- [x] `todo/tasks/_template.md` không có trong danh sách kit đóng băng, nhưng skill `todo` dùng nó. Coi là sửa được không. → user chọn sửa (2026-11-30).

## Kế hoạch

Bàn từng bước với user (user muốn thảo luận trước mỗi bước).

1. [x] Skill `~/.claude/skills/search-claude/` (ngoài repo): `SKILL.md` (`disable-model-invocation: true`, `allowed-tools: Bash(node ${CLAUDE_SKILL_DIR}/search.mjs *)`) + `search.mjs` · kiểm: `node search.mjs search "Rewind to here" --n 3` → ra `claude-code-on-the-web#cant-rewind-to-this-message`, `checkpointing#rewind-and-summarize`; cả kết quả 6,5 KB (so với ~26 KB của MCP); `page desktop` → mục lục; `page nope` → báo 404 gọn.
2. [x] (user) Mở chat mới trong Claude Code, gõ `/search-claude fork khác rewind thế nào` → trả lời tiếng Việt có link; hỏi bình thường (không gõ lệnh) thì agent không tra. → user thử 2026-11-30: trả lời có link, không bị hỏi quyền.
3. [ ] (user) Trong Studio 5ilence, gõ cùng lệnh → skill chạy; ghi lại Auto có hỏi quyền lệnh `node …search.mjs` không.
4. [x] Bàn với user phần "bám đúng Claude": link trong `docs/adapters/desktop-parity.md` + gợi ý trong `todo/tasks/_template.md`.
5. [x] `docs/adapters/claude-sdk.md`: mục ngắn "Tra tài liệu Claude" (skill ở đâu, vì sao không cài MCP, cách dùng) · kiểm: `npm run check:docs`.

## Tiêu chí xong

- [x] `search.mjs` tra được "Rewind to here" trên toàn bộ tài liệu, có link mục — kiểm: bước 1 → 3 mục đúng, 6,5 KB
- [x] Repo không có nội dung tài liệu Anthropic, không có `.mcp.json` — kiểm: `git diff --stat origin/main` → chỉ `docs/adapters/`, `todo/` (6 file)
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK, 27 file
- [x] (user) `/search-claude …` chạy trong Claude Code; không gõ lệnh thì agent không tự tra — user thử 2026-11-30: có link, không hỏi quyền
- [ ] (user) `/search-claude …` chạy trong Studio 5ilence

## Phát sinh

- Hook chủ worktree coi phiên mới của cùng chat (app mở lại, `source: fork`) là chat khác, chặn `git commit` trong worktree `T-090` → làm tiếp ở worktree `T-090b`, nhánh `docs/T-090-claude-docs-lookup`. Đã có việc kit T-036.

## Nhật ký

### 2026-11-30 07:50 · đóng việc · Opus
- Quyết định: giữ tài liệu đầy đủ; gọi máy chủ MCP chính thức qua skill user `/search-claude` khoá cứng; luật "thiếu dữ kiện thì đề xuất lệnh" ở memory `claude-docs-lookup-rule`.
- Phát hiện: khoá cứng ẩn skill khỏi agent → chat khác tra bằng WebFetch, kết luận "T-090 chưa làm".
- Dở: kiểm `(user)` trên Studio 5ilence; worktree `T-090` + nhánh cục bộ `research/T-090-claude-docs-lookup` (chưa push) cần dọn khi hook cho phép.
