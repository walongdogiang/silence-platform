---
id: T-073
title: Làm gọn kit agent theo 7 điểm review còn lại
type: chore
status: in-progress
phase: verify
area: [agent-kit, docs]
size: M
model: opus
model-build: sonnet
depends: []
branch: chore/T-073-kit-trim
pr:
created: 2026-12-03
updated: 2026-12-14
---

## Ý bạn

- 👤 **Yêu cầu:** review bộ hướng dẫn agent (CLAUDE.md, AGENTS.md, skill, memory, docs) xem có thừa token, lặp, cũ không.
- 🤖 **Trả lời:** 7/10, 10 điểm; 3 điểm nặng (quyền git, luật đóng băng, memory cũ) đã sửa ở PR #334.
- 👤 **Yêu cầu:** "làm gọn kit theo 7 điểm review còn lại (tách skill todo, chuyển phần CI ra khỏi AGENTS.md, rút ngắn codemap), đo /context trước và sau để biết tiết kiệm được bao nhiêu token"; tự làm tới merge, không hỏi.
- Nguồn: chat «/code-review review xem project tôi xây» (`local_fbb69cd5-5666-481d-b14f-57df3b280852`) · 2026-12-14

## Mục tiêu

Bớt token nạp mỗi phiên và mỗi lần gõ `/todo`, bỏ luật lặp ở nhiều nơi, để agent grep `docs/codemap.md` ra đúng một dòng ngắn. Đo được số token trước/sau.

## Phạm vi

**Làm** (7 điểm review còn lại):
1. Tách skill `todo` thành lõi + file tham chiếu.
2. Luật **Kết thúc lượt** / **Icon chú ý** chỉ ở `CLAUDE.md`; `cards.md` mục 5 chỉ giữ mẫu.
3. Chi tiết CI của `AGENTS.md` sang `docs/ci.md`.
4. Bỏ luật lặp: "chỉ commit khi xong trọn" (2 lần trong AGENTS.md + memory), "Tự quyết hay hỏi" (memory nhắc lại AGENTS.md).
5. Bỏ 3 dòng thừa ở `CLAUDE.md` (đọc docs/README, file lớn, path bị chặn).
6. `docs/codemap.md`: mỗi dòng ngắn, grep ra đúng một dòng.
7. ~~`docs/README.md`: bỏ cột trùng với `description`~~ — bỏ điểm này: phản biện vòng 2 so 27/27 hàng, cột "Mục đích" khác `description`, cắt là mất nội dung.

**Không làm:** các mục `[kit]` khác ở Later (T-077, T-135, T-160, T-215…); đổi nội dung luật (chỉ dời chỗ / bỏ bản trùng); sửa `scripts/todo-*.mjs` ngoài test đọc skill.

## Thiết kế

**Đo token.** `/context` là lệnh gõ tay, agent không chạy được. Thay bằng `claude -p --output-format json` chạy trong worktree: tổng token đầu vào của một phiên mới (gồm system prompt, CLAUDE.md + AGENTS.md, profile, mục lục memory, hook đầu phiên), và token của từng file = (lời nhắn có nội dung file) − (lời nhắn trống). Script `measure.sh` chép ở cuối Nhật ký. Model mặc định của CLI (Sonnet) — tokenizer cùng họ.

