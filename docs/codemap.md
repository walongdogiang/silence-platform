---
description: Bản đồ code — câu hỏi “X nằm ở đâu?” → file và tên hàm trong lõi TS, Protocol và Studio.
type: reference
code:
  - packages/core/src
  - packages/protocol/src
  - apps/studio/src
---
# Bản đồ code

TL;DR: câu hỏi "X nằm ở đâu?" → file và hàm. Hàm ghi theo tên để grep, không ghi số dòng. Chỉ trỏ path, không chép code. Đổi tên hoặc chuyển file thì cập nhật bảng này.

Cách dùng: grep từ khoá (`rg -n "<từ khoá>" docs/codemap.md`), mỗi hàng một câu hỏi; không đọc cả file.

Kiến trúc hiện hành: [ADR 0004](adr/0004-backend-adapters.md) (lõi TS), [ADR 0007](adr/0007-multi-ai-orchestration.md) (đa AI). Bảng dưới là vị trí **hiện tại**.

## Luồng một lượt chat

1. Renderer `window.silence.rpc` (`apps/studio/src/preload/index.ts`)
2. → main `apps/studio/src/main/index.ts::routedRpc` → `main/coreRoute.ts::routeRpc`
3. → MessagePort → lõi trong `utilityProcess` (`packages/core/src/host/utility.ts`, method ở `core.ts::createCoreWithSessions`)
4. → `sessions/manager.ts::prompt` → adapter (`backends/claude/index.ts`, `backends/codex/index.ts`, `backends/agy/index.ts`)
5. → mỗi tool call qua `SessionManager.decide` (Risk Engine → chế độ quyền → hỏi user)
6. → sự kiện `session.event` về UI.

Engine Rust (`crates/`) đã xoá ở T-035; tra code cũ bằng git (`git log -- crates/`).

## Lõi TS (`packages/core`, ADR 0004)

Mọi chat của Studio chạy trên lõi (T-034); Engine Rust đã xoá (T-035). Không import Electron.

