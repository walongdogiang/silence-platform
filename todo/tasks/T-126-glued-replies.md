---
id: T-126
title: Studio glues two AI reply paragraphs of one turn
type: fix
status: in-progress
phase: verify
area: [studio]
size: S
model: sonnet
depends: []
branch: fix/T-126-paragraphs
pr:
created: 2026-12-06
updated: 2026-12-06
---

## Ý bạn

- 👤 **Muốn:** hai đoạn trả lời của AI trong một lượt không bị dán liền ("Now mul.Now div.").
- 👤 **Chọn:** làm song song với T-103.7 ở chat khác (2026-12-06).

## Mục tiêu

Các đoạn trả lời cách nhau bởi công cụ/suy nghĩ/bước khác hiện thành đoạn riêng, trên màn hình, khi Copy tin và khi Copy dạng Markdown.

## Phạm vi

**Làm:** ghép chữ ở renderer Studio.
**Không làm:** lõi, protocol, adapter (T-103.7 đang giữ phần quota ở `manager.ts` và protocol).

## Tái hiện

Mong đợi: "Now mul." và "Now div." là hai đoạn. Thực tế: "Now mul.Now div.".

Log thật (2026-12-06, repo thử `switch-ai`):

- Claude: text "Now mul." → 2 lần gọi `Write` → text "Now div.".
- Codex: commentary "…test status." → gọi `exec` + reasoning → final answer "The unfinished…".

Nguyên nhân: `ChatPane.tsx` → `groupTurns` nối `t.ai.text += l.text` qua các dòng không phải chữ, chỉ chèn `\n\n` sau bước verify. `ChatHistoryPanel.tsx` → `threadMarkdown` / `firstExchange` cũng nối liền.

## Thiết kế

**Đã chốt (user duyệt 2026-12-06, sau 3 vòng rà):** chỉ sửa Studio. Mỗi dòng `token` là một đoạn, ghép bằng một dòng trống, bỏ đoạn chỉ có khoảng trắng (`replyText.ts::addReplyBlock`). Đúng vì lúc stream `App.tsx` nối mẩu chữ vào dòng `token` cuối: dòng mới nghĩa là có thứ xen giữa, kể cả khi lượt xong đã bỏ bước Thinking.

- **Đã thử, bỏ:** quy tắc "dòng trước không phải `token` thì xuống đoạn": `appendTurnMeta` bỏ dòng Thinking khi lượt xong nên hai đoạn lại nằm sát nhau và dính.
- **Không làm:** sửa adapter lõi để đánh dấu ranh giới khối chữ. 0/1.291 cặp đoạn thật (Claude + Codex) không có gì xen giữa.
- Lợi thêm: câu trả lời sửa theo review tự động (T-103.8) trước đây cũng dính, nay tách.

## Kế hoạch

1. [x] Test đỏ: `replyText.test.ts`, `ChatPane.turns.test.tsx`, `ChatHistoryPanel.test.ts` → 5 fail, 17 pass.
2. [x] `addReplyBlock` dùng ở `groupTurns` (bỏ nhánh riêng cho verify), `threadMarkdown`, `firstExchange` → các test trên xanh.
3. [x] `docs/frontend/chat.md` (Nguồn sự thật, vòng sửa) → `npm run check:docs` OK.

## Tiêu chí xong

- [x] Test tái hiện: đỏ trước, xanh sau — kiểm: vitest 3 file → trước 5 fail, sau xanh
- [x] Kiểu và toàn bộ test Studio xanh — kiểm: `npx tsc --noEmit -p apps/studio` → exit 0; `npm test --workspace @silence/studio` → 423 pass
- [x] Docs hợp lệ — kiểm: `npm run check:docs` → OK 29 file
- [ ] (user) Mở một chat có AI nói → sửa file → nói tiếp: hai đoạn tách nhau.

## Phát sinh

- Test cũ `firstExchange` dùng dữ liệu giả mỗi mẩu chữ một dòng; đã sửa cho giống thật.
- `claim` không nhận ra chat mở lại sau đổi model (mã phiên d95ba80b → fb8cf176, cùng mã chat fdf933d2), hook chặn commit: lần lặp của T-036.

## Nhật ký

### 2026-12-06 10:40 · verify · Opus
- Đổi worktree: app mở lại chat dưới dạng fork khi đổi model nên hook coi là chat khác; chuyển thay đổi sang worktree `T-126`, nhánh `fix/T-126-paragraphs` (user đồng ý takeover).
- Bước kế: commit, push, PR, đóng việc trong PR, merge qua `scripts/pr-merge.mjs`.
