---
description: Spec ô nhập chat — context usage, ảnh dán, textarea, hàng cài đặt dưới ô (dự án, mode, quyền, worktree, AI · model · effort, vòng context), nút + và nút gửi.
type: spec
code:
  - apps/studio/src/renderer/components/Composer.tsx
  - apps/studio/src/renderer/components/ModelMenu.tsx
  - apps/studio/src/renderer/components/MenuCheck.tsx
  - apps/studio/src/renderer/autoConfig.ts
  - apps/studio/src/renderer/modes.ts
  - apps/studio/src/renderer/models.ts
  - apps/studio/src/renderer/contextUsage.ts
  - apps/studio/src/renderer/components/ContextPanel.tsx
  - apps/studio/src/renderer/cacheNotice.ts
  - apps/studio/src/renderer/components/CacheBar.tsx
  - apps/studio/src/renderer/pastedImages.ts
  - apps/studio/src/renderer/imageNumbers.ts
  - apps/studio/src/renderer/components/ProjectMenu.tsx
  - apps/studio/src/renderer/components/ImageRow.tsx
  - apps/studio/src/renderer/imageStore.ts
  - apps/studio/src/renderer/components/ImageLightbox.tsx
---
# Composer

Bám Cursor chat input. File: `components/Composer.tsx`.

## Cấu trúc (trên → dưới)

1. **Context Usage panel** — chỉ khi bấm vòng gauge. Đóng như menu (T-220): Esc, bấm ra ngoài bảng và ngoài vòng gauge, đổi chat (prop `chatId`), nút − ở đầu bảng, hoặc bấm lại vòng gauge. Đầu bảng chỉ có tiêu đề và nút −.
2. **Ảnh dán** — chỉ khi có ảnh (xem "Paste an image").
3. **Textarea** — placeholder `Describe a task, / for skills, @ for context` (`composer.placeholder`; không dùng "Ask…" vì trùng tên mode Ask, T-222). Không còn chip "N Files" (cây workspace) trên ô (T-222): cây file xem ở Explorer.
4. **Hàng trong ô:** nút **+** (thêm ảnh) sát trái, nút gửi/Dừng sát phải (T-372.16).
5. **Hàng cài đặt dưới ô** (`.composer-bar`, ngoài khung ô, T-139): dự án (chỉ chat mới) · mode · quyền · worktree (trái) · AI · model · effort và vòng context (phải). Menu mở lên trên, đè lên ô; menu model neo mép phải.

## Mỗi lựa chọn tự giải thích (T-372.16)

- Menu mode, quyền, worktree: dưới tên mỗi mục có **một câu** nói mục đó làm gì (`mode.*Note`, `perm.mode.*Note`, `wt.mode.*Desc`); tooltip giữ câu đầy đủ. Mục quyền không chọn được thì câu đó nói vì sao (Bypass: "Turn it on in Settings → Permissions").
- AI trong menu model là cột trái, bên phải tên là số phần trăm đã dùng của hạn mức ("62%", hết thì "100%" dù AI không báo số), tô màu như vòng hạn mức ở chân danh sách chat và cùng nguồn với nó (`quotaUse.ts::ringOf`, `QuotaRing.tsx::limitOf`); câu đủ kèm giờ đặt lại ở tooltip và ở đầu cột model. **Chưa biết thì để trống**, không ghi 0%.
- **Dự án** (`components/ProjectMenu.tsx`): đầu hàng, chỉ khi chat chưa có tin. Danh sách: dự án đang mở, rồi các dự án của chat chưa lưu trữ, dùng gần nhất trước (`projects.ts::projectsOf`), cuối là **Open another folder…**. Chọn xong là chat mới ở dự án đó (2 lần bấm); chữ, ảnh đang soạn, AI · model · effort và người review đã chọn đi theo, kể cả ảnh còn đang đọc (`App.tsx::pickProject`, `draftNo`). Worktree về mặc định. Thư mục không còn trên máy → báo, chat và bản nháp ở nguyên chỗ cũ. Nhiều dự án thì danh sách cuộn, dòng cuối luôn thấy.
- Dấu của dòng đang chọn trong các menu dưới ô: tick xanh dương `MenuCheck` (`--check`).
- Màn chat mới: menu mở xuống dưới, hai cột của menu model tự co để cả menu nằm trong cửa sổ cao 728px. CSS: `composerMenus.css`.

## Mode

Hai menu riêng, chọn độc lập: **cách làm việc** (mode) và **mức quyền** (chế độ quyền, ngay sau).

Thứ tự menu mode: **Ask → Agent → Plan**. Icon: MessageCircle, Infinity, List. Màn chào của chat trống có đúng ba thẻ này, cùng mô tả (`mode.*Desc`). Mode chưa làm không hiện (T-222 gỡ Debug / Review mờ; "Review" còn trùng dòng Review người duyệt trong menu model). Không còn MultiTask.

**Permission mode** (`components/PermModeMenu.tsx`), ngay sau menu mode: **Auto · Manual · Accept edits · Bypass permissions** (Auto là mặc định nhưng không ghi chữ "mặc định"), mô tả ở tooltip. Bypass mờ khi lõi TS chưa chạy (`core.status`); Bypass còn cần công tắc trong Settings → Quyền (bấm mục mờ mở Settings). Đang ở Bypass thì nút trigger **đỏ** thường trực. Chọn ở đây hay ở Settings là cùng một giá trị (`silence.permission.mode`), áp ngay cho phiên đang mở (`session.set_permission`) và gửi lại trước mỗi lượt. Ở **Ask** và **Plan** menu này đổi thành nhãn **Read-only** (mờ, không bấm, tooltip giải thích; T-139): lõi chỉ cho đọc ở hai mode này dù chế độ quyền là gì, nên chọn quyền không đổi được gì. Về Agent thì menu hiện lại đúng chế độ đã chọn. Chi tiết: `docs/security/permissions.md`.

