---
id: T-034
title: 2.1e Xoá UI chỉ phục vụ Engine cũ
type: chore
status: todo
phase:
area: [studio, protocol]
size: M
model: opus
depends: [T-033]
branch:
pr:
created: 2026-11-26
updated: 2026-12-04
---

## Mục tiêu

Bỏ phần UI và kiểu protocol chỉ phục vụ Engine: Evals, Auto, nguồn model và API key, sandbox, Ports, browser của agent.

## Phạm vi

Theo [bảng kiểm kê T-006](archive/T-006-remove-rust-engine.md#thiết-kế).

**Làm:**
- Bỏ UI + lệnh: Evals (`eval.*`), Auto (`auto.set_config`), nguồn model và API key (`providers.*`), sandbox (`sandbox.*`), quyền/mạng kiểu cũ (`permissions.list/revoke`, `network.*`), tiến trình nền (`proc.*`), tổng chi phí (`cost.summary` → dùng `metrics.summary`), nút hoàn tác từng file trong thẻ diff (`diff.apply` hoàn tác, `diff.reject`).
- Bộ chọn model: lõi trả danh sách từ `supportedModels()` của SDK; bỏ trang Models và `models.list` của Engine.
- Dọn `NOOP_ON_CORE`, `toEngineMode`, đường lui `SILENCE_CORE=0` (`coreEnabled` trong `main/core.ts`) và các nhánh `coreOn=false` chỉ phục vụ nó (T-033 giữ lại cho dùng thử).
- Sửa `packages/protocol`, spec `docs/frontend/` + rule `.claude/rules/frontend-*.md`.

**Không làm:** xoá `crates/` (T-035).

**Cổng 2 tuần dùng thử: bỏ** (user chốt 2026-12-04: dọn Rust càng sớm càng tốt khi không ảnh hưởng mục đích và kế hoạch; mất đường lui `SILENCE_CORE=0` là chấp nhận được).

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách.
