---
id: T-111
title: chat.jsonl keeps the name of a denied command
type: fix
status: done
phase: verify
area: [core]
size: S
model: sonnet
branch: fix/T-111-denied-tool-name
created: 2026-12-07
updated: 2026-12-07
---

## Mục tiêu

`chat.jsonl` ghi lệnh bị từ chối thành `tool {name: "tool", summary: "tool"}`; phải ghi tên thật (vd `shell git status`).

## Nguyên nhân

Lệnh bị từ chối không phát `tool.start` (adapter Claude), nên `SessionManager.toChat` không có tên/tóm tắt khi gặp `tool.end` và rơi về `"tool"`.

## Cách sửa

`SessionManager.decide` (`packages/core/src/sessions/manager.ts`): khi quyết định là deny (mọi nhánh, kể cả lỗi harness), lưu `toolNames` và `toolSummaries` của lệnh đó. Chọn chỗ này thay vì đổi sự kiện backend để không động tới hợp đồng adapter và không hiện thẻ `tool_start` cho lệnh bị từ chối.

## Tiêu chí xong

- [x] test tái hiện: đỏ trước (`name: "tool"`), xanh sau — kiểm: `npx vitest run packages/core/src/sessions/manager.test.ts -t T-111`
- [x] typecheck lõi xanh — kiểm: `npm run typecheck --workspace @silence/core`
- [x] test lõi xanh — kiểm: `npm test --workspace @silence/core` → 453 pass, 10 skip
