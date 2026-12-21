---
id: T-250
title: Kiểm lại chữ "Engine" (Rust) còn trong docs frontend và pr-watch
type: docs
status: done
phase: verify
area: [docs]
size: S
model: sonnet
model-build: sonnet
depends: []
branch: docs/T-250-engine-wording
pr: 386
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Chọn:** làm T-250 trước, rồi T-249, bằng /work; kế hoạch đã duyệt ở plan mode (Yes, and use auto mode).
- Nguồn: chat «/work T-250 trước, rồi T-249» · 2026-12-22

## Mục tiêu

Docs không còn tả hành vi của Engine Rust như thể còn chạy: từng dòng nhắc "Engine" được đối chiếu với lõi TS rồi sửa, xoá hoặc ghi rõ là chữ lịch sử.

## Phạm vi

**Làm:** `docs/frontend/{chat,composer,status,layout,chat-markdown-roadmap}.md`, `docs/pr-watch.md`.
**Không làm:** sửa code (nhánh renderer chỉ Engine dùng ghi ở Phát sinh, T-251); xoá code chết (T-249).

## Kế hoạch

1. [x] Đối chiếu từng dòng với code lõi/renderer trên origin/main rồi sửa (bảng ở mô tả PR)
2. [x] `pnpm check:docs`
3. [x] Ghi việc phát sinh vào Later (T-251)

## Tiêu chí xong

- [x] Mọi chỗ còn nhắc "Engine" trong 6 file đều ghi rõ "Engine Rust" (chữ lịch sử, có "đã gỡ/đã xoá/từ thời") hoặc là "Risk Engine" — kiểm: `git grep -n -w -i engine -- <6 file>` → các dòng còn lại đều đọc được là lịch sử
- [x] Không còn tên file Rust / gateway / Sidecar nói như đang dùng — kiểm: `git grep -n -E "\.rs\b|gateway|Sidecar|sidecar" -- <6 file>` → chỉ còn `silence-engine` / "đã xoá ở T-035" trong ghi chú lịch sử
- [x] Mỗi dòng đã sửa có kết luận và file code đã đọc — kiểm: bảng trong mô tả PR #386
- [x] `pnpm check:docs` xanh — kiểm: `pnpm check:docs` → OK 32 file docs
- [x] Việc phát sinh có trong Later — kiểm: `todo/README.md` → T-251

## Phát sinh

- Renderer còn nhánh chỉ Engine dùng (lời lỗi `PROVIDER_*`/`CLI_*`, nút Apply/Reject, thẻ quyền cũ có `hosts`, `supportsImages` không ai gọi, tham số `mode`/`model` của `session.context`, khối SVG `VisualBlock`), công tắc "Name chats automatically" không còn tác dụng → đã thêm vào Later là T-251 (kế hoạch đã duyệt ghi sẵn).
- `detail` của `error` event đi tới UI chưa qua `store/redact.ts` (chỉ log được lọc); docs trước đây ghi "đã lọc secret ở Engine". Chưa xét có cần lọc không (chạm bảo mật, quyết định riêng).

## Nhật ký

### 2026-12-22 · verify · Sonnet
- Phát hiện: `supportsImages` chỉ được import ở `App.tsx`, không gọi; `mode_suggestion`/Apply/Reject không bao giờ tới từ lõi.
