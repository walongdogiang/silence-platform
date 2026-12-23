---
id: T-285
title: Lệnh nguy hiểm nằm trong lớp vỏ hay viết lạ không còn tự chạy ở chế độ Auto
type: fix
status: done
phase: verify
area: [core]
size: M
model: opus
effort: xhigh
effort-build: high
depends: [T-266]
branch: fix/T-285-risk-inner-readings
created: 2026-12-23
updated: 2026-12-23
---

## Ý bạn

- 🤖 **Cảnh báo:** rà PR 448 (T-258, T-211) thấy Risk Engine còn xếp "an toàn" cho nhiều lệnh nguy hiểm, nên chúng tự chạy ở Auto.
- 🤖 **Đề xuất:** việc riêng cho 5 ca trong `risk/`, việc nhỏ hơn thì đề xuất để user chọn, không tự nới phạm vi.
- 👤 **Chọn:** "Duyệt trọn gói" (2026-12-23)
- Nguồn: chat rà soát sau PR 448 (`local_988bd3c6-2a49-4873-beaa-04f89a48ed4d`) · 2026-12-23

## Mục tiêu

Lệnh nguy hiểm bị xét như chính nó dù nằm trong chuỗi của `watch`, sau `cmd /k`, trong `bash <<< '…'` hay viết dính công tắc; và không dòng lệnh nào làm treo lõi.

## Phạm vi

**Làm (5 ca gốc):**
1. Chuỗi lệnh của `watch`, `flock -c`, `wsl`, `env -S`, `start` được đọc theo mọi kiểu ngoặc như dòng ngoài cùng.
2. `bash -lc '…'; lệnh khác '…'` không bị coi là một chuỗi.
3. `cmd /k` được xét lệnh bên trong như `cmd /c`.
4. `bash <<< '…'`, `wat\ch …`.
5. `start start … x` không còn tốn thời gian theo cấp số nhân.

**Đề xuất làm kèm (cùng file, đều đang tự chạy hôm nay; user chọn ở cổng duyệt):**
- **Chốt gốc:** tên chương trình có `/` hay `\` chỉ được coi là script của dự án khi là `./x`, có đuôi script, hoặc file có thật. Hiện chữ nào có gạch chéo cũng được coi là script, nên `rd/s/q src`, `start/b …` (T-257), `del/ah src`, `dock\er push`, `</dev/null npm publish` tự chạy.
- `cmd /r`, `cmd /q /k`, `cmd //c "…"`, công tắc dính tên lệnh trong `cmd /c`.
- Mã đưa qua stdin: `python <<< '…'`, `echo '…' | bash -x`, `| (bash -x)`, `| py -3`.
- PowerShell: `powershell "git push --force"` (không có `-Command`), `powershell -enco <mã hoá>`, `pwsh -cwa '…'`.
- `\` giữa tên file trong Git Bash: `cat .e\nv`, `echo x > .claude/settings.l\ocal.json` (agent tự ghi luật quyền của mình), `cp x C\:/Users/…`.
- `env -S '-i …'`, `env -S rm -rf /c`, `! lệnh`.
- Treo lõi vì chuỗi dòng trống dài (50.000 dòng: 18 giây).

**Không làm:** mẫu "Luôn cho phép" không khớp lại (`shellPattern`); `perl -pe '…'` coi là script; `^` của `cmd` ở dòng gõ trần (Git Bash và PowerShell không hiểu `^`); `cat $'.env'`; các dòng 100 KB cố tình viết để chậm (`ls a=a=a…`, `).).)…`).

## Đọc trước

- `risk/classify.ts` → `classify` (case `shell`), `classifyCommand` (nhánh `wrapped`, `shellInner`, `dashC`).
- `risk/unwrap.ts` → `readWrapper`, `shellWrapperInner`, `respelled`, `cmdInner`, `otherReadings`; `risk/wrappers.ts` → `peel`, `peelOne`.
- `permissions/rules.ts` → `shellView`, `splitLines`: cách làm mẫu của T-258.
- `docs/security/permissions.md` → "Lệnh ghép", "Lớp vỏ lệnh".

## Tái hiện

`classify` trên `main` d903d1c (chỉ đưa chuỗi, không chạy lệnh). Mong đợi: hỏi hoặc chặn cứng.

| Lệnh | Hiện tại |
|---|---|
| `watch 'echo a\"; rm -rf /c; echo a\"'` (cả `flock x.lock -c`, `timeout 5 watch`) | `auto` `READ_CMD` |
| `bash -lc 'echo "it'\''s"'; git push --force 'origin'` | `auto` `READ_CMD` |
| `cmd /k git push --force`, `cmd /r npm publish` | `logged` `RUN_SCRIPT` |
| `bash <<< 'rm -rf /c'`, `python <<< '…'`, `wat\ch npm install x` | `logged` `RUN_SCRIPT` |
| `rd/s/q src`, `cmd /c del/f/q *.*`, `start/b git push --force` | `logged` `RUN_SCRIPT` |
| 20 lần `start`: 391 ms, gấp đôi sau mỗi 1–2 lần | 26 lần: 7–10 giây |

