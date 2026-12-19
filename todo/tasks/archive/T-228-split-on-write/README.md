---
id: T-228
title: Tách worktree khi AI cần ghi (chỉ đọc tới lúc cần ghi, dừng mềm, tách, làm tiếp)
type: feature
status: done
area: [core, studio]
size: L
model: opus
depends: []
created: 2026-12-19
updated: 2026-12-19
---

## Ý bạn

- 👤 **Muốn:** chat nào sửa code, kể cả chat đầu tiên, cũng làm trong worktree riêng, không sửa thẳng repo chính: sửa sai hay muốn bỏ thì khó gỡ; chat khác mở song song dễ đọc nhầm code đang sửa dở.
- 👤 **Bác:** tách ngay lúc tạo chat hay theo chế độ Agent là thừa: "câu 1, 2 tôi đang hỏi thôi, câu 3 thì tôi mới cho sửa code".
- 🤖 **Đề xuất:** đoán từ prompt không đủ chắc (đoán "chỉ đọc" sai là ghi thẳng repo chính); dùng lần ghi đầu tiên làm tín hiệu: mỗi lượt bắt đầu ở repo chính với quyền chỉ đọc, lệnh đầu tiên chế độ chỉ đọc không cho thì dừng mềm, tách worktree, mở lại phiên ở đó, làm tiếp.
- 🤖 **Cảnh báo:** sau /phan-bien tìm ra 3 lỗ hổng của bản gốc (xem Thiết kế sơ bộ), đã vá trong "bản đã sửa".
- 👤 **Chọn:** bản đã sửa; pha đề xuất có bài thử 10 phút với cả ba CLI; làm trong Claude CLI.
- Nguồn: chat «Worktree cho agent song song» trong Claude desktop · 2026-12-19

## Mục tiêu

AI không bao giờ ghi vào repo chính; chat chỉ hỏi đáp không tốn worktree; chat có sửa thì có worktree riêng, bỏ được cả việc bằng một nút. Xong khi chế độ worktree mặc định của 5ilence chạy theo luồng dưới với Claude, và Codex/agy hoặc chạy được, hoặc lùi về tách lúc tạo chat có ghi rõ.

## Phạm vi

**Làm:**
- Luồng "chỉ đọc tới lúc cần ghi" trong lõi: lượt chạy ở repo chính, quyền như chế độ Ask (`permissions/modes.ts::askModeAllows`, đã chặn cả lệnh shell có ghi). Điểm kích hoạt = lệnh đầu tiên chế độ chỉ đọc không cho (sửa file, shell có ghi, chạy test, trình duyệt…).
- **Dừng mềm:** từ chối riêng lệnh đó, nhắn AI "dừng ở đây, nói ngắn bạn định sửa gì", để lượt tự kết thúc. Không dùng `session.abort` (Stop từ chối mọi lệnh sau và cắt cụt lượt).
- Tạo worktree (từ HEAD như `worktrees.ts::createWorktree`), mở lại phiên CLI ở worktree bằng resume theo ID, tự gửi lượt "làm tiếp".
- Tin "làm tiếp" ghi: thư mục mới (đường dẫn cũ → mới), "đọc lại file trước khi sửa", và danh sách file khác giữa repo chính và worktree (thay đổi chưa commit của user; xem Đã chốt 4).
- Worktree dùng được ngay: chép file bị gitignore cần thiết (`.env`…) theo `.worktreeinclude` như Claude; thư viện thì AI tự cài khi cần (Đã chốt 9).
- Spec + UI tối thiểu: công tắc Worktree (Auto/Always/Never, `WorktreeMenu`) và `WorktreeBanner` phản ánh việc tách giữa chat.

**Không làm:**
- Đoán từ prompt để tách sẵn (để sau, làm tối ưu nếu nhịp dừng phiền).
- Chép thay đổi chưa commit của user sang worktree (gộp bằng `git merge` cả nhánh, `worktrees.ts:164`, sẽ kéo chúng vào `main`).
- Đổi cách gộp/bỏ worktree.