**Worktree** (`WorktreeMenu` trong `components/Worktree.tsx`, chỉ khi lõi TS chạy và có workspace), sau menu chế độ quyền. Nút ghi đủ tên (icon nhánh + **Worktree: auto** / **always** / **never**, T-222: chữ "Auto" trơn trùng chip quyền ngay bên cạnh); cửa sổ hẹp thì nút này co trước, cắt "…" (`.mode-dd.wt-dd`), nút AI · model · effort vẫn giữ 5rem và vòng context không bị đẩy. Mô tả ở tooltip và menu: **Worktree: auto** (mặc định, T-228: đọc ở checkout chính; lần đầu AI sửa gì thì chat chuyển sang worktree riêng ngay trong lượt đó) · **always** (tách lúc tạo chat) · **never**. Chỉ hiện khi chat chưa có tin nào và không đang chạy (đổi thì Studio tạo lại session còn trống); gửi tin đầu tiên xong thì nút biến mất (T-139), chat chạy trong worktree thì cột chi tiết ghi nhánh và lý do ([status.md](status.md) → Worktree của chat). Đang tạo lại session thì nút gửi tắt. Với Auto, dòng đó hiện **giữa lượt**, lúc lõi báo `worktree_split`; cây file, xem file và terminal của chat chuyển theo worktree cùng lúc (T-229): terminal chưa ai gõ lệnh thì lõi mở lại shell ở worktree; đã chạy lệnh (vd dev server) thì giữ nguyên ở thư mục cũ và hiện một dòng mờ "This terminal is still in the old folder; to follow it, run: cd '…'".

Các nút của hàng cài đặt (mode, quyền, worktree, AI · model · effort) là chữ trơn cao 28px, không viền, rê chuột mới có nền (T-372.2). Riêng Bypass permissions giữ nền đỏ nhạt, chữ đỏ.

Mỗi mode gửi đúng `mode` cho lõi (`packages/core/src/sessions/manager.ts`; Ask chỉ đọc: `permissions/modes.ts::askModeAllows`). Hover mục menu hiện mô tả.

Menu mode là một giá trị chung của cửa sổ: đổi chat không đổi nó. Trang Studio nạp lại (Ctrl+R, T-216) thì menu lấy mode lõi đang giữ cho chat mở đầu tiên (`session.pending` → `modes`), trừ khi user đã chọn mode hoặc đã gửi tin trước đó; lựa chọn chưa gửi tin nào thì lõi không biết nên không giữ. Lõi khởi động lại thì về Agent.

| Mode | `mode` | Hành vi |
| --- | --- | --- |
| Ask | `ask` | Chỉ đọc: đọc, tìm kiếm, shell chỉ đọc. Lõi TS ép ở mọi chế độ quyền (`askModeAllows`, `docs/security/permissions.md`). Gõ yêu cầu sửa thì hiện gợi ý **Send with Agent**. |
| Plan | `plan` | Chỉ đọc + `submit_plan`. Lõi cưỡng chế ở mọi CLI (T-103.9). Nộp plan dừng lượt, chat vẫn ở Plan (Claude không còn tự thoát plan mode); Claude nộp rỗng thì banner lấy nội dung từ file plan Claude vừa ghi (`~/.claude/plans/*.md`, lõi cho ghi riêng file này) hoặc câu trả lời cuối; Codex/agy không có công cụ nộp plan nên câu trả lời cuối của lượt là plan. Banner: **Approve plan** (chuyển Agent và gửi tin "Plan approved — implement.") và **Comment / revise** (giữ Plan, model nộp lại plan). |
| Agent | `agent` | Đủ tool; ghi qua permission + diff. |

Gợi ý đổi sang Agent ở Ask do renderer tự hiện (`looksLikeEditRequest`, xem `chat.md`); tool `suggest_mode` của Engine Rust đã xoá ở T-035. Mode chỉ đọc (Plan/Ask): lõi từ chối mọi lệnh ghi kể cả khi model tự gọi (`askModeAllows`); chỉ đọc file, tìm kiếm, shell chỉ đọc (`read_only_shell`) và công cụ MCP có `readOnlyHint`. Sub-agent ghi file luôn đi qua permission + diff như agent chính. Mode được đồng bộ bằng `session.set_mode` trước mỗi `session.prompt`.

## Chọn AI (T-103.5)

