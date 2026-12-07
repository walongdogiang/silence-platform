---
id: T-145
title: Lệnh shell của Codex treo trong Studio
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
depends: []
branch: fix/T-145-codex-shell-hang
pr: 212
created: 2026-12-07
updated: 2026-12-07
---

## Ý bạn

- 🤖 **Cảnh báo:** khi kiểm tay T-123, Codex chạy `Get-Content README.md`, lõi cho phép nhưng dòng tool đứng "Running" hơn 40 s, lượt không đi tiếp.
- 👤 **Yêu cầu:** làm trọn từ đầu tới merge, tự phản biện thiết kế tới khi tối ưu, không cần hỏi.
- Nguồn: chat điều phối (`local_268cfa70…`) · 2026-12-07

## Mục tiêu

Biết lệnh treo do Codex trên Windows hay do lõi; nếu do lõi thì sửa kèm test đỏ → xanh.

## Phạm vi

**Làm:** tìm nguyên nhân bằng dữ kiện thật (log Codex, audit lõi), tái hiện, sửa nếu lỗi ở lõi, test chạy thật giữ lại.
**Không làm:** sửa Codex; cơ chế cảnh báo "lệnh im lâu" trên UI (quyết định sản phẩm, xem Phát sinh).

## Đọc trước

- `packages/core/src/backends/codex/index.ts` → `onRequest` (`item/commandExecution/requestApproval`), `onNotify`.
- `packages/core/src/sessions/manager.ts` → `decide` / `decideInner`.
- Log Codex: `~/.codex/sessions/2026/12/07/rollout-…-01a24dac-….jsonl` (thread bị treo), `~/.codex/.sandbox/sandbox.2026-12-06.log` (tên file theo giờ UTC).

## Tái hiện

- **Lúc treo (2026-12-07 06:24, Studio, chat Claude đổi sang Codex · gpt-5.6-luna · Auto · `D:\vuhieu\5ilence-test`):** Codex chạy lệnh qua `exec` (ô JavaScript gọi `tools.exec_command`).
  - 06:24:22.433 Codex gọi `exec`; 06:24:22.829 lõi ghi audit `decision allow` (`READ_CMD`, safe) — lõi trả lời sau < 0,5 s.
  - 06:24:22.842 sandbox Codex ghi `START: powershell.exe -Command … Get-Content README.md`, **không bao giờ có `SUCCESS`**. Rollout Codex: "Script running … Wall time 31.0 seconds · Output: (trống)", model gọi `wait` hai lần (11 s, 5 s) rồi lượt bị huỷ khi đóng Studio.
  - Thống kê log sandbox: 12 lệnh từ 2026-12-06 tới nay, chỉ đúng lệnh này không kết thúc.
- **Không tái hiện được:** raw app-server (`workspace-write`, `read-only`, trả lời chậm 20 s), trong Electron utility process như Studio, qua cả lõi (thư mục tạm và đúng `5ilence-test`, đúng model, đúng prompt có `Start-Sleep`), và 15 lần `codex sandbox powershell … Get-Content README.md` trong `5ilence-test`: tất cả xong (sandbox chậm, 5–14 s mỗi lệnh, nhưng xong).

**Nguyên nhân:** tiến trình `powershell.exe` do sandbox Windows của Codex 0.173.0 (`windows.sandbox = "unelevated"`) chạy đã treo, không thoát. Lõi cho phép đúng và kịp; adapter, JSON-RPC (id 0 vẫn được trả lời), quyết định quyền đều đúng. Không phải lỗi lõi. Stop / đóng chat vẫn kết thúc lượt; sau lượt, Studio chuyển mọi bước sang thì quá khứ nên không có dòng "Running" mắc kẹt.

## Thiết kế

Phương án (tự phản biện, mỗi vòng hỏi: có cách rẻ hơn / đúng hơn không?):

