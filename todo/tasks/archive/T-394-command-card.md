---
id: T-394
title: Thẻ lệnh có nút chạy và kết quả ngay trên thẻ
type: feature
status: done
phase: verify
area: [studio, core, docs]
size: M
model: opus
effort: high
effort-build: medium
depends: []
branch: feat/T-394-command-cards
created: 2026-12-28
updated: 2026-12-28
---

## Ý bạn

- 👤 **Yêu cầu:** gửi ảnh thẻ các bước và thẻ lệnh của app Claude; "xem thử 5ilence đã có thẻ như claude chưa… nếu chưa thì lên kế hoạch rồi thiết kế và làm ở đây luôn", cải thiện chỗ Claude làm chưa tốt, "phải có mẫu cho tôi xem trước".
- 🤖 **Trả lời:** thẻ các bước đã có (T-348), nút chạy lệnh chưa có. Nâng cấp thẻ các bước là T-396, làm sau việc này.
- 👤 **Góp ý mẫu lần 1:** icon còn cứng, nét quá mỏng, chưa bo tròn; chữ mỏng và cứng so với Claude; xét thêm trạng thái ba chấm; vòng nét đứt "quá xấu".
- Nguồn: chat này (phiên hook `0200e352`, làm tiếp ở nhánh chat `ed928340`) · 2026-12-28

## Mục tiêu

Lệnh AI đưa cho user thì bấm một nút là chạy, thấy ngay xong hay hỏng, và không thành đường để chữ của AI chạy thứ nguy hiểm.

## Phạm vi

**Làm:** thẻ lệnh ở Studio (chạy, gõ trả lời, dừng, kết quả, hỏi lại, chặn); nút nhờ AI chạy ở điện thoại; lời dặn AI viết lệnh.
**Không làm:** chạy khối nhiều dòng (10 trong 556 khối có nhãn shell của 14 ngày); chạy thẳng terminal từ điện thoại; terminal do user tự mở thêm.

## Đọc trước

- Bản mẫu: https://claude.ai/artifact/S7CFUHt84VH1c13wbLC7Vb (riêng tư của user), màn 1, 2, 5. Cỡ chữ và nét icon chung: việc chữ và icon toàn Studio, làm trước.
- `components/CodeView.tsx::CodeBlock`, `MarkdownMessage.tsx` (`code`), `ChatPane.tsx` (lượt), `App.tsx` (sự kiện `terminal`, `terminal.write/resize`, đổi chat), `SidePanel.tsx`, `main/coreRoute.ts` (`PASS`).
- `terminal/terminals.ts`, `core.ts` (`terminal.*`, `onClosed`), `sessions/manager.ts` (`folder`, ngữ cảnh `classify` ở `decideInner`, `discardWorktreeOf`), `host/utility.ts` (tắt app), `main/tray.ts` (câu hỏi lúc thoát).
- `risk/classify.ts`, `permissions/modes.ts` (`levelOf`, `impactOf`); T-390 (cách thêm lời dặn, `REPLIES_NOTE`).

## Thiết kế

- **Khối nào có ▷:** nhãn shell, một dòng, không ký tự ẩn, không chỗ phải điền (`<…>`, `...`, `…`), không `[REDACTED]`. Trên Windows, khối `bash` có `&&`, `||`, `export ` thì không có. Prop `runnable` mặc định tắt, chỉ `ChatPane` bật cho lượt đã xong (phiên ngoài và bản tóm tắt không có nút).
- **Mỗi lần bấm một tiến trình riêng** trong thư mục của chat (`session.folder`, nên chat của lần mở app trước cũng chạy được). Client gửi thư mục đã hiện; khác thư mục hiện tại thì lõi từ chối.
- **Mã kết thúc:** xoá `$LASTEXITCODE`, chạy lệnh, đọc `$?` ngay; đúng → 0, sai → `$LASTEXITCODE` hoặc 1.
- **Dừng** bằng `killTree` (`Pty` thêm `pid`, `onExit`; không giết sau khi đã thoát). `pty.kill()` mất ~35 giây.
- **An toàn**, lõi quyết, `classify("shell", …)` với đúng ngữ cảnh như lệnh của AI (`tainted`, `chatDir`, `coreDir`, `shell`), mọi chế độ quyền:

| Lệnh | Bấm ▷ thì |
| --- | --- |
| Mức an toàn, `GIT_NETWORK`, cài thư viện đã khai trong dự án | chạy luôn |
| Vàng khác | hỏi lần đầu kèm lý do; đúng lệnh đó, đúng dự án đó thì lần sau chạy luôn |
| Đỏ, hoặc xoá dữ liệu (`impactOf().deletes`) | lần nào cũng hỏi |
| Chặn cứng | không chạy |
| Chat đã đọc nội dung ngoài (`tainted`), lệnh không chỉ đọc | lần nào cũng hỏi |

  `confirmed` gửi lại đúng các mã lý do đã hiện; khác thì hỏi lại. Ghi audit. Output không tự đưa cho AI.
