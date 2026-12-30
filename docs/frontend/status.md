---
description: Chỉ báo trạng thái phiên — run pulse, bảng chú ý nhiều chat, gộp Read, duyệt plan 4 nút, tool_pending, session rail, task list; 3 tầng model/harness/UI, state machine, lộ trình S0–S5.
type: spec
code:
  - apps/studio/src/renderer/runStatus.ts
  - apps/studio/src/renderer/chatMeta.ts
  - apps/studio/src/renderer/components/ChatPane.tsx
  - apps/studio/src/renderer/components/ChatHistoryPanel.tsx
  - apps/studio/src/renderer/contextUsage.ts
  - apps/studio/src/renderer/attention.ts
  - apps/studio/src/renderer/components/WindowCorner.tsx
---
# Chỉ báo trạng thái phiên

Mục tiêu: lúc nào user cũng trả lời được 4 câu hỏi mà không phải đọc log:

1. **Còn sống không?** Đồng hồ đang chạy, có nhịp.
2. **Đang làm gì?** Nhãn bước: Reading, Running, Editing…
3. **Có cần tôi không?** Đang chờ duyệt quyền hoặc duyệt plan.
4. **Đã tốn bao nhiêu, đã đổi gì?** Token/context, thay đổi file, task còn lại.

Mọi chỉ báo đều **do renderer dựng từ event của lõi**. Model không tự viết ra chúng; renderer không gọi model (xem `frontend-boundary`).

## Tham khảo

| Nhóm | Claude Code | Cursor | Codex / khác | 5ilence |
| --- | --- | --- | --- | --- |
| Run pulse | Spinner, nhãn hoạt động, elapsed, token, Stop | "Generating…", Stop | "Working (Ns • esc to interrupt)" | Nhãn bước + `Working · 1m 12s · 5.9K tokens` |
| Chờ user | Phiên "waiting on you" | Thẻ Accept/Run | Approval prompt | `Waiting for approval` + chấm ở lịch sử |
| Task list | TodoWrite, checklist ghim | Agent To-dos | `update_plan` | `update_steps` (T-348, mục **Danh sách bước**) |
| Context | `Context 8%`, auto-compact | Vòng % | "% context left" | `UsageRing` (đã có) + báo compact (S2) |
| Changes | `+N −M`, Create PR | Review changes, Keep/Undo all | PR | Tổng `+N −M` (S2); PR sau v1 |
| Environment | Máy, folder, nhánh | Workspace, nhánh | | Workspace + nhánh (S2) |
| Background | Lệnh nền, ■, "N finished" | Background Agents | | Mục **Background tasks** (T-351.3) |
| Cost | `/cost` | Usage dashboard | | S5 (Phase 6) |

## Kiến trúc

```mermaid
sequenceDiagram
  participant R as Renderer
  participant M as Main (IPC)
  participant E as Lõi (utility process)
  R->>M: rpc session.prompt
  M->>E: JSON-RPC qua MessagePort
  loop mỗi model call
    E-->>R: trace, thinking, token
    E-->>R: tool_start … permission? … tool_end
    E-->>R: cost {input_tokens, output_tokens, usd}
  end
  E-->>R: done {stop} | error
  R->>E: session.context (cập nhật UsageRing)
```

- `cost` được phát **sau mỗi model call**, không phải một lần mỗi lượt. Renderer cộng dồn trong `RunMeter` (`runStatus.addCost`).
- Abort: `session.abort` từ chối các thẻ quyền đang chờ và mọi lệnh tới sau đó (không hiện thẻ), rồi dừng CLI. Bấm Dừng lúc lõi còn chuẩn bị lượt thì lõi không gửi tin cho CLI và phát `done` (stop=interrupted) ngay (T-110). "Stopping…" còn lại chỉ là thời gian CLI tự dừng model call đang chạy.

## State machine lượt

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> working: send / approve plan (startRun)
  working --> awaiting_permission: permission
  awaiting_permission --> working: Allow / Deny
  working --> stopping: Stop (markStopping)
  awaiting_permission --> stopping: Stop
  stopping --> idle: done{stop:"abort"}
  working --> idle: done / error (run = null)
