---
id: T-435
title: Worktree theo quy định của dự án, mặc định ở thư mục chính như Claude desktop; đặt ở .5ilence/worktrees và có tên dễ hiểu
type: feature
status: in-progress
area: [core, studio]
size: L
model:
depends: []
created: 2027-01-02
updated: 2027-01-02
---

## Ý bạn

- 👤 **Hỏi:** 5ilence tạo worktree thế nào, giống hay khác ShanFlow, ai giống Claude hơn.
- 👤 **Muốn:** đặt worktree trong repo ở `.5ilence/worktrees`; đặt được tên.
- 👤 **Hỏi:** có nên tách worktree khi commit không. 🤖 **Trả lời:** không; trước lúc commit các chat vẫn sửa chung thư mục nên phần của nhau đã trộn lẫn.
- 👤 **Muốn:** "làm giống claude code desktop mặc định làm được không, không cứng nhắc, phụ thuộc người dùng quy định thế nào trong file".
- 🤖 **Đề xuất:** mặc định ở thư mục chính, AI đọc `CLAUDE.md` / `AGENTS.md` rồi tự chuyển; nút trong Studio thắng file; vẫn giữ mức Auto.
- 👤 **Chọn:** "ghi thành hai việc, làm worktree trước rồi tới thư mục .5ilence dùng chung" (phần sau: T-436).
- 👤 **Muốn:** nút và quy định trong file trái nhau thì lúc chạy có dòng báo cho người dùng.
- 👤 **Yêu cầu:** báo thôi chưa đủ, phải hỏi xác nhận ngay trong chat; AI đề xuất hướng xử lý, "đừng quá cứng nhắc theo luật app".
- 👤 **Muốn:** AI là bên hỏi và đưa lựa chọn (sửa file quy định, đổi cách làm, hoặc chỉ áp cho chat này), không phải app.
- 👤 **Hỏi:** dùng `AGENTS.md` làm file chung, file riêng của từng hãng chỉ trỏ vào đó, hợp lý hay rủi ro.
- 👤 **Duyệt (2027-01-02):** thiết kế và 4 việc con, kèm gửi `CLAUDE.md` cho Codex khi dự án không có `AGENTS.md`, và một dòng quy định worktree trong `AGENTS.md` của repo 5ilence.
- Nguồn: chat hỏi về logic tạo worktree · 2027-01-02; hai dòng cuối: chat thiết kế T-435 · 2027-01-02

## Mục tiêu

Chat làm theo quy định worktree của từng dự án thay vì luôn tự tách. Dự án không quy định gì thì chat ở thư mục chính, như Claude desktop.

## Phạm vi

**Làm:**
- Nút user chọn cho chat, rồi quy định trong file dự án, rồi mặc định (thư mục chính); nút và file trái nhau thì AI hỏi user trong chat. Mức Auto (tách khi AI sắp sửa) vẫn chọn được, chỉ không còn là mặc định.
- Công cụ của lõi để AI tự chuyển chat sang worktree, dùng chung cho Claude, Codex, agy; dùng lại phần chuyển giữa lượt của T-228. Nhận cả worktree do script của dự án tạo ra, không tạo thêm cái thứ hai.
- Vị trí `<repo>/.5ilence/worktrees/<tên>`, ẩn khỏi git mà không sửa `.gitignore` của repo. Worktree cũ ở `%LOCALAPPDATA%\silence\worktrees` vẫn mở lại, gộp, xoá được.
- Tên theo quy định của dự án; không có thì theo tên chat, trùng thì thêm số. Mức Always cho sửa tên trước khi tạo.
- Cảnh báo khi chat khác đang chạy cùng thư mục chính.

**Không làm:** tách lúc commit; mang thay đổi chưa commit sang (T-089 bước 2); cài thư viện, push, mở PR (T-089); các thư mục khác trong `.5ilence` (T-436).

## Đọc trước

- `packages/core/src/worktrees/worktrees.ts`: `worktreeBase`, `createWorktree`, `findWorktree` (nhận worktree của 5ilence theo thư mục gốc và tiền tố nhánh `silence/`), `restoreWorktree`.
- `packages/core/src/sessions/manager.ts`: `create`, `splitWanted`, `splitAndContinue`, `touchesMain`; `sessions/split.ts`.
- `packages/core/src/backends/claude/toolMap.ts` → `DISALLOWED`: `EnterWorktree` bị chặn vì lõi quản lý worktree và Risk Engine xét đường dẫn theo thư mục của chat.
- Spec nút Worktree: `docs/frontend/composer.md`. Việc cũ: T-228 (tách khi sửa), T-166 (mở lại, fork), T-146 (dọn).
- ShanFlow cho Claude dùng `EnterWorktree` rồi cập nhật phiên theo: `main/session/entered-worktree.ts` (`D:\vuhieu\refs\shanflow.map.md` → Worktree). Chỉ lấy ý tưởng.

