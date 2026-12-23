---
id: T-294
title: Luật quyền viết theo tên công cụ của Claude áp cho cả agy và Codex
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: opus
model-build: opus
effort: xhigh
effort-build: xhigh
depends: [T-290]
branch: fix/T-294-rules-all-clis
created: 2026-12-24
updated: 2026-12-24
---

## Ý bạn

- 🤖 **Cảnh báo:** luật deny `Edit`, `Write`, `Read`, `Bash(…)` không áp cho agy và Codex; thấy khi làm T-255 / T-262 / T-283 (PR #457), có từ trước.
- 👤 **Yêu cầu:** sửa lỗ hổng; đưa chọn ở cổng duyệt giữa (a) chỉ deny / ask khớp mọi CLI và (b) cả allow; T-290 còn dở thì báo trước khi sửa cùng file.
- 👤 **Chọn:** (a), "Chỉ luật cấm và hỏi"; phần `Read(…)` với Codex tách thành T-295 · 2026-12-24
- Nguồn: brief của chat `local_3fd46b5e-d0d1-45db-a55b-4a543fde4a39` · 2026-12-23

## Mục tiêu

User viết deny một lần theo tên của Claude thì cả ba CLI đều bị chặn. Không luật nào được nới thêm.

## Phạm vi

**Làm:** `permissions/rules.ts` (`ruleMatches`, `ruleFor`) và test; tên công cụ khi lưu "Luôn từ chối" cả dòng (`sessions/manager.ts::askUser`); `backends/agy/toolMap.ts` (ghi file rỗng); `docs/security/permissions.md`.
**Không làm:** luật `mcp__…`; đường dẫn nằm trong lệnh shell (xem Phát sinh); nới allow cho agy / Codex.

## Đọc trước

- `packages/core/src/permissions/rules.ts` → `TOOL_FAMILY`, `ruleMatches`, `ruleFor`.
- `packages/core/src/backends/{claude,agy,codex}/toolMap.ts`: `raw.tool` là tên của CLI, `kind` / `name` / `args` là tên trung lập.
- `packages/core/src/sessions/manager.ts` → `decideInner`, `askUser` (chỗ lưu luật từ thẻ).
- `.claude/rules/security-permissions.md`; T-290 (sửa `ruleFor` cho shell và thêm bước tự kiểm luật có khớp lại không).

## Tái hiện

Chạy `ruleMatches` / `ruleFor` với lời gọi dựng bằng hàm thật của từng adapter (2026-12-24):

| Lời gọi | Mức | Luật deny kiểu Claude khớp |
|---|---|---|
| agy `write_file`, `edit_file`, `delete_file`, `move_file` | safe (Auto tự chạy) | không luật nào |
| agy `read_file` | safe | không |
| agy `run_command` `git status && git push origin x` | caution | không (`run_command(git push:*)` thì khớp) |
| Codex `fileChange` thêm / sửa / xoá / chuyển | safe | không |
| Codex `commandExecution` `git status; git push origin x` | caution | không |
| Claude `Monitor` `git push origin x` | caution | không (`Bash(git push:*)` bỏ sót) |

- "Luôn cho phép" ở thẻ sửa file của agy / Codex lưu `Edit(<thư mục>/**)`: không khớp lại chính lời gọi đó, nhưng lại cho **Claude** quyền sửa.
- "Luôn từ chối" (`deny_always`, lõi có, Studio chưa vẽ nút) lưu `Edit(./x)`: cũng không khớp lại.
- agy viết đường dẫn dạng `/C:/repo/x`: `path.resolve` ra `C:\C:\repo\x`, luật có đường dẫn trượt.
- Chuyển file vào chỗ bị cấm: luật chỉ xét đường dẫn nguồn, không xét đích (`moveTo`).
- Repo 5ilence đang có 23 deny và 6 ask, tất cả tên Claude: hiện không áp cho agy và Codex.

## Thiết kế

**Đã chốt: a. Deny và ask khớp mọi CLI, allow giữ như cũ.** Chỉ siết thêm.
**Bỏ: b. Cả allow cũng khớp mọi CLI.** Một luật dùng chung, nút "Luôn cho phép" ở thẻ sửa file của agy / Codex chạy đúng ngay; nhưng luật allow đang có (13 luật shell trong `settings.local.json`) nới quyền cho agy và Codex mà user chưa từng đồng ý cho hai CLI đó.

Chi tiết của (a):

- **Tên Claude của một lời gọi**, suy từ `kind` / `name` (không từ bảng tên của từng CLI, nên CLI đổi tên công cụ vẫn đúng): shell → `Bash`; read → `Read`; search → `Grep` + `Glob` (lời gọi của Claude giữ đúng tên của nó); write → `Write`; edit → `Edit`, thêm `Write` khi có `moveTo`; `web_fetch` → `WebFetch`; `web_search` → `WebSearch`; còn lại không có.
- **Deny / ask** khớp khi `TOOL_FAMILY` của luật chứa tên gốc **hoặc** tên Claude. **Allow** chỉ xét tên gốc. Luật viết bằng tên riêng (`write_file`, `fileChange`) vẫn khớp như cũ.
- **Đường dẫn:** xét cả `path` và `moveTo`; deny / ask cần một, allow cần mọi đường dẫn. `/C:/x` đọc thành `C:/x` trên Windows. Lời gọi không đọc được file, lệnh hay URL (CLI đổi tên tham số) thì luật deny / ask có điều kiện coi là khớp, trừ tìm kiếm không ghi đường dẫn.
- **`ruleFor`:** deny luôn lưu tên Claude (`Bash(…)`, `Edit(./x)`) nên áp cho cả ba. Allow: luật không khớp lại chính lời gọi thì trả `null` (mở rộng bước tự kiểm của T-290 cho file), tức thẻ sửa / đọc file của agy và Codex không còn mục "Luôn cho phép" vốn vô tác dụng.
- **agy ghi file rỗng** (`write_file` với `Content: ""`) thành `write` thay vì `edit`, để deny `Write` chặn được.
- **Giữ nguyên:** thứ tự quyết định, `mcp__…`, việc vắng mặt (`awayPolicy.ts` dùng chung `matchRules`).

**Hệ quả chấp nhận:** deny `Edit` / `Read` trần cũng chặn file riêng của agy (kế hoạch, mô tả công cụ lõi), đúng "deny thắng tất cả"; deny `Write` không chặn bản sửa `update` của Codex (như Claude: chặn mọi sửa file thì viết `Edit`).

**Codex không có công cụ đọc file:** nó đọc bằng lệnh shell, nên `Read(…)` không có lời gọi nào để khớp. Tách thành T-295.

## Kế hoạch

1. [x] Viết trên commit `29539a8` của T-290 (hai việc cùng sửa `ruleMatches`, `ruleFor`); chỉ mở PR sau khi T-290 merge và đã rebase lên `main`.
2. [x] Test đỏ · `permissions/rulesAllClis.test.ts`: ma trận luật × lời gọi dựng bằng `permissionCall`, `commandCall`, `fileChangeCalls`, `toToolCall`; ca trong phiên (`decideInner`) cho agy và Codex ở Auto và Bypass · chạy thấy đỏ.
3. [x] `rules.ts` → tên Claude của lời gọi, `ruleMatches`, đường dẫn, `ruleFor` · test bước 2 xanh.
4. [x] `backends/agy/toolMap.ts` → ghi file rỗng, thêm ca ở `toolMap.test.ts`.
5. [x] `docs/security/permissions.md` → mục Luật allow / ask / deny; xoá gạch đầu dòng ở Chưa làm, ghi phần `Read` của Codex · `pnpm check:docs`.
6. [x] Tự rà bảo mật trên diff (ra thêm ca lời gọi không đọc được tham số), rồi PR.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/permissions/rulesAllClis.test.ts` → 27/31 đỏ trước khi sửa, 31 xanh sau
- [x] agy: deny `Edit`, `Edit(…)`, `Write`, `Read(…)`, `Bash(…)` chặn đúng lời gọi, gồm đường dẫn, đích của move, lệnh ghép; không chặn file khác — kiểm: như trên → xanh
- [x] Codex: deny `Edit`, `Edit(…)`, `Write`, `Bash(…)` như trên, cả lệnh bọc trong `powershell -Command` — kiểm: như trên → xanh
- [x] Không luật allow nào phủ thêm lời gọi; luật tên riêng và `mcp__…` không đổi — kiểm: như trên → xanh
- [x] Luật lưu từ thẻ luôn khớp lại chính lời gọi, hoặc thẻ không có mục đó — kiểm: như trên → xanh
- [x] Kiểu và docs đúng — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs`, `pnpm check:rules` → sạch
- [ ] (CI) toàn bộ test lõi xanh

## Phát sinh

- (T-295) `Read(…)` / `Edit(…)` có đường dẫn chưa xét file mà **lệnh shell** đụng tới (`Get-Content x`, `Set-Content x`), ở cả ba CLI; với Codex đó là cách đọc file duy nhất. Cần lấy đường dẫn từ `risk/classify.ts` và tránh chặn nhầm (`node node_modules/x` không phải đọc file).
- agy gọi MCP ngoài dưới tên `call_mcp_tool <server>/<tool>` nên deny `mcp__<server>` không khớp; hiện hỏi ở Auto, tự chạy ở Bypass. Đã ghi vào Chưa làm của `permissions.md`.
- Muốn "Luôn cho phép" sửa file dùng được ở agy / Codex: lưu luật theo tên riêng và sửa chữ của nút (`permissionUi.ts::alwaysAllowText`).