```

Bên trong `working`, nhãn bước (Planning → Thinking → Reading…) đi theo hợp đồng ở [chat.md](chat.md). `runPhase()` chỉ thêm ba pha phủ lên trên: `working`, `awaiting_permission`, `stopping`. Stop thắng permission.

## Run pulse (S1 — đã làm)

Vị trí: dòng summary của lượt live (`AgentMeta` trong `ChatPane.tsx`), thay chữ "Working…" cũ. Xong lượt thì quay về `Worked for Ns` như cũ.

| Pha | Hiển thị | Màu |
| --- | --- | --- |
| working | `Working · 1m 12s · 5.9K tokens` | `--text-secondary` |
| working, Claude đang tự thử lại (T-306) | `No connection. Trying again (attempt 3) · 1m 12s · …`, hoặc `The AI is overloaded. Trying again (attempt 3) · …` | `--text-secondary` |
| awaiting_permission | `Waiting for approval · 1m 12s · …` | `--accent` |
| stopping | `Stopping… · 1m 12s · …` | `--text-muted` |

Quy tắc:

- Dòng thử lại theo sự kiện `retrying` của lõi (`RunMeter.retry`), số lần là số Claude báo. Hết khi API trả lời (trước cả chữ đầu tiên: Claude có thể còn suy nghĩ), khi lượt xong, hay khi Claude thử lại vì lý do khác (429, chưa đăng nhập: vẫn là Working). Stopping và Waiting for approval thắng. Không lưu cùng chat; tải lại trang giữa chừng thì hiện lại ở lần thử kế. Máy chủ nhận mà không trả lời cũng ghi "No connection" vì Claude không báo khác. Chỉ có ở Claude; điện thoại chưa hiện.
- Elapsed tính từ lúc gửi (`turnStartedAtRef`). Đồng hồ tick 1s **chỉ khi lượt live**, dùng `font-variant-numeric: tabular-nums` để chữ không nhảy ngang.
- Token = **output** của lượt, format bằng `fmtTok`. Chưa có `cost` thì không hiện phần token.
- Tooltip: `This turn: 12K input · 800 output · $0.0042` (VI: `Lượt này: …`). Input cộng qua nhiều call nên lớn hơn kích thước context; đó là số đã tính phí, không phải context.
- Mọi nhãn (pulse, tooltip, thông báo lỗi) theo ngôn ngữ UI ([i18n.md](i18n.md)); ví dụ trong file này ghi bản tiếng Anh. Động từ bước lưu trong lịch sử bằng tiếng Anh (`Read`, `Searched`…) và chỉ dịch lúc hiển thị (`stepText` trong `chatMeta.ts`).
- Lịch sử (`ChatHistoryPanel`): mỗi chat một chấm màu, xem **Chấm của danh sách chat**.
- Không toast, không âm thanh, không đếm ngược giả.

## Run indicator

Một ngôn ngữ chuyển động cho **mọi thứ đang chạy**, để nhìn lướt là biết flow còn sống và đang ở bước nào. Component `RunIndicator.tsx`, CSS `.run-ind*` / `.run-shimmer` trong `styles.css`.

| Chỗ | Icon đầu dòng | Shimmer chữ |
| --- | --- | --- |
| Summary lượt live (`Working · Ns`) | có | không |
| Bước cuối đang chạy (`msg-step.active`) | có, nằm ở lề trái để bước xong và bước đang chạy thẳng hàng | có |
| `Planning next moves` khi chưa có bước thật | có (là bước đang chạy, đứng riêng, chưa có nhãn "Explored") | có |
| Nhãn `Thinking` khi đang suy nghĩ | có | có |
| Ảnh SVG đang vẽ (`VisualBlock`) | có | có |
| Thread đang chạy trong lịch sử | có (`sm`) | không |

Theo pha (`runPhase`):

| Pha | Icon | Shimmer |
| --- | --- | --- |
| working | sao 4 tia màu `--info`, chỉ xoay đều (không co giãn, sáng cố định), 1,5s mỗi nửa vòng | dải sáng quét ngang chữ, 2,2s |
| awaiting_permission | tròn vàng `!`, đứng yên; chữ "Waiting for approval" | không |
| awaiting_answer | bong bóng vàng `?`, đứng yên; chữ "Waiting for your answer" | không |
| stopping | sao chậm lại (4s), mờ; chữ bước về `--text-muted` | không |

### Dấu "chờ bạn" (T-329)

`WaitMark.tsx`, cùng hình và màu với app điện thoại ([phone.md](phone.md)), nên nhìn ở đâu cũng hiểu như nhau:

- **Tròn vàng `!`** = chờ duyệt: thẻ quyền, plan, điện thoại xin ghép, việc chạy nền cần bạn xem.
- **Bong bóng vàng `?`** = AI hỏi: thẻ câu hỏi, việc chạy nền dừng để hỏi.
- Dùng ở: dòng trạng thái và bước của lượt, danh sách bước, Away jobs.
- Chỉ hình có màu (`--attention`), chữ bên cạnh giữ màu chữ. Đứng yên, `aria-hidden`; chỗ dùng phải có chữ, tooltip hoặc nhãn.
- Bàn tay (`Hand`) chỉ còn là chế độ quyền Manual (`PermModeMenu.tsx`).

Quy tắc:

- Icon dùng `--info` (xanh), không dùng accent, để không lẫn với "awaiting approval". Theme sáng có `--info` riêng, đậm hơn (`tokens.md` → Nghĩa màu). Vẽ bằng SVG (không dùng ký tự ✻) để giống nhau trên mọi máy và tự theo 6 theme.
- Planning là một bước như mọi bước nhưng **chỉ khi nó là việc đang làm** (narration cuối). Có bước thật thì Planning biến mất khỏi danh sách, không đứng lại in đậm. Thinking/Thought không vào danh sách bước (đã có block riêng); khi đang Thinking thì không bước nào "đang chạy". Bước cuối cũng hết "đang chạy" (thành quá khứ, mất sao) ngay khi có kết quả tool (`tool`) hoặc model bắt đầu viết câu trả lời (`token`); lúc đó chỉ sao ở tiêu đề lượt còn chạy. Planning chưa kịp có bước thật mà model đã trả lời thẳng thì cũng biến mất. Không còn dòng chữ tĩnh `msg-status-brief` lặp lại bước đang chạy.
- Shimmer chỉ ở **một** dòng cụ thể nhất (bước đang chạy hoặc Thinking), không ở summary, để mắt có một chỗ để nhìn.
- Shimmer làm bằng `mask-image` trên khối chữ `inline-flex` (rộng bằng chữ), nên áp đều cho động từ, chi tiết và badge mà không cắt icon.
- Bước đang chạy từ 3s trở lên hiện thời gian đã chạy (`msg-step-time`, từ `narrate.at` do `tool_start` gắn). Dưới 3s không hiện để Read/Search nhanh không nháy số.
- Lượt xong thì icon biến mất (về `Worked for Ns`). Không vẽ ✓ vì dòng `worked` không phân biệt xong hay bị dừng.
- Chỉ animate `transform`, `opacity`, `mask-position`, không có timer JS. `prefers-reduced-motion`: icon tĩnh, bỏ shimmer.

## Danh sách bước (T-348, T-396)

Việc nhiều bước thì nhìn một chỗ là biết AI định làm gì, đang ở bước nào, còn bao nhiêu; giống nhau với Claude, Codex, agy. AI tự gửi bằng công cụ lõi `update_steps` ([protocol.md](../adapters/protocol.md) → Công cụ của lõi); việc ngắn và câu hỏi thì không có danh sách. Component `StepsCard.tsx`, dòng `steps` trong `ChatLine`, `steps.ts::putSteps`.

Thẻ viền mảnh ở cuối lượt, dưới câu trả lời, trên các thẻ báo (file bị chặn, Checks, review, lỗi). Mỗi lượt một thẻ; lần cập nhật sau thay lần trước.

- **Dòng đầu:** một câu của AI nói nó sắp làm gì (`intro`, có thể không có), bên phải là `3/5 · 18m`: bước đang làm và tổng thời gian đã đo.
- **Giờ của từng bước** ở lề phải, dưới 1 giây thì không ghi. Lõi đo (`steps/track.ts`), không phải AI khai: bước bị nhảy qua không có giờ, quay lại bước cũ thì cộng tiếp, lúc chờ user bấm duyệt hay trả lời thì đồng hồ dừng, hết lượt thì dừng hẳn. Danh sách đổi giữa chừng thì bước giữ nguyên chữ giữ giờ và việc đã làm.
- **Dòng dưới bước đang làm:** việc AI đang làm lúc này (`Editing i18n.ts`), `Waiting for your approval`, hoặc câu hỏi đang chờ. Lượt đã xong mà chat còn lệnh chạy nền: `Still running in the background: …`.
- **Bấm vào một bước** (chỉ bước có sửa file hay chạy lệnh): file đã sửa, lệnh đã chạy và `passed` / `failed`. Cũng do lõi ghi. Chỉ kể việc đã kết thúc: file sửa hỏng, lệnh bị từ chối hay còn chờ duyệt thì không kể. Lệnh AI cho chạy nền ghi `Started … in the background`, không kèm kết quả: nó xong hay hỏng thì xem Background tasks. Mũi tên chỉ hiện khi rê chuột hoặc focus, đứng trước giờ để cột giờ thẳng hàng.

| Bước | Icon | Chữ |
| --- | --- | --- |
| Xong | tròn đặc xám có ✓ (không xanh lá: AI tự báo, chưa phải kết quả kiểm) | `--text-muted`, để bước đang làm nổi lên |
| Đang làm | vòng quay | `--text-primary`, đậm vừa |
| Đang làm, có thẻ quyền hay câu hỏi chờ user | dấu "chờ bạn" (`!` hoặc `?`) đứng yên | như trên |
| Đang dở mà lượt đã dừng hay đã xong | vòng tròn có ba chấm (`StepMark.tsx`) | như trên |
| Chưa làm | tròn nét đứt (`StepMark.tsx`) | `--text-muted` |

Bốn dấu cùng cỡ 14px, cùng nét 1,5px.

Khi lượt kết thúc:

- Xong hết → thu thành một dòng `5 steps done 21m`, bấm để mở. Trong lúc lượt còn chạy thì chưa thu, để thẻ không nhảy.
- Chưa xong hết → thẻ vẫn mở, dòng cuối `Last update: step 3 of 5`. Không tự đánh dấu xong, không viết "đã dừng": AI cũng có thể làm xong mà quên báo.

Giới hạn: chat Codex mở trước T-348 không có công cụ này; chat do điện thoại mở rồi đọc lại từ `chat.jsonl` không có danh sách của lượt cũ. Trên điện thoại: [phone.md](phone.md) → Các bước AI đang làm (T-327.7).

## Bảng chú ý (T-177)

Chạy nhiều chat cùng lúc mà không phải mở từng chat để biết chat nào chờ mình. Một nguồn duy nhất: `attention.ts → chatAttention`, hàm thuần dựng từ state theo session mà `App.tsx` đã giữ cho mọi chat (`runs`, `perms`, `questions`, `plans`, cờ `unread`). Không đổi lõi hay protocol.

Trạng thái mỗi chat, xét từ trên xuống:

| Trạng thái | Khi nào | Chú thích của chấm |
| --- | --- | --- |
| `waiting` · `perm` | Thẻ quyền còn hạn và lượt không đang dừng. Thẻ có `countdown_s` hết giờ thì thôi tính (lõi tự từ chối, không báo) | "Waiting for your approval" |
| `waiting` · `question` | Câu hỏi (`AskUserQuestion`) đang chờ, lượt không đang dừng | "Waiting for your answer"; câu hỏi đầu nằm ở thẻ thông tin của chat |
| `waiting` · `plan` | Thẻ plan chờ Approve và chat đó không chạy lượt nào | "Plan waiting for your review" |
| `running` | Có lượt đang chạy (kể cả đang xếp hàng) | "Running" (chỉ lúc đang chạy: hết lượt thì `title` về `undefined` và `TooltipLayer` xoá tip, T-231, T-247) |
| `new` | Cờ `unread` (chat nền xong / lỗi, hoặc tự đánh dấu chưa đọc), không phải chat đang mở, không lưu trữ | "Done, not opened yet", hoặc lý do hỏng |

- Chat bị ngắt khi 5ilence biến mất giữa lượt (T-359): thẻ thông tin của chat ghi **Interrupted** tới khi có tin mới trong chat. Lần đầu biết thì chat được đánh dấu `unread`, nên đếm vào `new` tới khi mở. Dải và nút: [composer.md](composer.md) → Chat bị ngắt giữa chừng.
- Thẻ plan theo từng chat (`plans`), gửi tin mới trong chat đó (gõ ở Studio hay từ điện thoại) thì thẻ đóng: tin mới là câu trả lời bằng lời cho plan.
- Mở chat bằng bất kỳ đường nào (bấm, Ctrl+Tab, Undo, lúc mở app) đều xoá `unread`.
- **Nút n waiting** ở đầu cột chat (T-372.5): số chat đang chờ của **mọi dự án**, chỉ hiện khi có. Ở đầu cột nên cuộn hay lọc danh sách vẫn thấy, và không đẩy dòng nào. Bấm → chat chờ kế tiếp, như F8. Cột chat ẩn thì nút hiện cột mang chấm vàng, chú thích ghi số chat.

### Chấm của danh sách chat (T-372.2)

`attention.ts → dotOf` / `chatDots`, vẽ bằng `ChatDot.tsx`; không nơi nào tự dựng. Chấm tròn 6px, `role="img"`, có nhãn; ở dòng chat thì thẻ thông tin nói thay chú thích. Nhiều điều cùng đúng thì lấy điều đầu tiên:

| Chấm | Khi nào | Màu |
| --- | --- | --- |
| Chờ bạn | `waiting` ở bảng trên | `--attention` |
| Hỏng | PR của chat xung đột hoặc CI hỏng (đỏ tới khi PR ổn, kể cả chat đang mở; chat lưu trữ thì không). Hoặc chat chưa mở mà lượt cuối kết thúc bằng lỗi, kiểm tra không đạt, hay bị ngắt | `--error` |
| Đang chạy | `running` | `--state-run`, nhấp nháy 1,3 giây xuống 20% (đứng yên khi giảm chuyển động) |
| Xong, chưa mở | `new`; mở chat thì tắt. Cũng là dấu của "Mark as unread" (chú thích "Unread") trên chat đang mở hoặc đã lưu trữ | `--state-done` |

Không có gì để báo thì chỗ chấm để trống, tên vẫn thẳng hàng. Nút n waiting chỉ đếm chat chờ: PR hỏng không vào số đếm.

## Huy hiệu PR ở lịch sử (T-101)

Nhìn danh sách chat là biết PR mà mỗi chat mở đang ở đâu, không phải mở GitHub.

- **Gắn PR vào chat:** lõi gắn khi một lệnh shell của chat có `gh pr create` kết thúc và in link `https://github.com/<owner>/<repo>/pull/<n>` (link đầu tiên; lệnh lỗi "already exists: <url>" cũng gắn). Chạy như nhau cho Claude, Codex, agy vì tên tool đã chuẩn hoá về `shell`. Không tự gắn: `gh pr view` / `gh pr list` (PR khác), PR tạo ngoài chat, `gh pr create` chạy nền (không in link vào kết quả) — các PR này gắn tay được (dòng dưới). Fork không mang PR theo; chat được chuyển sang id mới khi mở lại thất bại thì PR đi theo.
- **Gắn tay (T-194):** ⋯ của dòng chat → **Attach PR…** (sau Fork; chỉ khi lõi TS chạy, mờ khi chat chưa có session id) → hộp thoại "Attach pull request": ô dán link, Cancel / Attach (Enter = Attach, Esc / bấm nền = Cancel). Bấm Attach → nút "Checking…", lõi (`pr.attach`) kiểm theo thứ tự: đúng một link PR github.com (nhận thiếu `https://`, `www.`, đuôi `/files`, `#…`) → chat còn thư mục → thư mục có remote GitHub (mọi remote, kể cả `upstream`, để PR từ fork vào repo gốc vẫn gắn được) → repo của link là một trong các remote đó (không phân biệt hoa thường) → `gh` đọc được PR. Qua hết thì gắn như PR do chat tạo (khoá theo link GitHub trả về, nên `Acme/App` và `acme/app` là một PR) và hộp thoại đóng; trượt thì hiện một câu đỏ dưới ô (link sai dạng, mất thư mục, không có remote GitHub, PR không thuộc repo của chat (kèm các repo), không có PR này, thiếu `gh`, `gh` lỗi), giữ chữ đã dán, không lưu gì. Gắn lại PR chat đã có thì đóng hộp thoại, không đổi gì.
- **Gỡ (T-259):** ⋯ của dòng chat, ngay dưới Attach PR…: mỗi PR của chat một mục **Detach PR #12** (xếp theo số PR, không theo trạng thái, để mục không đổi chỗ khi menu đang mở; chat không có PR thì không có mục nào; hai PR cùng số khác repo thì ghi cả repo: `Detach PR me/app#7`). Bấm là gỡ ngay, không hỏi lại; không tô đỏ vì gắn lại được bằng cách dán link. Áp dụng cho PR gắn tay lẫn PR chat tự mở. Chỉ gỡ khỏi chat này: chat khác cùng PR giữ huy hiệu, PR trên GitHub không đổi. Chat chạy lại `gh pr create` và lệnh in link PR đó thì PR được gắn lại. Gỡ lỗi thì báo như các lỗi khác của menu (Output + hộp báo), huy hiệu giữ nguyên. Menu cao quá cửa sổ thì cuộn trong menu.
- **Trạng thái:** lõi đọc bằng `gh pr view <url> --json …` (không gọi model): ngay khi gắn, khi một lượt của chat có PR mở kết thúc, rồi theo nhịp `docs/pr-watch.md` → Monitor (60 s khi CI chạy / chưa biết xung đột / lỗi đọc, 5 phút khi rảnh, 15 phút sau 24 giờ không đổi). Merged / closed thì thôi đọc. Đọc lỗi thì giữ kết quả cũ kèm ghi chú.
- **Hiển thị:** icon trong khe bên phải dòng chat, kèm số lượng khi chat có từ 2 PR (T-372.3); số và tên PR ở thẻ thông tin. Một chữ cho mỗi PR, theo thứ tự: Merged (tím `--pr-merged`, `GitMerge`) · Closed (xám, `GitPullRequestClosed`) · Conflict (đỏ) · CI failed (đỏ) · Draft (xám, `GitPullRequestDraft`) · CI running / Open (xanh lá, `GitPullRequest`). Chưa đọc được lần nào thì mờ.
- **Nhiều PR:** hiện PR cần chú ý nhất (Conflict/CI failed > CI running/Open > Draft > Merged > Closed; hoà thì PR gắn sau).
- **Trình đọc màn hình** nghe: `#7 Title · owner/repo · Conflict · +3 −1`; nhiều PR: `2 PRs · #9 CI failed · #7 Merged`.
- **Mở PR:** ⋯ → **Open PR #n** (PR đang hiện) hoặc mục Changes ở cột chi tiết (`openExternal`). Icon không bấm được: rê chuột thì khe nhường chỗ cho nút của dòng.
- Code: lõi `packages/core/src/github/prs.ts` (`PrWatch`, `createdPr`), gắn ở `sessions/manager.ts::linkPr`, RPC `pr.list` + thông báo `pr.changed` (`core.ts`); gắn tay: RPC `pr.attach` (`core.ts`, `PrWatch.attach`, `parsePrInput`, `readGithubRepos`), renderer `AttachPrDialog.tsx` (`attachPrError`), mục `chatMenu.tsx::attachPrItem`, `App.tsx` state `attachPrFor`; gỡ: RPC `pr.detach` (`PrWatch.detach`), mục `chatMenu.tsx::detachPrItems`, `App.tsx::detachPr`; Studio main đăng ký mỗi lần lõi lên (`main/index.ts` → `onUp`); renderer `prBadge.ts`, `ChatHistoryPanel` prop `prs`.