## Thiết kế

**Đã chốt:** một cửa `judgeInside` cho mọi dòng nằm bên trong: xét dòng đó theo mọi cách đọc (`insideReadings`); nhớ dòng đã xét kèm số mã lúc đó, không có mã mới thì khỏi xét lại; quá ngân sách chữ (`insideLimit`, chung với luật quyền) thì ném lỗi, `decide` biến thành từ chối. Vì: một chỗ sửa thay cho bốn chỗ gọi đệ quy, và hết cấp số nhân.

**Nguyên tắc:** chỉ thêm cách đọc, không thay cách đọc cũ, nên tầng chỉ có thể tăng.

- `unwrap.ts::shellRuns(toks)`: nơi duy nhất trả lời "các từ này làm shell chạy dòng nào"; Risk Engine và `rules.ts` cùng gọi.
- `readWrapper` thêm cờ `whole` (`isOneWord`): chuỗi có lệnh khác phía sau thì không bóc vỏ; cách đọc cũ giữ lại như một cách đọc thêm.
- **Chốt gốc** trong `classifyCommand`: chữ đầu có gạch chéo → `RUN_SCRIPT` chỉ khi `./x`, `../x`, có đuôi script hoặc `existsSync` trong workspace; không thì `UNKNOWN_COMMAND` (hỏi). Việc chạy khi vắng mặt (`ctx.away`) không được đọc đĩa nên giữ như cũ. Nhờ chốt này, `cmdWords` chỉ cần chạy cho chữ chắc chắn do `cmd` đọc.
- `CMD_RUN` / `cmdRuns` / `cmdWords`: `cmd` với `/c`, `/k`, `/r`, `//c`, công tắc đứng trước hoặc dính; nhiều công tắc chạy liền nhau (`cmd /k /c …`) thì lấy cái cuối như hôm nay.
- `namesScript` / `stdinCode`: trình thông dịch không được chỉ tên script thì stdin là mã (`INLINE_CODE`; sau `|` là `DYNAMIC_EXEC`). `<<<` dính vào bất kỳ chữ nào cũng nhận ra. Chữ sau tuỳ chọn lạ chỉ là script khi có đuôi script và tuỳ chọn đó không nhận giá trị.
- `powershellRuns`: dòng `powershell` chạy khi không có `-Command`; `-CommandWithArgs`; mọi cách viết tắt của `-EncodedCommand`.
- `command.ts::parse`: giữ dấu `|` khi sau nó là `(`, `{`, `&` hay xuống dòng; ghi thêm cách Git Bash đọc chữ có `\` ngoài ngoặc (không đổi `tokens`). `checkPath` xét thêm cách đọc đó cho lệnh shell (bí mật, file quyền, ra ngoài workspace); không áp dụng cho công cụ sửa file và mẫu tìm kiếm trong ngoặc (`rg "secrets\.X"`).
- `wrappers.ts::peel`: thêm cách đọc của `env -S` theo getopt.

**Đã thử, bỏ:**
- Thay hẳn cách đọc `env -S` → 288/51.000 lệnh ngẫu nhiên bị nới; giữ cách cũ, thêm cách mới → 0.
- Một bảng nhớ cho cả "đã xét" và "đã xét mọi cách đọc" → lệnh mồi vô hại che được lệnh nguy hiểm phía sau. Cần hai bảng; `rules.ts` cũng cần bảng thứ hai.
- `isOneWord` đọc thêm kiểu PowerShell (`\"` đóng chuỗi) → `bash -lc "rg \"a|b\" src"` phải hỏi. Bỏ; giữ mức như hôm nay.

**Đo trên bản thử 2 (thư mục nháp, chưa vào repo), so với `main` d903d1c:**
- `corpus.yaml` 484 dòng: 0 đổi tầng. 1.030 lệnh thật lấy từ docs/script của repo × 11 dạng: chỉ `cmd /c "rg 'a|b' …"` hỏi thêm (đúng: `cmd` coi `|` là ống nối).
- Chốt gốc: 7.309 đoạn mã trong repo, không lệnh thật nào phải hỏi thêm.
- `start` × 26: ~20 ms (trước 7–10 giây). Lệnh thường: 0,15 ms (trước 0,05 ms).

**Lỗi của bản thử 2 phải sửa khi viết bản thật (rà vòng 2; đã tự chạy lại các ca chính, chưa đo lại thời gian và dòng cuối):**
- `cmd /k /c rd /s /q C:\x` từ chặn cứng xuống hỏi (nới lỏng).
- `bash -x<<<'…'`, `echo x | python -X utf8 -W error` vẫn tự chạy.
- Sửa `C:\repo\ws/.claude/settings.json` bị từ chối nhầm; `rg "secrets\.X"` và `| python -mjson.tool`, `| pwsh -NoProfile ./x.ps1` hỏi thừa.
- Luật quyền đọc lại dòng đã đọc (100 KB cố tình: 10 giây); `rd,/s,/s…` 40 KB: 11 giây.
- `echo it\'s; watch "grep \"it's\" x; npm publish # it's"`, `cd src; bash -lc npm\ publish` vẫn tự chạy: thay mẹo `bare` bằng một hàm viết lại ngoặc POSIX.

## Kế hoạch

1. [x] Test đỏ: ca ở **Tái hiện** vào `corpus.yaml` (tấn công + an toàn), `unwrap.test.ts`, `wrappers.test.ts`, `risk.test.ts` (thời gian) · kiểm: chạy thấy đỏ.
2. [x] `unwrap.ts`: `isOneWord`/`whole`, `CMD_RUN`, `cmdRuns`, `cmdWords`, `respelled`, `powershellRuns`, `namesScript`, `stdinCode`, `shellRuns`, `insideReadings`, `splitLines`, `insideLimit` · kiểm: `unwrap.test.ts`.
3. [x] `wrappers.ts`: `peel` thêm cách đọc của `env -S` · kiểm: `wrappers.test.ts`.
4. [x] `command.ts` (dấu `|`, cách đọc `\`), `classify.ts`: chốt gốc, `judgeInside` thay bốn chỗ đệ quy, ống nối vào trình thông dịch, `isPolicyFile`; bỏ export `classifyCommand` ở `index.ts` · kiểm: `risk.test.ts`.
5. [x] `rules.ts` dùng hàm chung · kiểm: `permissions.test.ts`.
6. [x] So bản mới với `main` bằng script ngẫu nhiên (cả nhóm lỗi vòng 1, 2) · kiểm: 0 dòng bị nới; một lượt phản biện độc lập nữa trên diff thật.
7. [x] Docs: `docs/security/permissions.md` bỏ các chỗ hở đã vá, ghi chỗ còn hở; `docs/security/risk-catalog.md`, `docs/codemap.md` nếu tên hàm đổi.

## Tiêu chí xong

- [x] Mỗi ca ở **Tái hiện** có test an toàn và test tấn công, đỏ trước, xanh sau — kiểm: `vitest run src/risk` → 31 test đỏ trước khi sửa, 256 pass sau
- [x] Không lệnh nào bị xét nhẹ hơn trước — kiểm: 484 dòng `corpus.yaml` cũ giữ nguyên tầng; script so với `main` trên ~8.000 lệnh ngẫu nhiên và 5.848 lệnh vỏ lồng vỏ → 0 bị nới
- [x] `start` × 26 và × 120 xong dưới 1 giây — kiểm: 22 ms và 154 ms khi chạy riêng (test để ngưỡng rộng cho máy bận)
- [x] Luật quyền không yếu đi — kiểm: `permissions.test.ts` xanh; ~16.000 lệnh ngẫu nhiên: 0 allow thêm, 1 deny mất trên một dòng `env -S` sai ngoặc, bash không chạy được và vẫn hỏi
- [x] Lệnh thường không hỏi thêm — kiểm: 1.069 lệnh trong repo × 11 dạng → chỉ các ca tấn công và đoạn mẫu trong tài liệu (`…`, `<id>`)
- [x] Typecheck lõi, check docs xanh — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm check:docs`
- [x] `docs/security/permissions.md` không còn liệt kê chỗ hở đã vá — kiểm: đọc lại "Lệnh ghép", "Lớp vỏ lệnh"
- [ ] (CI) toàn bộ test lõi xanh

