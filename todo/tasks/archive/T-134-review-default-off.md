---
id: T-134
title: Mặc định review tự động thành "không" cho chat mới
type: feature
status: dropped
phase:
area: [core, studio, docs]
size: S
model: opus
model-build: sonnet
depends: [T-133]
branch:
pr:
created: 2026-12-06
updated: 2026-12-07
---

## Ý bạn

- 👤 **Muốn:** review "mặc định thì không chọn".
- 🤖 **Cảnh báo:** đổi quyết định đã chốt ở T-103.8 (ADR 0007 Decision 7: mặc định "Khi sửa nhiều"); chat mới sẽ không còn ai kiểm nếu quên bật. Giữ ý user bằng mục Settings "Mặc định cho chat mới" để đổi một lần.
- 👤 **Chọn:** làm đủ, tách 3 việc · chat T-103.7 · 2026-12-06

## Mục tiêu

Chat mới mặc định không có reviewer; user bật trong chat hoặc đổi "Mặc định cho chat mới". Cập nhật ADR 0007 Decision 7 và spec liên quan (chạm `docs/security/`? kiểm khi design, nếu có thì hỏi user).

## Phạm vi sơ bộ

**Làm:** đổi giá trị mặc định, ADR 0007, spec frontend/permissions.
**Không làm:** cơ chế reviewer (T-133).

## Nhật ký

### 2026-12-07 · bỏ
- Gộp vào T-133 (user chọn 2a ở cổng duyệt): danh sách AI review cho chat mới mặc định trống = không review; ADR 0007 Decision 7 sửa trong PR của T-133.
