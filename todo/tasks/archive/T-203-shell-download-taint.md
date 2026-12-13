---
id: T-203
title: Lệnh shell tải mạng taint chat
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-203-shell-download-taint
pr: 310
created: 2026-12-13
updated: 2026-12-13
---

## Ý bạn

- 👤 **Hỏi:** còn việc Later nào cần làm không
- 🤖 **Đề xuất:** T-203 trước vì là lỗ bảo mật thật (từ T-105)
- 👤 **Yêu cầu:** "Làm T-203: Tự động làm, không cần hỏi tôi", phản biện độc lập tới khi hết lỗi mới (≤3 vòng), xong thì tự merge
- Nguồn: chat «còn task nào later» · 2026-12-13

## Mục tiêu

Lệnh shell kéo nội dung từ mạng (`curl`, `iwr`, `wget`…) đã được duyệt chạy thì chat bị taint, giống `WebFetch`: lệnh shell an toàn sau đó phải hỏi (`TAINTED_CONTEXT`). Hiện `Verdict.bringsExternalContent()` có nhưng không ai gọi.

## Phạm vi

**Làm:** đặt taint khi lõi cho chạy một lệnh shell/`proc_start` mang mã trong `taint_codes`, mọi đường cho phép (Auto, luật nhớ, thẻ hỏi, Bypass, lệnh verify của repo); bịt vài cách tải không mang `NET_ACCESS`; cập nhật spec.
**Không làm:** Codex MCP chỉ đọc / `webSearch` (T-204); taint theo nội dung git/gh/npm (đã chủ ý loại, ghi ở policy); script tự viết rồi chạy (`python fetch.py`) — không đoán được.

## Đọc trước

- `packages/core/src/risk/classify.ts` → `Verdict.bringsExternalContent`, `classifyCommand` (biến `anyDownloader`)
- `packages/core/policy/default_policy.yaml` → `taint_codes`, `downloaders`, luật `NET_ACCESS`
- `packages/core/src/sessions/manager.ts` → `decideInner`, `gateVerify`, `record`, `taint`
- Spec: `docs/security/permissions.md` → mục **Taint**, **Chưa làm**

## Tái hiện

Chat sạch, Auto: agent chạy `curl https://example.com` (duyệt), rồi `git status`. Mong đợi: `git status` hỏi kèm `TAINTED_CONTEXT`. Thực tế: chạy luôn, `chat.jsonl` không có record `taint`.

## Thiết kế

- **Đã chốt:** taint lúc lõi **cho phép** chạy (không chờ `tool.end`): `callId` lúc duyệt và lúc kết thúc không chắc trùng ở mọi CLI; và `curl -o page.html` rồi `read page.html` cũng đưa nội dung vào model qua đường đọc file không taint, nên taint ngay từ lệnh tải là đúng. Lệnh hỏng vẫn taint (thà thừa).
- **Chỗ đặt:** một dòng trong `decideInner` sau khi ghi `allow` (mọi đường cho phép đều qua đó: luật nhớ, thẻ hỏi, Bypass), `call.kind === "shell"`; MCP đã taint ở `tool.end`.
- **Miễn localhost** (`localOnly`): chỉ khi lệnh mạng chỉ gồm URL máy này và cờ trong danh sách cho phép; cờ curl phân biệt hoa thường (`-x` proxy ≠ `-X`).
- **Tải ẩn** (`fetchHidden`, chỉ taint, không đổi mức): mã inline/động có tên công cụ tải ở đầu lệnh; chương trình lạ có công cụ tải trong tham số.
- AI con (`delegate`, review) chạy ở Ask nên lệnh mạng bị từ chối trước khi cho phép.
- Ràng buộc: chỉ thêm taint, không đổi mức nào; `TAINTED_CONTEXT` vẫn `never_remember`.
- **Đã thử, bỏ** (phản biện vòng 1): hook ở `gateVerify` (output verify chỉ tới model khi lỗi), luật `certutil`/`bitsadmin` (đã hỏi sẵn, hiếm), thêm `NET_ACCESS` khi có chữ `DownloadFile` (`rg DownloadFile` bị hỏi/bị từ chối ở Ask).
- **Đã sửa** (phản biện vòng 2): miễn localhost bị lách bằng host thứ hai / `-x` / `--resolve`; commit có chữ "curl" taint cả chat; `timeout 10 curl`, `xargs curl` lọt.
- **Đã sửa** (phản biện vòng 3, vòng cuối): miễn localhost chỉ khi dòng lệnh có đúng một lệnh (bịt `{evil}`, `('https://evil')`, `export http_proxy=…;`); bắt `$r = Invoke-RestMethod …`. Còn lại, chấp nhận: `rg "curl" $(git ls-files)` taint thừa; `~/.curlrc` của user không xét.

## Kế hoạch

1. [x] Test đỏ ở `manager.test.ts` (`curl`, `powershell -Command "Invoke-WebRequest …"` được duyệt → lượt sau `git status` hỏi kèm `TAINTED_CONTEXT`, record `taint` nguồn `shell`) — đỏ: "git status ran without asking".
2. [x] `manager.ts` `decideInner`: taint sau khi cho phép.
3. [x] `classify.ts`: `bringsExternalContent` miễn localhost, `localOnly`, `fetchHidden`, `namesDownloader`; policy thêm `NET_DOWNLOAD_EXEC` vào `taint_codes`; test ở `risk.test.ts`.
4. [x] Docs: `permissions.md` (Taint, Chưa làm), `risk-catalog.md` dòng `NET_ACCESS`.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/sessions/manager.test.ts -t T-203` → đỏ "git status ran without asking", sau sửa 2 pass
- [x] Phân loại tải mạng mới — kiểm: `pnpm --filter @silence/core exec vitest run src/risk src/sessions/manager.test.ts` → 89 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → sạch
- [x] Docs hợp lệ — kiểm: `pnpm check:docs` → OK 31 file
- [ ] Test lõi xanh trên CI — kiểm: `ci-ok` của PR

## Phát sinh

- `gh issue view` / `gh pr view` / `gh api` đưa chữ người lạ viết vào model mà không taint (tầng `logged`, tự chạy). Taint chúng làm gần như mọi chat có PR bị taint → cần quyết định sản phẩm (phản biện vòng 1).
- `curl localhost:3000` không có `http://` thì được miễn, nhưng `ping`, `Test-NetConnection localhost`, `nc -z localhost` vẫn taint (chấp nhận, phía an toàn).

## Nhật ký

### 2026-12-13 · plan · Opus
- Phát hiện: `NET_ACCESS` đã nằm trong `taint_codes`; thiếu đúng chỗ gọi `bringsExternalContent`.
