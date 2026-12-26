---
id: T-245
title: Lệnh đọc có ký tự đại diện khớp được tên file bí mật phải hỏi
type: fix
status: done
phase: verify
area: [core, docs]
size: M
model: opus
model-build: opus
effort: high
effort-build: medium
depends: []
branch: fix/T-245-secret-wildcards
created: 2026-12-21
updated: 2026-12-26
---

## Ý bạn

- 👤 **Chọn:** thêm vào Later khi đóng T-243 (2026-12-21); đưa lên đầu Next sau T-341 (2026-12-26).
- 👤 **Chọn:** lệnh đọc có ký tự đại diện khớp được file bí mật phải hỏi, như đọc thẳng `.env`.
- 👤 **Yêu cầu:** `cat *` (lấy hết mọi thứ) thì hỏi user ở cổng duyệt.
- 👤 **Chọn:** "Duyệt, cách 1": nhìn vào thư mục, chỉ hỏi khi lấy trúng file bí mật đang có (2026-12-26).
- Nguồn: chat điều phối đợt 2026-12-26 (`local_86e8be2a-908c-41de-a18b-eeb43b808b9a`) · 2026-12-26

## Mục tiêu

Ở Auto, `cat .e*`, `cat .en?`, `rg -g .env*` tự chạy và đọc được `.env`, trong khi `cat .env` thì hỏi. Xong thì viết bằng ký tự đại diện cũng hỏi như viết đủ tên, còn việc đọc thường ngày không bị hỏi thêm.

## Phạm vi

**Làm:** lệnh shell (bash, PowerShell, cmd) đọc, chép, chuyển hay ghi file; mẫu lọc của lệnh tìm (`rg -g`, `grep --include`, `-Include`, `-Filter`); bộ lọc `glob` của công cụ Grep.
**Không làm:** tìm trong cả thư mục không có ký tự đại diện (`grep -r KEY .`, xem Phát sinh); script của dự án tự mở file; đổi danh sách tên bí mật.

## Đọc trước

- `packages/core/src/risk/classify.ts` → `isSecret`, `judgeWrites`, nhánh `grep` của `classify`
- `packages/core/src/risk/fileUses.ts` → `command`, `find`, `use` (đã đọc ra file mà lệnh dùng, kể cả sau `cd`, qua ống, `-g`, `--include`)
- `packages/core/src/permissions/rules.ts` → `globTokens`, `canMeet` (`named`: mẫu có viết ra một chữ của tên không)
- `docs/security/permissions.md` → "Ký tự đại diện trỏ vào file quyền" (T-302), "Lệnh chỉ đọc làm nhiều hơn chữ của nó" (T-341)
- PR 536 (T-341): nhìn đĩa để khỏi hỏi thừa (`rg foo *.ts` chỉ hỏi khi có file tên bắt đầu bằng `-`)

## Bối cảnh

Đo ngày 2026-12-26, bản lõi ở `e7dccd8d`:

- **Shell thật** (thư mục nháp, file giả): `*` của bash bỏ qua `.env`; `Get-Content *`, `type *`, `findstr x *` thì đọc cả `.env`. `rg -g '*' x` đọc cả file ẩn và file trong `.gitignore`. `type en*` của cmd và `cat ENV~1` đọc được `.env` qua tên ngắn 8.3 của Windows.
- **Lệnh thật** từ nhật ký chat trên máy: 26.602 lệnh khác nhau, 5.401 tự chạy, 1.413 trong đó có ký tự đại diện. Bản nháp của phương án a hỏi thêm **0** lệnh. Chỉ so chữ, không nhìn đĩa (phương án b) thì ít nhất 356 lệnh tự chạy sẽ bị hỏi, phần lớn là `src/*.ts` (vì có thể có `secrets.ts`).
- Viết đủ tên mà cũng tự chạy: `git show HEAD:.env`, công cụ Grep với `glob: ".env"`.

## Tái hiện

Auto, mọi shell: `cat .e*`, `gc .en?`, `type .e*`, `findstr KEY .e*`, `rg -g '.env*' KEY`, `gci -r -Include .e* | gc`, `cp .e* a.txt`, `head id_*`, `cat cred*` → tự chạy (`READ_CMD` / `WRITE_WS`). Mong đợi: hỏi (`SECRET_READ`).

## Thiết kế

Hai lớp, cùng mã `SECRET_READ`, chỉ nâng tầng:

1. **Nhắm vào tên bí mật** → luôn hỏi, không cần nhìn đĩa: mẫu khớp được một `secret_patterns` và có viết ra ít nhất một chữ của tên đó (`.e*`, `*env`, `id_*`, `cred*`). Đuôi file không tính là chữ của tên (`*.json` không nhắm vào `credentials.json`).
2. **Lấy rộng** (`*`, `.*`, `*.json`, `src/*.ts`) → **Đã chốt: a** (user chọn ở cổng, 2026-12-26):
   - **a (khuyến nghị):** nhìn vào thư mục; đang có file tên bí mật bị mẫu đó lấy thì hỏi, không thì chạy.
   - **b:** khớp được là hỏi, không nhìn đĩa.
   - **c:** không bao giờ hỏi.

Chi tiết của a:

- Theo đúng shell: `*` trong bash không tính tên bắt đầu bằng dấu chấm; PowerShell, cmd, `findstr`, shell không rõ, hay PowerShell mở từ bash thì tính. Trên Windows so cả tên ngắn 8.3.
- Chỉ nhìn trong workspace, từng thư mục mà mẫu dẫn tới, tối đa 200 thư mục một lệnh; quá thì hỏi. `**` và mẫu lọc của lệnh tìm chỉ nhìn ngay thư mục được nêu, không đi sâu.
- Việc vắng mặt không nhìn đĩa, chỉ có lớp 1; mã này ở đó là từ chối, như `cat .env`.

