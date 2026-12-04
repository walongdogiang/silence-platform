---
id: T-035
title: 2.1f Xoá crates/, Cargo, job Rust trong CI, sửa docs
type: chore
status: todo
phase:
area: [engine, ci, docs]
size: M
model: opus
depends: [T-034]
branch:
pr:
created: 2026-11-26
updated: 2026-12-04
---

## Mục tiêu

Repo không còn Rust. Xong thì T-007/T-008 và giai đoạn 3 mở được.

## Phạm vi

**Làm:** xoá `crates/`, `Cargo.*`, `scripts/cargo-msvc.bat`, `config/models.yaml`, `templates/silence/`, `evals/`, job Rust trong `ci.yml`; viết lại `scripts/studio-watch.mjs`; bỏ kết nối Engine trong main (`auth.hello`, `startRuntime`, `rpc` TCP); sửa codemap, ADR 0001/0002, threat model, `AGENTS.md`, `CLAUDE.md`. Chạm `.github/workflows`, `AGENTS.md`, `CLAUDE.md` → hỏi user ở cổng duyệt.

**Dời từ T-034** (đổi cùng phía Rust): xoá kiểu chỉ phục vụ Engine trong `packages/protocol` (`DiffApply/RejectParams`, `ProviderStatus`, `CliInfo`, `AutoConfig`, `Eval*`, `SetCredentialParams`…); bỏ `prestudio: npm run build:engine` và phần Engine trong README; dọn chuỗi i18n và CSS không còn dùng (`eval.*`, `ports.*`, `mcp.*`, `models.*`, `sandbox.*`, `auto.*`). Main đã hết kết nối Engine ở T-034.

## Bối cảnh

Một phần của 2.1 trong [lộ trình](../../docs/adapters/migration.md); việc gốc T-006 cỡ L đã tách. Phạm vi chi tiết chốt sau T-006 (kiểm kê RPC).