- Chọn AI nằm **trong menu model** (T-139): cột trái của menu là danh sách AI theo danh sách của lõi (`ai.list`, T-367.3; tên sản phẩm, không dịch; dòng đang chọn nổi lên; nhiều AI thì cuộn), chỉ khi lõi chạy và đã có phiên (`onCli`). AI phải xác minh tài khoản có tam giác vàng (`triangle-alert`) thay chỗ hạn mức, rê đúng vào icon mới hiện lý do; vẫn chọn được (T-417). AI chưa đăng nhập (`signedOut`, T-437.2) cũng có tam giác đó và vẫn chọn được; mở menu thì hỏi lại trạng thái. Bấm AI khác thì menu **vẫn mở** để chọn model của AI đó. Tooltip: AI trả lời từ tin kế; AI mới nhận các lượt nó chưa thấy.
- Lựa chọn là của **chat** (`ChatThread.cli`, lưu cùng lịch sử; thiếu = Claude) và áp từ tin kế: Studio gửi `cli` trên mọi `session.prompt`; lõi đổi CLI giữa hai lượt và gửi phần chuyển giao (`docs/adapters/protocol.md` → Đổi AI giữa chat). CLI chưa cài hay không mở được → thẻ lỗi trong chat, lõi giữ CLI cũ.
- Đổi AI của chat thì model + effort về mặc định của AI mới (T-132, user chọn 2026-12-06): AI trùng với Settings → AI roles → **Writes the code** lấy model + effort ở đó, AI khác dùng model **Default** + Auto. Chat không nhớ lựa chọn cũ của từng AI. Ảnh và `vision`: mục **Paste an image**.
- **Một nguồn** (T-367.3): `renderer/ais.ts` giữ danh sách và tên cho cả Studio lẫn điện thoại (`aiName`, `aiCan`, `isGone`, `useAis`); không chỗ nào khác hỏi tên AI (`aiNames.test.ts`). Lõi chưa trả lời thì dùng ba AI có sẵn, và không AI nào bị coi là đã bỏ.
- **AI phải kiểm lại** (T-367.8: vừa lên phiên bản, bị tắt, hay chưa kiểm): cùng dải `GoneAiBar`, nhưng ghi lý do của lõi và có nút **Open in Settings** tới trang của AI đó, rồi mới tới **Switch to …**. Dải tự mất khi AI dùng được; đang giữ focus thì focus về ô nhập.
- **AI đã bỏ** (T-367.3): chat vẫn đọc được, còn tên cũ. Dải `GoneAiBar` trên ô nhập: **Demo AI is no longer in 5ilence. Pick another AI to go on with this chat.**, nút **Switch to …** cho từng AI. Không gửi được bằng đường nào (`whyNotSend` xét trước khi cắt lịch sử hay xoá ô nhập): nút gửi mờ, không có Retry, Continue, Compact. Reviewer đã bỏ vẫn còn dòng, kèm ghi chú. Mặc định chat mới có AI đã bỏ thì dùng AI lõi đưa ra (`usualPick`), lựa chọn đã lưu giữ nguyên.
- **AI chưa đăng nhập** (T-437.2): dải `SignInBar` trên ô nhập, **Codex is not signed in.** Có tài khoản đã cất dùng được thì có nút **Use <nhãn>** (tối đa 3; chỉ có một thì nó là nút chính), rồi **Sign in**; không có thì **Sign in** là nút chính.
  - Chỉ cảnh báo, không chặn gửi: user có thể vừa đăng nhập ở terminal. Lõi không chắc thì không có dải. Đang có dải này thì dải hết hạn mức ẩn, trừ chat đang chờ hạn mức.
  - **Sign in** bắt đầu đăng nhập đúng AI đó rồi mở Settings → Accounts, nơi duy nhất có các bước; đang có một lần đăng nhập mở sẵn thì chỉ mở Settings. Thêm xong phải bấm **Use**, ở Settings hoặc ở dải.
  - Hết cảnh báo không cần mở lại app: lõi báo `ai.changed`; đăng nhập hay đăng xuất ở nơi khác thì hỏi lại mỗi khi cửa sổ được chọn lại.
- **AI không nhận ảnh** (`features.images` thiếu): nút + mờ, dán hay kéo ảnh thì báo **… takes no pictures.**; ảnh có sẵn trong ô thì chặn gửi.
- Tên AI dưới câu trả lời (T-124): chỉ khi chat đã dùng hơn một AI, một dòng chữ nhỏ muted ngay dưới câu trả lời (`msg-ai-by`, `aiLabel.ts`). AI của lượt lấy từ tin user (`ChatLine.user.cli`, Studio ghi lúc gửi). Lượt cũ chưa ghi AI tính là Claude khi xét "chat có nhiều AI" nhưng không hiện tên (lịch sử T-103.5 có thể lẫn lượt Codex không ghi).

### Hết quota (T-103.7)

- Quota là của tài khoản, không phải của chat: lõi giữ một bảng cho **cả app**, mỗi tài khoản một dòng; Studio vẽ dòng của tài khoản đang dùng (T-418.3) (`ai.limits`, [protocol.md](../adapters/protocol.md); T-415.2), từ báo cáo của mọi chat và AI phụ; Studio chỉ vẽ (`renderer/quotaState.ts`, `quotaUse.ts`, đọc qua `switchOrder.ts::readLimits`). `exhausted` bật dấu hết; `ok`/`warning` tắt; qua `resets_at` thì tắt (hẹn giờ); một lượt của AI đó kết thúc `completed` tắt báo cáo cũ hơn lượt.
- AI của chat đang hết → dải `QuotaBar` ngay trên ô nhập (cùng khổ với dải worktree): **Claude usage limit reached · resets 3:00 PM** (không có giờ thì bỏ phần sau; quá 24 giờ thì kèm thứ), mỗi AI khác một nút, nút × ẩn tới báo cáo mới. Không chặn gửi, không tự đổi AI.
  - **Thứ tự nút** (T-415.2, `switchOrder.ts`): còn nhiều hạn mức đứng trước, ghi số còn lại (**Switch to Codex · 62% left**); rồi AI chưa rõ số; cuối cùng AI cũng đang hết, vẫn bấm được, ghi thêm `(also out · resets …)` / `(also out)`. Bỏ AI chưa cài, cần xác minh, chưa đăng nhập, hoặc không mở được trong 5 phút qua.
  - **Bấm:** chat đang chờ hạn mức (mục dưới) thì nút ghi **Continue with Codex · 62% left**: đổi AI và gửi "Continue where you stopped." ngay, bản nháp giữ nguyên. Chat không có lượt dở thì chỉ đổi AI như menu Chọn AI, không gửi.
