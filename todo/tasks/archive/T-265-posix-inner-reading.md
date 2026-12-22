---
id: T-265
title: Lệnh nguy hiểm bên trong `sh -c` / `bash -c` không còn tự chạy nhờ dấu ngoặc hay cờ gộp
type: fix
status: done
phase: verify
area: [core]
size: S
model: opus
effort: high
effort-build: medium
depends: [T-256]
branch: fix/T-265-posix-inner-reading
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Yêu cầu** (qua phiên điều phối): đóng hai lỗ hổng tìm ra khi làm T-256; luật chỉ được siết; độ ồn tăng thêm là do user quyết.
- Nguồn: phát sinh T-256 · chat `local_bbd0d5e2-ecb6-4b5f-9161-a6a0d0eb74d5` · 2026-12-22

## Mục tiêu

Lệnh nằm trong `sh -c` / `bash -c` bị xét đúng như khi gõ trần, dù dấu ngoặc hay cờ viết kiểu gì.

## Phạm vi

**Làm:** đọc dấu ngoặc theo POSIX cho `sh|bash|zsh|ash|dash -c`; cờ gộp / cờ đứng trước `-c`; `.exe`; `… | dash|ash`; ask/deny nhìn vào `sh -c` sau lớp vỏ hoặc trong chuỗi lệnh.
**Không làm:** lệnh gõ trần (xem Phát sinh 1); đổi tầng của lệnh `ash`/`dash` xuống; T-257, T-258.

## Đọc trước

- `packages/core/src/risk/unwrap.ts` (`readWrapper`, `raisedInner`, `shellWrapperInner`), `risk/classify.ts` → `classify`, `classifyCommand`, `shellWords`; `permissions/rules.ts` → `segmentViews`, `ruleMatches`.
- `.claude/rules/security-permissions.md`; `todo/tasks/archive/T-256-ash-dash-inner.md`.

## Tái hiện

`classify("shell", …)` trên nhánh PR 413, 2026-12-22:

| Lệnh | Hiện tại | Bản thử |
|---|---|---|
| `bash -lc 'echo ''; rm -rf /c; echo '''` | auto | block |
| `sh -c 'echo a\"; git push --force; echo a\"'` | auto | ask `GIT_DESTRUCTIVE` |
| `bash -c "echo '”; rm -rf /c; echo “'"` | auto | block |
| `sh -c 'echo ";rm$IFS-rf$IFS/c;"'` | auto | ask |
| `bash -lc r'm -rf /c'` | logged | block |
| `sh -ec "rm -rf /c"`, `sh -ce`, `timeout 5 sh -ec`, `busybox sh -ec` | logged | block |
| `sh -ec 'npm test'` | logged | logged |
| `bash.exe -c`, `bash -x -c`, `bash -o pipefail -c`, `sh -c -- "…"`, `sh -c "rm -rf /c" x` | ask | block |
| `curl … \| dash`, `… \| base64 -d \| dash` | ask | block |

## Thiết kế

- a) `raisedInner` cho mọi `sh`/`bash`: đóng hết, nhưng mọi `bash -lc '…'` của Codex phải hỏi.
- b) Thấy ngoặc khó đọc thì hỏi: gần nửa số lệnh thật có `'` nên vẫn ồn.
- c) **Đề xuất:** giữ cách đọc cũ và xét **thêm** cách đọc POSIX; mức nặng nhất thắng nên không nới được.

Đo trên lệnh thật trong lịch sử chat ở máy này (24.019 dòng khác nhau), bản thử của c:
- Dòng nguyên trạng: 0 đổi tầng thành hỏi, 0 bị nới.
- 21.484 lệnh Bash bọc thành `bash -lc '…'` như Codex: 3.107 đang tự chạy; 244 thành hỏi, trong đó 230 là lệnh gõ trần cũng hỏi (đang lọt, vd `gh pr merge … '\''…'\''`), 14 là hỏi thừa. 0 bị nới.

Còn hở, chấp nhận: PowerShell 5.1 bỏ dấu `"` bên trong (`bash -lc 'echo ";./evil.sh;"'`) vẫn tự chạy; chỉ dạng có `$IFS` được hỏi. Đóng hẳn cần biết shell ngoài.