**Claude làm gì** (tra 2027-01-02; trang desktop và agent view chỉ đọc qua bản tóm tắt):
- CLI: `.claude/worktrees/<tên>/`, nhánh `worktree-<tên>`, `-w <tên>`, bỏ trống thì tự sinh tên; mặc định tách từ nhánh chính trên remote, `worktree.baseRef: "head"` thì từ commit ở máy. Nhờ Claude giữa phiên thì dùng `EnterWorktree`. [worktrees](https://code.claude.com/docs/en/worktrees)
- Desktop: Worktree mặc định tắt, bật trước khi mở phiên; đổi được vị trí và tiền tố nhánh. [desktop](https://code.claude.com/docs/en/desktop)
- Phiên chạy nền: tự chuyển sang worktree trước khi sửa file, tắt bằng `worktree.bgIsolation: "none"`. [agent view](https://code.claude.com/docs/en/agent-view)

## Bối cảnh

Rủi ro đã thấy khi đọc code, chưa chạy thử:
- Worktree nằm trong thư mục chính thì `touchesMain` sẽ coi mọi lần sửa trong worktree là sửa thư mục chính và chặn hết; lệnh shell có đường dẫn worktree cũng vậy.
- Chat ở thư mục chính sẽ coi worktree của chat khác là file trong dự án: cần luật chặn riêng. Đụng luật quyền, nên theo `.claude/rules/security-permissions.md`.
- Bộ theo dõi file (`packages/core/src/fs/watch.ts`) quét cả repo: cần bỏ qua `.5ilence/worktrees`.
- Repo 5ilence có luật tạo worktree bằng script riêng; Auto tách trước khi script chạy nên dễ thành hai worktree cho một việc.
- AI đọc file rồi làm theo nên có lúc quên; muốn chắc thì user chọn Auto hoặc Always.

Liên quan: T-434 (Claude gọi thẳng CLI) có thể đổi cách đưa công cụ của lõi cho Claude.

## Thiết kế chung

Đã kiểm 2027-01-02: đọc code; thử git và tìm kiếm trên repo tạm (worktree lồng trong thư mục chính).

1. **Bốn chế độ của chat** (`WorktreeMode`): thêm `project`, thành mặc định ở T-435.3. `project` = ở thư mục chính, AI tự chuyển khi quy định của dự án hoặc user bảo; `auto`, `on`, `off` giữ nghĩa cũ. Nút và file trái nhau thì hỏi user (mục 2). Chat cũ giữ chế độ đã ghi trong log. Chat `unattended` mặc định `auto`; chat mở từ điện thoại theo mặc định chung.
2. **Chuyển bằng công cụ của lõi** `move_to_worktree { name?, branch?, base?, path? }` cho cả ba AI, đưa khi chat đang ở checkout chính tách được (`canSplitAt`), trừ chế độ `on` (đã tách sẵn). Gọi xong lõi đặt cờ chờ như dừng mềm T-228; hết lượt CLI thì `splitAndContinue` chạy với đích đã chọn, trong cùng lượt. Không mở `EnterWorktree` của Claude: chỉ Claude có, và lõi xét đường dẫn theo `cwd` của chat.
   - `path`: nhận worktree do script của dự án tạo. Chỉ nhận khi `git worktree list` của chính repo đó có nó, không phải checkout chính, không có chat khác làm trong đó. Lõi **không** gộp, bỏ hay xoá worktree loại này, kể cả khi chuyển hỏng hoặc chat đóng giữa chừng (`splitAndContinue` nay gọi `removeIfDone` ở ba chỗ). Giữ chỗ đường dẫn trong bộ nhớ từ lúc kiểm tới lúc ghi `session.move`, để hai chat không cùng nhận một cái.
   - `branch`, `base`: kiểm bằng git (`check-ref-format`, `rev-parse --verify --end-of-options`), không nhận chuỗi mở đầu bằng `-`; nhánh đã có thì báo AI chọn tên khác.
   - Ask và Plan: từ chối. Manual: hỏi. Auto: chạy, có hiện bước.
   - Đã gọi mà lượt chưa hết: mọi lệnh có thay đổi bị dừng mềm như Auto (ngắt ở lần thứ 6); gọi lần hai thì đích đầu thắng.
   - Lượt bị Dừng, lỗi, hết hạn mức hay lõi chết trước khi chuyển: đích được ghi vào log, lượt sau chuyển trước khi AI làm gì.
   - Lượt này chat đã đổi file ở thư mục chính (công cụ sửa hoặc lệnh shell, so với bản chụp đầu lượt) thì từ chối chuyển, vì điểm hoàn tác sẽ mất; AI báo user. Sửa từ lượt trước thì vẫn chuyển: file ở lại thư mục chính, lời "làm tiếp" nói rõ đó là của chat này, và Hoàn tác về trước lúc chuyển báo phần không trả lại được (`rewindChat.ts::codeFrom` nay coi các lượt đó chỉ đọc).
   - **Nút trái với quy định: hỏi user trước khi sửa hay tạo worktree.** AI nhận ra (quy định là văn xuôi), nói trái ở đâu, đề xuất một hướng và chờ. Lời dặn ở `chatSystem` chỉ nói chế độ đang chọn và "trái thì hỏi", không viết cứng từng ca; user trả lời sao thì làm vậy, trong chat đó không hỏi lại.
     - Hướng thường gặp: chỉ chat này làm theo quy định; chỉ chat này theo nút; sửa quy định trong file cho mọi chat sau (sửa file đi qua quyền như thường).
     - Hỏi bằng thẻ câu hỏi (Claude) hoặc câu chữ kèm nút trả lời nhanh `suggest_replies` (Codex, agy).
     - **AI lo hỏi và đề xuất, lõi lo thực hiện:** tạo, chuyển, giữ quyền, không mất dữ liệu, hiện bước. Lõi không có thẻ riêng cho `off`: nó không đọc được quy định nên chỉ hỏi được có/không, và sẽ thành hỏi hai lần. Đổi lại AI có thể chuyển mà quên hỏi; hậu quả nhỏ vì chuyển không xoá hay sửa file nào. Manual vẫn hỏi như mọi lệnh.
     - `auto`: user chọn worktree của dự án thì chuyển bằng `path`; lệnh chạy script của dự án khi đó không được làm tách thêm cái thứ hai.
     - `on`: đã ở worktree của 5ilence, chưa chuyển lần hai được: AI đề xuất ở lại, hoặc mở chat mới theo dự án.
     - `unattended`: không ai trả lời thì theo nút và ghi lại trong câu trả lời.
     - Claude làm gì (tra 2027-01-02): tài liệu không nói về nút Worktree trái với `CLAUDE.md`; `CLAUDE.md` là ngữ cảnh, không phải luật bắt buộc; vào worktree ngoài `.claude/worktrees/` thì luôn hỏi, trừ Bypass. [memory](https://code.claude.com/docs/en/memory), [worktrees](https://code.claude.com/docs/en/worktrees), [tools](https://code.claude.com/docs/en/tools-reference)
3. **Điểm tách:** commit hiện tại ở máy (như nay); dự án muốn khác thì AI truyền `base` (vd `origin/main`) sau khi tự fetch. Không tự gọi mạng. Ghi lại commit lúc tách; số dòng đã đổi tính từ đó (`worktreeChanges` nay tính lại `baseSha` mỗi lần). Commit đó chưa có trong nhánh sẽ gộp vào thì nút Merge từ chối và nói vì sao, nếu không sẽ kéo cả `base` sang.
4. **Vị trí** `<checkout chính>/.5ilence/worktrees/<tên>`. Ẩn bằng `.5ilence/worktrees/.gitignore` chứa `*`: đã thử, `git status` ở thư mục chính sạch, git và tìm kiếm trong worktree vẫn thấy file, tìm ở thư mục chính không thấy bản sao. Không ghi đè file user có sẵn; thư mục là liên kết trỏ ra ngoài repo thì không tạo.
5. **Tên:** AI đưa theo quy định dự án > tên chat (bỏ dấu, chữ thường, tối đa 40 ký tự) > ngày giờ như nay. Trùng thì thêm `-2`, `-3`, kể cả trùng với tên từng dùng trong log chat hay nhật ký: dùng lại tên thì chat cũ sẽ mở nhầm vào worktree của chat mới. Hai chat cùng giành một tên thì thử số kế tiếp. Chat chưa có tên (Always, tới khi có T-435.4) thì dùng ngày giờ. Tránh tên Windows cấm (`con`, `nul`…). Nhánh không được nêu thì `silence/<tên>`.
6. **Nhận ra worktree của mình:** chỗ cũ giữ luật cũ (thư mục gốc + `silence/`). Chỗ mới: nằm đúng vị trí **và** có bản ghi `worktree.create` với đúng nhánh. Bản ghi bỏ / xoá về sau huỷ bản ghi tạo. Thiếu một điều thì coi là của người khác, không bao giờ xoá.
7. **Quyền giữ như hôm nay:** worktree khác trong `.5ilence/worktrees` được xét như ngoài dự án (`FS_OUTSIDE_WS`: Auto hỏi; xoá cả cây là `FS_DELETE_SYSTEM`: chặn cứng), đúng như khi chúng nằm ở `%LOCALAPPDATA%`. Chat đã chuyển vẫn không được ghi thư mục chính; riêng worktree của chính nó không tính là thư mục chính. Đường dẫn tương đối (`cd ../../..`, `git -C`, `..` sau đường dẫn worktree) được giải ra trước khi xét; không rõ thì coi là thư mục chính. Lệnh dọn từ thư mục chính có thể xoá worktree lồng trong nó (`git clean -ffdx`, chưa thử thật) phải hỏi cả ở Bypass. Luật và lời duyệt riêng của user (`localDir`) luôn đọc ở checkout chính theo git, kể cả worktree nhận từ dự án; nếu không thì luật cấm của user mất khi mở lại chat.
8. **Chung thư mục chính** sẽ là chuyện thường, nên trước khi đổi mặc định phải sửa Hoàn tác: `sessions/turnFiles.ts` ghi cả file chat khác sửa trong lúc lượt chạy là `other`, và `rewindCode.ts` mặc định trả chúng về bản cũ. Lượt có chat khác chạy cùng checkout thì file không do công cụ sửa của chat này ghi, và file chat khác cũng đã sửa từ lượt đó, được xếp vào `conflict` (chỉ trả lại khi user chọn). Kèm một dòng báo khi hai chat cùng chạy ở thư mục chính.

### Đã cân nhắc, bỏ

- Lõi tự đọc `CLAUDE.md` rồi đoán có cần worktree không: quy định là văn xuôi, đoán sai thì tách oan hoặc bỏ sót; AI vốn đã đọc file này.
- File cấu hình riêng cho worktree: thêm một chỗ phải nhớ; để T-436 xét.
- Ẩn bằng `.git/info/exclude`: cũng được, nhưng sửa file chung của repo và còn sót khi xoá thư mục.
- Chuyển ngược về thư mục chính, hoặc chuyển lần hai trong một chat: để sau.

### Rủi ro còn lại

- AI quên quy định và sửa ở thư mục chính. Muốn chắc thì chọn Auto hoặc Always.
- Codex chỉ được đưa `AGENTS.md` (`backends/codex/agentsMd.ts`), nên T-435.2 gửi thêm `CLAUDE.md` khi dự án không có `AGENTS.md`. 5ilence không tự tạo hay sửa file quy định trong dự án. agy: theo tài liệu thì đọc `AGENTS.md`, chưa thử với dự án chỉ có `CLAUDE.md`.
- Worktree nằm trong repo: công cụ quét cả cây mà không theo `.gitignore` (vd vài bộ chạy test) có thể thấy bản sao; worktree chưa cài thư viện có thể dùng nhầm `node_modules` của thư mục chính; Claude có thể nạp thêm `CLAUDE.md` của thư mục cha. Kiểm ở T-435.1.

## Câu hỏi mở

- [x] Tách từ commit nào → ở máy; `base` theo quy định dự án (mục 3).
- [x] Khi user vắng mặt → `unattended` dùng Auto (mục 1).

## Việc con

- [ ] T-435.1 Worktree nằm trong `.5ilence/worktrees`, tên dễ hiểu, quyền giữ nguyên · [chi tiết](T-435.1-place-and-name.md)
- [ ] T-435.2 AI tự chuyển chat sang worktree theo quy định dự án, nhận cả worktree do script tạo · [chi tiết](T-435.2-move-tool.md) · blocked-by: T-435.1
- [ ] T-435.3 Mặc định theo dự án, báo khi hai chat chung thư mục, Hoàn tác không cuốn file chat khác · [chi tiết](T-435.3-default.md) · blocked-by: T-435.2
- [ ] T-435.4 Sửa tên trước khi tạo ở mức Always · [chi tiết](T-435.4-name-field.md) · blocked-by: T-435.3

## Tiêu chí xong

- [ ] Dự án không có quy định: chat sửa file ngay ở thư mục chính, không có worktree nào được tạo — kiểm: e2e của T-435.3
- [ ] Dự án có quy định: chat chuyển sang đúng một worktree trước khi sửa, với Claude, Codex và agy thật — kiểm: bài thử live của T-435.2
- [ ] (user) Mở chat ở repo 5ilence, giao một việc nhỏ: chat làm trong worktree do script của repo tạo, không có worktree thứ hai

## Nhật ký

### 2027-01-02 · design · Opus
- Mức Rủi ro. Một AI riêng rà kế hoạch: 13 lỗi (4 nặng, 7 vừa, 2 nhỏ), nhận cả 13 và đã đưa vào Thiết kế chung mục 2–8; chưa ai rà lại bản sửa.