Quyết định khác:

- **Chỉ hiện tên file thì vẫn tự chạy** (`ls .env*`, `find -name '.env*'`, công cụ Glob), trừ khi danh sách đó được đưa cho lệnh đọc (`gci .e* | gc`). `ls .env` vẫn hỏi như trước (không hạ tầng nào).
- **Chỉ hỏi, không chặn cứng:** nhãn thêm sau bước xét `SECRET_EXFIL`, vì mẫu không chắc là file đó. `cat .e* | curl …` hỏi, luật "Luôn cho phép" không phủ được.
- **Ghi cũng tính** (lớp 1): `Set-Content .en? x` đè được `.env`.
- Mẫu loại trừ (`-g '!.env*'`, `-Exclude`) và mẫu tìm chữ (`rg '.*foo'`) không tính.
- Công cụ Grep: xét `glob` theo lớp 1 và tên đủ. agy: chuyển thêm field lọc (`Includes`) nếu có; chưa thử được với agy thật vì hết hạn mức.
- Dùng `fileUses` (T-295, T-315) thay vì soi từng chữ, vì nó đã phân biệt mẫu tìm với tên file. **Đã thử, bỏ:** soi mọi chữ của lệnh → `grep ".e*" f` là mẫu tìm, sẽ hỏi thừa.

Còn hở, ghi vào docs: thư mục mà lệnh `cd` ở lần gọi trước đã chuyển tới (lõi không biết), nên lớp 2 có thể nhìn nhầm chỗ; lớp 1 vẫn đúng.

## Kế hoạch

1. [x] Test đỏ: `packages/core/src/risk/secretGlobs.test.ts` (dạng phải hỏi × ba shell, dạng phải chạy, đĩa có và không có file bí mật, việc vắng mặt, công cụ Grep) · kiểm: chạy thấy đỏ đúng các dạng ở Tái hiện
2. [x] `risk/globs.ts`: chuyển `globTokens` + `canMeet` từ `permissions/rules.ts` sang, thêm hàm "nhắm vào tên bí mật" · kiểm: `globs.test.ts`, `permissions/rulesShellPaths.test.ts`
3. [x] `risk/fileUses.ts`: đánh dấu lần dùng chỉ hiện tên (`get-childitem`, `tree`, `find`); `-Include` / `-Filter` nhiều giá trị và khi đi với `Get-Content` · kiểm: `writes.test.ts`, `rulesShellPaths.test.ts`
4. [x] `risk/classify.ts`: `judgeSecrets` dùng chung lần đọc `fileUses` của `judgeWrites`; nhánh `grep` xét `glob`; `backends/agy/toolMap.ts` chuyển field lọc · kiểm: test bước 1 xanh
5. [x] `corpus.yaml` (tấn công và an toàn), `docs/security/permissions.md`, `risk-catalog.md`, `docs/codemap.md` · kiểm: `risk.test.ts`, `pnpm check:docs`
6. [x] So bản cũ với bản mới trên lệnh thật; ba vòng tự tấn công; toàn bộ test lõi một lần ở máy

## Tiêu chí xong

- [x] Các dạng ở Tái hiện hỏi ở Auto với bash, PowerShell, cmd; đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk/secretGlobs.test.ts` → trước khi sửa 12 đỏ, giờ 17 xanh
- [x] Đọc thường ngày vẫn tự chạy (`cat *.json`, `ls *`, `rg x src`, `cat *` khi thư mục không có file bí mật) — kiểm: cùng file test, `reads.test.ts` → xanh
- [x] Không lệnh nào hạ tầng; số lệnh bị hỏi thêm được ghi lại — kiểm: so bản cũ và mới trên 16.948 lệnh thật → 0 hạ, 0 bị hỏi thêm, 5 lệnh vốn đã hỏi có thêm nhãn; repo này không có file tên bí mật nên dự án khác có thể bị hỏi nhiều hơn
- [x] `corpus.yaml` và docs khớp — kiểm: `vitest run src/risk/risk.test.ts`, `pnpm check:docs` → xanh
- [x] Typecheck lõi và toàn bộ test lõi một lần ở máy — kiểm: `pnpm --filter @silence/core typecheck`, `pnpm --filter @silence/core test` → typecheck xanh; lượt trọn bộ: 3046 xanh, 48 đỏ vì hết giờ (CPU 100%, hai chat khác cũng chạy test). Chạy riêng lại thì mọi test đỏ đều xanh; 9 test việc vắng mặt đỏ lâu nhất được so với code cũ: thời gian ngang nhau, code cũ cũng hết giờ (2 test agy chỉ xanh khi nới giới hạn 150 giây)
- [ ] Toàn bộ CI (CI)

## Phát sinh

- Tìm chữ trong **cả thư mục** đọc `.env` mà không hỏi: `grep -r KEY .`, `rg -uu KEY` (đã thử với file giả). Không có ký tự đại diện nên ngoài phạm vi; hỏi thì chạm lệnh dùng hằng ngày, cần đo và user quyết.

## Nhật ký

### 2026-12-26 · design, plan · Opus
- Phát hiện: lần đo đầu ra 0 lệnh trúng; đã kiểm bản nháp bằng các dạng chắc chắn phải trúng trước khi tin con số đó.
- Bước kế: chờ user chọn ở cổng, rồi bước 1.

### 2026-12-26 · build, verify · Opus
- Quyết định: `.*` chuyển sang lớp lấy rộng (không viết ra chữ nào của tên); coi nó là nhắm vào bí mật thì `mv app/* app/.* .` bị hỏi thừa.
- Phát hiện: khoảng 130 cách viết thử tấn công, một cách lọt là `rg -g=.e*` (rg bỏ dấu `=`), đã vá.