Bản thử: thư mục ghi chú chung của nhóm phiên → `T-265-prototype.diff` (chưa có phần luật, chưa dọn).

## Kế hoạch

0. [x] Chờ PR 413 merge, kéo `origin/main` về nhánh (ff, chưa có commit).
1. [x] Test đỏ: các dòng ở Tái hiện vào `policy/corpus.yaml` và `risk/unwrap.test.ts`; ca an toàn giữ tầng (`bash -lc 'npm test'`, `sh -ec 'npm test'`, `'\''`, chú thích có `'`, heredoc).
2. [x] `risk/unwrap.ts`: đọc từ và cờ theo POSIX (`-ec`, `-x -c`, `-o pipefail -c`, `--`, `.exe`); bỏ dấu ngoặc đã escape, chú thích, thân heredoc trước khi tách lệnh.
3. [x] `risk/classify.ts`: xét thêm các cách đọc đó, cả sau lớp vỏ; `-c` không đọc được → `INLINE_CODE`; `shellWords` không nhớ khi hai cách đọc khác nhau.
4. [x] `permissions/rules.ts`: ask/deny khớp bất kỳ cách đọc nào, cả `busybox sh -c "rm x"` và `cd src && sh -c "rm x"`; allow phải khớp mọi cách đọc.
5. [x] `default_policy.yaml` → `exec_sinks` thêm `ash`, `dash`.
6. [x] `docs/security/permissions.md` (Lệnh gói), `docs/security/risk-catalog.md`.
7. [x] So bản cũ/mới trên lệnh thật; toàn bộ test lõi một lần ở máy.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau, cho mọi dòng ở Tái hiện — kiểm: `pnpm --filter @silence/core exec vitest run src/risk src/permissions` → đỏ 25 ca corpus + 19 test, sau khi sửa 240 pass
- [x] Lệnh an toàn ngoặc thường giữ tầng (`bash -lc 'npm test'`, `sh -ec 'npm test'`) — kiểm: corpus xanh
- [x] Không dòng nào bị nới; hỏi thừa ≤ 14 trên bộ lệnh thật — kiểm: so bản cũ/mới → 24.019 lệnh nguyên trạng không đổi; 21.484 lệnh bọc `bash -lc`: 0 nới, 230 thành hỏi, cả 230 gõ trần cũng hỏi (0 hỏi thừa); ~36.000 dòng ngẫu nhiên: 0 nới (tầng, deny, allow, mẫu nhớ)
- [x] Deny `Bash(rm:*)` khớp `busybox sh -c "rm x"` và `cd src && sh -c "rm x"` — kiểm: `unwrap.test.ts` xanh
- [x] Docs bảo mật khớp hành vi — kiểm: `pnpm check:docs` → OK
- [x] Typecheck lõi và toàn bộ test lõi xanh ở máy — kiểm: typecheck OK; chạy 2 nửa song song → 930 pass, 21 skip, 3 hết giờ (git/worktree, máy quá tải); chạy lại riêng 3 file đó → 56 pass

## Phát sinh

1. Lệnh gõ trần cũng giấu được bằng `\"` (`echo a\"; git push --force; echo a\"`) → T-266 (user chọn tách riêng).
2. Bọc trong `bash -lc`, 11 / 21.484 lệnh thật (heredoc Python có chữ `.ssh`, `curl`…) đổi từ hỏi sang chặn trong khi gõ trần chỉ hỏi: mã của các cách đọc cộng dồn vào một phán quyết (`SECRET_READ` của cách này + mạng của cách kia → `SECRET_EXFIL`).

## Nhật ký

### 2026-12-22 · xong · Opus
- Phát hiện: `bash -lc '…'\''…'\''…'` (cách bọc chuẩn khi lệnh có dấu `'`) trước đây không được nhìn vào bên trong chút nào, chỉ là `RUN_SCRIPT` tự chạy; đây là phần lớn trong 230 lệnh thành hỏi.
- Kiểm với bash thật: 3.000 dòng ngẫu nhiên, 170 dòng chạy lệnh giấu; bản cũ để tự chạy 39, bản mới 0.
- Quyết định: dòng `sh -c` đứng đầu đã đọc từ chữ gốc thì không đọc lại từ các từ do bộ tách lệnh cắt (`headRead`), vì nó cắt sai `'\''` và gây hỏi thừa.