Trước khi sửa (2026-12-14, `origin/main` 995fbfa + #334):

| Đo | Token |
|---|---|
| Phiên mới (nạp sẵn) | 49 045 |
| `CLAUDE.md` riêng (trừ AGENTS.md) | ~1 760 |
| `AGENTS.md` | 4 344 |
| skill `todo` SKILL.md | 12 041 |
| `todo/cards.md` | 3 535 |
| skill `task-git` | 3 758 |
| `docs/codemap.md` | 14 863 |
| `docs/README.md` | 4 556 |

**Tách skill `todo`** (đã chốt sau phản biện vòng 1):
- `SKILL.md` lõi giữ cả vòng đời (cổng duyệt, Tiêu chí xong, Ghi nhật ký, Đóng việc…): gần như mọi việc đi qua plan → đóng đều cần, tách ra chỉ làm agent đọc thêm và dễ sót luật.
- `reference.md`: **Điều phối giữa các phiên**, **Chuyển giao**, **Việc cha / việc con** — chỉ cần khi có lệnh/sự kiện tương ứng. Lõi ghi rõ khi nào đọc file này.
- Dọn worktree giữ nguyên ở lõi (đủ 3 điều kiện, "không tự xoá thư mục chính"); `cards.md` → 3 bỏ bản tóm tắt điều kiện (ghi sai điều kiện 2), chỉ trỏ về SKILL.
- **Đã thử, bỏ:** tách 4 file (lõi + lifecycle/sessions/parent-child) — phản biện chỉ ra cổng duyệt và đóng việc vẫn phải đọc `lifecycle.md`, tiết kiệm thật chỉ khi xem bảng.

**CI:** chọn `docs/ci.md` (type reference, có trong mục lục) thay vì rule `paths: .github/workflows/**`: CI đỏ không đụng file workflow nên rule không tự nạp; skill `task-git` → **CI đỏ** trỏ tới `docs/ci.md`. `AGENTS.md` giữ: mọi PR có `ci-ok`, merge khi xanh, test TS đọc file docs thì thêm vào `studio_docs` (một dòng), luật test RED.

**Memory:** chuyển (không xoá) `commit-only-when-done.md` và `no-guessing-choices.md` sang `~/.claude/projects/D--vuhieu-5ilence/memory-archive/` (ngoài thư mục memory, hoàn tác được), bỏ 2 dòng ở `MEMORY.md`. Giữ `design-proposals-options`, `options-as-bullets`, `clickable-next-steps`: có ý repo chưa ghi.

**Codemap** (bản rẻ, sau phản biện): thêm dòng đầu "grep từ khoá, không đọc cả file"; tách các hàng > 500 ký tự thành nhiều hàng hẹp (mỗi hàng một câu hỏi), đoạn "Luồng một lượt chat" thành danh sách bước. Codemap không nạp mỗi phiên, nên lợi ích là grep ra dòng ngắn, không phải bớt token phiên.

**Đo:** số chính là token từng file (tất định). Số cả phiên có nhiễu (gitStatus, hook đầu phiên đổi theo giờ) nên đo lại "trước" và "sau" cùng lúc: một worktree tạm tách từ `origin/main` và worktree này sau khi commit. Memory nạp được khi chạy trong worktree (đã thử: phiên `claude -p` trong worktree trích được dòng đầu MEMORY.md).

**Kiểm không mất luật:** script so dòng — mọi dòng không trống của file cũ (SKILL.md, AGENTS.md, CLAUDE.md, cards.md, codemap) phải còn nguyên văn ở một file mới, trừ danh sách dòng cố ý sửa/bỏ in ra để rà tay.

**Ràng buộc không được phá:** không đổi nghĩa luật nào; test `scripts/todo.test.mjs` (ví dụ dòng việc con) đọc đúng file mới; mọi link "skill todo → mục X" trong repo còn trỏ đúng.

## Kế hoạch

1. [x] Đo trước — đã làm, số ở Thiết kế.
2. [x] Tách `.claude/skills/todo/SKILL.md` → lõi + `reference.md`; sửa tham chiếu: `cards.md:61` ("SKILL → Việc cha"), `_template-parent.md`, `docs/adr/0006-session-coordination.md` (`code:` thêm `reference.md`), `scripts/todo.test.mjs` (đọc `reference.md`), tham chiếu nội bộ thành chéo file. Kiểm: `node --test scripts/todo.test.mjs`; `rg "Việc cha / việc con|Chuyển giao|Điều phối giữa"` trỏ đúng file; script so dòng.
3. [x] `cards.md` mục 5 và Nguyên tắc viết: bỏ câu nhắc lại luật của `CLAUDE.md`, giữ mẫu + một dòng trỏ.
4. [x] `CLAUDE.md`: bỏ 3 dòng thừa. `AGENTS.md`: mẹo `rg -m1` + "grep codemap"; gộp 2 dòng "chỉ commit khi xong trọn"; chuyển chi tiết CI sang `docs/ci.md` (mới), thêm vào `docs/README.md`; `task-git` → CI đỏ trỏ `docs/ci.md`.
5. [x] `docs/codemap.md` tách hàng dài. Kiểm: `pnpm check:docs`; awk độ dài dòng; script so tập `` `…` `` trước/sau.
6. [x] Memory: chuyển 2 file sang `memory-archive/`, sửa `MEMORY.md` và link `[[…]]` trong `options-as-bullets`, `workflow-conventions`, `verify-before-recommending`, `auto-proceed-after-self-review`, `design-proposals-options`.
7. [x] Đo sau bằng cùng script; ghi bảng trước/sau vào file này và PR.

## Tiêu chí xong

- [x] Phiên mới nạp ít token hơn trước, có số trước/sau — kiểm: `measure.sh` (phiên mới, 2 lần) → 49 045 → 48 388 (−657): repo −506 (đo A/B cùng lúc 48 894 → 48 388), memory −147
- [x] Skill `todo` lõi ≤ 9k token (trước 12.0k); lõi nói khi nào đọc `reference.md` — kiểm: `measure.sh` → 8 912 (−3 129, −26%); `reference.md` 3 466; dòng 12 SKILL.md trỏ khi nào đọc
- [x] Không mất luật: mọi dòng cũ của SKILL.md, cards.md, AGENTS.md, CLAUDE.md còn nguyên văn ở file mới, trừ danh sách dòng cố ý sửa (rà tay, ghi ở Nhật ký) — kiểm: script so dòng → SKILL 5, cards 5, AGENTS+CLAUDE 7 dòng khác, đều là chỗ cố ý sửa
- [x] `docs/codemap.md` không dòng nào > 500 ký tự, không mất tên file/hàm hay từ mô tả nào — kiểm: script so tập `` `…` `` và tập từ ngoài backtick trước/sau → dài nhất 497 (trước 1 070), thiếu 0 span, thiếu 0 từ
- [x] `AGENTS.md` không còn chi tiết workflow CI, `docs/ci.md` có đủ — kiểm: script so dòng (AGENTS.md cũ ⊆ AGENTS.md + docs/ci.md) → 6 dòng CI có nguyên văn trong `docs/ci.md`
- [x] Memory: không file nào trong `memory/` còn nhắc `commit-only-when-done`, `no-guessing-choices`; 2 file nằm trong `memory-archive/` — kiểm: `grep -r`, `ls` → grep rỗng; 2 file ở `memory-archive/`
- [x] Check theo phạm vi xanh — kiểm: `pnpm check:docs`, `pnpm check:rules`, `node --test scripts/` → 32 docs OK, 6 rule OK, 61 pass
- [ ] CI xanh — kiểm: `ci-ok` của PR
- [ ] (user) Phiên mới gõ `/todo` vẫn ra bảng và thẻ việc như trước

## Phát sinh

- Codemap đọc cả file vẫn ~15k token (+418 vì thêm hàng); lợi ích chỉ là grep ra hàng ≤ 500 ký tự. Muốn bớt thật thì tách codemap-core / codemap-studio.

## Nhật ký

### 2026-12-14 · plan · Opus
- Quyết định: phản biện độc lập vòng 1 ra 5 lỗi (tách 4 file không tiết kiệm, mức ≤6k quá sát, đo phiên nhiễu, kiểm codemap thiếu, tham chiếu sót) → nhận cả 5, sửa Thiết kế/Kế hoạch/Tiêu chí.
- Quyết định: phản biện vòng 2 (vòng cuối) ra 4 lỗi: Dọn worktree trỏ vòng + điều kiện cũ ở `cards.md:103`; cột Mục đích của docs/README không trùng description → bỏ điểm 7; thiếu script đo; link memory hỏng → sửa cả 4.

`measure.sh` (chạy: `bash measure.sh <nhãn> <thư mục repo> [file…]`):

```bash
#!/bin/bash
# usage: measure.sh <label> <repo dir> [files...]
# prints total input tokens of a fresh headless session, then per-file token cost (prompt with file minus prompt without).
label=$1; dir=$2; shift 2
cd "$dir" || exit 1
tok() { claude -p --output-format json --max-turns 1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const u=JSON.parse(s).usage;console.log(u.input_tokens+u.cache_creation_input_tokens+u.cache_read_input_tokens)})'; }
b1=$(echo "Reply with exactly: OK" | tok); b2=$(echo "Reply with exactly: OK" | tok)
echo "$label session_start $b1 $b2"
for f in "$@"; do
  t=$( { echo "Reply with exactly: OK"; echo; cat "$f"; } | tok )
  echo "$label $f $((t-b2))"
done
```

### 2026-12-14 · verify · Opus
- Kết quả đo (token, Sonnet qua `claude -p`): phiên mới 49 045 → 48 388; skill todo 12 041 → 8 912 (+ `reference.md` 3 466 khi cần); cards 3 535 → 3 318; AGENTS.md 4 344 → 3 920; CLAUDE.md riêng ~1 760 → ~1 560; codemap 14 863 → 15 281; `docs/ci.md` 874 (chỉ đọc khi cần).
- Quyết định: chuyển **Bỏ việc** sang `reference.md` (hiếm dùng) để lõi dưới 9k; trước đó lõi 9 062 rồi 9 015.
- Phát hiện: đo lại bản gốc lệch đúng 151 token so với lần đầu = 2 dòng memory đã bỏ (147) → cách đo ổn định.
