---
id: T-141
title: Lõi ghi log khi Codex/agy không trả danh sách model
type: chore
status: done
phase: verify
area: [core]
size: S
model: sonnet
depends: []
branch: chore/T-141-model-list-log
pr:
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 👤 **Muốn:** thêm log để biết vì sao menu model Codex/agy rỗng (từ T-140, Studio đã hiện trạng thái đang tải và thử lại nhưng không ai biết lỗi gì).
- 👤 **Chọn:** làm việc này song song với T-110 ở chat khác (2026-12-07).
- Nguồn: chat gốc điều phối · 2026-12-07

## Mục tiêu

Khi Codex hoặc agy không trả được danh sách model, lõi ghi một dòng log nói rõ lý do (CLI lỗi gì, hay trả rỗng), để lần sau menu rỗng thì đọc log là biết nguyên nhân. Không lộ khoá API.

## Phạm vi

**Làm:** `packages/core/src/sessions/manager.ts::cliModelList` (và chỗ gọi `models()`), thêm test.
**Không làm:** đổi hành vi trả về (vẫn rỗng + `source: "fallback"`, vẫn thử lại sau 1 phút); không đụng code dừng lượt / `interrupt` / `finishTurn` / `toChat` (T-110 đang làm); không sửa adapter Codex/agy.

## Đọc trước

- `packages/core/src/sessions/manager.ts` ~ dòng 566–619: `models()` và `cliModelList`.
- `packages/core/src/sessions/switchCli.test.ts` ~ dòng 253: test `models.list per CLI (T-132)`.
- Mẫu log có sẵn: `manager.ts::linkCli` dùng `console.warn("[core] …")`.

## Thiết kế

**Đã chốt:** một dòng `console.warn` mỗi lần hỏi thất bại thật (đã có bộ nhớ đệm 1 phút nên không spam), dạng
`[core] models.list codex: no models (listModels: <lý do>; live session: <lý do>)`.
- Lý do gồm: backend ném lỗi (ghi `message`, cắt ≤ 300 ký tự), backend không có `listModels`, backend trả rỗng, phiên sống ném lỗi / trả rỗng / không có phiên nào.
- Chỉ ghi `Error.message`, không ghi stack, env hay tham số gọi CLI → không có chỗ nào chứa khoá API.

**Đã thử, bỏ:** thêm logger có cấp độ, hoặc trả lỗi về Studio — to hơn việc cần, và đổi hợp đồng RPC.

## Kế hoạch

1. [x] Test đỏ trước: spy `console.warn`; agy ném lỗi → log có `agy` và lý do; gọi lần hai trong 1 phút → không log thêm; backend trả rỗng → log nói "empty". — `switchCli.test.ts`, kiểm: `npm test --workspace @silence/core -- switchCli`
2. [x] Sửa `cliModelList`: gom lý do từng bước, khi ra `null` thì `console.warn` một dòng; không đổi giá trị trả về. — `manager.ts`
3. [x] Chạy kiểm theo phạm vi lõi.

## Tiêu chí xong

- [x] Codex/agy ném lỗi → đúng một dòng warn chứa tên CLI và lỗi — kiểm: `npm test --workspace @silence/core -- switchCli` → test «a CLI that throws» xanh (log mẫu: `[core] models.list agy: no models (listModels: threw: agy not found; live session: none)`)
- [x] Backend trả rỗng / không hỗ trợ / phiên sống không trả được → warn nói rõ; hỏi lại trong 1 phút không log thêm — kiểm: như trên → test «an empty list…» và «a CLI that throws» xanh
- [x] Giá trị `models.list` không đổi (rỗng + `fallback`) — kiểm: như trên → test T-132 cũ vẫn xanh
- [x] Test mới đỏ trước, xanh sau — kiểm: chạy `-- switchCli` trước khi sửa: 3 failed / 10 passed; sau khi sửa: 13 passed
- [x] typecheck + toàn bộ test lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` sạch; `npm test --workspace @silence/core` → 444 passed, 10 skipped (live)

## Phát sinh

## Nhật ký

### 2026-12-07 · design · Sonnet
- Phát hiện: vùng `manager.ts` chồng với T-110 (phiên 80499349) nhưng T-110 làm ở `interrupt`/`finishTurn`/`toChat`, khác đoạn; xung đột merge chỉ có thể là dòng kề nhau.
- Bước kế: chờ cổng duyệt.

### 2026-12-07 · build · Sonnet
- Quyết định: log gom vào một dòng cuối `cliModelList` (không log từng bước) để mỗi lần hỏi thất bại chỉ ra một dòng.
- Phát hiện: test T-132 cũ giờ in một dòng warn ra stderr (vô hại, không đổi kết quả).
