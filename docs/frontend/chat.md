---
description: Hợp đồng UI hội thoại — cấu trúc một lượt, câu trả lời Markdown, thought, bước, lỗi, thẻ diff, code block, link file.
type: spec
code:
  - apps/studio/src/renderer/components/ChatPane.tsx
  - apps/studio/src/renderer/components/MessageMenu.tsx
  - apps/studio/src/renderer/messageMenu.ts
  - apps/studio/src/renderer/components/RewindDialog.tsx
  - apps/studio/src/renderer/components/SummarizeDialog.tsx
  - apps/studio/src/renderer/rewindPlan.ts
  - apps/studio/src/renderer/components/MarkdownMessage.tsx
  - apps/studio/src/renderer/components/CodeView.tsx
  - apps/studio/src/renderer/components/DiffCard.tsx
  - apps/studio/src/renderer/components/ImageLightbox.tsx
  - apps/studio/src/renderer/components/WorkspaceImage.tsx
  - apps/studio/src/renderer/components/VisualBlock.tsx
  - apps/studio/src/renderer/workspaceImages.ts
  - apps/studio/src/renderer/syntax.ts
---
# Hội thoại (ChatPane)

Trung tâm là thảo luận user ↔ AI. Bám Cursor: bubble user → **Worked for** (Thought + **Explored** + bước) → chữ AI → chân tin nhắn.

Nhãn trong file này ghi bản tiếng Anh; UI hiện theo ngôn ngữ đã chọn ([i18n.md](i18n.md)).

## Cấu trúc một lượt (Cursor-like)

```
[1] User bubble
[2] Agent meta
      summary: Worked for 21s | Working…
      body:
        Thought 3s ▾                                 ← một nhãn; mở = full thinking
          <toàn bộ reasoning stream>
        Explored 2 files, 4 searches · Edited 1 file · Ran 2 commands ▾   ← ẩn nếu không có activity
          Reading STATE.md
        chat → claude-haiku                          ← route muted, không pill
        Checkpoint · 3 files                         ← chỉ thông tin, không còn nút Restore (T-103.14)
[3] AI text
[4] Footer: Copy · Fork Chat                         ← không hiện thời gian tin nhắn
[5] Danh sách bước, rồi các thẻ báo của lượt          ← chỉ khi AI có gửi (status.md → Danh sách bước)
[6] Nút trả lời nhanh                                ← chỉ dưới lượt cuối, khi AI có gửi
```

- **User bubble có ảnh** (dán / kéo-thả / chọn file ở composer): ảnh nằm trên chữ, bấm để mở lightbox; rê chuột vào hàng ảnh thì hiện số, bấm số để nhắc ảnh đó trong ô nhập. Chi tiết: mục "Ảnh" và "Lightbox" trong `composer.md`.

## Câu trả lời AI (Markdown-first)