- AI đang hết có tài khoản khác đã cất (T-227.2, `accounts.list`, đọc lại khi đóng Settings) → tối đa 3 nút **Use <nhãn>** đứng trước các nút đổi AI. Terminal và một tài khoản đã thêm là cùng một người (`shared.same`) thì không mời đổi qua lại: chung hạn mức (T-437.1). Bấm → `accounts.switch`: trong lúc đổi các nút đó tắt và ghi "Switching account…"; xong thì bỏ cờ hết quota của AI đó nên dải ẩn, user gửi lại; bị từ chối (vd chat khác đang chạy) thì ghi lý do ngay trong dải. Đổi trong Settings cũng bỏ cờ. Không tự đổi tài khoản.
  - Đăng nhập của terminal (agy, Claude) cũng là một nút khi không phải nó đang dùng, đứng cuối trong 3 nút (T-227.3, `otherAccounts`).
- Trong lúc AI của chat đang hết, thẻ lỗi không có nút Retry.

### Chat dừng vì hết hạn mức (T-415.1)

- Lõi quyết khi nào chạy tiếp (`limit_wait`, [protocol.md](../adapters/protocol.md)); Studio chỉ hiện. Dải `QuotaBar` của chat đó, khi không có lượt nào chạy:
  - Đang hẹn: **Claude usage limit reached · continues by itself at 3:02 PM**, nút **Try again**, **Cancel**, rồi các nút tài khoản và đổi AI như trên. Không có ×.
  - Không tự chạy: ghi giờ mở lại, kèm lý do nếu là Bypass, quá một ngày, hết nhiều lần liền hoặc tin có ảnh chưa tới AI. Không mở lại được chat: **Claude could not continue by itself: …**.
  - Hạn mức đã mở lại mà chat chưa chạy tiếp: **Claude stopped at its usage limit, which has reset since**.
  - Đã chọn AI khác: nút thành **Continue with Codex**.
  - Điện thoại đã chọn AI khác (T-415.5, `phonePick.ts`): chat đổi sang AI đó, model mặc định, cả khi trang mở lên sau; bản nháp giữ nguyên.
  - AI vừa chọn không mở được (chưa đăng nhập, chưa cài…): hẹn hết như với mọi tin mới; thẻ lỗi nói lý do, user chọn lại AI.
- **Try again** gửi "Continue where you stopped." như một tin bình thường, bản nháp giữ nguyên. Chỉ nổi bật khi hạn mức đã mở lại hoặc không rõ giờ (`limitText.ts::worthTrying`).
- Câu vừa gửi không nằm lại trong ô nhập (gửi lại là làm hai lần), trừ tin có ảnh mà AI chưa nhận.
- Tin 5ilence tự gửi có dòng nhỏ phía trên: **Sent by 5ilence when the usage limit reset**.
- Công tắc: Settings → General → **Continue by itself when a usage limit resets**, bật sẵn.
- Xoá chat thì hẹn bị huỷ ngay, không đợi hết giờ Undo.

### Vòng hạn mức (T-372.15)

- Ở đáy cột chat, cạnh Settings (`QuotaRing.tsx`, `renderer/quotaUse.ts`): phần trăm đã dùng của AI ở chat đang mở, theo **lần báo gần nhất** của nó; chú thích kèm giờ đặt lại. Bấm ra danh sách mọi AI.
- Màu dùng chung với menu model: dưới 75% xanh dương, từ 75% vàng, từ 90% và khi hết thì đỏ (`--usage-ok` / `--usage-warn` / `--usage-high`; xét theo số đã làm tròn đang hiện). Chưa báo, đã qua giờ đặt lại, hoặc báo không kèm số: vòng trống, không ghi số ("No recent report"). Hết mà không có số thì vòng đỏ, ghi "Limit reached". Báo không nói giờ đặt lại thì chỉ tin trong 5 giờ.
- Số nằm ở bảng hạn mức của lõi (**Hết quota**). Đổi tài khoản thì xoá số của AI đó. agy không tự báo số: lõi hỏi `agy usage` khi Studio mở, khi dải hết hạn mức hiện và sau lượt của agy, nhiều nhất 5 phút một lần.

### Lõi dừng (T-155)

- Tiến trình lõi thoát ngoài ý muốn → main báo ngay (`core_state`). Mọi lượt đang chạy kết thúc bằng thẻ lỗi **The core stopped during this turn.** (prompt trả về ô nhập như lỗi thường, rồi rời đi khi dải "bị ngắt" hiện, để không gửi trùng); mọi thẻ duyệt / câu hỏi biến mất (thuộc lõi đã chết).
- Dải `CoreBanner` ngay trên ô nhập (khổ như `QuotaBar`, icon đỏ, cả khi chưa mở chat):
  - Lõi đang tự khởi động lại (sau 1 s, tối đa 3 lần trong 10 phút): **The core stopped unexpectedly (exit code N). Restarting…**, không nút.
  - Hết lượt thử nhanh, hoặc lõi chưa từng lên (vẫn tự thử lại sau 1 phút, 5 phút rồi mỗi 15 phút, T-349; lõi chạy được 10 phút thì đếm lại từ đầu): **The core stopped (exit code N). Chats, files and settings need it.** / **The core is not running. Chats, files and settings need it (see Output).**, nút **Restart core** (mờ, chữ **Restarting…** khi đang chạy).
