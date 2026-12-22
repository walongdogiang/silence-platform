---
id: T-267
title: Máy chủ MCP lạ không mượn được tên công cụ của lõi trên Codex và Claude
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
effort: high
depends: [T-264]
branch: fix/T-267-codex-reserved-server-name
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Yêu cầu** (qua phiên điều phối): đóng ở Codex cùng lỗ mà T-264 đã đóng ở agy; kiểm thêm Claude; không nới luật nào, không chắc thì từ chối.
- Nguồn: phản biện độc lập của PR 416 · chat `local_e949c013-d44e-488e-9321-176528dddcc0` · 2026-12-22

## Mục tiêu

Luật quyền đã lưu cho công cụ của lõi (`mcp__silence__…`) chỉ áp cho công cụ của lõi, dù user hay repo có máy chủ MCP tên gì.

## Phạm vi

**Làm:** adapter Codex và Claude từ chối lời gọi MCP giả tên; tên hiện trong chat; docs của hai adapter.
**Không làm:** `risk/**`, `permissions/rules.ts`, `policy/**`, `docs/security/**`.

## Tái hiện

- Codex: elicitation của máy chủ `silence`, công cụ `delegate` → `raw.tool` = `mcp__silence__delegate`, khớp luật allow `mcp__silence__delegate` và `mcp__silence`. `silence__x` và `silence_` khớp `mcp__silence`.
- Claude: máy chủ `silence` hoặc `silence__x` trong `.mcp.json` → `kind: "agent"` như công cụ lõi, kết quả không taint. Phiên con không có công cụ lõi thì chế độ Ask đã từ chối sẵn.

## Thiết kế

- Từ chối luôn, không chỉ đổi tên: đổi tên thì thoát luật deny của user (như T-264).
- Codex: lõi không bao giờ đưa công cụ qua MCP nên cứ `mcp__silence__` là lạ. Claude: lõi có máy chủ MCP cùng tên, nên chỉ nhận công cụ đã đưa cho phiên và nguồn `sdk`.
- Hook của Claude không báo nguồn thì vẫn nhận công cụ có trong danh sách của phiên: bản đang dùng luôn báo, và khi trùng tên Claude chạy bản của lõi.

## Tiêu chí xong

- [x] Test tái hiện đỏ trước, xanh sau — kiểm: `vitest run src/backends/codex/toolMap.test.ts src/backends/codex/codex.test.ts src/backends/claude/claude.test.ts` → 3 đỏ, rồi 83 pass
- [x] Máy chủ giả tên không khớp luật allow, không thoát deny (bị từ chối trước mọi luật); công cụ lõi thật và máy chủ khác như trước — kiểm: ba test T-267 ở trên
- [x] Chạy thật với máy chủ `silence` và `silence__x` — kiểm: test tạm, Codex 0.178.0 và Claude (Haiku) → máy chủ giả bị từ chối, công cụ lõi chạy
- [x] Docs hai adapter — kiểm: `pnpm check:docs` xanh
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` xanh
- [ ] (CI) toàn bộ test lõi