## Đọc trước

- `packages/core/src/sessions/manager.ts::create` (dòng ~576–595: chọn tách hiện tại `want`/`reason`), `decide` / `decideInner`, `prompt`.
- `packages/core/src/worktrees/worktrees.ts` (`createWorktree`, `mergeWorktree`, `restoreWorktree`).
- `packages/core/src/permissions/modes.ts::askModeAllows`; `docs/security/permissions.md` → Thứ tự quyết định, mục Stop.
- `packages/core/src/backends/claude/toolMap.ts:23` (`EnterWorktree` đang tắt, lõi tự quản worktree); `backends/claude/index.ts` (`resume`, `updatedInput`).
- `.claude/rules/frontend-composer.md` (WorktreeMenu, WorktreeBanner), `docs/codemap.md` dòng worktree.

```
Claude làm gì: Desktop (chat thường) mặc định KHÔNG tách worktree. Chat nền (CLI --bg / agent view) mặc định đọc chung thư mục chính, tự chuyển sang worktree ngay trước lần sửa file đầu tiên, chặn sửa thẳng thư mục chính (worktree.bgIsolation). Worktree tạo từ origin/main; .worktreeinclude chép .env; không tự cài thư viện.
Nguồn: https://code.claude.com/docs/en/desktop#run-a-session-in-its-own-worktree, https://code.claude.com/docs/en/agent-view#how-file-edits-are-isolated, https://code.claude.com/docs/en/settings-reference#worktree-bgisolation, https://code.claude.com/docs/en/worktrees#copy-gitignored-files-into-worktrees
```

```
Claude làm gì: Agent SDK không đổi được cwd của phiên đang chạy; muốn chạy ở thư mục khác thì mở phiên mới với cwd đó và resume theo session ID, giữ đủ lịch sử. Resume tìm được phiên trong worktree git của cùng repo (từ v2.1.223 tìm cả ngoài thư mục dự án). Đổi cwd thì đổi settings/hooks/skills nạp theo thư mục; sessionStore khoá theo cwd.
Nguồn: https://code.claude.com/docs/en/agent-sdk/configuration#set-the-working-directory, https://code.claude.com/docs/en/agent-sdk/sessions#resume-by-id, https://code.claude.com/docs/en/agent-sdk/sessions#resume-across-hosts
```

## Thiết kế chung

### Bài thử 3 CLI (2026-12-19)

Bài thử: `packages//core/src/sessions/splitOnWrite.live.test.ts`; mỗi CLI chạy 1 lần; Claude Haiku qua Agent SDK (Claude Code 2.1.353), Codex 0.178.0 (`app-server`), agy 1.6.0 (ACP).

- **Lượt 1 ở repo chính, quyền như Ask:** AI đọc `notes.txt` rồi thử sửa; lệnh sửa bị từ chối kèm lời dừng mềm. Cả 3 dừng sau đúng 1 lệnh bị từ chối và nói ngắn định sửa gì. Riêng Codex còn xin user "duyệt lệnh ghi", tức lời dừng phải nói rõ "đừng xin duyệt".
- **Lượt 2 mở lại phiên trong worktree** (resume theo ID, cwd mới), tin "làm tiếp" không nhắc định sửa gì: cả 3 **nhớ phải sửa gì** (giữ lịch sử), **đọc lại file** trước khi sửa, **sửa đúng file trong worktree**; repo chính không đổi.
- **Phát hiện:** Claude ghi tiếp transcript ở thư mục dự án cũ (`~/.claude/projects/<repo chính>`), nhưng `findTranscript` đã tìm khắp các thư mục nên lịch sử vẫn đọc được. Codex đọc file bằng shell (`Get-Content`), không bằng tool đọc. agy cần cùng `dataDir` giữa hai lần mở.
- **Kết luận:** không CLI nào phải lùi về "tách lúc tạo chat". Giới hạn: mỗi CLI chạy 1 lần; Claude chạy Haiku.

