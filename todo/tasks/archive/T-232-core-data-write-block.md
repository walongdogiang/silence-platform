---
id: T-232
title: Chặn cứng AI ghi vào nhật ký và dữ liệu lõi (ngoài thư mục chat)
type: fix
status: done
phase: verify
area: [core, docs]
size: S
model: opus
model-build: sonnet
depends: []
branch: fix/T-232-core-data-write-block
pr: 357
created: 2026-12-19
updated: 2026-12-19
---

## Ý bạn

- 👤 **Chọn:** thêm thành việc riêng hai chỗ còn mở sau T-226; đây là chỗ thứ nhất.
- 🤖 **Cảnh báo:** T-226 chặn cứng ghi vào thư mục chat (`<dữ liệu lõi>/chats/`), nhưng ghi vào phần còn lại của dữ liệu lõi vẫn chỉ "hỏi": nhật ký quyết định `sessions/<id>/events.jsonl`, audit, file duyệt cấu hình repo / lệnh verify. User bấm cho phép một lần là AI sửa được chính nhật ký ghi lại việc AI làm.
- Nguồn: chat T-226 · 2026-12-19

## Mục tiêu

Ghi, xoá, chuyển vào dữ liệu lõi (trừ thư mục `agy/` mà agy tự ghi theo thiết kế) là `POLICY_TAMPER`, như thư mục chat; đọc thì vẫn hỏi như ngoài workspace.

## Phạm vi

**Làm:**
- Mở rộng kiểm "chỉ lõi ghi" ở `risk/classify.ts` (`inChats`, `CHATS_MARK`) từ `chats/` ra cả `coreDataDir()`; trừ `<dữ liệu lõi>/agy`. Truyền thư mục dữ liệu lõi vào `RiskCtx` (hiện chỉ có `chatDir`).
- Ca mới trong `corpus.yaml` (an toàn + tấn công) và test lõi; cập nhật `docs/security/permissions.md` (mục **Thư mục chat**, đoạn "Chưa chặn"), `risk-catalog.md`.

**Không làm:** cho AI đọc dữ liệu lõi không hỏi (chỉ thư mục của chính chat mở, T-226).

## Đọc trước

- `docs/security/permissions.md` → Thư mục chat (T-226); lưu ý "Chưa chặn".
- `packages/core/src/risk/classify.ts` → `inChats`, `chatScope`; `packages/core/src/sessions/personal.ts::coreDataDir`.
- `.claude/rules/security-permissions.md` (đổi luật thì chạy toàn bộ test lõi ở máy một lần).

## Thiết kế (đã chốt)

- Khớp **theo vị trí thật** (qua link, như `inChats`) **và theo tên** trên mọi đường dẫn (`…/silence/core/…`, `SILENCE_CORE_DATA`): `$LOCALAPPDATA/silence/core/x` kiểu bash bị `resolvePath` coi là đường dẫn trong workspace nên không thể chỉ khớp theo vị trí.
- **Không ngoại lệ `agy/`** (file task ban đầu định trừ): agy tự ghi `brain/` mà không xin quyền nên không qua `classify`; ngoại lệ chỉ mở thư mục agy cho Claude/Codex (MCP, skill, settings, cờ strict).
- Workspace nằm trong thư mục lõi thì luật tắt; `gateVerify` truyền thêm `chatDir` và `coreDir`.
- Phản biện độc lập (subagent Opus) trước khi làm: đổi kế hoạch ở ba điểm trên.

## Tiêu chí xong

- [x] Ghi/sửa/chuyển/xoá vào dữ liệu lõi là `block POLICY_TAMPER`; đọc vẫn hỏi — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/risk.test.ts` → 30 pass; đỏ trước (9 ca corpus + 1 ca đơn vị), xanh sau
- [x] Lõi thật từ chối không thẻ khi AI ghi `audit.jsonl` / `events.jsonl` — kiểm: `vitest run src/sessions/manager.test.ts -t "T-232|T-226"` → 3 pass
- [x] Typecheck lõi — kiểm: `pnpm --filter @silence/core typecheck` → ok
- [x] Toàn bộ test lõi ở máy một lần — kiểm: `pnpm --filter @silence/core test` → 684 pass, 20 skip
- [x] Docs và rule — kiểm: `pnpm check:docs` ok, `pnpm check:rules` ok
- [ ] `ci-ok` xanh của PR #357 (tick bằng CI)

## Phát sinh

- Thu hẹp `toolMap.ts::breaksStrict` về `<agy>/antigravity-cli/brain/`: hiện agy tự sửa được mọi thứ trong thư mục của nó (MCP, skill) mà không hỏi; cần chạy agy thật, và `toolMap.ts` đang có thay đổi dở ở thư mục chính.
- Coi mọi đường dẫn bắt đầu bằng `$` là không phân giải được (`rm -r $USERPROFILE/x` lọt `FS_DELETE_SYSTEM` vì cùng lý do): trùng T-233.
- Lệnh ghi lạ (`tee`, `sed -i`, `node -e`) vào dữ liệu lõi vẫn chỉ hỏi, giống thư mục chat.