## Khối của chat đang mở (T-351)

Cột riêng bên phải hội thoại (T-372.1, [layout.md](layout.md) → Cột chi tiết chat). Việc đang diễn ra ở trên: **Steps**, **Changes**, **Background tasks**, **Outputs**. Thông tin nền là vài dòng mờ ở đáy, sau một vạch mảnh, không có tiêu đề: **Environment**, **Connectors**. Thứ tự cố định, mục không có gì thì không hiện, thứ đã xong mà không cần ai làm gì thì không chiếm dòng (T-388, user duyệt 2026-12-31). Bấm tên mục để gập, nhớ chung cho mọi chat (trừ Steps); khi gập vẫn ghi một thông tin ngắn (số PR, số file, số lệnh đang chạy). Dài quá thì cả cột cuộn.

Không đưa vào: context (vòng cạnh ô nhập luôn hiện), cache (T-387, trên ô nhập). Khung công cụ mở thì cột nhường chỗ hẳn, không giữ dòng tóm tắt: danh sách chat vẫn có chấm và icon PR.

### Steps (T-388)

Bước AI đang làm, để cuộn lên đọc vẫn biết AI tới đâu. Chỉ khi lượt đang chạy và AI có gửi danh sách; lượt hết thì mất, vì thẻ trong chat giữ kết quả. Đầu mục `3/5 · 18m`, dưới là **một dòng** với dấu và giờ như thẻ (mục **Danh sách bước**); bấm đầu mục thì hiện mọi bước. Code: `components/StepsNow.tsx`, `steps.ts::stepsOfTurn`; e2e `steps.spec.ts`.