- Lõi lên lại → dải biến mất; model, giới hạn lượt, lịch sử ngoài nạp lại theo `coreOn`. Gửi tiếp vào chat cũ thì chat được mở lại (`reopen_session_id`). Lệnh bấm lúc lõi đang khởi động lại thì chờ, không báo lỗi.

### Chat bị ngắt giữa chừng (T-359)

- 5ilence biến mất giữa lượt (mất điện, app hay lõi chết, Quit) thì lần mở sau, chat đó có dải `CutOffBar` ngay trên ô nhập (khổ như `QuotaBar`, icon phích cắm vàng): **Interrupted: 5ilence closed before Claude finished.**, nút **Continue**. Không tự chạy tiếp: lệnh dở có thể chạy hai lần khi không ai trông.
- **Continue** gửi một tin user bình thường, "Continue where you stopped.", qua đúng đường gửi có sẵn (mở lại chat, chế độ quyền, model của chat). Bản nháp trong ô nhập giữ nguyên. Gõ tin khác cũng được; gửi tin nào thì dải cũng mất.
- Tin đầu tiên sau lượt bị ngắt, dù ai viết, mang thêm lời dặn của lõi mà chat không hiện (`cutOffNote`): xem trạng thái thật trước, đừng chạy lại lệnh không được phép xảy ra hai lần. Đây là lời dặn, không phải chốt chặn; luật quyền áp như mọi lượt.
- Phần AI đã nói mà Studio chưa kịp lưu được nối vào lượt cuối (`renderer/cutOff.ts` → `withMissing`); các bước đã hiện giữ nguyên. Câu có bí mật bị che thì không nối.
- Chat nào bị ngắt là do lõi trả (`session.cut_off`, hỏi mỗi khi lõi lên). Quá 14 ngày thì thôi báo.

## Model và Effort

Menu model là của **AI đang chọn trong chat** (T-132), mỗi AI danh sách riêng. Auto (chọn model theo việc), nguồn model (OpenRouter / Claude API / Claude CLI), API key và trần chi phí đã gỡ cùng Engine Rust.

- **Theo chat** (T-132): AI · model · effort lưu trên `ChatThread` (`cli`, `model`, `effort`; logic ở `renderer/chatPick.ts`), đổi ở chat này không đụng chat khác, giữ qua tải lại. Chat mới lấy Settings → AI roles → **Writes the code** (`prefs.newChatPick`, ban đầu Claude · Opus · Medium); chat lưu trước T-132 chưa có model/effort cũng lấy mặc định đó (Claude) hoặc mặc định của AI (Codex/agy). Chưa mở chat nào thì lựa chọn tạm (`draftPick`) thành của chat mới kế tiếp.
- **Danh sách**: `models.list {cli}` của lõi (`packages/core/src/models/catalog.ts`). Claude: có phiên Claude đang chạy thì lấy đúng danh sách Claude Code báo (`Query.supportedModels()`), chưa có thì dùng danh sách cố định Opus / Sonnet / Haiku / Fable; hỏi lại sau mỗi lượt của AI đó. Codex (`model/list`, ~2–5 giây) và agy (`configOptions` của một phiên tạm, ~5–15 giây) hỏi lần đầu chat dùng AI đó, lõi nhớ trong lần chạy. Đang hỏi → dòng **Loading models…** dưới dòng mặc định (T-140). Trả về rỗng (CLI chưa chạy kịp, chưa đăng nhập, lỗi) → chỉ còn dòng mặc định, và Studio hỏi lại khi chuyển sang AI đó hoặc mở lại menu (`chatPick.ts::needsModelList`; lõi thử lại CLI lỗi sau 1 phút). Không còn công tắc bật/tắt từng model.
- **Mặc định / Default** luôn là dòng đầu (icon ✦): không gửi model, CLI dùng model mặc định của nó; ghi như nhau cho mọi AI (T-367.3). Trong code giá trị này vẫn là `auto`.
- Id trong picker: alias giữ dạng cũ `claude-opus@cli` để lựa chọn đã lưu không mất; main đổi về alias (`opus`) trước khi gửi lõi (`toCoreModel` trong `main/coreRoute.ts`). Id khác (`sonnet[1m]`, id đầy đủ) đi nguyên.
- **Bố cục menu** (`components/ModelMenu.tsx`): rộng 520px, AI cột trái, model cột phải, Effort và Review ở chân; chiều cao cố định, từng cột tự cuộn. Cột chat còn dưới 440px (mở bảng công cụ bên phải) thì cột AI hẹp lại, dưới 340px thì AI nằm trên model. Chưa có phiên thì chỉ có cột model. Chọn AI hay effort thì menu vẫn mở, chọn model thì đóng; Esc đóng, kể cả khi đang gõ ở ô tìm.
- **Ô tìm** tìm trong model của **mọi AI** đã cài, theo tên model hoặc tên AI ("codex"), AI của chat đứng trước, mỗi dòng ghi tên AI. Danh sách AI nào chưa có thì hỏi lõi một lần khi bắt đầu gõ. Bấm model của AI khác là đổi cả AI lẫn model, effort về Auto.
- Menu model chỉ hiện tên model (`modelName`); tooltip khi rê chuột ghi mô tả ngắn. Dòng mặc định: model mặc định của chính AI đó (`cli.defaultTip`). Bên trái menu không đủ chỗ thì thẻ mô tả không hiện.
- Dòng **Review** dưới Effort (T-133, chỉ khi lõi bật): giá trị **Off** hoặc **n AI(s)**; mở submenu (`placeSubmenu`: `position: fixed`, bên phải menu nếu đủ chỗ, không thì bên trái, không bên nào đủ thì đè lên menu; Esc đóng) chứa `ReviewersEditor`: tối đa 3 dòng, mỗi dòng tên AI · chọn model (`models.list {cli}` của AI đó, không có dòng Default) · chọn effort (Auto + mức của model) · × xoá; **Add reviewer** thêm dòng tạm (chọn AI, chỉ AI cho chọn model, mặc định AI khác AI của chat), dòng chỉ vào danh sách khi đã chọn model; đủ 3 thì nút mờ. Dòng có model mà danh sách của AI đó (đã tải, không rỗng) không còn → hiện dưới dòng một cảnh báo "… no longer offers …" (T-187, `isStaleModel`); không tự đổi model. Danh sách lưu trên `ChatThread.reviewers` (`renderer/reviewers.ts`), gửi `reviewers` mỗi `session.prompt`; chat mới lấy Settings → **Reviews changes by itself**, chưa mở chat thì lựa chọn tạm thành của chat mới kế tiếp; chat lưu trước T-133 không có reviewer. Trigger thêm ` · Review n` khi có reviewer.
- Hàng **Effort** ở chân menu: các mức của model đang chọn (Claude: Low / Medium / High / Extra / Max; Codex: theo `model/list`; agy: Low / Medium / High / Extra), bấm một lần là đổi. Tooltip ghi **Recommended** ở `default_effort` (Medium) và "Highest usage" ở Max. Chưa chọn mức (`auto`) thì không gửi effort, ô `default_effort` nổi lên. Model không có mức nào thì ẩn hàng này.
- Trigger (T-139): một dòng **AI · model · effort**, vd `Claude · Opus 5.5 · Medium` (model rút gọn, bỏ tiền tố `Claude `; chưa có phiên thì không có phần AI; chưa chọn effort thì không có phần effort), màu `--text-primary`, cắt `…` khi cửa sổ hẹp, không co dưới 5rem và vòng gauge không bị đẩy mất (T-220); chevron `--text-muted`. Model không còn trong danh sách → về Mặc định; đổi model mà mức effort không hỗ trợ → về `auto`. Khoá cũ `silence.composer.pick.v1` (một lựa chọn chung cả app) không còn đọc.
- Mỗi `session.prompt` gửi `cli`, `model` (`""` = mặc định), `effort` của chat; main đổi id Claude (`toCoreModel`), id Codex/agy đi nguyên; lõi chỉ báo CLI khi khác lượt trước. Trước lượt: `session.set_mode` (cũng là chỗ phát hiện phiên lõi đã mất để mở lại).
- **Chi phí phiên này** trong panel Context Usage: cộng từ event `cost`, lưu theo thread (`localStorage` `silence.auto.spend.v1`, `autoConfig.ts`), còn sau reload.