| Câu hỏi | Ở đâu |
| --- | --- |
| JSON-RPC server/client, lỗi, notification | `packages/core/src/api/jsonrpc.ts` (`RpcServer`, `RpcClient`, `RpcFailure`) |
| Kênh truyền (MessagePort, cặp trong bộ nhớ cho test) | `packages/core/src/api/transport.ts` (`portTransport`, `memoryPair`) |
| Client từ xa qua WebSocket (loopback + token, method cho phép, `remote.status` / `remote.set`) | `packages/core/src/api/remote.ts` (`RemoteServer`, `REMOTE_ALLOW`, `wsTransport`); đăng ký + chặn `session.create`/`prompt` từ xa ở `core.ts` |
| Từ xa: lượt từ xa không Bypass; lịch sử cho điện thoại; một lượt một lúc | `manager.ts` → `modeOf`; `SessionManager.history` (`session.history`); `starting` trong `prompt` |
| Từ xa: sự kiện `question_resolved`, `permission_expired`, `user_prompt` | `question_resolved` (`answer`, `denyPending`), `permission_expired` (`denyPending`, hết đếm ngược trong `askUser`, T-193; trả lời thẻ `permission`, T-213) và `user_prompt` (`prompt`), Studio vẽ ở bộ xử lý sự kiện `App.tsx` |
| Từ xa: ping/ngắt client chết | `RemoteServer.startHeartbeat` (T-015) |
| App điện thoại (PWA): ghép mã, danh sách chat, khung chat | `apps/studio/src/remote/` (`App.tsx`, `client.ts` RPC qua WebSocket + nối lại, `chatState.ts` lịch sử + sự kiện, `pairing.ts`), build `apps/studio/vite.remote.config.ts` → `out/remote`; spec `docs/frontend/phone.md` (T-015.2, T-015.3) |
| App điện thoại: lõi phát file web | `RemoteServer.serveWeb` / `listWebFiles` / `webCsp` (`api/remote.ts`), thư mục từ env `SILENCE_REMOTE_WEB` (`host/utility.ts`, Studio `main/core.ts` → `remoteWebDir`) |
| App điện thoại: lựa chọn AI/model/effort/review cho lượt điện thoại | `SessionManager.turnDefaults` (`session.turn_defaults`, Studio gửi trong effect cạnh `core.set_limit` ở `App.tsx`) |
| Settings → Phone | `renderer/components/settings/PhoneSection.tsx` (QR: `PairingQr.tsx`, T-189) (`remote.status` / `remote.set` qua `main/coreRoute.ts` `PASS`) |
| Đăng ký method của lõi | `packages/core/src/core.ts::createCore` |
| Entry khi chạy trong `utilityProcess` | `packages/core/src/host/utility.ts` |
| Studio nạp lõi từ đâu (ưu tiên `packages/core/dist` của chính checkout, kể cả worktree; không có thì theo `node_modules`) | `apps/studio/src/main/core.ts` (`coreDir`, `coreEntry`, `coreModuleUrl`, `startCore`) |
| `pnpm studio` / `studio:watch` bỏ qua build lõi và app điện thoại khi không đổi (dấu `.build-stamp.json` trong `packages/core/dist`, `apps/studio/out/remote`) | `apps/studio/scripts/build-if-changed.mjs` (`targets`, `ensureBuilt`, `isFresh`), danh sách file app điện thoại: plugin `inputsManifest` trong `apps/studio/vite.remote.config.ts`; test `scripts/build-if-changed.test.mjs` |
| Interface `Backend`, `ToolCall`, `Decision`, sự kiện | `packages/core/src/backends/types.ts` (spec `docs/adapters/protocol.md`) |
| Risk Engine (phân tầng rủi ro lệnh/tool) | `packages/core/src/risk/classify.ts` (`classify`, `classifyCommand`, `Verdict`, `shellPattern`); parser `risk/command.ts`; policy `packages/core/policy/default_policy.yaml` + `corpus.yaml`; spec `docs/security/` |
| Chat của lõi (`chat.jsonl`), event log từng session, audit, ẩn secret | `packages/core/src/store/chatLog.ts` (`ChatLog`, `<dataDir>/chats/<id>/chat.jsonl`, ghi ở `SessionManager.toChat`/`chat`; tên, lưu trữ, nhập chat cũ: `SessionManager.chatRecord`/`ensureChatStart`, đọc ở `list`/`title`), `store/eventLog.ts` (`EventLog`, `<dataDir>/sessions/<id>/events.jsonl`), `store/audit.ts` (`AuditLog`), `store/redact.ts`; ghi tuần tự theo file `store/jsonl.ts` |
| Snapshot git theo lượt (đầu `<turn>`, cuối `<turn>-end`, trước rewind `rewind-<n>`) | `packages/core/src/git/snapshot.ts` (`takeSnapshot`, `diffFiles`, `blobsAt`, `restorePaths`, `deleteSnapshots` khi xoá chat, `refs/silence/snap/<session>/<name>`); cuối lượt ghi `turn_files`: `sessions/manager.ts::closeTurn` → `sessions/turnFiles.ts` |
| Snapshot: chụp đầu lượt song song với gửi tin, `decide` chờ, báo hỏng, đo ms (T-163) | `sessions/manager.ts::startSnapshot` / `snapshotDone`; Studio `App.tsx` (`snapshot_failed`) |
| Snapshot: gửi liền không chờ lượt trước đóng (T-178) | `manager.ts::startTurn` (`quick`, `inSync`, `gateChat`), index tạm chép từ index repo: `snapshot.ts::seedIndex` |
| Adapter Claude (Agent SDK): hook PreToolUse → `decide`, env cho phép, ánh xạ tool, sự kiện | `packages/core/src/backends/claude/index.ts` (`ClaudeBackend`), `toolMap.ts` (`toToolCall`, `CLAUDE_TOOLS`), `env.ts` (`claudeEnv`); test bằng `query` giả `claude.test.ts` |
| Chế độ quyền của lõi (Auto/Manual/Accept edits/Bypass), work mode Ask chỉ đọc, mức vàng/đỏ/chặn cứng, luật allow/ask/deny | `packages/core/src/permissions/modes.ts` (`modeAction`, `levelOf`, `askModeAllows`), `permissions/rules.ts` (`ruleMatches`, `loadRules`, `addRule`); áp ở `sessions/manager.ts::decideInner`; spec `docs/security/permissions.md` |
| Thẻ duyệt hết hạn khi CLI chết / khởi động lại / lượt kết thúc (T-107): thành từ chối, không hiện thẻ cho lượt đã xong, trả lời muộn bị từ chối | lõi `sessions/manager.ts` (`cardGen`, `denyPending`, `askUser` → `"expired"`, `EXPIRED_REASON`), `backends/shared/jsonRpc.ts::answer` (không ghi sau khi tiến trình thoát), `backends/claude/index.ts::run` (`turnOpen`) |
| Thẻ duyệt hết hạn: Studio và test | Studio `renderer/permissionUi.ts` (`answerExpired`, `expiredPermText`, `withExpiredNotes`), `App.tsx` (case `done`, `answerCorePerm`), `components/ErrorCard.tsx` (`note`); test `sessions/staleApproval.test.ts`, e2e `apps/studio/e2e/approval-expired.spec.ts` |
| Adapter Codex (`codex app-server`): request duyệt → `decide`, sandbox theo chế độ (`sandboxOf`), nộp plan (`SUBMIT_PLAN_TOOL`, `PLAN_TURN_NOTE`), sự kiện, quota | `packages/core/src/backends/codex/index.ts` (`CodexBackend`), `toolMap.ts` (`commandCall`, `fileChangeCalls`, `planCall`); chạy thật `codex.live.test.ts`, qua cả lõi `shellHang.live.test.ts` (T-145) |
| JSON-RPC qua stdio dùng chung cho Codex và agy; CLI giả cho test | `packages/core/src/backends/shared/jsonRpc.ts` (`RpcPeer`), `shared/fakeServer.testkit.ts` (`FakeServer`) |
| Bóc vỏ lệnh shell (`powershell -Command '…'`, `bash -lc '…'`, `cmd /c …`) trước khi chấm rủi ro / khớp luật | `packages/core/src/risk/unwrap.ts` (`unwrapShell`), gọi trong `risk/classify.ts` (`classify`, `shellPattern`), `permissions/rules.ts` (`shellSegments`, `ruleMatches`); test `risk/unwrap.test.ts` |
| Plan/Ask do lõi cưỡng chế; backend chỉ thu hẹp chế độ; plan từ câu trả lời cuối; Claude ghi file plan, nộp plan rỗng (T-115) | `packages/core/src/sessions/manager.ts` (`decideInner` bước 2, `claudePlanFile`, `submittedPlan`, `toClient` case `mode` / `turn.end`), `permissions/modes.ts` (`askModeAllows`, `PLAN_MODE_REASON`) |
| Adapter agy (`agy acp`): ghi và kiểm `strict`, `session/request_permission` → `decide`, gửi lý do từ chối, sự kiện | `packages/core/src/backends/agy/index.ts` (`AgyBackend`, `checkStrict`, `ensureStrictSettings`), `acp.ts` (phần ACP chung: `initializeParams`, `selectOption`, `stopOf`), `toolMap.ts` (`neutral`, `shown`, `permissionCall`, `breaksStrict`); test bằng agy giả `agy.test.ts`, mẫu payload thật `fixtures.testkit.ts`, chạy thật `agy.live.test.ts` |
| Công cụ của lõi cho agy (cầu nối MCP stdio + named pipe, vé duyệt, `core_wait`; T-152.5) | `packages/core/bridge/agy-mcp-bridge.mjs`; `backends/agy/coreToolPipe.ts` (`CoreToolPipe`: `ticket`, `call`, `clear`), `agy/index.ts` (`coreServers`, `coreToolPermission`, `coreServerName`), `agy/toolMap.ts` (`coreToolOf`); JSON Schema chung với Codex `backends/shared/coreToolSchema.ts`; test `coreToolPipe.test.ts`, `agy.test.ts`, `agy.live.test.ts` |
| Đổi AI giữa chat (Claude/Codex/agy theo lượt), chuyển giao ngữ cảnh (delta) | lõi `packages/core/src/sessions/manager.ts` (`prompt` nhận `cli`, `startTurn`, `switchCli`), `sessions/delta.ts` (`buildDelta`), `store/chatLog.ts` (`user.cli`, `ChatState.cli`); Studio chọn AI trong menu model `components/Composer.tsx` (`CLIS`, `model-cli`), `App.tsx` (`activeCli`, `setThreadCli`) |
| Trình duyệt của agent (`browser_open` / `browser_open_app` / `browser_snapshot` / `browser_screenshot` / `browser_act` / `browser_close`, T-152): công cụ của lõi, tường loopback, giới hạn, sự kiện `browser` | `packages/core/src/browser/tools.ts` (`BrowserService`, `openApp`, `screenshot`), `browser/playwright.ts` (`playwrightEngine`: Edge/Chrome, chặn điều hướng, redirect, cổng gỡ lỗi, taint, `image`; `openApp`: Electron); nối dây `sessions/manager.ts::browserTools` |
| Trình duyệt: app Electron của project, interface engine | `browser/electron.ts` (`findElectron`, `appEnv`, `cleanOrphanApps`), `browser/engine.ts` (interface) |
| Trình duyệt: ảnh chụp cho model (T-152.4) | `CoreToolResult.images` (`backends/types.ts`) → `claude/coreTools.ts::mcpResult`, `codex/index.ts::runCoreTool`, `agy/coreToolPipe.ts` + `bridge/agy-mcp-bridge.mjs` |
| Trình duyệt: luật rủi ro, tab Browser của Studio | luật `risk/classify.ts` (`case "browser_open"`, `case "browser_open_app"`, `appKey`); tab Browser `apps/studio/src/renderer/browserView.ts`, `components/SidePanel.tsx::BrowserPane` |
| Giao việc cho AI khác (`delegate`, ADR 0007): công cụ của lõi, phiên con chỉ đọc, giới hạn 2 lần/lượt, `dispatch` trong log | `packages/core/src/delegate/delegate.ts` (`parseDelegateArgs`, `childPrompt`, `workspaceDiff`, `wrapResult`), `sessions/manager.ts::runDelegate` / `runChild`; chiếu sang Claude: `backends/claude/coreTools.ts` (`coreToolServer`); bước trong chat `apps/studio/src/renderer/chatMeta.ts::narrateToolLive` |
| Kiểm chứng sau mỗi lượt (`verify.yaml`, file đổi, vòng sửa tối đa 2, duyệt lệnh của repo) | `packages/core/src/verify/verify.ts` (`loadVerify`, `planChecks`, `runCheck`, `splitSequence`, `VerifyApprovals`), `git/snapshot.ts::changedSince`, `sessions/manager.ts::afterTurn` / `gateVerify`; thẻ `apps/studio/src/renderer/components/VerifyCard.tsx` |
| Review tự động sau kiểm chứng (T-103.8, T-133): khi nào review, chạy song song, gộp góp ý, phát hiện kèm test, người viết xử lý, đúng/sai | `packages/core/src/review/auto.ts` (`shouldReview`, `parseReviewers`, `mergeFindings`, `reviewPrompt`, `parseFindings`, `writerPrompt`, `parseDecisions`, `testTampered`), `git/snapshot.ts::turnDiff` |
| Review tự động: bỏ qua AI hết quota, số liệu | `sessions/manager.ts::reviewTurn` / `closeReview` / `noteQuota` / `reviewFeedback` / `reviewStats` |
| Review tự động: AI review của từng chat (0–3, model bắt buộc), Studio | Studio: danh sách `renderer/reviewers.ts`, chọn `components/ReviewersEditor.tsx` (menu model của `Composer.tsx` → Review, Settings `components/settings/ChatSection.tsx`), đổi id model Claude `main/coreRoute.ts::coreReviewers`, thẻ `components/ReviewCard.tsx` + `reviewView.ts` |
| Ghi bài học: đề xuất sửa `~/.silence` từ một lần gọi Claude, duyệt diff, commit + push | `packages/core/src/lessons/lessons.ts` (`lessonTargets`, `parseProposal`, `applyLesson`), `backends/claude/oneShot.ts` (`claudeOneShot`), `sessions/manager.ts::lessonPropose` / `lessonApply`; hộp thoại `apps/studio/src/renderer/components/LessonDialog.tsx` |
| Số liệu (5ilence vs Claude trần), session Claude desktop/terminal | `packages/core/src/metrics/metrics.ts` (`coreSessionMetrics`, `externalSessionMetrics`, `summarize`, `transcriptLines`), `sessions/manager.ts::metricsSummary` / `externalSessions` / `externalMessages`; trang `apps/studio/src/renderer/components/MetricsPage.tsx`, xem chỉ đọc `ExternalSessionView.tsx`, nhóm trong `ChatHistoryPanel.tsx` |
| Cây file, đọc file, ảnh workspace, terminal của chat lõi, thư mục dữ liệu (2.1b) | `packages/core/src/fs/workspaceFs.ts` (`resolveInside`, `tree`, `read`, `readImage`), `terminal/terminals.ts` (`Terminals`: `start` với `ifMissing`, `resize`; `nodePtySpawn`); đăng ký RPC ở `core.ts`; định tuyến `apps/studio/src/main/coreRoute.ts` (`FS_ON_CORE`, `FORWARD`) |
| Terminal theo chat, cột pane nhớ theo chat (T-099) | `apps/studio/src/renderer/terminalBuffers.ts` (`TerminalBuffers`), `paneByChat.ts` (`paneFor`, `setPaneFor`); nối trong `App.tsx` (event `terminal`, effect theo `sessionId`, `updatePane`) |
| Chat song song: worktree (tự tách, gộp, bỏ), giới hạn lượt cùng lúc + hàng đợi | `packages/core/src/worktrees/worktrees.ts` (`createWorktree` + `copyIncluded` chép file theo `.worktreeinclude` (T-228.1), `worktreeChanges`, `mergeWorktree`, `discardWorktree`, `restoreWorktree`); `sessions/manager.ts::create` (chọn tách; chế độ của chat `worktreeMode` ghi ở `session.start.worktree`, T-228.2) / `localDir` (luật cục bộ + duyệt verify theo checkout chính) / `store/eventLog.ts::currentCwd` (thư mục hiện tại = `session.move` mới nhất) / `prompt` + `pump` (hàng đợi) / `worktreeStatus` / `worktreeMerge` / `worktreeDiscard` / `setLimit` |
| Worktree: tách giữa lượt khi AI bắt đầu sửa (Auto, T-228): dừng mềm, tách, mở lại CLI, làm tiếp; chặn ghi ngược về checkout chính | `sessions/manager.ts` (`splitWanted`, `touchesMain`, `splitAndContinue`, `adoptRepoConfig`, `codeFrom`); `sessions/split.ts` (`splitTrigger`, `splitContinueText`); `permissions/modes.ts` (`SPLIT_STOP_REASON`, `movedReason`); `worktrees.ts` (`canSplitAt`, `dirtyFiles`); Studio `App.tsx` (sự kiện `worktree_split`) |
| Worktree: chat mở lại / fork trong worktree thì dựng lại (T-166) | `sessions/manager.ts::create` qua `restoreWorktree` + `worktreeRecord` |
| Worktree: commit message của lần gộp do Claude viết từ diff (Conventional Commits; quá 20 giây, lỗi hoặc sai dạng thì về `5ilence: <tên chat>`) | `worktrees/commitMessage.ts` (`generateCommitMessage`, `parseCommitMessage`, T-174) |
| Worktree: xoá chat thì dọn worktree khi không còn việc dở | `manager.ts::tidyWorktree` → `worktrees.ts::findWorktree`, `removeIfDone`, Studio báo worktree bị giữ bằng `components/KeptWorktreeToast.tsx` (T-146) |
| Worktree: renderer theo dõi lượt theo session, UI | `App.tsx`: `runs`, `perms`, `tracksRef`; UI `components/Worktree.tsx` |
| Session của lõi: quyết định tool call (Risk Engine → Cân bằng → hỏi user), `session.*` RPC, `session.event`, diff trước khi ghi, taint theo chat (T-162: record `taint` trong `chat.jsonl`), log/audit/snapshot | `packages/core/src/sessions/manager.ts` (`SessionManager.decide`, `toClient`, `taint`), đăng ký method ở `core.ts::createCoreWithSessions`; test `sessions/manager.test.ts` |
| Hồ sơ cá nhân + skill `~/.silence` nối vào `~/.claude` trước mỗi session và sau bài học (`CLAUDE.md` import + junction skill + junction thư mục `output-styles` (T-093), chặn secret, cảnh báo quá 60 dòng, `profile.status`) | `sessions/personal.ts` (`linkPersonalToCli`, `loadPersonal`, `projectName`, `looksLikeSecret`, `silenceHome`); `SessionManager.cliDir` chỉ đụng `~/.claude` thật khi home là `~/.silence` thật; test `sessions/personal.test.ts` |
| Thư mục dữ liệu lõi | `sessions/personal.ts` (`coreDataDir`) |
| Tiêu đề chat (tên Claude tự đặt, đổi tên đồng bộ Claude) | `packages/core/src/sessions/manager.ts` (`title`, `rename`, `backendTitle`), định tuyến `apps/studio/src/main/coreRoute.ts` |
| Xoá / dọn / lưu trữ chat (cả phiên Claude) | lõi: `packages/core/src/sessions/manager.ts` (`delete`, `deleteOne` (xoá cả snapshot + worktree của chat), `prune`, `archive`), `store/eventLog.ts` (`remove`); main: `apps/studio/src/main/index.ts` (`routedRpc`), `coreRoute.ts`; renderer: `App.tsx` (`archiveThread`, `deleteThread` + `commitDelete` khi hết 8 giây hoàn tác, `clearHistory`, dọn lúc mở) |
| Cắt lịch sử (`session.rewind`), nhân bản session (`session.fork`) | lõi: `packages/core/src/sessions/manager.ts` → `rewind`, `fork`, `sessions/rewind.ts` → `cutPoint` (Claude), `backends/codex/index.ts` → `revertTo`; cắt/chép `chat.jsonl`: `store/chatLog.ts` → `truncate`, `copyConversation` |
| Rewind: trả code (`session.rewind_preview`, `rewind_undo`, `rewind_state` — T-121) | `sessions/rewindCode.ts`, `manager.ts` → `liveOrClosed` |
| Rewind: UI | `renderer/messageMenu.ts`, `components/MessageMenu.tsx`, `App.tsx` → `rewindTo`, `restoreCodeTo`, `undoRewind`, nút Undo khi mở lại chat: `rewindPlan.ts` → `mergeRewindState`; hộp: `components/RewindDialog.tsx`, `renderer/rewindPlan.ts` |
| Tóm tắt từ đây / tới đây (`session.summarize`, T-103.13) | lõi: `sessions/manager.ts` → `summarizeTurns`, `runSide`; bản ghi `summary`: `store/chatLog.ts`; ghép vào delta / đầu vào người tóm tắt: `sessions/delta.ts` → `activeSummaries`, `buildDelta`, `summaryInput`; prompt: `delegate/delegate.ts` → `SUMMARY_SYSTEM`, `summaryPrompt`; UI: `App.tsx` → `summarizeAt`, `messageMenu.ts` → `summarizedCount`, `summarizeLines`, `components/SummarizeDialog.tsx`, dòng `summary` trong `ChatPane.tsx` |
| Effort (mức suy nghĩ) | UI `renderer/effort.ts` + submenu trong `Composer.tsx` |
| AI · model · effort theo từng chat, mặc định cho chat mới (T-132) | Studio `renderer/chatPick.ts` (`threadPick`, `withCli`, `promptPick`), `App.tsx` (`pick`, `setPick`, `draftPick`, `modelsByCli`), `prefs.ts` (`newChatPick`), Settings `components/settings/ChatSection.tsx` (`NewChatPick`), main `coreRoute.ts` (`session.prompt` `model`); lõi `sessions/manager.ts` (`turnPick`, `applyPick`, `switchCli`, `Session.pick`), adapter `setModel` của Claude/Codex/agy |
| Thông báo desktop khi chờ duyệt | `apps/studio/src/main/notify.ts`, handler `silence-notify-permission` trong `main/index.ts` |
| Đóng cửa sổ → ẩn xuống khay, menu khay, hỏi trước khi thoát (T-007) | `apps/studio/src/main/tray.ts` (`closeAction`, `quitPrompt`, `crashReload`), `main/index.ts` (`createTray`, `quitAsked`, `showWindow`, sự kiện `close`, IPC `silence-tray-prefs`); lõi `sessions/manager.ts::runningCount` (`session.running`); pref `closeToTray` ở `renderer/prefs.ts`, `components/settings/GeneralSection.tsx`; e2e `apps/studio/e2e/tray.spec.ts` |
| Danh sách model của picker (`models.list {cli}`) | `packages/core/src/models/catalog.ts` (`catalog`, `FALLBACK_MODELS`, `studioId`); `sessions/manager.ts::models` (Claude: `supportedModels()` của phiên đang chạy; Codex/agy: `cliModelList` → `Backend.listModels`: `codex/index.ts::listCodexModels`, `agy/index.ts::agyModels`); UI `App.tsx::loadModels` |
| Chặn mở hai Studio trên cùng dữ liệu lõi, hồ sơ `userData` theo thư mục dữ liệu (T-212) | `apps/studio/src/main/singleStudio.ts` (`studioUserData`), `main/core.ts::loadCoreDataDirs`, `main/index.ts` (mức trên cùng: `setPath("userData")`, `requestSingleInstanceLock`, `second-instance` → `showWindow`); e2e `apps/studio/e2e/single-studio.spec.ts` |
| Studio khởi động lõi, IPC `silence-core` | `apps/studio/src/main/core.ts` (`startCore`; lệnh đang chờ bị từ chối khi tiến trình thoát: `CoreHandle.call`, `CORE_STOPPED`); `main/index.ts` (`core`, `routedRpc`: RPC gọi lúc lõi đang khởi động / khởi động lại đợi `core.ready()`, T-153) |
| Lõi chết giữa chừng: tự khởi động lại, báo UI, nút **Restart core** (T-155) | main `apps/studio/src/main/coreSupervisor.ts` (`CoreSupervisor`: tối đa 3 lần / 10 phút, `restart`, `dispose`), `main/index.ts` (sự kiện `{ core_state }` qua `silence-event`, `core.status`, `core.restart`); renderer `components/CoreBanner.tsx`, `App.tsx` (`applyCoreState`, nhánh `core_state` trong `onEvent`: kết thúc lượt đang chạy, xoá thẻ duyệt) |
| Duyệt cấu hình repo (hook, MCP, env, helper trong `.claude/settings.json`, `.mcp.json`, `` !`lệnh` `` trong command/skill) theo hash | `packages/core/src/repoConfig/review.ts` (`scanRepoConfig`, `RepoApprovals`); chặn ở `sessions/manager.ts::create`/`prompt` (`REPO_CONFIG_REVIEW` = -32010); thẻ Studio `apps/studio/src/renderer/components/RepoTrustCard.tsx` (`RepoTrustHost`), luồng hỏi `apps/studio/src/main/repoReview.ts` (`callReviewed`, `ReviewBroker`) + `main/index.ts::callCoreReviewed` |
| Method renderer nào đi tới lõi (danh sách `PASS`, đổi tên `chat.title`/`engine.data_dir`), đổi id model | `apps/studio/src/main/coreRoute.ts` (`routeRpc`, `toCoreModel`); dùng ở `main/index.ts::routedRpc` |
| Mở lại chat lõi sau khi tắt app (cùng id, resume phiên Claude) | lõi `packages/core/src/sessions/manager.ts` (`create` với `reopen_session_id`, `reopenable`); renderer `App.tsx` nhánh `unknown session` trong `send`, `createLiveSession` |
| Mở lại chat: lượt dở do lõi chết giữa chừng được điền bù từ lịch sử CLI và đóng (T-103.12) | `sessions/backfill.ts` (`planBackfill`, `backfill`), gọi ở `SessionManager.backfillChat`; lịch sử CLI (`Backend.history`): Claude `backends/claude/history.ts`, Codex `backends/codex/history.ts` (`thread/read`), agy `backends/agy/history.ts` (`session/load` phát lại; T-123) |
| Mở lại chat: lịch sử Claude bị API từ chối được sửa trước khi resume (T-172) | `backends/claude/repair.ts` (`findTranscript`, `repairTranscript`), gọi ở `ClaudeBackend.start`; lỗi giữa chat → `SessionManager.resumeRepaired` |