### Environment, Connectors, Outputs (T-351.2)

- **Environment:** một dòng `thư mục · nhánh`; nhãn **Worktree** khi chat làm ở một worktree của git, kể cả worktree user tự mở. Mục Changes đang mở và đã ghi đúng nhánh đó thì chỉ còn thư mục. Worktree ghi tên repo chính, vì thư mục của nó chỉ là ngày và mã; đường dẫn thật và nhánh ở tooltip. Không có nhánh thì "No branch, at a1b2c3d"; ngoài git thì chỉ có thư mục.
- **Connectors:** máy chủ công cụ ngoài (MCP) mà CLI của chat báo. Cái **Needs sign-in** hay **Failed** luôn có dòng riêng, icon đỏ; còn lại một dòng "3 connectors", bấm mở ra (nhớ chung): mỗi cái một dòng Connected · Connecting…. Không có máy chủ riêng của lõi và cái đã tắt. Máy chủ dùng chung (Settings → Tools) ghi **Shared by 5ilence** thay cho Connected: AI chỉ nối tới lõi, lõi nối máy chủ thật khi có lời gọi (T-379.5). Claude và Codex có báo (Codex: "ChatGPT apps" là máy chủ có sẵn của nó); agy không báo nên không có mục này. Chat chưa mở trong lõi (sau khi mở lại Studio, trước tin đầu) cũng không có.
- **Outputs:** file AI tạo ra trong chat và còn trên đĩa, mới nhất trước.
  - Ở trên là file để xem (tài liệu, ảnh, trang HTML, bảng, âm thanh, phim; theo đuôi file): 3 file đầu, còn lại sau **Show n more**. Mọi file mới khác nằm sau một dòng **+ 12 other files**, bấm để mở ra. Không file nào bị bỏ ra ngoài.
  - Bấm một file: chữ và mã mở trong khung xem file, ảnh mở lớn. Loại app không vẽ được (PDF, Office, HTML, phim, file nén…) và file ngoài thư mục chat: hiện trong Explorer của Windows. Không mở thẳng bằng ứng dụng mặc định, vì một cú bấm trong Studio không được làm chạy thứ AI viết. File đã xoá thì bấm vào là rời danh sách.
  - **Dự án git:** có cả file do lệnh AI chạy tạo ra (vd script xuất ảnh), biết được khi lượt kết thúc. File do kéo code về, đổi nhánh hay khôi phục file cũ mang tới thì không tính.
  - **Ngoài git, file bị gitignore, file ngoài thư mục chat:** chỉ có file AI ghi bằng công cụ của nó, không thấy file do lệnh tạo.
  - File ngoài thư mục chat mà nằm trong thư mục tạm hay thư mục cấu hình (`~/.claude`…) là nháp của AI: nằm trong nhóm file khác.
  - File bạn hoặc chat khác tạo trong cùng thư mục khi lượt đang chạy cũng hiện, vì lõi không phân biệt được với file do lệnh tạo. Tua lại hội thoại thì file của đoạn bị cắt rời danh sách, dù còn trên đĩa. Tối đa 500 file để xem và 500 file khác, mới nhất trước; nhiều hơn thì ghi "over 500".
