---
description: Test end-to-end Studio bằng Playwright — lệnh chạy, AI giả SILENCE_E2E_FAKE_AI, test Claude thật chạy tay, cách cô lập dữ liệu, cách thêm test.
type: reference
code:
  - apps/studio/e2e
  - apps/studio/playwright.config.ts
  - packages/core/src/testing/fakeClaude.ts
---
# Test end-to-end Studio (Playwright)

Playwright mở **bản build thật** của Studio (`apps/studio/out`), bấm và gõ như người dùng, rồi kiểm chữ trên giao diện. Thay cho việc kiểm tay bằng điều khiển máy (T-151).

## Lệnh

| Lệnh | Chạy gì | Tốn quota |
| --- | --- | --- |
| `pnpm studio:e2e` (gốc) = `pnpm --filter @silence/studio test:e2e` | Build lõi + Studio, chạy project `fake` (AI giả) | Không |
| `pnpm --filter @silence/studio test:e2e:live` | Build, chạy project `live` (Claude CLI thật, cần đã đăng nhập) | Có, ít |

Cả hai lệnh (và `pnpm studio`) chạy `ensure:electron` (script cài của Electron) trước: thiếu bản chạy Electron thì tải về, có rồi thì bỏ qua (~0,5 giây). Lý do: từ Electron 42, `pnpm install` không tự tải bản chạy nữa (T-199); thiếu bước này thì `electron.launch` báo "Electron failed to install correctly" (gặp lần đầu ở PR #290, khi cache pnpm của CI coi Electron đã cài).

- **Ở máy chỉ chạy spec liên quan** tới phần vừa sửa: `pnpm --filter @silence/studio test:e2e split.spec.ts` (được nhiều tên, không thêm `--`); cả bộ để CI chạy trên mỗi PR. Chạy cả bộ ở máy khi CI đỏ mà một spec riêng không cho thấy lý do.
- Chạy lại không build: `pnpm exec playwright test --project=fake` trong `apps/studio` (nhớ build lại khi đổi `packages/core`, xem **Chốt chặn quota**).
- Xem log main/lõi/renderer: đặt `E2E_DEBUG=1`.
- Hỏng thì có ảnh và trace ở `apps/studio/test-results/` (`pnpm exec playwright show-trace <trace.zip>`).
- CI: job `studio-e2e` trong `.github/workflows/ci.yml` chạy project `fake` trên Windows, chia bốn máy song song theo nhóm `E2E_GROUP` (`docs/ci.md`); hỏng thì tải artifact `playwright-report-<nhóm>`. Chạy lại đúng một nhóm: đặt `E2E_GROUP=phone` (hoặc `phone-more`, `studio`).
- Live chạy tay khi đổi adapter Claude hoặc luồng Dừng/duyệt; không chạy trên CI. Đổi trình duyệt của agent (T-152) thì chạy `e2e/live/browser.spec.ts` (cần Edge hoặc Chrome): Claude mở trang localhost thử, bấm nút theo `ref`, tab "Agent browser" hiện trang. Đổi công cụ lõi của agy (T-152.5) thì chạy `e2e/live/browser-agy.spec.ts` (cần agy đã đăng nhập): như trên nhưng chat dùng agy, đi qua cầu nối MCP + named pipe; test đọc sự kiện `ready` để chắc là agy. Đổi cách tách worktree giữa chat (T-228) thì chạy `e2e/live/split-real.spec.ts` (Claude Haiku thật, vài lượt ngắn): hai câu hỏi không tách; câu thứ ba bảo sửa `README.md` → khối worktree hiện ở cột chi tiết và file đổi nằm trong worktree; terminal mở sẵn từ trước (chưa gõ lệnh) theo sang worktree (`echo $PWD` in thư mục worktree, T-229). Chạy đúng một spec: `pnpm exec playwright test --project=live e2e/live/split-real.spec.ts` trong `apps/studio` (sau khi build); `pnpm test:e2e:live -- <file>` vẫn chạy cả bộ live. Đổi cách chat bị ngắt được làm tiếp (T-359) thì chạy `e2e/live/cut-off.spec.ts` (Claude Haiku thật, ~1,5 phút): giết Studio giữa một lệnh, mở lại, bấm Continue, Claude làm nốt. Đổi cách báo lỗi AI phụ (T-173) thì chạy `e2e/live/review-codex-login.spec.ts` (cần Codex CLI đã cài; chạy với `CODEX_HOME` rỗng nên không đụng đăng nhập thật): Claude sửa file, Codex làm reviewer, thẻ review phải ghi "this AI is not logged in".

**Việc vắng mặt (T-280.9).** Lõi AI giả từ chối `job.*` (không được đụng sandbox thật), nên `e2e/jobs.spec.ts` thay câu trả lời `job.*` ở main và tự gửi sự kiện; mỗi trạng thái chụp một ảnh vào `test-results/`, sửa trang thì xem lại ảnh. Đổi trang, phần main hay `packages/core/src/jobs/` thì chạy tay `pnpm exec playwright test --project=live e2e/live/job.spec.ts` (sau khi build): hai việc thật với Haiku, ~5 phút, cần sandbox đã cài và Claude đã đăng nhập trong đó. Với Codex (T-280.5): `SILENCE_LIVE_CLI=codex SILENCE_LIVE_JOB=small pnpm exec vitest run job.live` trong `packages/core`; với agy thì `SILENCE_LIVE_CLI=agy`, và `SILENCE_LIVE_AGY_AWAY=1 pnpm exec vitest run src/jobs/agy.live` hỏi lại các giới hạn của một bản agy mới. Đổi `proxy.ts` hay sandbox thì chạy `SILENCE_LIVE_JOB=wall pnpm exec vitest run job.live` (vài giây, không gọi AI): từ trong sandbox thật thử đăng gói và giả tên máy chủ. Giao việc từ trang điện thoại: `e2e/live/phone-job.spec.ts` (Haiku; `SILENCE_LIVE_CLI=codex` thì Codex), chưa thay được điện thoại thật. Sandbox là **một cho cả máy** và mỗi việc dọn sạch nó, nên bài này không chạy khi Studio thật còn việc đang chạy hoặc còn file kẹt.

## AI giả

`SILENCE_E2E_FAKE_AI=1` → `packages/core/src/host/utility.ts` thay Claude CLI bằng `testing/fakeClaude.ts` (`fakeClaudeQuery`, `fakeAiSessions`): không gọi model, không đọc/ghi phiên Claude thật. Kịch bản theo từ khoá trong tin nhắn:

| Tin chứa | AI giả làm |
| --- | --- |
| `slow` | Nói "Running a slow command.", chạy `echo slow` (tự cho phép), chờ tới khi bị Dừng |
| `race` | Như `slow`, nhưng sau Dừng xin thêm một lệnh (đường lỗi T-112). Lõi đúng kết thúc lượt; lõi sai làm AI giả nói "Fake reply: the command was blocked." |
| `ask` | Xin chạy `npm install left-pad` (hiện thẻ duyệt); Deny → "Fake reply: not installed.", Allow → "Fake reply: installed." |
| `cli-crash` | Xin chạy `npm install left-pad` như `ask`, rồi 3 giây sau "chết" (lỗi `Claude Code process exited with code 1`) mà không chờ câu trả lời: thẻ duyệt hết hạn (T-107). Đồng hồ 3 giây chỉ chạy sau khi lệnh hỏi đầu không bị dừng mềm trong tối đa 4 giây (`SPLIT_ANSWER_MS`); chờ ngắn hơn thì máy bận làm thẻ chưa kịp hiện đã chết, test hỏng chập chờn (T-230) |
| `later` | Nói "Waiting a moment.", nghỉ 3 giây rồi "Fake reply after a pause.": chat xong trong lúc user mở chat khác (T-231, T-247, `e2e/history-running.spec.ts`: sau khi lượt xong, thanh lịch sử không còn chấm sao hay tooltip "Running", kể cả tip đang hiện lúc lượt xong) |
| `question` | Hỏi bằng `AskUserQuestion` "Which color?" với Red / "Blue (Recommended)" (T-171); trả lời → "Fake reply: you picked &lt;nhãn&gt;.", Bỏ qua → "Fake reply: skipped." |
| `locked-file` | Ghi `.claude/settings.local.json` (lõi chặn cứng, T-218) → "Fake reply: I may not edit that file."; Studio hiện dòng báo chặn file |
| `edit-files` | Sửa `README.md` (có sẵn) rồi tạo `new-note.md` (T-219; chế độ Manual thì hiện thẻ cho từng file) → "Fake reply: README.md edited, new-note.md not created." (kết quả từng lệnh); không ghi file thật |
| `make-files` | Ghi thật một file kế hoạch bằng công cụ, rồi một trang HTML, một bảng, một ảnh và 12 file mã như do lệnh tạo; từ đó báo bốn máy chủ MCP → "Fake reply: files made." (T-351.2, `e2e/chat-overview.spec.ts`) |
| `dev-server` | Khởi động ba lệnh nền rồi nói "Fake reply: three commands started.": một chạy tới khi bị dừng, một xong và một hỏng 1 giây sau (T-351.3, `e2e/chat-overview.spec.ts`) |
| `edit-blind` | Sửa `app/[id]/page.tsx` bằng đoạn chữ không có trong file, nên thẻ không có `preview`, như thẻ của Codex và agy (T-276; cần chế độ Manual) → "Fake reply: page not edited." hoặc "page edited."; không ghi file thật |
| `chat-file` | Đọc rồi ghi `chat.jsonl` của chính chat, rồi đọc thư mục chat khác (T-226): đọc của chính chat không thẻ, ghi bị chặn không thẻ, chỉ thẻ đọc chat khác hiện → Deny → "Fake reply: own chat read, writing it refused, another chat refused." (chỉ chạy được trong e2e: lấy thư mục chat từ `SILENCE_CORE_DATA`) |
| `ask-soon` | Như `ask`, nhưng chờ 4 giây rồi mới hỏi (T-379.5, `e2e/shared-mcp.spec.ts`) |
| `shared-tool` | Gọi công cụ `echo` của máy chủ MCP dùng chung đầu tiên nó được đưa → "Fake reply: the server said …." (hoặc "the call was refused.", "no shared server.") (T-379.5, `e2e/shared-mcp.spec.ts`) |
| `signed-out` | Báo chưa đăng nhập, lặp lại mãi trong tiến trình đã báo; tiến trình mới thì "Fake reply: signed in now." (T-253, `e2e/error-cards.spec.ts`) |
| `rate-limited`, `overloaded`, `no-network` | Lượt kết thúc bằng lỗi đó, đúng hình Claude thật gửi; `overloaded` sau 2 giây (T-253, T-305, `e2e/error-cards.spec.ts`) |
| `bad-request` | API từ chối (400), lượt kết thúc bằng lỗi (T-307, `e2e/error-cards.spec.ts`) |
| `retry-net`, `retry-busy` | Claude tự thử lại 3 lần trong 2 giây vì mất mạng / quá tải (T-306, `e2e/error-cards.spec.ts`); `retry-net` rồi chờ tới khi bấm Stop, `retry-busy` 3 giây sau thì "Fake reply: back again." |
| `start-hangs`, `start-lags` | Trả lời như tin khác; tiến trình AI kế tiếp (Rewind, Fork mở một cái) không bao giờ lên, hoặc 3 giây sau mới lên (T-381, `e2e/core-sync.spec.ts`; `SILENCE_E2E_CUT_MS` = lõi chờ bao lâu) |
| tin của nút **Ask the AI to fix it** | Gộp thật nhánh base vào worktree, giữ cả hai bên của `README.md`, commit → "Fake reply: conflict resolved." (T-372.6, `e2e/worktree-merge.spec.ts`) |
| khác | "Fake reply: &lt;tin nhắn&gt;" |

Test của kịch bản (qua `SessionManager` và adapter Claude thật): `packages/core/src/testing/fakeClaude.test.ts`. `race` chỉ kiểm ở đây, không cần giao diện.

`ask` dựa vào luật mặc định hỏi trước `npm install` ở chế độ Auto; đổi luật đó thì đổi lệnh trong kịch bản (test lõi đỏ trước).

**Tách worktree khi AI bắt đầu sửa (T-228).** Workspace của e2e là repo git có commit, nên chat Auto bị dừng mềm ở lệnh đầu tiên sẽ đổi checkout (`ask`, `cli-crash`: `npm install`). AI giả nói "Moving to its own worktree first." rồi kết thúc lượt; tin "làm tiếp" của lõi (`<silence-continue>`) làm nó chạy lại đúng kịch bản trong worktree, nên thẻ duyệt hiện ở đó như cũ. Lượt đó có thêm một bước lệnh bị dừng (`layout-squeeze`: "Ran 2 commands"). `slow` (`echo`, chỉ đọc) và `locked-file` (chặn cứng) không tách.

## Cô lập và dọn dẹp

`e2e/fixtures.ts` (`launchStudio`, fixture `studio`) cho mỗi test:

- thư mục tạm `silence-e2e-*`: `SILENCE_CORE_DATA`, `SILENCE_HOME`, `SILENCE_WORKTREES`, hồ sơ Electron (`--user-data-dir`; `launchStudio({ profile: false })` bỏ cờ này để Studio tự đặt hồ sơ trong thư mục dữ liệu, T-212);
- một repo git tạm làm workspace; hộp chọn thư mục được thay để trả repo đó;
- đóng Studio và xoá thư mục tạm sau test, kể cả khi mở Studio lỗi giữa chừng;
- xoá thư mục phiên Claude thật của repo tạm (`~/.claude/projects/…silence-e2e-<mã>-repo`, theo `CLAUDE_CONFIG_DIR` nếu có): chỉ khớp mã ngẫu nhiên của đúng lần chạy.

Test Claude thật chọn Haiku và đọc sự kiện `ready` (qua `window.silence.onEvent`) để bắt buộc model thật là Haiku.

`SILENCE_E2E_AGY=<file>` (chỉ cho test): thêm một Antigravity giả, đòi xác minh tài khoản tới khi file đó có (T-417, `e2e/verify-account.spec.ts`). `agy login` cũng là giả, bị đòi như vậy; file chứa một email thì đó là tài khoản user chọn trong trình duyệt (T-421, `e2e/verify-sign-in.spec.ts`).

`SILENCE_E2E_LOOKS=codex` (chỉ cho test): lõi AI giả hỏi AI đó đã đăng nhập chưa (T-437.2, `e2e/accounts.spec.ts`, với `CODEX_HOME` tạm). Không đặt thì không hỏi AI nào, để test không đọc đăng nhập thật.

`SILENCE_E2E_CORE_DELAY_MS=<ms>` (chỉ cho test): main đợi chừng đó rồi mới khởi động lõi, như máy chậm. `e2e/core-late.spec.ts` dùng nó để giữ lỗi T-153 (menu model trống khi lõi lên sau giao diện) không quay lại; `launchStudio({ env })` nhận thêm biến môi trường. Biến này chỉ làm chậm lần khởi động đầu, không làm chậm lần tự khởi động lại.

Giết lõi giữa chừng (T-155, `e2e/core-exit.spec.ts`): `app.evaluate` tìm tiến trình `Utility` tên `5ilence core` trong `app.getAppMetrics()` rồi `process.kill(pid)`; không cần biến môi trường riêng.

Thoát Studio (T-279, `e2e/quit.spec.ts`): thoát khi lượt đang chạy rồi mở lại; và làm main đứng hẳn sau sự kiện `quit` (`Atomics.wait`) để kiểm tiến trình canh kết thúc Studio đúng hạn mà không mất `localStorage`. Thoát ngay khi câu trả lời vừa hiện (T-335): log có `[core] stopped` và dòng nói lõi đã chờ gì.

Tài khoản CLI (T-227.2, `e2e/accounts.spec.ts`, chỉ Windows): đặt `CODEX_HOME` vào thư mục tạm và một `codex.cmd` giả đứng đầu `PATH`, nên không đọc đăng nhập Codex thật. Danh tính trong test là bịa.

## Chốt chặn quota

Lõi in `[core] ready {"host": …}`; với AI giả host là `electron-utility+fake-ai`. Test AI giả **dừng ngay** nếu host không phải bản giả (vd `packages/core/dist` cũ chưa có AI giả) để không gọi nhầm Claude thật.

## Thêm test

- Test AI giả: file `apps/studio/e2e/<tên>.spec.ts`, dùng `test`/`expect` từ `./fixtures`, `studio.send(text)` để gửi.
- Cần kịch bản AI mới: thêm từ khoá trong `fakeClaude.ts` + case trong `fakeClaude.test.ts`.
- Test Claude thật: `apps/studio/e2e/live/<tên>.spec.ts`, `launchStudio({ fakeAi: false })` và `dispose()` trong `afterEach` (xoá cả phiên Claude của lần chạy).
- Hạn chờ `expect` mặc định là 20 s (`playwright.config.ts`): mỗi lượt lõi chụp điểm hoàn tác bằng git trước khi tin tới AI, trên Windows mất vài giây (T-159). Chỗ phải nhanh (vd nút Dừng tắt) thì ghi hạn riêng ngắn hơn.
- Tìm phần tử theo vai trò/nhãn (`getByRole`, chữ trong `renderer/i18n.ts`), không theo class CSS khi có nhãn.
