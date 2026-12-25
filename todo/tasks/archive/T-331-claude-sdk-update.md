---
id: T-331
title: Claude trong 5ilence dùng model mới như CLI trên máy
type: chore
status: done
phase: verify
area: [core]
size: M
model: opus
model-build: sonnet
effort: high
effort-build: medium
depends: []
branch: chore/T-331-claude-sdk-update
created: 2026-12-25
updated: 2026-12-25
---

## Ý bạn

- 👤 **Muốn:** dùng một AI trong 5ilence phải được chất lượng và sức mạnh như ở app gốc của nó, 5ilence chỉ thêm cấu hình và harness của app và của user (ý tóm lại, 2026-12-25).
- 🤖 **Cảnh báo:** chọn Opus trong 5ilence ra Opus 5.5, Sonnet ra 5.5; CLI trên máy user có Opus 5.6 và Sonnet 5.6.
- 🤖 **Đề xuất:** a) nâng Agent SDK và thêm lời nhắc khi nó cũ hơn CLI trên máy (khuyến nghị); b) chạy bằng `claude.exe` của user; c) giữ nguyên.
- 👤 **Chọn:** đưa việc này vào `todo/` ("Bốn việc đầu"); phương án vẫn duyệt ở cổng.
- Nguồn: nghiên cứu [T-330](T-330-native-parity.md) · 2026-12-25

## Mục tiêu

Chọn Opus hay Sonnet trong 5ilence thì được đúng đời model mà CLI `claude` trên cùng máy đang có, và lần sau SDK tụt lại thì có người biết.

## Phạm vi

**Làm:** nâng `@anthropic-ai/claude-agent-sdk`, chạy lại các test live của adapter Claude, một cách nhận ra SDK đã cũ hơn CLI trên máy.
**Không làm:** đổi model mặc định của chat, thêm tính năng mới của Claude Code.

## Đọc trước

- `packages/core/package.json` (khoá `0.3.327`), `backends/claude/index.ts` → `SDK_VERSION`, `options()`; `toolMap.ts` → `DISALLOWED`, `MAP` (công cụ mới của preset phải có dòng).
- `docs/adapters/claude-sdk.md` → Tiến trình ("đặt lịch nâng định kỳ", chưa làm), Kết quả spike.

## Bối cảnh

- Đo 2026-12-25, cùng tài khoản, `supportedModels()`: Claude Code 2.1.327 (kèm SDK) → Opus 5.5, Sonnet 5.5; CLI 2.1.354 → Opus 5.6, Sonnet 5.6. npm đang có SDK 0.3.358 (kèm 2.1.358), chưa thử.
- Phương án b: SDK cũ chạy với `claude.exe` của user trả lời được các lệnh hỏi danh sách, chưa thử cả lượt. Rủi ro: CLI tự cập nhật thì hook chặn lệnh chưa được kiểm với bản đó.
- `pnpm-lock.yaml` nằm trong `highRiskPaths`: merge cần user duyệt ở cổng.

Đo thêm 2026-12-25, SDK 0.3.358 cài ở thư mục tạm, adapter hiện tại trỏ sang nó (repo chưa sửa):

- `supportedModels()`: danh sách 0.3.358 trùng hẳn với CLI 2.1.354 (Opus 5.6, Sonnet 5.6; Opus 5.5, Sonnet 5.5 thành dòng riêng). Dòng `default` vẫn là Opus 5.5 ở cả ba bản. Một lượt với `opus` và `sonnet`: `init.model` là `claude-opus-5-6`, `claude-sonnet-5-6`.
- `tsc` của lõi với kiểu của SDK mới: không lỗi. Test giả liên quan (6 file, 71 test): xanh. `apiErrors.live` 7/7, `models.live` phần Claude: xanh.
- `claude.live`: 3/4. Đỏ vì hai công cụ mới chưa có dòng: `McpTaskCheck`, `SavePlugin`.
- `rewind.live`: đỏ **trên cả SDK cũ**. Nguyên nhân (đọc code): `done` phát trước khi `closeTurn` chụp cuối lượt, test ghi `b.txt` ngay lúc đó nên file lọt vào lượt; dòng chờ `skipped` có `b.txt` cũng cũ (T-103.11). Bản nháp chờ 3 giây rồi mới ghi, `skipped` rỗng: xanh trên SDK mới, cả quay lại lẫn fork.
- Chat tạo bằng SDK cũ, `resume` bằng SDK mới: chạy, nhớ nội dung, cùng mã phiên.
- `claude --version`: 0,06 giây. Số cuối của SDK và Claude Code trùng nhau (0.3.327 ↔ 2.1.327, 0.3.358 ↔ 2.1.358). npm ra gần một bản mỗi ngày (31 bản trong 35 ngày).

## Thiết kế

- a) Nâng SDK, thêm lời nhắc khi nó cũ hơn CLI trên máy.
- b) Chạy bằng `claude.exe` của user: luôn mới, nhưng CLI tự cập nhật thì hook chặn lệnh chạy với bản chưa ai kiểm.
- c) Giữ SDK cũ, truyền tên đầy đủ `claude-opus-5-6` (đo: chạy được): phải ghi cứng tên model, mỗi đời mới lại sửa, công cụ vẫn cũ.

**Đã chốt:** a (user duyệt 2026-12-25).

**Hai công cụ mới**
- `McpTaskCheck` (hỏi máy chủ MCP xem việc chạy nền tới đâu): bật. Ánh xạ sang `proc_logs` như `TaskOutput`, nên không đụng luật quyền. Kết quả do máy chủ MCP viết → `isUntrustedOutput` trả `true`.
- `SavePlugin` (tải plugin lên tài khoản claude.ai): tắt trong `DISALLOWED`, cùng nhóm công cụ cần cloud (ADR 0004 Decision 6). Nó tự hỏi user trước khi gửi; chưa kiểm câu hỏi đó có tới user khi hook của lõi đã trả `allow`.