- **Đọc lại:** khi mở chat, lượt bắt đầu và kết thúc, chat chuyển sang worktree, sau khi tua lại, khi quay lại cửa sổ Studio; trong lượt thì sau công cụ, tối đa 10 giây một lần; 5 và 15 giây sau khi mở chat nếu công cụ ngoài còn đang nối.
- Không làm (user chọn 2026-12-27): Instructions, Memory, công tắc Remote control trong Environment. Memory files có ở bảng Context; Remote control có nút ở thanh tiêu đề và bật cho cả máy, không cho riêng chat.
- Code: `renderer/components/ChatOverview.tsx`, `OverviewSection.tsx`, `outputs.ts`, `chatOverview.ts` (khi nào đọc lại), `App.tsx::openOutput`; lõi `sessions/overview.ts`, RPC `session.overview`, `session.output_path`; e2e `chat-overview.spec.ts`.

### Worktree của chat (T-372.6)

Đứng đầu mục Changes, khi chat chạy trong worktree riêng, có PR hay chưa. Chat ở thư mục chung thì không có: số dòng sẽ lẫn phần của bạn và của chat khác.

- **Một dòng:** tên nhánh (chú thích: ← base, vì sao tách, thư mục), `N files +n −m` so với base; bấm số file thì mở danh sách. ⋯: **Keep branch** (cất nút Merge tới khi có commit, file hay dòng mới; **Show Merge again** để lấy lại) · Copy folder path · **Discard…**
- **Merge into «base»:** khi có thay đổi và chat không có PR đang mở hay đã merge (PR đã đóng thì vẫn gộp được). Lõi commit phần còn lại rồi gộp vào checkout chính, trên máy, không đẩy đi đâu. Gộp xong thì ghi `Merged N files into «base» («commit»)` và nút Close; có thay đổi mới thì Merge trở lại, chỉ tính phần mới.
- **Conflict:** không gì được gộp. Kể file, nút chính là **Ask the AI to fix it**: gửi một tin cố định cho AI của chat (gộp base vào nhánh ngay trong worktree, giữ ý của cả hai bên, kiểm, commit, kể phần đã bỏ), không đụng bản nháp. Nút mờ kèm lý do khi AI đang chạy, đang chờ bạn, chat ở Ask / Plan, hay AI không dùng được. AI xong thì bạn bấm Merge lại.
- **Gộp dở trong worktree** (AI bị dừng giữa chừng, app mở lại): lõi đọc từ git (`worktree.status` → `unmerged`) nên vẫn hiện như conflict, và Merge bị từ chối. Còn dấu `<<<<<<<` trong file thì cũng dừng, có **Merge anyway** cho đúng các file đang kể, khi chúng cố ý chứa dấu đó.
- **Từ chối, kèm lý do:** checkout chính đang gộp dở việc khác (không bao giờ bỏ nó đi), đang ở nhánh khác, worktree đã sang nhánh khác, chat khác đang chạy trong cùng worktree, đang có lần gộp khác. Tin gửi trong lúc gộp thì chờ gộp xong.
- **Kết quả cũng ghi dưới lượt cuối của chat** (dòng `notice`), nên cột đang ẩn hay đã sang chat khác vẫn thấy.
- **Discard…** hỏi lại rồi xoá nhánh và thư mục, chat kết thúc. Chat khác cũng làm ở đó (fork dùng chung thư mục, kể cả chat đã đóng) thì nói tên chat đó, không có nút xoá (T-198); lõi vẫn tự kiểm lần nữa (T-196).
- Code: `components/Worktree.tsx` (`WorktreeChanges`, `fixPrompt`, `keptMark`), `App.tsx` (`wtBlock`, `mergeWorktreeHere`); lõi `worktrees.ts::mergeWorktree`, `manager.ts::worktreeMerge`; e2e `worktree-merge.spec.ts`, `discard-shared-worktree.spec.ts`.

