---
id: T-266
title: Lệnh gõ trần không còn giấu được lệnh khác nhờ dấu ngoặc, chú thích hay cách viết lạ
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
effort: high
effort-build: medium
depends: [T-265]
branch: fix/T-266-bare-posix-quotes
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 🤖 **Đề xuất:** đọc lệnh gõ trần thêm kiểu POSIX, tách khỏi T-265.
- 👤 **Yêu cầu:** "Làm T-266".
- 👤 **Yêu cầu:** phản biện lại đề xuất · 🤖 **Cảnh báo:** bản một dòng còn hở PowerShell, `cmd`, tên lệnh viết lạ · 👤 **Chọn:** "Vá cả bốn nhóm"
- Nguồn: phát sinh T-265 · 2026-12-22

## Mục tiêu

`echo a\"; git push --force; echo a\"` bị xét như `git push --force`, không còn trông như một lệnh `echo`.

## Phạm vi

**Làm:** đọc thêm kiểu POSIX cho lệnh gõ trần, của mọi AI.
**Làm thêm (user chọn 2026-12-22):** cách đọc của PowerShell và `cmd /c`; `$IFS`, `{a,b}`, `g\it`.
**Không làm:** PowerShell 5.1 bỏ dấu `"` bên trong `bash -lc`; đổi bộ tách lệnh `risk/command.ts`.

## Tái hiện

`classify` trên `main` sau PR 417: `echo a\"; git push --force; echo a\"` và `echo a\'; git push --force; echo a\'` → `auto`. Mong đợi: `ask` (`GIT_DESTRUCTIVE`).

## Thiết kế

- **Đề xuất:** `risk/unwrap.ts` → `otherReadings` thêm `posixReadings(line)` cho mọi dòng. Classify, luật và mẫu nhớ đã dùng hàm này từ T-265; mức nặng nhất thắng nên không nới được.
- **Đã bỏ:** chỉ áp cho công cụ Bash. Phải truyền loại shell qua `RiskCtx`, thẻ quyền và `rules.ts`; Codex và agy không báo shell nào sẽ chạy.

Đo bản thử (24.019 lệnh thật, gồm 2.535 lệnh PowerShell): 0 nới, 0 hỏi thừa trên 3.766 lệnh đang tự chạy; 5 lệnh hỏi → chặn, đều là `git push` lên `main` bị ngoặc che; 13 lệnh không còn khớp luật allow kiểu `Bash(grep:*)` vì có lệnh khác phía sau bị che; mẫu "Luôn cho phép" không đổi. Bash thật, 1.501 dòng ngẫu nhiên: 283 dòng chạy lệnh giấu, bản cũ để lọt 2, bản thử 0.

Chấp nhận: lệnh PowerShell có `"C:\x\"` (gạch chéo ngay trước dấu ngoặc đóng) có thể bị hỏi thừa; không gặp trong 2.535 lệnh thật.

### Phản biện 2026-12-22 (user chọn vá cả bốn nhóm)

Bản một dòng đúng nhưng thiếu. Shell thật chạy lệnh giấu mà bản đó vẫn cho tự chạy:

| Nhóm | Ví dụ | Bản một dòng | Bản mở rộng | Hỏi thừa / 24.019 |
|---|---|---|---|---|
| Đọc POSIX còn sai | `\ #` (dấu `#` sau dấu cách đã escape), `\$'…'`, `$$'…'`, heredoc `<<\A`, `<<'A B'`, dòng kết giả có thụt đầu | hỏi (nhờ may) | chặn | 0 |
| PowerShell | `echo '’; … ; echo ‘'`, `<# ' #>` | auto / logged | chặn | 0 |
| `cmd /c` | `cmd /c echo '& … & echo '`, `^"` | auto | chặn | 2 |
| Viết khác tên lệnh | `g\it push --force`, `rm$IFS-rf$IFS/c`, `{rm,-rf,/c}` | logged | chặn | 0 |

Ngẫu nhiên với shell thật (số dòng lọt: hiện tại / một dòng / mở rộng): bash 345 dòng chạy lệnh giấu → 1 / 0 / 0; PowerShell 344 → 3 / 1 / 0.
Bản thử: thư mục ghi chú chung → `T-266-prototype.diff`, `T-266-attacks.mjs`.

## Kế hoạch

1. [x] Test đỏ cho bốn nhóm — `policy/corpus.yaml`, `risk/unwrap.test.ts`.
2. [x] `risk/unwrap.ts`: `withoutFalseQuotes` đọc đúng escape, `$$`, heredoc; hàm mới `respelled`, `powershellPlain`, `cmdInner`; `otherReadings` dùng cho mọi dòng.
3. [x] `docs/security/permissions.md`, `risk-catalog.md`, `docs/codemap.md`.
4. [x] So bản cũ/mới trên lệnh thật và shell thật; toàn bộ test lõi một lần ở máy.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: `pnpm --filter @silence/core exec vitest run src/risk src/permissions` → đỏ 19 ca corpus + 7 test, sau khi sửa 254 pass
- [x] Không dòng nào bị nới, gần như không hỏi thừa — kiểm: 24.019 lệnh thật → 0 nới, 2 hỏi thêm (`cmd /c "(echo a)…"`); 20.653 dòng ngẫu nhiên → 0 nới (tầng, deny, allow, mẫu nhớ); shell thật: bash 352, PowerShell 327 dòng chạy lệnh giấu → 0 lọt
- [x] Docs bảo mật khớp hành vi — kiểm: `pnpm check:docs` → OK
- [x] Typecheck lõi và toàn bộ test lõi xanh ở máy — kiểm: typecheck OK; 974 pass, 21 skip, 5 hết giờ chờ trong `splitOnWrite.test.ts`; chạy riêng file đó → 12 pass

## Phát sinh

1. `src/sessions/splitOnWrite.test.ts` hết giờ chờ khi chạy cả bộ test lõi ở máy (T-265: 1 test, T-266: 5 test), chạy riêng thì xanh.