## Nút +, nút gửi, vòng context

| Trạng thái | Icon |
| --- | --- |
| Ô trống | + · **mũi tên gửi** mờ (disabled) |
| Có chữ (`prompt.trim()`) hoặc có ảnh dán | + · **mũi tên gửi** |

Không có mic / waveform tới khi làm giọng nói (T-139). Vòng gauge context nằm cuối phải hàng cài đặt dưới ô.

- **Vòng gauge** = Show context usage, **không** phải Image. Theo AI sẽ nhận tin kế tiếp (AI đang chọn trong menu), kể cả khi AI đó chưa có lượt nào. Tooltip CSS (không native Windows): `Claude context · 6.2K / 1M (1%)`; chưa có số: `Codex context · no number yet`, không ghi 0%.
- **Context** = những gì phiên của một AI đang giữ trong cửa sổ của nó. Mỗi AI trong chat có phiên riêng nên có số riêng (T-343); **không cộng tổng** (nội dung chung nằm ở mọi phiên). Lấy từ `session.context` (`{ session_id }` → `{ ais }`, AI giữ chat đứng đầu); chat chưa mở lại trong lõi vẫn có số đã lưu.
  - Số luôn do CLI báo: Claude qua `getContextUsage`; Codex, agy báo sau mỗi lần gọi model (sự kiện `context` của adapter). Không ước lượng khi chưa có số, không hard-code cửa sổ.
  - Nhóm (`rows`): Claude đúng các hàng của `/context`, hàng có danh sách (file bộ nhớ, công cụ MCP, agent) bấm mở được. Codex, agy chỉ báo tổng, nên lõi tách hai phần có dấu `~`: prompt và công cụ của AI (đo ở lần gọi đầu của phiên, trừ ước lượng tin đầu) và tin nhắn (phần còn lại); phiên bắt đầu trước T-343 thì chỉ có tổng. Cách tính: `packages/core/src/sessions/contextMeter.ts`.
  - Lưu: bản ghi `context` trong `chat.jsonl` sau mỗi lượt; phiên của AI đó đổi (`link` mới hoặc rỗng) thì số cũ bỏ.
  - Màu: thường < 70% · `--warning` ≥ 70% · `--error` ≥ 90%, tính trên cửa sổ trừ phần AI chừa để tự tóm tắt (hàng `buffer`).
  - Làm mới khi đổi chat, mode, model, AI, khi lượt kết thúc, sau rewind và khi mở bảng (cả giữa lượt).