### Đã chốt

1. **Khi nào dừng mềm:** chat ở chế độ Agent, công tắc Worktree = Auto, chưa ở worktree nào (`git rev-parse --git-dir` = `--git-common-dir`, nên chat mở trong worktree user tự tạo cũng không tách thêm), repo git có ít nhất một commit, không phải AI con (`delegateOf`, review). Lệnh kích hoạt = lệnh **sẽ đổi checkout**:
   - write/edit có đường dẫn nằm trong `s.root`;
   - shell có mã ngoài tập chỉ đọc (`read_only_shell` của policy + `GH_READ`), tức `gh pr view` không tách, `pnpm test` thì tách;
   - "trong `s.root`" so bằng realpath (`realExistingPrefix`), vì junction / tên 8.3 làm so chữ sai (T-082, T-195); đường dẫn không xác định được → coi là trong repo (phía an toàn).
   Không kích hoạt, đi quyết định thường ở repo chính: `fetch`, MCP, kind `other` (agy gộp MCP, think… vào đây; ba adapter đều đưa lệnh ghi checkout qua write/edit/shell), công cụ của lõi (`browser_*`, `delegate`), ghi ra ngoài repo (bộ nhớ Claude, thư mục tạm). Vị trí trong `decideInner`: ngay sau bước Ask/Plan, trước chặn cứng, luật allow/ask và Bypass (worktree là chuyện cách ly, không phải quyền, nên Bypass cũng tách). Luật deny vẫn thắng trước.
2. **Dừng mềm:** trả `deny` với `SPLIT_STOP_REASON` và cờ `quiet: true` (mới trong `Decision`: adapter không giục model làm tiếp; agy bỏ qua lệnh này khi tự gửi "continue without them", `backends/agy/index.ts::onPromptDone`). Không thẻ hỏi, không `file_blocked`, audit ghi `split: true`; đặt cờ chờ tách. Lệnh kích hoạt tiếp theo trong lượt: deny cùng lý do; tới lần thứ 6 (đủ chỗ cho vài Edit song song) thì kèm `interrupt: true`, đặt `s.splitInterrupted`.
3. **Tách ngay trong lượt đó** (UI không thấy lượt mới): `turn.end` mà đang chờ tách, chưa Dừng (`!s.aborted`) và `stop` không phải `quota`/`error` (kể cả `interrupted` do chính lõi ngắt ở mục 2) → không phát `done`, chạy `splitAndContinue`:
   1. `createWorktree(..., "write")`; ghi audit `worktree.create` **ngay** (để `tidyWorktree`/`worktreeRecord` thấy cả khi các bước sau hỏng); thư mục làm việc = `path.join(worktree.path, repoPrefix(cwd))` như `create`.
   2. Đóng handle cũ (trước, như `resumeRepaired`: CLI cũ không được ghi transcript cùng lúc) → `startHandle` ở worktree, resume theo `backendSessionId`; lỗi → phiên mới; cả hai lỗi → mở lại ở repo chính (resume), trả lại `cwd`/`root`/`worktree`, coi như tách hỏng (mục 5). Không kiểm Dừng giữa đóng và mở.
   3. Cấu hình repo: quét worktree; chat đang nạp cấu hình repo (`projectConfig`) và mọi mục của worktree trùng một mục của repo chính đã duyệt → ghi lời duyệt cho đường dẫn worktree, đặt `configHash`; không trùng → handle mới chạy không nạp cấu hình repo (`projectConfig = false`), phát `trace`. (Không làm thì lượt sau đòi duyệt lại vì worktree thiếu `.claude/settings.local.json`.)
   4. Bản chụp: xoá ref của lượt, `snapshotTurn = 0`, chụp lại trong worktree (chụp hỏng thì chỉ mất Hoàn tác code lượt này).
   5. Nạp lại luật (`rulesFor`); log `session.move { cwd, turn, from }` → phát `worktree_split { folder, worktree }`. Codex: giữ `turnRef` của phần trước khi tách (`s.turnRef ??= ev.ref`) để rewind cả lượt cắt đúng.
   6. Gửi tin "làm tiếp" như `startTurn` gửi (đặt `s.sent = true`, sau đó `fresh = false`, `inSync = true`); phiên mới (không resume) → thẻ `<silence-continue>` đứng đầu, rồi `buildDelta(..., { fresh: true })`, rồi nội dung.
   - Sau mỗi `await`: chat đã bị đóng/xoá (`this.sessions.get(s.id) !== s`) → đóng handle mới, bỏ worktree nếu chưa có thay đổi (`discardWorktree`), dừng; đã Dừng → kết thúc lượt `interrupted` (worktree giữ lại, chat đã ở đó).
   - Lượt kết thúc vì Dừng, `quota`, `error` → bỏ cờ, không tách.