- **Nguồn sự thật:** mọi `ChatLine` loại `token` trong lượt → `Turn.ai.text` (chuỗi gốc từ model). Mỗi dòng `token` là một đoạn (lúc stream, chữ nối vào dòng `token` cuối; dòng mới nghĩa là có tool, suy nghĩ, vòng kiểm hay review xen giữa), ghép bằng một dòng trống, bỏ đoạn chỉ có khoảng trắng (`replyText.ts::addReplyBlock`, T-126). Copy Markdown và tiêu đề chat ghép cùng cách.
- **Quy ước format:** system prompt có sẵn của từng CLI (Claude Code, Codex, agy) đã bảo model viết Markdown; lõi chỉ nối thêm `chatSystem` (`packages/core/src/delegate/delegate.ts`): lời dặn cho ba công cụ của lõi: `delegate`, `update_steps` và `suggest_replies` (`current_account` chỉ có mô tả của chính nó).
- **Hiển thị:** `components/MarkdownMessage.tsx` (`react-markdown` + `remark-gfm`: đậm/nghiêng, danh sách, bảng, task list, code fence). Streaming: fence chưa đóng vẫn ra khối code.
- **An toàn:** không `rehype-raw` (HTML thô hiện như chữ, không thành phần tử); `javascript:`/`data:`/`file:` không thành link; **ảnh từ xa bị chặn** (URL ảnh là kênh rò rỉ dữ liệu khi model bị prompt-injection); link `http(s)` mở trình duyệt ngoài qua `window.silence.openExternal` (main kiểm lại scheme, từ chối URL kèm user:pass). Main chặn `will-navigate`/`window.open`, link không bao giờ thay giao diện app (`src/main/safeUrl.ts`).
- **Ảnh trong workspace:** `![alt](out/cat.png)` với đường dẫn tương đối (không `..`, không ổ đĩa) → đọc qua lõi `fs.read_image` (`packages/core/src/fs/workspaceFs.ts::readImage`: chỉ trong workspace, ≤ 5 MB, png/jpg/gif/webp/svg) và hiện tại chỗ (tối đa 480×320); lỗi → `[không mở được ảnh …]`. Link `[x](path)` tương đối thành chip mở file như `` `path` ``.
- **Hình minh hoạ (` ```svg `)** (`VisualBlock`): user bảo "vẽ… hiển thị ở đây" → agent trả một khối ` ```svg ` (lõi không có prompt nào xin khối ` ```svg `, nên nó chỉ hiện khi model tự viết; giữ lại theo quyết định ở T-251. Hình đẹp nhất khi: tự chứa, có `viewBox` và `<title>`, không script/foreignObject/tài nguyên ngoài; sơ đồ nền trong suốt, tranh nền kín bo góc, không chữ trong tranh). App vẽ thành hình **không header** (hình là trọng tâm, như ảnh trong app ảnh): `<title>` làm caption chữ nhỏ mờ dưới hình (không có `<title>` thì không caption; `alt` = "Illustration"). Mã SVG **không hiện mặc định**: menu **⋯** trên thanh thao tác có **Copy SVG code** (báo "SVG code copied") và **Xem mã / Ẩn mã** — ngăn mã mở **bên dưới** hình (cao ≤ 240px, tự xuống dòng, có Copy), hình vẫn giữ chỗ. Bấm hình → lightbox (Copy = PNG 2x; Lưu **PNG** 2x theo `viewBox` hoặc **SVG** gốc); không có nút phóng to riêng. Hình cao tối đa 400px, bề rộng tính từ tỉ lệ `viewBox`. Tranh nền kín (hình vẽ đầu tiên là `<rect>` phủ cả `viewBox`) → khối co theo hình, hình sát mép, bo góc, không nền; sơ đồ → nền nhạt full, bo góc, hình có lề 16px. Hiện bằng `<img src="data:image/svg+xml…">` nên SVG không chạy script, không tải gì ngoài. Đang stream (chưa có `</svg>`) → ô chờ "Drawing…" kèm số KB đã nhận, đúng tỉ lệ `viewBox` ngay khi đọc được (chat không nhảy khi hình hiện), không đổ mã ra chat; trả lời xong mà SVG cụt → hiện mã; SVG hỏng → dòng ghi chú "The SVG could not be drawn; showing code." rồi khối mã. Không tạo file.
- **Thao tác trên ảnh (`ImageFrame`)** — mọi ảnh trong chat (hình SVG, ảnh workspace tại chỗ và ở dải ảnh, ảnh user dán): hover / focus hiện **một cụm nút liền** (pill tối mờ, `role="toolbar"`) ở góc phải trên, thứ tự **Edit** (icon bút; chỉ khi chỗ gọi cho phép) → **Copy as image** → **Tải** → **⋯** (chỉ khi chỗ gọi truyền mục, vd. mã SVG). Không nút nào khác đè lên ảnh. Menu mở thì cụm nút giữ hiện; Esc đóng menu; thông báo ngắn ("Could not copy", "SVG code copied") hiện góc trái trên. **Tải** (SVG: menu có icon tải **Download as PNG** — nét 2x — / **Download as SVG**) và **Copy as image** (chỉ icon; copy xong icon Copy chuyển mượt sang icon ✓ khoảng 1,8 giây rồi trở lại, thanh nút giữ hiện trong lúc đó, tooltip "Copied"; bấm dồn khi lần trước chưa xong thì dùng chung lần đó, PNG đã vẽ được nhớ cho vài ảnh gần nhất; lỗi thì hiện "Could not copy". PNG; SVG vẽ lại 2x; ghi clipboard từ main qua IPC `silence-copy-image`, chỉ nhận PNG ≤ 32 MB; data URL giải mã tại chỗ bằng `dataUrlToBlob`, không `fetch` vì CSP `connect-src` chặn `data:` — Clipboard API của trang chỉ là dự phòng khi chạy ngoài app). Bấm ảnh vẫn phóng to; lightbox cũng có nút **Edit**. Ảnh của câu trả lời đang stream chưa có Chỉnh sửa.
- **Tên file khi tải (`fileNameFor`)** — ảnh workspace giữ tên file thật; hình SVG dùng tên model đặt ở `data-filename` trên thẻ `<svg>` (từng do prompt `SYSTEM` của Engine Rust yêu cầu: tiếng Anh, kebab-case; nay chỉ có khi model tự thêm); thiếu thì lấy `<title>`; vẫn không có thì `image-<n>`. Renderer luôn chuẩn hoá (`slugFileName`): chữ thường, bỏ dấu tiếng Việt, từ nối bằng `-`, không dấu cách / ký tự đặc biệt, ≤ 60 ký tự; đuôi theo định dạng thật (hoặc định dạng xuất, vd. SVG → `.png`). Ảnh đã đánh dấu trong trình chỉnh sửa thêm hậu tố `-annotated`.
- **Trình chỉnh sửa ảnh (`ImageEditor`)** — toàn màn hình, nền tối. Trên: ← đóng (có đánh dấu thì hỏi "Bỏ các đánh dấu chưa dùng?"), Hoàn tác / Làm lại, Copy, Tải PNG đã đánh dấu, nút chính **Send to agent**. Dưới: 7 màu (đỏ mặc định; đổi màu khi đang chọn một dấu thì đổi luôn dấu đó) và công cụ **Sketch**, **Text**, **Khung**, **Arrow**, **Comments** (ghim số + ô ghi chú ở cột phải); **Remove background** / **Erase object** hiện nhưng disabled, ghi "not wired yet" (chưa có model sửa ảnh). Phím: Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y, Delete xoá dấu đang chọn, Esc. Dấu lưu theo toạ độ ảnh gốc (SVG: đơn vị `viewBox`). **Send to agent** = ghép ảnh + dấu thành PNG (SVG vẽ 2x, cạnh ≤ 2048), đính vào composer qua đường ảnh dán (`imagesFromFiles`, tối đa 4 ảnh) và điền sẵn `Sửa hình "<tiêu đề>" theo chỗ đánh dấu trong ảnh đính kèm:` kèm danh sách ghim `1. (x=…, y=… theo viewBox): <ghi chú>`; **không tự gửi**. Model không có vision → Composer đã cảnh báo.
- **Dải ảnh dưới câu trả lời** (`ImageRefStrip`): ảnh workspace mà câu trả lời nhắc tới (chip, link, chữ trơn; bỏ ảnh đã nhúng; tối đa 4), mỗi ảnh có tên file dưới. Chỉ hiện khi lượt đã xong; ảnh chưa có trên đĩa (đang chờ Apply) thì bỏ qua. Bấm → lightbox (Copy / Lưu).
- **Mở file ảnh** (chip, menu Files, panel Review): ảnh mở bằng lightbox, không đọc như chữ.
- **Chip file:** inline code dạng `path`, `path:line` (đường dẫn tương đối, không `..`, không ổ đĩa) thành chip bấm mở file trong workspace; có `:line` thì khung xem đặt con trỏ và cuộn tới dòng đó (bấm lại thì cuộn lại; đang hiện diff của file đó thì mở hết vùng không đổi). Link `[x](path:line)` và đầu code block có `path:line` cũng vậy.
- **Copy Message:** `clipboard.writeText(ai.text)` — nguyên nguồn; không gồm Thought, Explored, tool details, checkpoint, route, timestamp.
- **Copy UX (Cursor-like):** hover tooltip “Copy Message”; sau khi copy, icon → check ~2s; toast góc dưới trái “Message copied to clipboard”.
- **Tách kênh:** tool / thinking / plan / diff / permission là event protocol riêng, không lẫn vào Copy.
- Roadmap tiếp: `docs/frontend/chat-markdown-roadmap.md`.

## Gợi ý đổi mode (Ask → Agent)

- Chỉ còn gợi ý **trước khi gửi**: đang ở Ask mà câu có động từ sửa (`looksLikeEditRequest`, `renderer/modes.ts`) → dòng nhỏ trên ô nhập "Đang ở Ask (chỉ đọc) … **Send with Agent**". Không chặn gửi. (Thẻ "Chuyển sang Agent và thực hiện" dưới câu trả lời, của Engine Rust, đã gỡ ở T-249: lõi TS không bao giờ gửi event `mode_suggestion`.)
- Dòng route trong meta của lượt có nhãn mode: `Ask · chat → model`.
- Ngôn ngữ trả lời theo tin nhắn user; code nhắc kèm `path:line` (`SYSTEM`).

## Tiêu đề thread và lịch sử

- Chat chưa gửi tin nào chưa vào lịch sử. New Agent khi đang ở chat trống thì dùng lại chat đó. Chat đã gửi tin rồi tua lại hết (Rewind) vẫn là chat đã dùng (`ChatThread.started`, T-156): vẫn ở lịch sử, đóng tab rồi mở lại được (còn "Undo rewind"), New Agent không dùng lại nó, công tắc worktree không hiện lại.
- Tiêu đề tạm (`titleSource: "auto"`): 80 ký tự đầu của tin user (`titleFrom`; trước T-372.3 là 48, tên cũ bị cắt như vậy được nối lại khi mở app), **viết hoa chữ đầu** (cả chữ có dấu: "sửa" → "Sửa"), phần còn lại giữ nguyên.
- Chat chưa có tin nào: không vào lịch sử/Search (`ChatHistoryPanel` lọc `lines.length > 0`). Tạo thread mới thì bỏ các thread trống cũ.
- **Search tìm cả trong tin nhắn** (T-180, T-372.15; hộp Search: `layout.md` → Quick open). Khi lõi chạy và từ khoá ≥ 2 ký tự, chờ 250 ms sau phím cuối rồi gọi `session.search` với mọi chat đã bắt đầu (kể cả lưu trữ; câu trả lời cho từ khoá cũ bị bỏ). Kết quả hiện ở nhóm **In messages** dưới Chats và Commands: tên chat, nhãn Archived, nhãn `You` / `AI`, tên dự án, đoạn trích (tối đa 3 dòng) với chỗ khớp trong `<mark>`; đoạn trích của AI không có ký hiệu Markdown (`**`, `` ` ``, `#`, link chỉ còn chữ), đọc như trong chat. Trạng thái: "Searching messages…", "Couldn't search messages", "Showing the first 50 matches"; không nhóm nào có gì thì "Nothing matches". Khớp cả cụm, không phân biệt hoa thường và dấu ("sua loi" khớp "Sửa lỗi"); không tìm output tool, tóm tắt, phiên Claude desktop/terminal. Bấm một hit = mở chat đó (chat lưu trữ được bỏ lưu trữ), rồi `ChatPane` cuộn một lần tới lượt của tin user số `msg`, đưa đoạn chữ chứa từ khoá vào giữa màn hình và viền copper lượt đó ~2 s (`search-hit`); không thấy trong lượt đó thì tìm cả chat. Logic: `renderer/chatSearch.ts`, `useMessageSearch.ts`; lõi: `packages/core/src/store/chatSearch.ts`.
- **Chat trên lõi TS** (T-032.1): Claude tự đặt tên mọi phiên (như trong terminal), nên `chat.title` của chat lõi được main chuyển thành `session.title` — lõi đọc tên Claude (`getSessionInfo`: `customTitle`, hoặc `summary` khi khác câu đầu), không gọi model, hỏi lại tối đa 3 lần cách 3 s; chưa có tên → `{ title: "" }`, giữ tên tạm. Mọi chat lấy tên này; Settings không còn công tắc tự đặt tên chat (gỡ ở T-251 vì không còn tác dụng).
- Đổi tên tay: double-click tiêu đề trong lịch sử → Enter lưu, Esc huỷ → `titleSource: "user"`; AI không ghi đè. Chat lõi: renderer gọi thêm `session.rename` → lõi `renameSession` của Claude (cùng tên trong `claude --resume`); chat chưa có lượt nào → `{ synced: false }`, chỉ đổi trong Studio; lỗi → `[warn]` Output. `session.rename` luôn sang lõi (kể cả chat của lần chạy trước): lõi tra event log.
- **Mở lại chat lõi sau khi tắt app** (T-032.2): gửi tin vào chat cũ → `unknown session` → renderer gọi `session.create { reopen_session_id: <id cũ> }`. Lõi đọc event log: giữ id, chạy ở đúng thư mục cũ (Claude lưu phiên theo thư mục; worktree cũ cũng vậy, không tách worktree mới), resume phiên Claude cũ → Claude nhớ hội thoại, `claude --resume` vẫn một phiên, lịch sử vẫn một dòng. Chat khác đang chạy cùng thư mục → vẫn mở lại ở đó (như Claude Code desktop: thư mục chốt lúc tạo chat), `shared_with_running` → `[warn]` Output. Thư mục cũ đã mất → phiên mới như trước, `reopened: false` → `[warn]` Output. Chat đã tách worktree thì mở lại vẫn có khối worktree ở cột chi tiết (gộp, bỏ): lõi dựng lại từ thư mục worktree (`restoreWorktree`) và bản ghi audit `worktree.create` (T-166).
- Fork: giữ tiền tố `Fork · `; cha đã có tiêu đề chốt thì fork dùng lại, không gọi `chat.title`.
- Lượt đầu lỗi (chưa có trả lời) thì không gọi `chat.title`, tên tạm giữ nguyên; `session.title` lỗi hoặc trả rỗng cũng giữ tên tạm. Hạn chế đã biết: mở lại app sẽ hỏi lại cho thread còn ở tên tạm. Việc chưa làm: lược bớt từ đệm ("giúp tôi", "please") ở tên tạm.
- Protocol: renderer vẫn gọi `chat.title` (`ChatTitleParams` → `{ title }`, tên từ thời Engine; lõi chỉ nhận `session_id`) và main đổi thành `session.title`; bản Engine Rust đã xoá ở T-035. Lõi: `session.title`, `session.rename` (`SessionRenameParams`), `session.archive` (`SessionArchiveParams`, T-032.5) trong `packages/core/src/sessions/manager.ts`; định tuyến ở `apps/studio/src/main/coreRoute.ts`.

## Fork Chat

- Nút Fork cạnh Copy trên tin AI đã xong (`!live`); disable khi `busy`.
- Tạo thread mới: `lines` cắt từ đầu → hết turn đó; title `Fork · …`; `forkedFromId` = thread gốc.
- Chat fork chép AI · model · effort và danh sách AI review của chat gốc (`chatPick.ts::forkPick`, T-137), không lấy mặc định chat mới; session CLI của fork cũng khởi động bằng model đó.
- Session mới tạo bằng `session.fork` (protocol 0.1.16): lõi fork phiên của CLI (Claude: `forkSession`) cắt đúng chỗ UI cắt, nên model thấy hội thoại trước đó; xem `docs/adapters/claude-sdk.md` → Rewind, fork.
- Chat gốc của lần chạy trước chưa mở trong lõi (`unknown session`) → Studio mở lại nó một lần, trong dự án của nó, rồi mới tách (`renderer/forkSession.ts`, T-383). Mở lại với `only_reopen`: thư mục không còn (vd đã Discard worktree) hay lõi không còn chat đó thì lõi **báo lỗi, không tạo chat thay chỗ**, nên PR đang gắn ở lại với chat gốc.
- Không mang hội thoại theo được (chat gốc không mở lại được, mở lại hay tách bị lỗi) → chat mới có đủ tin trên màn hình nhưng AI không có chúng: dòng ngay trên ô soạn tin (mất khi gửi tin kế, cũng ghi Output) nói `app.forkForgot`: "Claude does not have the messages above: they could not be carried into this fork. Tell it again what it needs to know." Chat mới không có tin nào (tách từ tin đầu) thì không hiện.
- Thread gốc không đổi; không revert file workspace (khác Rewind có trả code).
- Bấm **Cancel** ở thẻ duyệt cấu hình repo (lúc tách hay lúc mở lại chat gốc) → dừng hẳn, không tạo chat nào.
- AI treo lúc nhân bản: xem **Màn hình và lõi luôn cùng số tin**.

## Màn hình và lõi luôn cùng số tin (T-381)

Studio và `chat.jsonl` của lõi nên có cùng các tin, nhưng màn hình có thể giữ tin mà lõi không có: bị từ chối vì chat đang bận, lỗi trước khi tới lõi, bấm Stop lúc còn xếp hàng, tin của phiên ngoài. Vì vậy Rewind, Restore code, Fork, Summarize gửi **mọi tin đang hiện** và vị trí tin được chọn (`messageMenu.ts` → `cutParams`: `shown`, `pick`), lõi tự tìm tin đó trong chat của nó (T-405, `packages/core/src/sessions/locate.ts`):

- Mọi cách ghép ra cùng một chỗ → cắt đúng tin đó. Không ghép được, hoặc nhiều tin giống hệt nhau nên không chắc → **từ chối, không đổi gì**, hộp báo `app.whichMessage`.
- Tin Studio biết chắc chưa tới lõi mang dấu `unsent` (`markUnsent` trong `send`), nên gửi lại đúng chữ đó vẫn phân biệt được. Tin không có giờ gửi (`at`) là của phiên ngoài (`outside`).
- Claude: lõi tìm tin đó trong transcript của Claude, bỏ qua các dòng không phải tin trong chat (ghi chú khi bấm Stop, tin gõ ở terminal). Không chắc chỗ thì chat vẫn cắt đúng và Claude mở phiên mới, được kể lại các tin đã giữ; riêng chat có tin cũ mà lõi không có thì từ chối.
- Chọn một tin chưa từng gửi được, sau nó lõi không có tin nào → chỉ màn hình bỏ tin; AI không bị đụng tới.

- **AI treo hoặc không khởi động được khi Rewind / Fork:** lõi chờ mỗi việc của AI tối đa 30 giây, rồi màn khoá (`BusyVeil`) mở. Chat **vẫn được cắt / chép** như user muốn; phiên của AI đó bị bỏ, và dòng ngay trên ô soạn tin (chỗ của **Undo rewind**, mất khi gửi tin kế; cũng ghi Output) nói `app.aiLost`: "Claude could not go on in its session: …. Your next message starts a new one, with the messages above." Lõi không đọc được chat đúng hạn → không cắt gì, hộp báo lỗi.
- **Không có việc cắt đến muộn:** `chat.jsonl` hoặc đã cắt, hoặc chưa; bản ghi `rewind` ghi cùng một lần với việc cắt. AI trả lời sau hạn thì bị đóng và không ghi gì vào chat.
- **Đối chiếu với lõi** (`renderer/coreSync.ts` → `syncLines`, gọi từ `App.tsx` → `syncWithCore`, RPC `session.sync`): mỗi khi lõi lên, khi trang tải lại, và sau một lần Rewind lỗi. Lõi đang cắt hay đang chép thì trả lời sau khi xong.
  - Bỏ các tin bị một lần Rewind cắt (gửi trước lần đó và nằm sau phần giữ lại); thêm tin và phần trả lời còn thiếu ở cuối; các bước đã hiện giữ nguyên. Tin thêm vào không có các bước của AI.
  - Lần đối chiếu đầu của một trang: tin gửi từ lúc trang mở (kể cả khi lõi chưa lên) nằm dưới các tin lấy lại.
  - Tin trên màn hình khác tin của lõi (chat có từ trước `chat.jsonl`, chat từ bên ngoài) → để nguyên, không đoán.
- **Mất điện, app bị giết:** Chromium hoãn ghi `localStorage` xuống đĩa (đo được hơn 16 giây), nên danh sách chat lưu ở đó có thể cũ hoặc trống. Studio lưu kèm mốc `silence.chat.savedAt` và hỏi lõi mọi chat có ghi từ 5 phút trước mốc đó; chat thiếu hẳn được thêm lại (tối đa 50, mới nhất trước), chưa mở chat nào thì mở chat mới nhất. Chat vừa xoá không quay lại (`silence.chat.removed`; Undo hoặc điện thoại nhắn vào thì bỏ dấu). Không lấy lại được: ghim, AI đang chọn cho tin kế, bản nháp, chat có thư mục không còn.

## Menu chuột phải trên tin nhắn

Chuột phải vào bubble user hoặc câu trả lời AI → `MessageMenu` (cùng kiểu menu ⋯ ở lịch sử: `fixed` theo con trỏ, lật khi sát mép, Esc / click ngoài / mất focus đóng, ↑↓ di chuyển, chữ cái chạy mục). Bàn phím: focus bubble user (Tab) rồi **Shift+F10** hoặc phím Menu.

| Mục | Phím | Tin user | Câu trả lời AI | Làm gì |
| --- | --- | --- | --- | --- |
| Copy phần đã chọn | | ✓ | ✓ | Chỉ hiện khi đang bôi đen chữ trong tin đó |
| Copy message | C | ✓ | ✓ | Tin user: nguyên văn. Câu trả lời AI: chữ thuần (`stripMarkdown`): bỏ markup, giữ nguyên code block và code inline (`__init__` không bị mất gạch dưới), ký tự escape `\*` ra `*`, quote lồng, autolink `<url>`, fence dài chứa fence ngắn; bảng → tab |
| Copy message as Markdown | M | | ✓ | Nguồn gốc (như nút Copy ở chân tin AI). Tin user không có mục này (Copy đã là nguyên văn) |
| Attach message as context | A | ✓ | ✓ | Chèn trích dẫn `> …` vào composer, dưới bản nháp đang có; không gửi |
| Retry | T | ✓ (lượt cuối đã có trả lời / lỗi) | | Bỏ câu trả lời, gửi lại đúng tin user kèm ảnh của nó. Ảnh đã mất khỏi bộ nhớ (chỉ còn số đếm) → gửi không ảnh, mô tả phụ nói trước. Tin chỉ có ảnh vẫn Retry được |
| Rewind to here | R | ✓ | | Mô tả phụ; hộp `RewindDialog` (nêu số tin bị bỏ, ô "Also restore code", focus sẵn ở Cancel); xem **Rewind và trả code** |
| Restore code to here | O | ✓ | | Chỉ trả file về trước tin này, hội thoại giữ nguyên (T-103.14); cùng hộp `RewindDialog` |
| Summarize from here | | ✓ | | Thay tin này và mọi tin sau bằng bản tóm tắt (T-103.13); hộp `SummarizeDialog`; xem **Tóm tắt từ đây / tới đây** |
| Summarize up to here | | ✓ (không phải tin đầu) | | Thay các tin trước tin này bằng bản tóm tắt, giữ tin này và sau |
| Fork from here | F | ✓ | | Mô tả phụ; tạo chat mới |
| Fork chat | F | | ✓ | Như nút Fork ở chân tin |

**Tin của user** (`UserMessage`, kiểu Claude Code): bong bóng **căn phải**, rộng theo nội dung (≤ 85%, ≤ 720px), bo 14px; ảnh dán nằm **trên** bong bóng, cũng căn phải. Tin cao quá 280px thì thu gọn (mờ dần ở đáy) với nút **Xem thêm / Thu gọn**. **Hàng ngay dưới bong bóng**, căn phải (như Claude): **giờ gửi** rồi nhóm nút. **Mặc định ẩn cả hàng** (giờ lẫn nút), rê chuột / focus vào tin mới hiện; giữ chỗ sẵn nên không nhảy layout; đang ở trạng thái "Copied" thì giữ hiện; màn hình cảm ứng luôn hiện. Chân câu trả lời AI (Copy · Fork · giờ) cũng vậy: ẩn, rê / focus vào câu trả lời mới hiện. Nút theo thứ tự **Fork from here** · **Rewind to here** (↺; hộp xác nhận rồi đưa tin về composer để sửa) · **Restore code to here** (chỉ trả file, T-103.14) · **Retry** (chỉ lượt cuối đã có trả lời hoặc lỗi) · **Copy** (icon đổi sang ✓ khoảng 1,8 giây). Tooltip kiểu Claude, hiện **phía trên** nút: tiêu đề đậm + một dòng mô tả (`data-tip-desc` của `TooltipLayer`, `data-tip-side="above"`). Fork / Quay lại / Thử lại khoá khi đang chạy bằng `aria-disabled` (không phải `disabled`) nên vẫn rê được và dòng mô tả đổi thành lý do khoá. Chân câu trả lời AI dùng cùng kiểu tooltip (Fork chat có mô tả). Không còn thanh nổi đè lên mép bong bóng.

**Chân câu trả lời AI** (như Claude, thứ tự): Copy · Fork chat · **Pin as chapter** · **Read aloud** · **Record a lesson** (chỉ khi lõi TS chạy, xem mục Ghi bài học) · giờ.

- **Pin as chapter** (📌): ghi `chapter` (tên = dòng đầu của tin user lượt đó, ≤ 60 ký tự; tin chỉ có ảnh → "Untitled turn") lên dòng `user` mở lượt, nên lưu cùng thread. Bấm lần nữa = bỏ ghim. Đã ghim → nút sáng. Ghim / bỏ ghim không đổi thời gian của chat trong lịch sử (xem **Thời gian của chat** dưới).

**Thời gian của chat trong lịch sử** (`updatedAt`, như Claude / Cursor): là mốc **tin nhắn cuối**, suy ra từ nội dung bằng `lastActivityAt` (`threadActivity.ts`) — max của `user.at` (lúc gửi), `worked.at` (lúc lượt xong), `checkpoint.at`. Không bao giờ là "lần cuối state đổi". Hệ quả: chỉ **gửi tin** và **agent trả lời / chạy xong lượt** (kể cả lượt chạy nền) mới đổi thời gian; ghim chương, nạp lại ảnh, đổi session id khi lõi khởi động lại, mở / chuyển chat, dòng `sys` đều không. Rewind cắt tin → thời gian lùi về tin cuối còn lại. Chat mới / Fork = lúc tạo. Không có mốc nào (chat rỗng, chat rất cũ) → giữ giá trị đang lưu. Chat từng bị bump sai tự sửa lại khi mở. Lượt không có tin user / đang stream thì không có nút.
- **Chapters** (`ChapterNav`): chỉ hiện khi có ít nhất một chương. Góc trên phải khung chat: chồng gạch ngắn (mỗi chương một gạch, chương đang đọc dài và sáng hơn — chương cuối mà đầu lượt đã cuộn qua). Rê chuột / focus → danh sách tên; mục đầu luôn là **Session start** (lượt 0) nếu lượt 0 chưa ghim. Bấm → cuộn mượt tới lượt (`data-turn`).
- **Read aloud** (`readAloud.ts`): Web Speech API của Chromium, giọng có sẵn trên máy, **chạy tại chỗ** (không gọi model, không gửi chữ đi). Đọc bản đã bỏ khối code, Markdown, URL; tiếng Việt khi có chữ có dấu, còn lại tiếng Anh; chia câu thành khúc ≤ 220 ký tự (Chromium cắt utterance dài). Nút đổi 🔊 Đọc to → ⏸ Tạm dừng → 🔊 Tiếp tục (sáng); thêm ■ **Stop reading** khi đang đọc / tạm dừng (Claude không có). Mỗi lúc một tin; đọc tin khác thì tin trước dừng; đổi phiên thì dừng. Đang đọc thì hàng chân giữ hiện. Máy không có Web Speech → không có nút.

**Giờ của tin** (`MessageTime`) — cả tin user (lúc gửi, `at` trên dòng `user`; tin cũ chưa lưu `at` thì suy ra từ `worked.at − worked.ms`, vì lượt bắt đầu đúng lúc gửi; lượt chưa xong và không có `at` thì chưa có giờ) và câu trả lời AI (lúc xong lượt, `worked.at`; hiện sau Copy / Fork ở chân câu trả lời, không hiện khi đang stream). Kiểu Claude: tương đối — "just now" (< 45 giây), "28 phút trước", "3 giờ trước", "hôm qua", "2 ngày trước"; quá 7 ngày thì ngày tháng ("18 thg 11", năm khác kèm năm). Tự cập nhật bằng **một** đồng hồ chung 30 giây (dừng khi không còn tin nào). Chữ nhỏ mờ, tooltip ngày giờ đầy đủ (`Nov 20, 2026, 3:03 PM` / `20 thg 11, 2026 15:03`). Retry thuộc về tin của user (như Claude), không còn trong menu câu trả lời AI. Mục đổi hội thoại (Retry, Rewind, Fork) khoá khi đang `busy` và dòng phụ đổi thành lý do khoá. Rê chuột chọn item (một dòng sáng duy nhất), ↑↓ / Home / End di chuyển, Esc trả focus về tin nhắn. Rewind dùng `RewindDialog` (không còn `window.confirm`). Toast "Copied" dùng chung với nút Copy.

- **Rewind to here:** cắt hội thoại trước tin đó (lõi cắt `chat.jsonl` và lịch sử của CLI; audit `session.rewind`), tuỳ chọn trả code. Rồi UI cắt `lines` trước tin đó, xoá diff đang chờ, plan, và đưa nội dung tin (và ảnh nếu còn) về composer để sửa — nháp chưa gửi giữ ở dưới, ảnh đang đính kèm trong nháp giữ lại sau ảnh của tin (`imageNumbers.ts::backInBox`). Lõi từ chối (đang chạy lượt, không tìm thấy tin) → UI không cắt, báo lỗi. Chat của lần chạy trước chưa mở trong lõi → Studio mở lại nó rồi mới cắt (T-381); lõi không còn chat đó → chỉ cắt UI. AI không theo được (treo, không khởi động được) → vẫn cắt, xem **Màn hình và lõi luôn cùng số tin**. Retry chỉ cắt hội thoại, không hỏi, không trả code.

### Rewind và trả code (T-103.14)

Lõi trả code từ bản chụp git theo lượt, mọi CLI (T-103.11). Bản chụp đầu lượt chạy cùng lúc với việc gửi tin, lệnh đầu tiên của AI chờ nó xong (T-163). Chụp hỏng trong repo git → dòng hệ thống `snapshot.failed` ("Could not save an undo point for this turn…", sự kiện `trace` `snapshot_failed`; không hiện lại khi mở lại chat). Lõi sửa lịch sử Claude bị API từ chối trước khi nối tiếp phiên (T-172) → dòng hệ thống `history.repaired` ("Repaired Claude's chat history…", sự kiện `trace` `history_repaired` `{ empty_text, images }`; chi tiết `docs/adapters/claude-sdk.md` → Lịch sử hỏng). "Luôn cho phép / Luôn từ chối" không lưu được luật vì `.claude/settings.local.json` hỏng hoặc không ghi được (T-206) → dòng hệ thống `rule.saveFailed.allow` / `rule.saveFailed.deny` ("Could not save \"Always allow\": … This step ran once…", sự kiện `trace` `rule_save_failed`; `permissionUi.ts::ruleSaveFailedText`; không hiện lại khi mở lại chat). UI:

1. Trước khi mở hộp, `session.rewind_preview { session_id, keep_user_turns, shown, pick }` → `{ restore, remove, conflict, other, unavailable? }`. Gọi lỗi → coi như `unavailable` với câu lỗi.
2. `RewindDialog` (cùng khung, Esc / bấm nền = Cancel, focus sẵn ở Cancel, Tab vòng trong hộp):
   - **Rewind to here:** nêu số tin bị bỏ; ô **Also restore code (n files)** tick sẵn khi có file để trả. Bỏ tick = chỉ cắt hội thoại. `unavailable` → không có ô, thêm dòng "The code can't be restored: <lý do>", vẫn cắt hội thoại được.
   - **Restore code to here:** không có file → hộp thông báo ("No file has changed since this message" hoặc lý do `unavailable`) chỉ có nút Close.
   - Mọi file do AI sửa / tạo (`restore`, `remove`) → dòng tóm tắt "n put back, m deleted". Có `other` (đổi qua lệnh shell) hoặc `conflict` (sửa lại sau AI: tay, chat khác) → danh sách có ô tick, nhóm theo loại; `restore`, `remove`, `other` tick sẵn, `conflict` **không** tick (nhãn cảnh báo). Không tick file nào → nút Restore code khoá; ở Rewind thì chỉ cắt hội thoại.
3. Gọi `session.rewind { session_id, keep_user_turns, text, shown, pick, code: true, files }` (Rewind) hoặc thêm `conversation: false` (Restore code). `files` = các ô đang tick, luôn gửi rõ. UI không tự ghi file; xong thì đọc lại file đang mở.
4. **Undo rewind:** sau khi trả code, ngay trên ô soạn tin (ngoài vùng cuộn, nên không bị cuộn mất kể cả khi chat đã tua hết và hiện lại màn chào, T-148) hiện dòng mờ "Code restored: n put back, m deleted · **Undo rewind**". Bấm → `session.rewind_undo`; xong thì dòng thành "Rewind undone: …", hết nút. Gửi tin mới thì dòng biến mất (lõi cũng không cho hoàn tác sau một lượt mới). Mở lại chat (đổi tab, tắt mở lại app) thì Studio hỏi lõi `session.rewind_state` (lõi đọc bản ghi `rewind` cuối trong `chat.jsonl`, T-121): còn hoàn tác được thì dòng và nút hiện lại; `session.rewind_undo` chạy được cả với chat chưa mở lại ở lõi. Fork không mang dòng này. Hội thoại đã cắt thì không hoàn tác.
5. Checkpoint dưới câu trả lời AI chỉ còn là thông tin ("Checkpoint · n files"); đường Restore cũ đã bỏ (cờ `restore_files` của `session.rewind` bỏ ở lõi, T-120).
### Tóm tắt từ đây / tới đây (T-103.13)

Như menu `/rewind` của Claude CLI ([checkpointing#rewind-and-summarize](https://code.claude.com/docs/en/checkpointing#rewind-and-summarize)), cho mọi CLI:

1. `SummarizeDialog` (khung của `RewindDialog`, không đỏ): tiêu đề "Summarize from / up to this message?", nêu số tin bị thay (`summarizedCount`: dòng `summary` cũ tính theo số tin nó thay), ô **Add context (optional)** (focus sẵn; Ctrl/Cmd+Enter = Summarize), Esc / bấm nền = Cancel.
2. Gọi `session.summarize { session_id, keep_user_turns, text, range: "from" | "upto", instructions? }`. Trong lúc chờ: chat `busy` (khoá gửi và các mục đổi hội thoại), dòng `sys` "Summarizing the conversation…".
3. Xong: `summarizeLines` thay đoạn bằng **một** dòng `summary { text, turns, at }` (`from`: mọi dòng từ tin đó; `upto`: mọi dòng trước tin đó). `from` đưa tin đã chọn (và ảnh còn giữ) về composer như Rewind; `upto` để composer nguyên. Lỗi → `lines` như cũ, báo lỗi (Output + alert).
4. Dòng `summary` vẽ thành `<details>` mờ "Summarized conversation · n messages", bấm mở xem bản tóm tắt (Markdown). Không có menu, không đổi thời gian của chat.
5. **Đếm lượt:** lõi giữ số lượt của các tin bị tóm tắt, nên `userTurnsBefore` cộng `turns` của dòng `summary`; Rewind / Fork / Retry sau đoạn tóm tắt vẫn cắt đúng tin.
6. Không có Undo (Claude CLI cũng không). Tin gốc còn trong `chat.jsonl` của lõi; Rewind tới một tin **trước** đoạn tóm tắt bỏ luôn bản tóm tắt.

- **Fork from here:** chat mới chứa phần **trước** tin này (UI và lịch sử model qua `session.fork`), tin này nằm sẵn trong composer của chat mới để sửa / gửi model khác. Chat cũ giữ nguyên.
- **Ghép số tin:** UI đếm bubble user và gửi số đó (`keep_user_turns`) cùng `text` của tin. Với Claude, `packages/core/src/sessions/rewind.ts::cutPoint` chỉ cắt khi tin user thứ n trong transcript bắt đầu bằng `text` (lõi có thể nối ngữ cảnh sau chữ user gõ); không có tin đó hoặc chữ không khớp (UI và Claude lệch nhau) → từ chối thay vì cắt nhầm. Tin chỉ có ảnh gửi `text` = `[Image #n]`, n là số ảnh đầu của nó (T-372.16; tin cũ không có số thì gửi rỗng, không so được). Tin gửi cho AI không khởi động được (chưa cài, chưa đăng nhập) cũng được đếm: lõi giữ nó trong `chat.jsonl` và tự trừ ra khi cắt lịch sử của CLI (T-269).

**Sửa đã chốt:** `Worked for` luôn có `ms` khi `done` (không `—`); không trùng dòng Thought; Explored không hiện rỗng; **dòng hoạt động đếm theo loại** (T-220, `chatMeta.ts → countToolNames` / `countExplored`, cùng thứ tự với `narrateToolLive`): đọc/liệt kê → "Explored N files", tìm → "N searches", sửa/ghi → "Edited N files", lệnh shell và `proc_start` → "Ran N commands"; ghép bằng ` · `. Lệnh không bao giờ tính là file. Chỉ có bước không thuộc loại nào (MCP, trình duyệt) → "N steps"; không có bước nào → không có dòng; route không hộp xám. Lượt chỉ có dòng `worked` (không user/trả lời/bước/lỗi) không được vẽ. Lượt đã dừng mà không có dòng `worked` (đóng app giữa chừng, lịch sử cũ) hiện nhãn `Worked` / `Đã làm` không kèm thời gian (`meta.workedNoTime`), không bao giờ `Worked for —`.

## Thought (hiển thị suy nghĩ)

- Event runtime `thinking` (protocol 0.1.1) — stream suy nghĩ từ CLI (Claude: `thinking_delta` → `thinking.delta` → event `thinking`, `manager.ts`).
- Live: nhãn **Thinking** có icon chạy + shimmer ([status.md](status.md) → Run indicator); body cập nhật dần (full text).
- Xong: **Thought Ns** nếu có `ms`, không thì **Thought briefly**; body giữ nguyên, thu/mở được.
- Brief một dòng = dòng đầu của body (không thay full thinking).
- Không invent Thought nếu lượt không có body/`ms` đáng kể và không có hoạt động.

**Default view** (Settings → Trò chuyện, `transcriptOpen` trong `prefs.ts`): khối nào của lượt mở sẵn. User vẫn gập/mở tay được.

| Chế độ | Lượt (Worked for) | Thought | Explored | Tool details |
| --- | --- | --- | --- | --- |
| Gọn (mặc định) | mở khi live | mở khi có body | mở khi live | đóng |
| Suy nghĩ | mở khi live hoặc có Thought | mở khi có body | mở khi live | đóng |
| Chi tiết | luôn mở | mở | mở | mở |

## Bộ bước (live → past)

| Live | Past | Ghi chú |
| --- | --- | --- |
| Planning next moves | *(không lưu)* | Bước đang chạy (sao + shimmer) khi chưa có bước thật; có bước thật thì biến mất |
| Thinking | Thought briefly / Thought Ns | Bản ghi + full body |
| Reading | Read | |
| Starting | Started | `proc_start` (dev server nền) |
| Reading logs | Read logs | `proc_logs` |
| Stopping | Stopped | `proc_stop` |
| Checking processes | Checked processes | `proc_list` |
| Checking | Checked | `http_check` (`GET localhost:5173/api`) |
| Opening / Reading page | Opened / Read page | `browser_open` (URL) / `browser_snapshot` |
| Clicking · Typing · Selecting · Pressing · Hovering | Clicked · Typed · Selected · Pressed · Hovered | `browser_act` theo `action` (`e3 "3"`, `Enter`) |
| Reading console / Reading network / Closing browser | Read console / Read network / Closed browser | `browser_console` / `browser_network` / `browser_close` |
| Taking screenshot | Took screenshot | `browser_screenshot` (`e4` / `full page`) |
| Writing test | Wrote test | `browser_export_test` (tiêu đề test); file thật được ghi sau đó bằng `write` (DiffCard) |
| Searching | Searched | |
| Editing | Edited | |
| Running | Ran | |
| Testing | Tested | Heuristic lệnh test |
| Exploring | Explored | `task` / codebase rộng |
| Requesting review | Requested review | `delegate` (ADR 0007): "Claude (new session) · <mục tiêu>", có model khi AI đó do user đặt cho vai ("Codex · gpt-x (new session)", T-413); góp ý là output của tool |
| Asking for research | Asked for research | `delegate` với vai `research` (T-413), cùng phần chi tiết |
| Writing plan | Wrote plan | `submit_plan` |
| Using tool | Used tool | MCP / tool khác |

**Xem một AI con** (`ChildAiView.tsx`, `childAis.ts`, T-372.7): mở từ dòng dưới chat cha ở cột chat ([layout.md](layout.md) → History). Thay chỗ hội thoại, chỉ đọc, không có ô nhập; vẽ bằng `ChatPane` nên các bước trông như trong chat. Đầu trang: nút về chat, tên AI, một dòng trạng thái (đang chạy · Finished · Stopped · Failed kèm lý do), Stop. Mở muộn vẫn thấy phần trước (lõi giữ trong bộ nhớ, có giới hạn; bị cắt thì trang nói); xong việc rồi thì không mở lại được, câu trả lời nằm ở bước "Requested review" của chat. Gửi tin từ chỗ khác khi trang đang mở (**Explain simply**, **Ask the AI to fix it**) thì về chat, để thấy câu trả lời. Chat cha thành chat đang mở; AI con không có thẻ xin phép (T-416), nhưng khi chat cha có thẻ hay câu hỏi chờ, trang có dải "«chat» is waiting for you" với **Open chat**; Esc ở đây không trả lời thẻ nào.

Bước `Running`/`Ran` của lệnh chạy trong sandbox (Tự chủ) có thêm badge **sandbox** (`.msg-step-sbx`, `NarrateStep.sandboxed`).

## Thread

Gửi → Planning + bắt đầu đo thought. `thinking` → Thinking + body. `tool_start`/`token` → seal `ms`. `done`/`error` → drop Planning/Thinking live, past bước, Thought record, checkpoint, worked.

Các bước Read liên tiếp cùng file được gộp thành một dòng có khoảng dòng (`Read App.tsx (1–40, 615–629)`), xem `mergeReadSteps` trong [status.md](status.md).

Trong lúc lượt còn live, dòng summary là run pulse `Working · 1m 12s · 5.9K tokens` (hoặc `Waiting for approval` / `Stopping…` / dòng Claude đang thử lại), xem [status.md](status.md). Đầu dòng có icon chạy, bước đang chạy cũng có icon + shimmer (status.md → Run indicator). Xong lượt thì quay về `Worked for …`.

## Lỗi trong lượt

- Lõi gửi `error` event có `error: { code, retryable, detail, cli? }`, `code` theo `BackendErrorCode` của adapter (`docs/adapters/protocol.md` → Mã lỗi). Tám mã có lời riêng, kèm tên AI (`cli`; chat cũ không có thì "This AI"):
  | Mã | Tiêu đề | Hướng xử lý | Retry |
  | --- | --- | --- | --- |
  | `quota_exhausted` | <AI> usage limit reached | giờ reset nếu `detail` có (`resetTime`); đổi AI ở dải trên ô nhập (`composer.md` → Hết quota, T-103.7) | không |
  | `auth_required` | <AI> is not signed in | nút **Sign in** (T-437.2): bắt đầu đăng nhập và mở Settings → Accounts, như dải `SignInBar`; với Antigravity các bước ở đó gồm cả xác minh. Không có nút khi Claude lấy khoá API thay đăng nhập, hoặc AI do user tự thêm | có, dù lõi báo `retryable: false` |
  | `verify_required` | Verify your <AI> account | tên tài khoản; nút **Verify** mở `agy` trong terminal của chat để user mở link nó hiện. Tài khoản thêm trong Settings (`account.saved`): **Verify** bắt đầu đăng nhập lại đúng tài khoản đó và mở Settings → Accounts, nơi duy nhất có các bước; thẻ không giữ trạng thái nào (user chọn 2027-01-01, T-421). Thấy **Ready** thì đóng Settings, bấm Retry | có |
  | `rate_limited`, `overloaded` | <AI> is getting too many requests / is overloaded | Wait a minute, then retry | có |
  | `network` | No connection to <AI> | Check your connection, then retry | có |
  | `api_error` | <AI> returned an error | lý do AI đưa ra (bỏ tiền tố `API Error: 400`; chỉ là JSON thì một câu chung), rồi câu chung "If it looks temporary, try again…" | có |
  | `backend_not_found` | <AI> is not installed | cài rồi Retry (vẫn không thấy thì mở lại 5ilence), hoặc đổi AI ở hàng dưới ô nhập | có |
- `network` và `overloaded` của Claude (T-305): Claude tự thử lại khoảng 3 phút rồi mới bỏ cuộc, nên thẻ hiện sau chừng đó; trong lúc ấy dòng Working đổi thành "No connection. Trying again (attempt 3)" ([status.md](status.md) → Run pulse, T-306). `api_error` (T-307) là mọi lỗi API khác làm lượt chết (400, 404, 413, tin quá dài…). Với cả ba, câu lỗi của Claude chỉ ở "Technical details", không thành câu trả lời; lượt không chạy kiểm hay review. Điện thoại hiện `message` của lõi, và giữ nó tới lượt sau (`remote/chatState.ts` → `errors`).
- Hai trường hợp `auth_required` không phải "chưa đăng nhập ở terminal", nhận ra qua chữ của adapter trong `detail` (`errorCopy.ts::authCopy`): Claude dùng nguồn đăng nhập khác gói thuê bao (`credential source "…"`) → **Claude is not using your subscription**; tài khoản chọn trong Settings bị đăng xuất (`Settings → Accounts`) → chỉ về Settings. `rate_limited` / `overloaded` có `retryable: false` nghĩa là lượt này đã hết quota → thẻ hết quota.
- Mọi mã khác (`backend_crashed`, `internal`, `worktree_split_failed`…) → thẻ chung, lý do lấy từ `detail`. Lỗi lõi không gắn mã thì gửi không có `error`. Thẻ lỗi chỉ có một nút: **Retry**. Riêng `verify_required`, và `auth_required` của agy (trừ tài khoản thêm trong Settings), ở lượt cuối: **Verify** (với `auth_required` là **Open agy**; nút chính) rồi Retry. `agy` đang mở: **Check** là nút chính, cạnh **Show terminal**. Terminal đó đóng hoặc bấm Check thì hiện "Checking…" trong lúc lõi hỏi thử agy; agy trả lời thì dòng xanh **Verified** và Retry là nút chính, chưa được thì nói lý do và giữ Verify, Check, Retry. Lượt sau hỏng nữa thì thẻ mới bắt đầu lại. Mỗi chat một lần chạy (`runs.ts` → `verify`, `check`). Lệnh trong hướng xử lý viết giữa hai dấu `` ` `` ở `i18n.ts`, thẻ vẽ thành `<code>`.
- Hiện **inline trong lượt** bằng `ErrorCard` (tiêu đề + mô tả + hướng xử lý). Không toast/dialog; không dán JSON/HTTP làm nội dung chính.
- Lỗi chưa phân loại: mô tả là **lý do thật** — dòng đầu của `detail`/message, bỏ tiền tố `Error:`, cắt 220 ký tự (`errorReason`) — không phải "Đã có lỗi" chung chung.
- "Technical details" thu gọn (mã · `detail`). `detail` là nguyên message của CLI: lõi **chưa lọc secret** trước khi gửi tới UI (chỉ khi ghi vào log mới qua `store/redact.ts`). Output log ghi cùng dòng.
- Nút "Retry" chỉ ở lượt cuối và không hiện khi AI của chat đang hết hạn mức (`outNow`). Mã có lời riêng: theo bảng trên; mã khác: chỉ khi `retryable`; lỗi không có `error` (phía Studio: main hoặc renderer, thường tạm thời) thì luôn có. Không auto-retry. Thử lại gửi lại **tin user của chính lượt lỗi, kèm ảnh**, và dọn bản trùng trong composer. Retry sau `auth_required` chạy trên tiến trình CLI mới nên đọc được đăng nhập mới (`docs/adapters/protocol.md`).
- Sau lỗi: `busy` tắt; prompt và ảnh vừa gửi được trả lại composer nếu đang trống và user còn ở thread đó. Copy: `renderer/errorCopy.ts`.

## Đổi chat khi lượt đang chạy

- Một lượt mỗi lúc; lượt thuộc session đã gửi (`runSessionRef` trong `App.tsx`). Đổi chat / New chat giữa lượt: lượt chạy tiếp, sự kiện (`token`, bước, `done`, `error`) ghi vào thread của nó trong `threads`, không đổ sang chat đang xem và không bị bỏ.
- Thread đang chạy giữ chấm "running/waiting" ở lịch sử dù không mở; xong/lỗi/chờ duyệt khi đang ở chat khác → chấm unread.
- Card quyền gắn `session_id`: chỉ hiện ở thread của nó, đổi chat không xoá (lượt không treo vì mất card). Plan chưa duyệt cũng đi theo session.
- Thread khác: composer khoá trong lúc lượt chạy nền; pulse/Stop chỉ hiện ở thread đang chạy.

## Thẻ Diff

- Card phẳng (`DiffCard.tsx`), viền `--border-ui`, bo `--radius-md`; không dùng `.banner`.
- Thẻ thuộc chat đã tạo ra nó (`chatDiff.ts::diffFor`): đổi chat, mở chat mới hay xoá chat đang mở thì chat hiện ra không mang thẻ diff của chat trước (T-142).
- Header: icon file, đường dẫn mono (thư mục muted, tên đậm), `+N −M`, icon mở panel Changes. Bấm tên file cũng mở panel. Đường dẫn hiện **tương đối** với worktree của chat (nếu có) rồi tới workspace (`shownPath`); đường dẫn đầy đủ nằm trong tooltip.
- Body: `DiffTable` dùng chung (xem mục dưới), 3 dòng ngữ cảnh mỗi bên. Hiện tối đa 14 hàng, có "Hiện thêm N dòng".
- File `.svg`: header có toggle **Xem trước / Mã**, mặc định Xem trước — hình vẽ từ nội dung sau sửa (`after`, data URL trong `<img>`, nền ô caro), bấm để phóng to.
- Lõi luôn ghi file trước rồi mới gửi `diff{applied:true}` (`manager.ts` ~L3257). Footer chỉ hiện "✓ Applied", không có nút nào (Apply/Reject của Engine Rust gỡ ở T-251, cả ở panel Changes); không có nút **Undo** từng file (T-034: `diff.apply` của Engine đã gỡ), muốn bỏ sửa đổi thì dùng Rewind / Restore code to here (`session.rewind`). Xem `docs/security/permissions.md`. Chat trong worktree đã **Gộp vào <base>** sau sửa đổi này thì có thêm dòng mờ "Đã gộp vào <base>; muốn hoàn tác thì dùng git ở đó".

## Ghi bài học

Nút **Record a lesson** (🎓, `GraduationCap`) ở chân câu trả lời đã xong, chỉ khi lõi TS chạy. Mở `components/LessonDialog.tsx` (roadmap 1.9):

1. **Viết:** ô "Lần sau agent nên làm khác điều gì?", chọn **AI** (mở ra là AI của chat; AI đó đã bỏ thì là AI mặc định của lõi; chỉ liệt kê AI có trên máy) và **Model** của AI đó (`models.list`; dòng đầu **Default** = model AI dùng cho việc ngắn, Claude là Haiku; ẩn khi AI không cho chọn model), ghi rõ tốn quota của AI nào, nút **Propose edits** (khoá khi ô trống). Lượt đó (tin user + câu trả lời) gửi kèm làm ngữ cảnh.
2. **Duyệt:** tóm tắt + mỗi file một khối: checkbox (chọn sẵn), đường dẫn `~/.silence/…`, nhãn **mới** nếu tạo file, `+N −M`, lý do, diff (`DiffTable`, cao ≤ 260px). Phần model đề xuất mà lõi bỏ (không được phép, có secret, file có secret nên không gửi…) liệt kê "Đã bỏ: …". Nút **Áp dụng N và commit**, hoặc **Save the lesson only** khi bỏ chọn hết.
3. **Xong:** "Đã lưu N file, commit `sha` và push lên GitHub", hoặc báo push / commit không được kèm lý do; đường dẫn ghi chú bài học `~/.silence/lessons/<ngày>-<tên>.md`.

Esc / bấm nền / Huỷ đóng hộp (trừ lúc đang đề xuất hoặc đang commit). Không ghi file nào trước khi bấm Áp dụng.

## Thẻ Kiểm chứng

`components/VerifyCard.tsx`, cuối lượt, khi lõi TS gửi `verify` (roadmap 1.8, `docs/adapters/protocol.md` → Sau mỗi lượt: kiểm chứng):

- Tiêu đề theo trạng thái: **Checks passed** (xanh) · **Kiểm chứng chưa đạt, agent đang sửa (lần n/2)** (vàng) · **Vẫn chưa đạt sau n lần sửa** / **Checks failed** (đỏ) · **Kiểm chứng đạt sau n lần sửa** · có lệnh không chạy, còn lại đạt: **n check(s) passed, m not run** (xám, icon gạch chéo; sau vòng sửa thì thêm "after n fix round(s)") · mọi lệnh không chạy: **Nothing was checked** (xám, icon gạch chéo; sau vòng sửa là **Not checked again after n fix round(s)**). `ok` của lõi chỉ nghĩa là không lệnh nào trượt, nên thẻ tự đếm `skipped` (T-320); lệnh không chạy không gây vòng sửa. Dòng phụ: số file đổi · nguồn (verify.yaml của bạn / của repo).
- Mỗi lệnh một hàng: icon đạt / lỗi / không chạy, lệnh (mono, cắt bằng `…`), thời gian; lệnh lỗi có **Output** thu gọn (`<details>`, cao ≤ 220px); lệnh không chạy ghi lý do (từ chối, không người trông, luật nào bắt hỏi hay cấm, thẻ xin quyền hết hạn). Kiểm cặp file hợp đồng hiện là một hàng riêng.
- Các vòng trước gom trong **Các lần trước (n)** thu gọn dưới vòng mới nhất.
- Câu trả lời của agent ở vòng sửa nằm trong cùng lượt, bắt đầu bằng đoạn mới (`addReplyBlock`).
- Lệnh của repo chưa duyệt hiện thẻ xin quyền như tool call, nguồn **The repo's verify command**; "Luôn cho phép" duyệt đúng lệnh đó.

## Thẻ Review

`components/ReviewCard.tsx` (+ `reviewView.ts`), dưới thẻ Kiểm chứng, khi lõi gửi sự kiện `review` (T-103.8, `docs/adapters/protocol.md` → Sau kiểm chứng: review tự động). Một thẻ mỗi `id`; các pha sau giữ trường của pha trước (`mergeReview`).

- Tiêu đề theo pha, một AI review thì gọi tên kèm model: **Codex · gpt-5.5 is reviewing this turn's changes…** (vòng quay) · **Codex · gpt-5.5 found n issue(s)** / **found no issues** · **answered without the usual format (not checked)** · skipped / failed kèm lý do dễ hiểu (vd không phải repo git, có file bí mật, quá 5 phút, hết quota, AI chưa cài, AI chưa đăng nhập — `not_installed` / `login`, T-173). Nhiều AI (T-133): **2 AIs are reviewing…** / **2 AIs found n issue(s)** / **No reviewer could finish the review**; AI bị bỏ qua không tính.
- Nhiều AI: dưới tiêu đề một dòng mỗi AI (`reviewerLines`): tên · model và kết quả (**1 issue(s)**, **reviewing…**, **skipped: …**, **failed: …** màu `--error`); mỗi phát hiện ghi **by Codex · gpt-5.5**; câu trả lời thô `<details>` riêng từng AI.
- Thẻ cũ (trước T-133) có `reviewer` + `fallback` vẫn hiện như trước, kể cả dòng "A new Claude session reviewed: …".
- Mỗi phát hiện: mức (`bug` / `risk`), `file:line`, kịch bản lỗi; agent đã làm gì (**Fixed · the test failed before the fix**, **Rejected · the test passed**, **Not checked** cho `risk`); cảnh báo khi test giữ lại khác test của reviewer; test của reviewer trong `<details>`.
- Nút **Right** / **Wrong** (icon + chữ, nút phụ cỡ nhỏ) mỗi phát hiện chỉ khi pha `done` (RPC `review.feedback`).
- Không còn câu hỏi đồng ý gửi code (T-133): chọn AI làm reviewer là đồng ý.

Ai review: mỗi chat tự chọn trong menu AI · model · effort → **Review** (`docs/frontend/composer.md`). Settings → AI roles: **When changes are reviewed** (When much changes / Every edit turn, mặc định When much changes; không còn Off, `off` cũ đọc thành When much changes), **Reviews changes by itself** (`ReviewersEditor`, `prefs.newChatReviewers`, mặc định trống = chat mới không review), **Review stats** (`review.stats`: số lần, số phát hiện, sửa / bỏ, đúng / sai theo từng chiều).
- **Chỗ chưa kiểm được** (T-416): reviewer bị từ chối lệnh cần quyền của user thì thẻ có thêm dòng "Some things could not be checked: they needed your permission", cả khi không tìm thấy lỗi nào hoặc review thất bại.

## Nút trong thẻ

Mọi thẻ trong chat dùng chung họ nút `perm-btn` của thẻ xin quyền (T-223); đừng dùng `.primary` / `.ghost` / `.icon-btn` trong thẻ chat.

- **Nút chính:** `perm-btn perm-allow` (nền `--btn` trắng, phẳng, chữ `--on-btn`; không theo màu nhấn, T-372.2). Tối đa **một** mỗi thẻ. Ví dụ: Retry (thẻ lỗi; không có Retry thì Switch model), Merge into main, Apply, Approve plan.
- **Nút phụ:** `perm-btn perm-ghost` (nền xám `--btn-2`, không viền). Ví dụ: Reject, Revise, Right / Wrong, Open in VS Code.
- **Nút nhẹ:** `perm-btn perm-quiet` (không nền, rê chuột mới có). Chỉ cho việc phụ thêm cạnh nút phụ ở thẻ xin quyền: Deny with a note, xem JSON, mở rộng thẻ.
- **Nút phụ phá huỷ:** `perm-btn perm-ghost danger` (chữ `--error`, nền xám): hiện không thẻ nào dùng (Discard của worktree nằm trong menu ⋯). Allow ở lệnh mức danger vẫn đỏ đặc như đã nêu ở Card xin quyền.
- **Cỡ nhỏ** `sm` cho thẻ chữ nhỏ (lỗi, worktree, diff, review, file bị chặn); thẻ plan, gợi ý mode, xin quyền dùng cỡ thường.
- `perm-deny` (xám đặc) chỉ cho Deny có phím Esc ở thẻ xin quyền đầy đủ; không chép sang thẻ khác.
- Nút trong thẻ có chữ. Chỉ icon được ở thanh một dòng (`CoreBanner`, `QuotaBar`) và nút mở rộng / thu gọn.
- Giữ thứ tự nút từng thẻ như cũ (vd Diff: Reject rồi Apply, nút chính bên phải như dialog).
- Nút khoá (`:disabled`) mờ **và** con trỏ cấm (`not-allowed`). Riêng Send của thẻ câu hỏi dùng `aria-disabled` nên vẫn bấm được để hiện lời nhắc.
- Dialog modal (`RepoTrustCard`, `ConfirmDialog`…) dùng `btn-solid` / `btn-light` theo cùng ý: một nút chính, nút phụ nền xám, nút phá huỷ đỏ. Test: `components/cardButtons.test.tsx`.

## Card xin quyền

`components/PermissionCard.tsx` ([security/permissions.md](../security/permissions.md)). Lõi luôn gửi `risk.level`; nếu thiếu thì thẻ vẽ như mức Nguy hiểm để user vẫn trả lời được (thẻ kiểu Engine cũ đã gỡ ở T-252):

- **Vị trí:** ghim ngay trên ô nhập, ngoài vùng cuộn của luồng chat (`.perm-dock` trong `ChatPane`, cùng độ rộng với composer), nên không trôi theo log. Vẫn gắn `session_id`; Stop hay lượt kết thúc thì gỡ thẻ như cũ.
- **Khung:** viền xám 1px `--border-ui`, bo 12px, không vạch màu. Mức rủi ro nằm ở icon và nhãn (`--perm-c`): An toàn `--success`, Cần chú ý `--warning`, Nguy hiểm / Bị chặn `--error`. Mọi thẻ khác (lỗi, worktree, kiểm tra, file bị chặn, việc vắng mặt) cũng viền xám, màu nghĩa chỉ ở icon (T-372.2).
- **Hai dạng** (`permLayout` trong `permissionUi.ts`):
  - **C (một dòng)** khi đủ cả: mức không phải đỏ · có `allow_rule` (nên thẻ hỏi vì một luật luôn là B) · lệnh shell một dòng ≤ 80 ký tự · tối đa 1 lý do · không ghi file (`preview`) · không đếm ngược. Dòng gồm: icon · lệnh mono cắt bằng `…` (tooltip là lệnh đầy đủ, vẫn tô đoạn nguy hiểm) · lý do ngắn màu muted (ẩn khi hẹp) · **Cho phép ▾** · **Deny** (ghost) · nút **⌃** mở ra dạng B (B không thu về C). Menu ▾ ở dạng này mở từ mép phải nút.
  - **B (đầy đủ)** cho mọi trường hợp còn lại.
- **B, đầu thẻ** (nền `--surface-2`, kẻ dưới): icon theo loại việc (tạo file, sửa file, lệnh, mạng, MCP, tool khác; màu theo mức) · tiêu đề = câu hỏi lời thường khi ghi file hoặc khi một luật bắt hỏi một việc rủi ro xanh (`permHead`: "Cho phép tạo hello.py?"), còn lại = tiêu đề của mã đầu tiên (`riskText`, vd. "Push thẳng vào nhánh chính"), không có thì câu hỏi lời thường · **nhãn mức có nền** (màu mức pha 14%, bo `--radius-xs`: **Safe** xanh, **Needs attention** vàng, **Dangerous** / **Blocked** đỏ) · tên tool mono muted (kèm nguồn khi không phải agent: subagent / AI review phiên mới (`delegate`) / verify / hook).
- **B, thân:**
  - Khung nội dung (bo 8px, nền `--workspace`): ghi/sửa file mà lõi gửi `preview` (`{ path, before, after }`) thì hiện đường dẫn + nhãn **New file** (khi `before` rỗng) + `+N −M` rồi diff (`PermPreview`, 12 dòng rồi "Show more"). Lệnh shell nguyên văn (duyệt dựa trên lệnh thật), dấu `$` mờ, tô màu cú pháp PowerShell/shell, tối đa 6 dòng rồi **Hiện hết (N dòng)**. Tool MCP: bảng key → value của tham số cấp 1, mỗi giá trị một dòng có `…` (tool không có tham số thì không có khung nội dung); nút **JSON** ở chân chuyển sang JSON gốc (và **Bảng** để quay lại). Tool khác: JSON.
  - **Tô đoạn nguy hiểm** (`permMarks`): chỉ theo dữ liệu lõi gửi, client không tự đoán. `risk.segments` không phải `safe` được tìm **nguyên văn, theo thứ tự** (mỗi lần tìm từ sau đoạn trước); không thấy thì bỏ qua. `caution` tô vàng, `danger`/`hard_block` tô đỏ. Một đoạn phủ cả lệnh thì không tô (nhãn mức đã nói). Đoạn chồng nhau giữ đoạn trước. `<mark class="perm-mark perm-mark-…">` nằm trong token cú pháp, tooltip = tiêu đề lý do của `codes`. Lệnh vẫn hiện nguyên văn.
  - **Dòng khoá** (T-379.2, `risk.secret_args`): dưới dòng lý do, `Found in the request: body (GitHub token)`, tối đa 5 ô, dòng này không có giá trị (khung nội dung vẫn hiện nguyên yêu cầu).
  - **Dòng luật** (T-297, `risk.rule`, `ruleWhy`): vì sao thẻ hiện ra khi một luật bắt hỏi. Rủi ro mức xanh (`risk.tier` là `auto` / `logged`) thì dòng luật đứng trước dòng lý do và tiêu đề là câu hỏi lời thường. Rủi ro vàng, đỏ thì giữ tiêu đề và lý do rủi ro ở trên, dòng luật đứng sau: luật của repo không được đẩy lý do rủi ro xuống.
    - Luật ask: "The rule `Bash(npm test:*)` in your Claude user settings asks every time."
    - Không chắc file nào (`unsure`): "This command may touch a file covered by the deny rule `Read(.env)` in this repo's .claude/settings.json. 5ilence cannot tell for sure from the command's text, so it asks every time." (luật ask thì "the ask rule").
    - Câu nói luật nằm ở file nào, không bao giờ nói "your rule": file có thể do repo viết. Chữ của luật hiện đủ trong `<code class="perm-rule">` (xuống dòng, cao quá thì cuộn), qua `TokenLine` nên ký tự ẩn hiện thành mã; không có tooltip.
  - Dòng lý do: icon info + `detail` của mã đầu tiên. Còn lý do khác thì có **+N lý do** (`aria-expanded`) mở danh sách tiêu đề + giải thích (`title={code}`) và cách an toàn hơn; chỉ có cách an toàn hơn thì nút ghi **Safer way**. Chat đã đọc nội dung ngoài (taint giữ cho cả chat, T-162) thì hiện cảnh báo taint, trừ khi lý do đã là `TAINTED_CONTEXT` (tránh nói hai lần).
  - Bypass: dòng đỏ "Tự từ chối sau N giây" (`countdown_s`); hết giờ lõi tự từ chối.
- **B, chân** (trái sang phải): **Cho phép `Enter` ▾** (nút chính trắng `--btn`; lệnh nguy hiểm thì đỏ) · **Từ chối `Esc`** (nền xám đặc) · **Deny with a note** (ghost, icon tin nhắn) · khoảng trống · ngoài cùng bên phải: **JSON** (chỉ MCP) hoặc **Open in VS Code** (chỉ thẻ ghi/sửa file, xem dưới); hẹp thì xuống dòng, vẫn sát phải. Phần chữ = cho phép một lần; **▾** mở menu (neo mép trái nút, mở lên trên): **Chỉ lần này `1`** · **Luôn cho phép …** `2` (lời thường theo luật, `alwaysAllowText`: `Edit(**)` → "Always allow edits in this project") + gợi ý nơi lưu (`scopeHint`: "Lưu luật … vào .claude/settings.local.json, Claude trong terminal cũng dùng"; lệnh verify của repo thì ghi "duyệt đúng lệnh này cho bước kiểm chứng, không lưu luật quyền", vì lõi duyệt nguyên lệnh chứ không lưu luật quyền; máy chủ MCP dùng chung thì ghi cho phép tới khi thu hồi ở Settings → Tools). Đang mở hộp thoại thì thẻ không nhận focus hay phím (`cardFocus.ts`, T-379.5). Không có `allow_rule` (lệnh đỏ, thẻ hỏi vì một luật, …) thì không có ▾. Thẻ đỏ: nút Cho phép không ghi `Enter`. Không có lựa chọn "Từ chối + thêm luật" (luật cấm sửa ở Settings → Quyền hoặc file luật). Gửi `session.permission { decision }`. `permBusy` khoá các nút; `permError` hiện như cũ.
- **Open in VS Code** (T-219, `VsCodeButton labeled="md" onlyExisting`, viền, cỡ thường): để user tự sửa thay vì cho agent sửa. Bấm thì file mở trong VS Code và **thẻ vẫn chờ**: không cho phép, không từ chối; vẫn bấm được khi đang gửi câu trả lời.
  - File lấy từ trường `edit_path` lõi gửi trên sự kiện `permission` (T-276): có cả khi thẻ không có `preview` (Codex, agy, notebook, file > 512 KB) và khi tên file có `* ? [ ]` (vd `app/[id]/page.tsx`). Codex sửa nhiều file thì mỗi file một thẻ, mỗi thẻ file của nó. Thư mục: thư mục lõi báo cho chat (`folders`) → worktree → thư mục đang mở; chưa biết thư mục của chat thì chưa có nút, để không mở nhầm bản ở checkout chính.
  - Ẩn khi: file chưa có trên đĩa (main kiểm, `vscode.exists`), không có `code` trên PATH, file ngoài các thư mục trên, thẻ không phải ghi/sửa file. Không có `preview` mà file ngoài thư mục chat thì cũng không có nút (lõi không gửi `edit_path`).
  - Mở không được: nút đỏ ghi lý do 5 giây (dài thì cắt `…`, đủ chữ trong tooltip). Diff trên thẻ là lúc agent xin, không cập nhật theo chỗ user vừa sửa.
  - Sửa file rồi bấm Cho phép: lõi không ghi, giữ bản của user và bảo agent đọc lại rồi xin lại (T-274, [permissions.md](../security/permissions.md) → Thẻ hỏi); chat hiện **Dòng báo chặn file**.
  - E2E: `e2e/vscode.spec.ts` (AI giả `edit-files`, `edit-blind`).
- **Phím** (`permKeyAction`): chỉ khi focus không ở input/textarea/contenteditable. **Enter** = cho phép lần này (không có ở thẻ đỏ và khi focus đang ở một nút), **Esc** = từ chối, **1/2** = phạm vi (chỉ khi có menu). Thẻ hiện ra thì focus vào khung thẻ (không vào nút Cho phép) để Enter lỡ tay không chạy hai lần.
- **Từ chối kèm lời dặn:** bấm nút (hoặc gõ vào ô nhập khi thẻ đang chờ) thì ô nhập vào chế độ trả lời thẻ: viền `--warning`, chip **Answering the permission card**, nút **Huỷ** (hoặc Esc), placeholder "Tell the agent what to do instead… Enter denies and sends". Enter: gửi `deny`, dừng lượt (`session.abort`, như "No, tell Claude what to do differently" của Claude Code; lõi không nhận `session.prompt` khi lượt đang chạy), rồi gửi lời dặn thành tin nhắn kế tiếp khi lượt đã dừng. Không đổi protocol. Thẻ biến mất thì thoát chế độ này.
- **Sau khi bấm:** thẻ biến mất; log của lượt có thêm một bước (`narrate`, lưu cùng lịch sử): **Allowed** · lần này | luôn trong project · <lệnh rút gọn / file / tool> hoặc **Denied** [· kèm lời dặn] · <…> (`permTarget`, dòng đầu, tối đa 72 ký tự).
- **Thẻ hết hạn (T-107):** lượt kết thúc khi thẻ còn chờ (CLI chết hay khởi động lại, hết giờ đếm ngược) thì lõi coi là từ chối (không bao giờ thành cho phép) và thẻ được gỡ kèm câu giải thích (`expiredPermText`): "Approval expired: the AI stopped before you answered. Not run: <…>" khi `done.stop = error`, còn lại "…the turn ended before you answered…". Lượt có thẻ lỗi (CLI sập) thì câu này nằm ngay trong thẻ lỗi, dưới thân thẻ (`note`, `withExpiredNotes`), vì dòng log bị gập vào "Worked for…"; lượt không có thẻ lỗi thì là dòng `sys` trong log. E2E: `e2e/approval-expired.spec.ts` (AI giả `crash`). Bấm vào thẻ đúng lúc nó vừa hết hạn: lõi trả `{ ok: false }` (`answerExpired`), Studio không ghi Allowed/Denied mà ghi "Too late: this approval had already expired… Not run: <…>" và thoát chế độ trả lời thẻ (lời dặn còn trong ô nhập). Stop gỡ thẻ trước nên không có dòng này. Lõi không hiện thẻ nào cho lượt đã kết thúc (thế hệ thẻ `cardGen` trong `manager.ts`), và mỗi thẻ có `request_id` riêng nên câu trả lời cũ không tới tiến trình CLI mới.

## Dòng báo chặn file

Lõi từ chối một lệnh ghi/sửa file (sự kiện `file_blocked`, T-218: chặn cứng, luật cấm của user, user bấm Từ chối, hoặc T-274: user cho phép nhưng file đã đổi trong lúc thẻ chờ) → Studio lưu dòng `blocked_file` vào lịch sử chat và vẽ `components/BlockedFileCard.tsx` dưới lượt (cạnh thẻ Kiểm chứng), **không bị gập** vào "Worked for…", để user tự sửa file bằng VS Code (agent viết code, người chỉ sửa file agent không được đụng).

- Một dòng mỗi file trong lượt; bị từ chối lại thì dòng mới thay dòng cũ (`blockedFiles.ts → addBlocked`).
- Nội dung: icon khoá (`--warning`) · "The agent couldn't edit `<đường dẫn tương đối với thư mục chat>`" · "blocked by a safety rule" | "your deny rule" | "you declined". Luật cấm có thêm dòng nêu luật; chặn cứng không hiện lời giải thích của danh mục rủi ro (chưa phải chữ UI tiếng Anh).
- File đổi trong lúc thẻ chờ (`by: "changed"`, T-274): "`<file>` changed while you were deciding. That edit was not applied; the agent was told to read the file again." Câu nói về lần sửa đó, nên vẫn đúng khi agent sửa được file sau đó trong cùng lượt. Log vẫn có bước **Allowed**. E2E: `e2e/blocked-file.spec.ts`.
- Nút **Open in VS Code** (`VsCodeButton labeled="sm"`: nút phụ có icon + chữ; ở DiffPane và Explorer vẫn chỉ icon) mở đúng file trong thư mục chat; ẩn khi không có `code` trên PATH. File ngoài thư mục chat (vd `~/.claude/settings.json`): hiện đường dẫn đầy đủ và câu "Outside this chat's folder…", không có nút (main chỉ mở file trong thư mục). File chưa có trên đĩa: nút báo lỗi trong tooltip.
- Không có khi Dừng, Ask/Plan, thẻ hết hạn. E2E: `e2e/blocked-file.spec.ts` (AI giả `locked-file`); bấm nút mở đúng file: `e2e/vscode.spec.ts` (VS Code giả ghi lại tham số).

## Thẻ câu hỏi

Claude gọi `AskUserQuestion` (lõi TS, protocol 0.1.22): lõi gửi `question { request_id, questions[] }`, Studio hiện `components/QuestionCard.tsx` ở `.perm-dock` (cùng chỗ thẻ quyền; có thẻ quyền thì thẻ quyền hiện trước).
- **Khung:** gọn và trung tính: bo tròn đều 12px, nền `--surface-2` (nổi hơn nền chat) + bóng nhẹ, không viền màu bên trái, không theo accent. Đầu thẻ nhỏ, chữ phụ: icon câu hỏi · "<AI> is asking" (tên AI của lượt; nhiều câu: "<AI> has N questions"); câu hỏi là dòng chữ lớn nhất.
- **Mỗi câu hỏi** một nhóm: chip `header` (nếu có) · câu hỏi · "pick one or more" khi `multiSelect`. Lựa chọn là các nút dọc (nhãn đậm + mô tả muted), màu trắng/xám theo chữ: nền mờ, chọn = viền sáng + chấm đặc màu chữ: một lựa chọn = radio (bấm lại để bỏ), nhiều lựa chọn = ô tick. Ô **Khác** để tự gõ (một lựa chọn: gõ thì bỏ nút đã chọn).
- **Phương án khuyến nghị** (protocol 0.1.24, T-171): Claude đánh dấu bằng đuôi "(Recommended)" ở nhãn. Lõi (`markRecommended` trong `backends/claude/toolMap.ts`) bỏ đuôi đó (cả "(Khuyến nghị)", mọi kiểu chữ hoa/thường) và đặt `recommended: true`, chỉ lựa chọn đầu tiên của mỗi câu; bỏ đuôi mà nhãn rỗng hoặc trùng nhãn khác thì giữ nguyên, không đánh dấu. Thẻ đưa phương án đó lên **đầu danh sách** (`shownOptions`, các phương án khác giữ thứ tự của Claude) kèm huy hiệu xám **Recommended** cạnh nhãn (`.q-rec-badge`); **không chọn sẵn** (lỡ `Enter` không thành đồng ý). Claude nhận lại nhãn đã bỏ đuôi.
- **Chân:** **Gửi `Enter`** (nút chính duy nhất được tô nền, luôn sáng; chưa đủ câu trả lời thì `aria-disabled`, bấm hay `Enter` hiện "Pick an answer first" và đưa focus tới lựa chọn đầu của câu chưa trả lời, không gửi) · **Bỏ qua `Esc`** (nút phụ nền xám `.perm-ghost`). Gửi `session.answer { answers }` (câu hỏi → nhãn, nhiều nhãn và chữ Khác nối `, `); Bỏ qua gửi `{ cancel: true }`, lõi báo Claude là người dùng bỏ qua.
- Thẻ hiện ra thì focus vào khung thẻ; báo ra desktop như thẻ quyền (chỉ gửi câu hỏi đầu). Lượt kết thúc hay Stop thì gỡ thẻ; lượt kết thúc khi thẻ còn chờ (hoặc trả lời đúng lúc thẻ vừa hết hạn, lõi trả `{ ok: false }`) thì log có dòng "Question closed: the turn ended before you answered." (T-107). Sau khi trả lời, log của lượt có bước **Answered** · <câu trả lời đầu> hoặc **Skipped the question**.
- Claude tự vào Plan (`EnterPlanMode`): lõi gửi `mode_changed`, menu chế độ của thread đang mở chuyển theo.

## Nút trả lời nhanh (T-390)

Câu trả lời kết thúc mà cần user chọn hay đồng ý thì có 1–4 nút ngắn ngay dưới, như app Claude. AI tự gửi bằng công cụ lõi `suggest_replies` ([protocol.md](../adapters/protocol.md) → Công cụ của lõi), giống nhau với mọi AI; AI không có hay không gọi thì không có nút. Studio không đoán nút từ chữ của câu trả lời. Component `ReplyButtons.tsx`, logic `renderer/replies.ts`, dữ liệu ở dòng `worked` của lượt (`replies`).

- **Hiện khi:** đúng lượt cuối (`offerOf`), chat rảnh, không có thẻ quyền, câu hỏi hay plan, không có tin của điện thoại đang chờ, AI và thư mục của chat còn dùng được. Còn sau khi tải lại trang, mở lại chat, fork.
- **Vẽ:** cuối đoạn chat, khung viền mảnh bo góc, tự xuống hàng. Câu khuyên đứng đầu là nút chính (`perm-allow`), còn lại nút phụ (`perm-ghost`). Chữ thường, hiện đủ, dài thì xuống dòng, không cắt: chữ trên nút là chữ gửi đi.
- **AI tự nói thêm sau lượt** (Claude, khi một lệnh nền xong): nút của câu trước mất ngay, lõi cũng từ chối (`withoutOffer`, `offerIn`).
- **Bấm là gửi ngay** như một tin user gõ; chữ và ảnh đang soạn trong ô còn nguyên, focus về ô nhập. Cả hàng khoá sau lần bấm đầu. Không duyệt thẻ nào, không đổi chế độ.
- **Bàn phím:** `Tab` tới được, có viền focus, nhãn nhóm "Quick replies"; không tự lấy focus, không phím tắt.
- **Nút đã cũ** (điện thoại vừa gửi trước, chat đã rewind): lõi trả `reply_over`. `withoutClick` gỡ tin vừa vẽ và hàng nút, chỗ đó ghi "That reply was not sent: the chat has moved on since." tới tin kế; không có Retry, không đổ chữ vào ô.
- **Không có nút:** chat Codex mở trước T-390 (không nhận công cụ mới), việc vắng mặt.

Test: `replies.test.ts`, `ReplyButtons.test.tsx`, e2e `replies.spec.ts` (AI giả "offer-replies"); AI thật `packages/core/src/replies/replies.live.test.ts`.

## Thẻ lệnh (T-394)

Khối code một dòng có nhãn shell (`powershell`, `pwsh`, `ps1`, `bash`, `sh`, `shell`, `zsh`) là lệnh AI đưa cho user: vẽ thành thẻ một dòng có nút chạy và Copy, không có dòng tên ngôn ngữ. Khối nhiều dòng vẫn là code thường. Component `CommandCard.tsx`, trạng thái `renderer/runs.ts`, khối nào chạy được `renderer/commandBlock.ts`. Lời dặn AI viết lệnh: `COMMANDS_HINT` (`packages/core/src/terminal/runs.ts`).

- **Không có nút chạy** (chỉ Copy): câu trả lời đang viết, bản tóm tắt, phiên của app khác; lệnh còn chỗ phải điền (`<tên>`, `...`), có ký tự ẩn hay `[REDACTED]`; trên Windows, lệnh có `&&`, `||`, `export` (PowerShell 5.1 không hiểu).
- **Bấm là chạy** trong một tiến trình riêng, ở thư mục của chat (tooltip ghi thư mục), không gõ vào shell đang mở. Lệnh nào hỏi lại, lệnh nào không chạy: [permissions.md](../security/permissions.md) → Lệnh user chạy từ thẻ.

| Trạng thái | Dưới lệnh |
| --- | --- |
| Đang chạy | vòng quay, "Running · 12s", 3 dòng cuối; nút chạy thành nút dừng |
| Xong / hỏng | chấm xanh ✓ "Done in 2s" / chấm đỏ ✕ "Failed after 4s (exit code 1)". Có màu vì app tự đo, khác ✓ xám của danh sách bước |
| Hỏi lại | chỉ lệnh nguy hiểm: dấu vàng `!`, lý do, **Run anyway** đỏ và Cancel |
| Không chạy | "5ilence does not run this." kèm lý do, không có nút chạy |
| Chat đã đổi thư mục, mất thư mục, 4 lệnh đang chạy | một dòng nói rõ, bấm lại được |

- **Show terminal** mở tab Terminal ở đúng lần chạy đó; gõ trả lời ở đấy ([layout.md](layout.md) → Terminal).
- **Ask the AI to fix it** (chỉ khi hỏng): điền ô nhập lệnh, mã và 40 dòng cuối đã che bí mật, không tự gửi; từ đó chat tính là đã đọc nội dung ngoài.
- Trạng thái theo chat, lượt và vị trí khối, nên cùng một lệnh ở hai câu trả lời là hai thẻ. Nạp lại trang thì lấy lại từ lõi (`terminal.runs`); tắt Studio thì mất.
- Điện thoại: [phone.md](phone.md) → Thẻ lệnh.

Test: `commandBlock.test.ts`, `runs.test.ts`, `CommandCard.test.tsx`; e2e `command-card.spec.ts` (AI giả "give-commands").

## Code block và diff trong câu trả lời

`CodeView.tsx`, gọi từ `MarkdownMessage` cho mọi code fence (không inline).

- **Code thường** (```` ```python ````): card `--surface-1`, viền `--border-subtle`, bo `--radius-md`. Header mảnh ghi tên ngôn ngữ (mono, muted) và nút **Copy** (đổi thành "Copied" 1,5 giây). Body mono 12.5px / 20px, syntax highlight, không đánh số dòng.
- **Diff** (```` ```diff ````/`patch`, hoặc nội dung có `@@ -`/`---`+`+++`): parse bằng `unifiedDiff.ts`. Header gồm icon, đường dẫn (bấm mở file nếu hợp lệ theo `parsePathRef`), `+N −M`, Copy (chép diff gốc). Khối có nhiều file thì mỗi file một thẻ, Copy chép phần của file đó. Dòng nội dung trông như đầu file (xoá `-- ghi chú` thành `--- ghi chú`) vẫn hiện là dòng xoá/thêm (T-288). Không hiện `diff --git`/`index`/`---`/`+++`/`@@`. Không parse được (không có dòng +/−) thì render như code thường.
- **`DiffTable`** (dùng chung với thẻ Diff):
  - cột vạch 4px: xoá là sọc chéo `--diff-del`, thêm là `--diff-add` đặc; nền dòng `--diff-*-bg`; số dòng giữ màu muted;
  - số dòng lấy từ `@@` (xoá dùng số cũ, thêm dùng số mới), không có `@@` thì ẩn cột số;
  - phần chữ khác nhau giữa cặp dòng xoá/thêm (nới tới ranh giới từ) tô `mark.chg` màu `--diff-*-chg`;
  - hàng "⋯ N dòng không đổi" giữa các hunk;
  - không hiện ký tự `+`/`−`, có `aria-label` "thêm"/"xoá".
- **Syntax highlight** (T-281): `syntax.ts` gọi Shiki (`shiki.ts`, nạp khi gặp code đầu tiên; engine JavaScript, không WASM, không `eval`; mỗi ngôn ngữ một chunk, nạp khi gặp). Scope TextMate ánh xạ sang class `tk-*` với màu `--syn-*` (bảng `RULES`). Không dùng `innerHTML`.
  - Tô theo lát ~12 ms rồi nhường, nên file dài không làm đứng cửa sổ; lần đầu tô ngay, đang stream thì đợi 120 ms sau lần đổi cuối; dòng chưa có token hiện chữ thường.
  - Token chỉ được dùng khi ghép lại đúng bằng chữ của dòng (`TokenLine`): màu đến muộn không bao giờ đổi nội dung hiện ra, kể cả trên thẻ duyệt.
  - Diff: bản cũ và bản mới tô riêng (`codeRows.ts → sidesOf`), nên chuỗi hoặc chú thích nhiều dòng bị xoá không làm sai màu các dòng sau. Thẻ Diff, thẻ duyệt và Lesson tô từ đầu file (tới 2.000 hàng; xa hơn thì từng hunk); ```` ```diff ```` tô từng hunk.
- **Ký tự ẩn** (điều khiển, rộng 0, đảo chiều chữ như `U+202E`) hiện thành ô đỏ ghi mã, ở mọi chỗ hiện code kể cả lệnh trên thẻ duyệt: code có thể đọc khác với thứ thật sự chạy. Copy vẫn đúng nguyên văn.

## Link và đường dẫn file

- Link http(s) và đường dẫn file trong `code` (`calc.py:4`) dùng cùng font và cỡ với chữ thường (không mono), nét mảnh `font-weight: 400`, màu xanh `--link`, không nền, gạch chân 1px; hover đổi sang `--link-hover`. Token `--link` có bản dark và light trong `theme/tokens.css`. Bấm đường dẫn mở file trong workspace.