**Lời nhắc:** một dòng trong `scripts/todo-brief.mjs` (hook đầu phiên), khi CLI trên máy hơn SDK từ 14 bản, hoặc khác số `2.1`. Không có CLI, lỗi, hay quá 2 giây → im lặng. Bản SDK đọc ở `origin/main`, nên thư mục chưa pull không nhắc nhầm.
- Ngưỡng 14 (~2 tuần): npm ra bản gần mỗi ngày, nhắc từ bản đầu thì ngày nào cũng nhắc.
- Đánh đổi: model mới có thể trễ tối đa ~2 tuần.
- **Đã bỏ:** test hoặc CI (máy CI không có CLI của user); thông báo trong Studio (user không tự nâng được từ đó, vẫn phải mở chat code).

## Kế hoạch

1. [x] Nâng SDK lên `0.3.358`: `packages/core/package.json`, `pnpm-lock.yaml` (`pnpm install`), `backends/claude/index.ts` → `SDK_VERSION`. Kiểm: typecheck lõi.
2. [x] `toolMap.ts`: `McpTaskCheck` vào `MAP` và `isUntrustedOutput`, `SavePlugin` vào `DISALLOWED`; `claude.test.ts`: thêm hai tên vào danh sách preset, một test cho cách ánh xạ và cờ nội dung ngoài. Kiểm: `vitest run src/backends/claude/claude.test.ts`.
3. [x] `claude.live.test.ts`: test mới so model của `opus` và `sonnet` giữa adapter và `claude` trên máy (không gửi tin nên không tốn token). `sessions/rewind.live.test.ts`: chờ bản ghi `turn_files` của lượt rồi mới ghi `b.txt`, `skipped` rỗng.
4. [x] `scripts/todo-brief.mjs`: hàm thuần `sdkLine(pin, cli)` và chỗ gọi; test ở `scripts/todo.test.mjs` (13 bản: im, 14: nhắc, khác `2.1`: nhắc, thiếu CLI: im).
5. [x] Chạy test live trên bản đã nâng: bốn file của adapter, một việc vắng mặt (`SILENCE_LIVE_JOB=small`, chỉ khi không Studio nào đang chạy việc), một spec Studio thật (`e2e/live/stop.spec.ts`).
6. [x] `docs/adapters/claude-sdk.md`: Tiến trình (cách nâng, lời nhắc), bảng đo SDK 0.3.358, bảng ánh xạ công cụ. Kiểm: `pnpm check:docs`.

## Tiêu chí xong

- [x] Opus và Sonnet qua adapter cùng đời với `claude` trên máy — kiểm: `SILENCE_LIVE_CLAUDE=1 pnpm exec vitest run claude.live` (packages/core) → 5 pass, có test so với CLI 2.1.354
- [x] Mọi công cụ của bản mới có dòng trong `toolMap.ts`; test live của adapter xanh — kiểm: `claude.live` 5, `rewind.live` 1, `apiErrors.live` 7, `models.live -t "Claude:"` 1 → pass hết
- [x] Việc vắng mặt và Studio thật chạy với SDK mới — kiểm: `SILENCE_LIVE_JOB=small … vitest run job.live` → pass (lần đầu đỏ khi chạy cùng lúc với build Studio, chạy riêng thì xanh); `playwright test --project=live e2e/live/stop.spec.ts` → pass (lần đầu Electron chưa tải xong)
- [x] Đầu phiên có dòng nhắc khi SDK kém CLI từ 14 bản, im khi chưa tới — kiểm: `pnpm test:todo` → 59 pass; chạy hook thật khi `main` còn 0.3.327 → có dòng nhắc
- [x] Spec cập nhật; typecheck và test giả của adapter xanh — kiểm: `pnpm check:docs`, `pnpm --filter @silence/core typecheck`, `vitest run src/backends/claude src/jobs/sdk.test.ts` → xanh, 47 pass
- [ ] (CI) Toàn bộ test lõi và e2e Studio

## Phát sinh

- Công cụ `Workflow` có ở cả hai bản khi chạy bằng khoá giả, không có ở tài khoản của user; chưa có dòng trong `toolMap.ts` nên nếu xuất hiện thì bị hỏi mỗi lần.
- Tắt Studio sau `stop.spec.ts` (Claude thật), log ghi `[core] cut off: it did not stop in time` (quá 3 giây). Không do SDK: đóng một chat mất 3–9 ms (bản cũ 11–20 ms). Chưa tìm nguyên nhân, chưa biết có từ trước không.
- `job.live.test.ts` → `leftInside`: lệnh liệt kê quá 60 giây thì trả chuỗi rỗng, test đỏ với `[""]` thay vì nói là quá giờ.

## Nhật ký

### 2026-12-25 16:55 · plan · Opus
- Quyết định: trả lời hai câu hỏi mở — nhắc ở hook đầu phiên; tên đầy đủ chạy được trên bản cũ nhưng không dùng.
- Phát hiện: `rewind.live.test.ts` nằm trong vùng `sessions/**` mà T-327.4 đang giữ; chỉ sửa file test này.
- Bước kế: chờ duyệt ở cổng, rồi bước 1.

### 2026-12-25 17:15 · verify · Opus
- Quyết định: hook đọc bản SDK ở `origin/main` thay vì thư mục đang đứng, để worktree cũ không nhắc nhầm.