- **Bảng** (`ContextPanel.tsx`): mỗi AI đã có số một khối, AI đang chọn đứng đầu và mở sẵn, khối khác bấm để mở (kèm "as of turn n"). Khối: % · `used / window` · thanh màu · hàng theo cỡ, rồi phần chừa để tóm tắt và chỗ trống · hàng "Loaded only when needed" (không tính). Ghi chú cuối khối: Claude còn bao nhiêu tới lúc tự tóm tắt; Codex, agy: chỉ báo tổng.
- **Nén phiên** (T-344): nút "Compact" cuối khối của AI đang giữ chat, khi AI đó đã có số. AI tự nén phiên của nó (`session.compact`); tin nhắn trong chat và phiên của AI khác giữ nguyên, chat không có lượt mới. Đang nén: chat bận, nút ghi "Compacting…" (bảng đóng thì một dòng trên ô nhập), nút Dừng dùng được. Đang chạy lượt hoặc AI không nén được (`can_compact: false`): nút mờ kèm lý do, trường hợp sau chỉ sang Summarize. Xong hay dừng: báo cạnh nút; hỏng: hộp báo lỗi như Summarize. Không dùng dòng hệ thống trong chat: nó bị gấp vào chi tiết của lượt trước.
  - Số sau khi nén: Claude, Codex có ngay; agy "no number yet" tới lượt kế.
  - Tua lại hoặc fork từ một tin sau khi đã nén: AI mở phiên mới và nhận lại các lượt còn giữ, như chat nhiều AI.
- **Cache của chat** (T-387): phần chat mà nhà cung cấp AI còn giữ, tin kế đọc lại phần đó rẻ. Số từ lần gọi model cuối của chat (không tính agent con), lõi gửi trong `cache` của `session.context`. Không gọi model để biết.
  - Đăng nhập tài khoản khác ở terminal: lõi hỏi CLI ở phía sau mỗi khi Studio lấy context, không bắt Studio chờ. Thấy đổi thì lõi gửi `context.changed`, Studio lấy lại context (cả giữa lượt). Gửi tin trong lúc đang chờ số thì số vẫn hiện khi về.
  - Cuối khối trong bảng Context: Claude ghi còn bao nhiêu phút, hoặc đã hết và tin kế phải đọc lại bao nhiêu token. AI không nói thời hạn (Codex) thì ghi phần trăm lần gọi cuối đọc từ cache, không đếm ngược.
  - **Dải nhắc trên ô nhập** (`components/CacheBar.tsx`; luật ở `cacheNotice.ts`, chung với điện thoại): khi tin kế khiến AI đọc lại cả chat. Mỗi lúc một lý do: cache hết hạn (từ 150K token; nút **Summarize older messages…** tóm tắt các tin trước tin cuối, có hỏi trước), đổi tài khoản, đổi model (từ 50K; nút về model cũ). Không chặn gửi. Ẩn khi đang chạy lượt; chọn lại model cũ thì mất; × ẩn tới câu trả lời kế tiếp của chat đó.
  - Không nhắc khi đổi effort (cache không mất) và với AI không nói thời hạn. Chưa biết model mặc định của Claude là gì nên chuyển sang **Default** luôn coi là đổi model. Chưa đo nên chưa nhắc: bật/tắt máy chủ MCP, đổi sang AI khác.
- Enter xóa ô **ngay**. Nút gửi disable nếu chưa session/busy.
- Khi `busy`: nút gửi đổi thành nút **Dừng** (hình vuông, `aria-label="Stop"`) → `session.abort`; lõi ngắt CLI (`interrupt()`) và phát `done` (stop `interrupted`) thì tắt busy.

## Ảnh (dán, kéo-thả, chọn file)

- Ba cách thêm, cùng đi qua `addFiles` → `imagesFromFiles` (`pastedImages.ts`):
  - **Ctrl+V** vào textarea. Chữ dán vẫn như cũ; clipboard có ảnh thì không dán chữ kèm.
  - **Kéo-thả** ảnh vào khung composer (viền `--accent` khi đang kéo).
  - Bấm **+** (tooltip **Add images**) → hộp thoại chọn file, nhiều ảnh; không có menu (T-222).
- **Tự thu nhỏ:** cạnh dài > 2048px hoặc file > 5 MB → vẽ lại bằng canvas ở 2048px, ra PNG; vẫn > 5 MB → WebP 0.85. GIF giữ nguyên (animation) nên GIF > 5 MB vẫn bị từ chối; GIF cạnh > 2048px thành ảnh tĩnh, vì Claude siết cạnh ảnh khi một yêu cầu có hơn 20 ảnh, tính cả ảnh của tin cũ (T-372.16).
- Thumbnail 56px phía trên textarea (`components/ImageRow.tsx::DraftImages`): bấm để **phóng to** (lightbox), nút × ở góc để bỏ; nhiều ảnh thì xuống hàng, quá hai hàng thì hàng ảnh cuộn riêng.
- **Số của ảnh (T-372.16):** rê chuột hoặc focus vào hàng ảnh (ô nhập hoặc tin đã gửi) thì mọi ảnh trong hàng hiện số ở góc. Bấm số → chèn `[Image #n]` tại con trỏ của ô nhập. Số **nối tiếp cả chat**: tin 1 có 3 ảnh thì ảnh đầu của tin 2 là #4; ảnh từ điện thoại cũng tính.
  - Xoá ảnh chưa gửi: `[Image #n]` của nó biến mất, số sau nó lùi một, cả ở hàng ảnh lẫn trong chữ. Số của ảnh đã gửi trong chữ không đổi.
  - Tin điện thoại đi ra trong lúc đang soạn → số của bản nháp nhảy theo (`imageNumbers.ts::useDraftNumbers`).
  - Tin lỗi ở lại chat với số của nó; chữ và ảnh trả về ô nhận số kế tiếp. Ảnh user thêm trong lúc lượt chạy đứng sau ảnh của tin; ô đã có chữ khác thì không trả gì. Ghi chú ở thẻ duyệt nhắc ảnh nào trong ô thì ảnh trong ô đi cùng ghi chú. Tin bị từ chối vì chat đang bận thì không giữ số nào.
  - Rewind, Fork, Retry, Summarize from: ảnh của tin về ô với số tính lại từ chỗ cắt, nháp cũ xếp sau và đổi số theo (`backInBox`). Ảnh không còn giữ được thì `[Image #n]` của nó bị gỡ khỏi chữ, để ảnh thêm sau không bị hiểu nhầm.
  - Ảnh gửi trước T-372.16 không hiện số (AI chưa từng được báo số) nhưng vẫn được đếm.