### Changes (T-351.1)

Mọi PR của chat, không phải rê chuột vào huy hiệu. Khi gập ghi số PR (chưa có thì số dòng của worktree), thêm chấm đỏ nếu có PR xung đột, CI hỏng, hoặc worktree có conflict hay gộp không được.

- **Một PR:** icon và màu như huy hiệu, tên (bấm mở GitHub; tooltip có repo và "Checked 2m ago"), `#số +n −m`, chấm CI bên phải (xanh đạt, vàng nhấp nháy đang chạy, đỏ hỏng; không có check thì không có chấm). Chấm chỉ nói về CI: PR xung đột mà CI đạt thì chấm vẫn xanh.
- **Dòng dưới,** chỉ khi có chuyện: **Merge conflicts** · **CI failed: tên check**, nhiều check thì **CI failed (2): …** (tên các check hỏng trong tooltip, bấm mở trang checks) · **Draft** · **CI running** · **Could not refresh**. Nhiều chuyện thì hiện đủ.
- **PR đã merge / đóng:** `#số Merged` hoặc `Closed`, không số dòng, không chấm.
- **Nhiều PR:** thứ tự như huy hiệu, 3 PR đầu, còn lại sau **Show n more**.
- **⋯:** Open on GitHub · View changes on GitHub · Copy link · Refresh (chỉ PR còn mở) · Auto-archive on merge or close (công tắc) | Detach from this chat.
- **Auto-archive on merge or close (T-351.4):** công tắc của cả chat (menu của PR nào cũng hiện cùng trạng thái), mặc định tắt. Bật thì chat tự vào Archived khi **mọi** PR của nó đã merge hoặc đóng; bật lúc PR đã xong hết thì cũng cất theo các luật dưới đây. Chỉ lưu trữ, không xoá.
  - **Chat đang mở thì ở lại** tới khi bạn chuyển sang chat khác (T-351.5), nên không có gì biến mất dưới tay bạn. Tab không ở phía trước thì cất được, tab đóng theo.
  - **Đợi xong mới cất:** chat đang chạy hoặc xếp hàng, còn lệnh chạy nền, đang tua lại, đang chờ bạn (thẻ hỏi quyền, câu hỏi, plan, tin từ điện thoại chưa gửi), hoặc lượt cuối bị ngắt giữa chừng. Đang gõ tên một chat thì cũng đợi.
  - **Chat đã ghim không tự cất,** kể cả khi bỏ ghim sau đó (menu ghi "Not while this chat is pinned").
  - **Mở lại thì ở lại:** PR đã khiến chat bị cất không tính lần nữa. PR mới của chat, hoặc PR đã đóng rồi mở lại, thì tính tiếp. Tắt rồi bật lại công tắc là tính lại từ đầu.
  - Cất xong có thông báo "Archived …" kèm nút **Open** trong 8 giây (không đếm khi cửa sổ đang ẩn).
  - Studio quyết định vì chỉ nó biết chat nào được ghim; lõi kiểm lần cuối (`session.archive` với `if_idle`) và từ chối khi chat chưa xong, Studio hỏi lại sau 30 giây. Studio phải đang chạy (kể cả ở khay); đã thoát thì cất ở lần mở sau.
- **Đọc lại:** ngoài nhịp của huy hiệu, lõi đọc PR còn mở của chat khi mở chat và khi quay lại cửa sổ Studio (PR vừa đọc trong 30 giây thì thôi), khi bấm Refresh (đọc ngay), và khi một PR cùng repo vừa merge vì nó có thể làm các PR khác xung đột. GitHub đang tính lại xung đột thì giữ kết quả cũ. Chạy lại một job của cùng lượt workflow thì chỉ tính lần mới nhất.
- Chưa có: Create PR (T-089); Auto-fix, Merge when ready, Convert to draft (T-009).
- Code: `renderer/components/ChatChanges.tsx`, `PrIcon.tsx`, chữ và màu ở `prBadge.ts::prRow`; `App.tsx::refreshPr`; Auto-archive ở `renderer/autoArchive.ts`, `ArchivedToast.tsx`; lõi `PrWatch.refresh`, `readChecks`, RPC `pr.refresh`; e2e `pr-card.spec.ts`.