4. **Tin "làm tiếp"** (tiếng Anh, gửi AI), mở đầu bằng thẻ `<silence-continue>`; thêm đúng `silence-continue>` vào `INJECTED` (`metrics/metrics.ts`) để rewind/fork không đếm tin này là câu user gõ (`rewind.ts::cutPoint`). Không thêm cả tiền tố `silence-`: tin có delta mở đầu bằng `<silence-chat-context` (`delta.ts`) vẫn phải được đếm. Nội dung: thư mục cũ → mới; không đọc/ghi thư mục cũ nữa; đọc lại file trước khi sửa; các file khác nhau giữa repo chính và worktree = `git status --porcelain` của repo chính lúc tách (thay đổi chưa commit của user, tối đa 20 dòng + "và n file nữa"), nói rõ chúng không có trong worktree; thư viện (`node_modules`…) chưa cài, cần chạy gì thì tự cài; rồi làm tiếp việc đang định làm.
   - Đổi so với bản gốc: lấy danh sách theo `git status` thay vì "file AI đã đọc", vì Codex đọc bằng shell nên không theo dõi được.
5. **Tách hỏng** (git lỗi, hoặc không mở được CLI ở worktree): bỏ worktree vừa tạo nếu chưa có thay đổi; báo lỗi cho user, lượt kết thúc; chat ở lại repo chính. Chỉ khoá trong lượt đó (lệnh kích hoạt tiếp bị từ chối kèm lý do bảo AI báo user); lượt user sau thử tách lại. `canSplit` chỉ nhớ kết quả "được" (repo chưa commit lúc đầu thì lần sau kiểm lại). Thư mục không phải git, hoặc repo chưa có commit → không dừng mềm, ghi như hôm nay.
6. **Công tắc Worktree:** Auto (mặc định) = luồng này; Always = tách lúc tạo chat (như cũ); Never = không tách. Bỏ cách Auto cũ (tách lúc tạo chat khi chat khác đang chạy / để lại thay đổi chưa commit). Chế độ của chat ghi vào `session.start` (`worktree`), để mở lại sau khi khởi động lại vẫn đúng. Bản ghi cũ không có trường này → coi là Never (chat cũ không tự đổi cách làm). Fork / sao chép chat ở repo chính → kế thừa chế độ của chat gốc; chat trong worktree giữ `off` (dùng lại worktree, T-166).
7. **Thư mục hiện tại của chat** = bản ghi `session.move` mới nhất, không có thì `session.start`: một hàm chung, dùng ở `reopenable`, `backendOf` (xoá chat → `tidyWorktree` dọn đúng worktree), `EventLog.list` (→ `otherChatsIn`), `ensureChatStart`.
8. **Hoàn tác code qua lượt tách:** các lượt trước khi tách chỉ đọc, nên khi hoàn tác code thì kẹp điểm bắt đầu ở lượt tách (`from = max(from, splitTurn)`, `splitTurn` lấy từ `session.move`); bản chụp chụp ở repo chính không bao giờ được áp vào worktree.
9. **`.worktreeinclude`** (như Claude): file ở gốc repo, cú pháp gitignore; khi tạo worktree (mọi lý do), chép những file vừa khớp mẫu vừa bị gitignore. Không có file → không chép gì. Không quét cả cây (`git ls-files -o -i --exclude-from` mất 6–7 s ở repo này vì đi vào `node_modules`): lấy mục bị gitignore bằng `--exclude-standard --directory` (gộp thư mục bị ignore), rồi so mẫu trong JS.
10. **Không tự cài thư viện:** lõi tự chạy `pnpm install` là chạy script cài đặt + mạng mà không qua cửa quyền (`PKG_INSTALL` vốn phải hỏi). AI tự cài khi cần, qua quyền như thường.
12. **Sau khi tách, chặn ghi ngược về repo chính:** lịch sử phiên đầy đường dẫn repo chính, và với `workspace = worktree` thì lệnh ghi vào đường dẫn cũ chỉ là `FS_OUTSIDE_WS` (Auto hỏi, Bypass cho luôn). Phiên giữ `s.splitFrom` (gốc cũ); write/edit có đường dẫn (realpath) dưới gốc cũ, hoặc shell có chuỗi gốc cũ (không phân biệt hoa thường, cả `/` và `\`) → từ chối `quiet`, không thẻ, ở mọi chế độ quyền kể cả Bypass, lý do: "chat đã chuyển sang <worktree>, dùng đường dẫn ở đó". Áp cả khi mở lại / hoàn tác hội thoại về trước lượt tách.
13. **Luật quyền cục bộ và lời duyệt verify theo repo chính:** chat ở worktree (mọi lý do) đọc/ghi `.claude/settings.local.json` (luật deny/allow của user, "Luôn cho phép") và lời duyệt `verify.yaml` theo `s.worktree.root`, không theo worktree. Hôm nay worktree không có file bị gitignore này nên luật deny của user **mất** trong worktree (nới quyền), và "Luôn cho phép" bị ghi vào worktree rồi mất khi gộp/bỏ. Lỗi đã có với Always, nhưng giờ chat sửa code nào cũng gặp.
11. **Câu hỏi mở "Auto = luồng này?"** đã tự chọn **có** (khuyến nghị; user dặn tự chọn phương án khuyến nghị).

### Đã thử, bỏ

- Tách giữa lượt bằng sửa đường dẫn lệnh: chỉ Claude sửa được input (`updatedInput`), Codex/agy chỉ cho/từ chối; CLI vẫn đứng ở repo chính nên `pnpm test` chạy trên code cũ.
- Dừng bằng Stop (`session.abort`): từ chối mọi lệnh sau và cắt cụt lượt.
- Lượt "làm tiếp" là lượt mới hiện cho user: phải sửa hàng chờ, nút Dừng, bong bóng tin user; làm trong cùng lượt thì UI chỉ cần cập nhật thư mục.
- Theo dõi file AI đã đọc để báo file khác: Codex đọc bằng shell (mục 4).
- Lõi tự cài thư viện ở nền: mục 10.
- Kích hoạt cho kind `other`: agy gộp MCP và think vào đó (phản biện vòng 2).
- Kích hoạt theo "mọi lệnh Ask không cho": tách oan cho `gh pr view`, MCP, bộ nhớ Claude, trình duyệt (phản biện vòng 1).
- Ngắt ở lần từ chối thứ 3 rồi bỏ tách khi lượt `interrupted`: lưới tự phá việc tách (phản biện vòng 1).

### Rủi ro còn lại

- AI không chịu dừng mà thử cách ghi khác: lưới 6 lần (mục 2).
- Worktree tạo từ HEAD nên thiếu thay đổi chưa commit của user: AI được báo danh sách file, user thấy banner.
- Phản biện vòng 2 (lần cuối, tối đa 2 vòng) còn ra 9 lỗi mới; đã vá vào thiết kế (mục 1–5, 9, 12, 13) nhưng chưa có vòng rà thứ 3.
- Terminal của chat vẫn mở ở repo chính sau khi tách (chạy `pnpm test` ở đó là test code cũ): để Phát sinh, chưa làm.
- Claude đổi cách lưu transcript khi resume ở thư mục khác: `findTranscript` tìm khắp nơi; bài thử live chạy lại khi đổi adapter.

## Việc con

- [x] T-228.1 Worktree dùng được ngay: chép file theo `.worktreeinclude` · [chi tiết](T-228.1-worktreeinclude.md)
- [x] T-228.2 Nền: thư mục hiện tại của chat, chế độ worktree lưu theo chat, luật/duyệt theo repo chính · [chi tiết](T-228.2-groundwork.md)
- [x] T-228.3 Tách worktree ở lệnh ghi đầu tiên (lõi + nhận sự kiện ở Studio) · [chi tiết](T-228.3-split-on-first-write.md) · blocked-by: T-228.2
- [x] T-228.4 Kiểm Studio bằng AI giả + Playwright, spec giao diện · [chi tiết](T-228.4-split-e2e.md) · blocked-by: T-228.3

## Tiêu chí xong

- [x] Chat Auto chỉ hỏi đáp không tạo worktree; chat có sửa thì sửa trong worktree riêng, repo chính không đổi — kiểm: `splitOnWrite.test.ts` 12 pass (T-228.3, PR #348, `ci-ok` xanh) + `e2e/split.spec.ts` (T-228.4)
- [ ] (user) Chạy thử Studio thật: chat Auto hỏi 2 câu không tách; câu 3 bảo sửa → banner worktree hiện, AI làm tiếp và sửa trong worktree


## Cách làm (user dặn, 2026-12-19)

- Làm trong **Claude CLI** (có code mode tiết kiệm token), không làm ở Claude desktop.
- **Tự động làm, không hỏi user** ("Bạn tự động làm, không cần hỏi tôi"): cổng duyệt coi như đã duyệt khi vòng `/phan-bien` cuối không ra lỗi mới; câu hỏi mở thì tự chọn phương án khuyến nghị, ghi lý do vào Thiết kế. Vẫn dừng hỏi khi phải chạm `docs/security/` hay luật chặn lệnh, hoặc bài thử cho thấy phải đổi phạm vi.
- Đầu tiên tự xếp loại việc và báo một dòng.
- Chưa có kế hoạch → design/plan bằng **Opus effort high**; rà đề xuất bằng `/phan-bien` qua **subagent độc lập** tới khi một vòng không ra lỗi mới, tối đa 2 vòng; rồi cổng duyệt.
- Viết code: effort **medium**.
- Xong: verify, commit, push, mở PR, bật Auto-fix, merge khi CI xanh; các bước git effort **low**. Đổi effort: tự đổi nếu làm được, không thì nhắc user một dòng.

## Phát sinh (từ các con, chờ user chọn thêm vào Later)

- Terminal của chat vẫn mở ở repo chính sau khi tách: chạy `pnpm test` ở đó là test code cũ
- `approval-expired` e2e chập chờn khi máy tải nặng (nghi đua `permission_expired` → `done` ở Studio)
- Thanh lịch sử ghi "Running" sau khi lượt xong (thấy cả ở chat không tách; chưa rõ nhãn hay lỗi)

## Nhật ký

### 2026-12-19 07:30 · design · Opus
- Quyết định: tách làm 4 con (vòng 2 đề xuất tách phần nền không đổi hành vi ra trước); Auto = luồng mới; tin "làm tiếp" lấy file khác theo `git status`; không tự cài thư viện
- Phát hiện: bài thử cả 3 CLI qua (xem Thiết kế chung)

### 2026-12-19 07:55 · cổng duyệt · Opus
- Quyết định: user duyệt cả kế hoạch 4 con, cho sửa `docs/security/permissions.md`, tự làm tới merge (code effort medium, git effort low)