- **a) Không sửa code; ghi nguyên nhân + cách phân biệt vào docs adapter; giữ test chạy thật qua cả lõi.** Rẻ, đúng với dữ kiện.
- b) Watchdog trong adapter: lệnh im lặng > N s thì báo UI "có thể treo, bấm Stop". Bỏ: lệnh build/test dài cũng im lâu nên N nào cũng báo nhầm; cần sự kiện protocol + chữ UI mới (quyết định sản phẩm); chỉ gặp 1/12 lệnh và Stop đã dùng được.
- c) Tự `turn/interrupt` khi im quá lâu. Bỏ: giết cả lệnh dài hợp lệ, model Codex vốn đã tự `wait`/huỷ theo `yield_time_ms`.
- d) Ép `-NoProfile` hay đổi sandbox Codex. Bỏ: lệnh treo không do profile (profile chỉ định nghĩa hàm `run`; 15 lần chạy có profile đều xong); tắt sandbox là hạ an toàn.

**Đã chốt:** a), vì nguyên nhân nằm ngoài lõi và mọi biện pháp phía lõi đều báo nhầm hoặc giảm an toàn hơn cái được. Tiêu chí "test đỏ trước, xanh sau" không áp dụng được (không có lỗi lõi để làm đỏ); thay bằng test chạy thật qua cả lõi làm lưới kiểm hồi quy.

**Đã thử, bỏ:** giả thuyết JSON-RPC bỏ request `id: 0` (đọc `jsonRpc.ts`: kiểm `!== undefined && !== null`, đúng); giả thuyết ACL sandbox lan chậm trên thư mục lớn (thư mục chỉ 99 file); giả thuyết môi trường Electron utility process (chạy thử trong Electron, xong).

## Kế hoạch

1. [x] Thu dữ kiện: rollout Codex, log sandbox, audit lõi của lần treo — kiểm: đọc log, ghi ở Tái hiện
2. [x] Tái hiện theo từng biến (sandbox, độ trễ duyệt, Electron, model, thư mục, prompt) — kiểm: script `repro.mjs` + live test, tất cả xong
3. [x] Giữ `shellHang.live.test.ts` (một lệnh qua cả lõi, lệnh xong, lượt `done`) — kiểm: `SILENCE_LIVE_CODEX=1 npx vitest run shellHang.live`
4. [x] Docs: mục Giới hạn + Kiểm của `docs/adapters/codex-app-server.md`, codemap — kiểm: `npm run check:docs`

## Tiêu chí xong

- [x] Nguyên nhân tìm ra và ghi lại, có dữ kiện — kiểm: Tái hiện ở trên (log sandbox START không có SUCCESS, audit `allow` 06:24:22.829)
- [x] Test chạy thật qua cả lõi xanh — kiểm: `SILENCE_LIVE_CODEX=1 npx vitest run shellHang.live` → 1 pass (11 s)
- [x] Typecheck lõi xanh — kiểm: `npm run typecheck --workspace @silence/core` → 0 lỗi
- [x] Test lõi xanh — kiểm: `npm test --workspace @silence/core` → 452 pass, 11 skip
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → 29 file OK
- [ ] (user) Gặp lại lệnh Codex đứng "Running" lâu trên Windows: xem `~/.codex/.sandbox/sandbox.<ngày>.log`; có `START` mà không có `SUCCESS` thì là lỗi sandbox Codex (báo lên Codex), không phải lõi

## Phát sinh

- Có thể thêm cảnh báo "lệnh im lặng lâu" trên UI (phương án b) nếu lỗi sandbox Codex còn gặp lại; cần quyết định sản phẩm về ngưỡng và chữ.
- Sandbox Windows của Codex chậm: 5–14 s mỗi lệnh `Get-Content` qua `codex sandbox` (ngoài lõi).

## Nhật ký

### 2026-12-07 07:45 · đóng · Opus
- Quyết định: không sửa code lõi; nguyên nhân là sandbox Windows của Codex (xem Tái hiện, Thiết kế)
- Phát hiện: tên file log sandbox theo ngày UTC (`sandbox.2026-12-06.log` chứa giờ 06:24 sáng 07/12 giờ VN)
