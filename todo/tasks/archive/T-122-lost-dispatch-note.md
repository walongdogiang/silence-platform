---
id: T-122
title: Báo AI cha ở lượt kế rằng việc nó giao đã chết khi lõi khởi động lại
type: feature
status: done
phase: verify
area: [core]
size: S
model: opus
depends: [T-103.5, T-103.12]
branch: feat/T-122-lost-dispatch-note
created: 2026-12-22
updated: 2026-12-22
---

## Mục tiêu

Lõi chết khi AI con đang làm việc được giao thì AI cha biết việc nào đã mất ở lượt kế của nó, để giao lại hoặc làm tiếp, không chờ. Quyết định gốc: [ADR 0007](../../../docs/adr/0007-multi-ai-orchestration.md) Decision 5.

## Phạm vi

**Làm:** lời báo trong tin gửi cho AI cha; dòng việc mất trong delta gửi AI khác.
**Không làm:** tự chạy lại việc đã mất; UI cho AI con (T-179); worktree dùng chung (T-198).

## Thiết kế

- **Đã chốt:** suy "đã báo chưa" từ `chat.jsonl` (AI đó đã trả lời ở một lượt sau), không thêm bản ghi mới. Vì vậy sống qua nhiều lần khởi động lại, và chat cũ không nhận lời báo muộn.
- **Đã chốt:** lời báo đứng sau câu user gõ. Đặt trước thì rewind hỏng: `cutPoint` khớp prompt theo phần đầu.
- **Đã chốt:** phiên mới (không resume) và AI khác đọc trong delta, không nhận thêm lời báo. AI cha quay lại sau khi chat đã qua AI khác thì vẫn được báo, vì phiên của nó chưa biết.
- Chấp nhận: lượt đã gửi mà không có câu trả lời nào, rồi lõi khởi động lại, thì báo thêm lần nữa.

## Tiêu chí xong

- [x] Cùng AI, resume phiên: được báo ở lượt kế, kể cả khi lõi khởi động lại thêm lần nữa trước lượt đó; chỉ một lần — kiểm: `vitest run src/sessions/switchCli.test.ts` → pass
- [x] Đổi AI: AI mới đọc trong delta, AI cha được báo khi quay lại, mỗi AI một lần — kiểm: cùng file → pass
- [x] Không mất việc nào thì không có lời báo — kiểm: `vitest run src/sessions/delta.test.ts` và `switchCli.test.ts` ("a reopened chat goes on …") → pass
- [x] Kiểm theo phạm vi — kiểm: typecheck lõi sạch; delta, switchCli, backfill, reopen, delegate → 73 pass; manager → 48 pass; rewind cùng delta, switchCli → 50 pass; `pnpm check:docs` sạch
- [ ] (CI) Toàn bộ test lõi xanh