### Background tasks (T-351.3)

Thứ AI khởi động rồi không chờ: dev server, bộ test dài, AI con chạy nền.

- **Đang chạy:** mỗi cái một dòng: tên AI đặt (không có thì là chính lệnh; lệnh đầy đủ ở tooltip), đã chạy bao lâu, nút ■. Bấm ■ là dừng ngay, không hỏi lại: chỉ dừng đúng cái đó. Không dừng được (kể cả khi Codex từ chối mà lệnh vẫn chạy, T-366) thì dòng ghi "Could not stop" và bấm ■ lại được; lệnh tự kết thúc đúng lúc đó thì dòng biến mất như thường.
- **Đã kết thúc:** chỉ kể số lệnh hỏng ("4 failed", icon đỏ). Xong tốt hay bị dừng thì không ghi gì (T-388); không còn gì để kể thì mất cả mục, focus đang ở trong mục thì về ô nhập (`useFocusHandOff.ts`, Steps cũng vậy). Đếm từ lúc chat được mở trong lõi; mở lại 5ilence thì đếm lại từ đầu.
- **Lệnh AI đang chờ** kết quả thì không nằm ở đây, nó là bước của lượt.
- **Claude, Codex** có báo. **agy không báo** lệnh nền cho app và không cho app dừng, nên chat dùng agy không có mục này, dù nó có thể đang chạy lệnh nền.
- **Chỉ hiện cái còn biết chắc.** CLI của chat kết thúc (đóng chat, đổi AI, đổi tài khoản, CLI chết, lõi dừng) thì không còn dòng nào "đang chạy". Với Claude, đóng chat, tua lại hay đổi tài khoản không dừng lệnh nền (T-279), nên lệnh đó có thể vẫn chạy trên máy mà không hiện ở đây. Thoát 5ilence thì lệnh nền của các chat còn mở dừng theo.
- Lõi tự báo khi có thay đổi, kể cả giữa hai lượt; Studio không hỏi tiến trình. Điện thoại chưa có mục này.
- AI được giao việc (`delegate`) không nằm ở đây mà ở dòng dưới chat, cột trái (T-372.7, [layout.md](layout.md) → History); review tự động có thẻ riêng. Chưa có: xem output của lệnh.
- Code: `renderer/components/BackgroundTasks.tsx`, `chatOverview.ts::noteBackground`, `App.tsx::stopTask`; lõi `backends/shared/background.ts`, `SessionHandle.stopBackground`, sự kiện `background`, RPC `session.stop_background`; e2e `chat-overview.spec.ts`.

## Ai quyết định cái gì (3 tầng)

Áp dụng cho mọi dòng trạng thái, theo mẫu của Claude Code:

| Tầng | Quyết định | Ví dụ ở 5ilence |
| --- | --- | --- |
| Model | Gọi tool nào, với tham số gì; nội dung chữ (`description`, plan, todo) | `read{path, offset, limit}`, `submit_plan{markdown}` |
| Harness (lõi TS + CLI) | Có những tool nào, thực thi, hỏi quyền, phát event | tool do CLI của hãng định nghĩa; ánh xạ `packages/core/src/backends/*/toolMap.ts`, hỏi quyền `sessions/manager.ts::decide` |
| UI (renderer) | Động từ, thì hiện tại/quá khứ, gộp nhóm, đồng hồ, `+N −M` | `chatMeta.ts`, `runStatus.ts`, `ChatPane.tsx` |

Hệ quả: model không biết các dòng trạng thái tồn tại. Đổi cách hiển thị thì sửa renderer. Chỉ khi cần *dữ liệu mới* (ví dụ câu mô tả) mới phải đổi schema tool, và khi đó phải kèm eval.

## Gộp các lần Read (đã làm)

Mẫu tham khảo: Claude Code hiển thị `Read App.tsx (1–40, 615–629, 835–894)`.

- `narrateToolLive` gắn `file` (đường dẫn đầy đủ) và `ranges` vào bước đọc. Khoảng dòng lấy từ `offset`/`limit` của tool `read`:
  - có cả `offset` và `limit` → `offset–(offset+limit−1)`
  - chỉ có `limit` → `1–limit`
  - chỉ có `offset` → `offset+`
  - không có cả hai → đọc cả file, không hiện khoảng
- `mergeReadSteps` gộp **các bước liền nhau cùng file**. Một bước khác chen giữa (Edited, Searched, hay đọc file khác) sẽ cắt nhóm. Đọc A, sửa A, rồi đọc lại A cho ra 3 dòng, giống Claude.
- Hợp khoảng dòng: sắp xếp, nối các khoảng chồng nhau hoặc liền kề (`1–40` + `41–60` → `1–60`). Một lần đọc cả file thì cả nhóm thành cả file. Quá 4 khoảng thì hiện `… +N`.
- Khi đang chạy, bước gộp lấy động từ của lần đọc mới nhất (`Reading`). Xong thì đổi thành `Read`.
- `file`/`ranges` được lưu trong dòng `narrate` của thread. Thread cũ không có hai trường này thì hiển thị như trước, không gộp.
- Gộp chỉ xảy ra lúc hiển thị (`displaySteps`). Mỗi lần gọi vẫn là một `tool` trong "Tool details".

## Duyệt plan: 4 lựa chọn (S3)

Mẫu tham khảo: Claude Code có Reject / Revise… / Accept / Accept and use auto mode. 5ilence giữ cấu trúc 4 nút nhưng **không có YOLO**: "tự động" chỉ áp dụng cho việc sửa file, có giới hạn rõ ràng và luôn hiện trên màn hình.

