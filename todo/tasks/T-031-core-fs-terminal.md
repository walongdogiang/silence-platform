---
id: T-031
title: 2.1b Lõi nhận fs.* và terminal (node-pty)
type: feature
status: todo
phase:
area: [core, studio]
size: M
model: opus
depends: [T-006]
branch:
pr:
created: 2026-11-26
updated: 2026-11-28
---

## Mục tiêu

Lõi TS phục vụ RPC fs.* và terminal, thay phần Engine Rust (`pty.rs`, `fs.*`), để Studio không cần Engine cho hai việc này.

## Phạm vi

Theo [bảng kiểm kê T-006](archive/T-006-remove-rust-engine.md#thiết-kế). Claude CLI không có các phần này (desktop app có) nên lõi tự làm.

**Làm:**
- `fs.tree`, `fs.read`, `fs.read_image` trên lõi (port nhỏ từ RPC `fs.*` của Engine).
- `terminal.start`, `terminal.write` + sự kiện terminal bằng `node-pty`; khoá theo workspace/chat thay vì phiên Engine (hôm nay ở chat lõi terminal báo lỗi âm thầm).
- `engine.data_dir` → lõi trả thư mục dữ liệu của lõi (Settings → Dữ liệu → Mở thư mục).
- Route trong `coreRoute.ts`; test.

**Không làm:** lịch sử chat (T-032), xoá Rust (T-035).

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.