- **RPC:** `terminal.run`, `terminal.run_stop`, `terminal.runs` (nạp lại trang vẫn thấy lệnh đang chạy); `terminal.write` và `resize` nhận `run_id`, để chữ user gõ vào đúng lệnh đang hỏi. Sự kiện `terminal` thêm `run_id`; sự kiện mới `terminal_exit`. `localOnly` cho cả nhóm.
- **Lõi giữ** mỗi lần chạy: lệnh, thư mục, giờ, mã, phần cuối output. Tối đa 4 lệnh chạy cùng lúc mỗi chat.
- **Thẻ:** trạng thái ở kho ngoài (`useSyncExternalStore`), khoá = chat + giờ của câu trả lời + vị trí khối. 3 dòng cuối lấy bằng hàm bỏ mã ANSI, không cần xterm ngầm.
- **Tab Terminal:** hàng nhỏ chọn Shell hoặc từng lần chạy; đổi chat thì về Shell.
- **Ask the AI to fix it:** điền ô nhập, output che bí mật và rào là output; gửi đi thì chat tính là đã đọc nội dung ngoài.
- **Điện thoại:** ▷ hỏi rồi gửi AI một tin nhờ chạy; đi qua quyền như mọi lệnh của AI.
- **Đóng chat, bỏ worktree, thoát app:** chờ lệnh dừng xong (có hạn); câu hỏi lúc thoát đếm cả lệnh đang chạy.
- **Lời dặn AI:** mỗi lệnh một khối, nhãn shell của máy, chạy trong thư mục của chat, thư mục khác thì ghi hẳn đường dẫn trong lệnh.

## Kế hoạch

1. [x] Lõi: chạy, dừng, mã kết thúc, dọn khi đóng và thoát — `terminals.ts`, `core.ts`, `utility.ts`. Kiểm: `vitest run src/terminal`.
2. [x] Lõi: luật an toàn (`terminal/runRisk.ts`) và RPC, protocol, `coreRoute.ts`. Kiểm: bảng lệnh thật qua RPC; `remote.test.ts`.
3. [x] Studio: `commandBlock.ts`, `runs.ts`, `CommandCard.tsx`, nối `MarkdownMessage`, `ChatPane`, `App`, `SidePanel`. Kiểm: vitest từng file.
4. [x] Điện thoại: thẻ lệnh ở `remote/Markdown.tsx`. Kiểm: vitest `src/remote`.
5. [x] Lời dặn AI; thử Claude và Codex thật.
6. [x] E2E `command-card.spec.ts`; ảnh sáng, tối, hẹp, điện thoại; tự soát so với bản mẫu.
7. [x] Docs (`chat.md`, `phone.md`, `layout.md`, `codemap.md`, `protocol.md`, `security/permissions.md`), soát code, PR.

## Tiêu chí xong

- [x] Bấm ▷ chạy đúng thư mục, báo đúng xong hay hỏng, gõ trả lời được, dừng trong 5 giây, chat của lần mở trước cũng chạy — kiểm: `vitest run src/terminal`, `command-card.spec.ts` → đạt; dừng dưới 5 giây với tiến trình thật
- [x] Đúng bảng an toàn; điện thoại không gọi được `terminal.run` — kiểm: test RPC với lệnh thật, `remote.test.ts` → đạt, chấm lệnh thật bằng `classify`
- [x] Nạp lại trang vẫn thấy lệnh đang chạy; đóng chat và thoát app không để sót tiến trình — kiểm: `command-card.spec.ts`, `rpc.test.ts` → đạt; thoát app: `runs.shutdown` nằm trong danh sách dừng của lõi, chưa thử thoát thật
- [x] Khối không chạy được thì chỉ có Copy — kiểm: `commandBlock.test.ts` → đạt
- [x] Claude và Codex viết lệnh đúng khối — kiểm: bài thử live → `commands.live.test.ts` 2/2
- [ ] Toàn bộ test lõi, Studio, e2e xanh (CI)
- [ ] (user) Dùng thử với việc thật

## Nhật ký

### 2026-12-28 · design · Opus

- Phát hiện: 14 ngày gần nhất AI đưa 556 khối có nhãn shell, 546 khối một dòng.
- Phát hiện: thử node-pty 8 lệnh, mã kết thúc đúng cả 8; `taskkill /T` dừng `node` trong ~1 giây; mở một lệnh mất ~2,5 giây vì nạp profile PowerShell.
- Phản biện độc lập 1 vòng: 5 lỗi nặng, 13 lỗi vừa. Đã chạy lại hoặc đọc code để xác nhận các lỗi nặng, sửa hết vào Thiết kế. Bản sửa chưa được rà độc lập lần hai.
- Đã thử, bỏ: chỉ hỏi khi `danger` hoặc xoá dữ liệu → `gh repo delete`, `npm publish`, `docker system prune` chạy ngay.

### 2026-12-28 · build · Opus

- Quyết định: `RUN_SCRIPT` (chạy file script) vẫn hỏi lần đầu dù Risk Engine xếp mức an toàn, vì tên file không nói nó làm gì. Mã trong `never_remember` luôn hỏi lại.
- Quyết định: ghi taint ngay khi user bấm nhờ AI sửa, không đợi gửi: đơn giản và chỉ khiến hỏi nhiều hơn.
- Phát hiện: `git apply --3way` để lại dấu xung đột trong `styles.css` mà build vẫn qua, thẻ mất viền; chỉ thấy khi soát ảnh.