| Nút | Hành vi | Lõi |
| --- | --- | --- |
| **Deny** | Bỏ plan, vẫn ở mode Plan, card thu gọn thành "Plan đã bị từ chối" | `session.reject_plan` (mới) hoặc chỉ xử lý ở client |
| **Sửa…** | Mở composer, điền sẵn "Revise the plan: ", giữ plan cũ trong ngữ cảnh | Như "Comment / revise" hiện tại |
| **Duyệt** (mặc định, `Ctrl+Enter`) | Chuyển sang Agent, implement. Mọi quyền vẫn là `ask` | Hiện tại: chuyển Agent và gửi tin "Plan approved — implement." (`session.approve_plan` của Engine đã gỡ ở T-034) |
| **Duyệt + tự sửa file** | Như Duyệt, và tự cho phép `write`/`edit` **trong workspace, cho lượt implement này** | Chưa có (cần cách mới trên lõi) |

Quy tắc cho "Duyệt + tự sửa file":

- Chỉ áp dụng cho tool sửa file trong workspace. `shell`, mạng, MCP, xoá file, và đường dẫn ngoài workspace **vẫn hỏi**.
- Hết hiệu lực khi lượt kết thúc (done/error/Stop). Không ghi vào danh sách quyền đã lưu.
- Không im lặng: composer hiện chip `Tự sửa file · Tắt`, mỗi lần sửa vẫn có DiffCard và checkpoint để Restore, audit ghi `permission.auto` kèm `plan_id`.
- Nút chính (focus mặc định) là **Duyệt**, không phải nút tự động. Cố ý khác Claude, vì nguyên tắc sản phẩm là "permission mặc định `ask`".

## Câu mô tả cho lệnh (`description`, S3)

**Cần, nhưng không bắt buộc.** Hiện nhãn đang chạy là chính câu lệnh (`Running python -c "import …"`): khó đọc với lệnh dài hoặc pipeline.

- Thêm tham số tuỳ chọn `description` (≤ 60 ký tự) cho `shell`, có thể thêm cho `task`. Schema ghi rõ: "Short human-readable label, e.g. 'Run calc tests'". Hướng dẫn nằm trong system prompt của CLI hoặc `DELEGATE_HINT` (`packages/core/src/delegate/delegate.ts`); đề xuất này từ thời Engine Rust, chưa đối chiếu với adapter CLI.
- UI dùng `description` làm `detail` của bước (`Running Run calc tests`). Câu lệnh thật nằm trong tooltip và "Tool details". Không có `description` thì quay lại hiện câu lệnh như hiện tại.
- **An toàn:** card xin quyền luôn hiện **câu lệnh thật**, không bao giờ chỉ hiện `description`, vì model có thể mô tả sai. Remember/allowlist khớp theo lệnh, không theo mô tả.
- Đổi schema tool là đổi harness, nên phải thêm eval task: kiểm có `description` và nó không lệch với lệnh.

## Báo tool sớm (`tool_pending`, Phase 3)

**Có ích nhưng chưa gấp.** (Đề xuất từ thời Engine Rust; chưa đối chiếu với adapter CLI.) Khi đó `tool_start` chỉ phát sau khi model viết xong toàn bộ tool call. Khi model ghi một file lớn, phần tham số có thể stream rất lâu; trong lúc đó UI vẫn hiện "Planning/Thinking", chỉ có đồng hồ chạy.

- Phiên bản nhẹ: adapter của CLI phát `tool_pending{call_id, name}` ngay khi thấy tên tool trong stream, chưa kèm tham số. UI hiện động từ trước (`Editing…`, `Creating…`), rồi điền tên file khi `tool_start` tới. Cùng `call_id` thì thay thế, không tạo bước mới.
- Không parse JSON tham số dở dang (dễ sai). Không hỏi quyền trước khi có `tool_start`.
- Đổi protocol và adapter của từng CLI. Làm cùng chỉ tiêu độ trễ của Phase 3 (TTFT < 1.5s).

## Lộ trình

| Stage | Nội dung | Thay đổi | Phase ROADMAP |
| --- | --- | --- | --- |
| S0 ✅ | Spec này | docs | — |
| S1 ✅ | Run pulse + chấm lịch sử; gộp Read liên tiếp cùng file | renderer (`runStatus.ts`, `chatMeta.mergeReadSteps`) | 1 |
| S2 | **Session rail**: tab "Sessions" trong panel phải, cạnh Lịch sử. Gồm Environment (workspace, nhánh git), Context (dùng lại `contextUsage.ts`/`windowRows`), Changes `+N −M` của các diff đã apply trong phiên (bấm để mở `DiffPane`) | Protocol: event `compact{before,after}`, RPC `workspace.status → {root, branch, dirty}` (git chỉ đọc, có timeout) | 1–2 |
| S3 | **Danh sách bước** ✅ (T-348, mục riêng ở trên); còn lại: hiện trong rail, Plan card dùng số bước thật thay cho 8% hard-code. **Duyệt plan 4 nút** (có "Duyệt + tự sửa file"). **`description` cho `shell`**. Abort cắt được stream và tool đang chạy; Stop khi đang chờ duyệt thì tự Từ chối | tools, lõi (`sessions/manager.ts`), protocol, eval mới | 2 |
| Phase 3 | **`tool_pending`**: báo động từ ngay khi biết tên tool | protocol, adapter của từng CLI | 3 |
| S4 | **Background tasks** ✅ cho lệnh nền và AI con của CLI (T-351.3, mục riêng ở trên). AI `delegate` ở cột trái (T-372.7). Còn lại: chat chờ báo cáo thì ghi "Report waits — n background tasks still running" (ý tưởng ShanFlow, 2026-12-09) | tools, runtime, sandbox (Job Object) | 5 |
| S5 | **Cost/Audit**: tổng theo session (không phải toàn cục như `cost.summary`), panel audit | runtime, renderer | 6 |
| — | Create PR, Remote/cloud | ngoài v1 (không bind LAN, commit/push phải hỏi) | sau v1 |

### Session rail (S2) — phác thảo

```text
┌ Lịch sử | Phiên ┐
│ Environment      │  workspace · nhánh main · ● dirty
│ Context    8% ── │  UsageRing + "đã tóm tắt 1 lần"
│ Steps     2/5    │  (S3) danh sách bước
│ Background  1 ■  │  (S4)
│ Changes +530 −69 │  → mở DiffPane
└──────────────────┘
```

Rail là component mới, không dựng lại sidebar hay context panel cũ.
