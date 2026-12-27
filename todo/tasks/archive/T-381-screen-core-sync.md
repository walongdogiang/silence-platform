---
id: T-381
title: Màn hình và lõi không lệch tin nhắn khi CLI treo hoặc mất điện
type: fix
status: done
branch: fix/T-381-screen-core-sync
phase: verify
area: [core, studio]
size: M
model: opus
depends: []
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Hỏi:** "xem các task trong todo có thể gộp lại với nhau được không, để làm tiện hơn, đỡ mất công chia việc"
- 🤖 **Đề xuất:** gộp T-381, T-382 vì cùng sửa một chỗ; phần nào bị kẹt thì tách ra, không để cả nhóm chờ.
- 👤 **Chọn:** "Gộp cả 9 nhóm" · 2026-12-28

## Mục tiêu

Màn hình lấy lại đúng tin từ lõi sau khi CLI treo, tải lại cửa sổ hoặc mất điện. Thiết kế một cách khôi phục chung cho cả hai phần.

## Phạm vi

### T-381

Lõi giới hạn thời gian chờ của `session.rewind` và `session.fork`: CLI treo thì màn khoá của Studio (`BusyVeil`) ở lại tới khi thoát app. Quá giờ thì báo lỗi và mở khoá, nhưng việc cắt đến muộn không được làm màn hình và lõi đếm tin lệch nhau; tải lại cửa sổ (Ctrl+R) lúc lõi đang cắt cũng lệch như vậy. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus

### T-382

Mất điện hoặc app bị giết thì màn hình có thể thiếu tin của hơn 16 giây cuối: Chromium hoãn ghi `localStorage` xuống đĩa (đo 2026-12-27), còn lõi giữ đủ trong `chat.jsonl`. Mở lại app thì lấy phần thiếu từ lõi, hoặc ghi xuống đĩa ngay. `cut-off.spec.ts` (test đầu) đỏ trên máy user vì lỗi này, xanh là đạt. Phát sinh T-372.3, user chọn 2026-12-28 · model: opus

**Không làm:** T-383 (tách nhánh chat cũ thì AI mất trí nhớ), nguyên nhân khác.

## Thiết kế (đã làm)

- **Lõi:** `chat.jsonl` cắt và ghi bản ghi `rewind` trong một lần ghi; AI treo hoặc hỏng thì bỏ phiên của nó (`ai_lost`), tin kế mở phiên mới kèm các lượt còn lại. Hạn 30 giây mỗi việc (`CUT_MS`), chat mới 100 giây (`OPEN_MS`). RPC mới `session.sync`.
- **Studio:** `renderer/coreSync.ts` (`syncLines`) đối chiếu với lõi khi lõi lên, khi tải lại trang, sau Rewind lỗi. Mốc `silence.chat.savedAt`, chat đã xoá `silence.chat.removed`. Báo `ai_lost` ở dòng trên ô nhập (`tellAiLost`), vì dòng `sys` bị giấu trong Tool details.
- Rewind một chat của lần chạy trước: mở lại trong lõi rồi mới cắt.

## Tiêu chí xong

- [x] CLI treo khi rewind/fork: báo lỗi, mở khoá màn hình — kiểm: `test:e2e core-sync` (ca "a CLI that hangs"), `vitest run src/sessions/coreSync.test.ts` → xanh, 11 pass
- [x] Tải lại trang lúc đang cắt, cắt đến muộn: màn hình và lõi cùng số tin — kiểm: `test:e2e core-sync` (ca "loaded again") → xanh
- [x] App bị giết: mở lại đủ tin; test đầu `cut-off.spec.ts` xanh — kiểm: `test:e2e core-sync cut-off` → xanh (test đầu `cut-off` xanh cả trước khi sửa ở máy này, ca "killed" mới là ca kiểm thật)
- [x] Có test từng ca; spec, codemap cập nhật — kiểm: test lõi liên quan 242 + 160 pass, Studio `related` 615 pass, `pnpm check:docs` xanh
- [ ] (CI) toàn bộ test lõi, Studio, e2e

## Phát sinh

- Tin gửi trước khi giao diện biết lõi đã lên thì bỏ qua AI, model và review đang chọn (`App.tsx` → `send`, các chỗ `coreOn ?`).
- Xoá chat xong mà app bị giết trước khi Chromium ghi đĩa: danh sách cũ vẫn còn tên chat đã xoá (lỗi có từ trước). `session.sync` chưa báo các mã trong `known` mà lõi đã xoá.

## Nhật ký

### 2026-12-28 · verify · Opus (bàn giao vì hết hạn mức)
- Thay đổi CHƯA commit, nằm ở worktree `.claude/worktrees/ecstatic-blackburn-83ab25`, nhánh `fix/T-381-screen-core-sync`.
- Đã xanh: `coreSync.test.ts` hai phía, rewind, undelivered, deadCli, compact, context, switchCli, reopen, chatLog, fakeClaude; tsc hai phía (trước lần sửa cuối); e2e treo, tải lại, giết app, cut-off (2), chat-list 8 ca đầu.
- Phát hiện: test đầu `cut-off.spec.ts` ở máy này xanh cả trước khi sửa (tuỳ lúc Chromium ghi đĩa); `core-sync.spec.ts` ca "killed" mới là ca kiểm thật.
- Phát hiện: gửi tin trước khi lõi lên thì Studio tạo phiên mới (`coreOn ? { reopen_session_id }`); vừa bỏ điều kiện đó, có ca e2e "before the core is up".
- Ca "before the core is up": đỏ trước, xanh sau khi sửa; bản build hiện tại đã có mọi thay đổi, tsc Studio xanh.
- Bước kế: 1) `git fetch`, merge `origin/main` (PR #615, có thể #616 sửa `manager.ts`); 2) build, chạy e2e `core-sync cut-off rewind chat-list core-exit core-late delete-running`, test lõi `splitOnWrite manager accounts phone quit`, `pnpm check:docs`; 3) một AI riêng soát diff một lần; 4) tick tiêu chí, đóng việc, commit, PR, Auto-fix, `pr-merge.mjs --wait`.

### 2026-12-28 · chuyển giao từ phiên 7d9495a7, xong · Opus
- AI riêng soát diff, đã sửa: `sameMessage` dựng RegExp từ cả tin nên tin dài (~60.000 ký tự) làm React gỡ cả cửa sổ; tin gửi trước khi lõi lên làm mất tin thiếu; Fork cả chat nối tiếp phiên AI còn phần đã cắt (`letGo`); tiến trình Codex treo không bị đóng (`StartOptions.signal`); tin kế chờ AI không hạn; xoá chat lúc đang cắt; Undo không bỏ dấu đã xoá.
- Phát hiện: `cut-off.spec.ts` đỏ một lần khi chạy hai file một lúc, vì Windows chưa nhả `lockfile` của app vừa bị giết; `startAgain` giờ chờ file đó mất.
