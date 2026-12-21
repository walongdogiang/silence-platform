---
id: T-215
title: Kit đợt gom — effort cạnh model (T-215), dọn worktree không xoá worktree vừa tạo (T-190), thẻ việc có Cách giải quyết (T-135)
type: chore
status: in-progress
phase: verify
area: [agent-kit]
size: S
model: sonnet
effort: medium
effort-build: medium
depends: []
branch: chore/T-215-kit-batch
pr:
created: 2026-12-22
updated: 2026-12-22
---

## Ý bạn

- 👤 **Yêu cầu:** "kèm model và effort khi đề xuất và code" (T-214, 2026-12-14) → T-215.
- 👤 **Muốn:** thẻ việc có phần cách giải quyết, giọng nghiệp vụ như nhân viên báo cáo sếp (góp ý trên thẻ T-103.6, 2026-12-06) → T-135.
- 🤖 **Cảnh báo:** `worktree-clean.mjs` xoá worktree vừa tạo khi chưa `claim` bên trong (gặp ở T-189, 2026-12-12) → T-190.
- 👤 **Yêu cầu:** gom ba việc `[kit]` này thành một PR (luật tối đa 1 PR kit mỗi tuần) · 2026-12-22.

## Mục tiêu

Một PR kit sửa ba chỗ: file task / thẻ / hook ghi effort cạnh model; dọn worktree không xoá nhầm worktree mới của chính phiên gọi; thẻ việc có mục Cách giải quyết và giọng nghiệp vụ.

## Phạm vi

**Làm:** `todo/tasks/_template.md`, `.claude/skills/todo/SKILL.md` (mục Model, cổng duyệt), `.claude/skills/todo/cards.md`, `.claude/skills/work/SKILL.md` (một chữ ở cổng duyệt), `scripts/todo-brief.mjs` + `scripts/todo.test.mjs`, `scripts/worktree-clean.mjs` + test.
**Không làm:** `CLAUDE.md`, `AGENTS.md`, `.claude/settings*`, `.githooks`; đổi cờ CLI hay dạng `todo-claims.json` (6 phiên khác đang dùng script từ thư mục chính); agent tự đổi effort.

## Bối cảnh

- Gom: T-190 và T-135 làm chung nhánh/PR của T-215; sổ giữ việc chỉ cho một phiên giữ một mã, nên sổ ghi T-215, hai mã kia không ai khác giữ (đã kiểm `todo-claims.mjs list`).
- T-135 đã làm một phần? Kiểm 2026-12-22: `cards.md` chưa có "Cách giải quyết", chưa có luật giọng nghiệp vụ; chỉ có memory của agent. → làm đủ.

## Tái hiện (T-190)

1. Phiên S đứng ở thư mục chính, chạy `todo-claims.mjs worktree T-x --branch … --session S` → sổ ghi chủ worktree = S (`setOwner`), worktree sạch, 0 commit ngoài `origin/main`.
2. Phiên S chạy `worktree-clean.mjs --session S` (skill `task-git` bảo chạy kèm `--session`) trước khi `claim` trong worktree.
3. Mong đợi: giữ. Thực tế: `heldBy()` bỏ qua chủ là chính phiên gọi → không ai giữ; `decide()` thấy `ahead === 0 && known` → **xoá**.

Phiên khác chạy thì không sao (chủ chưa im 2 giờ → giữ). Cờ `--session` vốn để phiên được dọn worktree **đã merge** của mình (pr-merge), không phải worktree trống.

## Thiết kế

**T-190.** a) Trong `cleanWorktrees`, tính thêm `mine` = chủ worktree là phiên gọi (`sameOwner`) hoặc phiên gọi đang `claim` việc có worktree đó; `decide()`: `ahead === 0 && mine` → giữ ("phiên này tạo/đang giữ, chưa có commit"). Nhánh "PR đã merge" vẫn dọn được worktree của chính mình như cũ. b) `worktree` ghi thêm cờ "mới tạo" vào sổ — đổi dạng sổ, phiên khác đang chạy bản cũ không hiểu. **Đã chốt: a** — không đổi cờ CLI, không đổi dạng sổ, chỉ đổi quyết định.
Worktree trống của chính mình bị bỏ rơi thì vẫn được phiên khác dọn khi chủ im ≥ 2 giờ (luật cũ).

**Phản biện (subagent độc lập, 1 vòng):** T-190 a) đúng và tối thiểu, pr-merge vẫn dọn được (nhánh squash có ahead > 0, đi đường mergedHeads); không `--session` vẫn an toàn; khoá đường dẫn khớp (cùng `normPath`/`wtKey`). Góp ý đã áp dụng: effort trống suy theo **model của pha** (Opus high, Sonnet medium) thay vì luật type riêng, để `model: opus` trên việc docs ra high; thêm thẻ **Cổng duyệt** số 6 (không đánh số lại). Còn lại: 6 phiên đang chạy bản cũ vẫn có lỗi T-190 tới khi pull.