## Protocol

| Câu hỏi | Ở đâu |
| --- | --- |
| Kiểu request/response/event, `SessionMode`, mã lỗi | `packages/protocol/src/index.ts`; Studio còn bản chép ở `renderer/types.ts`, `global.d.ts` (rule `protocol`) |

## Studio (Electron)

| Câu hỏi | Ở đâu |
| --- | --- |
| Khởi động lõi, IPC, chặn điều hướng | `apps/studio/src/main/index.ts`, `main/safeUrl.ts` |
| Test end-to-end Studio (Playwright, AI giả `SILENCE_E2E_FAKE_AI`) | `apps/studio/e2e/fixtures.ts` (`launchStudio`), spec `apps/studio/e2e/*.spec.ts`, Claude thật `e2e/live/`; AI giả `packages/core/src/testing/fakeClaude.ts`, bật ở `host/utility.ts`; spec `docs/testing-e2e.md` |
| Cầu nối renderer ↔ main | `apps/studio/src/preload/index.ts` |
| State gốc, gọi RPC | `apps/studio/src/renderer/App.tsx` |
| Hội thoại, Markdown | `renderer/components/ChatPane.tsx`, `MarkdownMessage.tsx` |
| Run pulse (elapsed, token lượt, chờ duyệt, Stopping) | `renderer/runStatus.ts`; state `run` trong `App.tsx`; hiển thị `ChatPane.AgentMeta`; spec `docs/frontend/status.md` |
| Chat nào chờ bạn / đang chạy / xong chưa xem (chip TitleBar, chấm + câu hỏi ở lịch sử) | `renderer/attention.ts::chatAttention`; `components/AttentionChip.tsx`; `ChatHistoryPanel` prop `attention`; spec `docs/frontend/status.md` → Bảng chú ý |
| Ảnh ở UI: dán/kéo-thả/thu nhỏ, lightbox, IndexedDB, ảnh workspace trong câu trả lời | `renderer/pastedImages.ts`, `imageStore.ts`, `workspaceImages.ts`, `components/ImageLightbox.tsx`, `components/WorkspaceImage.tsx`, `components/VisualBlock.tsx` (khối ```svg), `components/ImageFrame.tsx` (hover Tải/Copy/Chỉnh sửa), `components/ImageEditor.tsx` + `imageEdit.ts` (trình đánh dấu, undo/redo, prompt), `imageActions.ts` (tải/copy/ghép PNG) |
| Ô nhập, mode, model | `renderer/components/Composer.tsx`, `renderer/modes.ts`, `renderer/models.ts` |
| Diff | `renderer/components/DiffPane.tsx`, `DiffCard.tsx`, `renderer/unifiedDiff.ts`, `renderer/diffSummary.ts`; thẻ diff chỉ hiện ở chat đã tạo ra nó: `renderer/chatDiff.ts` (`diffFor`) |
| Nút "Mở trong VS Code" (T-165): tìm `code`, kiểm đường dẫn, spawn; nút và dòng cần nhảy tới | `main/vscode.ts` (`findVsCode`, `openInVsCode`, `installVsCode`), `renderer/components/VsCodeButton.tsx`, `renderer/vscodeTarget.ts` |
| Huy hiệu PR của chat ở lịch sử (gắn PR, đọc trạng thái bằng `gh`) | lõi `packages/core/src/github/prs.ts` (`createdPr`, `PrWatch`: `link`, `turnEnded`, `forget`, `rename`, nhịp đọc `schedule`), gắn ở `sessions/manager.ts::linkPr` (map `prCommands` từ `tool.start`), RPC `pr.list` + `pr.changed` và gỡ khi xoá chat ở `core.ts` |
| Huy hiệu PR: main, renderer, spec | main `main/index.ts` (`onUp` gọi `pr.list`, chuyển `pr_changed`); renderer `prBadge.ts` (`prKind`, `prsByThread`, `prTip`), `ChatHistoryPanel` prop `prs`, `App.tsx` state `prs`; spec `docs/frontend/status.md` → Huy hiệu PR (T-101) |
| Lịch sử chat, tab | `renderer/components/ChatHistoryPanel.tsx`, `ChatTabBar.tsx`; menu chung của lịch sử ⋯ và chuột phải tab: `chatMenu.tsx` (`ChatMenu`, `closeTargets`) |
| Tìm trong tin nhắn mọi chat (`session.search`, T-180) | lõi `packages/core/src/store/chatSearch.ts` (`ChatSearch`, `fold`, `snippet`, `messagesOf`), đăng ký ở `core.ts`; Studio `renderer/chatSearch.ts` (`searchScope`, `hitRows`, `userLineAt`), `ChatHistoryPanel.tsx` (`useMessageSearch`, `MessageHits`), mở + cuộn: `App.tsx` (`hitReveal`), `ChatPane.tsx` (`reveal`, `findText`) |
| Menu thanh tiêu đề, phím tắt của menu, menu ẩn của Electron (T-217) | `renderer/appMenu.ts` (`buildMenus`, `SHORTCUTS`, `shortcutFor`, `stepTab`, `nextNeedingYou`), `App.tsx` → `runMenu`, `onKey`; `components/TitleBar.tsx`; `main/appMenu.ts` (`appMenuTemplate`, `isAppCommand`), IPC `silence-app-command` ở `main/index.ts`; phím từ Xem trước `main/previewKeys.ts`; e2e `apps/studio/e2e/menus.spec.ts` |
| Ctrl+K: hộp tìm nhanh chat + lệnh (T-224) | `renderer/quickOpen.ts` (`quickChats`, `quickCommands`), `components/QuickOpen.tsx`; phím: `appMenu.ts` (`SHORTCUTS.quickOpen`, cờ `capture`, `shortcutFor`), `App.tsx` → `onKey` (hai pha), `runMenu` case `quickOpen`; e2e `apps/studio/e2e/quick-open.spec.ts` |
| Khung cửa sổ | `renderer/components/TitleBar.tsx`, `Sidebar.tsx`, `SidePanel.tsx` (cột pane phải), `renderer/paneLayout.ts` |
| Chat bị ép khi mở cột pane: thanh lịch sử chat tự thu, bề rộng pane hiện ra (T-220) | `renderer/paneLayout.ts` (`CHAT_MIN`, `historySqueezed`, `fitPaneWidth`), `App.tsx` (`historyFolded`, `historyKept`, `paneShown`); e2e `apps/studio/e2e/layout-squeeze.spec.ts` |
| Dòng hoạt động của lượt ("Explored … · Edited … · Ran …") | `renderer/chatMeta.ts` (`countToolNames`, `countExplored`), `components/ChatPane.tsx` (`exploreLabel`) |
| Chat đang làm ở thư mục nào (cây file, xem code, ảnh theo worktree của chat; T-082) | `renderer/chatFolder.ts` (`chatFolder`, `readRoot`), `App.tsx` (`folders`, `chatDir`); lõi: `packages/core/src/sessions/manager.ts::folder` (`session.folder`), `create` trả `folder` |
| Cây thư mục (Explorer, Ctrl+B), icon file | `renderer/components/Explorer.tsx`, `renderer/fileTree.ts`, `renderer/fileIcons.ts` + `assets/file-icons/`; đọc từng thư mục: `fs.list` → lõi `packages/core/src/fs/workspaceFs.ts::list` |
| Cây thư mục: nhãn git | `fs.git_status` → `workspaceFs.ts::gitStatus`, gộp nhãn `fileTree.ts::mergeBadges` / `folderBadges` |
| Cây thư mục: tự cập nhật khi file đổi (T-109) | `fs.watch`/`fs.unwatch` → `packages/core/src/fs/watch.ts::WorkspaceWatcher` (`changedDirs`), sự kiện `fs.changed` qua `main/index.ts` → `Explorer.tsx`, chọn thư mục đọc lại `fileTree.ts::dirsToReload` |
| Màu code / ngôn ngữ của file trong Monaco | `renderer/monaco.ts` → `defineSilenceThemes`, ngôn ngữ `ignore`; `renderer/syntax.ts` → `languageFor` |
| Pane Xem trước (trang localhost cạnh chat) | main `main/preview.ts` (`installPreview`: `WebContentsView`, IPC `silence-preview-*`), `main/safeUrl.ts` (`isLoopbackUrl`, `previewNavDecision`), `main/previewKeys.ts`; renderer `components/PreviewPane.tsx`, `renderer/previewState.ts`; link chat `MarkdownMessage.tsx` (`linkTarget`) |
| Quyền (Settings): 4 chế độ, công tắc Bypass, luật quyền | `renderer/components/PermissionsSection.tsx`; logic chế độ phía UI `renderer/permissionUi.ts` (`normalizePermMode`, `permModeAvailable`, `effectivePermMode`) |
| Thẻ hỏi quyền, menu chế độ cạnh ô chat, lời giải thích theo mã | `renderer/components/PermissionCard.tsx`, `PermModeMenu.tsx`; `riskText` trong `renderer/i18n.ts` |
| Dòng báo agent bị từ chối sửa file, nút Open in VS Code (T-218) | lõi `manager.ts → fileBlocked`; Studio `renderer/components/BlockedFileCard.tsx`, `renderer/blockedFiles.ts` |
| Thẻ đang chờ, thẻ plan, lượt đang chạy và ô chọn mode trở lại sau khi trang Studio nạp lại (T-213, T-214, T-216) | lõi `sessions/manager.ts::pending` (`session.pending`), số `seq` trong `emit`, plan nhớ ở `showPlan`; renderer `renderer/pendingRestore.ts` (`restorePlan`), gọi ở `resync` trong effect sự kiện của `App.tsx` (khi trang nạp và sau khi trả lời thẻ); ô mode áp ở effect `restoredModes` khi chat đầu tiên mở |
| Thẻ câu hỏi của Claude (`AskUserQuestion`) | `renderer/components/QuestionCard.tsx`; `answerQuestion` trong `App.tsx`; lõi `SessionManager.answer` / `askQuestion` (`packages/core/src/sessions/manager.ts`); phương án khuyến nghị: `markRecommended` (`backends/claude/toolMap.ts`) |
| Hồ sơ `~/.silence` (Settings, chỉ đọc) | `renderer/components/settings/ProfileSection.tsx` (`ProfileView`, `fileText`, `skillsText`); RPC `profile.status` đi lõi qua `main/coreRoute.ts` |
| Thông báo lỗi cho user | `renderer/errorCopy.ts`, `components/ErrorCard.tsx` |
| AI hết quota: dải đề xuất đổi AI (T-103.7) | Studio `renderer/quotaState.ts` (`applyQuota`, `clearOnTurn`, `outNow`), `components/QuotaBar.tsx`, `App.tsx` (state `quota`, sự kiện `quota`); lõi `sessions/manager.ts` (`quotaEvent`, `toClient` → `turn.end`), adapter Claude `backends/claude/index.ts` (`onRateLimit`, `onResult`) |
| Theme, token màu, nghĩa màu, tương phản sáng | `renderer/theme/tokens.css`, `theme/appearance.ts` (`accentTextFor`), `theme/contrast.test.ts`; spec: `docs/frontend/tokens.md` |