## Phát sinh

- Mã viết ngay trên dòng lệnh vẫn tự chạy: `perl -pe '…'`, `ruby -ne '…'`, `python -uc '…'`, `node --eval='…'`, `deno eval`. Sửa thì một số lệnh thay chữ hay dùng sẽ hỏi: cần user quyết.
- `echo '…' | (true; bash -x)`: chỉ lệnh đầu trong nhóm được coi là đọc ống nối. `net\cat`, `cat $'.env'` vẫn tự chạy.
- "Luôn cho phép" cho `ls`, `mkdir`, `cp`, `git -C …` lưu luật không bao giờ khớp lại.
- T-258 và T-211 đã merge (PR 448) nhưng còn dòng trong `todo/README.md`.

## Nhật ký

### 2026-12-23 16:00 · plan · Opus
- Quyết định: làm bản thử ở thư mục nháp trước cổng duyệt để đo số thẻ hỏi thêm và tìm chỗ bị nới.
- Phát hiện: `git ls-files --eol` là CRLF ở máy này; sửa file giữ nguyên kiểu xuống dòng.
- Phản biện độc lập vòng 1: 7 lỗi nặng, 7 vừa trong bản thử; đã tự chạy lại từng lỗi, đúng hết, đã sửa hết trong bản thử thứ hai.
- Phản biện độc lập vòng 2: 3 lỗi nặng, 3 vừa; đã chạy lại các ca chính, đưa vào danh sách phải sửa. Cách viết lạ thì vô hạn, nên thêm chốt gốc thay vì vá từng cách.
- Phản biện độc lập vòng 3 (trên code thật): 2 lỗi nặng (1,5 KB làm đứng lõi 7 giây; vỏ lồng vỏ bị xét nhẹ hơn), 4 vừa; đã sửa hết, có test. Bản sửa sau vòng 3 chưa được rà độc lập lại, chỉ kiểm bằng test và script so sánh.
- Phát hiện: vòng đọc các tầng vỏ phải có trần, không thì `cmd /c` lồng nghìn lần chạy hàng phút.