**T-215.** Field `effort:` (low | medium | high | xhigh) cho design/plan, `effort-build:` cho build/verify (trống = như `effort`). Trống `effort:` → theo model của pha: Opus `high`, Sonnet `medium`; `xhigh` chỉ ghi tay (bảo mật/quyền, đồng bộ/race, kiến trúc); `low` chỉ cho việc máy móc. Hook in `model: Opus/high, build Sonnet/medium`. Agent không tự đổi effort; pha chạy effort thấp hơn gợi ý → cảnh báo một dòng, làm tiếp (không dừng như model). Thẻ việc (mục Chi phí và rủi ro), cổng duyệt, dòng ➡️ ghi "Đề xuất: Opus · high — Code: Sonnet · medium".

**T-135.** `cards.md`: thêm nguyên tắc **Giọng nghiệp vụ** (nhân viên báo cáo sếp: chuyện gì, vì sao, làm ra sao, tốn bao nhiêu, rủi ro, cần quyết gì; kỹ thuật nhắc sơ, có giải thích); thẻ việc thêm mục **Cách giải quyết** (mỗi bước một câu đời thường) sau **Xong thì**. Cổng duyệt: thẻ mới `cards.md` → 6 (Cách giải quyết, Xong thì, Chi phí model · effort cho code); SKILL.md trỏ tới thẻ đó. Không đánh số lại thẻ (CLAUDE.md trỏ `cards.md → 5`).

## Kế hoạch

1. [x] T-190 test đỏ: `scripts/worktree-clean.test.mjs` thêm case `decide({ahead:0, mine:true})` → keep; `mergedHeads` + `mine` → remove; test `ownership(book, key, session)` (hàm mới tách từ `heldBy`) trả `mine` đúng cho chủ = phiên gọi, claim của phiên gọi, chủ khác. Kiểm: `pnpm test:worktree-clean` đỏ.
2. [x] T-190 sửa `scripts/worktree-clean.mjs`: `ownership()` → `{ heldBy, mine }`; `decide()` thêm luật. Kiểm: `pnpm test:worktree-clean` xanh.
3. [x] T-215 `scripts/todo-brief.mjs`: `suggestEffort`, `effortFor`, `modelHint` kèm effort; cập nhật `scripts/todo.test.mjs` (case mới + chuỗi cũ). Kiểm: `pnpm test:todo`.
4. [x] T-215 `todo/tasks/_template.md` (2 field), `.claude/skills/todo/SKILL.md` (mục Model → Model và effort, cổng duyệt, Bảng), `.claude/skills/work/SKILL.md` (cổng duyệt nhắc `effort-build`), `cards.md` (Chi phí và rủi ro, ➡️ mẫu).
5. [x] T-135 `cards.md`: nguyên tắc Giọng nghiệp vụ + mục Cách giải quyết trong thẻ việc; SKILL.md cổng duyệt một câu.
6. [x] Kiểm: `pnpm check:rules`, `pnpm check:docs`, `pnpm test:todo`, `pnpm test:worktree-clean`, `pnpm test:pr-merge`.

## Tiêu chí xong

- [x] T-190: worktree sạch 0 commit do chính phiên gọi làm chủ/đang giữ thì `worktree-clean --session <chính nó>` giữ lại; worktree PR đã merge của chính nó vẫn dọn; test tái hiện đỏ trước, xanh sau — kiểm: `pnpm test:worktree-clean` → đỏ (import `ownership` lỗi) trước, 11 pass sau
- [x] T-190: cờ CLI và dạng `todo-claims.json` không đổi — kiểm: `git diff origin/main -- scripts/todo-claims.mjs scripts/todo-owner.mjs` → rỗng
- [x] T-215: hook in model kèm effort cho cả pha suy nghĩ và build; field `effort`/`effort-build` ghi đè gợi ý — kiểm: `pnpm test:todo` → 45 pass
- [x] T-215: mẫu file task, mục Model của skill, cổng duyệt, thẻ việc và mẫu ➡️ có effort — kiểm: `rg -n "effort" todo/tasks/_template.md .claude/skills/todo` → template 2 field, SKILL mục Model và effort + cổng duyệt, cards thẻ 1/6 + mẫu ➡️
- [x] T-135: thẻ việc có mục Cách giải quyết, cards.md có nguyên tắc giọng nghiệp vụ, cổng duyệt nhắc Cách giải quyết — kiểm: `rg -n "Cách giải quyết|Giọng nghiệp vụ" .claude/skills/todo` → cards nguyên tắc + thẻ 1 + thẻ 6, SKILL cổng duyệt
- [x] Check kit xanh — kiểm: `pnpm check:rules` · `pnpm check:docs` · `pnpm test:pr-merge` → 6 rule OK, 32 docs OK, 8 pass

## Nhật ký

### 2026-12-22 · bước 1–6 · Opus
- Quyết định: không chuyển dòng sang Now (cả ba đóng ngay trong PR này); T-190/T-135 không claim riêng vì sổ chỉ cho một phiên một mã.
- Phát hiện: CI không chạy `scripts/*.test.mjs`; chỉ kiểm ở máy.
