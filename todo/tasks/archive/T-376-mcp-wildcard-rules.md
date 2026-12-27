---
id: T-376
title: Luật quyền `mcp__máy-chủ__*` phải có tác dụng
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: sonnet
effort: medium
depends: []
branch: fix/T-376-mcp-wildcard-rules
created: 2026-12-27
updated: 2026-12-27
---

## Ý bạn

- 👤 **Yêu cầu:** "sửa để luật cấm mọi công cụ của một máy chủ ngoài thật sự chặn. Việc nhỏ, nhưng là lỗ hổng bảo vệ đang áp cho mọi AI bạn dùng."
- Nguồn: chat điều phối (`local_c78c2e95-127d-4c36-bb2f-62e66516d387`) · 2026-12-27

## Mục tiêu

Luật deny / ask / allow viết `mcp__máy-chủ__*` khớp mọi công cụ của đúng máy chủ đó.

## Phạm vi

**Làm:** `parseRule` nhận đúng một dạng mới `mcp__<tên>__*`; test; docs.
**Không làm:** `mcp__*`, `*` giữa tên, `mcp__máy-chủ__tiền_tố*` (vẫn là "not a rule"); MCP ngoài của agy (Phát sinh).

## Tái hiện

Ghi `deny: ["mcp__db__*"]` → gọi `mcp__db__query`. Mong đợi: từ chối. Thực tế (đọc code): luật bị báo "not a rule", lời gọi xét như không có luật.

## Thiết kế

- `rules.ts::parseRule`: biểu thức chỉ nhận chữ, số, `_`, `-` nên `*` làm luật thành null. `covers` đã có nhánh `__*`.
- Dạng mới có nội dung trong ngoặc (`mcp__db__*(x)`) vẫn bị từ chối: luật `mcp__` bỏ qua phần trong ngoặc, nhận vào thì allow rộng hơn điều user viết.
- Nới quyền: allow `mcp__db__*` đã lưu sẽ bắt đầu tự cho chạy (trừ lời gọi mức đỏ / chặn cứng). Đã tìm ở cài đặt Claude user, luật 5ilence user và theo dự án, `settings.local.json` của repo này: không có luật nào dạng này.
- Giới hạn có sẵn: máy chủ tên `db__x` cũng khớp `mcp__db__*`, như luật `mcp__db` hiện nay (tên công cụ không cho biết chỗ tách).

## Kế hoạch

1. [x] Test đỏ · `permissions/permissions.test.ts`: deny / ask / allow `mcp__db__*` khớp `mcp__db__query`, không khớp `mcp__db2__x`, `mcp__db_b__x`, `mcp__dbx__x`; dạng rộng khác và dạng có ngoặc vẫn null · kiểm: chạy file test thấy đỏ.
2. [x] Test đỏ · `permissions/rulesAllClis.test.ts`: deny / ask `mcp__github__*` khớp lời gọi Codex và ACP; allow không mở AI ACP.
3. [x] Sửa · `permissions/rules.ts::parseRule` · kiểm: hai file test xanh, typecheck.
4. [x] Docs · `docs/security/permissions.md` → Luật allow / ask / deny, thêm dạng `mcp__server__*`; `pnpm check:docs`.

## Tiêu chí xong

- [x] Test tái hiện lỗi: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/permissions/permissions.test.ts` → trước khi sửa 5 test đỏ (3 file), sau khi sửa 206 pass
- [x] deny / ask / allow `mcp__máy-chủ__*` khớp đúng máy chủ đó, không khớp tên gần giống — kiểm: cùng lệnh trên → pass
- [x] deny / ask đúng với lời gọi của Codex và AI thêm qua ACP — kiểm: `… vitest run src/permissions/rulesAllClis.test.ts` và `src/backends/acp/toolMap.test.ts` → pass; `src/permissions/` 222 pass
- [x] typecheck và docs xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs` → xanh
- [ ] (CI) toàn bộ test lõi

## Phát sinh

- agy gọi MCP ngoài dưới tên `call_mcp_tool`, nên mọi luật `mcp__…` không chặn được agy (`docs/security/permissions.md`, mục giới hạn). Ở Auto thì hỏi, ở Bypass thì tự chạy. Chưa có việc nào mở.