- **Giới hạn:** 20 ảnh mỗi tin, 5 MB mỗi ảnh sau khi thu nhỏ, tổng 15 MB, PNG/JPEG/GIF/WebP. Vượt thì giữ các ảnh đầu còn vừa, dòng `composer-hint` nêu lý do và tên ảnh không thêm được. Rewind ghép ảnh của tin với nháp mà quá giới hạn → giữ hết, khoá nút gửi và nói phải bỏ mấy ảnh. Đang đọc ảnh → "Adding images…", khoá nút gửi. Khai ở `renderer/pastedImages.ts`, lõi kiểm lại và **từ chối** kèm lý do, không cắt bớt (`packages/core/src/sessions/images.ts`). Điện thoại: 4 ảnh (`remote/images.ts`).
- Không kiểm phiên bản protocol trước khi gửi ảnh: lõi luôn nhận `images`.
- Gửi: `session.prompt` thêm `images: string[]` (`data:image/...;base64,...`). Chỉ có ảnh, không chữ vẫn gửi được (T-342): AI nhận chữ thay thế `[Image #1]`, `[Image #2]`… như khi dán ảnh ở CLI gốc (`promptText`, `sessions/promptText.ts`), vì API từ chối khối chữ rỗng; `chat.jsonl` và khung chat giữ chữ rỗng. Chat mở đầu bằng tin chỉ có ảnh thì lấy tên tạm từ tin có chữ đầu tiên. Xoá ảnh cùng lúc với xoá ô; RPC lỗi thì trả lại cả chữ lẫn ảnh. Retry chỉ gửi lại chữ.
- Model không đọc được ảnh (`vision: false` trong `models.list`), của AI nào cũng vậy (T-332) → hint "`<model>` cannot read images. Remove them or pick another model.", Enter/nút gửi bị chặn. Có nút **Use the default model** khi đang chọn một model và model mặc định đọc được ảnh. Chưa chọn model thì xét model mặc định của AI đó (`is_default`). Danh sách chưa tải xong thì gửi được, lõi hỏi lại CLI (`refusesImages`) và từ chối tin kèm lý do.
- Lõi chuyển ảnh thành khối `image` base64 gửi CLI cùng tin (`session.prompt` → `parseImages`, `startTurn`; mỗi CLI một dạng: `backends/<cli>/index.ts`). AI mới vào chat chỉ được báo là lượt cũ có ảnh số mấy, không nhận lại ảnh; nhật ký chỉ ghi số lượng và số đầu. Gauge lấy số của Claude nên không tự tính ảnh.
- **AI biết số:** Studio gửi `image_from`; sau chữ của user, lõi thêm `Attached to this message, in this order: [Image #4], [Image #5]` (không hiện trong khung chat). Lõi giữ số trong bản ghi `user` (`image_from`). Số Studio gửi đã bị tin khác lấy → lõi cấp số kế tiếp, sửa chữ, và báo `images_numbered` để dòng trên màn hình khớp.
- Bong bóng tin user hiện ảnh (tối đa 220×160; từ 4 ảnh trở lên thì ô vuông 96px), bấm để phóng to (`ImageRow.tsx::SentImages`).
- **Lịch sử:** `silence.chat.history` (localStorage) không lưu base64, chỉ `imageIds` + `imageCount`. Ảnh nằm trong IndexedDB `silence-images` (`imageStore.ts`, key = SHA-256 của data URL). Mở lại thread → điền ảnh từ IndexedDB; không còn → "N ảnh (không lưu trong lịch sử)". Mở app → xoá ảnh không thread nào trỏ tới. Lịch sử ghi trễ (~800 ms sau lần đổi cuối, `flushHistory` trong `App.tsx`) vì `threads` đổi theo từng token khi stream; ẩn hoặc đóng cửa sổ thì ghi ngay.

## Lightbox (`ImageLightbox.tsx`)

- Overlay toàn màn hình, nền tối. Đóng: Esc, click nền, nút ×; đóng thì focus về ảnh đã bấm.
- Nhiều ảnh trong cùng tin/composer: ←/→ (phím hoặc nút hai bên), đếm `2 / 3`.
- Click ảnh: vừa khung ↔ kích thước thật (cuộn khi lớn hơn khung).
- **Copy:** ảnh PNG vào clipboard (ảnh khác vẽ lại ra PNG). **Lưu:** hộp thoại lưu của Electron, tên `5ilence-image-<n>.<ext>`. Kết quả copy hiện ngay trên thanh lightbox.
